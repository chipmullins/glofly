import sharp from "sharp";

// 1.0.1 demo worlds: every picture in a demo is drawn here (no stock photos, nothing of anyone
// real, except Chip's own photo: chipPhoto.ts): profile pictures, two photos for the chats, the constellation's icon and its custom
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

// ───────────── Faces (1.1): the friends and the table's characters ─────────────

type Face = {
  /** Background gradient */
  bg: [string, string];
  skin: string;
  hair: string;
  style: "long" | "short" | "bun" | "curly" | "beanie" | "bob" | "hood" | "bald";
  top: string;
  brows?: string;
  glasses?: boolean;
  headphones?: string;
  beard?: string;
  smile?: "open" | "soft";
};

/** The people of a demo, by name. Drawn, and nobody real. */
export const FACES: Record<string, Face> = {
  riley: { bg: ["#f47a1f", "#ffb347"], skin: "#f1c7a3", hair: "#5a2f1c", style: "short", top: "#24332f", smile: "soft" },
  sam: { bg: ["#5a49c4", "#9f7aea"], skin: "#c98f65", hair: "#20151a", style: "curly", top: "#ffd27a", smile: "open" },
  maya: { bg: ["#ff7eb3", "#ff9a4d"], skin: "#b9774d", hair: "#2a1710", style: "long", top: "#fff1e4", smile: "open" },
  jordan: { bg: ["#4facfe", "#00c6a7"], skin: "#7a4a30", hair: "#17100d", style: "short", top: "#0f3b57", headphones: "#ffe08a", smile: "open" },
  priya: { bg: ["#a18cd1", "#fbc2eb"], skin: "#c68a5e", hair: "#1c1214", style: "bun", top: "#5b3f96", glasses: true, smile: "soft" },
  leo: { bg: ["#43e97b", "#2f8f66"], skin: "#f3cfb0", hair: "#c2622d", style: "beanie", top: "#174a35", beard: "#b85a28", smile: "soft" },
  ava: { bg: ["#f6d365", "#fda085"], skin: "#f7d9c0", hair: "#d8a13d", style: "bob", top: "#c2405f", smile: "open" },
  lyra: { bg: ["#22403a", "#5f8a5a"], skin: "#c98f65", hair: "#3a1f14", style: "hood", top: "#2f5a3c", smile: "soft" },
  bram: { bg: ["#39455c", "#7b6a58"], skin: "#a9a7a0", hair: "#2c2a2a", style: "bald", top: "#6a7280", beard: "#3b3837", smile: "soft" },
};

