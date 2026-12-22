const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('../dist/index.js')
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const file = (o = {}) => JSON.stringify({ format: 0.3, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 }, line_of_sight: [[{ x: 0, y: 4 }, { x: 10, y: 4 }]], portals: [{ position: { x: 5.5, y: 4 }, bounds: [{ x: 5, y: 4 }, { x: 6, y: 4 }], closed: true }], lights: [{ position: { x: 2, y: 2 }, range: 6, color: 'ffeccd8b' }], environment: { ambient_light: 'ff202020' }, image: PNG, ...o })

test('walls, doors and lights come in at the picture\'s size; doors cut their wall', () => {
  const r = s.readMapFile(file())
  assert.ok(r.ok, r.error)
  const m = r.map
  assert.deepEqual(m.walls.map((w) => w.points), [[[0, 400], [500, 400]], [[600, 400], [1000, 400]]])
  assert.deepEqual(m.doors[0].points, [[500, 400], [600, 400]])
  assert.equal(m.doors[0].door.state, 'closed')
  assert.deepEqual([m.lights[0].bright, m.lights[0].dim, m.lights[0].color], [15, 30, '#eccd8b'])
  assert.equal(m.dark, true)
  assert.ok([...m.walls, ...m.doors].every((w) => w.line))
  const b = s.normalizeBuilt({ walls: [...m.walls, ...m.doors], lights: m.lights })
  assert.deepEqual([b.walls.length, b.lights.length], [3, 1])
  assert.deepEqual(s.scaleImport(m.walls, 0.5)[0].points, [[0, 200], [250, 200]])
})
test('an origin away from zero is lined up', () => {
  const r = s.readMapFile(file({ resolution: { map_origin: { x: 3, y: 2 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 }, line_of_sight: [[{ x: 3, y: 2 }, { x: 5, y: 2 }]], portals: [] }))
  assert.deepEqual(r.map.walls[0].points, [[0, 0], [200, 0]])
})
test('bad files are refused with a reason; odd parts are skipped', () => {
  for (const bad of ['', '[]', '{}', 'null', file({ image: '' }), file({ image: 'PHN2Zz4=' }), file({ resolution: { map_size: { x: 1e9, y: 8 }, pixels_per_grid: 100 } })]) assert.equal(s.readMapFile(bad).ok, false)
  const r = s.readMapFile(file({ line_of_sight: [null, 'x', [{ x: 'a' }], [{ x: 1, y: 1 }, { x: 1e12, y: 1 }], [{ x: 1, y: 1 }, { x: 2, y: 1 }]], portals: [{}, { bounds: [1, 2] }], lights: [{ position: null }, { position: { x: 1, y: 1 }, range: Infinity }] }))
  assert.deepEqual([r.map.walls.length, r.map.doors.length, r.map.lights.length], [1, 0, 0])
})
test('huge files stop at the limits', () => {
  const r = s.readMapFile(file({ line_of_sight: Array.from({ length: 6000 }, (_, i) => [{ x: i % 10, y: 1 }, { x: (i % 10) + 0.5, y: 2 }]), portals: [], lights: Array(300).fill({ position: { x: 1, y: 1 }, range: 2 }) }))
  assert.deepEqual([r.map.walls.length, r.map.lights.length, r.map.dropped], [5000, 200, 1100])
  const long = s.readMapFile(file({ line_of_sight: [Array.from({ length: 450 }, (_, i) => ({ x: (i % 2) * 5, y: (i / 450) * 7 }))], portals: [] }))
  assert.ok(long.map.walls.every((w) => w.points.length <= 200))
  assert.deepEqual(long.map.walls[1].points[0], long.map.walls[0].points[199], 'no gap where a long wall continues')
})
