import { useCallback, useEffect, useState } from 'react'
import type {
  CombatView,
  RollTable,
  SrdMonsterSummary,
  TableRollResult,
  TableRow
} from '@glofly/shared/campfire/types'
import { parseTableList } from '@glofly/shared/campfire/macros'
import { cf } from './api'
import { useCf } from './ctx'
import { usePlace } from './place'
import { loadHomebrew } from './rulesApi'
import type { HomebrewMonster } from '@glofly/shared/campfire/hub'

// Rollable tables (board C_Tables): the game master's own and Glofly's starters. Rows can roll dice,
// lead to another table, or place monsters (hidden, on the GM layer).

/** A row's monster: from the rules by its name, or from the homebrew library by its id. */
const monsterRef = (slug: string): Record<string, string> =>
  /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(slug) ? { homebrewId: slug } : { srdMonster: slug }

type Draft = { id: string | null; name: string; dice: string; rows: TableRow[]; shared: boolean }

export default function TablesPanel(): React.JSX.Element {
  const { t, say, ctl, openTab } = useCf()
  const [tables, setTables] = useState<RollTable[]>([])
  const [starters, setStarters] = useState<RollTable[]>([])
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [paste, setPaste] = useState<string | null>(null)
  const [results, setResults] = useState<TableRollResult[]>([])
  const place = usePlace()
  const base = `/campfire/campaigns/${t.campaign.id}/tables`
  const load = useCallback(
    () =>
      void cf.get<{ tables: RollTable[]; starters: RollTable[] }>(base).then((r) => {
        if (!r.ok) return say(r.message)
        setTables(r.data.tables)
        setStarters(r.data.starters)
      }),
    [base, say]
  )
  useEffect(load, [load])

  const roll = async (id: string, everyone: boolean): Promise<void> => {
    const r = await cf.post<TableRollResult>(`${base}/roll`, { tableId: id, everyone })
    if (!r.ok) say(r.message)
    else setResults((l) => [r.data, ...l].slice(0, 6))
  }
  const save = async (d: Draft): Promise<void> => {
    const body = { name: d.name, dice: d.dice, rows: d.rows, shared: d.shared }
    const r = d.id ? await cf.patch(`/campfire/tables/${d.id}`, body) : await cf.post(base, body)
    if (!r.ok) return say(r.message)
    setDraft(null)
    load()
  }
  const putDown = async (
    m: { slug: string; name: string; count: number },
    fight = false
  ): Promise<void> => {
    const ids: string[] = []
    for (let i = 0; i < m.count; i++) {
      const got = await place(
        { ...monsterRef(m.slug), ...(m.count > 1 ? { name: `${m.name} ${i + 1}` } : {}) },
        { hidden: true, select: false }
      )
      if (!got) break
      ids.push(got.id)
    }
    if (!ids.length) return
    if (!fight) return say(`${ids.length} × ${m.name} placed, hidden from players.`)
    // In a fight they roll and wait in the order, hidden; before one they count in the encounter.
    if (t.combat) {
      const url = `/campfire/campaigns/${t.campaign.id}/combat`
      let r = await cf.post<{ combat: CombatView | null }>(url, { op: 'add', tokenIds: ids })
      for (const tokenId of ids) if (r.ok) r = await cf.post(url, { op: 'roll', tokenId })
      if (!r.ok) return say(r.message)
      const { combat } = r.data
      ctl.update((s) => ({ ...s, combat }))
      say(`${ids.length} × ${m.name} joined the fight, still hidden from players.`)
    } else {
      openTab('gm')
      say(
        `${ids.length} × ${m.name} added to the encounter, hidden. They join when you roll initiative.`
      )
    }
  }

  if (draft)
    return (
      <TableEditor
        draft={draft}
        set={setDraft}
        tables={tables.filter((x) => x.id !== draft.id)}
        onSave={() => void save(draft)}
        onDelete={
          draft.id
            ? async () => {
                const r = await cf.del(`/campfire/tables/${draft.id}`)
                if (!r.ok) return say(r.message)
                setDraft(null)
                load()
              }
            : undefined
        }
      />
    )

  const match = (x: RollTable): boolean => x.name.toLowerCase().includes(q.trim().toLowerCase())
  const row = (x: RollTable, starter: boolean): React.JSX.Element => (
    <li key={x.id} className="cf-lrow">
      <button
        type="button"
        onClick={() =>
          setDraft({
            id: starter ? null : x.id,
            name: starter ? `${x.name} (mine)` : x.name,
            dice: x.dice,
            rows: x.rows,
            shared: x.shared
          })
        }
        title={starter ? 'Copy it to make it yours' : 'Change this table'}
      >
        <b>{x.name}</b>
        <span className="cf-sub">
          {x.dice} ·{' '}
          {starter ? 'starter by Glofly' : `${x.rows.length} row${x.rows.length === 1 ? '' : 's'}`}
          {x.shared ? ' · players can roll it' : ''}
        </span>
      </button>
      <button type="button" className="cf-primary cf-small" onClick={() => void roll(x.id, false)}>
        Roll
      </button>
      <button
        type="button"
        className="cf-ghost cf-small"
        title="Everyone at the table sees the result"
        onClick={() => void roll(x.id, true)}
      >
        For everyone
      </button>
    </li>
  )
  return (
    <div className="cf-panel cf-light">
      {results.map((r, i) => (
        <section
          key={results.length - i}
          className={i ? 'cf-lcard' : 'cf-lcard cf-lcard--hot'}
          aria-live={i ? undefined : 'polite'}
        >
          {!i && r.steps[0] && (
            <button
              type="button"
              className="cf-ghost cf-small cft-again"
              onClick={() => void roll(r.steps[0].tableId, false)}
            >
              Reroll
            </button>
          )}
          {r.steps.map((s, k) => (
            <div key={k}>
              <span className="cf-lkey">
                {s.table} · {s.dice} = {s.total}
              </span>
              <p>{s.text}</p>
              {!i && s.monster && s.monster.count > 0 && (
                <div className="cf-seg">
                  <button
                    type="button"
                    className="cf-primary cf-small"
                    onClick={() => void putDown(s.monster!)}
                  >
                    Place {s.monster.count} × {s.monster.name} (hidden)
                  </button>
                  <button
                    type="button"
                    className="cf-ghost cf-small"
                    onClick={() => void putDown(s.monster!, true)}
                  >
                    {t.combat ? 'Add to the fight' : 'Add to encounter'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      ))}
      <input
        className="cf-search"
        type="search"
        aria-label="Search tables"
        placeholder="Search tables"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="cf-seg">
        <button
          type="button"
          className="cf-ghost cf-small"
          onClick={() =>
            setDraft({
              id: null,
              name: '',
              dice: '1d6',
              rows: [1, 2, 3, 4, 5, 6].map((n) => ({ min: n, max: n, text: '' })),
              shared: false
            })
          }
        >
          New table
        </button>
        <button type="button" className="cf-ghost cf-small" onClick={() => setPaste('')}>
          Paste a list
        </button>
      </div>
      {paste !== null && (
        <section className="cf-lcard">
          <label className="cf-field">
            One result per line (“1-3 Nothing” or just the results)
            <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} />
          </label>
          <div className="cf-seg">
            <button
              type="button"
              className="cf-primary cf-small"
              disabled={!paste.trim()}
              onClick={() => {
                setDraft({ id: null, name: '', shared: false, ...parseTableList(paste) })
                setPaste(null)
              }}
            >
              Make a table
            </button>
            <button type="button" className="cf-ghost cf-small" onClick={() => setPaste(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      <ul className="cf-tables">{tables.filter(match).map((x) => row(x, false))}</ul>
      <ul className="cf-tables">{starters.filter(match).map((x) => row(x, true))}</ul>
      <p className="cf-sub">
        In chat, type /table and a name, here or in the group&apos;s Glofly chat. Starter tables are
        written by Glofly.
      </p>
    </div>
  )
}

function TableEditor({
  draft: d,
  set,
  tables,
  onSave,
  onDelete
}: {
  draft: Draft
  set: (d: Draft | null) => void
  tables: RollTable[]
  onSave: () => void
  onDelete?: () => void
}): React.JSX.Element {
  const change = (i: number, r: Partial<TableRow>): void =>
    set({ ...d, rows: d.rows.map((x, k) => (k === i ? { ...x, ...r } : x)) })
  const last = d.rows[d.rows.length - 1]
  return (
    <div className="cf-panel cf-light">
      <label className="cf-field">
        Table
        <input
          value={d.name}
          maxLength={60}
          placeholder="Wandering monsters"
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </label>
      <label className="cf-field">
        Roll
        <input
          value={d.dice}
          maxLength={40}
          onChange={(e) => set({ ...d, dice: e.target.value })}
        />
      </label>
      {d.rows.map((r, i) => (
        <div key={i} className="cf-lcard">
          <div className="cf-lrow">
            <input
              className="cf-num"
              type="number"
              aria-label={`Row ${i + 1} from`}
              value={r.min}
              onChange={(e) => change(i, { min: Number(e.target.value) })}
            />
            <span>to</span>
            <input
              className="cf-num"
              type="number"
              aria-label={`Row ${i + 1} to`}
              value={r.max}
              onChange={(e) => change(i, { max: Number(e.target.value) })}
            />
            <span className="cf-spacer" />
            <button
              type="button"
              className="cf-ghost cf-small"
              aria-label={`Remove row ${i + 1}`}
              onClick={() => set({ ...d, rows: d.rows.filter((_, k) => k !== i) })}
            >
              ×
            </button>
          </div>
          <input
            aria-label={`Row ${i + 1} result`}
            placeholder="[[1d4]] skeletons shuffle out of the dark"
            value={r.text}
            maxLength={500}
            onChange={(e) => change(i, { text: e.target.value })}
          />
          <RowLink row={r} tables={tables} onChange={(x) => change(i, x)} />
        </div>
      ))}
      <button
        type="button"
        className="cf-ghost cf-small"
        onClick={() => {
          const n = (last?.max ?? 0) + 1
          set({ ...d, rows: [...d.rows, { min: n, max: n, text: '' }] })
        }}
      >
        Add a row
      </button>
      <label className="cf-lswitch">
        <span>
          <b>Players can roll this table</b>
          <span className="cf-sub">They see its name and what they roll, not the rows</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={d.shared}
          onChange={(e) => set({ ...d, shared: e.target.checked })}
        />
      </label>
      <div className="cf-seg">
        <button type="button" className="cf-primary" onClick={onSave}>
          Save table
        </button>
        <button type="button" className="cf-ghost" onClick={() => set(null)}>
          Cancel
        </button>
        {onDelete && (
          <button type="button" className="cf-ghost" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </div>
  )
}

/** What a row leads to: nothing, another table, or monsters to place. */
function RowLink({
  row,
  tables,
  onChange
}: {
  row: TableRow
  tables: RollTable[]
  onChange: (r: Partial<TableRow>) => void
}): React.JSX.Element {
  const { t, say } = useCf()
  const [q, setQ] = useState<string | null>(null)
  const [found, setFound] = useState<(SrdMonsterSummary & { own?: boolean })[]>([])
  useEffect(() => {
    if (!q?.trim()) return
    const timer = window.setTimeout(() => {
      const rules = t.campaign.settings.rules ?? '2014'
      void cf
        .get<{ monsters: SrdMonsterSummary[] }>(
          `/campfire/srd/monsters?q=${encodeURIComponent(q.trim())}&rules=${rules}`
        )
        .then(async (r) => {
          if (!r.ok) return say(r.message)
          // The campaign's own monsters first.
          const has = q.trim().toLowerCase()
          const own = (await loadHomebrew(t.campaign.id))
            .filter((h) => h.kind === 'monster' && h.name.toLowerCase().includes(has))
            .map((h) => ({
              slug: h.id,
              name: h.name,
              cr: (h.data as HomebrewMonster).cr,
              type: (h.data as HomebrewMonster).type,
              size: 'medium' as const,
              own: true
            }))
          setFound([...own.slice(0, 4), ...r.data.monsters].slice(0, 8))
        })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [q, t.campaign.settings.rules, t.campaign.id, say])
  if (row.monster)
    return (
      <div className="cf-lrow">
        <span className="cf-sub">Places</span>
        <input
          className="cf-num"
          aria-label="How many"
          value={row.monster.count}
          maxLength={40}
          onChange={(e) => onChange({ monster: { ...row.monster!, count: e.target.value } })}
        />
        <b>{row.monster.name}</b>
        <button
          type="button"
          className="cf-ghost cf-small"
          onClick={() => onChange({ monster: undefined })}
        >
          Unlink
        </button>
      </div>
    )
  if (q !== null)
    return (
      <div>
        <input
          autoFocus
          type="search"
          aria-label="Find a monster"
          placeholder="Find a monster"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="cf-seg">
          {(q.trim() ? found : []).map((m) => (
            <button
              key={m.slug}
              type="button"
              className="cf-chip"
              onClick={() => {
                const dice = /\[\[([^[\]]+)\]\]/.exec(row.text)?.[1] ?? '1'
                onChange({ monster: { slug: m.slug, name: m.name, count: dice }, table: undefined })
                setQ(null)
              }}
            >
              {m.name}
              {m.own && <span className="cf-sub"> · homebrew</span>}
            </button>
          ))}
          <button type="button" className="cf-ghost cf-small" onClick={() => setQ(null)}>
            Cancel
          </button>
        </div>
      </div>
    )
  return (
    <div className="cf-lrow">
      <select
        aria-label="Then roll on"
        value={row.table ?? ''}
        onChange={(e) => onChange({ table: e.target.value || undefined })}
      >
        <option value="">Leads nowhere</option>
        {tables.map((x) => (
          <option key={x.id} value={x.id}>
            Then roll on {x.name}
          </option>
        ))}
      </select>
      <button type="button" className="cf-ghost cf-small" onClick={() => setQ('')}>
        Link a monster
      </button>
    </div>
  )
}
