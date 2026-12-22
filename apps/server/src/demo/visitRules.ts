// 1.0.2 Control → Insights → Demo: the rules for what's recorded about a demo, with no imports so
// tests (and anything else) can use them without a database (visits.ts does the recording).

export const DEMO_MILESTONES = ["message", "reaction", "game", "nightOwls", "campfire", "round", "call", "voice", "watch", "thread", "look", "bts"] as const;
export type DemoMilestone = (typeof DEMO_MILESTONES)[number];

/** "portfolio", "site", "qr": the ?demo= value from the link, cleaned (letters, digits, - and _). */
export function cleanSource(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30);
  return s && s !== "1" && s !== "true" ? s : null;
}

/** The linking site's host name only ("chipmullins.com"), never the page or anything after it. */
export function cleanReferrer(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    const host = new URL(v).hostname.toLowerCase().replace(/^www\./, "");
    return host && host.length <= 100 ? host : null;
  } catch {
    return null;
  }
}

const ID = "[0-9a-f-]{36}";
const RULES: [string, RegExp, DemoMilestone | ((body: unknown) => DemoMilestone)][] = [
  ["POST", new RegExp(`^/conversations/${ID}/messages/?$`), (b) => ((b as { game?: unknown } | null)?.game ? "game" : "message")],
  ["POST", new RegExp(`^/conversations/${ID}/games/?$`), "game"],
  ["POST", new RegExp(`^/conversations/${ID}/messages/${ID}/move/?$`), "game"],
  ["PUT", new RegExp(`^/conversations/${ID}/messages/${ID}/reactions/`), "reaction"],
  ["POST", new RegExp(`^/conversations/${ID}/fireflies/?$`), "reaction"],
  ["POST", new RegExp(`^/calls/${ID}/watch/?$`), "watch"],
  ["POST", /^\/calls(\/|$)/, "call"],
  ["POST", new RegExp(`^/constellations/${ID}/nebulas/${ID}/threads/?$`), "thread"],
  ["POST", new RegExp(`^/constellations/${ID}/nebulas/${ID}/voice/?$`), "call"],
  ["GET", new RegExp(`^/constellations/${ID}(/|$)`), "nightOwls"],
  ["POST", /^\/campfire\//, "campfire"],
];

/** What a demo visitor's request shows they tried (or null). Exported for tests. */
export function milestoneFor(method: string, path: string, query: Record<string, unknown>, body: unknown): DemoMilestone | null {
  if (method === "POST" && query.voice === "1") return "voice";
  // Things to try's own requests (Take me there) aren't the visitor trying anything yet.
  if (/^\/(demo|campfire\/demo)-?(try|tried)\/?$/.test(path) || /^\/demo\/(try|tried)\/?$/.test(path)) return null;
  for (const [m, re, what] of RULES) if (m === method && re.test(path)) return typeof what === "function" ? what(body) : what;
  return null;
}

// ───────────── Leo plays tic-tac-toe (moments.ts) ─────────────

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

/** Leo's move: win if he can, block most of the time, else a corner or anything. Beatable. */
export function leoMove(board: string[], me: "X" | "O"): number | null {
  const them = me === "X" ? "O" : "X";
  const free = board.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  if (!free.length) return null;
  const finishing = (mark: string) =>
    LINES.map((l) => l.filter((i) => board[i] === mark).length === 2 ? l.find((i) => !board[i]) : undefined).find((i) => i !== undefined);
  const win = finishing(me);
  if (win !== undefined) return win;
  const block = finishing(them);
  // He misses a block now and then, so the visitor can win.
  if (block !== undefined && Math.random() < 0.7) return block;
  const corners = [0, 2, 6, 8].filter((i) => !board[i]);
  const pool = corners.length && Math.random() < 0.6 ? corners : free;
  return pool[Math.floor(Math.random() * pool.length)];
}
