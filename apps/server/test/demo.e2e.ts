// 1.0.1 demo accounts, against a real server with Postgres and Redis. Run like threads.e2e.ts.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createClient } from "redis";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ ? "set GLOFLY_E2E_URL to a running dev server" : false;
const H = { "content-type": "application/json", "x-glofly-version": "1.0.1", "x-glofly-features": "threads,constellations,campfire" };

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { ...H };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(URL_ + path, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, json };
}

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  // Each run starts a few demos (5 an hour per address).
  const redis = createClient({ url: process.env.REDIS_URL });
  await redis.connect();
  for await (const keys of redis.scanIterator({ MATCH: "rl:demo:*", COUNT: 100 })) {
    const list = Array.isArray(keys) ? keys : [keys];
    if (list.length) await redis.del(list);
  }
  await redis.quit();
});

test("Try the demo: a world with Riley, Sam, chats, Night Owls and a Campfire table", { skip }, async () => {
  const start = await call("/demo/start", { method: "POST", body: {} });
  assert.equal(start.status, 201, JSON.stringify(start.json));
  assert.equal(start.json.user.displayName, "Riley");
  assert.equal(start.json.user.demo.kind, "visitor");
  const T = start.json.token as string;

  const me = await call("/demo/me", { token: T });
  assert.equal(me.json.demo.who, "riley");
  const code = new URL(me.json.demo.samLink).searchParams.get("demo");
  const sam = await call("/demo/join", { method: "POST", body: { code } });
  assert.equal(sam.status, 200, JSON.stringify(sam.json));
  assert.equal(sam.json.user.displayName, "Sam");
  assert.equal((await call("/demo/join", { method: "POST", body: { code: randomBytes(24).toString("base64url") } })).status, 404);

  const convs = await call("/conversations", { token: T });
  const names = (convs.json.conversations as any[]).map((c) => c.name ?? c.partner?.displayName);
  for (const n of ["Chip Mullins", "Maya", "Friday Squad", "Sam"]) assert.ok(names.includes(n), `${n} in ${names}`);

  const cs = await call("/constellations", { token: T });
  assert.equal(cs.json.constellations[0].name, "Night Owls");
  const detail = await call(`/constellations/${cs.json.constellations[0].id}`, { token: T });
  const kinds = (detail.json.constellation.nebulas as any[]).map((n) => n.kind);
  for (const k of ["text", "forum", "voice"]) assert.ok(kinds.includes(k));
  const campfire = (detail.json.constellation.nebulas as any[]).find((n) => n.name === "Campfire");
  const tables = await call(`/campfire/homes/nebula/${campfire.conversationId}/campaigns`, { token: T });
  assert.equal(tables.json.campaigns[0].name, "The Lantern Road");
});

test("A demo stays in its own world", { skip }, async () => {
  const a = (await call("/demo/start", { method: "POST", body: {} })).json;
  const b = (await call("/demo/start", { method: "POST", body: {} })).json;
  // Searching finds only your own world's people.
  const found = await call(`/users/search?q=${b.user.username.slice(0, 6)}`, { token: a.token });
  assert.ok(!(found.json.results as any[]).some((u) => u.id === b.user.id));
  // A friend request across worlds looks like "not found".
  const req = await call("/friends/requests", { method: "POST", token: a.token, body: { username: b.user.username } });
  assert.equal(req.status, 404);
  // The guard: email, password, invites, bots, going public, reports.
  const cid = (await call("/constellations", { token: a.token })).json.constellations[0].id;
  for (const [path, method, body] of [
    ["/account/password", "POST", { currentPassword: "x", newPassword: "something-long-1" }],
    ["/account/delete", "POST", { password: "x" }],
    ["/friends/invite", "POST", { email: "someone@example.com" }],
    [`/constellations/${cid}/invites`, "POST", { userIds: [] }],
    [`/constellations/${cid}/integrations/keys`, "POST", {}],
    [`/constellations/${cid}`, "PATCH", { visibility: "public" }],
    ["/reports", "POST", {}],
  ] as const) {
    const r = await call(path, { method, body, token: a.token });
    assert.equal(r.status, 403, `${method} ${path}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.error, "demo");
  }
});

test("Demo friends answer", { skip }, async () => {
  const s = (await call("/demo/start", { method: "POST", body: {} })).json;
  const convs = (await call("/conversations", { token: s.token })).json.conversations as any[];
  const maya = convs.find((c) => c.partner?.displayName === "Maya");
  assert.equal((await call(`/conversations/${maya.id}/messages`, { method: "POST", token: s.token, body: { body: "pizza or tacos?" } })).status, 201);
  let reply: any = null;
  for (let i = 0; i < 20 && !reply; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const list = (await call(`/conversations/${maya.id}/messages`, { token: s.token })).json.messages as any[];
    const last = list[list.length - 1];
    if (last.senderId !== s.user.id) reply = last;
  }
  assert.ok(reply, "Maya answered");
});
