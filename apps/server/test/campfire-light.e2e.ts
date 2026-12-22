// Campfire 1.1: lighting, line of sight, doors and explored areas. Mostly "is it never sent?",
// from the player's side: the table, scenes, live events, routes that could be probed. Run like campfire.e2e.ts:
//
//   GLOFLY_E2E_URL=http://localhost:4000 npx tsx --env-file=../../.env --test test/campfire-light.e2e.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { io, type Socket } from "socket.io-client";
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



let gm: Who, p1: Who, p2: Who, other: Who;
let groupId: string, cid: string, sceneId: string;
let lyra: string, wren: string, tLyra: string, tWren: string, gob: string;
const CELL = 70;
const at = (cx: number, cy: number) => ({ x: cx * CELL, y: cy * CELL });
const pt = (cx: number, cy: number): [number, number] => [cx * CELL, cy * CELL];

const sockets: Socket[] = [];
async function listen(who: Who, features = ["campfire", "campfire2", "campfire3"]) {
  const events: { name: string; data: any }[] = [];
  const socket: Socket = io(URL_!, { auth: { token: who.token, version: "1.1.0", features }, transports: ["websocket"], forceNew: true });
  sockets.push(socket);
  socket.onAny((name: string, data: any) => void events.push({ name, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on("connect", () => resolve());
    socket.on("connect_error", reject);
  });
  return { socket, events, of: (n: string) => events.filter((e) => e.name === n).map((e) => e.data), clear: () => void (events.length = 0) };
}
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const table = async (w: Who) => (await call(`/campfire/campaigns/${cid}`, { token: w.token })).json;
const here = (w: Who) => call(`/campfire/campaigns/${cid}/presence`, { method: "POST", token: w.token, body: {} });
const patchScene = async (body: unknown) => {
  const r = await call(`/campfire/scenes/${sceneId}`, { method: "PATCH", token: gm.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};
const move = (who: Who, id: string, p: { x: number; y: number }, path?: [number, number][]) => call(`/campfire/tokens/${id}`, { method: "PATCH", token: who.token, body: { ...p, ...(path ? { path } : {}) } });
const gmTok = async (body: unknown) => {
  const r = await call(`/campfire/scenes/${sceneId}/tokens`, { method: "POST", token: gm.token, body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.id as string;
};
const door = (who: Who, id: string, state: string) => call(`/campfire/scenes/${sceneId}/doors/${id}`, { method: "POST", token: who.token, body: { state } });

// 20 x 10 squares. A wall down the middle (x = 10) with a door at rows 4-5, a secret door at rows
// 7-8 and a window at rows 0-1. East: a goblin, a chest, a note. West: Lyra and Wren.
const walls = (state = "closed", playersOpen = true) => [
  { id: "win", points: [pt(10, 0), pt(10, 1)], kind: "window" },
  { id: "wa", points: [pt(10, 1), pt(10, 4)] },
  { id: "door", points: [pt(10, 4), pt(10, 5)], door: { state, playersOpen } },
  { id: "wb", points: [pt(10, 5), pt(10, 7)] },
  { id: "sec", points: [pt(10, 7), pt(10, 8)], door: { state: "closed", secret: true, playersOpen: true } },
  { id: "wc", points: [pt(10, 8), pt(10, 10)] },
  { id: "far", points: [pt(17, 6), pt(19, 6)] },
];
const map = (over: object = {}) => ({
  floors: [
    { id: "west", points: [pt(0, 0), pt(10, 0), pt(10, 10), pt(0, 10)], material: "stone" },
    { id: "east", points: [pt(10, 0), pt(20, 0), pt(20, 10), pt(10, 10)], material: "wood" },
  ],
  walls: walls(),
  objects: [{ id: "chest", kind: "chest", x: 17 * CELL, y: 8 * CELL, w: CELL, h: CELL, rotation: 0 }],
  notes: [{ id: "n", x: 1200, y: 600, text: "The goblin is asleep" }],
  ...over,
});

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  gm = await account("ligm");
  p1 = await account("lipone");
  p2 = await account("liptwo");
  other = await account("liother");
  for (const p of [p1, p2, other]) await befriend(gm, p);
  groupId = (await call("/conversations/group", { method: "POST", token: gm.token, body: { userIds: [p1.id, p2.id], name: "Lights" } })).json.conversation.id;
  cid = (await call("/campfire/campaigns", { method: "POST", token: gm.token, body: { home: { kind: "chat", id: groupId }, name: "Dark Crypt" } })).json.id;
  for (const p of [p1, p2]) await call(`/campfire/campaigns/${cid}`, { token: p.token });
  const s = await call(`/campfire/campaigns/${cid}/scenes`, { method: "POST", token: gm.token, body: { name: "Crypt", widthPx: 1400, heightPx: 700, built: map() } });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  sceneId = s.json.id;
  const pc = async (w: Who, name: string) => (await call(`/campfire/campaigns/${cid}/characters`, { method: "POST", token: w.token, body: { kind: "pc", name } })).json.id;
  lyra = await pc(p1, "Lyra");
  wren = await pc(p2, "Wren");
  tLyra = await gmTok({ ...at(8, 4), characterId: lyra });
  tWren = await gmTok({ ...at(1, 9), characterId: wren });
  gob = await gmTok({ ...at(12, 4), srdMonster: "goblin", name: "Skulk" }).catch(async () => gmTok({ ...at(12, 4), srdMonster: "aboleth", name: "Skulk", w: 1, h: 1 }));
});

after(async () => {
  for (const s of sockets) s.close();
  if (skip) return;
  await pool.query("delete from campfire_campaigns where conversation_id = any($1)", [[groupId]]);
  await pool.query("delete from conversations where id = any($1)", [[groupId]]);
  await pool.query("delete from users where id = any($1)", [[gm.id, p1.id, p2.id, other.id]]);
  await pool.end();
});

test("new scenes start in daylight with line of sight; older apps' scenes have no lighting", { skip }, async () => {
  assert.deepEqual((await table(gm)).scene.lighting, { mode: "daylight", los: true, remember: true });
  const r = await fetch(URL_ + `/campfire/campaigns/${cid}/scenes`, { method: "POST", headers: { ...H, "x-glofly-features": "threads,campfire,campfire2", authorization: `Bearer ${gm.token}` }, body: JSON.stringify({ name: "Old app" }) });
  const old = (await r.json()) as any;
  assert.equal(old.lighting, null);
  await call(`/campfire/scenes/${old.id}`, { method: "DELETE", token: gm.token });
});

test("behind a wall: no creature, note, chest, room, door setting or secret door is sent", { skip }, async () => {
  const p = await table(p1);
  const names = p.tokens.map((x: any) => x.name).sort();
  assert.deepEqual(names, ["Lyra", "Wren"]);
  const all = JSON.stringify([p.scene, p.vision, p.tokens, p.combat]);
  for (const secret of ["Skulk", gob, "asleep", "chest", "secret", '"far"', '"east"']) assert.ok(!all.includes(secret), `${secret} leaked`);
  const w = Object.fromEntries(p.scene.built.walls.map((x: any) => [x.id, x]));
  assert.equal(w.sec.door, undefined, "a secret door is just a wall");
  assert.equal(w.door.door.state, "closed");
  assert.ok(p.vision.shapes.bright.length > 0);
  // The window shows part of the east from a spot in front of it, so the room behind it is known then.
  assert.ok((await table(gm)).tokens.some((x: any) => x.id === gob));
  assert.equal((await table(gm)).vision, null);
});

test("the scene, token and attack routes hide it too", { skip }, async () => {
  const s = (await call(`/campfire/scenes/${sceneId}`, { token: p1.token })).json;
  assert.ok(!JSON.stringify(s).includes(gob));
  assert.equal((await call(`/campfire/tokens/${gob}/damage`, { method: "POST", token: p1.token, body: { amount: 1 } })).status, 404);
  const a = await call(`/campfire/campaigns/${cid}/attack`, { method: "POST", token: p1.token, body: { attackerTokenId: tLyra, targetTokenId: gob, attack: { name: "Bow", toHit: "1d20+5", damage: "1d8", damageType: "piercing", kind: "ranged" } } });
  assert.equal(a.status, 404);
});

test("live: opening the door shows the goblin, closing it takes it away, and its moves stay secret", { skip }, async () => {
  const a = await listen(p1);
  const old = await listen(p1, ["campfire", "campfire2"]);
  await here(p1);
  await here(gm);
  await move(gm, gob, at(13, 4));
  await wait();
  assert.ok(!JSON.stringify(a.events).includes(gob), "a hidden creature's move says nothing, not even its id");
  assert.equal((await door(p1, "door", "open")).status, 403, "too far away");
  assert.equal((await move(p1, tLyra, at(9, 4))).status, 200);
  a.clear();
  old.clear();
  assert.equal((await door(p1, "door", "open")).status, 200);
  await wait();
  assert.ok(a.of("campfire:fog").at(-1).tokens.some((x: any) => x.id === gob));
  assert.ok(old.of("campfire:fog").at(-1).tokens.some((x: any) => x.id === gob), "older apps hear it as fog");
  // It steps out of sight: a delete; and back: it's there again.
  a.clear();
  await move(gm, gob, at(11, 9));
  await wait();
  assert.deepEqual(a.of("campfire:token").map((e: any) => e.op), ["delete"]);
  a.clear();
  await move(gm, gob, at(12, 9));
  await wait();
  assert.ok(!JSON.stringify(a.events).includes(gob));
  await move(gm, gob, at(13, 4));
  await wait();
  assert.equal(a.of("campfire:token").at(-1).op, "upsert");
  a.clear();
  assert.equal((await door(p1, "door", "closed")).status, 200);
  await wait();
  assert.ok(!a.of("campfire:fog").at(-1).tokens.some((x: any) => x.id === gob));
  assert.ok(!JSON.stringify(await table(p1)).includes(gob));
  // The numbers never skip, for new and older apps alike.
  for (const l of [a, old]) {
    const seqs = l.events.filter((e) => e.data?.campaignId === cid).map((e) => e.data.seq);
    for (let i = 1; i < seqs.length; i++) assert.equal(seqs[i], seqs[i - 1] + 1);
  }
});

test("a GM's drag shows a creature only while it's in view", { skip }, async () => {
  const a = await listen(p1);
  const g = await listen(gm);
  await here(p1);
  await move(gm, gob, at(13, 4));
  await wait();
  a.clear();
  g.socket.emit("campfire:move", { tokenId: gob, ...at(5, 5) });
  await wait();
  assert.ok(JSON.stringify(a.events).includes(gob), "dragged into view");
  a.clear();
  g.socket.emit("campfire:move", { tokenId: gob, ...at(14, 5) });
  await wait();
  assert.equal(a.of("campfire:token").at(-1)?.op, "delete", "and out again, with no ghost left");
});

test("dragging your own token shows nothing new until it's dropped", { skip }, async () => {
  const a = await listen(p1);
  await here(p1);
  await wait(100);
  a.clear();
  a.socket.emit("campfire:move", { tokenId: tLyra, ...at(13, 5) });
  await wait();
  assert.ok(!JSON.stringify(a.events).includes(gob));
  assert.ok(!JSON.stringify(await table(p1)).includes(gob));
});

test("walls and closed doors stop players, not the GM; round them is fine", { skip }, async () => {
  const through = await move(p1, tLyra, at(11, 2));
  assert.equal(through.status, 403);
  assert.equal(through.json.error, "blocked");
  assert.equal((await move(p1, tLyra, at(11, 0))).status, 403, "windows too");
  assert.equal((await move(gm, tLyra, at(11, 2))).status, 200);
  assert.equal((await move(gm, tLyra, at(9, 4))).status, 200);
  await door(gm, "door", "open");
  assert.equal((await move(p1, tLyra, at(11, 7))).status, 403, "straight through the wall");
  assert.equal((await move(p1, tLyra, at(11, 7), [[11.5 * CELL, 4.5 * CELL]])).status, 200, "through the open door and down");
  assert.equal((await move(p1, tLyra, at(9, 4), [[11.5 * CELL, 4.5 * CELL]])).status, 200);
  await door(gm, "door", "closed");
});

test("explored places stay on the map; what moves there afterwards doesn't show", { skip }, async () => {
  const p = await table(p1);
  assert.ok(p.scene.built.floors.some((f: any) => f.id === "east"), "she has been east");
  assert.ok(!p.tokens.some((x: any) => x.id === gob));
  assert.ok(p.vision.explored.runs.length > 0);
  const row = await pool.query("select length(bits) n from campfire_explored where scene_id = $1 and user_id = $2", [sceneId, p1.id]);
  assert.equal(row.rows[0].n, 25);
  // A door she can't see changes: she still has it as she left it.
  assert.equal((await move(p1, tLyra, at(1, 1))).status, 200);
  await patchScene({ built: map({ walls: [...walls(), { id: "block", points: [pt(5, 0), pt(5, 10)] }] }) });
  await door(gm, "door", "locked");
  const later = await table(p1);
  assert.equal(later.scene.built.walls.find((w: any) => w.id === "door").door.state, "closed");
  await patchScene({ built: map() });
  // Forget: back to what she sees now.
  assert.equal((await call(`/campfire/scenes/${sceneId}/forget`, { method: "POST", token: p1.token })).status, 403);
  assert.equal((await call(`/campfire/scenes/${sceneId}/forget`, { method: "POST", token: gm.token })).status, 200);
  assert.ok(!JSON.stringify((await table(p1)).scene.built).includes("chest"));
});

test("own sight or the whole party's", { skip }, async () => {
  await move(gm, tLyra, at(1, 1));
  await move(gm, tWren, at(15, 2));
  assert.ok(!(await table(p1)).tokens.some((x: any) => x.id === gob));
  assert.ok((await table(p2)).tokens.some((x: any) => x.id === gob));
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "party" } } });
  assert.ok((await table(p1)).tokens.some((x: any) => x.id === gob));
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "own" } } });
  assert.ok(!(await table(p1)).tokens.some((x: any) => x.id === gob));
});

