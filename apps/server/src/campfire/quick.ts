import { Router } from "express";
import { z } from "zod";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  ABILITIES,
  ABILITY_NAMES,
  abilityMod,
  CAMPFIRE_LIMITS,
  chatRollText,
  fillInline,
  fillSheetValues,
  findTable,
  inlineRolls,
  normalizeMacroSteps,
  normalizeSheet,
  normalizeTableRows,
  parseDice,
  rollDiceList,
  rollOnTable,
  saveBonus,
  SKILLS,
  skillBonus,
  STARTER_TABLES,
  tableCommand,
  tableRollText,
  withBonus,
  type Ability,
  type AttackResult,
  type Macro,
  type Roll,
  type RollTable,
  type RollVisibility,
  type Sheet5e,
  type SkillId,
  type TableRollResult,
} from "@glofly/shared";
import { db } from "../db";
import { campfireCampaigns, campfireCharacters, campfireMacros, campfireTables, campfireTokens, users } from "../db/schema";
import { lockedDown, LOCKDOWN_MESSAGE } from "../admin/lockdown";
import { bad, cleanText, firstIssue, idParam, limiter, notFound, recordRoll, rollSlot, serverRng, tableOr, TOO_MANY_ROLLS } from "./http";
import { runAttack, serverRoll, visibilityFor } from "./play";
import { broadcast, charactersInfo, emitCharacter } from "./state";
import { controls } from "./view";
import { tableFor, type CampaignRow, type Table } from "./perms";
import type { ChatRollOutcome } from "./chatRoll";

// Campfire 1.1: macros and rollable tables. A macro is a list of steps run here with the roller's
// own sheet; nothing in it is code. Macros belong to whoever made them; tables to the game master,
// who may share one with the players.
//
//   GET/POST  /campfire/campaigns/:id/macros  ·  PATCH/DELETE /campfire/macros/:id
//   POST      /campfire/campaigns/:id/macros/try   the same, without saving
//   POST      /campfire/macros/:id/run        { targetTokenId?, attackerTokenId?, advantage? }
//   GET/POST  /campfire/campaigns/:id/tables  ·  PATCH/DELETE /campfire/tables/:id  (GM)
//   POST      /campfire/campaigns/:id/tables/roll  { tableId | name, everyone? }
//   chats:    /table <name>  (chatTableFor, from messages/routes.ts)

export const quickRouter = Router();
const changeLimiter = limiter("campfire:quick", 240, 60 * 1000, "That's a lot of changes. Wait a moment and try again.");

// ───────────── Macros ─────────────

type MacroRow = typeof campfireMacros.$inferSelect;
const macroOut = (m: MacroRow): Macro => ({ id: m.id, campaignId: m.campaignId, characterId: m.characterId, name: m.name, icon: m.icon, steps: m.steps, message: m.message, visibility: m.visibility === "gm" ? "gm" : "all", pinned: m.pinned, position: m.position });

