import { useEffect, useState, type JSX, type ReactNode } from 'react'
import {
  api,
  type DemoInsights,
  type DepthInsights,
  type InsightDetail,
  type InsightsPlatform,
  type InsightsRange,
  type PlaceInsights,
  type ReliabilityInsights,
  type SourceInsights,
  type TimeInsights
} from '../lib/api'
import { Dialog } from '../components/common'
import { ago, plural } from '../lib/format'

// 1.0.2 Control analytics: the range and app filter, and the new Insights sections (where people
// come from, where they are, time in Glofly, Demo, Campfire / Watch Together / busiest nebulas,
// reliability by app version), plus the list behind a tapped number.

export const num = (n: number): string => n.toLocaleString('en-US')
export const pct = (n: number, of: number): string => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—')
export const shortDay = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export const APP_NAMES: Record<string, string> = {
  desktop: 'Desktop',
  web: 'Web',
  ios: 'iPhone',
  android: 'Android',
  unknown: 'Not known'
}
const SOURCE_NAMES: Record<string, string> = {
  invite: 'An invite (link, email or code)',
  direct: 'Signed up on their own',
  demo: 'From the demo',
  oauth: 'Sign in with Glofly (another app)',
  unknown: 'Before Glofly kept track'
}
const MILESTONE_NAMES: Record<string, string> = {
  message: 'Sent a message',
  reaction: 'Sent a reaction or fireflies',
  game: 'Played a game in chat',
  nightOwls: 'Opened Night Owls',
  campfire: 'Used the Campfire table',
  round: 'Played Try a round',
  call: 'Started or joined a call',
  voice: 'Sent a voice message',
  watch: 'Watched something together',
  thread: 'Posted in the forum or started a trail',
  look: 'Changed the constellations look',
  bts: 'Opened Behind the scenes'
}

/** Country code → its name in English ("US" → "United States"). */
const regionNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' })
  } catch {
    return null
  }
})()
export const countryName = (code: string): string => regionNames?.of(code) ?? code

// ───────────── Range and app filter ─────────────

export type Opened = { what: string; key: string | null; label: string }

export function RangeBar({
  range,
  onChange
}: {
  range: InsightsRange
  onChange: (r: InsightsRange) => void
}): JSX.Element {
  const custom = !('days' in range)
  const today = new Date().toLocaleDateString('en-CA')
  const [from, setFrom] = useState(custom ? range.from : '')
  const [to, setTo] = useState(custom ? range.to : today)
  const platform = range.platform
  const presets = [7, 30, 90, 365] as const
  return (
    <div className="insights-filters">
      <div className="filters" role="group" aria-label="Time range">
        {presets.map((d) => (
          <button
            key={d}
            type="button"
            className="filter"
            aria-pressed={'days' in range && range.days === d}
            onClick={() => onChange({ days: d, platform })}
          >
            {d === 365 ? 'Last year' : `Last ${d} days`}
          </button>
        ))}
        <button
          type="button"
          className="filter"
          aria-pressed={custom}
          onClick={() => {
            const f = from || new Date(Date.now() - 13 * 86_400_000).toLocaleDateString('en-CA')
            setFrom(f)
            onChange({ from: f, to: to || today, platform })
          }}
        >
          Pick dates
        </button>
      </div>
      {custom && (
        <div className="dates">
          <label className="visually-hidden" htmlFor="ins-from">
            From
          </label>
          <input
            id="ins-from"
            className="input"
            type="date"
            value={from}
            max={to || today}
            onChange={(e) => {
              setFrom(e.target.value)
              if (e.target.value) onChange({ from: e.target.value, to: to || today, platform })
            }}
          />
          <span aria-hidden="true">to</span>
          <label className="visually-hidden" htmlFor="ins-to">
            To
          </label>
          <input
            id="ins-to"
            className="input"
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => {
              setTo(e.target.value)
              if (e.target.value && from) onChange({ from, to: e.target.value, platform })
            }}
          />
        </div>
      )}
      <div className="filters" role="group" aria-label="Which app">
        {([null, 'desktop', 'web', 'ios', 'android'] as (InsightsPlatform | null)[]).map((p) => (
          <button
            key={p ?? 'all'}
            type="button"
            className="filter"
            aria-pressed={platform === p}
            onClick={() => onChange({ ...range, platform: p })}
          >
            {p ? APP_NAMES[p] : 'All apps'}
          </button>
        ))}
      </div>
    </div>
  )
}