test("darkness: a torch from the sheet, darkvision, and being blinded", { skip }, async () => {
  await patchScene({ lighting: { mode: "dark", los: true, remember: true }, built: map({ walls: [] }) });
  await move(gm, tLyra, at(8, 5));
  await move(gm, tWren, at(1, 9));
  await move(gm, gob, at(11, 5));
  const sees = async (w = p1) => (await table(w)).tokens.some((x: any) => x.id === gob);
  assert.equal(await sees(), false, "nothing to see by");
  const light = (preset: string | null, w = p1, id = tLyra) => call(`/campfire/tokens/${id}/light`, { method: "POST", token: w.token, body: { preset } });
  assert.equal((await light("torch")).status, 403, "no torch on the sheet");
  assert.equal((await move(p1, tLyra, { ...at(8, 5), light: { bright: 300, dim: 600 } } as never)).status, 403, "a player can't set a light by hand");
  const sheet = (await call(`/campfire/characters/${lyra}`, { token: p1.token })).json.sheet;
  sheet.inventory = [{ id: "t", name: "Torch", qty: 3, notes: "" }];
  assert.equal((await call(`/campfire/characters/${lyra}`, { method: "PATCH", token: p1.token, body: { sheet } })).status, 200);
  assert.equal((await light("torch")).status, 200);
  assert.equal(await sees(), true, "lit by her torch, 15 ft away");
  assert.ok((await table(p1)).vision.glows.length === 1);
  assert.ok([403, 404].includes((await light(null, p2)).status), "someone else's torch");
  assert.equal((await light(null)).status, 200);
  assert.equal(await sees(), false);
  sheet.senses = "Darkvision 60 ft";
  await call(`/campfire/characters/${lyra}`, { method: "PATCH", token: p1.token, body: { sheet } });
  assert.equal(await sees(), true, "darkvision");
  const v = (await table(p1)).vision;
  assert.equal(v.shapes.bright.length, 0);
  assert.ok(v.shapes.dark.length > 0);
  await call(`/campfire/tokens/${tLyra}`, { method: "PATCH", token: gm.token, body: { conditions: ["blinded"] } });
  assert.equal(await sees(), false, "blinded");
  await call(`/campfire/tokens/${tLyra}`, { method: "PATCH", token: gm.token, body: { conditions: [], vision: { darkvision: 0, blindsight: 10, truesight: 0 } } });
  assert.equal(await sees(), false, "the GM's senses win over the sheet's");
  assert.equal((await table(p1)).tokens.find((x: any) => x.id === tLyra).vision, undefined, "and aren't sent to players");
  await call(`/campfire/tokens/${tLyra}`, { method: "PATCH", token: gm.token, body: { vision: null } });
});

