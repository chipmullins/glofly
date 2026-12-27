import { Router, type Response } from "express";
import { eq } from "drizzle-orm";
import { TABLE_INVITE_DEAD, tableInviteUrl, type TableInvitePreview } from "@glofly/shared";
import { db } from "../db";
import { campfireFiles } from "../db/schema";
import { rateLimit } from "../rateLimit";
import { sendStream, storage } from "../storage";
import { liveInvite, previewOf, type LiveInvite } from "./invites";

// The page a player lands on: glofly.app/t/<code>. Like the friend invite's page (friends/links.ts):
// no scripts, no sign-in. It shows the campaign's name, pitch and picture, who runs it, how many
// people play (never who) and when they play next. "Join the party" opens Glofly in the browser,
// so someone brand new can sign up and sit down without installing anything.

const limits = (name: string, windowMs: number, limit: number, text: string) =>
  rateLimit(name, { windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false, handler: (_req, res) => res.status(429).type("text/plain").send(text) });

export const tableInvitePageRouter = Router();
tableInvitePageRouter.use(
  limits("table-invite-page", 15 * 60 * 1000, 120, "Too many tries. Wait a few minutes and try again."),
  limits("table-invite-page-daily", 24 * 60 * 60 * 1000, 1000, "Too many tries today. Try again tomorrow."),
);

const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const siteUrl = (): string => (process.env.SITE_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/+$/, "");
const webOrigin = (): string => (process.env.WEB_ORIGIN?.trim() || "https://chat.glofly.app").replace(/\/+$/, "");
const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

const CSS = `
*{box-sizing:border-box}html{color-scheme:dark}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;padding:24px 28px 44px;color:#f5ede6;font:400 16px/1.5 'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif;
background:radial-gradient(2px 2px at 12% 14%,#f5ede6,transparent 70%),radial-gradient(3px 3px at 91% 22%,#ffb347,transparent 70%),radial-gradient(1.5px 1.5px at 44% 8%,#e9d5c4,transparent 70%),radial-gradient(2px 2px at 5% 88%,#f9b26b,transparent 70%),radial-gradient(2px 2px at 80% 92%,#f5ede6,transparent 70%),radial-gradient(ellipse at 50% 120%,#4a2a3a 0%,#23152a 45%,#120c0a 100%) fixed}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:19px;color:#f5ede6;text-decoration:none}
.brand img{width:32px;height:32px}
main{flex:1;width:100%;max-width:1040px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;align-content:center;gap:28px 44px;padding:28px 0}
.art{position:relative;flex:1 1 380px;min-height:420px;border-radius:26px;overflow:hidden;background:radial-gradient(ellipse at 72% 25%,#41684f,#1a2f27 55%,#0b0f0d) center/cover;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 24px 60px rgba(0,0,0,.45)}
.art>img,.art>svg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,15,13,0) 45%,rgba(20,15,13,.92))}
.cap{position:absolute;left:24px;right:24px;bottom:22px;display:flex;flex-direction:column;gap:10px;align-items:flex-start}
.pill{padding:5px 11px;border-radius:999px;background:rgba(0,0,0,.6);color:#ffd08a;font-size:13px;font-weight:700}
.pitch{margin:0;font-size:17px;overflow-wrap:anywhere}
.say{flex:1 1 400px;min-width:0;display:flex;flex-direction:column;gap:16px}
.by,.when,.small{margin:0;color:#e9d5c4}
h1{margin:0;font-size:46px;line-height:1.06;font-weight:800;letter-spacing:-.01em;overflow-wrap:anywhere}
.go,.alt{display:flex;align-items:center;justify-content:center;text-align:center;text-decoration:none;font-weight:700}
.go{min-height:56px;border-radius:16px;background:#f47a1f;color:#2a1406;font-size:18px;font-weight:800}
.alts{display:flex;flex-wrap:wrap;gap:10px}
.alt{flex:1 1 170px;min-height:48px;padding:0 12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.07);color:#f5ede6;font-size:15px}
.go:hover{background:#ff8b33}.alt:hover{border-color:#ffb347}
a:focus-visible{outline:3px solid #ffd27a;outline-offset:3px}
.small{font-size:14px;color:#d9c2b1}.small a{color:#ffb347}
.gone{max-width:460px;margin:auto;text-align:center;display:flex;flex-direction:column;gap:16px}
@media (max-width:760px){body{padding:18px 18px 34px}main{align-content:flex-start;padding:18px 0}.art{flex-basis:100%;min-height:230px}h1{font-size:34px}}
`;