const macroInput = z.object({
  name: cleanText(40, "The name"),
  icon: z.string().regex(/^[a-z]{1,20}$/).optional(),
  characterId: z.uuid().nullable().optional(),
  steps: z.unknown(),
  message: z.string().max(300).transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).optional(),
  visibility: z.enum(["all", "gm"]).optional(),
  pinned: z.boolean().optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

/** A character this person may use in macros: theirs, or any for a game master. */
async function sheetFor(t: Table, characterId: string | null | undefined): Promise<{ id: string; name: string; sheet: Sheet5e } | null | "no"> {
  if (!characterId) return null;
  const [ch] = await db.select().from(campfireCharacters).where(and(eq(campfireCharacters.id, characterId), eq(campfireCharacters.campaignId, t.campaign.id)));
  if (!ch || (!t.gm && ch.ownerId !== t.userId)) return "no";
  return { id: ch.id, name: ch.name, sheet: normalizeSheet(ch.sheet) };
}
const badMessage = (text: string): boolean =>
  inlineRolls(text).some((r) => {
    const filled = fillSheetValues(r.expression, null);
    return filled === null || !parseDice(filled).ok;
  });

quickRouter.get("/campaigns/:id/macros", async (req, res) => {
  const t = await tableOr(res, req.params.id);
  if (!t) return;
  const rows = await db.select().from(campfireMacros).where(and(eq(campfireMacros.campaignId, t.campaign.id), eq(campfireMacros.ownerId, t.userId))).orderBy(asc(campfireMacros.position), asc(campfireMacros.createdAt));
  res.json({ macros: rows.map(macroOut) });
});

quickRouter.post("/campaigns/:id/macros", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { write: true });
  if (!t) return;
  const parsed = macroInput.safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const steps = normalizeMacroSteps(parsed.data.steps);
  if (!steps.ok) return bad(res, steps.error);
  if (badMessage(parsed.data.message ?? "")) return bad(res, "Rolls in the message look like [[1d20 + @dex]].");
  if ((await sheetFor(t, parsed.data.characterId)) === "no") return bad(res, "That character isn't yours.", 403);
  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"campfire-macros:" + t.campaign.id + t.userId}))`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(campfireMacros).where(and(eq(campfireMacros.campaignId, t.campaign.id), eq(campfireMacros.ownerId, t.userId)));
    if (n >= CAMPFIRE_LIMITS.macros) return null;
    const { steps: _raw, ...d } = parsed.data;
    const [r] = await tx.insert(campfireMacros).values({ ...d, steps: steps.steps, campaignId: t.campaign.id, ownerId: t.userId, position: d.position ?? n }).returning();
    return r;
  });
  if (!row) return bad(res, `You can have up to ${CAMPFIRE_LIMITS.macros} macros here.`, 409);
  res.status(201).json(macroOut(row));
});

/** Someone's own macro (nobody else's exists for them, game masters included). */
async function macroTable(res: Parameters<typeof tableOr>[0], userId: string, id: unknown, opts: Parameters<typeof tableOr>[2]) {
  const mid = idParam.safeParse(id);
  const [macro] = mid.success ? await db.select().from(campfireMacros).where(and(eq(campfireMacros.id, mid.data), eq(campfireMacros.ownerId, userId))) : [];
  if (!macro) {
    notFound(res, "That macro isn't available.");
    return null;
  }
  const t = await tableOr(res, macro.campaignId, opts);
  return t ? { t, macro } : null;
}
const myId = (res: Parameters<typeof tableOr>[0]) => (res.locals.user as { id: string }).id;

quickRouter.patch("/macros/:id", changeLimiter, async (req, res) => {
  const found = await macroTable(res, myId(res), req.params.id, { write: true });
  if (!found) return;
  const parsed = macroInput.partial().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const { steps: raw, ...d } = parsed.data;
  const steps = raw === undefined ? null : normalizeMacroSteps(raw);
  if (steps && !steps.ok) return bad(res, steps.error);
  if (badMessage(d.message ?? "")) return bad(res, "Rolls in the message look like [[1d20 + @dex]].");
  if ((await sheetFor(found.t, d.characterId)) === "no") return bad(res, "That character isn't yours.", 403);
  const [row] = await db.update(campfireMacros).set({ ...d, ...(steps?.ok ? { steps: steps.steps } : {}), updatedAt: new Date() }).where(eq(campfireMacros.id, found.macro.id)).returning();
  if (!row) return notFound(res);
  res.json(macroOut(row));
});

quickRouter.delete("/macros/:id", changeLimiter, async (req, res) => {
  const found = await macroTable(res, myId(res), req.params.id, { write: true });
  if (!found) return;
  await db.delete(campfireMacros).where(eq(campfireMacros.id, found.macro.id));
  res.json({ ok: true });
});

const runInput = z.object({ targetTokenId: z.uuid().nullable().optional(), attackerTokenId: z.uuid().nullable().optional(), advantage: z.enum(["adv", "dis"]).nullable().optional() });
type Runnable = Pick<MacroRow, "name" | "characterId" | "steps" | "message" | "visibility">;

quickRouter.post("/macros/:id/run", changeLimiter, async (req, res) => {
  const found = await macroTable(res, myId(res), req.params.id, { write: true, play: true });
  if (!found) return;
  const parsed = runInput.strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  await run(res, found.t, found.macro, parsed.data);
});

/** The quick bar's spells and the editor's "Test roll": steps run without being saved. */
quickRouter.post("/campaigns/:id/macros/try", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { write: true, play: true });
  if (!t) return;
  const parsed = macroInput.omit({ icon: true, pinned: true, position: true }).extend(runInput.shape).safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const d = parsed.data;
  const steps = normalizeMacroSteps(d.steps);
  if (!steps.ok) return bad(res, steps.error);
  if (badMessage(d.message ?? "")) return bad(res, "Rolls in the message look like [[1d20 + @dex]].");
  await run(res, t, { name: d.name, characterId: d.characterId ?? null, steps: steps.steps, message: d.message ?? "", visibility: d.visibility ?? "all" }, d);
});

async function run(res: Parameters<typeof tableOr>[0], t: Table, macro: Runnable, opts: z.infer<typeof runInput>) {
  const { targetTokenId, attackerTokenId, advantage } = opts;
  // The character may have changed hands since the macro was made.
  const who = await sheetFor(t, macro.characterId);
  if (who === "no") return bad(res, "This macro's character isn't yours anymore.", 403);
  const checked = normalizeMacroSteps(macro.steps);
  if (!checked.ok) return bad(res, checked.error);
  const sheet = who?.sheet ?? null;
  if (attackerTokenId) {
    const [tk] = await db.select().from(campfireTokens).where(eq(campfireTokens.id, attackerTokenId));
    if (!tk || (!t.gm && !controls(tk, t.userId, await charactersInfo(t.campaign.id)))) return bad(res, "That token isn't yours.", 403);
  }
  const visibility: RollVisibility = visibilityFor(t, macro.visibility === "gm" ? "gm" : "all");
  const d20 = advantage === "adv" ? "2d20kh1" : advantage === "dis" ? "2d20kl1" : "1d20";
  const rolls: Roll[] = [];
  const attacks: AttackResult[] = [];
  let problem: { status: number; message: string; error?: string } | null = null;
  const roll = async (expression: string, label: string): Promise<void> => {
    if (!(await rollSlot(t.userId))) return void (problem = { status: 429, message: TOO_MANY_ROLLS, error: "too_many_requests" });
    const r = serverRoll(expression, label);
    if (!r.ok) return void (problem = { status: 400, message: r.error });
    rolls.push(await recordRoll(t.campaign, { userId: t.userId, characterId: who?.id ?? null, result: r.result, visibility }));
  };
  const steps = checked.steps;
  for (let i = 0; i < steps.length && !problem; i++) {
    const s = steps[i];
    if (s.kind === "attack") {
      const a = sheet?.attacks.find((x) => x.id === s.attackId);
      if (!a) {
        problem = { status: 409, message: "That attack isn't on the sheet anymore. Edit the macro." };
        break;
      }
      // The damage steps right after it are added to its damage.
      const extra: { dice: string; label: string }[] = [];
      for (let k = i + 1; k < steps.length; k++) {
        const e = steps[k];
        if (e.kind !== "damage") break;
        extra.push({ dice: fillSheetValues(e.dice, sheet) ?? "0", label: e.label });
        i = k;
      }
      if (!attackerTokenId || !targetTokenId) {
        problem = { status: 409, message: "Pick a target first.", error: "no_target" };
        break;
      }
      const out = await runAttack(
        t,
        { attackerTokenId, targetTokenId, attack: { id: a.id, name: a.name, toHit: "1d20", damage: a.damage, damageType: a.damageType, kind: a.kind }, advantage: advantage ?? null, visibility: macro.visibility === "gm" ? "gm" : "all" },
        extra,
      );
      if ("status" in out) problem = out;
      else attacks.push(out);
    } else if (s.kind === "roll") await roll(fillSheetValues(s.dice, sheet) ?? s.dice, s.label || macro.name);
    else if (s.kind === "check") {
      const skill = ABILITIES.includes(s.skill as Ability) ? null : (s.skill as SkillId);
      const bonus = !sheet ? 0 : skill ? skillBonus(sheet, skill) : abilityMod(sheet.abilities[s.skill as Ability]);
      await roll(withBonus(d20, bonus), skill ? SKILLS[skill].name : `${ABILITY_NAMES[s.skill as Ability]} check`);
    } else if (s.kind === "save") await roll(withBonus(d20, sheet ? saveBonus(sheet, s.ability) : 0), `${ABILITY_NAMES[s.ability]} save`);
    else if (s.kind === "spell") {
      const spell = sheet?.spellcasting.spells.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
      if (!who || !spell) {
        problem = { status: 409, message: `${s.name} isn't on the sheet anymore. Edit the macro.` };
        break;
      }
      if (s.level > 0) {
        const spent = await spendSlot(t.campaign, who.id, s.level);
        if (!spent) {
          problem = { status: 409, message: `No level ${s.level} spell slots left.` };
          break;
        }
      }
      if (spell.roll) await roll(spell.roll, spell.name);
    }
  }
  // The message goes out once everything else worked.
  let message: string | null = null;
  if (!problem && macro.message) {
    message = fillInline(macro.message, sheet, serverRng)?.text ?? null;
    // It says who wrote it (nobody can pass for the game master) and counts as a roll.
    if (message && !(await rollSlot(t.userId))) problem = { status: 429, message: TOO_MANY_ROLLS, error: "too_many_requests" };
    else if (message) {
      const [by] = await db.select({ name: users.displayName }).from(users).where(eq(users.id, t.userId));
      const text = `${by?.name ?? "Someone"}: ${message}`;
      await broadcast(t.campaign, "campfire:notice", (v) => (visibility === "all" || v.gm || v.userId === t.userId ? { text } : null));
    }
  }
  if (problem && !rolls.length && !attacks.length) {
    const p = problem as { status: number; message: string; error?: string };
    return bad(res, p.message, p.status, p.error);
  }
  res.json({ rolls, attacks, message, problem: (problem as { message: string } | null)?.message ?? null });
}