test("a hidden creature's light doesn't give it away, nor do lights out of sight", { skip }, async () => {
  await patchScene({ built: map({ lights: [{ id: "lamp", x: 1300, y: 100, bright: 5, dim: 10, color: "#ff0000", flicker: true, on: true }] }) });
  await call(`/campfire/tokens/${gob}`, { method: "PATCH", token: gm.token, body: { ...at(6, 5), layer: "gm", light: { bright: 20, dim: 40, color: "#00ff00", from: "gm" } } });
  const p = JSON.stringify(await table(p1));
  assert.ok(!p.includes("#00ff00"));
  assert.ok(!p.includes("#ff0000"));
  assert.ok(!p.includes("lamp"));
  await call(`/campfire/tokens/${gob}`, { method: "PATCH", token: gm.token, body: { ...at(13, 4), layer: "tokens", light: null } });
  await patchScene({ lighting: { mode: "daylight", los: true, remember: true }, built: map() });
});

test("See as a player shows their view and explores nothing for them", { skip }, async () => {
  await call(`/campfire/scenes/${sceneId}/forget`, { method: "POST", token: gm.token });
  await move(gm, tLyra, at(9, 4));
  const mine = await table(p1);
  const as = await call(`/campfire/scenes/${sceneId}/view-as/${p1.id}`, { token: gm.token });
  assert.equal(as.status, 200, JSON.stringify(as.json));
  assert.deepEqual(as.json.tokens.map((x: any) => x.id).sort(), mine.tokens.map((x: any) => x.id).sort());
  assert.deepEqual(as.json.vision, mine.vision);
  assert.equal((await call(`/campfire/scenes/${sceneId}/view-as/${p1.id}`, { token: p2.token })).status, 403);
  assert.equal((await call(`/campfire/scenes/${sceneId}/view-as/${other.id}`, { token: gm.token })).status, 404);
});

