import { emitToUser } from "../realtime";
import { announcePresence, setDeviceActivity } from "../presence";
import { actAs } from "./actAs";
import { demoTyping } from "./moments";
import { groupOf, loadWorld, pick, typeThenSay, wait, type World } from "./where";

// 1.0.2 demo round: the background chatter. Between the scripted moments the friends keep talking
// to each other: little exchanges in Friday Squad and Night Owls (#general, #looking-for-group,
// #clips), each after a typing indicator, a link with its preview, a code block, one @mention of
// Riley, and someone starting or stopping a game (the "Playing …" line). Busy for the first ten
// minutes, calmer after, and silent while the visitor is typing. Every world gets the scenes in
// its own shuffled order, so a second look at the demo doesn't repeat word for word.
//
// The scenes only ever talk to each other or to Riley; nothing is sent outside the world.

const DEVICE = "demo-device";
type Scene = { where: "squad" | "general" | "lfg" | "clips"; lines: [string, string, Record<string, unknown>?][] } | { presence: true };

// [who, what, extra]. "@Riley" lines carry Riley as a mention (filled in when sent).
const SCENES: Scene[] = [
  { where: "general", lines: [["ava", "anyone else's cat just walk across the keyboard mid-sentence"], ["maya", "every. single. time 🐈"]] },
  { where: "lfg", lines: [["leo", "need 2 for co-op tonight, 9pm. no tryhards (I am the tryhard)"], ["jordan", "I'm in 🙋"]] },
  { where: "squad", lines: [["jordan", "ok who ate the last of the snacks at game night"], ["priya", "...I plead the fifth 🍪"]] },
  { where: "general", lines: [["priya", "did you know some fireflies flash in sync?? https://en.wikipedia.org/wiki/Firefly"], ["maya", "that's literally us ✨"]] },
  {
    where: "general",
    lines: [
      ["leo", "wrote a tiny bot for our raid timer lol\n```js\nconst raid = new Date('2026-12-26T21:00')\nconst hours = Math.ceil((raid - Date.now()) / 36e5)\nconsole.log(`${hours}h until raid 🛡️`)\n```"],
      ["ava", "nerd 🤓 (affectionate)"],
    ],
  },
  { presence: true },
  { where: "squad", lines: [["maya", "Saturday: lake, snacks, then the Campfire table at 8?"], ["leo", "yes yes yes"], ["ava", "bringing the good marshmallows"]] },
  { where: "lfg", lines: [["leo", "@Riley you in for co-op later? we need a healer 🙏"]] },
  { where: "general", lines: [["jordan", "hot take: pineapple on pizza is fine"], ["leo", "leave."], ["ava", "🍍👀"]] },
  { where: "clips", lines: [["leo", "that raid wipe at 1% last night 🫠"], ["priya", "pain. pure pain."]] },
  { where: "squad", lines: [["ava", "the group photo from last week is so cursed I love it"], ["maya", "frame it"]] },
  { presence: true },
  { where: "general", lines: [["maya", "study break playlist recs? 🎧"], ["priya", "lo-fi beats to finish finals to, obviously"]] },
  { where: "squad", lines: [["priya", "who's driving Saturday"], ["jordan", "me, but I control the music"], ["maya", "oh no"]] },
  { where: "lfg", lines: [["jordan", "anyone up for a Campfire one-shot Friday? I'll GM"], ["ava", "🙋‍♀️ making a bard 🎻"]] },
  { where: "clips", lines: [["maya", "caught the meteor shower from the lake 🌠 no photo, you'll have to trust me"], ["leo", "suspicious"]] },
  { presence: true },
  { where: "general", lines: [["ava", "it's snowing here ❄️"], ["jordan", "jealous, it's just cold and wet here"]] },
  { where: "squad", lines: [["leo", "rate my new desk setup 1-10"], ["maya", "11, the RGB is out of control"]] },
  { where: "general", lines: [["priya", "reminder: be nice to the GM 🙏"], ["leo", "never"]] },
  { where: "clips", lines: [["jordan", "Leo's 'I got this' right before falling off the map, a short film"], ["ava", "😂😂"]] },
];
const GAMES = ["Minecraft", "Stardew Valley", "Rocket League", "Hollow Knight", null];