/** Uses up one spell slot of that level (or a pact slot of at least it), under the character's row lock. */
async function spendSlot(campaign: CampaignRow, characterId: string, level: number): Promise<boolean> {
  const ok = await db.transaction(async (tx) => {
    const [ch] = await tx.select().from(campfireCharacters).where(eq(campfireCharacters.id, characterId)).for("update");
    if (!ch) return false;
    const sheet = normalizeSheet(ch.sheet);
    const slot = sheet.spellcasting.slots[level - 1];
    const pact = sheet.spellcasting.pact;
    if (slot && slot.used < slot.max) slot.used += 1;
    else if (pact && pact.level >= level && pact.used < pact.max) pact.used += 1;
    else return false;
    await tx.update(campfireCharacters).set({ sheet, updatedAt: new Date() }).where(eq(campfireCharacters.id, ch.id));
    return true;
  });
  if (ok) await emitCharacter(campaign, characterId);
  return ok;
}

// ───────────── Rollable tables ─────────────

type TableDbRow = typeof campfireTables.$inferSelect;
const rollTableOut = (r: TableDbRow): RollTable => ({ id: r.id, campaignId: r.campaignId, name: r.name, dice: r.dice, rows: r.rows, shared: r.shared, updatedAt: r.updatedAt.toISOString() });
const tablesOf = async (campaignId: string) => (await db.select().from(campfireTables).where(eq(campfireTables.campaignId, campaignId)).orderBy(asc(campfireTables.name))).map(rollTableOut);