/** "▲ 12%" against the period before (nothing when there's nothing to compare). */
export function Change({ now, before, unit }: { now: number; before: number; unit?: string }): JSX.Element | null {
  if (!before && !now) return null
  if (!before)
    return (
      <span className="change change--up" title="Nothing in the period before">
        new
      </span>
    )
  const diff = (now - before) / before
  const label = `${Math.abs(Math.round(diff * 100))}%`
  const title = `${num(before)}${unit ? ` ${unit}` : ''} in the period before`
  if (Math.abs(diff) < 0.005)
    return (
      <span className="change change--same" title={title}>
        same
      </span>
    )
  return (
    <span className={`change ${diff > 0 ? 'change--up' : 'change--down'}`} title={title}>
      {diff > 0 ? '▲' : '▼'} {label}
    </span>
  )
}

/** A number you can tap to see what's behind it. */
export function Tap({
  onOpen,
  label,
  children
}: {
  onOpen: () => void
  label: string
  children: ReactNode
}): JSX.Element {
  return (
    <button type="button" className="num-link" onClick={onOpen} aria-label={label} title="See who">
      {children}
    </button>
  )
}

/** Long ranges get one bar a week instead of one a day. */
export function buckets<T extends { day: string }>(
  daily: T[],
  sum: (items: T[]) => number
): { label: string; title: string; value: number }[] {
  if (daily.length <= 62) {
    return daily.map((d) => ({ label: String(new Date(`${d.day}T12:00:00`).getDate()), title: shortDay(d.day), value: sum([d]) }))
  }
  const out: { label: string; title: string; value: number }[] = []
  for (let i = 0; i < daily.length; i += 7) {
    const week = daily.slice(i, i + 7)
    out.push({ label: '', title: `Week of ${shortDay(week[0].day)}`, value: sum(week) })
  }
  return out
}

function Bars({ items, label, unit }: { items: { label: string; title: string; value: number }[]; label: string; unit: string }): JSX.Element {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <div className="activity" style={{ height: 110 }} role="img" aria-label={label}>
      {items.map((d, i) => (
        <div key={i} className="day" title={`${d.title}: ${num(Math.round(d.value * 10) / 10)} ${unit}`}>
          <div className="bars">
            <span className="bar bar--messages" style={{ height: `${(d.value / max) * 100}%` }} />
          </div>
          <span className="label">{d.label}</span>
        </div>
      ))}
    </div>
  )
}

// ───────────── Time in Glofly ─────────────

export function TimeCard({ t, open }: { t: TimeInsights; open: (o: Opened) => void }): JSX.Element {
  return (
    <section className="card card-pad" aria-labelledby="time-title">
      <div className="card-title">
        <h2 id="time-title">Time in Glofly</h2>
        <Tap onOpen={() => open({ what: 'time', key: null, label: 'Time in Glofly' })} label="Who spends the most time">
          <span className="hint" style={{ fontSize: 13 }}>
            Who spends the most
          </span>
        </Tap>
      </div>
      {t.people === 0 ? (
        <p className="empty">
          Nothing yet. Time is counted from Glofly 1.0.2 on, while an app is open and in use.
        </p>
      ) : (
        <>
          <div className="mini-stats" style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginBottom: 8 }}>
            <span>
              <strong>{t.avgMinutesPerDay} min</strong> a day on average
              <Change now={t.avgMinutesPerDay} before={t.prevAvgMinutesPerDay} unit="min" />
            </span>
            <span>
              <strong>{t.medianMinutesPerDay} min</strong> for a typical person
            </span>
            <span>
              <strong>{t.opensPerDay}</strong> opens a day
            </span>
            <span>
              <strong>{num(t.totalHours)} h</strong> in all
            </span>
          </div>
          <Bars
            items={buckets(t.daily, (ds) => ds.reduce((n, d) => n + d.avgMinutes, 0) / ds.length)}
            label="Average minutes in Glofly each day"
            unit="min on average"
          />
          {t.byApp.map((a) => (
            <div key={a.platform} className="health-row">
              <span className="name">{APP_NAMES[a.platform] ?? a.platform}</span>
              <span className="state">
                {a.avgMinutesPerDay} min a day · {a.opensPerDay} opens · {plural(a.people, 'person', 'people')}
              </span>
            </div>
          ))}
          <p className="hint" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
            Counts time with Glofly open and in use: on a computer until it goes idle, on a phone while
            the app is on screen.
            {t.countingSince ? ` Counted from ${shortDay(t.countingSince)}.` : ''}
          </p>
        </>
      )}
    </section>
  )
}

