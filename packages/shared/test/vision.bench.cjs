// How long one move takes to work out: 2,000 walls, 20 lights, 6 players, 200 tokens (target: under 15 ms).
//   npm run build -w @glofly/shared && node packages/shared/test/vision.bench.cjs
const s = require('../dist/index.js')
let seed = 3
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const W = 7000, H = 7000
const grid = { size: 70, feet: 5, offsetX: 0, offsetY: 0 }
const walls = []
// Rooms with doorways, like a real dungeon.
for (let i = 0; walls.length < 2000; i++) {
  const x = Math.floor(rnd() * 96) * 70, y = Math.floor(rnd() * 96) * 70, w = (2 + Math.floor(rnd() * 5)) * 70, h = (2 + Math.floor(rnd() * 5)) * 70
  for (const p of [[[x, y], [x + w - 70, y]], [[x + w, y], [x + w, y + h]], [[x + w, y + h], [x, y + h]], [[x, y + h], [x, y + 70]]]) walls.push({ id: 'w' + walls.length, points: p })
}
walls.length = 2000
const time = (n, f) => { f(); const t = []; for (let i = 0; i < n; i++) { const a = performance.now(); f(i); t.push(performance.now() - a) } t.sort((a, b) => a - b); return { median: +t[n >> 1].toFixed(2), p95: +t[Math.floor(n * 0.95)].toFixed(2) } }
let ix
console.log('index (once per wall change)', time(10, () => (ix = s.sightIndex(s.wallSegments({ walls }).sight, W, H))))
const pf = 14
const spot = () => [rnd() * W, rnd() * H]
const lamps = Array.from({ length: 20 }, (_, i) => s.lamp('l' + i, spot(), 20, 40, '#ffffff', ix, pf))
const party = Array.from({ length: 6 }, () => s.eyesAt(spot(), { darkvision: 60, blindsight: 0, truesight: 0 }, false, ix, pf))
const tokens = Array.from({ length: 200 }, spot)
const g = s.exploredGrid(W, H, grid)
for (const mode of ['daylight', 'dark'])
  console.log(`one move, ${mode}`, time(200, () => {
    const mine = s.eyesAt(spot(), { darkvision: 60, blindsight: 0, truesight: 0 }, false, ix, pf)
    const carried = s.lamp('mine', mine.at, 20, 40, '#ffffff', ix, pf)
    const all = [...lamps, carried]
    const eyes = [mine, ...party.slice(1)]
    for (let v = 0; v < 6; v++) for (const t of tokens) s.boxSeen(t[0], t[1], 70, 70, [eyes[v]], mode, all)
    s.markSeen(new Uint8Array(s.exploredBytes(g)), g, [mine], mode, all)
  }))
