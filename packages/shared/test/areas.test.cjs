const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('../dist/index.js')
const grid = { size: 70, feet: 5 }
const at = (c, r, w = 1) => ({ id: `${c},${r}`, x: c * 70, y: r * 70, w, h: w })
const ids = (l) => l.map((t) => t.id)
test('a circle takes who stands within its radius, big creatures by any square', () => {
  const a = { kind: 'circle', ft: 10, from: [0, 0], to: [350, 350] }
  assert.deepEqual(ids(s.tokensInArea([at(5, 5), at(3, 4), at(2, 5), at(6, 6), at(1, 4, 2), at(1, 4, 3)], a, grid)), ['5,5', '3,4', '1,4'])
})
test('a cone is as wide as it is long, points any way, and misses what is behind', () => {
  const a = { kind: 'cone', ft: 15, from: [350, 385], to: [700, 385] }
  assert.deepEqual(ids(s.tokensInArea([at(5, 5), at(7, 5), at(7, 6), at(7, 4), at(5, 4), at(4, 5), at(8, 5)], a, grid)), ['5,5', '7,5', '7,6', '7,4'])
  const up = { kind: 'cone', ft: 15, from: [385, 350], to: [385, 0] }
  assert.deepEqual(ids(s.tokensInArea([at(5, 4), at(5, 5)], up, grid)), ['5,4'])
})
test('a line is 5 ft wide, a cube is square', () => {
  assert.deepEqual(ids(s.tokensInArea([at(1, 0), at(5, 0), at(6, 0), at(1, 1)], { kind: 'line', ft: 30, from: [0, 35], to: [300, 35] }, grid)), ['1,0', '5,0'])
  assert.deepEqual(ids(s.tokensInArea([at(0, 0), at(1, 1), at(2, 1)], { kind: 'cube', ft: 10, from: [0, 0], to: [70, 70] }, grid)), ['0,0', '1,1'])
})