// ───────────── Where people come from / where they are ─────────────

export function SourcesCard({ s, open }: { s: SourceInsights; open: (o: Opened) => void }): JSX.Element {
  const most = Math.max(1, ...s.sources.map((x) => x.people))
  return (
    <section className="card card-pad" aria-labelledby="sources-title">
      <div className="card-title">
        <h2 id="sources-title">Where new people come from</h2>
        <span className="hint" style={{ fontSize: 13 }}>
          {plural(s.total, 'new account')}
          <Change now={s.total} before={s.prevTotal} />
        </span>
      </div>
      {s.total === 0 && s.prevTotal === 0 ? (
        <p className="empty">Nobody made an account in this time.</p>
      ) : (
        <div className="versions">
          {s.sources.map((x) => (
            <div key={x.source} className="version-row">
              <span className="v" style={{ width: 220, fontWeight: 500 }}>
                {SOURCE_NAMES[x.source] ?? x.source}
              </span>
              <span className="bar" aria-hidden="true">
                <span style={{ width: `${(x.people / most) * 100}%`, opacity: x.people ? 1 : 0 }} />
              </span>
              <span className="n" style={{ width: 130 }}>
                <Tap
                  onOpen={() => open({ what: 'signups', key: x.source, label: SOURCE_NAMES[x.source] ?? x.source })}
                  label={`${plural(x.people, 'person', 'people')}: ${SOURCE_NAMES[x.source] ?? x.source}. See who.`}
                >
                  {num(x.people)}
                </Tap>
                <Change now={x.people} before={x.prevPeople} />
              </span>
            </div>
          ))}
        </div>
      )}
      {s.apps.length > 0 && (
        <p className="hint" style={{ margin: '12px 0 0', fontSize: 12.5 }}>
          Signed up in: {s.apps.map((a) => `${APP_NAMES[a.platform] ?? a.platform} ${a.people}`).join(' · ')}
        </p>
      )}
    </section>
  )
}

export function PlacesCard({ p, open }: { p: PlaceInsights; open: (o: Opened) => void }): JSX.Element {
  const most = Math.max(1, ...p.countries.map((c) => c.people))
  return (
    <section className="card card-pad" aria-labelledby="places-title">
      <div className="card-title">
        <h2 id="places-title">Where people are</h2>
        <span className="hint" style={{ fontSize: 13 }}>
          {pct(p.located, p.people)} of active people placed
        </span>
      </div>
      {!p.ready && (
        <p className="hint" style={{ margin: '0 0 8px', fontSize: 12.5 }}>
          The server hasn&apos;t loaded its location database yet (it downloads it once a month), so new
          activity isn&apos;t placed right now.
        </p>
      )}
      {p.countries.length === 0 ? (
        <p className="empty">No locations yet. They&apos;re recorded from Glofly 1.0.2 on.</p>
      ) : (
        <>
          <div className="versions">
            {p.countries.slice(0, 10).map((c) => (
              <div key={c.country} className="version-row">
                <span className="v" style={{ width: 170, fontWeight: 500 }}>
                  {countryName(c.country)}
                </span>
                <span className="bar" aria-hidden="true">
                  <span style={{ width: `${(c.people / most) * 100}%` }} />
                </span>
                <span className="n">
                  <Tap
                    onOpen={() => open({ what: 'country', key: c.country, label: countryName(c.country) })}
                    label={`${plural(c.people, 'person', 'people')} in ${countryName(c.country)}. See who.`}
                  >
                    {num(c.people)}
                  </Tap>
                </span>
              </div>
            ))}
          </div>
          {p.regions.length > 0 && (
            <p className="hint" style={{ margin: '12px 0 0', fontSize: 12.5 }}>
              Top states and regions:{' '}
              {p.regions
                .slice(0, 8)
                .map((r) => `${r.region} (${r.country}) ${r.people}`)
                .join(' · ')}
            </p>
          )}
        </>
      )}
      <p className="place-credit" style={{ margin: '10px 0 0' }}>
        Roughly, from internet addresses (country and state only; addresses aren&apos;t kept). VPNs show
        where the VPN is. Family accounts count but aren&apos;t listed by name.{' '}
        <a href={p.credit.url} target="_blank" rel="noreferrer">
          {p.credit.text}
        </a>
      </p>
    </section>
  )
}

