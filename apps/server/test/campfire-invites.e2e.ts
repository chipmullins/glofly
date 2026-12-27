// Campfire on its own and its invites: a party without a constellation, my campaigns, one link that
// joins Glofly, the constellation and the campaign, and everything that link must not get around.
//
//   GLOFLY_E2E_URL=http://localhost:4000 npx tsx --env-file=../../.env --test test/campfire-invites.e2e.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import sharp from "sharp";
import { io, type Socket } from "socket.io-client";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ ? "set GLOFLY_E2E_URL to a running dev server" : false;
const tag = randomBytes(3).toString("hex");
type Who = { id: string; token: string; username: string };
let pool: pg.Pool;
let gm: Who, mod: Who, outsider: Who;
let party: any;
const sockets: Socket[] = [];
const F = "threads,campfire,campfire2,campfire3";
async function call(path: string, who?: Who | null, method = "GET", body?: unknown) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(URL_ + "/campfire" + path, { method, headers: { "content-type": raw ? "application/octet-stream" : "application/json", "x-glofly-version": "1.1.0", "x-glofly-features": F, ...(who ? { authorization: `Bearer ${who.token}` } : {}) }, body: body === undefined ? undefined : raw ? (body as Buffer) : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}
async function api(path: string, who?: Who, method = "GET", body?: unknown) {
  const r = await fetch(URL_ + path, { method, headers: { "content-type": "application/json", "x-glofly-version": "1.1.0", ...(who ? { authorization: `Bearer ${who.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}
async function account(name: string): Promise<Who> {
  await clearSignupLimit();
  const username = `${name}${tag}`;
  const r = await api("/auth/register", undefined, "POST", { email: `${username}@example.com`, username, displayName: name, password: "glofly-e2e-" + tag, birthday: "1995-05-14", acceptTerms: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { id: r.json.user.id, token: r.json.token, username };
}
async function listen(who: Who) {
  const got: { name: string; d: any }[] = [];
  const s = io(URL_!, { auth: { token: who.token, version: "1.1.0", features: F.split(",") }, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  s.onAny((name, d) => got.push({ name, d }));
  await new Promise<void>((ok, no) => (s.on("connect", () => ok()), s.on("connect_error", no)));
  return got;
}
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

const invite = (who: Who, id: string, body: object = { days: 7, maxUses: 6 }, method = "POST") => call(`/campaigns/${id}/invite`, who, method, body);
const join = (who: Who, code: string) => call(`/invites/${code}/join`, who, "POST", {});
const mine = async (who: Who) => (await call("/mine", who)).json;
const cx = (path: string, who: Who, method = "GET", body?: unknown) => api("/constellations" + path, who, method, body);
const block = (a: Who, b: Who) => pool.query("insert into blocks (blocker_id, blocked_id) values ($1,$2)", [a.id, b.id]);

/** A constellation with a voice nebula and a campaign in it. */
async function world(owner: Who, name: string) {
  const c = (await cx("", owner, "POST", { name, template: "blank", visibility: "invite" })).json.constellation;
  assert.ok(c?.id, "a constellation");
  const made = await cx(`/${c.id}/nebulas`, owner, "POST", { name: "Campfire", kind: "voice" });
  const n = (made.json.constellation ?? made.json).nebulas.find((x: any) => x.kind === "voice" && x.name === "Campfire");
  const camp = await call("/campaigns", owner, "POST", { home: { kind: "nebula", id: n.conversationId }, name: "The Sunken Crypt", rules: "2024" });
  assert.equal(camp.status, 201, JSON.stringify(camp.json));
  return { id: c.id as string, nebula: n as { id: string; conversationId: string }, cid: camp.json.id as string, camp: camp.json };
}

before(async () => {
  if (skip) return;
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  gm = await account("igm");
  mod = await account("imod");
  outsider = await account("iout");
});
after(async () => {
  for (const s of sockets) s.close();
  await pool?.end();
});

test("a campaign without a constellation: its own group, on my page, with everything setup needs", { skip }, async () => {
  const r = await call("/parties", gm, "POST", { name: "Salt and Starlight", rules: "2024" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  party = r.json;
  assert.equal(party.home.kind, "chat");
  assert.equal(party.settings.rules, "2024");
  const group = (await api("/conversations", gm)).json.conversations.find((c: any) => c.id === party.home.id);
  assert.equal(group?.kind, "group");
  assert.equal(group?.name, "Salt and Starlight");
  // Every step of the setup works before anyone else is there, with no call.
  const at = (p: string, method: string, body: unknown) => call(`/campaigns/${party.id}${p}`, gm, method, body);
  assert.equal((await at("", "GET", undefined)).status, 200);
  assert.equal((await at("", "PATCH", { name: "Salt and Starlight", settings: { rules: "2014", showMonsterHp: "exact", leveling: "xp", summons: "any", diagonal: "5-10", moveOnTurn: true } })).status, 200);
  const png = await sharp({ create: { width: 900, height: 400, channels: 3, background: "#234" } }).png().toBuffer();
  const up = await fetch(`${URL_}/campfire/campaigns/${party.id}/files?kind=handout`, { method: "POST", headers: { "content-type": "image/png", authorization: `Bearer ${gm.token}`, "x-glofly-version": "1.1.0", "x-glofly-features": F }, body: png });
  const banner = ((await up.json()) as any).id;
  assert.ok(banner, "a banner");
  assert.equal((await at("/hub", "PATCH", { pitch: "A sea with no far side.", bannerFileId: banner })).status, 200);
  assert.ok((await at("/continue", "POST", { sessionsBefore: 3, level: 4, story: "So far, so wet.", quests: ["Find the parrot"] })).status < 300);
  assert.equal((await at("/scenes", "POST", { name: "The deck", widthPx: 1400, heightPx: 1000 })).status, 201);
  const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
  assert.ok((await at("/sessions", "POST", { title: "Cast off", startsAt })).status < 300);
  const m = (await mine(gm)).campaigns.find((c: any) => c.id === party.id);
  assert.equal(m.place.name, "Salt and Starlight");
  assert.equal(m.place.constellationId, null);
  assert.equal(m.pitch, "A sea with no far side.");
  assert.equal(m.nextSession.startsAt, startsAt);
  assert.equal(m.sessionsPlayed, 3);
  assert.equal(m.peopleCount, 1);
  assert.equal((await call(`/campaigns/${party.id}`, outsider)).status, 404);
  assert.deepEqual((await mine(outsider)).campaigns, []);
});

test("one link: a brand-new person lands in the party and at the table", { skip }, async () => {
  assert.equal((await invite(outsider, party.id)).status, 404);
  assert.equal((await invite(gm, party.id, { days: 3, maxUses: 6 })).status, 400);
  assert.equal((await invite(gm, party.id, { days: 7, maxUses: 26 })).status, 400);
  const info = await invite(gm, party.id);
  assert.equal(info.status, 201, JSON.stringify(info.json));
  const code = info.json.invite.code;
  assert.match(code, /^saltandstarl-[A-Za-z0-9]{8}$/);
  assert.equal(info.json.membersOnly, false);
  assert.equal(info.json.roleGate, null);

  const page = await fetch(`${URL_}/t/${code}`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /Salt and Starlight/);
  assert.match(html, /A sea with no far side/);
  assert.ok(!html.includes(gm.username), "no usernames on the page");
  assert.ok(!/<script/i.test(html));
  assert.equal((await fetch(`${URL_}/t/${code}/banner`)).headers.get("content-type"), "image/webp");
  const shown = (await api(`/t/${code}/info`)).json;
  assert.equal(shown.name, "Salt and Starlight");
  // Anyone can open it: no usernames or ids.
  assert.deepEqual(Object.keys(shown.by), ["displayName"]);
  assert.equal(shown.campaignId, undefined);
  assert.equal((await fetch(`${URL_}/t/salt-AAAAAAAA`)).status, 404);

  const heard = await listen(gm);
  const newbie = await account("inew");
  const see = await call(`/invites/${code}`, newbie);
  assert.equal(see.json.already, false);
  assert.equal(see.json.asks, false);
  const j = await join(newbie, code);
  assert.equal(j.status, 200, JSON.stringify(j.json));
  assert.deepEqual([j.json.status, j.json.campaignId, j.json.hidden], ["joined", party.id, false]);
  assert.equal((await call(`/campaigns/${party.id}`, newbie)).status, 200);
  assert.ok((await api("/conversations", newbie)).json.conversations.some((c: any) => c.id === party.home.id));
  assert.equal((await mine(newbie)).campaigns[0].myRole, "player");
  await wait();
  const e = heard.find((h) => h.name === "campfire:joined");
  assert.equal(e?.d.who, "inew");
  // Again: nothing counted twice.
  assert.equal((await join(newbie, code)).json.status, "already");
  const after = (await call(`/campaigns/${party.id}/invite`, gm)).json;
  assert.equal(after.invite.uses, 1);
  assert.equal(after.joined[0].user.id, newbie.id);
  assert.equal(after.joined[0].character, null);
  // Players can't see or make invites.
  assert.equal((await call(`/campaigns/${party.id}/invite`, newbie)).status, 403);
  assert.equal((await invite(newbie, party.id)).status, 403);
  // Taken off the table: the link isn't a way back.
  await pool.query("update campfire_members set removed_at = now() where campaign_id = $1 and user_id = $2", [party.id, newbie.id]);
  assert.equal((await join(newbie, code)).json.error, "removed");
  assert.equal((await mine(newbie)).campaigns.length, 0);
});

test("links end: turned off, replaced, run out, used up, and two people for the last seat", { skip }, async () => {
  const a = (await invite(gm, party.id, { days: 1, maxUses: 1 })).json.invite.code;
  const b = (await invite(gm, party.id, { days: 1, maxUses: 1 })).json.invite.code;
  const [x, y] = [await account("ix"), await account("iy")];
  assert.equal((await join(x, a)).status, 404, "the old one stopped");
  const both = await Promise.all([join(x, b), join(y, b)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 404], "one seat, one person");
  const winner = both[0].status === 200 ? x : y;
  assert.equal((await call(`/invites/${b}`, winner)).json.already, true, "still opens for who it let in");
  const more = (await invite(gm, party.id, { maxUses: 5 }, "PATCH")).json.invite;
  assert.equal(more.code, b);
  assert.equal(more.maxUses, 5);
  await pool.query("update campfire_invites set expires_at = now() - interval '1 minute' where code = $1", [b]);
  assert.equal((await join(outsider, b)).status, 404);
  assert.equal((await invite(gm, party.id, { maxUses: 5 }, "PATCH")).status, 409);
  const c = (await invite(gm, party.id)).json.invite.code;
  assert.equal((await call(`/campaigns/${party.id}/invite`, gm, "DELETE")).json.invite, null);
  assert.equal((await join(outsider, c)).status, 404);
});

test("blocks, family accounts and leaving game masters", { skip }, async () => {
  const code = (await invite(gm, party.id)).json.invite.code;
  const foe = await account("ifoe");
  await block(foe, gm);
  assert.equal((await join(foe, code)).status, 404, "a block looks like a dead link");
  assert.equal((await call(`/invites/${code}`, foe)).status, 404);
  const kid = await account("ikid");
  await pool.query("update users set restricted = true where id = $1", [kid.id]);
  assert.equal((await join(kid, code)).json.error, "restricted");
  assert.equal((await call("/parties", kid, "POST", { name: "Nope" })).json.error, "restricted");
  // A family account already in the group: only its friends may join.
  await pool.query("insert into conversation_members (conversation_id, user_id) values ($1,$2)", [party.home.id, kid.id]);
  assert.equal((await join(outsider, code)).json.error, "restricted");
  await pool.query("delete from conversation_members where conversation_id = $1 and user_id = $2", [party.home.id, kid.id]);
  assert.equal((await join(outsider, code)).json.status, "joined");
  // The game master is suspended: so are their invites.
  await pool.query("update users set suspended_at = now() where id = $1", [gm.id]);
  assert.equal((await fetch(`${URL_}/t/${code}`)).status, 404);
  await pool.query("update users set suspended_at = null where id = $1", [gm.id]);
});

test("a constellation campaign: in the constellation AND at the table, with one link", { skip }, async () => {
  const w = await world(gm, "Friday Party");
  const places = (await call("/places", gm)).json.constellations;
  assert.ok(places.find((c: any) => c.id === w.id).nebulas.some((n: any) => n.conversationId === w.nebula.conversationId));
  assert.equal((await call("/places", outsider)).json.constellations.length, 0);
  const code = (await invite(gm, w.cid)).json.invite.code;
  const p = await account("icon");
  assert.equal((await call(`/invites/${code}`, p)).json.inConstellation, false);
  const j = await join(p, code);
  assert.equal(j.json.status, "joined", JSON.stringify(j.json));
  assert.equal(j.json.place.constellationId, w.id);
  assert.ok((await cx("", p)).json.constellations.some((c: any) => c.id === w.id));
  assert.equal((await call(`/campaigns/${w.cid}`, p)).status, 200);
  assert.equal((await mine(p)).campaigns[0].place.nebulaName, "Campfire");

  // Banned people stay out, however good the link.
  const bad_ = await account("iban");
  await join(bad_, code);
  assert.ok((await cx(`/${w.id}/members/${bad_.id}/ban`, gm, "POST", {})).status < 300);
  assert.equal((await join(bad_, code)).status, 403);
  assert.equal((await mine(bad_)).campaigns.length, 0);
  // Joins paused.
  const late = await account("ilate");
  await pool.query("update constellations set frozen_at = now() where id = $1", [w.id]);
  assert.ok((await join(late, code)).status >= 403);
  await pool.query("update constellations set frozen_at = null where id = $1", [w.id]);
  const before = (await call(`/campaigns/${w.cid}/invite`, gm)).json.invite.uses;
  assert.equal((await join(late, code)).json.status, "joined");
  assert.equal((await call(`/campaigns/${w.cid}/invite`, gm)).json.invite.uses, before + 1);
  // The page keeps an invite-only constellation's name when its previews are off.
  await pool.query("update constellations set welcome = coalesce(welcome,'{}'::jsonb) || '{\"preview\":false}'::jsonb where id = $1", [w.id]);
  assert.equal((await api(`/t/${code}/info`)).json.constellation, null);
});

test("a game master who can't invite people: members only", { skip }, async () => {
  const w = await world(gm, "Quiet Hall");
  const link = (await cx(`/${w.id}/links`, gm, "POST", { lifetime: "7d" })).json;
  await cx(`/links/${link.code ?? link.link?.code}/join`, mod, "POST", {});
  assert.equal((await call(`/campaigns/${w.cid}/members/${mod.id}`, gm, "PUT", { role: "gm" })).status, 200);
  await pool.query("update constellation_roles set permissions = '{}' where constellation_id = $1 and kind = 'member'", [w.id]);
  const info = (await invite(mod, w.cid)).json;
  assert.equal(info.membersOnly, true);
  const p = await account("imem");
  assert.equal((await join(p, info.invite.code)).json.error, "members_only");
  // No longer a game master: their link stops with them.
  await call(`/campaigns/${w.cid}/members/${mod.id}`, gm, "PUT", { role: "player" });
  assert.equal((await fetch(`${URL_}/t/${info.invite.code}`)).status, 404);
});

test("a constellation that asks first: the seat is saved until they're let in", { skip }, async () => {
  const w = await world(gm, "Careful Few");
  await pool.query("update constellations set visibility = 'approval' where id = $1", [w.id]);
  const code = (await invite(gm, w.cid)).json.invite.code;
  const [p, q] = [await account("iask"), await account("iask2")];
  assert.equal((await call(`/invites/${code}`, p)).json.asks, true);
  assert.equal((await join(p, code)).json.status, "asked");
  assert.equal((await join(q, code)).json.status, "asked");
  assert.equal((await call(`/campaigns/${w.cid}`, p)).status, 404);
  const m = await mine(p);
  assert.deepEqual([m.campaigns.length, m.waiting[0].name], [0, "The Sunken Crypt"]);
  assert.equal((await call(`/campaigns/${w.cid}/invite`, gm)).json.joined[0].waiting, true);
  assert.ok((await cx(`/${w.id}/requests/${p.id}/approve`, gm, "POST", {})).status < 300);
  assert.ok((await cx(`/${w.id}/requests/${q.id}/deny`, gm, "POST", {})).status < 300);
  assert.deepEqual([(await mine(p)).campaigns.length, (await mine(p)).waiting.length], [1, 0]);
  assert.deepEqual([(await mine(q)).campaigns.length, (await mine(q)).waiting.length], [0, 0]);
  assert.equal((await call(`/campaigns/${w.cid}/invite`, gm)).json.invite.uses, 1, "the turned-down seat is free again");
});

test("a table only some roles see: the link can give a harmless role, never a powerful one", { skip }, async () => {
  const w = await world(gm, "Guild Hall");
  const role = async (name: string, permissions: string[]) => {
    const r = await cx(`/${w.id}/roles`, gm, "POST", { name, color: "lagoon", permissions });
    return (r.json.constellation ?? r.json).roles.find((x: any) => x.name === name).id as string;
  };
  const adventurer = await role("Adventurer", []);
  const boss = await role("Boss", ["ban", "manageRoles", "manageNebulas"]);
  await pool.query("update nebulas set visibility = 'roles', role_ids = array[$1,$2]::uuid[] where id = $3", [adventurer, boss, w.nebula.id]);
  const info = (await invite(gm, w.cid)).json;
  assert.deepEqual(info.roleGate.names.sort(), ["Adventurer", "Boss"]);
  assert.deepEqual(info.roleGate.canGive.map((r: any) => r.name), ["Adventurer"]);
  const lost = await account("ilost");
  assert.equal((await join(lost, info.invite.code)).json.hidden, true, "joined, but can't see the table");
  assert.equal((await invite(gm, w.cid, { days: 7, maxUses: 6, roleId: boss } as never)).status, 403);
  const code = (await invite(gm, w.cid, { days: 7, maxUses: 6, roleId: adventurer } as never)).json.invite.code;
  const p = await account("irole");
  assert.equal((await join(p, code)).json.hidden, false);
  assert.equal((await call(`/campaigns/${w.cid}`, p)).status, 200);
  // The role grew powers after the link was made: it isn't handed out any more.
  await pool.query("update constellation_roles set permissions = array['ban'] where id = $1", [adventurer]);
  const late = await account("irole2");
  assert.equal((await join(late, code)).json.hidden, true);
  const held = await pool.query("select 1 from constellation_member_roles where user_id = $1", [late.id]);
  assert.equal(held.rowCount, 0);
});