test("secret doors can't be found by asking; they open for the GM and then show", { skip }, async () => {
  await move(gm, tLyra, at(9, 7));
  const secret = await door(p1, "sec", "open");
  const none = await door(p1, "nope", "open");
  assert.deepEqual([secret.status, secret.json.message], [none.status, none.json.message]);
  assert.equal((await door(p1, "wb", "open")).status, 404);
  assert.equal((await door(gm, "sec", "open")).status, 200);
  assert.equal((await table(p1)).scene.built.walls.find((w: any) => w.id === "sec").door.state, "open");
  await door(gm, "sec", "closed");
});

test("locked doors: ask, the GM sets a DC (kept from the player), roll once, open", { skip }, async () => {
  await patchScene({ built: map({ walls: walls("locked") }) });
  await move(gm, tLyra, at(9, 4));
  assert.equal((await door(p1, "door", "open")).json.error, "locked");
  assert.equal((await door(p1, "door", "locked")).status, 403);
  const ask = (w: Who, tokenId: string, id = "door") => call(`/campfire/scenes/${sceneId}/doors/${id}/request`, { method: "POST", token: w.token, body: { tokenId, kind: "pick" } });
  assert.equal((await ask(p2, tLyra)).status === 201, false, "not with someone else's token");
  assert.equal((await ask(p1, tLyra, "sec")).status, 404);
  const r = await ask(p1, tLyra);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.requests[0].id;
  assert.equal((await table(gm)).requests.length, 1);
  assert.equal((await table(p2)).requests.length, 0);
  assert.equal((await call(`/campfire/requests/${id}/roll`, { method: "POST", token: p1.token })).status, 409, "no DC yet");
  assert.equal((await call(`/campfire/requests/${id}/dc`, { method: "POST", token: p1.token, body: { dc: 1 } })).status, 403);
  assert.equal((await call(`/campfire/requests/${id}/dc`, { method: "POST", token: gm.token, body: { dc: 17 } })).status, 200);
  assert.equal((await table(p1)).requests[0].dc, 0, "set, but not what it is");
  const rolls = await Promise.all([1, 2, 3].map(() => call(`/campfire/requests/${id}/roll`, { method: "POST", token: p1.token })));
  assert.equal(rolls.filter((x) => x.status === 200).length, 1, "one roll, however fast they click");
  assert.ok((await table(gm)).requests[0].total >= 1);
  assert.equal((await door(gm, "door", "open")).status, 200);
  assert.equal((await table(gm)).requests.length, 0);
});

