import sharp from "sharp";

// 1.0.1 demo worlds: every picture in a demo is drawn here (no stock photos, nothing of anyone
// real): profile pictures, two photos for the chats, the constellation's icon and its custom
// emoji. Drawn once per server start and kept in memory (a demo is made in well under a second).

const cache = new Map<string, Promise<Buffer>>();

function draw(key: string, svg: string, size: { w: number; h: number }): Promise<Buffer> {
  let p = cache.get(key);
  if (!p) {
    p = sharp(Buffer.from(svg)).resize(size.w, size.h).webp({ quality: 84 }).toBuffer();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** PNG instead (chat photos go through the normal upload cleaning, which wants a real image). */
function drawPng(key: string, svg: string, size: { w: number; h: number }): Promise<Buffer> {
  let p = cache.get(key);
  if (!p) {
    p = sharp(Buffer.from(svg)).resize(size.w, size.h).png().toBuffer();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** A profile picture: a soft two-color orb with a little glow, different per person. */
export function avatarPicture(from: string, to: string, spark = "#fff6d6"): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>
    <radialGradient id="s" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${spark}" stop-opacity="0.95"/><stop offset="1" stop-color="${spark}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="256" height="256" fill="url(#g)"/>
  <circle cx="128" cy="112" r="46" fill="#ffffff" fill-opacity="0.85"/>
  <path d="M48 236c10-48 44-72 80-72s70 24 80 72z" fill="#ffffff" fill-opacity="0.85"/>
  <circle cx="196" cy="58" r="34" fill="url(#s)"/>
  <circle cx="196" cy="58" r="6" fill="${spark}"/>
</svg>`;
  return draw(`avatar:${from}:${to}:${spark}`, svg, { w: 256, h: 256 });
}

/** A sunset over a lake (Maya's photo). */
export function sunsetPhoto(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1b4a"/><stop offset="0.45" stop-color="#c2477a"/><stop offset="0.75" stop-color="#ff9a4d"/><stop offset="1" stop-color="#ffd27a"/></linearGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e07a4f"/><stop offset="1" stop-color="#1f1838"/></linearGradient>
    <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff1b8"/><stop offset="0.6" stop-color="#ffc861"/><stop offset="1" stop-color="#ffc861" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="520" fill="url(#sky)"/>
  <circle cx="600" cy="500" r="150" fill="url(#sun)"/>
  <path d="M0 470 L160 380 L300 450 L470 360 L620 470 L800 390 L980 460 L1200 380 L1200 520 L0 520Z" fill="#3a2246"/>
  <rect y="520" width="1200" height="280" fill="url(#lake)"/>
  <g fill="#ffe3a3" fill-opacity="0.55">
    <rect x="520" y="540" width="160" height="6" rx="3"/><rect x="545" y="570" width="110" height="5" rx="2.5"/>
    <rect x="565" y="600" width="70" height="4" rx="2"/><rect x="580" y="630" width="40" height="4" rx="2"/>
  </g>
  <path d="M120 800 L150 690 L180 800Z M190 800 L215 720 L240 800Z" fill="#140d24"/>
</svg>`;
  return drawPng("photo:sunset", svg, { w: 1200, h: 800 });
}

/** A night trail with fireflies (Jordan's photo, and the #clips picture). */
export function trailPhoto(): Promise<Buffer> {
  const flies = [
    [140, 520], [260, 470], [330, 590], [480, 430], [560, 560], [690, 500], [760, 420], [880, 580], [980, 470], [1060, 540],
  ]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="18" fill="url(#fly)"/><circle cx="${x}" cy="${y}" r="4" fill="#fff4b0"/>`)
    .join("");
  const stars = Array.from({ length: 60 }, (_, i) => {
    const x = (i * 197) % 1200;
    const y = (i * 83) % 330;
    return `<circle cx="${x}" cy="${y}" r="${i % 5 === 0 ? 2.2 : 1.2}" fill="#fff" fill-opacity="${0.5 + (i % 3) * 0.2}"/>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1033"/><stop offset="1" stop-color="#2d2a6b"/></linearGradient>
    <radialGradient id="fly" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffe066" stop-opacity="0.9"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#sky)"/>
  ${stars}
  <circle cx="980" cy="140" r="56" fill="#fdf3d0"/><circle cx="1004" cy="126" r="52" fill="#151a45"/>
  <path d="M0 520 L200 400 L380 480 L560 360 L760 470 L940 380 L1200 470 L1200 800 L0 800Z" fill="#17153d"/>
  <path d="M0 640 C300 560 520 700 760 620 S1100 600 1200 640 L1200 800 L0 800Z" fill="#0b0a24"/>
  <path d="M520 800 C560 720 620 690 700 640" stroke="#3b3270" stroke-width="26" fill="none" stroke-linecap="round"/>
  ${flies}
</svg>`;
  return drawPng("photo:trail", svg, { w: 1200, h: 800 });
}

/** Night Owls' icon: a round owl under the moon. */
export function owlIcon(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2370"/><stop offset="1" stop-color="#5b3aa6"/></linearGradient></defs>
  <rect width="256" height="256" fill="url(#bg)"/>
  <circle cx="200" cy="56" r="26" fill="#ffe7a6"/><circle cx="212" cy="48" r="24" fill="#3a2d86"/>
  <path d="M70 92 L96 64 L110 96 Z M186 92 L160 64 L146 96 Z" fill="#c98d4a"/>
  <ellipse cx="128" cy="150" rx="70" ry="78" fill="#c98d4a"/>
  <ellipse cx="128" cy="172" rx="44" ry="48" fill="#f3d3a1"/>
  <circle cx="100" cy="126" r="26" fill="#fff"/><circle cx="156" cy="126" r="26" fill="#fff"/>
  <circle cx="100" cy="128" r="12" fill="#24170f"/><circle cx="156" cy="128" r="12" fill="#24170f"/>
  <circle cx="104" cy="123" r="4" fill="#fff"/><circle cx="160" cy="123" r="4" fill="#fff"/>
  <path d="M120 150 L136 150 L128 164 Z" fill="#f47a1f"/>
</svg>`;
  return draw("icon:owl", svg, { w: 256, h: 256 });
}

/** The constellation's custom emoji (128 × 128, see-through). */
export function emojiPicture(name: "owlhoot" | "glowup" | "moonnap"): Promise<Buffer> {
  const art: Record<typeof name, string> = {
    owlhoot: `<path d="M24 34 L40 16 L50 36 Z M104 34 L88 16 L78 36 Z" fill="#c98d4a"/>
      <ellipse cx="64" cy="72" rx="44" ry="48" fill="#c98d4a"/><ellipse cx="64" cy="86" rx="28" ry="30" fill="#f3d3a1"/>
      <circle cx="46" cy="58" r="17" fill="#fff"/><circle cx="82" cy="58" r="17" fill="#fff"/>
      <circle cx="46" cy="60" r="8" fill="#24170f"/><circle cx="82" cy="60" r="8" fill="#24170f"/>
      <path d="M58 76 L70 76 L64 86 Z" fill="#f47a1f"/>`,
    glowup: `<circle cx="64" cy="64" r="56" fill="#ffd34d" fill-opacity="0.25"/><circle cx="64" cy="64" r="36" fill="#ffd34d" fill-opacity="0.45"/>
      <ellipse cx="64" cy="72" rx="16" ry="24" fill="#ffe680"/><ellipse cx="64" cy="48" rx="12" ry="12" fill="#3b2a1f"/>
      <ellipse cx="44" cy="54" rx="16" ry="9" fill="#ffffff" fill-opacity="0.8" transform="rotate(-30 44 54)"/>
      <ellipse cx="84" cy="54" rx="16" ry="9" fill="#ffffff" fill-opacity="0.8" transform="rotate(30 84 54)"/>`,
    moonnap: `<path d="M64 14 A50 50 0 1 0 114 64 A40 40 0 1 1 64 14 Z" fill="#f6c453"/>
      <path d="M40 70 q8 6 16 0 M66 82 q8 6 16 0" stroke="#5a3d10" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M90 18 h16 l-16 18 h16" stroke="#8fb4ff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">${art[name]}</svg>`;
  return draw(`emoji:${name}`, svg, { w: 128, h: 128 });
}