type Beat = { next: number; order: number[]; i: number; startedAt: number; busy: boolean };
const beats = new Map<string, Beat>(); // worldId → its chatter
/** The world's people's "Playing …" lines (live.ts keeps them on). */
const playing = new Map<string, Map<string, string | null>>();

/** What this friend is playing in this world, if anything (live.ts sets it every round). */
export function demoActivity(worldId: string, name: string): string | null | undefined {
  return playing.get(worldId)?.get(name);
}

function shuffled(n: number): number[] {
  const a = [...Array(n).keys()];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Seconds until the next exchange: busy for ten minutes, calmer after, quiet after an hour. */
function gap(startedAt: number): number | null {
  const age = Date.now() - startedAt;
  if (age > 60 * 60_000) return null;
  return age < 10 * 60_000 ? 15 + Math.random() * 15 : 75 + Math.random() * 75;
}

async function play(w: World, scene: Scene): Promise<void> {
  if ("presence" in scene) {
    // Someone starts (or stops) a game: "Playing Minecraft" next to their name.
    const who = pick(["leo", "jordan", "priya", "ava"]);
    const id = w.people.get(who);
    if (!id) return;
    const now = playing.get(w.worldId) ?? new Map<string, string | null>();
    const game = pick(GAMES.filter((g) => g !== now.get(who)));
    now.set(who, game);
    playing.set(w.worldId, now);
    await setDeviceActivity(id, DEVICE, game);
    await announcePresence(id, emitToUser, true);
    return;
  }
  const names: Record<typeof scene.where, string> = { squad: "Friday Squad", general: "general", lfg: "looking-for-group", clips: "clips" };
  const chat = await groupOf(w.riley, names[scene.where]);
  if (!chat) return;
  for (const [who, text, extra] of scene.lines) {
    if (demoTyping(w.worldId)) await wait(5000);
    const id = w.people.get(who);
    if (!id) continue;
    const mention = text.includes("@Riley") ? { mentions: [w.riley] } : {};
    await typeThenSay(w, id, chat, text, { ...mention, ...extra });
    await wait(1500 + Math.random() * 2500);
  }
}

/** Every few seconds: the worlds where Riley is here get their next exchange when it's due. */
export async function chatterRound(rileyHere: Set<string>, startedAt: Map<string, number>): Promise<void> {
  for (const worldId of rileyHere) {
    const started = startedAt.get(worldId);
    if (!started) continue;
    let b = beats.get(worldId);
    if (!b) {
      b = { next: started + 10_000, order: shuffled(SCENES.length), i: 0, startedAt: started, busy: false };
      beats.set(worldId, b);
    }
    if (b.busy || Date.now() < b.next || b.i >= b.order.length || demoTyping(worldId)) continue;
    const g = gap(b.startedAt);
    if (g === null) continue;
    b.busy = true;
    const scene = SCENES[b.order[b.i++]];
    void (async () => {
      const w = await loadWorld(worldId);
      if (w) await play(w, scene);
    })()
      .catch((err) => console.error("Demo chatter failed:", err))
      .finally(() => {
        b!.busy = false;
        // Someone starting a game isn't a conversation: the next exchange follows soon.
        b!.next = Date.now() + ("presence" in scene ? 5 : g) * 1000;
      });
  }
  // Forget worlds that went quiet long ago.
  for (const [worldId, b] of beats) if (Date.now() - b.startedAt > 3 * 60 * 60_000) beats.delete(worldId);
}

/** A friend reacts to something the visitor said in a group or nebula, now and then. */
export async function reactToVisitor(conversationId: string, messageId: string, helpers: string[]): Promise<void> {
  const who = pick(helpers);
  await wait(2000 + Math.random() * 3000);
  await actAs(who, "PUT", `/conversations/${conversationId}/messages/${messageId}/reactions/${encodeURIComponent(pick(["❤️", "😂", "🔥", "👀", "✨", "🙌"]))}`);
}