test("the turn order lists only creatures in sight", { skip }, async () => {
  await door(gm, "door", "closed");
  await call(`/campfire/campaigns/${cid}/combat`, { method: "POST", token: gm.token, body: { op: "start", tokenIds: [tLyra, gob] } });
  assert.deepEqual((await table(p1)).combat.entries.map((e: any) => e.tokenId), [tLyra]);
  const a = await listen(p1);
  await here(p1);
  await door(gm, "door", "open");
  await wait();
  assert.equal(a.of("campfire:combat").at(-1).combat.entries.length, 2);
  await call(`/campfire/campaigns/${cid}/combat`, { method: "POST", token: gm.token, body: { op: "end" } });
});

test("an older app saving the map keeps its lights, windows and secret doors", { skip }, async () => {
  await patchScene({ built: map({ lights: [{ id: "lamp", x: 100, y: 100, bright: 20, dim: 40, color: "#ffb347", flicker: true, on: true }] }) });
  const plain = map({ walls: walls().map((w: any) => ({ id: w.id, points: w.points, ...(w.door ? { door: { state: w.door.state } } : {}) })) });
  const r = await fetch(URL_ + `/campfire/scenes/${sceneId}`, { method: "PATCH", headers: { ...H, "x-glofly-features": "threads,campfire,campfire2", authorization: `Bearer ${gm.token}` }, body: JSON.stringify({ built: plain }) });
  assert.equal(r.status, 200);
  const b = (await table(gm)).scene.built;
  assert.equal(b.lights.length, 1);
  assert.equal(b.walls.find((w: any) => w.id === "win").kind, "window");
  assert.equal(b.walls.find((w: any) => w.id === "sec").door.secret, true);
});

