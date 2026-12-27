import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { users } from "../db/schema";
import { sessionFor } from "../auth/sessions";

// 1.0.1 demo accounts: what they can't do, checked on the server (like isRestricted).
//
// A demo world is closed: its people only ever find, add, message or meet each other
// (friends/rules.ts blockedEitherWay treats anyone in another world as blocked, and search only
// looks inside your own world). On top of that, this gate refuses whatever would reach outside the
// demo or change the account itself:
//   • email, password, two-step sign-in, approving QR sign-ins, deleting the account (the App
//     Store reviewer's account may delete itself: Apple checks that it works)
//   • email invites and friend invite links, constellation invites and links, joining another
//     constellation, making a constellation public
//   • the Discord bridge, Steam/Twitch/Kick, Live alerts, game servers, bots (Integrations),
//     webhooks, Sign in with Glofly, reports
//   • uploads over DEMO_UPLOAD_MAX
// Calls are allowed with a time limit (live.ts). Only requests that match a rule below pay for the
// session lookup, so everyone else's requests go straight through.

export const DEMO_EMAIL_DOMAIN = "demo.glofly.invalid";
export const isDemoEmail = (email: string): boolean => email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
/** Uploads (photos, files, voice messages, emoji, profile pictures) from a demo account. */
export const DEMO_UPLOAD_MAX = 2 * 1024 * 1024;

type Rule = { methods: string[] | "*" | "write"; path: RegExp; message: string; reviewerMay?: boolean };
const WRITE = "write" as const;

const RULES: Rule[] = [
  { methods: WRITE, path: /^\/account\/email(\/|$)/, message: "Demo accounts can't change their email." },
  { methods: ["POST"], path: /^\/account\/password\/?$/, message: "Demo accounts can't change their password." },
  { methods: WRITE, path: /^\/account\/two-step(\/|$)/, message: "Two-step sign-in isn't available in the demo." },
  { methods: WRITE, path: /^\/account\/qr(\/|$)/, message: "Signing in other devices isn't available in the demo." },
  { methods: ["POST"], path: /^\/account\/delete\/?$/, message: "The demo deletes itself after 24 hours, so there's nothing to delete.", reviewerMay: true },
  { methods: WRITE, path: /^\/account\/(game-links|connected-apps)(\/|$)/, message: "Game servers and connected apps aren't available in the demo." },
  { methods: ["POST"], path: /^\/friends\/invite\/?$/, message: "The demo can't send invites. Everyone you can add is already here." },
  { methods: "*", path: /^\/friends\/link(\/|$)/, message: "Invite links aren't available in the demo." },
  { methods: ["POST"], path: /^\/constellations\/[^/]+\/(invites|links)\/?$/, message: "Invites aren't available in the demo." },
  { methods: ["POST"], path: /^\/constellations\/links\/[^/]+\/join\/?$/, message: "The demo can't join other constellations." },
  { methods: ["POST"], path: /^\/constellations\/[^/]+\/join\/?$/, message: "The demo can't join other constellations." },
  { methods: "*", path: /^\/constellations\/[^/]+\/(discord|integrations|live-alerts)(\/|$)/, message: "Bridges, bots and integrations aren't available in the demo." },
  { methods: WRITE, path: /^\/connections(\/|$)(?!friends-live|muted-live)/, message: "Linking Steam, Twitch or Kick isn't available in the demo." },
  { methods: "*", path: /^\/connections\/[^/]+\/(start|link|connect)/, message: "Linking Steam, Twitch or Kick isn't available in the demo." },
  { methods: WRITE, path: /^\/campfire\/campaigns\/[^/]+\/invite\/?$/, message: "Invites aren't available in the demo." },
  { methods: "*", path: /^\/campfire\/invites(\/|$)/, message: "The demo can't join other campaigns." },
  { methods: ["POST"], path: /^\/oauth\/approve\/?$/, message: "Sign in with Glofly isn't available in the demo." },
  { methods: "*", path: /^\/(developer|oauth\/apps)(\/|$)/, message: "Developer tools aren't available in the demo." },
  { methods: ["POST"], path: /^\/reports\/?$/, message: "Reports from the demo aren't sent. (Nobody here is real!)" },
];

const matches = (r: Rule, method: string, path: string): boolean => {
  const m = r.methods === "*" ? true : r.methods === WRITE ? method !== "GET" && method !== "HEAD" : r.methods.includes(method);
  return m && r.path.test(path);
};

/** A constellation made or changed to be public. */
function goesPublic(method: string, path: string, body: unknown): boolean {
  if (method !== "POST" && method !== "PATCH") return false;
  if (!/^\/constellations(\/[^/]+)?\/?$/.test(path) || /^\/constellations\/(folders|order)/.test(path)) return false;
  const v = (body as { visibility?: unknown } | null)?.visibility;
  return v !== undefined && v !== "invite";
}

function bigUpload(method: string, headers: Record<string, string | string[] | undefined>): boolean {
  if (method !== "POST" && method !== "PUT") return false;
  const type = String(headers["content-type"] ?? "");
  if (type.startsWith("application/json")) return false;
  const size = Number(headers["content-length"] ?? 0);
  return Number.isFinite(size) && size > DEMO_UPLOAD_MAX;
}

// Whether a session is a demo one, remembered briefly (a session's account never changes).
const known = new Map<string, { demo: "visitor" | "reviewer" | null; at: number }>();
async function demoKindOf(req: Parameters<RequestHandler>[0]): Promise<"visitor" | "reviewer" | null> {
  const { token, found } = await sessionFor(req);
  if (!token || !found) return null;
  const hit = known.get(token);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.demo;
  const [u] = await db.select({ demo: users.demo }).from(users).where(eq(users.id, found.user.id));
  const demo = u?.demo ?? null;
  if (known.size > 5000) known.clear();
  known.set(token, { demo, at: Date.now() });
  return demo;
}

export const demoGuard: RequestHandler = async (req, res, next) => {
  try {
    const path = req.path;
    const rule = RULES.find((r) => matches(r, req.method, path));
    const publicChange = !rule && goesPublic(req.method, path, req.body);
    const upload = !rule && !publicChange && bigUpload(req.method, req.headers);
    if (!rule && !publicChange && !upload) return next();
    const demo = await demoKindOf(req);
    if (!demo || (rule?.reviewerMay && demo === "reviewer")) return next();
    if (upload) {
      res.status(413).json({ error: "too_large", message: "Uploads in the demo can be up to 2 MB." });
      return;
    }
    res.status(403).json({
      error: "demo",
      message: rule ? rule.message : "Constellations made in the demo stay private (invite only).",
    });
  } catch (err) {
    next(err);
  }
};

/** Someone's demo world (null for everyone else). */
export async function demoWorldOf(userId: string): Promise<string | null> {
  const [u] = await db.select({ w: users.demoWorld }).from(users).where(eq(users.id, userId));
  return u?.w ?? null;
}
