// Campfire 1.1, the last pieces: people at the table, familiars and summons, reactions and
// opportunity attacks, homebrew monsters in rows, backups, copies. Run like campfire.e2e.ts:
//
//   GLOFLY_E2E_URL=http://localhost:4000 npx tsx --env-file=../../.env --test test/campfire-table.e2e.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import sharp from "sharp";
import { io, type Socket } from "socket.io-client";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ ? "set GLOFLY_E2E_URL to a running dev server" : false;
const tag = randomBytes(3).toString("hex");
type Who = { id: string; token: string; username: string };
let pool: pg.Pool;
let gm: Who, p1: Who, p2: Who;
let group: string, cid: string, scene: string, pc1: string, pc2: string, tok1: string, tok2: string;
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
const C = 70;
const put = (who: Who, id: string, x: number, y: number, more = {}) => call(`/tokens/${id}`, who, "PATCH", { x: x * C, y: y * C, ...more });
const make = async (body: object) => (await call(`/scenes/${scene}/tokens`, gm, "POST", body)).json;
const combat = (who: Who, body: object) => call(`/campaigns/${cid}/combat`, who, "POST", body);
const attack = (id: string, name: string, kind = "melee") => ({ id, name, kind, ability: "str", proficient: true, bonus: 0, fixedToHit: null, damage: "1d8", damageAbility: true, damageType: "slashing", range: "", notes: "" });

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  gm = await account("tgm");
  p1 = await account("tpone");
  p2 = await account("tptwo");
  for (const p of [p1, p2]) {
    await api("/friends/requests", gm, "POST", { username: p.username });
    await api(`/friends/requests/${(await api("/friends", p)).json.incoming[0].id}/accept`, p, "POST");
  }
  group = (await api("/conversations/group", gm, "POST", { userIds: [p1.id, p2.id], name: "Table" })).json.conversation.id;
  cid = (await call("/campaigns", gm, "POST", { home: { kind: "chat", id: group }, name: "Ember Queen" })).json.id;
  for (const p of [p1, p2]) await call(`/campaigns/${cid}`, p);
  scene = (await call(`/campaigns/${cid}/scenes`, gm, "POST", { name: "Hall", widthPx: 1400, heightPx: 1400 })).json.id;
  const hero = (name: string) => ({ kind: "pc", name, sheet: { hp: { current: 30, max: 30, temp: 0 }, abilities: { str: 16, dex: 12, con: 10, int: 10, wis: 10, cha: 10 }, attacks: [attack("a1", "Longsword"), attack("a2", "Bow", "ranged")] } });
  pc1 = (await call(`/campaigns/${cid}/characters`, p1, "POST", hero("Lyra"))).json.id;
  pc2 = (await call(`/campaigns/${cid}/characters`, p2, "POST", hero("Wren"))).json.id;
  tok1 = (await make({ characterId: pc1, x: 5 * C, y: 5 * C })).id;
  tok2 = (await make({ characterId: pc2, x: 1 * C, y: 12 * C })).id;
  for (const p of [gm, p1, p2]) await call(`/campaigns/${cid}/presence`, p, "POST", {});
});
after(async () => {
  for (const s of sockets) s.close();
  if (skip) return;
  await pool.query("delete from conversations where id = $1", [group]);
  await pool.query("delete from users where id = any($1)", [[gm.id, p1.id, p2.id]]);
  await pool.end();
});

test("people: who's here, who was removed and by whom; letting them back", { skip }, async () => {
  assert.equal((await call(`/campaigns/${cid}/people`, p1)).status, 403);
  await call(`/campaigns/${cid}/members/${p2.id}/remove`, gm, "POST", { removed: true });
  const r = (await call(`/campaigns/${cid}/people`, gm)).json;
  assert.deepEqual(r.people.map((p: any) => [p.user.id, p.role, p.removable]), [[gm.id, "gm", false], [p1.id, "player", true]]);
  assert.deepEqual(r.removed.map((p: any) => [p.user.id, p.removedBy, p.characters]), [[p2.id, "tgm", ["Wren"]]]);
  await call(`/campaigns/${cid}/members/${p2.id}/remove`, gm, "POST", { removed: false });
  assert.equal((await call(`/campaigns/${cid}/people`, gm)).json.removed.length, 0);
  assert.equal((await call(`/campaigns/${cid}`, p2)).status, 200);
  await call(`/campaigns/${cid}/presence`, p2, "POST", {});
});

