// 1.0.2 Control → Insights → Demo: the rules for what's recorded about a demo, with no imports so
// tests (and anything else) can use them without a database (visits.ts does the recording).

export const DEMO_MILESTONES = ["message", "reaction", "game", "nightOwls", "campfire", "round", "call", "voice", "watch"] as const;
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
  ["PUT", new RegExp(`^/conversations/${ID}/messages/${ID}/reactions/`), "reaction"],
  ["POST", new RegExp(`^/conversations/${ID}/fireflies/?$`), "reaction"],
  ["POST", new RegExp(`^/conversations/${ID}/watch/?$`), "watch"],
  ["POST", /^\/calls(\/|$)/, "call"],
  ["POST", new RegExp(`^/constellations/${ID}/nebulas/${ID}/voice/?$`), "call"],
  ["GET", new RegExp(`^/constellations/${ID}(/|$)`), "nightOwls"],
  ["POST", /^\/campfire\//, "campfire"],
];

/** What a demo visitor's request shows they tried (or null). Exported for tests. */
export function milestoneFor(method: string, path: string, query: Record<string, unknown>, body: unknown): DemoMilestone | null {
  if (method === "POST" && query.voice === "1") return "voice";
  for (const [m, re, what] of RULES) if (m === method && re.test(path)) return typeof what === "function" ? what(body) : what;
  return null;
}
