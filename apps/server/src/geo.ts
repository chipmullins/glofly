import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { open, type CityResponse, type Reader } from "maxmind";

// 1.0.2 Control analytics: roughly where people are, from their internet address. The lookup
// happens here, against DB-IP's free "IP to City Lite" database kept on the server's own disk
// (downloaded once a month), so no address is ever sent to another company. Only the country
// code and the state/region name are kept; the address itself never is. City is left out on
// purpose: it's often wrong (it lands on the provider's hub) and more than Control needs.
//
// License: CC BY 4.0, "IP Geolocation by DB-IP" (https://db-ip.com), shown wherever Control
// shows locations. GEOIP=off turns this off; GEOIP_DIR is where the file lives (a Docker volume
// on the live server, ./.geoip when developing). (A leaf module: activity.ts imports it.)

export type Place = { country: string; region: string | null };

type CityRecord = {
  country?: { iso_code?: string };
  subdivisions?: { names?: { en?: string } }[];
};

const DIR = resolve(process.env.GEOIP_DIR?.trim() || ".geoip");
const ON = process.env.GEOIP !== "off";
const FILE = /^dbip-city-lite-(\d{4})-(\d{2})\.mmdb$/;

let reader: Reader<CityResponse> | null = null;
let loaded: string | null = null;

/** The month's file name, "dbip-city-lite-2026-12.mmdb". */
const fileFor = (d: Date) => `dbip-city-lite-${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}.mmdb`;

/** A record → what Glofly keeps. Exported for tests. */
export function placeFrom(r: CityRecord | null | undefined): Place | null {
  const country = r?.country?.iso_code;
  if (!country || !/^[A-Z]{2}$/.test(country)) return null;
  const region = r?.subdivisions?.[0]?.names?.en?.trim().slice(0, 80) || null;
  return { country, region };
}

/** Roughly where an address is, or null (not loaded yet, a private address, not found). */
export function placeOf(ip: string | null | undefined): Place | null {
  if (!reader || !ip) return null;
  try {
    return placeFrom(reader.get(ip.replace(/^::ffff:/, "")) as CityRecord | null);
  } catch {
    return null;
  }
}

async function loadNewest(): Promise<void> {
  if (!existsSync(DIR)) return;
  const newest = readdirSync(DIR).filter((f) => FILE.test(f)).sort().pop();
  if (!newest || newest === loaded) return;
  reader = await open<CityResponse>(resolve(DIR, newest));
  loaded = newest;
  // Older months aren't needed once a newer one works.
  for (const f of readdirSync(DIR)) if (FILE.test(f) && f !== newest) rmSync(resolve(DIR, f), { force: true });
}

async function download(name: string): Promise<boolean> {
  const response = await fetch(`https://download.db-ip.com/free/${name}.gz`, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok || !response.body) return false;
  mkdirSync(DIR, { recursive: true });
  const part = resolve(DIR, `${name}.part`);
  await pipeline(Readable.fromWeb(response.body as never), createGunzip(), createWriteStream(part));
  renameSync(part, resolve(DIR, name));
  return true;
}

/** Makes sure this month's (or last month's) database is here and loaded. Never throws. */
export async function refreshGeo(now = new Date()): Promise<void> {
  if (!ON) return;
  try {
    await loadNewest();
    const thisMonth = fileFor(now);
    if (loaded === thisMonth) return;
    // A new month's file appears in its first days; until then last month's is fine.
    const lastMonth = fileFor(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
    if ((await download(thisMonth).catch(() => false)) || (loaded !== lastMonth && (await download(lastMonth).catch(() => false)))) {
      await loadNewest();
    }
  } catch (err) {
    console.warn("Location database couldn't be updated (Control shows no locations until it is):", (err as Error).message);
  }
}

/** At start, then once a day. */
export function startGeo(): void {
  if (!ON) return;
  void refreshGeo();
  setInterval(() => void refreshGeo(), 24 * 60 * 60_000).unref();
}

export const geoReady = (): boolean => reader !== null;
