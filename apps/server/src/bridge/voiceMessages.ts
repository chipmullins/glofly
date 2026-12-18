import { spawn } from "node:child_process";
import { VOICE_BARS, VOICE_MAX_BYTES, VOICE_MAX_MS, toPeaks, type VoiceInfo } from "@glofly/shared";
import { voiceFormat } from "../messages/voiceFormat";

// 1.0.1: voice messages across the Discord bridge, both ways.
//
// Discord → Glofly: a Discord voice message (flag IS_VOICE_MESSAGE, one Ogg/Opus attachment with
// its length and a waveform of 0–255 bytes) becomes a Glofly voice message with the same length
// and waveform, so it plays with Glofly's own player instead of arriving as "voice-message.ogg".
//
// Glofly → Discord: Discord only takes Ogg/Opus for voice messages. Desktop recordings are Opus in
// WebM (rewrapped as Ogg without re-encoding), Android's are Ogg already and iPhone's are AAC
// (turned into Opus). ffmpeg reads only from a pipe (no files, no network), with a time limit.
// Anything that doesn't work out goes as an ordinary file, like before.

/** Discord's message flag for a voice message. */
export const DISCORD_VOICE_FLAG = 1 << 13;

export type DiscordVoiceAttachment = {
  id: string;
  filename: string;
  size: number;
  url: string;
  content_type?: string;
  duration_secs?: number;
  waveform?: string;
};

/** Is this Discord message a voice message, and which attachment is the recording? */
export function discordVoiceOf(m: { flags?: number; attachments?: DiscordVoiceAttachment[] }): DiscordVoiceAttachment | null {
  if (!((m.flags ?? 0) & DISCORD_VOICE_FLAG)) return null;
  const a = m.attachments?.[0];
  if (!a || !(a.content_type ?? "").startsWith("audio/") || typeof a.duration_secs !== "number") return null;
  return a;
}

/** A Discord voice message's length and waveform as Glofly's VoiceInfo (bars 0–100). */
export function voiceInfoFromDiscord(a: DiscordVoiceAttachment): VoiceInfo | null {
  const ms = Math.round((a.duration_secs ?? 0) * 1000);
  if (!Number.isFinite(ms) || ms < 200 || ms > VOICE_MAX_MS) return null;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(a.waveform ?? "", "base64").subarray(0, 512);
  } catch {
    bytes = Buffer.alloc(0);
  }
  const levels = bytes.length ? [...bytes].map((b) => b / 255) : [0.3];
  return { durationMs: ms, peaks: toPeaks(levels, VOICE_BARS) };
}

/** A recording Discord sent is one Glofly can keep as a voice message (Ogg, small enough). */
export function acceptableDiscordVoice(data: Buffer): boolean {
  return data.length > 0 && data.length <= VOICE_MAX_BYTES && voiceFormat(data) === "ogg";
}

/** Glofly's waveform (0–100 bars) as Discord's: base64 bytes 0–255, at most 256 of them. */
export function discordWaveform(peaks: number[]): string {
  const bars = peaks.length ? peaks.slice(0, 256) : [0];
  return Buffer.from(bars.map((p) => Math.max(0, Math.min(255, Math.round((p / 100) * 255))))).toString("base64");
}

const FFMPEG = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const TIME_LIMIT_MS = 20_000;
const MAX_RUNNING = 2;
let running = 0;

/** The recording as Ogg/Opus for Discord, or null (no ffmpeg, a broken file, too busy). */
export async function voiceAsOgg(data: Buffer): Promise<Buffer | null> {
  const format = voiceFormat(data);
  if (!format || data.length > VOICE_MAX_BYTES) return null;
  if (format === "ogg") return data;
  if (running >= MAX_RUNNING) return null;
  running++;
  try {
    return await new Promise<Buffer | null>((resolve) => {
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "pipe",
        "-f",
        format === "m4a" ? "mov" : "webm",
        "-i",
        "pipe:0",
        "-map",
        "0:a:0",
        "-vn",
        // WebM from Glofly's desktop app is Opus already: only the wrapper changes.
        ...(format === "webm" ? ["-c:a", "copy"] : ["-c:a", "libopus", "-b:a", "48k", "-ac", "1", "-ar", "48000"]),
        "-f",
        "ogg",
        "pipe:1",
      ];
      const p = spawn(FFMPEG, args, { stdio: ["pipe", "pipe", "ignore"] });
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = (out: Buffer | null): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(out);
      };
      const timer = setTimeout(() => {
        p.kill("SIGKILL");
        finish(null);
      }, TIME_LIMIT_MS);
      p.stdout.on("data", (c: Buffer) => {
        size += c.length;
        if (size > VOICE_MAX_BYTES * 2) {
          p.kill("SIGKILL");
          finish(null);
        } else chunks.push(c);
      });
      p.on("error", () => finish(null));
      p.on("close", (code) => {
        const out = Buffer.concat(chunks);
        finish(code === 0 && voiceFormat(out) === "ogg" ? out : null);
      });
      p.stdin.on("error", () => {});
      p.stdin.end(data);
    });
  } finally {
    running--;
  }
}
