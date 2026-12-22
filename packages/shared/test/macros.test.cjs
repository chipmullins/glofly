const test = require('node:test')
const assert = require('node:assert/strict')
const s = require('../dist/index.js')
const sheet = s.normalizeSheet({ abilities: { str: 8, dex: 18, con: 10, int: 10, wis: 14, cha: 10 }, classes: [{ name: 'Ranger', level: 4, hitDie: 10, caster: 'half' }], spellcasting: { ability: 'wis' } })
const seq = (...v) => () => v.length > 1 ? v.shift() : v[0]

test('sheet values fill in with the right signs, and nothing else gets through', () => {
  assert.equal(s.fillSheetValues('1d20 + @dex + @prof', sheet), '1d20 + 4 + 2')
  assert.equal(s.fillSheetValues('1d20 + @str', sheet), '1d20 - 1')
  assert.equal(s.fillSheetValues('1d20-@str', sheet), '1d20+1')
  assert.equal(s.fillSheetValues('@level', sheet), '4')
  assert.equal(s.fillSheetValues('@spelldc', sheet), '12')
  assert.ok(s.parseDice(s.fillSheetValues('@str + 1d4', sheet)).ok)
  for (const bad of ['@hp', '@dexterity', '1d20+@__proto__', '@constructor']) assert.equal(s.fillSheetValues(bad, sheet), null, bad)
})
test('labels after a roll', () => {
  assert.deepEqual(s.splitRollLabel('1d20+2 Perception'), { expression: '1d20+2', label: 'Perception' })
  assert.deepEqual(s.splitRollLabel('2d6 + 3 fire damage'), { expression: '2d6 + 3', label: 'fire damage' })
  assert.deepEqual(s.splitRollLabel('1d20+5'), { expression: '1d20+5', label: null })
  assert.equal(s.splitRollLabel('hello there').label, null)
})
test('macro steps: only what macros can do', () => {
  assert.ok(s.normalizeMacroSteps([{ kind: 'attack', attackId: 'a1' }, { kind: 'damage', dice: '1d6', label: "Hunter's Mark" }, { kind: 'roll', dice: '1d20 + @dex', label: 'Hide' }]).ok)
  assert.equal(s.normalizeMacroSteps([{ kind: 'damage', dice: '1d6' }]).ok, false)
  assert.equal(s.normalizeMacroSteps([{ kind: 'eval', code: '1' }]).ok, false)
  assert.equal(s.normalizeMacroSteps([{ kind: 'roll', dice: '@secret' }]).ok, false)
  assert.equal(s.normalizeMacroSteps(Array(11).fill({ kind: 'roll', dice: '1d4' })).ok, false)
})
test('table rows: ordered, no overlaps, dice inside results checked', () => {
  const r = s.normalizeTableRows([{ min: 4, max: 5, text: 'b' }, { min: 1, max: 3, text: 'a' }])
  assert.deepEqual(r.rows.map((x) => x.text), ['a', 'b'])
  assert.equal(s.normalizeTableRows([{ min: 1, max: 3, text: 'a' }, { min: 3, max: 4, text: 'b' }]).ok, false)
  assert.equal(s.normalizeTableRows([{ min: 1, max: 1, text: '[[nope]]' }]).ok, false)
})
test('pasted lists', () => {
  assert.deepEqual(s.parseTableList('1-3 Nothing\n4. A ghoul\n5) Rats').rows.map((r) => [r.min, r.max, r.text]), [[1, 3, 'Nothing'], [4, 4, 'A ghoul'], [5, 5, 'Rats']])
  assert.deepEqual(s.parseTableList('Fog\nRain'), { dice: '1d2', rows: [{ min: 1, max: 1, text: 'Fog' }, { min: 2, max: 2, text: 'Rain' }] })
})
test('rolling: links stop at 3 deep, loops end, and the text agrees with how many appear', () => {
  const a = { id: 'a', name: 'A', dice: '1d2', rows: [{ min: 1, max: 1, text: 'again', table: 'a' }] }
  assert.equal(s.rollOnTable(a, () => a, seq(0)).steps.length, 3)
  const m = { id: 'm', name: 'M', dice: '1d2', rows: [{ min: 1, max: 1, text: 'You see [[1d4]] skeletons', monster: { slug: 'skeleton', name: 'Skeleton', count: '1d4' } }] }
  const r = s.rollOnTable(m, () => undefined, seq(0, 0.6)).steps[0]
  assert.equal(r.text, `You see ${r.monster.count} skeletons`)
})
test('starter tables are complete and roll', () => {
  for (const t of s.STARTER_TABLES) {
    const rows = s.normalizeTableRows(t.rows)
    assert.ok(rows.ok, t.name)
    assert.equal(t.dice, `1d${t.rows.length}`)
    assert.equal(/d&d|dungeons/i.test(JSON.stringify(t)), false)
  }
  assert.equal(s.findTable(s.STARTER_TABLES, 'tavern').name, 'Tavern names')
  assert.equal(s.tableCommand('/table goblin pockets'), 'goblin pockets')
  assert.equal(s.tableCommand('/tables'), null)
})
