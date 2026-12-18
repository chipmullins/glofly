// A leaf module (no imports): which kind of recording a voice message is, by its first bytes.
// Kept apart from attachments.ts so code like bridge/voiceMessages.ts can use it without the database.

/**
 * WebM (desktop), Ogg (Android) or MP4/AAC (iPhones can't record Opus), by the bytes the file
 * starts with.
 */
export function voiceFormat(data: Buffer): "webm" | "ogg" | "m4a" | null {
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return "webm";
  if (data.length >= 4 && data.toString("latin1", 0, 4) === "OggS") return "ogg";
  if (data.length >= 12 && data.toString("latin1", 4, 8) === "ftyp") return "m4a";
  return null;
}
