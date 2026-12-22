import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { EMPTY_FOG, buildSheet, normalizeBuilt, normalizeGrid, normalizeSheet, type BuildChoices, type Sheet5e } from "@glofly/shared";
import { db } from "../db";
import { campfireCampaigns, campfireCharacters, campfireFiles, campfireScenes, campfireTokens } from "../db/schema";
import { storage } from "../storage";
import { builderData, itemById, monsterBySlug } from "../campfire/srd";
import { forgetExplored } from "../campfire/vision";
import { creaturePicture, facePicture } from "./images";

// 1.1 the demo's Campfire scene: a crypt with one torch in it. Maya's ranger Lyra carries the light,
// Jordan's fighter Bram goes first, Lyra's owl Pip follows, and two skeletons wait in the dark
// behind a door. Nobody in the party has darkvision, so what Maya's app gets sent is exactly what
// the torch reaches: that's what the scene is there to show. scene.ts plays it.

export const CRYPT = "The Drowned Crypt";
export const CRYPT_DOOR = "crypt-door";
/** One square, in map pixels. */
export const SQ = 70;
/** The wall between the hall and the crypt (squares), and the door's rows in it. */
export const WALL_X = 11;
export const DOOR_ROWS = [6, 7] as const;

/** Where everyone starts (squares). */
export const PLACES = { lyra: [3, 7], bram: [5, 6], pip: [2, 6], skeleton1: [19, 4], skeleton2: [20, 9] } as const;
export type Role = keyof typeof PLACES;
const NAMES: Record<Role, string> = { lyra: "Lyra", bram: "Bram", pip: "Pip", skeleton1: "Skeleton 1", skeleton2: "Skeleton 2" };
export type Cast = Record<Role, { token: string; character: string }>;

const q = (points: [number, number][]) => points.map(([x, y]) => [x * SQ, y * SQ]);
const room = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const PILLARS: [number, number][] = [[14, 3], [17.5, 3], [14, 11], [17.5, 11]];
const cryptMap = () =>
  normalizeBuilt({
    floors: [
      { id: "hall", points: q(room(1, 3, 11, 11)), material: "stone" },
      { id: "crypt", points: q(room(11, 1, 25, 13)), material: "tile" },
      { id: "aisle", points: q(room(11, 6, 21, 8)), material: "stone" },
      { id: "altar", points: q(room(21, 4, 25, 10)), material: "stone" },
    ],
    walls: [
      { id: "h1", points: q([[11, 6], [11, 3], [1, 3], [1, 11], [11, 11], [11, 8]]) },
      { id: "c1", points: q([[11, 3], [11, 1], [25, 1], [25, 13], [11, 13], [11, 11]]) },
      { id: CRYPT_DOOR, points: q([[11, 6], [11, 8]]), door: { state: "closed", playersOpen: true } },
      ...PILLARS.map(([x, y], i) => ({ id: `p${i}`, points: q([...room(x - 0.35, y - 0.35, x + 0.35, y + 0.35), [x - 0.35, y - 0.35]]) })),
    ],
    terrain: [
      { id: "pool1", kind: "water", points: q([[12, 11], [15, 10.6], [18, 11.2], [19, 12.6], [15, 12.8], [12.4, 12.6]]) },
      { id: "pool2", kind: "water", points: q([[15.4, 1.3], [19, 1.2], [19.6, 2.4], [17, 2.8], [15, 2.3]]) },
    ],
    objects: [
      ...PILLARS.map(([x, y], i) => ({ id: `o${i}`, kind: "pillar", x: (x - 0.5) * SQ, y: (y - 0.5) * SQ, w: SQ, h: SQ, rotation: 0 })),
      { id: "statue1", kind: "statue", x: 23 * SQ, y: 4 * SQ, w: SQ, h: SQ, rotation: 0 },
      { id: "statue2", kind: "statue", x: 23 * SQ, y: 9 * SQ, w: SQ, h: SQ, rotation: 0 },
      { id: "chest", kind: "chest", x: 23 * SQ, y: 6.6 * SQ, w: SQ, h: 0.8 * SQ, rotation: 0 },
      { id: "stairs", kind: "stairs", x: 1.2 * SQ, y: 6 * SQ, w: SQ, h: 2 * SQ, rotation: 0 },
      { id: "barrel1", kind: "barrel", x: 8.6 * SQ, y: 3.3 * SQ, w: 0.8 * SQ, h: 0.8 * SQ, rotation: 0 },
      { id: "barrel2", kind: "barrel", x: 9.5 * SQ, y: 3.4 * SQ, w: 0.8 * SQ, h: 0.8 * SQ, rotation: 0 },
      { id: "rock1", kind: "rock", x: 6 * SQ, y: 9.6 * SQ, w: SQ, h: SQ, rotation: 0 },
      { id: "rock2", kind: "rock", x: 16.5 * SQ, y: 9 * SQ, w: SQ, h: SQ, rotation: 0 },
    ],
    notes: [{ id: "n1", x: 22.2 * SQ, y: 5.2 * SQ, text: "The chest is a trap. Only you can see this note." }],
    lights: [{ id: "brazier", x: 22.5 * SQ, y: 7 * SQ, bright: 5, dim: 10, color: "#63e6c8", flicker: true, on: true }],
  } as never);