const tableInput = z.object({
  name: cleanText(60, "The name"),
  dice: z.string().max(40).refine((d) => parseDice(d).ok, "Dice look like 1d8 or 2d6."),
  rows: z.unknown(),
  shared: z.boolean().optional(),
});

/** Links may only go to this campaign's own tables. */
async function badLinks(campaignId: string, rows: RollTable["rows"]): Promise<boolean> {
  const links = [...new Set(rows.map((r) => r.table).filter(Boolean))];
  if (!links.length) return false;
  const known = new Set((await tablesOf(campaignId)).map((t) => t.id));
  return links.some((l) => !known.has(l!));
}

quickRouter.get("/campaigns/:id/tables", async (req, res) => {
  const t = await tableOr(res, req.params.id);
  if (!t) return;
  const all = await tablesOf(t.campaign.id);
  // Players get the names of shared tables, never the rows (they'd give away what might come).
  if (!t.gm) return res.json({ tables: all.filter((x) => x.shared).map((x) => ({ ...x, rows: [] })), starters: [] });
  res.json({ tables: all, starters: STARTER_TABLES });
});

quickRouter.post("/campaigns/:id/tables", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { gm: true });
  if (!t) return;
  const parsed = tableInput.safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const rows = normalizeTableRows(parsed.data.rows);
  if (!rows.ok) return bad(res, rows.error);
  if (await badLinks(t.campaign.id, rows.rows)) return bad(res, "A row links to a table that isn't here anymore.");
  const row = await db.transaction(async (tx) => {
    await tx.select({ id: campfireCampaigns.id }).from(campfireCampaigns).where(eq(campfireCampaigns.id, t.campaign.id)).for("update");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(campfireTables).where(eq(campfireTables.campaignId, t.campaign.id));
    if (n >= CAMPFIRE_LIMITS.tables) return null;
    const [r] = await tx.insert(campfireTables).values({ campaignId: t.campaign.id, name: parsed.data.name, dice: parsed.data.dice, rows: rows.rows, shared: parsed.data.shared ?? false, createdBy: t.userId }).returning();
    return r;
  });
  if (!row) return bad(res, `A campaign can have up to ${CAMPFIRE_LIMITS.tables} tables.`, 409);
  res.status(201).json(rollTableOut(row));
});

async function rollTableFor(res: Parameters<typeof tableOr>[0], id: unknown) {
  const tid = idParam.safeParse(id);
  const [row] = tid.success ? await db.select().from(campfireTables).where(eq(campfireTables.id, tid.data)) : [];
  if (!row) {
    notFound(res, "That table isn't here anymore.");
    return null;
  }
  const t = await tableOr(res, row.campaignId, { gm: true });
  return t ? { t, row } : null;
}

