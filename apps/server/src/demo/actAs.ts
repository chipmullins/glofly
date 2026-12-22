import { createSession } from "../auth/sessions";

// 1.0.2 demo round: the demo friends (and Riley, for Try a round) do things through Glofly's own
// API, over the server's loopback address, exactly as an app would: every rule, check, live update
// and fallback for older apps applies, and nothing here can do what the app couldn't. Each one
// gets a short, non-persistent session ("Glofly demo") that goes away with their demo world.
// Only ever used for accounts inside a demo world (live.ts, round.ts check that first).

const PORT = Number(process.env.PORT ?? 4000);
const BASE = `http://127.0.0.1:${PORT}`;
const tokens = new Map<string, { token: string; at: number }>();
const TOKEN_MS = 20 * 60 * 60_000;
// The demo friends are the server itself acting, so they're never "too old" for Control's minimum
// app version (and demo accounts never count in Control's numbers, version lists included).
const ACTOR_VERSION = "999.0.0";

async function tokenFor(userId: string): Promise<string> {
  const hit = tokens.get(userId);
  if (hit && Date.now() - hit.at < TOKEN_MS) return hit.token;
  const s = await createSession(userId, false, "Glofly demo", ACTOR_VERSION, "desktop");
  if (tokens.size > 5000) tokens.clear();
  tokens.set(userId, { token: s.token, at: Date.now() });
  return s.token;
}

export type Acted = { ok: boolean; status: number; json: Record<string, unknown> | null };

/** One request as this demo account. Never throws. */
export async function actAs(userId: string, method: string, path: string, body?: unknown, raw?: { data: Buffer; type: string }): Promise<Acted> {
  try {
    const token = await tokenFor(userId);
    const r = await fetch(BASE + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "x-glofly-version": ACTOR_VERSION,
        "x-glofly-features": "threads,constellations,campfire,campfire2,campfire3",
        ...(raw ? { "content-type": raw.type } : body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: raw ? new Uint8Array(raw.data) : body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status === 401) tokens.delete(userId);
    const text = await r.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    return { ok: r.ok, status: r.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}
