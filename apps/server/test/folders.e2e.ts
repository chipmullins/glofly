// 0.12.0 folders on the constellations rail + new joins at the bottom. Run like threads.e2e.ts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { clearSignupLimit } from "./e2eLimits";

const URL_ = process.env.GLOFLY_E2E_URL;
const skip = !URL_ ? "set GLOFLY_E2E_URL to a running dev server" : false;
const H = { "content-type": "application/json", "x-glofly-version": "0.9.3", "x-glofly-features": "threads" };
const PASSWORD = "glofly-e2e-" + randomBytes(4).toString("hex");
const tag = randomBytes(3).toString("hex");
// A 1×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

let pool: pg.Pool;
async function call(path: string, opts: { method?: string; body?: unknown; token?: string; raw?: Buffer } = {}) {
  const headers: Record<string, string> = { ...H };
  if (opts.raw) headers["content-type"] = "application/octet-stream";
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(URL_ + path, {
    method: opts.method ?? "GET",
    headers,
    body: opts.raw ? new Uint8Array(opts.raw) : opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, json };
}
async function account(name: string) {
  const username = `${name}${tag}`;
  const r = await call("/auth/register", {
    method: "POST",
    body: { email: `${username}@example.com`, username, displayName: name, password: PASSWORD, birthday: "1995-05-14", acceptTerms: true },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { id: r.json.user.id as string, token: r.json.token as string, username };
}
async function befriend(a: { token: string; username: string }, b: { token: string; id: string; username: string }) {
  assert.equal((await call("/friends/requests", { method: "POST", token: a.token, body: { username: b.username } })).status < 300, true);
  const fromA = await call("/friends", { token: b.token });
  const req = fromA.json.incoming.find((p: any) => p.username === a.username);
  assert.ok(req);
  assert.equal((await call(`/friends/requests/${req.id}/accept`, { method: "POST", token: b.token })).status < 300, true);
}
const dm = async (token: string, userId: string) => (await call("/conversations/dm", { method: "POST", token, body: { userId } })).json.conversation.id as string;

let chip: Awaited<ReturnType<typeof account>>;
let maya: Awaited<ReturnType<typeof account>>;
const made: string[] = [];
const create = async (who: { token: string }, name: string) => {
  const r = await call("/constellations", { method: "POST", token: who.token, body: { name, template: "blank" } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  made.push(r.json.constellation.id);
  return r.json.constellation.id as string;
};

before(async () => {
  if (skip) return;
  await clearSignupLimit();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  chip = await account("chipf");
  maya = await account("mayaf");
});
after(async () => {
  if (skip) return;
  await pool.query("delete from constellations where id = any($1)", [made]);
  await pool.query("delete from users where id = any($1)", [[chip.id, maya.id]]);
  await pool.end();
});

test("folders are saved to the account, cleaned up, and come with the list", { skip }, async () => {
  const a = await create(chip, "Alpha");
  const b = await create(chip, "Bravo");
  const c = await create(chip, "Charlie");
  const other = await create(maya, "Not yours");
  const put = await call("/constellations/folders", {
    method: "PUT",
    token: chip.token,
    body: { folders: [{ id: "f1", name: " Games ", color: "#3b6fd9", ids: [a, b, other], open: true }, { id: "f2", name: "Solo", ids: [c] }] },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.folders, [{ id: "f1", name: "Games", color: "#3b6fd9", ids: [a, b], open: true }]);
  const list = await call("/constellations", { token: chip.token });
  assert.deepEqual(list.json.folders, put.json.folders);
  // Maya's folders are her own.
  assert.deepEqual((await call("/constellations/folders", { token: maya.token })).json.folders, []);
});

test("someone who arranged their constellations gets new ones at the bottom", { skip }, async () => {
  const mine = (await call("/constellations", { token: chip.token })).json.constellations.map((x: any) => x.id);
  assert.equal((await call("/constellations/order", { method: "PUT", token: chip.token, body: { ids: [...mine].reverse() } })).status < 300, true);
  const d = await create(chip, "Delta");
  const after = (await call("/constellations", { token: chip.token })).json.constellations.map((x: any) => x.id);
  assert.equal(after[after.length - 1], d);
});
