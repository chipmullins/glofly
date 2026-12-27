import express, { Router, type NextFunction, type Request, type Response } from "express";
import { demoRoundRoute } from "../demo/round";
import { demoTriedRoute, demoTryRoute } from "../demo/places";
import { requireAuth } from "../auth/sessions";
import { coreRouter } from "./routes";
import { playRouter } from "./play";
import { contentRouter } from "./content";
import { hubRouter } from "./hub";
import { roundBRouter } from "./roundB";
import { lightRouter } from "./light";
import { quickRouter } from "./quick";
import { companionRouter } from "./companions";
import { backupRouter } from "./backup";
import { mineRouter } from "./mine";
import { inviteRouter } from "./invites";
import { sweepPresence } from "./live";
import { campaignRow } from "./perms";
import { broadcast, forgetAudience } from "./state";
import { presentAt } from "./live";

// Campfire (phase 1): the tabletop, mounted at /campfire after the Pause gate.
// Its own JSON limit (sheets, built maps and handouts are bigger than chat requests).

export const campfireRouter = Router();
campfireRouter.use(requireAuth);
// Maps with thousands of walls (imports) need more room; the parser below then leaves them alone.
const mapJson = express.json({ limit: "2mb" });
campfireRouter.use((req, res, next) => (/^\/(scenes\/[^/]+|campaigns\/[^/]+\/scenes)\/?$/.test(req.path) && (req.method === "PATCH" || req.method === "POST") ? mapJson(req, res, next) : next()));
// A backup is bigger still: its route reads it itself, once it knows who's asking.
const smallJson = express.json({ limit: "512kb" });
campfireRouter.use((req, res, next) => (/^\/campaigns\/[^/]+\/restore\/?$/.test(req.path) ? next() : smallJson(req, res, next)));
campfireRouter.use(coreRouter, playRouter, contentRouter, hubRouter, roundBRouter, lightRouter, quickRouter, companionRouter, backupRouter, mineRouter, inviteRouter);
// 1.0.2 Try a round (demo tables only): here too, so the apps reach it through Campfire's own door.
campfireRouter.post("/demo-round", ...demoRoundRoute);
campfireRouter.post("/demo-try", ...demoTryRoute);
campfireRouter.post("/demo-tried", ...demoTriedRoute);
campfireRouter.use((_req: Request, res: Response, _next: NextFunction) => {
  res.status(404).json({ error: "not_found" });
});

/** Every 15 s: people whose app stopped saying they're at a table leave it. */
export async function sweepCampfirePresence(): Promise<void> {
  for (const campaignId of sweepPresence()) {
    forgetAudience(campaignId);
    const campaign = await campaignRow(campaignId);
    if (!campaign) continue;
    const present = presentAt(campaignId);
    await broadcast(campaign, "campfire:presence", () => ({ present }));
  }
}

export { sweepDeletedCampaigns } from "./routes";
export { sweepSessionReminders } from "./hub";
export { campfireFilesOfLeaver, removeStored } from "./files";
