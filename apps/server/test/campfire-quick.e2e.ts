// Campfire 1.1: macros, rollable tables, /table and roll labels. Run like campfire-light.e2e.ts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ ? "set GLOFLY_E2E_URL to a running dev server" : false;
const H = { "content-type": "application/json", "x-glofly-version": "0.9.3", "x-glofly-features": "threads,campfire,campfire2,campfire3" };
const PASSWORD = "glofly-e2e-" + randomBytes(4).toString("hex");
const tag = randomBytes(3).toString("hex");

let pool: pg.Pool;
type Who = { id: string; token: string; username: string };
async function call(path: string, opts: { method?: string; body?: unknown; token?: string; raw?: Buffer } = {}) {
  const headers: Record<string, string> = { ...H };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.raw) headers["content-type"] = "application/octet-stream";
  const r = await fetch(URL_ + path, { method: opts.method ?? "GET", headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) });
  const buf = Buffer.from(await r.arrayBuffer());
  let json: any = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    json = buf;
  }
  return { status: r.status, json };
}
async function account(name: string): Promise<Who> {
  const username = `${name}${tag}`;
  const r = await call("/auth/register", {
    method: "POST",
    body: { email: `${username}@example.com`, username, displayName: name, password: PASSWORD, birthday: "1995-05-14", acceptTerms: true },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { id: r.json.user.id, token: r.json.token, username };
}
async function befriend(a: Who, b: Who) {
  await call("/friends/requests", { method: "POST", token: a.token, body: { username: b.username } });
  const req = (await call("/friends", { token: b.token })).json.incoming.find((p: any) => p.username === a.username);
  await call(`/friends/requests/${req.id}/accept`, { method: "POST", token: b.token });
}




let gm: Who, p1: Who, p2: Who;
let groupId: string, cid: string, sceneId: string, lyra: string, tLyra: string, gob: string;
const post = (w: Who, path: string, body: unknown = {}) => call(path, { method: "POST", token: w.token, body });

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  gm = await account("qkgm");
  p1 = await account("qkpone");
  p2 = await account("qkptwo");
  for (const p of [p1, p2]) await befriend(gm, p);
  groupId = (await post(gm, "/conversations/group", { userIds: [p1.id, p2.id], name: "Quick" })).json.conversation.id;
  cid = (await post(gm, "/campfire/campaigns", { home: { kind: "chat", id: groupId }, name: "Quick" })).json.id;
  for (const p of [p1, p2]) await call(`/campfire/campaigns/${cid}`, { token: p.token });
  sceneId = (await post(gm, `/campfire/campaigns/${cid}/scenes`, { name: "Room", widthPx: 1400, heightPx: 700 })).json.id;
  const c = (await post(p1, `/campfire/campaigns/${cid}/characters`, { kind: "pc", name: "Lyra" })).json;
  lyra = c.id;
  const sheet = {
    ...c.sheet,
    abilities: { str: 10, dex: 18, con: 10, int: 10, wis: 14, cha: 10 },
    classes: [{ name: "Ranger", level: 4, hitDie: 10, caster: "half" }],
    attacks: [{ id: "bow", name: "Longbow", kind: "ranged", ability: "dex", proficient: true, bonus: 100, fixedToHit: null, damage: "1d8", damageAbility: true, damageType: "piercing", range: "150/600", notes: "" }],
  };
  sheet.spellcasting = { ability: "wis", pact: null, slots: [{ max: 1, used: 0 }], spells: [{ slug: null, name: "Cure Wounds", level: 1, prepared: true, roll: "2d8" }] };
  assert.equal((await call(`/campfire/characters/${lyra}`, { method: "PATCH", token: p1.token, body: { sheet } })).status, 200);
  tLyra = (await post(gm, `/campfire/scenes/${sceneId}/tokens`, { x: 70, y: 70, characterId: lyra })).json.id;
  gob = (await post(gm, `/campfire/scenes/${sceneId}/tokens`, { x: 490, y: 70, srdMonster: "goblin" })).json.id;
});
after(async () => {
  if (skip) return;
  await pool.query("delete from campfire_campaigns where conversation_id = $1", [groupId]);
  await pool.query("delete from conversations where id = $1", [groupId]);
  await pool.query("delete from users where id = any($1)", [[gm.id, p1.id, p2.id]]);
  await pool.end();
});