function faceSvg(f: Face): string {
  const long = f.style === "long" ? `<path d="M70 120 C58 60 100 34 130 36 C166 34 202 62 188 124 C194 168 190 204 200 226 L56 226 C70 200 64 168 70 120Z" fill="${f.hair}"/>` : "";
  const bob = f.style === "bob" ? `<path d="M66 118 C60 58 98 38 128 38 C160 38 198 58 190 118 C196 150 190 168 180 176 L76 176 C64 166 62 148 66 118Z" fill="${f.hair}"/>` : "";
  const bun = f.style === "bun" ? `<circle cx="128" cy="38" r="24" fill="${f.hair}"/><path d="M74 118 C66 66 100 48 128 48 C158 48 190 66 182 118 Z" fill="${f.hair}"/>` : "";
  const hood = f.style === "hood" ? `<path d="M128 22 C74 26 50 84 56 146 C58 184 40 210 34 256 L222 256 C216 210 198 184 200 146 C206 84 182 26 128 22Z" fill="${f.top}"/><path d="M128 44 C90 46 72 86 76 132 C78 168 98 190 128 190 C158 190 178 168 180 132 C184 86 166 46 128 44Z" fill="#14251c"/>` : "";
  const front: Record<Face["style"], string> = {
    long: `<path d="M80 112 C78 66 108 54 134 54 C160 54 180 70 177 112 C168 88 150 80 132 82 C112 98 92 96 80 112Z" fill="${f.hair}"/>`,
    bob: `<path d="M80 108 C78 66 106 56 130 56 C158 56 178 70 177 108 C160 104 146 92 140 78 C124 96 100 102 80 108Z" fill="${f.hair}"/>`,
    bun: `<path d="M80 106 C80 70 106 60 128 60 C152 60 176 70 176 106 C160 86 144 80 128 80 C110 80 94 86 80 106Z" fill="${f.hair}"/>`,
    short: `<path d="M78 110 C70 62 100 44 132 46 C164 44 186 66 178 110 C172 92 166 86 158 82 C136 92 104 86 92 84 C86 90 82 96 78 110Z" fill="${f.hair}"/>`,
    curly: [[86, 84], [100, 64], [122, 54], [146, 56], [166, 70], [174, 92], [80, 104], [178, 110], [112, 76], [140, 74]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="19" fill="${f.hair}"/>`).join(""),
    beanie: `<path d="M74 100 C72 48 104 34 128 34 C154 34 184 48 182 100Z" fill="#e2553d"/><rect x="70" y="88" width="116" height="22" rx="11" fill="#b93f2b"/><circle cx="128" cy="30" r="12" fill="#ffd9c2"/>`,
    hood: `<path d="M88 104 C86 74 106 62 128 62 C150 62 170 74 168 104 C156 88 142 84 124 84 C108 92 98 92 88 104Z" fill="${f.hair}"/>`,
    bald: `<path d="M96 66 l12 -6 M108 58 l10 26 M118 84 l-8 14" stroke="#6d7f93" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.75"/>`,
  };
  const mouth = f.smile === "open" ? `<path d="M108 148 q20 22 40 0 q-20 6 -40 0z" fill="#fff" stroke="#6b2f26" stroke-width="3" stroke-linejoin="round"/>` : `<path d="M110 150 q18 12 36 0" stroke="#5a2a22" stroke-width="4.5" fill="none" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${f.bg[0]}"/><stop offset="1" stop-color="${f.bg[1]}"/></linearGradient></defs>
  <rect width="256" height="256" fill="url(#g)"/><circle cx="206" cy="50" r="40" fill="#fff6d6" fill-opacity="0.18"/>
  ${long}${bob}${bun}${hood}
  <path d="M28 256 C32 210 78 194 128 194 C178 194 224 210 228 256Z" fill="${f.top}"/>
  <path d="M108 168 h40 v26 c0 16 -40 16 -40 0z" fill="${f.skin}"/><path d="M108 176 q20 16 40 0 v8 q-20 14 -40 0z" fill="#000" fill-opacity="0.14"/>
  <ellipse cx="128" cy="120" rx="49" ry="56" fill="${f.skin}"/>
  ${f.beard ? `<path d="M80 126 C82 168 104 184 128 184 C152 184 174 168 176 126 C168 142 156 140 146 138 C134 132 122 132 110 138 C100 140 88 142 80 126Z" fill="${f.beard}"/>` : ""}
  ${front[f.style]}
  <circle cx="109" cy="122" r="6" fill="#24170f"/><circle cx="147" cy="122" r="6" fill="#24170f"/><circle cx="111" cy="120" r="2" fill="#fff"/><circle cx="149" cy="120" r="2" fill="#fff"/>
  <path d="M99 107 q10 -7 20 -1 M137 106 q10 -6 20 1" stroke="${f.brows ?? f.hair}" stroke-width="4.5" fill="none" stroke-linecap="round"/>
  <ellipse cx="96" cy="138" rx="9" ry="5" fill="#e2553d" fill-opacity="0.22"/><ellipse cx="160" cy="138" rx="9" ry="5" fill="#e2553d" fill-opacity="0.22"/>
  ${mouth}
  ${f.glasses ? `<g fill="none" stroke="#2b1b3d" stroke-width="4"><circle cx="108" cy="122" r="17"/><circle cx="148" cy="122" r="17"/><path d="M125 121 h6"/></g>` : ""}
  ${f.headphones ? `<path d="M76 118 C70 44 186 44 180 118" stroke="${f.headphones}" stroke-width="9" fill="none"/><rect x="66" y="108" width="20" height="36" rx="9" fill="${f.headphones}"/><rect x="170" y="108" width="20" height="36" rx="9" fill="${f.headphones}"/>` : ""}
</svg>`;
}

/** Someone's face, by name ("maya", "lyra"). */
export const facePicture = (who: string): Promise<Buffer> => draw(`face:${who}`, faceSvg(FACES[who]), { w: 256, h: 256 });

/** The crypt's other creatures. */
export function creaturePicture(kind: "skeleton" | "owl"): Promise<Buffer> {
  const art = {
    skeleton: `<rect width="256" height="256" fill="url(#g)"/><path d="M52 256 C60 214 92 202 128 202 C164 202 196 214 204 256Z" fill="#2c2830"/><path d="M84 220 h88 M92 238 h72" stroke="#cfc6ae" stroke-width="9" stroke-linecap="round"/>
      <path d="M128 36 C78 36 58 78 62 118 C64 140 78 148 84 158 L88 186 C100 196 156 196 168 186 L172 158 C178 148 192 140 194 118 C198 78 178 36 128 36Z" fill="#e9e1c9"/>
      <path d="M150 40 l-10 26 l14 14 l-8 18" stroke="#8d846c" stroke-width="4" fill="none"/>
      <ellipse cx="102" cy="116" rx="20" ry="22" fill="#17131b"/><ellipse cx="154" cy="116" rx="20" ry="22" fill="#17131b"/>
      <circle cx="102" cy="118" r="7" fill="#6ff0d0"/><circle cx="154" cy="118" r="7" fill="#6ff0d0"/><circle cx="102" cy="118" r="15" fill="#6ff0d0" fill-opacity="0.25"/><circle cx="154" cy="118" r="15" fill="#6ff0d0" fill-opacity="0.25"/>
      <path d="M128 132 l-9 18 h18z" fill="#17131b"/><path d="M98 168 h60 M106 160 v18 M117 160 v20 M128 160 v20 M139 160 v20 M150 160 v18" stroke="#17131b" stroke-width="4" stroke-linecap="round"/>`,
    owl: `<rect width="256" height="256" fill="url(#g)"/><path d="M66 92 L78 44 L112 72 Z M190 92 L178 44 L144 72Z" fill="#8a5b34"/><ellipse cx="128" cy="150" rx="74" ry="92" fill="#a8713f"/><ellipse cx="128" cy="184" rx="46" ry="58" fill="#f0d9b4"/>
      <circle cx="98" cy="112" r="34" fill="#f7ead2"/><circle cx="158" cy="112" r="34" fill="#f7ead2"/><circle cx="98" cy="112" r="19" fill="#ffb52e"/><circle cx="158" cy="112" r="19" fill="#ffb52e"/><circle cx="98" cy="112" r="10" fill="#1d130c"/><circle cx="158" cy="112" r="10" fill="#1d130c"/><circle cx="102" cy="108" r="3.5" fill="#fff"/><circle cx="162" cy="108" r="3.5" fill="#fff"/>
      <path d="M118 134 h20 l-10 20z" fill="#e07b2a"/><path d="M104 178 q8 8 16 0 M136 178 q8 8 16 0 M120 198 q8 8 16 0" stroke="#c39a66" stroke-width="5" fill="none" stroke-linecap="round"/>`,
  };
  const bg = kind === "skeleton" ? ["#2a2436", "#46605e"] : ["#20304f", "#5d6a92"];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs>${art[kind]}</svg>`;
  return draw(`creature:${kind}`, svg, { w: 256, h: 256 });
}
