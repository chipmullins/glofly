import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { users } from "../db/schema";
import { redis, connectRedis } from "../redis";
import { hashPassword } from "../auth/passwords";
import { createDemoWorld } from "./seed";
import { removeDemoWorld } from "./cleanup";

// 1.0.1: the App Store reviewer's account. A demo world like Try the demo makes (Riley, Sam, the
// friends, Night Owls, the Campfire table, the same guard), except that it never expires and Riley
// signs in with a username and password you give App Review. Running this again resets the world
// (a fresh one, same username, new password). Run it on the server, in a terminal:
//
//   On your PC:         npm run demo:reviewer -w apps/server
//   On the live server: docker compose exec -it server node dist/demo/reviewer.js
//
// It asks for the password to give App Review (12 characters or more), or reads it from
// DEMO_REVIEWER_PASSWORD. Unlike visitors, the
// reviewer may delete the account (Apple checks that deleting works); run this again afterwards.

const USERNAME = "appreview";
const SAM_USERNAME = "appreview_sam";

let muted = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk);
    done();
  },
});
const rl = createInterface({ input: process.stdin, output, terminal: true });
const ask = (q: string, hidden = false): Promise<string> =>
  new Promise((resolve) => {
    process.stdout.write(q);
    muted = hidden;
    rl.question("", (a) => {
      if (hidden) process.stdout.write("\n");
      muted = false;
      resolve(a.trim());
    });
  });

async function main(): Promise<void> {
  console.log("\nGlofly — App Store reviewer account\n");
  // DEMO_REVIEWER_PASSWORD skips the questions (for running it from a script).
  const fromEnv = process.env.DEMO_REVIEWER_PASSWORD?.trim();
  const password = fromEnv || (await ask("Password for App Review (12+ characters): ", true));
  if (password.length < 12) throw new Error("Use at least 12 characters.");
  if (!fromEnv && (await ask("Same password again: ", true)) !== password) throw new Error("The two passwords didn't match.");
  await connectRedis();

  // Someone else (a real account) with that username stops it here.
  const [taken] = await db.select({ id: users.id, demo: users.demo }).from(users).where(sql`lower(${users.username}) in (${USERNAME}, ${SAM_USERNAME})`);
  if (taken && taken.demo !== "reviewer") throw new Error(`@${USERNAME} belongs to a real account. Change USERNAME in demo/reviewer.ts.`);
  const old = await db.selectDistinct({ world: users.demoWorld }).from(users).where(and(eq(users.demo, "reviewer")));
  for (const o of old) if (o.world) await removeDemoWorld(o.world);

  const world = await createDemoWorld("reviewer", null, { riley: USERNAME, sam: SAM_USERNAME });
  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, world.rileyId));
  console.log(`\n✓ Ready. App Review signs in with username "${USERNAME}" and the password you just typed.\n`);
}

main()
  .catch((err) => {
    console.error(`\n✗ ${err instanceof Error ? err.message : err}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    rl.close();
    await redis.quit().catch(() => undefined);
    await pool.end().catch(() => undefined);
  });