test("roll labels at the table and in chats", { skip }, async () => {
  const r = await post(p1, `/campfire/campaigns/${cid}/rolls`, { expression: "1d20+2 Perception", visibility: "all" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.label, "Perception");
  assert.equal(r.json.expression, "1d20+2");
});

test("macros: steps run with the sheet's own numbers; a hit adds the extra dice", { skip }, async () => {
  const m = await post(p1, `/campfire/campaigns/${cid}/macros`, {
    name: "Sneaky shot",
    characterId: lyra,
    steps: [{ kind: "attack", attackId: "bow" }, { kind: "damage", dice: "1d6", label: "Hunter's Mark" }, { kind: "roll", dice: "1d20 + @dex + @prof", label: "Hide again" }],
    message: "Lyra looses an arrow: [[1d1 * 0 + @level]]",
  });
  // [[1d1…]] isn't a die Campfire knows, so it's refused rather than sent as typed.
  assert.equal(m.status, 400);
  const ok = await post(p1, `/campfire/campaigns/${cid}/macros`, { name: "Sneaky shot", characterId: lyra, steps: [{ kind: "attack", attackId: "bow" }, { kind: "damage", dice: "1d6", label: "Hunter's Mark" }, { kind: "roll", dice: "1d20 + @dex + @prof", label: "Hide again" }], message: "Level [[@level]] shot" });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const id = ok.json.id;
  assert.equal((await post(p1, `/campfire/macros/${id}/run`, { attackerTokenId: tLyra })).status, 409, "needs a target");
  let hit: any = null;
  for (let i = 0; i < 6 && !hit; i++) {
    const r = await post(p1, `/campfire/macros/${id}/run`, { attackerTokenId: tLyra, targetTokenId: gob, advantage: "adv" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.message, "Level 4 shot");
    assert.equal(r.json.rolls[0].expression, "1d20+4+2");
    if (r.json.attacks[0].hit) hit = r.json.attacks[0];
  }
  assert.match(hit.toHit.expression, /^2d20kh1/);
  assert.match(hit.damage.expression, /1d6|2d6/);
  assert.equal(hit.pending, null, "players aren't sent the pending damage");
  // Only hers: nobody else can see, change or run it, the game master included.
  for (const w of [p2, gm]) {
    assert.equal((await call(`/campfire/campaigns/${cid}/macros`, { token: w.token })).json.macros.length, 0);
    assert.equal((await post(w, `/campfire/macros/${id}/run`)).status, 404);
    assert.equal((await call(`/campfire/macros/${id}`, { method: "DELETE", token: w.token })).status, 404);
  }
  assert.equal((await post(p2, `/campfire/campaigns/${cid}/macros`, { name: "x", characterId: lyra, steps: [{ kind: "check", skill: "stealth" }] })).status, 403, "not with her character");
  assert.equal((await post(p1, `/campfire/macros/${id}/run`, { attackerTokenId: gob, targetTokenId: tLyra })).status, 403, "not with someone else's token");
});

test("a spell step uses a slot, once", { skip }, async () => {
  const m = (await post(p1, `/campfire/campaigns/${cid}/macros`, { name: "Heal", characterId: lyra, steps: [{ kind: "spell", name: "Cure Wounds", level: 1 }] })).json;
  const runs = await Promise.all([1, 2].map(() => post(p1, `/campfire/macros/${m.id}/run`)));
  assert.deepEqual(runs.map((r) => r.status).sort(), [200, 409]);
});

test("tables: the GM's, shared ones by name only, links, and what players aren't told", { skip }, async () => {
  const pockets = await post(gm, `/campfire/campaigns/${cid}/tables`, { name: "Goblin pockets", dice: "1d2", rows: [{ min: 1, max: 2, text: "[[2d6]] copper" }], shared: true });
  assert.equal(pockets.status, 201, JSON.stringify(pockets.json));
  const w = await post(gm, `/campfire/campaigns/${cid}/tables`, { name: "Wandering monsters", dice: "1d2", rows: [{ min: 1, max: 2, text: "[[1d4]] skeletons", monster: { slug: "skeleton", name: "Skeleton", count: "1d4" }, table: pockets.json.id }] });
  assert.equal(w.status, 201, JSON.stringify(w.json));
  assert.equal((await post(p1, `/campfire/campaigns/${cid}/tables`, { name: "x", dice: "1d2", rows: [{ min: 1, max: 2, text: "x" }] })).status, 403);
  assert.equal((await post(gm, `/campfire/campaigns/${cid}/tables`, { name: "x", dice: "1d2", rows: [{ min: 1, max: 2, text: "x", table: cid }] })).status, 400, "a link to nothing");
  const seen = (await call(`/campfire/campaigns/${cid}/tables`, { token: p1.token })).json;
  assert.deepEqual(seen.tables.map((t: any) => [t.name, t.rows.length]), [["Goblin pockets", 0]]);
  const r = await post(gm, `/campfire/campaigns/${cid}/tables/roll`, { tableId: w.json.id });
  assert.equal(r.json.steps.length, 2);
  assert.ok(r.json.steps[0].text.startsWith(String(r.json.steps[0].monster.count)));
  const mine = (await call(`/campfire/campaigns/${cid}/rolls`, { token: p1.token })).json.rolls;
  assert.ok(!JSON.stringify(mine).includes("skeletons"), "the GM's own roll stays with the GM");
  assert.equal((await post(p1, `/campfire/campaigns/${cid}/tables/roll`, { tableId: w.json.id })).status, 404);
  assert.equal((await post(p1, `/campfire/campaigns/${cid}/tables/roll`, { name: "wandering" })).status, 404);
  assert.equal((await post(p1, `/campfire/campaigns/${cid}/tables/roll`, { name: "goblin" })).status, 200);
  assert.equal((await post(gm, `/campfire/campaigns/${cid}/tables/roll`, { name: "tavern" })).status, 200, "starters");
});

const say2 = (w: Who, body: string) => post(w, `/conversations/${groupId}/messages`, { body, clientId: randomBytes(16).toString("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5") });
test("/table in the group's chat, and only there", { skip }, async () => {
  const say = (w: Who, body: string, id = groupId) => post(w, `/conversations/${id}/messages`, { body, clientId: randomBytes(16).toString("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5") });
  const r = await say(p1, "/table goblin pockets");
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.json));
  const msg = r.json.message ?? r.json;
  assert.match(msg.body, /Goblin pockets: \d+ copper/);
  assert.ok(msg.roll.total >= 1);
  assert.equal((await say(p1, "/table wandering")).status, 404, "not shared");
});

test("a shared table doesn't hand out an unshared one it links to", { skip }, async () => {
  const secret = await post(gm, `/campfire/campaigns/${cid}/tables`, { name: "Twists", dice: "1d2", rows: [{ min: 1, max: 2, text: "The mayor is a dragon" }] });
  const shared = await post(gm, `/campfire/campaigns/${cid}/tables`, { name: "Rumors", dice: "1d2", rows: [{ min: 1, max: 2, text: "They say", table: secret.json.id }], shared: true });
  assert.equal(shared.status, 201, JSON.stringify([secret.json, shared.json]));
  const r = await post(p1, `/campfire/campaigns/${cid}/tables/roll`, { name: "Rumors" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!/Twists|mayor/.test(JSON.stringify(r.json)));
  assert.ok(!/Twists|mayor/.test(JSON.stringify((await say2(p1, "/table rumors")).json)));
});
