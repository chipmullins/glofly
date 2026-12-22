// Campfire Round C: line of sight, lights, darkvision, doors and explored areas.
const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('../dist/index.js')

const W = 1000
const H = 1000
const grid = { type: 'square', size: 50, feet: 5, color: '#000000', opacity: 0.2, offsetX: 0, offsetY: 0 }
const PF = s.pxPerFoot(grid)
const wall = (x1, y1, x2, y2, more = {}) => ({ id: `w${x1}-${y1}-${x2}-${y2}`, points: [[x1, y1], [x2, y2]], ...more })
const index = (walls) => s.sightIndex(s.wallSegments({ walls }).sight, W, H)
const eyes = (at, ix, senses = {}, blinded = false) => s.eyesAt(at, { ...s.NO_SENSES, ...senses }, blinded, ix, PF)

test('an empty map is seen whole', () => {
  const v = s.visibility([500, 500], index([]))
  for (const p of [[1, 1], [999, 1], [999, 999], [1, 999], [500, 10], [500, 500]]) assert.ok(s.sees(v, p), String(p))
})

test('a wall hides what is behind it, not what is beside it', () => {
  const v = s.visibility([500, 500], index([wall(600, 400, 600, 600)]))
  assert.ok(!s.sees(v, [700, 500]))
  assert.ok(s.sees(v, [590, 500]))
  assert.ok(s.sees(v, [700, 200]))
  assert.ok(s.sees(v, [300, 500]))
})

test('a closed room keeps sight in, crossed corners and T junctions included', () => {
  // Walls overshoot each other, and one stops exactly on another.
  const room = [wall(380, 400, 620, 400), wall(600, 380, 600, 620), wall(620, 600, 380, 600), wall(400, 620, 400, 380), wall(500, 0, 500, 400)]
  const v = s.visibility([500, 500], index(room))
  let inside = 0
  for (let x = 5; x < W; x += 10)
    for (let y = 5; y < H; y += 10) {
      const inRoom = x > 400 && x < 600 && y > 400 && y < 600
      assert.equal(s.sees(v, [x, y]), inRoom, `${x},${y}`)
      if (inRoom) inside++
    }
  assert.equal(inside, 400)
})

test('sight agrees with a straight line check on random maps', () => {
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  let checked = 0
  for (let m = 0; m < 30; m++) {
    const walls = Array.from({ length: 40 }, () => {
      const x = Math.round(rnd() * W)
      const y = Math.round(rnd() * H)
      return wall(x, y, Math.round(x + (rnd() - 0.5) * 400), Math.round(y + (rnd() - 0.5) * 400))
    })
    const segs = s.wallSegments({ walls }).sight
    const ix = s.sightIndex(segs, W, H)
    const from = [rnd() * W, rnd() * H]
    const v = s.visibility(from, ix)
    const gap = (p) => {
      // How near the straight line passes to any wall's end: too near to call either way.
      const L = Math.hypot(p[0] - from[0], p[1] - from[1]) || 1
      return Math.min(...segs.flatMap((q) => [[q[0], q[1]], [q[2], q[3]]]).map((e) => Math.abs((p[0] - from[0]) * (from[1] - e[1]) - (from[0] - e[0]) * (p[1] - from[1])) / L))
    }
    for (let k = 0; k < 300; k++) {
      const p = [rnd() * W, rnd() * H]
      if (gap(p) < 1) continue
      const blocked = segs.some((q) => {
        const d = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
        const A = [q[0], q[1]]
        const B = [q[2], q[3]]
        return d(from, p, A) !== d(from, p, B) && d(A, B, from) !== d(A, B, p)
      })
      assert.equal(s.sees(v, p), !blocked, `map ${m} from ${from} to ${p}`)
      checked++
    }
  }
  assert.ok(checked > 5000)
})

test('doors: closed and locked block sight and moves, open ones nothing', () => {
  for (const state of ['closed', 'locked', 'open']) {
    const walls = [wall(600, 0, 600, 450), wall(600, 450, 600, 550, { door: { state } }), wall(600, 550, 600, 1000)]
    const v = s.visibility([500, 500], index(walls))
    assert.equal(s.sees(v, [700, 500]), state === 'open', state)
    const mv = s.moveIndex(s.wallSegments({ walls }).move, W, H)
    assert.equal(s.crossesWall(mv, [500, 500], [700, 500]), state !== 'open', state)
    assert.ok(s.crossesWall(mv, [500, 200], [700, 200]))
  }
})