// ── From the independent review (Dec 22) ──

test("moves can't be used to ask what's out of sight, or to walk round the map's edge", { skip }, async () => {
  await patchScene({ built: map({ walls: [...walls(), { id: "e1", points: [pt(15, 0), pt(15, 4)] }, { id: "e2", points: [pt(15, 4), pt(15, 6)], door: { state: "closed" } }, { id: "e3", points: [pt(15, 6), pt(15, 10)] }] }) });
  await call(`/campfire/scenes/${sceneId}/forget`, { method: "POST", token: gm.token });
  await move(gm, tLyra, at(8, 4));
  const round: [number, number][] = [pt(8.5, 10.5), pt(16, 10.5), pt(16, 5)];
  assert.equal((await move(p1, tLyra, at(16, 5), round)).status, 403, "off the map");
  assert.equal((await move(p1, tLyra, { x: 8 * CELL, y: 5000 })).status, 403);
  await door(gm, "door", "open");
  // Out to the far door and back, or a step to the side by way of it: the same answer open or closed.
  const out: [number, number][] = [pt(12, 4.5), pt(14, 5), pt(16.5, 5), pt(14, 5), pt(12, 4.5)];
  const ask = async () => [(await move(p1, tLyra, at(8, 4), out)).status, (await move(p1, tLyra, at(8, 5), out)).status];
  await door(gm, "door", "closed");
  const shut = await ask();
  await door(gm, "e2", "open");
  await move(gm, tLyra, at(8, 4));
  assert.deepEqual(await ask(), shut);
  await patchScene({ built: map() });
  await move(gm, tLyra, at(8, 4));
});

test("initiative rolled for a creature out of sight is only the GM's", { skip }, async () => {
  const a = await listen(p1);
  await here(p1);
  await call(`/campfire/campaigns/${cid}/combat`, { method: "POST", token: gm.token, body: { op: "start", tokenIds: [tLyra, gob] } });
  await call(`/campfire/tokens/${gob}`, { method: "PATCH", token: gm.token, body: { controlledBy: [gm.id] } });
  await call(`/campfire/campaigns/${cid}/combat`, { method: "POST", token: gm.token, body: { op: "rollAll" } });
  await wait();
  assert.ok(!JSON.stringify(a.events).includes("Skulk"));
  assert.ok(!JSON.stringify((await call(`/campfire/campaigns/${cid}/rolls`, { token: p1.token })).json).includes("Skulk"));
  await call(`/campfire/campaigns/${cid}/combat`, { method: "POST", token: gm.token, body: { op: "end" } });
});