quickRouter.patch("/tables/:id", changeLimiter, async (req, res) => {
  const found = await rollTableFor(res, req.params.id);
  if (!found) return;
  const parsed = tableInput.partial().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const { rows: raw, ...d } = parsed.data;
  const rows = raw === undefined ? null : normalizeTableRows(raw);
  if (rows && !rows.ok) return bad(res, rows.error);
  if (rows?.ok && (await badLinks(found.t.campaign.id, rows.rows))) return bad(res, "A row links to a table that isn't here anymore.");
  const [row] = await db.update(campfireTables).set({ ...d, ...(rows?.ok ? { rows: rows.rows } : {}), updatedAt: new Date() }).where(eq(campfireTables.id, found.row.id)).returning();
  if (!row) return notFound(res);
  res.json(rollTableOut(row));
});

quickRouter.delete("/tables/:id", changeLimiter, async (req, res) => {
  const found = await rollTableFor(res, req.params.id);
  if (!found) return;
  await db.delete(campfireTables).where(eq(campfireTables.id, found.row.id));
  res.json({ ok: true });
});

/** Tables a row may lead to: for players, only ones shared with them. */
const linkable = (t: { gm: boolean }, all: RollTable[]) => (id: string) => all.find((x) => x.id === id && (t.gm || x.shared));
const withoutRolls = ({ steps }: TableRollResult): TableRollResult => ({ steps });

quickRouter.post("/campaigns/:id/tables/roll", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { write: true, play: true });
  if (!t) return;
  const parsed = z.object({ tableId: z.string().max(60).optional(), name: z.string().max(80).optional(), everyone: z.boolean().optional() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const d = parsed.data;
  const all = await tablesOf(t.campaign.id);
  const mayRoll = t.gm ? [...all, ...STARTER_TABLES] : all.filter((x) => x.shared);
  const table = d.tableId ? mayRoll.find((x) => x.id === d.tableId) : findTable(mayRoll, d.name ?? "");
  if (!table) return notFound(res, "There's no table by that name.");
  if (!(await rollSlot(t.userId))) return bad(res, TOO_MANY_ROLLS, 429, "too_many_requests");
  const out = rollOnTable(table, linkable(t, all), serverRng);
  const everyone = !t.gm || d.everyone === true;
  const first = out.rolls[0];
  if (first) {
    const result = { ...first, label: tableRollText(out).slice(0, 300) };
    await recordRoll(t.campaign, { userId: t.userId, characterId: null, result, visibility: everyone ? visibilityFor(t, "all") : "gm" });
  }
  // What a row links to (monsters to place) is for the game master.
  res.json(t.gm ? withoutRolls(out) : { steps: out.steps.map(({ monster: _m, ...s }) => s) });
});

/**
 * `/table goblin pockets` in a group chat or a voice nebula's chat that has a campaign: rolls the
 * table there (players: only shared ones). Null: not that command.
 */
export async function chatTableFor(text: string, conversationId: string, sender: { id: string; displayName: string }): Promise<ChatRollOutcome> {
  const name = tableCommand(text);
  if (name === null) return null;
  if (await lockedDown(sender.id)) return { status: 403, ...LOCKDOWN_MESSAGE };
  const campaigns = await db
    .select()
    .from(campfireCampaigns)
    .where(and(isNull(campfireCampaigns.deletedAt), or(eq(campfireCampaigns.conversationId, conversationId), eq(campfireCampaigns.homeConversationId, conversationId))));
  // No campaign here: it's just something someone typed.
  if (!campaigns.length) return null;
  for (const c of campaigns) {
    const t = await tableFor(c, sender.id);
    if (!t || t.readOnly) continue;
    const all = await tablesOf(c.id);
    const table = findTable(t.gm ? [...all, ...STARTER_TABLES] : all.filter((x) => x.shared), name);
    if (!table) continue;
    if (!(await rollSlot(sender.id))) return { status: 429, error: "too_many_requests", message: TOO_MANY_ROLLS };
    const out = rollOnTable(table, linkable(t, all), serverRng);
    const result = out.rolls[0];
    if (!result) continue;
    const label = tableRollText(out).slice(0, 300);
    return {
      body: chatRollText(sender.displayName, { ...result, label }),
      roll: { expression: result.expression, label, total: result.total, breakdown: result.breakdown, dice: rollDiceList(result).slice(0, 100) },
    };
  }
  return { status: 404, error: "not_found", message: "There's no rollable table by that name for this chat." };
}
