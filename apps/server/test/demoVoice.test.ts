// 1.0.1: voice messages across the Discord bridge (the parts that don't need ffmpeg or Discord).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DISCORD_VOICE_FLAG, discordVoiceOf, discordWaveform, voiceInfoFromDiscord } from "../src/bridge/voiceMessages";

test("Glofly's waveform becomes Discord's bytes and back", () => {
  const w = discordWaveform([0, 50, 100]);
  assert.deepEqual([...Buffer.from(w, "base64")], [0, 128, 255]);
  const info = voiceInfoFromDiscord({ id: "1", filename: "voice-message.ogg", size: 10, url: "", content_type: "audio/ogg", duration_secs: 3.25, waveform: w });
  assert.deepEqual(info, { durationMs: 3250, peaks: [0, 50, 100] });
});

test("Only Discord voice messages count (flag, one audio file with a length)", () => {
  const a = { id: "1", filename: "voice-message.ogg", size: 10, url: "", content_type: "audio/ogg", duration_secs: 2 };
  assert.equal(discordVoiceOf({ flags: DISCORD_VOICE_FLAG, attachments: [a] })?.id, "1");
  assert.equal(discordVoiceOf({ flags: 0, attachments: [a] }), null);
  assert.equal(discordVoiceOf({ flags: DISCORD_VOICE_FLAG, attachments: [{ ...a, content_type: "image/png" }] }), null);
  // Too long for a Glofly voice message: copied as an ordinary file instead.
  assert.equal(voiceInfoFromDiscord({ ...a, duration_secs: 60 * 60 }), null);
});
