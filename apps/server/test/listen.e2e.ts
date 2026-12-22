// Listen together (1.1): the shared queue in a call, and what older apps hear. Needs LiveKit set up
// (any address: nobody connects). Run like campfire.e2e.ts:
//
//   GLOFLY_E2E_URL=http://localhost:4000 npx tsx --env-file=../../.env --test test/listen.e2e.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { io, type Socket } from "socket.io-client";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ || !process.env.LIVEKIT_URL ? "set GLOFLY_E2E_URL and LIVEKIT_URL" : false;
const tag = randomBytes(3).toString("hex");
type Who = { id: string; token: string; username: string };
let pool: pg.Pool;
let a: Who, b: Who, c: Who;
let group: string, callId: string;
const sockets: Socket[] = [];
async function call(path: string, token?: string, method = "GET", body?: unknown) {
  const r = await fetch(URL_ + path, { method, headers: { "content-type": "application/json", "x-glofly-version": "1.1.0", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}
async function account(name: string): Promise<Who> {
  const username = `${name}${tag}`;
  const r = await call("/auth/register", undefined, "POST", { email: `${username}@example.com`, username, displayName: name, password: "glofly-e2e-" + tag, birthday: "1995-05-14", acceptTerms: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { id: r.json.user.id, token: r.json.token, username };
}
async function listen(who: Who, features: string[]) {
  const got: any[] = [];
  const s = io(URL_!, { auth: { token: who.token, version: "1.1.0", features }, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  s.on("watch:updated", (d: any) => got.push(d));
  await new Promise<void>((ok, no) => (s.on("connect", () => ok()), s.on("connect_error", no)));
  return got;
}
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const add = (who: Who, link: string) => call(`/calls/${callId}/listen?sites=3`, who.token, "POST", { link });
const queue = (who: Who, body: unknown) => call(`/calls/${callId}/listen/queue?sites=3`, who.token, "POST", body);
const YT = (n: number) => `https://youtu.be/${"abcdefghij"}${n}`;

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  a = await account("lsa");
  b = await account("lsb");
  c = await account("lsc");
  for (const p of [b, c]) {
    await call("/friends/requests", a.token, "POST", { username: p.username });
    const r = (await call("/friends", p.token)).json.incoming[0];
    await call(`/friends/requests/${r.id}/accept`, p.token, "POST");
  }
  group = (await call("/conversations/group", a.token, "POST", { userIds: [b.id, c.id], name: "Songs" })).json.conversation.id;
  callId = (await call("/calls", a.token, "POST", { conversationId: group, video: false })).json.call.id;
  assert.equal((await call(`/calls/${callId}/join`, b.token, "POST")).status, 200);
});
after(async () => {
  for (const s of sockets) s.close();
  if (skip) return;
  await pool.query("delete from conversations where id = $1", [group]);
  await pool.query("delete from users where id = any($1)", [[a.id, b.id, c.id]]);
  await pool.end();
});

test("only people in the call, and only song links", { skip }, async () => {
  assert.equal((await add(c, YT(1))).status, 403, "in the group, not in the call");
  for (const bad of ["https://open.spotify.com/track/1", "https://soundcloud.com/a/sets/b", "https://on.soundcloud.com/x", "", null]) assert.equal((await add(a, bad as string)).status, 400, String(bad));
  assert.equal((await queue(a, { op: "next" })).status, 409, "nothing on yet");
});

test("the first song plays, the rest wait; anyone reorders, plays and removes", { skip }, async () => {
  const first = await add(a, YT(1));
  assert.equal(first.status, 201, JSON.stringify(first.json));
  assert.equal(first.json.watch.listen.queue.length, 0);
  for (const n of [2, 3, 4]) await add(n % 2 ? a : b, YT(n));
  let q = (await call(`/calls/${callId}/watch?sites=3`, b.token)).json.watch.listen.queue;
  assert.deepEqual(q.map((t: any) => [t.videoId.at(-1), t.addedBy === a.id]), [["2", false], ["3", true], ["4", false]]);
  q = (await queue(b, { op: "move", id: q[2].id, to: 0 })).json.watch.listen.queue;
  assert.deepEqual(q.map((t: any) => t.videoId.at(-1)), ["4", "2", "3"]);
  q = (await queue(b, { op: "remove", id: q[1].id })).json.watch.listen.queue;
  assert.deepEqual(q.map((t: any) => t.videoId.at(-1)), ["4", "3"]);
  const now = (await queue(a, { op: "play", id: q[1].id })).json.watch;
  assert.deepEqual([now.videoId.at(-1), now.listen.queue.map((t: any) => t.videoId.at(-1))], ["3", ["4"]]);
  assert.equal((await queue(a, { op: "remove", id: "11111111-1111-4111-8111-111111111111" })).status, 200, "already gone: nothing breaks");
  for (const bad of [{ op: "move", id: q[0].id }, { op: "x" }, { op: "play", id: "1" }, { op: "move", id: q[0].id, to: 1e9 }]) assert.equal((await queue(a, bad)).status, 400);
});

test("a song that ends is followed by the next, for everyone at once", { skip }, async () => {
  const hear = await listen(b, ["watchSites", "watchKick", "listen"]);
  const s = (await call(`/calls/${callId}/watch?sites=3`, a.token)).json.watch;
  await call(`/calls/${callId}/watch/report`, a.token, "POST", { videoId: s.videoId, durationSec: 60 });
  await call(`/calls/${callId}/watch/control?sites=3`, b.token, "POST", { action: "seek", to: 59 });
  await wait(1800);
  const last = hear.at(-1).watch;
  assert.deepEqual([last.videoId.at(-1), last.playing, last.listen.queue.length], ["4", true, 0]);
});

test("older apps: a YouTube song is a video, a SoundCloud song is nothing", { skip }, async () => {
  const old = await listen(b, ["watchSites", "watchKick"]);
  const r = await add(a, "https://soundcloud.com/firefly-band/rain");
  assert.equal(r.status, 201, JSON.stringify(r.json));
  await wait();
  assert.equal(old.at(-1).watch.site, "youtube", "still the YouTube song");
  await queue(a, { op: "next" });
  await wait();
  assert.equal(old.at(-1).watch, null);
  assert.equal((await call(`/calls/${callId}/watch?sites=2`, b.token)).json.watch, null);
  assert.equal((await call(`/calls/${callId}/watch?sites=3`, b.token)).json.watch.videoId, "firefly-band/rain");
});

test("the end of the queue stops; a new song starts at once; stop clears it", { skip }, async () => {
  assert.equal((await queue(a, { op: "next" })).json.watch.playing, false);
  const again = (await add(b, YT(7))).json.watch;
  assert.deepEqual([again.playing, again.videoId.at(-1)], [true, "7"]);
  assert.equal((await call(`/calls/${callId}/watch?sites=3`, b.token, "DELETE")).json.watch, null);
  const lines = (await call(`/conversations/${group}/messages`, a.token)).json.messages.filter((m: any) => m.eventLine5?.type === "listen");
  assert.equal(lines.length, 1, "one line in the chat, however many songs");
  assert.match(lines[0].body, /started listening/);
});