test("a secret door opened or closed out of sight looks as it last did", { skip }, async () => {
  const sec = async () => (await table(p1)).scene.built.walls.find((w: any) => w.id === "sec");
  await move(gm, tLyra, at(8, 7));
  assert.equal((await sec()).door, undefined, "a wall");
  await patchScene({ built: map({ walls: [...walls(), { id: "room", points: [pt(3, 0), pt(3, 10)] }] }) });
  await move(gm, tLyra, at(1, 2));
  await door(gm, "sec", "open");
  assert.equal((await sec()).door, undefined, "still a wall");
  await move(gm, tLyra, at(8, 7));
  assert.equal((await sec()).door.state, "open", "now she sees it");
  await move(gm, tLyra, at(1, 2));
  await door(gm, "sec", "closed");
  assert.equal((await sec()).door.state, "open", "as she remembers it");
  await move(gm, tLyra, at(8, 7));
  assert.equal((await sec()).door, undefined, "a wall again");
  assert.ok(!JSON.stringify(await table(p1)).includes("secret"));
});

test("a door on the other side of a wall is out of reach", { skip }, async () => {
  await patchScene({ built: map({ walls: [...walls(), { id: "nook", points: [pt(9, 3), pt(9, 6)] }] }), lighting: { mode: "daylight", los: true, remember: true } });
  await move(gm, tLyra, { x: 9 * CELL - CELL - 0, y: 4 * CELL });
  await move(gm, tWren, at(9, 5));
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "party" } } });
  assert.equal((await door(p1, "door", "open")).status, 403);
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "own" } } });
  await move(gm, tWren, at(1, 9));
});

test("a secret door's place in the list doesn't tell; closing it unseen changes nothing", { skip }, async () => {
  const ids = async () => (await table(p1)).scene.built.walls.map((w: any) => w.id);
  await patchScene({ built: map(), lighting: { mode: "daylight", los: true, remember: true } });
  await move(gm, tLyra, at(8, 5));
  const order = walls().map((w) => w.id);
  const got = await ids();
  assert.ok(got.includes("sec") && got.includes("door"));
  assert.deepEqual(got, order.filter((x) => got.includes(x)));
  await door(gm, "sec", "open");
  const sec = async () => (await table(p1)).scene.built.walls.find((w: any) => w.id === "sec");
  const before = await sec();
  await patchScene({ built: map({ walls: [...walls().map((w: any) => (w.id === "sec" ? { ...w, door: { ...w.door, state: "open" } } : w)), { id: "room", points: [pt(3, 0), pt(3, 10)] }] }) });
  await move(gm, tLyra, at(1, 2));
  await door(gm, "sec", "closed");
  assert.deepEqual(await sec(), before);
  await patchScene({ built: map() });
});

test("a door never seen can't be asked about on the way past; a token past the edge can come back", { skip }, async () => {
  await call(`/campfire/scenes/${sceneId}/forget`, { method: "POST", token: gm.token });
  const nook = (state: string) => [...walls(), { id: "k1", points: [pt(4, 3), pt(9, 3)] }, { id: "k2", points: [pt(6, 3), pt(6, 0)], door: { state } }, { id: "k3", points: [pt(4, 3), pt(4, 0)] }];
  const past = async (state: string) => {
    await patchScene({ built: map({ walls: nook(state) }) });
    await move(gm, tLyra, at(1, 5));
    return (await move(p1, tLyra, at(9, 5), [pt(3, 2), pt(5, 1), pt(7, 1), pt(9.5, 2)])).status;
  };
  assert.equal(await past("open"), await past("closed"));
  await patchScene({ built: map() });
  await move(gm, tLyra, { x: -60, y: 5 * CELL });
  assert.equal((await move(p1, tLyra, at(1, 5))).status, 200);
  await move(gm, tLyra, at(8, 4));
});

test("a monster the game master runs doesn't lend its eyes to players", { skip }, async () => {
  await patchScene({ built: map(), lighting: { mode: "daylight", los: true, remember: true } });
  await call(`/campfire/tokens/${gob}`, { method: "PATCH", token: gm.token, body: { controlledBy: [gm.id], ...at(14, 5) } });
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "party" } } });
  await move(gm, tLyra, at(8, 4));
  assert.ok(!(await table(p1)).tokens.some((t: any) => t.id === gob));
  await call(`/campfire/campaigns/${cid}`, { method: "PATCH", token: gm.token, body: { settings: { partyVision: "own" } } });
});