const hero = (over: Record<string, unknown>, items: string[]): Sheet5e =>
  buildSheet(builderData("2024"), {
    rules: "2024",
    level: 5,
    backgroundId: "soldier",
    asi: [],
    hp: "average",
    spells: [],
    equipment: items.map((i) => itemById("2024", i)).filter((x) => !!x),
    ...over,
  } as unknown as BuildChoices);

const lyraSheet = () =>
  hero(
    { name: "Lyra", speciesId: "human", subId: null, classId: "ranger", subclassId: "hunter", base: { str: 10, dex: 15, con: 13, int: 8, wis: 14, cha: 12 }, bonus: { dex: 2, con: 1 }, skills: ["perception", "stealth", "survival", "insight"] },
    ["studded-leather-armor", "longbow", "scimitar"],
  );
const bramSheet = () =>
  hero(
    { name: "Bram", speciesId: "goliath", subId: "giant-ancestry-hills-tumble", classId: "fighter", subclassId: "champion", base: { str: 15, dex: 12, con: 14, int: 8, wis: 13, cha: 10 }, bonus: { str: 2, con: 1 }, skills: ["athletics", "perception"] },
    ["chain-mail", "greatsword", "javelin"],
  );

/** A picture as one of the campaign's files (once per campaign, however often the scene is set up). */
async function picture(campaignId: string, uploadedBy: string, who: "lyra" | "bram" | "pip" | "skeleton"): Promise<string> {
  const key = `campfire/${campaignId}/demo-${who}.webp`;
  const [had] = await db.select({ id: campfireFiles.id }).from(campfireFiles).where(and(eq(campfireFiles.campaignId, campaignId), eq(campfireFiles.storageKey, key)));
  if (had) return had.id;
  const data = await (who === "lyra" || who === "bram" ? facePicture(who) : creaturePicture(who === "pip" ? "owl" : "skeleton"));
  await storage.put(key, data, "image/webp");
  const [f] = await db.insert(campfireFiles).values({ campaignId, kind: "portrait", storageKey: key, mime: "image/webp", bytes: data.length, width: 256, height: 256, uploadedBy }).returning({ id: campfireFiles.id });
  return f.id;
}