test('windows and invisible walls stop moves but not sight; hidden pieces do nothing', () => {
  for (const kind of ['window', 'invisible']) {
    const segs = s.wallSegments({ walls: [wall(600, 0, 600, 1000, { kind })] })
    assert.deepEqual([segs.sight.length, segs.move.length], [0, 1])
  }
  const segs = s.wallSegments({ walls: [wall(1, 1, 2, 2, { hidden: true }), wall(3, 3, 4, 4, { layer: 'up' })], layers: [{ id: 'up', name: 'Up', hidden: true }] })
  assert.deepEqual([segs.sight.length, segs.move.length], [0, 0])
})

test('paths: round a wall is fine, through it is not', () => {
  const ix = s.moveIndex(s.wallSegments({ walls: [wall(600, 300, 600, 700)] }).move, W, H)
  assert.ok(s.pathBlocked(ix, [[500, 500], [700, 500]]))
  assert.ok(!s.pathBlocked(ix, [[500, 500], [500, 200], [700, 200], [700, 500]]))
  assert.ok(!s.pathBlocked(ix, [[500, 500], [590, 500]]))
})

test('darkness: only light, darkvision, blindsight or truesight show anything', () => {
  const ix = index([])
  const torch = s.lamp('t', [500, 500], 20, 40, '#ffb347', ix, PF)
  const me = [eyes([200, 500], ix)]
  assert.equal(s.pointSeen([550, 500], me, 'dark', [torch]), 'bright')
  assert.equal(s.pointSeen([800, 500], me, 'dark', [torch]), 'dim')
  assert.equal(s.pointSeen([950, 500], me, 'dark', [torch]), null)
  assert.equal(s.pointSeen([210, 500], me, 'dark', []), null)
  const elf = [eyes([200, 500], ix, { darkvision: 60 })]
  assert.equal(s.pointSeen([210, 500], elf, 'dark', []), 'dark')
  assert.equal(s.pointSeen([200 + 61 * PF, 500], elf, 'dark', []), null)
  assert.equal(s.pointSeen([210, 500], [eyes([200, 500], ix, { truesight: 30 })], 'dark', []), 'bright')
  assert.equal(s.pointSeen([900, 900], me, 'daylight', []), 'bright')
  assert.equal(s.pointSeen([900, 900], me, 'dim', []), 'dim')
})

test('light does not shine through walls', () => {
  const ix = index([wall(600, 0, 600, 1000)])
  const torch = s.lamp('t', [650, 500], 20, 40, '#ffb347', ix, PF)
  assert.equal(s.pointSeen([550, 500], [eyes([300, 500], ix)], 'dark', [torch]), null)
})

test('blinded: only blindsight is left', () => {
  const ix = index([])
  assert.equal(s.pointSeen([300, 500], [eyes([200, 500], ix, { darkvision: 60 }, true)], 'daylight', []), null)
  assert.equal(s.pointSeen([300, 500], [eyes([200, 500], ix, { blindsight: 30 }, true)], 'daylight', []), 'dark')
})

test('a party sees what any of its members sees', () => {
  const ix = index([wall(500, 0, 500, 1000)])
  const a = eyes([200, 500], ix)
  const b = eyes([800, 500], ix)
  assert.equal(s.pointSeen([900, 500], [a], 'daylight', []), null)
  assert.equal(s.pointSeen([900, 500], [a, b], 'daylight', []), 'bright')
})

test('senses are read from sheets and stat blocks', () => {
  assert.deepEqual(s.parseSenses('Darkvision 60 ft'), { darkvision: 60, blindsight: 0, truesight: 0 })
  assert.deepEqual(s.parseSenses('blindsight 10 ft., darkvision 120 ft., passive Perception 14'), { darkvision: 120, blindsight: 10, truesight: 0 })
  assert.deepEqual(s.parseSenses('tremorsense 60 ft., truesight 30 ft.'), { darkvision: 0, blindsight: 60, truesight: 30 })
  assert.deepEqual(s.parseSenses(undefined), s.NO_SENSES)
})

test('explored squares: marked once seen, kept, and turned into runs', () => {
  const ix = index([wall(500, 0, 500, 1000)])
  const g = s.exploredGrid(W, H, grid)
  assert.deepEqual([g.cols, g.rows], [20, 20])
  const bits = new Uint8Array(s.exploredBytes(g))
  const me = [eyes([225, 525], ix)]
  assert.ok(s.markSeen(bits, g, me, 'daylight', []))
  assert.ok(!s.markSeen(bits, g, me, 'daylight', []), 'nothing new the second time')
  assert.ok(s.exploredAt(bits, g, [100, 100]))
  assert.ok(!s.exploredAt(bits, g, [700, 100]))
  assert.deepEqual(s.exploredRuns(bits, g)[0], [0, 0, 10])
  const huge = s.exploredGrid(20000, 20000, { size: 10, offsetX: 3, offsetY: 0 })
  assert.ok(huge.cols <= 256 && huge.rows <= 256)
})