let owl: { character: any; token: any };
test("familiars: players call them, only for their own character, and only small beasts", { skip }, async () => {
  const add = (who: Who, body: object) => call(`/campaigns/${cid}/companions`, who, "POST", body);
  assert.equal((await add(p1, { characterId: pc1, slug: "adult-red-dragon" })).status, 403);
  assert.equal((await add(p1, { characterId: pc2, slug: "owl" })).status, 403, "someone else's character");
  const choices = (await call(`/campaigns/${cid}/companions/choices?q=`, p1)).json;
  assert.equal(choices.rule, "familiars");
  assert.ok(choices.monsters.some((m: any) => m.slug === "owl") && !choices.monsters.some((m: any) => m.slug === "goblin"));
  const r = await add(p1, { characterId: pc1, slug: "owl", name: "Pip" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  owl = r.json;
  assert.deepEqual([owl.character.name, owl.character.companionOf, owl.character.ownerId, owl.character.full], ["Pip", pc1, p1.id, true]);
  assert.ok(Math.abs(owl.token.x - 5 * C) <= C * 2 && Math.abs(owl.token.y - 5 * C) <= C * 2 && !(owl.token.x === 5 * C && owl.token.y === 5 * C), "beside its master");
  // Its player moves it and opens its sheet; other players don't get the sheet.
  assert.equal((await put(p1, owl.token.id, 6, 6)).status, 200);
  assert.equal((await call(`/characters/${owl.character.id}`, p2)).status, 404);
  assert.equal((await call(`/companions/${owl.character.id}`, p2, "DELETE")).status, 404);
  // Its numbers are the stat block's: a player can't make it tougher.
  const sheet = (await call(`/characters/${owl.character.id}`, p1)).json.sheet;
  const up = (await call(`/characters/${owl.character.id}`, p1, "PATCH", { sheet: { ...sheet, ac: 30, hp: { current: 99, max: 99, temp: 0 } } })).json.sheet;
  assert.deepEqual([up.ac, up.hp.max], [sheet.ac, sheet.hp.max]);
  await call(`/campaigns/${cid}`, gm, "PATCH", { settings: { summons: "gm" } });
  assert.equal((await add(p1, { characterId: pc1, slug: "owl" })).status, 403);
  await call(`/campaigns/${cid}`, gm, "PATCH", { settings: { summons: "any" } });
  const wolf = await add(p1, { characterId: pc1, slug: "wolf" });
  assert.equal(wolf.status, 201);
  assert.equal((await call(`/companions/${wolf.json.character.id}`, p1, "DELETE")).status, 200);
  assert.ok(!(await call(`/campaigns/${cid}`, gm)).json.tokens.some((k: any) => k.id === wolf.json.token.id));
  for (let i = 0; i < 7; i++) await add(p1, { characterId: pc1, slug: "rat" });
  assert.equal((await add(p1, { characterId: pc1, slug: "rat" })).status, 409, "eight at once");
  for (const c of (await call(`/campaigns/${cid}`, gm)).json.characters.filter((c: any) => c.name === "Rat")) await call(`/companions/${c.id}`, gm, "DELETE");
});

let ogre: any;
test("a game master hands a creature to a player and takes it back", { skip }, async () => {
  ogre = await make({ srdMonster: "ogre", x: 9 * C, y: 1 * C });
  const hand = (who: Who, userId: string | null) => call(`/campaigns/${cid}/companions/hand`, who, "POST", { tokenId: ogre.id, userId });
  assert.equal((await hand(p1, p1.id)).status, 403);
  const hear = await listen(p1);
  assert.equal((await hand(gm, p1.id)).status, 200);
  assert.equal((await call(`/characters/${ogre.characterId}`, p1)).status, 200);
  assert.equal((await put(p1, ogre.id, 9, 2)).status, 200);
  assert.equal((await call(`/companions/${ogre.characterId}`, p1, "DELETE")).status, 409, "not theirs to delete");
  await hand(gm, null);
  await wait();
  assert.equal((await call(`/characters/${ogre.characterId}`, p1)).status, 404);
  assert.equal((await put(p1, ogre.id, 9, 3)).status, 403);
  assert.ok(hear.some((e) => e.name === "campfire:character" && e.d.op === "delete" && e.d.characterId === ogre.characterId), "their app forgets the sheet");
});

test("opportunity attacks: leaving reach asks whoever runs the creature, once per round", { skip }, async () => {
  await put(gm, ogre.id, 6, 5);
  await put(gm, owl.token.id, 12, 12);
  await call(`/tokens/${tok1}`, gm, "PATCH", { x: 5 * C, y: 5 * C });
  await combat(gm, { op: "start", tokenIds: [ogre.id, tok1, tok2] });
  await combat(gm, { op: "set", tokenId: ogre.id, init: 20 });
  await combat(gm, { op: "set", tokenId: tok1, init: 10 });
  await combat(gm, { op: "set", tokenId: tok2, init: 5 });
  let c = (await call(`/campaigns/${cid}`, gm)).json.combat;
  while (c.current !== ogre.id) c = (await combat(gm, { op: "next" })).json.combat;
  const [g, a, b] = [await listen(gm), await listen(p1), await listen(p2)];
  const asked = (l: { name: string; d: any }[]) => l.filter((e) => e.name === "campfire:opportunity").map((e) => e.d.opportunity);
  // The ogre walks off: Lyra is asked, nobody else.
  await put(gm, ogre.id, 7, 5);
  await wait();
  assert.deepEqual([asked(a).length, asked(b).length, asked(g).length], [1, 0, 0]);
  const opp = asked(a)[0];
  assert.deepEqual([opp.reactorTokenId, opp.moverTokenId, opp.attacks], [tok1, ogre.id, [{ id: "a1", name: "Longsword" }]]);
  assert.equal((await call(`/campaigns/${cid}/opportunity/${opp.id}`, p2, "POST", { attackId: "a1" })).status, 404, "not theirs");
  assert.equal((await call(`/campaigns/${cid}/opportunity/${opp.id}`, p1, "POST", { attackId: "a2" })).status, 400, "a bow isn't melee");
  const hit = await call(`/campaigns/${cid}/opportunity/${opp.id}`, p1, "POST", { attackId: "a1" });
  assert.equal(hit.status, 200, JSON.stringify(hit.json));
  assert.ok(typeof hit.json.hit === "boolean");
  assert.equal((await call(`/campaigns/${cid}/opportunity/${opp.id}`, p1, "POST", { attackId: "a1" })).status, 404, "once");
  assert.equal((await call(`/campaigns/${cid}`, p2)).json.combat.entries.find((e: any) => e.tokenId === tok1).reacted, true);
  // Its reaction is spent: no second chance this round.
  await put(gm, ogre.id, 6, 5);
  await put(gm, ogre.id, 8, 5);
  await wait();
  assert.equal(asked(a).length, 1);
  // Lyra's turn: her reaction is back. She disengages: nobody's asked. An ogre has a 5 ft reach.
  await put(gm, ogre.id, 6, 5);
  await combat(gm, { op: "next" });
  assert.ok(!(await call(`/campaigns/${cid}`, p1)).json.combat.entries.find((e: any) => e.tokenId === tok1).reacted);
  assert.equal((await combat(p2, { op: "disengage" })).status, 403);
  assert.equal((await combat(p1, { op: "disengage" })).status, 200);
  await put(p1, tok1, 3, 5);
  await wait();
  assert.equal(asked(g).length, 0);
  // Next round she just walks: the game master is asked. The reaction can be marked by hand too.
  for (let i = 0; i < 3; i++) await combat(gm, { op: "next" });
  await put(gm, tok1, 5, 5);
  assert.equal((await combat(p1, { op: "reaction", tokenId: ogre.id, used: true })).status, 403);
  await put(p1, tok1, 3, 5);
  await wait();
  assert.equal(asked(g).length, 1);
  assert.equal((await call(`/campaigns/${cid}/opportunity/${asked(g)[0].id}`, gm, "POST", { pass: true })).status, 200);
  await call(`/campaigns/${cid}`, gm, "PATCH", { settings: { opportunityAttacks: false } });
  await put(gm, tok1, 5, 5);
  await put(p1, tok1, 3, 5);
  await wait();
  assert.equal(asked(g).length, 1, "turned off");
  await call(`/campaigns/${cid}`, gm, "PATCH", { settings: { opportunityAttacks: true } });
});

test("opportunity attacks never give away a creature a player can't see", { skip }, async () => {
  const lurker = await make({ srdMonster: "goblin", x: 4 * C, y: 5 * C, layer: "gm" });
  await combat(gm, { op: "add", tokenIds: [lurker.id] });
  let c = (await call(`/campaigns/${cid}`, gm)).json.combat;
  while (c.current !== lurker.id) c = (await combat(gm, { op: "next" })).json.combat;
  const a = await listen(p1);
  await put(gm, lurker.id, 12, 5);
  await wait();
  assert.ok(!a.some((e) => e.name === "campfire:opportunity"));
  assert.ok(!JSON.stringify(a).includes(lurker.id));
  await call(`/tokens/${lurker.id}`, gm, "DELETE");
  await combat(gm, { op: "end" });
});

let brew: string;
test("homebrew monsters: a stat block of their own, placed from a table row", { skip }, async () => {
  brew = (await call(`/campaigns/${cid}/homebrew`, gm, "POST", { kind: "monster", name: "Ember Hound", data: { cr: 3, type: "fiend", text: "" } })).json.id;
  assert.equal((await call(`/homebrew/${brew}/stat-block`, p1, "POST", { slug: "wolf" })).status, 403);
  const made = await call(`/homebrew/${brew}/stat-block`, gm, "POST", { slug: "wolf" });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const table = await call(`/campaigns/${cid}/tables`, gm, "POST", { name: "Embers", dice: "1d2", rows: [{ min: 1, max: 2, text: "Hounds", monster: { slug: brew, name: "Ember Hound", count: "2" } }] });
  assert.equal(table.status, 201, JSON.stringify(table.json));
  const rolled = (await call(`/campaigns/${cid}/tables/roll`, gm, "POST", { tableId: table.json.id })).json;
  assert.deepEqual(rolled.steps[0].monster, { slug: brew, name: "Ember Hound", count: 2 });
  const tk = await make({ homebrewId: brew, x: 2 * C, y: 2 * C, layer: "gm" });
  assert.equal(tk.name, "Ember Hound");
  const ch = (await call(`/characters/${tk.characterId}`, gm)).json;
  assert.ok(ch.id !== made.json.characterId && ch.sheet.attacks.length > 0 && ch.sheet.monster.type === "fiend");
});

test("a copy of a scene: walls, lights and creatures with their own stat blocks, without the party", { skip }, async () => {
  const built = { floors: [], objects: [], notes: [], walls: [{ id: "w1", points: [[0, 700], [1400, 700]], thickness: 8, kind: "wall" }], lights: [{ id: "l1", x: 100, y: 100, bright: 20, dim: 40, color: "#ffb347", flicker: true, on: true }] };
  await call(`/scenes/${scene}`, gm, "PATCH", { built, lighting: { mode: "dark", los: true, remember: true } });
  assert.equal((await call(`/scenes/${scene}/duplicate`, p1, "POST", {})).status, 403);
  const r = await call(`/scenes/${scene}/duplicate`, gm, "POST", {});
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const copy = (await call(`/scenes/${r.json.id}`, gm)).json;
  assert.deepEqual([copy.scene.name, copy.scene.lighting.mode, copy.scene.built.walls.length, copy.scene.built.lights.length], ["Hall (copy)", "dark", 1, 1]);
  const names = copy.tokens.map((k: any) => k.name);
  assert.ok(names.includes("Ogre") && names.includes("Ember Hound") && !names.includes("Lyra") && !names.includes("Pip"), names.join());
  assert.notEqual(copy.tokens.find((k: any) => k.name === "Ogre").characterId, ogre.characterId);
  await call(`/scenes/${r.json.id}`, gm, "DELETE");
});

test("a backup: only for game masters, and it comes back whole in a new campaign", { skip }, async () => {
  const pic = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#335" } }).png().toBuffer();
  const upload = async (to: string, kind: string, data: Buffer, restore = false) => (await call(`/campaigns/${to}/files?kind=${kind}${restore ? "&restore=1" : ""}`, gm, "POST", data)).json;
  const map = (await upload(cid, "map", pic)).id;
  await call(`/scenes/${scene}`, gm, "PATCH", { backgroundFileId: map });
  await call(`/campaigns/${cid}/handouts`, gm, "POST", { title: "Letter", body: "Dear Lyra", shared: "some", sharedWith: [p1.id], imageFileId: map });
  await call(`/campaigns/${cid}/quests`, gm, "POST", { title: "Find the bell" });
  assert.equal((await call(`/campaigns/${cid}/backup`, p1)).status, 403);
  const backup = (await call(`/campaigns/${cid}/backup`, gm)).json;
  assert.deepEqual([backup.files.length, backup.files[0].id, backup.scenes.length], [1, map, 1]);

  const fresh = (await call("/campaigns", gm, "POST", { home: { kind: "chat", id: group }, name: "Restored" })).json.id;
  const newMap = (await upload(fresh, "map", pic, true)).id;
  const restore = (to: string, b: object, files = { [map]: newMap }) => call(`/campaigns/${to}/restore`, gm, "POST", { backup: b, files });
  assert.equal((await restore(cid, backup)).status, 409, "never over a campaign with something in it");
  assert.equal((await restore(fresh, { ...backup, glofly: "x" })).status, 400);
  assert.equal((await restore(fresh, { ...backup, version: 99 })).status, 400);
  const r = await restore(fresh, backup);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const s = (await call(`/campaigns/${fresh}`, gm)).json;
  assert.equal(s.campaign.settings.summons, "any");
  assert.equal(s.scene.backgroundFileId, newMap);
  assert.deepEqual([s.scene.built.walls.length, s.scene.built.lights.length, s.scene.lighting.mode], [1, 1, "dark"]);
  const lyra = s.characters.find((c: any) => c.name === "Lyra");
  const pip = s.characters.find((c: any) => c.name === "Pip");
  assert.deepEqual([lyra.ownerId, pip.ownerId, pip.companionOf], [p1.id, p1.id, lyra.id]);
  assert.equal(s.tokens.find((k: any) => k.name === "Lyra").characterId, lyra.id);
  const hb = (await call(`/campaigns/${fresh}/homebrew`, gm)).json.homebrew[0];
  assert.ok(s.characters.some((c: any) => c.id === hb.data.characterId), "its stat block came along");
  assert.equal((await call(`/campaigns/${fresh}/tables`, gm)).json.tables[0].rows[0].monster.slug, hb.id);
  assert.equal(s.handouts.length, 1);
  assert.equal((await call(`/campaigns/${fresh}/files?kind=map&restore=1`, gm, "POST", pic)).status, 409, "the wide upload door is shut again");
  // The first campaign is untouched.
  assert.equal((await call(`/campaigns/${cid}`, gm)).json.characters.length, backup.characters.length);
});

test("a backup someone changed can't reach other campaigns or people", { skip }, async () => {
  const backup = (await call(`/campaigns/${cid}/backup`, gm)).json;
  const map = backup.files[0].id;
  const stranger = await account("tstranger");
  const to = (await call("/campaigns", gm, "POST", { home: { kind: "chat", id: group }, name: "Forged" })).json.id;
  const forged = structuredClone(backup);
  forged.characters.find((c: any) => c.name === "Lyra").ownerId = stranger.id;
  forged.scenes[0].tokens.find((k: any) => k.name === "Ogre").controlledBy = [stranger.id];
  forged.scenes[0].tokens[0].characterId = pc1; // an id from the other campaign that isn't a character in the file
  forged.characters = forged.characters.filter((c: any) => c.id !== pc1 || c.name === "Lyra");
  forged.settings = { showMonsterHp: "exact", admin: true };
  forged.activeSceneId = randomUUID();
  // The file map points at a picture of the first campaign.
  const r = await call(`/campaigns/${to}/restore`, gm, "POST", { backup: forged, files: { [map]: map } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const s = (await call(`/campaigns/${to}`, gm)).json;
  assert.equal(s.scene.backgroundFileId, null, "only files uploaded to this campaign");
  assert.equal(s.characters.find((c: any) => c.name === "Lyra").ownerId, gm.id);
  assert.deepEqual(s.tokens.find((k: any) => k.name === "Ogre").controlledBy, []);
  const ids = new Set(s.characters.map((c: any) => c.id));
  assert.ok(s.tokens.every((k: any) => !k.characterId || ids.has(k.characterId)));
  await pool.query("delete from users where id = $1", [stranger.id]);
});

test("a copy of a campaign, whole or without the party", { skip }, async () => {
  assert.equal((await call(`/campaigns/${cid}/duplicate`, p1, "POST", { name: "Mine now" })).status, 403);
  const whole = await call(`/campaigns/${cid}/duplicate`, gm, "POST", { name: "Ember Queen (copy)" });
  assert.equal(whole.status, 201, JSON.stringify(whole.json));
  const w = (await call(`/campaigns/${whole.json.id}`, gm)).json;
  assert.ok(w.characters.some((c: any) => c.name === "Lyra"));
  const r = await fetch(`${URL_}/campfire/files/${w.scene.backgroundFileId}`, { headers: { authorization: `Bearer ${gm.token}` } });
  assert.deepEqual([r.status, r.headers.get("content-type")], [200, "image/webp"]);
  const again = await call(`/campaigns/${cid}/duplicate`, gm, "POST", { name: "Second run", fresh: true });
  const f = (await call(`/campaigns/${again.json.id}`, gm)).json;
  assert.deepEqual(f.characters.filter((c: any) => c.kind === "pc" || c.ownerId), []);
  assert.ok(f.tokens.some((k: any) => k.name === "Ogre") && !f.tokens.some((k: any) => k.name === "Lyra" || k.name === "Pip"));
});

test("reveal a room: every player keeps it, nobody gets what's past its doors", { skip }, async () => {
  const room = [[210, 210], [630, 210], [630, 630], [210, 630]];
  const wall = (id: string, a: number[], b: number[], door?: object) => ({ id, points: [a, b], thickness: 8, kind: "wall", ...(door ? { door } : {}) });
  const built = { floors: [], objects: [], notes: [], lights: [], walls: [wall("a", room[0], room[1]), wall("b", room[1], room[2]), wall("c", room[2], room[3], { state: "open" }), wall("d", room[3], room[0])] };
  const s = (await call(`/campaigns/${cid}/scenes`, gm, "POST", { name: "Room", widthPx: 1400, heightPx: 1400, built, lighting: { mode: "dark", los: true, remember: true } })).json.id;
  const reveal = (who: Who, x: number, y: number) => call(`/scenes/${s}/reveal-room`, who, "POST", { x, y });
  assert.equal((await reveal(p1, 400, 400)).status, 403);
  assert.equal((await reveal(gm, 1000, 1000)).status, 409, "outdoors isn't a room");
  assert.equal((await reveal(gm, 400, 400)).status, 200);
  await call(`/campaigns/${cid}/scenes/${s}/activate`, gm, "POST");
  for (const p of [p1, p2]) {
    const v = (await call(`/campaigns/${cid}`, p)).json;
    const squares = v.vision.explored.runs ?? v.vision.explored;
    assert.ok(JSON.stringify(squares).length > 10, "they have it");
    assert.equal(v.scene.built.walls.length, 4);
  }
  await call(`/scenes/${s}`, gm, "PATCH", { lighting: { mode: "dark", los: true, remember: false } });
  assert.equal((await reveal(gm, 400, 400)).status, 409);
});

test("a lent creature: only its own token changes hands, and what it is stays the game master's", { skip }, async () => {
  await call(`/campaigns/${cid}/scenes/${scene}/activate`, gm, "POST");
  const near = await make({ srdMonster: "guard", x: 6 * C, y: 8 * C });
  const far = await make({ characterId: near.characterId, x: 12 * C, y: 1 * C });
  assert.equal(far.characterId, near.characterId, "two tokens, one stat block");
  const r = await call(`/campaigns/${cid}/companions/hand`, gm, "POST", { tokenId: near.id, userId: p1.id });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.notEqual(r.json.characterId, far.characterId, "it has its own now");
  assert.equal((await put(p1, near.id, 6, 9)).status, 200);
  assert.ok((await put(p1, far.id, 12, 2)).status >= 400, "the other guard isn't theirs");
  const lent = (await call(`/characters/${r.json.characterId}`, p1)).json;
  const cheat = structuredClone(lent.sheet);
  cheat.abilities.str = 30;
  cheat.attacks = [{ ...attack("x", "Doom"), damage: "20d12", bonus: 40 }];
  cheat.hp = { current: 3, max: 900, temp: 0 };
  cheat.conditions = ["prone"];
  const after = (await call(`/characters/${lent.id}`, p1, "PATCH", { sheet: cheat })).json.sheet;
  assert.deepEqual([after.abilities.str, after.attacks, after.hp.max], [lent.sheet.abilities.str, lent.sheet.attacks, lent.sheet.hp.max]);
  assert.deepEqual([after.hp.current, after.conditions], [3, ["prone"]]);
  assert.equal((await call(`/characters/${lent.id}`, p1, "DELETE")).status, 403);
  assert.equal((await call(`/characters/${lent.id}`, gm)).status, 200, "still there");
  for (const k of [near, far]) await call(`/tokens/${k.id}`, gm, "DELETE");
});

test("one reaction, however many times the answer is sent", { skip }, async () => {
  const got = await listen(p1);
  const foe = await make({ srdMonster: "guard", x: 6 * C, y: 5 * C });
  await put(gm, tok1, 5, 5);
  const start = await combat(gm, { op: "start", tokenIds: [foe.id, tok1] });
  assert.equal(start.status, 200, JSON.stringify(start.json));
  let c = start.json.combat;
  for (let i = 0; i < 6 && (c.rolling || c.entries[c.turn].tokenId !== foe.id); i++) {
    if (c.entries.some((e: any) => e.init === null)) for (const [who, id] of [[p1, tok1], [gm, foe.id]] as const) await combat(who, { op: "roll", tokenId: id });
    c = (await combat(gm, { op: "next" })).json.combat;
  }
  await put(gm, foe.id, 10, 5);
  await wait(600);
  const o = got.filter((g) => g.name === "campfire:opportunity").at(-1)?.d.opportunity;
  assert.ok(o, "she's asked");
  const said = await Promise.all([1, 2, 3].map(() => call(`/campaigns/${cid}/opportunity/${o.id}`, p1, "POST", { attackId: "a1" })));
  assert.equal(said.filter((r) => r.status === 200).length, 1, said.map((r) => r.status).join());
  await combat(gm, { op: "end" });
  await call(`/tokens/${foe.id}`, gm, "DELETE");
});

test("someone taken off the table isn't in its copy", { skip }, async () => {
  assert.ok((await call(`/campaigns/${cid}/members/${p2.id}/remove`, gm, "POST", { removed: true })).status < 300);
  const copy = await call(`/campaigns/${cid}/duplicate`, gm, "POST", { name: "Without Wren" });
  assert.equal(copy.status, 201, JSON.stringify(copy.json));
  assert.equal((await call(`/campaigns/${copy.json.id}`, p2)).status, 404);
  assert.equal((await call(`/campaigns/${copy.json.id}`, gm)).json.characters.find((c: any) => c.name === "Wren").ownerId, gm.id);
  await call(`/campaigns/${cid}/members/${p2.id}/remove`, gm, "POST", { removed: false });
});

test("damaged backups are refused, and a flood of its files too", { skip }, async () => {
  const backup = (await call(`/campaigns/${cid}/backup`, gm)).json;
  const to = (await call("/campaigns", gm, "POST", { home: { kind: "chat", id: group }, name: "Broken" })).json.id;
  const twice = structuredClone(backup);
  twice.characters.push(twice.characters[0]);
  assert.equal((await call(`/campaigns/${to}/restore`, gm, "POST", { backup: twice, files: {} })).status, 413);
  const deep = JSON.stringify({ backup, files: {} }).replace('"progress":null', `"progress":${"[".repeat(50_000)}${"]".repeat(50_000)}`);
  const r = await fetch(`${URL_}/campfire/campaigns/${to}/restore`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${gm.token}` }, body: deep });
  assert.ok(r.status >= 400 && r.status < 500, String(r.status));
  const png = await sharp(randomBytes(900 * 900 * 3), { raw: { width: 900, height: 900, channels: 3 } }).png().toBuffer();
  const many = await Promise.all(Array.from({ length: 12 }, () => call(`/campaigns/${to}/files?kind=map&restore=1`, gm, "POST", png)));
  assert.ok(many.some((x) => x.status === 201) && many.some((x) => x.status === 503), many.map((x) => x.status).join());
  assert.equal((await call(`/campaigns/${to}/files?kind=map&restore=1`, gm, "POST", png)).status, 201, "one at a time goes on");
});