// ───────────── Campfire, Watch Together, busiest nebulas ─────────────

export function DepthCard({ d, open }: { d: DepthInsights; open: (o: Opened) => void }): JSX.Element {
  const c = d.campfire
  return (
    <section className="card card-pad" aria-labelledby="depth-title">
      <div className="card-title">
        <h2 id="depth-title">Campfire, Watch Together and the busiest nebulas</h2>
      </div>
      <div className="grid-2">
        <div>
          <h3 style={{ margin: '0 0 6px', fontSize: 14, fontWeight: 600 }}>Campfire</h3>
          <div className="health-row">
            <span className="name">Tables played at</span>
            <span className="state">
              {num(c.tables)}
              <Change now={c.tables} before={c.prev.tables} />
            </span>
          </div>
          <div className="health-row">
            <span className="name">Players who rolled</span>
            <span className="state">
              {num(c.players)}
              <Change now={c.players} before={c.prev.players} />
            </span>
          </div>
          <div className="health-row">
            <span className="name">Dice rolled</span>
            <span className="state">
              {num(c.rolls)} · {num(c.initiative)} for initiative
            </span>
          </div>
          <div className="health-row">
            <span className="name">New tables · game sessions held</span>
            <span className="state">
              {num(c.made)} · {num(c.sessions)}
            </span>
          </div>
          <h3 style={{ margin: '14px 0 6px', fontSize: 14, fontWeight: 600 }}>Watch Together</h3>
          <div className="health-row">
            <span className="name">Minutes watched together</span>
            <span className="state">
              about {num(d.watch.minutes)}
              <Change now={d.watch.minutes} before={d.watch.prevMinutes} unit="min" />
            </span>
          </div>
          <div className="health-row">
            <span className="name">Videos · people who started one</span>
            <span className="state">
              {num(d.watch.videos)} · {num(d.watch.people)}
            </span>
          </div>
        </div>
        <div>
          <h3 style={{ margin: '0 0 6px', fontSize: 14, fontWeight: 600 }}>Busiest nebulas</h3>
          {d.nebulas.length === 0 ? (
            <p className="empty" style={{ margin: 0 }}>
              No nebula messages in this time.
            </p>
          ) : (
            d.nebulas.map((n) => (
              <div key={n.id} className="health-row">
                <span className="name" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0 }}>
                  #{n.name}
                  <span className="hint" style={{ fontSize: 12.5 }}>
                    {n.constellation}
                  </span>
                </span>
                <span className="state">
                  <Tap
                    onOpen={() => open({ what: 'nebula', key: n.conversationId, label: `#${n.name}` })}
                    label={`${plural(n.messages, 'message')} in #${n.name}. See who's talking.`}
                  >
                    {plural(n.messages, 'message')}
                  </Tap>{' '}
                  · {plural(n.people, 'person', 'people')}
                  <Change now={n.messages} before={n.prevMessages} unit="messages" />
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  )
}

// ───────────── Reliability ─────────────

export function ReliabilityCard({ r, open }: { r: ReliabilityInsights; open: (o: Opened) => void }): JSX.Element {
  return (
    <section className="card card-pad" aria-labelledby="reliability-title">
      <div className="card-title">
        <h2 id="reliability-title">Reliability by app version</h2>
      </div>
      <div className="mini-stats" style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginBottom: 10 }}>
        <span>
          <strong>{pct(r.calls.connected, r.calls.started)}</strong> of calls connected ({num(r.calls.connected)} of{' '}
          {num(r.calls.started)})
        </span>
        <span>
          <strong>{num(r.calls.problems)}</strong> call problems reported
        </span>
        <span>
          <strong>{num(r.sends.failed)}</strong> messages the server failed to send
          {r.sends.sent ? ` (of ${num(r.sends.sent)} sent)` : ''}
        </span>
      </div>
      {r.versions.length === 0 ? (
        <p className="empty">No app versions seen in this time.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">App</th>
                <th scope="col">People on it</th>
                <th scope="col">Problems</th>
                <th scope="col">Times they happened</th>
                <th scope="col">Crashes</th>
                <th scope="col">Hit a problem</th>
              </tr>
            </thead>
            <tbody>
              {r.versions.map((v) => (
                <tr key={`${v.app}@${v.version}`}>
                  <td>
                    {APP_NAMES[v.app] ?? v.app} {v.version}
                  </td>
                  <td>{num(v.people)}</td>
                  <td>
                    {v.problems ? (
                      <Tap
                        onOpen={() =>
                          open({ what: 'version', key: `${v.app}@${v.version}`, label: `${APP_NAMES[v.app] ?? v.app} ${v.version}` })
                        }
                        label={`${plural(v.problems, 'problem')} in ${APP_NAMES[v.app] ?? v.app} ${v.version}. See them.`}
                      >
                        {num(v.problems)}
                      </Tap>
                    ) : (
                      '0'
                    )}
                  </td>
                  <td>{num(v.reports)}</td>
                  <td>{num(v.crashes)}</td>
                  <td>{v.people ? pct(Math.min(v.affected, v.people), v.people) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
        From the apps&apos; error reports. People can turn those off, so the real numbers may be a
        little higher. &quot;Times they happened&quot; counts since each problem was first seen.
      </p>
    </section>
  )
}

// ───────────── Demo ─────────────

export function DemoView({ d, open }: { d: DemoInsights; open: (o: Opened) => void }): JSX.Element {
  const triedMost = Math.max(1, d.started)
  return (
    <>
      <section aria-label="Demos" className="stats">
        <div className="card stat">
          <span className="label">Demos started</span>
          <span className="value">
            <Tap onOpen={() => open({ what: 'demos', key: null, label: 'Demos' })} label={`${plural(d.started, 'demo')}. See them.`}>
              {num(d.started)}
            </Tap>
          </span>
          <span className="note note--quiet">
            <Change now={d.started} before={d.prevStarted} unit="demos" /> vs. the period before
          </span>
        </div>
        <div className="card stat">
          <span className="label">Time in the demo</span>
          <span className="value">{d.medianMinutes} min</span>
          <span className="note note--quiet">typical · {d.avgMinutes} min on average</span>
        </div>
        <div className="card stat">
          <span className="label">Stayed 2+ minutes</span>
          <span className="value">{pct(d.stayedTwoMinutes, d.started)}</span>
          <span className="note note--quiet">{plural(d.stayedTwoMinutes, 'demo')}</span>
        </div>
        <div className="card stat">
          <span className="label">Made a real account</span>
          <span className="value">{num(d.madeAccounts)}</span>
          <span className="note note--quiet">
            {pct(d.samJoined, d.started)} also opened Sam
          </span>
        </div>
      </section>

      <div className="grid-2">
        <section className="card card-pad" aria-labelledby="demo-sources-title">
          <div className="card-title">
            <h2 id="demo-sources-title">Where demos come from</h2>
          </div>
          {d.sources.length === 0 ? (
            <p className="empty">No demos in this time.</p>
          ) : (
            d.sources.map((s) => (
              <div key={s.source} className="health-row">
                <span className="name">{s.source === 'direct' ? 'glofly.app (no link)' : s.source}</span>
                <span className="state">
                  <Tap
                    onOpen={() => open({ what: 'demos', key: s.source, label: `Demos from ${s.source}` })}
                    label={`${plural(s.demos, 'demo')} from ${s.source}. See them.`}
                  >
                    {plural(s.demos, 'demo')}
                  </Tap>{' '}
                  · {s.avgMinutes} min avg
                  {s.madeAccounts ? ` · ${plural(s.madeAccounts, 'account')} made` : ''}
                </span>
              </div>
            ))
          )}
          <p className="hint" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
            Tag your links to tell them apart: chat.glofly.app/?demo=portfolio (or linkedin, resume, qr…) starts a demo straight away.
            Without a tag: the site that linked (if the browser said), or glofly.app.
          </p>
        </section>

        <section className="card card-pad" aria-labelledby="demo-tried-title">
          <div className="card-title">
            <h2 id="demo-tried-title">What visitors tried</h2>
          </div>
          {d.tried.length === 0 ? (
            <p className="empty">Nothing yet.</p>
          ) : (
            <div className="versions">
              {d.tried.map((t) => (
                <div key={t.milestone} className="version-row">
                  <span className="v" style={{ width: 200, fontWeight: 500 }}>
                    {MILESTONE_NAMES[t.milestone] ?? t.milestone}
                  </span>
                  <span className="bar" aria-hidden="true">
                    <span style={{ width: `${(t.demos / triedMost) * 100}%` }} />
                  </span>
                  <span className="n">{pct(t.demos, d.started)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card card-pad" aria-labelledby="demo-daily-title">
        <div className="card-title">
          <h2 id="demo-daily-title">Demos each day</h2>
          {d.countries.length > 0 && (
            <span className="hint" style={{ fontSize: 13 }}>
              {d.countries
                .slice(0, 5)
                .map((c) => `${countryName(c.country)} ${c.demos}`)
                .join(' · ')}
            </span>
          )}
        </div>
        <Bars items={buckets(d.daily, (ds) => ds.reduce((n, x) => n + x.demos, 0))} label="Demos started each day" unit="demos" />
      </section>

      <section className="card card-pad" aria-labelledby="demo-recent-title">
        <div className="card-title">
          <h2 id="demo-recent-title">Latest demos</h2>
        </div>
        {d.recent.length === 0 ? (
          <p className="empty">No demos in this time.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Started</th>
                  <th scope="col">From</th>
                  <th scope="col">Where</th>
                  <th scope="col">Time</th>
                  <th scope="col">Tried</th>
                </tr>
              </thead>
              <tbody>
                {d.recent.map((v) => (
                  <tr key={v.id}>
                    <td>{ago(v.startedAt)}</td>
                    <td>
                      {v.source ?? 'glofly.app'}
                      {v.platform ? ` · ${APP_NAMES[v.platform] ?? v.platform}` : ''}
                    </td>
                    <td>{v.place ?? '—'}</td>
                    <td>{v.minutes} min</td>
                    <td>
                      {v.tried.length ? v.tried.map((t) => MILESTONE_NAMES[t]?.toLowerCase() ?? t).join(', ') : 'looked around'}
                      {v.samJoined ? ' · opened Sam' : ''}
                      {v.madeAccount ? ' · made an account' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}

// ───────────── What's behind a number ─────────────

export function DetailDialog({
  range,
  opened,
  onClose,
  onOpenAccount
}: {
  range: InsightsRange
  opened: Opened
  onClose: () => void
  onOpenAccount?: (userId: string) => void
}): JSX.Element {
  const [data, setData] = useState<InsightDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void api.insightDetail(range, opened.what, opened.key).then((r) => {
      if (!live) return
      if (r.ok) setData(r.data)
      else setError(r.message)
    })
    return () => {
      live = false
    }
  }, [range, opened])
  return (
    <Dialog title={data?.title ?? opened.label} onClose={onClose}>
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
      {!data && !error && <p className="loading">Loading…</p>}
      {data && data.rows.length === 0 && <p className="empty">Nobody here.</p>}
      {data && data.rows.length > 0 && (
        <ul className="detail-list">
          {data.rows.map((row, i) => (
            <li key={`${row.userId ?? 'x'}-${i}`}>
              <span className="who">
                <span>{row.title}</span>
                {(row.sub || row.at) && (
                  <span className="sub">{[row.sub, row.at ? ago(row.at) : null].filter(Boolean).join(' · ')}</span>
                )}
              </span>
              {row.value && (
                <span className="val">
                  {row.value
                    .split(', ')
                    .map((v) => APP_NAMES[v] ?? v)
                    .join(', ')}
                </span>
              )}
              {row.userId && onOpenAccount && (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    onOpenAccount(row.userId!)
                    onClose()
                  }}
                >
                  Open account
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data?.note && (
        <p className="hint" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
          {data.note}
        </p>
      )}
      {data && data.rows.length >= 200 && (
        <p className="hint" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
          Showing the first 200.
        </p>
      )}
      <div className="dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}