test('door reach is measured from the token\'s edge', () => {
  const door = [[600, 450], [600, 550]]
  assert.equal(s.doorDistanceFt({ x: 550, y: 500, w: 1, h: 1 }, door, grid), 0)
  assert.equal(s.doorDistanceFt({ x: 500, y: 500, w: 1, h: 1 }, door, grid), 5)
  assert.equal(s.doorDistanceFt({ x: 450, y: 500, w: 1, h: 1 }, door, grid), 10)
})

test('players get secret doors as walls, and no invisible or line walls', () => {
  const built = s.normalizeBuilt({
    walls: [
      wall(0, 0, 9, 0, { id: 'a', door: { state: 'closed', secret: true } }),
      wall(0, 1, 9, 1, { id: 'b', kind: 'invisible' }),
      wall(0, 2, 9, 2, { id: 'c', line: true }),
      wall(0, 3, 9, 3, { id: 'd', line: true, door: { state: 'locked', playersOpen: true } }),
      wall(0, 4, 9, 4, { id: 'e', line: true, door: { state: 'locked', secret: true } }),
      wall(0, 5, 9, 5, { id: 'f', door: { state: 'open', secret: true } })
    ],
    lights: [{ id: 'l', x: 1, y: 1, bright: 20, dim: 40, color: '#ffb347' }]
  })
  const p = s.shownToPlayers(built)
  assert.deepEqual(p.walls.map((w) => w.id), ['a', 'd', 'f'])
  assert.equal(p.walls[0].door, undefined)
  assert.equal(JSON.stringify(p).includes('secret'), false)
  assert.equal('lights' in p, false)
  assert.equal(built.lights.length, 1)
})

test('an older app saving a map keeps its lights, wall kinds and door settings', () => {
  const before = s.normalizeBuilt({ walls: [wall(0, 0, 9, 0, { id: 'a', kind: 'window' }), wall(0, 1, 9, 1, { id: 'b', door: { state: 'locked', secret: true } })], lights: [{ id: 'l', x: 1, y: 1, bright: 20, dim: 40 }] })
  const old = s.normalizeBuilt({ walls: [wall(0, 0, 9, 0, { id: 'a' }), wall(0, 1, 9, 1, { id: 'b', door: { state: 'closed' } })] })
  const out = s.carryLighting(before, old)
  assert.equal(out.walls[0].kind, 'window')
  assert.deepEqual(out.walls[1].door, { state: 'closed', secret: true })
  assert.equal(out.lights.length, 1)
})

test('a door drawn on a wall cuts the wall, whichever way either was drawn', () => {
  let n = 0
  const id = () => `n${++n}`
  for (const [x1, x2] of [[0, 1000], [1000, 0]])
    for (const [a, b] of [[[400, 500], [450, 500]], [[450, 500], [400, 500]]]) {
      const out = s.cutWalls([wall(x1, 500, x2, 500), wall(0, 300, 1000, 300)], a, b, id)
      assert.equal(out.length, 3)
      const walls = [...out, wall(...a, ...b, { door: { state: 'open' } })]
      const v = s.visibility([425, 600], index(walls))
      assert.ok(s.sees(v, [425, 400]))
      assert.ok(!s.sees(v, [100, 400]))
    }
  const corner = s.cutWalls([{ id: 'r', points: [[0, 0], [200, 0], [200, 200]] }], [200, 50], [200, 100], id)
  assert.deepEqual(corner.map((w) => w.points), [[[0, 0], [200, 0], [200, 50]], [[200, 100], [200, 200]]])
})

test('sight that runs out of work never shows more than full sight', () => {
  const walls = Array.from({ length: 400 }, (_, i) => ({ id: `w${i}`, points: [[(i * 137) % 990, (i * 71) % 990], [((i * 137) % 990) + 25, ((i * 71) % 990) + 9]] }))
  const ix = s.sightIndex(s.wallSegments({ walls }).sight, 1000, 1000)
  for (const radius of [Infinity, 400]) {
    const all = { left: 1e9 }
    const full = s.visibility([503, 497], ix, radius, all)
    const used = 1e9 - all.left
    let partly = 0
    for (const share of [0, 0.3, 0.5, 0.7, 0.85, 0.95]) {
      const left = Math.floor(used * share)
      const cut = s.visibility([503, 497], ix, radius, { left })
      let n = 0
      for (let x = 5; x < 1000; x += 13) for (let y = 5; y < 1000; y += 13) {
        if (!s.sees(cut, [x, y])) continue
        n++
        assert.ok(s.sees(full, [x, y]), `${x},${y} with ${left}`)
      }
      if (cut.cut && n) partly++
    }
    assert.ok(partly > 0, 'some were cut part way')
  }
})
