import type { RequestHandler } from "express";
import { z } from "zod";
import { isDemoTryKey, type DemoPlace } from "@glofly/shared";
import { rateLimit } from "../rateLimit";
import { momentNow } from "./moments";
import { partyRunning, startWatchParty } from "./party";
import { demoCampaign } from "./round";
import { noteDemoMilestone } from "./visits";
import { groupOf, loadWorld, worldNebula } from "./where";

// 1.0.2 Things to try → Take me there. The server gets that part of the demo ready if it isn't
// yet (Leo's tic-tac-toe game, Jordan's watch party) and answers where the app should go: a chat,
// a nebula, or a row in Settings. Also POST …/demo-tried { key: "look" }: the one thing on the
// list that happens only on the device (opening Behind the scenes), so the app says it was done.
//
// POST /demo/try and POST /campfire/demo-try (the Campfire gateway, which the desktop and web apps
// already pass through: no new bridge needed), same for demo-tried. After requireAuth.

type Who = { id: string; demoWorld: string | null; demoRole: string | null };
const visitorOf = (res: { locals: Record<string, unknown> }): Who | null => {
  const me = res.locals.user as Who;
  return me.demoWorld && (me.demoRole === "riley" || me.demoRole === "sam") ? me : null;
};

const limiter = rateLimit("demo:try", {
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: (_req, res) => (res.locals.user as { id: string }).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "too_many_requests", message: "One moment…" },
});

async function placeFor(me: Who & { demoWorld: string }, key: string): Promise<DemoPlace | null> {
  const nebula = async (name: string): Promise<DemoPlace | null> => {
    const n = await worldNebula(me.demoWorld, name);
    return n ? { kind: "nebula", constellationId: n.constellationId, nebulaId: n.nebulaId } : null;
  };
  switch (key) {
    case "game": {
      // Leo sets up his board while the chat opens (they see him type), so nobody waits on a button.
      void momentNow(me.demoWorld, "game");
      const squad = await groupOf(me.id, "Friday Squad");
      return squad ? { kind: "chat", conversationId: squad } : null;
    }
    case "watch": {
      if (!(await partyRunning(me.demoWorld))) {
        const w = await loadWorld(me.demoWorld);
        if (w) await startWatchParty(w);
        // Jordan's invitation in #general follows by itself (or came earlier).
        void momentNow(me.demoWorld, "party");
      }
      return nebula("Lounge");
    }
    case "message": {
      const squad = await groupOf(me.id, "Friday Squad");
      return squad ? { kind: "chat", conversationId: squad } : null;
    }
    case "round": {
      const n = await worldNebula(me.demoWorld, "Campfire");
      const camp = await demoCampaign(me.id);
      if (!n) return null;
      return { kind: "nebula", constellationId: n.constellationId, nebulaId: n.nebulaId, ...(camp ? { table: { campaignId: camp.id, conversationId: n.conversationId } } : {}) };
    }
    case "thread":
      return nebula("ideas");
    case "look":
      return { kind: "settings", focus: "cx-look" };
    default:
      return null;
  }
}

const tryHandler: RequestHandler = async (req, res) => {
  const me = visitorOf(res);
  const key = (req.body as { key?: unknown } | undefined)?.key;
  if (!me || !isDemoTryKey(key) || key === "sam" || key === "bts") {
    res.status(400).json({ error: "invalid", message: "That's part of the demo." });
    return;
  }
  const place = await placeFor(me as Who & { demoWorld: string }, key);
  if (!place) {
    res.status(404).json({ error: "not_found", message: "That part of the demo isn't here any more." });
    return;
  }
  res.json(place);
};

const triedHandler: RequestHandler = (req, res) => {
  const me = visitorOf(res);
  const parsed = z.object({ key: z.enum(["look", "bts"]) }).safeParse(req.body);
  if (!me || !parsed.success) {
    res.status(400).json({ error: "invalid" });
    return;
  }
  noteDemoMilestone(me.demoWorld, parsed.data.key);
  res.status(204).end();
};

export const demoTryRoute: RequestHandler[] = [limiter, tryHandler];
export const demoTriedRoute: RequestHandler[] = [limiter, triedHandler];