// A tower with one lit window, for campaigns without a picture of their own.
const TOWER = `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path d="M0 78Q25 62 50 72T100 66V100H0z" fill="#0a120e"/><path d="M66 72V38l6-14 6 14v34zM80 70V48l4-9 4 9v22z" fill="#0f1c16"/><rect x="70.6" y="44" width="2.8" height="6" fill="#ffc766"/></svg>`;

function sendPage(res: Response, status: number, title: string, head: string, body: string): void {
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    })
    .send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${head}<style>${CSS}</style></head>
<body><a class="brand" href="https://glofly.app"><img src="/logo.svg" alt="">Glofly</a><main>${body}</main></body></html>`);
}

/** What the page and the sign-up screen show: nothing that says who plays. */
async function find(code: string): Promise<{ live: LiveInvite; p: TableInvitePreview } | null> {
  const live = await liveInvite(code);
  return live ? { live, p: await previewOf(live) } : null;
}

tableInvitePageRouter.get("/:code", async (req, res) => {
  const code = String(req.params.code);
  const found = await find(code);
  if (!found) {
    return sendPage(res, 404, "Invite · Glofly", "", `<div class="gone"><h1>This invite doesn't work anymore</h1><p class="by">${esc(TABLE_INVITE_DEAD.replace("This invite doesn't work anymore. ", ""))}</p><a class="go" href="https://glofly.app">Visit Glofly</a></div>`);
  }
  const { p, live } = found;
  const gm = firstName(p.by.displayName);
  const title = `Play ${p.name} on Glofly`;
  const about = p.pitch || `${gm} saved you a seat at the table.`;
  const image = p.hasBanner ? `${siteUrl()}/t/${code}/banner` : "https://glofly.app/og.png";
  const head = `<meta property="og:type" content="website"><meta property="og:site_name" content="Glofly">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">
<meta property="og:url" content="${esc(tableInviteUrl(code))}"><meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image"><meta name="description" content="${esc(about)}">
`;
  // No scripts, so no way to know their time zone: the day and time, in UTC, said as such.
  const when = p.nextSession
    ? ` · next session ${new Date(p.nextSession).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`
    : "";
  const browser = `${webOrigin()}/?table=${encodeURIComponent(code)}`;
  const joins = p.constellation ? `You'll join ${esc(gm)}'s constellation, ${esc(p.constellation)}, then make your character.` : live.campaign.constellationId ? `You'll join ${esc(gm)}'s constellation, then make your character.` : "You'll join the party's chat, then make your character.";
  sendPage(
    res,
    200,
    title,
    head,
    `<div class="art">${p.hasBanner ? `<img src="/t/${esc(code)}/banner" alt="">` : TOWER}<div class="shade"></div><div class="cap"><span class="pill">5e, ${p.rules} rules</span>${p.pitch ? `<p class="pitch">${esc(p.pitch)}</p>` : ""}</div></div>
<div class="say"><p class="by"><strong>${esc(p.by.displayName)}</strong> saved you a seat</p><h1>${esc(p.name)}</h1>
<p class="when">${p.people} at the table${esc(when)}</p>
<a class="go" href="${esc(browser)}">Join the party</a>
<div class="alts"><a class="alt" href="${esc(browser)}&amp;login=1">I have an account</a><a class="alt" href="glofly://t/${esc(code)}">Open in the app</a></div>
<p class="small">It's free and works right in your browser. ${joins}</p>
<p class="small">Want the app? <a href="https://glofly.app">Get it here</a>, then open this link again.</p></div>`,
  );
});

// GET /t/:code/info: for the sign-up screen. JSON, no sign-in (the same as the page shows).
tableInvitePageRouter.get("/:code/info", async (req, res) => {
  const found = await find(String(req.params.code));
  res.set("Cache-Control", "no-store");
  if (!found) return res.status(404).json({ error: "not_found", message: TABLE_INVITE_DEAD });
  res.json(found.p);
});

// GET /t/:code/banner: the campaign's picture, only through a live invite.
tableInvitePageRouter.get("/:code/banner", async (req, res) => {
  const live = await liveInvite(String(req.params.code));
  const [f] = live?.campaign.bannerFileId ? await db.select().from(campfireFiles).where(eq(campfireFiles.id, live.campaign.bannerFileId)) : [];
  const file = f && f.campaignId === live!.campaign.id && f.mime.startsWith("image/") ? await storage.get(f.storageKey) : null;
  if (!f || !file) return res.status(404).end();
  res.setHeader("Content-Type", f.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Length", String(file.size));
  res.setHeader("Cache-Control", "private, max-age=3600");
  sendStream(file.stream, res);
});