test("a crowd of requests: nothing fails, and what's saved still reaches everyone", { skip }, async () => {
  const line = (i: number) => [[(i * 37) % 1400, (i * 53) % 700], [((i * 37) % 1400) + 7, ((i * 53 + 13) % 700)]];
  await patchScene({ built: { floors: [], objects: [], notes: [], walls: Array.from({ length: 900 }, (_, i) => ({ id: `d${i}`, points: line(i), door: { state: "closed" } })), lights: [] }, lighting: { mode: "dark", los: true, remember: true } });
  const a = await listen(gm);
  await here(gm);
  const crowd = Promise.all(Array.from({ length: 150 }, (_, i) => call(`/campfire/campaigns/${cid}`, { token: i % 2 ? p1.token : p2.token })));
  let last = 0;
  for (let i = 0; i < 10; i++) {
    last = 300 + i * 7;
    assert.equal((await move(gm, tWren, { x: last, y: 300 })).status, 200);
  }
  const all = await crowd;
  assert.deepEqual(all.filter((r) => ![200, 429].includes(r.status)), []);
  await wait();
  assert.equal(a.of("campfire:token").filter((e: any) => e.token?.id === tWren).at(-1)?.token.x, last);
  await patchScene({ built: map(), lighting: { mode: "daylight", los: true, remember: true } });
  await move(gm, tWren, at(1, 9));
});

test("too many walls or doors are refused; heavy maps stay quick for everyone else", { skip }, async () => {
  const line = (n: number, i: number) => Array.from({ length: n }, (_, k) => [(i * 37 + k * 7) % 1400, (i * 53 + ((k * 13) % 90)) % 700]);
  const built = (w: unknown[], lights: unknown[] = []) => ({ floors: [], objects: [], notes: [], walls: w, lights });
  const save = (b: unknown) => call(`/campfire/scenes/${sceneId}`, { method: "PATCH", token: gm.token, body: { built: b, lighting: { mode: "dark", los: true, remember: true } } });
  assert.equal((await save(built(Array.from({ length: 41 }, (_, i) => ({ id: `z${i}`, points: line(200, i) }))))).status, 413);
  assert.equal((await save(built(Array.from({ length: 1001 }, (_, i) => ({ id: `z${i}`, points: line(2, i), door: { state: "closed" } }))))).status, 413);
  const lights = Array.from({ length: 200 }, (_, i) => ({ id: `y${i}`, x: (i * 97) % 1400, y: (i * 61) % 700, bright: 300, dim: 600, color: "#ffb347", flicker: false, on: true }));
  let worst = 0;
  let on = true;
  const watch = (async () => {
    while (on) {
      const t = performance.now();
      await call("/health");
      worst = Math.max(worst, performance.now() - t);
      await wait(20);
    }
  })();
  const heavy = await save(built([...Array.from({ length: 35 }, (_, i) => ({ id: `z${i}`, points: line(200, i), line: true })), ...Array.from({ length: 900 }, (_, i) => ({ id: `d${i}`, points: line(2, i), door: { state: "closed" } }))], lights));
  assert.equal(heavy.status, 200, JSON.stringify(heavy.json).slice(0, 200));
  await Promise.all(Array.from({ length: 30 }, () => table(p1)));
  on = false;
  await watch;
  assert.ok(worst < 2500, `someone else waited ${worst | 0} ms`);
  await patchScene({ built: map(), lighting: { mode: "daylight", los: true, remember: true } });
});

test("a big imported map (5,000 walls) saves and loads", { skip }, async () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, line: true, points: [[(i % 100) * 14, Math.floor(i / 100) * 13], [(i % 100) * 14 + 7, Math.floor(i / 100) * 13]] }));
  const out = await patchScene({ built: { floors: [], walls: many, objects: [], notes: [] } });
  assert.equal(out.built.walls.length, 5000);
  const t0 = Date.now();
  const p = await table(p1);
  assert.equal(p.scene.built.walls.length, 0, "lines over a picture aren't sent to players");
  assert.ok(Date.now() - t0 < 3000);
});