/** Puts the party and the skeletons where they start, fresh, whatever was there before. */
export async function setCast(campaignId: string, sceneId: string, gm: string, players: { maya: string; jordan: string }): Promise<Cast> {
  const names = Object.values(NAMES);
  await db.delete(campfireTokens).where(eq(campfireTokens.sceneId, sceneId));
  await db.delete(campfireCharacters).where(and(eq(campfireCharacters.campaignId, campaignId), inArray(campfireCharacters.name, names)));
  const [lyraPic, bramPic, pipPic, bonePic] = [await picture(campaignId, gm, "lyra"), await picture(campaignId, gm, "bram"), await picture(campaignId, gm, "pip"), await picture(campaignId, gm, "skeleton")];
  const beast = (slug: string): Sheet5e => normalizeSheet(monsterBySlug(slug, "2024")!.sheet);
  const skeleton = monsterBySlug("skeleton", "2024")!;
  const lyraId = randomUUID();
  const rows: Record<Role, { id: string; ownerId: string | null; kind: "pc" | "npc"; sheet: Sheet5e; pic: string; companionOf?: string; srdMonster?: string }> = {
    lyra: { id: lyraId, ownerId: players.maya, kind: "pc", sheet: lyraSheet(), pic: lyraPic },
    bram: { id: randomUUID(), ownerId: players.jordan, kind: "pc", sheet: bramSheet(), pic: bramPic },
    pip: { id: randomUUID(), ownerId: players.maya, kind: "npc", sheet: { ...beast("owl"), locked: true }, pic: pipPic, companionOf: lyraId, srdMonster: "owl" },
    skeleton1: { id: randomUUID(), ownerId: null, kind: "npc", sheet: skeleton.sheet, pic: bonePic, srdMonster: skeleton.slug },
    skeleton2: { id: randomUUID(), ownerId: null, kind: "npc", sheet: skeleton.sheet, pic: bonePic, srdMonster: skeleton.slug },
  };
  const roles = Object.keys(rows) as Role[];
  await db.insert(campfireCharacters).values(roles.map((r) => ({ id: rows[r].id, campaignId, ownerId: rows[r].ownerId, companionOf: rows[r].companionOf ?? null, kind: rows[r].kind, name: NAMES[r], sheet: rows[r].sheet, portraitFileId: rows[r].pic, srdMonster: rows[r].srdMonster ?? null })));
  const cast = {} as Cast;
  const tokens = roles.map((r) => {
    const { sheet, ownerId, pic } = rows[r];
    const token = randomUUID();
    cast[r] = { token, character: rows[r].id };
    const [x, y] = PLACES[r];
    return {
      id: token,
      sceneId,
      characterId: rows[r].id,
      name: NAMES[r],
      imageFileId: pic,
      x: x * SQ,
      y: y * SQ,
      bars: [{ value: sheet.hp.current, max: sheet.hp.max, color: "#e0193a", show: "all" as const }, null, null],
      controlledBy: ownerId ? [ownerId] : [],
      ...(r === "lyra" ? { light: { bright: 20, dim: 40, color: "#ffb347", from: "gm" as const } } : {}),
      // An owl sees in the dark. Here the torch is the only thing they have.
      ...(r === "pip" ? { vision: { darkvision: 0, blindsight: 0, truesight: 0 } } : {}),
    };
  });
  await db.insert(campfireTokens).values(tokens as never);
  return cast;
}

/** The crypt, in this campaign and open on its table. Returns the scene. */
export async function seedCrypt(campaignId: string, gm: string, players: { maya: string; jordan: string }): Promise<string> {
  const [scene] = await db
    .insert(campfireScenes)
    .values({ campaignId, name: CRYPT, widthPx: 26 * SQ, heightPx: 14 * SQ, grid: normalizeGrid({}), theme: "cave", built: cryptMap(), fog: EMPTY_FOG, lighting: { mode: "dark", los: true, remember: true }, position: 0 })
    .returning({ id: campfireScenes.id });
  await setCast(campaignId, scene.id, gm, players);
  await db.update(campfireCampaigns).set({ activeSceneId: scene.id }).where(eq(campfireCampaigns.id, campaignId));
  return scene.id;
}

/** Ready to play from the top: the map as it was drawn (door shut), everyone in place, no fight. */
export async function resetCrypt(campaignId: string, gm: string, players: { maya: string; jordan: string }): Promise<{ sceneId: string; cast: Cast } | null> {
  const [scene] = await db.select({ id: campfireScenes.id }).from(campfireScenes).where(and(eq(campfireScenes.campaignId, campaignId), eq(campfireScenes.name, CRYPT)));
  if (!scene) return null;
  await db.update(campfireScenes).set({ built: cryptMap(), fog: EMPTY_FOG, lighting: { mode: "dark", los: true, remember: true }, updatedAt: new Date() }).where(eq(campfireScenes.id, scene.id));
  await db.update(campfireCampaigns).set({ activeSceneId: scene.id, combat: null }).where(eq(campfireCampaigns.id, campaignId));
  // What Maya and Jordan had seen before is forgotten: the dark is dark again.
  await forgetExplored(scene.id);
  return { sceneId: scene.id, cast: await setCast(campaignId, scene.id, gm, players) };
}
