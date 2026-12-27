import { useState } from 'react'
import type { Campaign, CampaignHome } from '@glofly/shared/campfire/types'
import { BACKUP_EXT } from '@glofly/shared/campfire/backup'
import { cf, pickFile } from './api'
import { useCf } from './ctx'
import { readBackup, restoreBackup, saveBackup, type OpenedBackup } from './backupFile'
import { goToCampaign } from './store'

// Campaign hub → Keep and copy: a backup file, or a second campaign from this one. And on the start
// screen: a campaign from a backup.

const files = (n: number): string => `${n} picture${n === 1 ? '' : 's and tracks'}`

export function KeepCampaign(): React.JSX.Element {
  const { t, say } = useCf()
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [fresh, setFresh] = useState(false)
  const [done, setDone] = useState<Campaign | null>(null)
  return (
    <section className="cfa-card cft-keep" aria-label="Keep and copy">
      <h2 className="cf-h3">Keep and copy</h2>
      <p className="cf-hint">
        A backup is one file with everything here: scenes with their walls and lights, characters,
        monsters, homebrew, tables, handouts, music, quests and the journal. Restore it from Start
        Campfire, in any group or nebula. Rolls and macros aren’t in it.
      </p>
      {done ? (
        <div className="cf-row-buttons">
          <span role="status">
            <b>{done.name}</b> is ready.
          </span>
          <button
            type="button"
            className="cf-primary cf-small"
            onClick={() => goToCampaign(done.id)}
          >
            Open it
          </button>
          <button type="button" className="cf-ghost cf-small" onClick={() => setDone(null)}>
            Stay here
          </button>
        </div>
      ) : name === null ? (
        <div className="cf-row-buttons">
          <button
            type="button"
            className="cf-soft"
            disabled={!!busy}
            onClick={async () => {
              setBusy('Gathering everything…')
              const wrong = await saveBackup(t.campaign.id, (n, of) =>
                setBusy(of ? `Packing ${n} of ${files(of)}…` : 'Packing…')
              )
              setBusy(null)
              say(wrong ?? 'Backup saved. Keep the file somewhere safe.')
            }}
          >
            {busy ?? 'Download a backup'}
          </button>
          <button
            type="button"
            className="cf-ghost"
            disabled={!!busy}
            onClick={() => setName(`${t.campaign.name} (copy)`.slice(0, 60))}
          >
            Duplicate campaign…
          </button>
        </div>
      ) : (
        <form
          className="cft-copy"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!name.trim() || busy) return
            setBusy('Copying…')
            const r = await cf.post<Campaign>(`/campfire/campaigns/${t.campaign.id}/duplicate`, {
              name: name.trim(),
              fresh
            })
            setBusy(null)
            if (!r.ok) return say(r.message)
            setName(null)
            setDone(r.data)
          }}
        >
          <label className="cf-field">
            <span>Name of the copy</span>
            <input
              value={name}
              maxLength={60}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="cf-seg" role="radiogroup" aria-label="What to copy">
            {(
              [
                [false, 'Everything as it is now'],
                [true, 'The adventure, without the party']
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={fresh === v}
                className={fresh === v ? 'cf-chip cf-chip--on' : 'cf-chip'}
                onClick={() => setFresh(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="cf-sub">
            {fresh
              ? 'For running it again with new players: no characters, sessions or loot, quests open and hidden, painted fog back on.'
              : 'A second table with the same party, exactly where this one stands.'}
          </p>
          <div className="cf-row-buttons">
            <button type="submit" className="cf-primary cf-small" disabled={!!busy || !name.trim()}>
              {busy ?? 'Make the copy'}
            </button>
            <button type="button" className="cf-ghost cf-small" onClick={() => setName(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** Start Campfire → "From a backup". */
export function RestoreBackup({
  home,
  onMade
}: {
  /** 'party': a group of its own (no constellation) */
  home: CampaignHome | 'party'
  onMade: (id: string, home: CampaignHome, name: string) => void
}): React.JSX.Element {
  const [opened, setOpened] = useState<OpenedBackup | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const choose = async (): Promise<void> => {
    const file = await pickFile(`.${BACKUP_EXT},.zip`)
    if (!file) return
    setError(null)
    setBusy('Opening the backup…')
    const r = await readBackup(file)
    setBusy(null)
    if (typeof r === 'string') setError(r)
    else setOpened(r)
  }
  const b = opened?.backup
  return (
    <>
      {!b ? (
        <button
          type="button"
          className="cf-campaign cf-campaign--new"
          disabled={!!busy}
          onClick={() => void choose()}
        >
          <span className="cf-campaign-icon" aria-hidden="true">
            ↥
          </span>
          <strong>{busy ?? 'From a backup'}</strong>
        </button>
      ) : (
        <div className="cf-box cft-restore" role="group" aria-label="Restore a backup">
          <b>{b.name}</b>
          <span className="cf-sub">
            Saved {new Date(b.savedAt).toLocaleDateString()} · {b.scenes.length} scene
            {b.scenes.length === 1 ? '' : 's'} ·{' '}
            {b.characters.filter((c) => c.kind === 'pc').length} player characters ·{' '}
            {files(b.files.length)}
          </span>
          <span className="cf-sub">
            It becomes a new campaign here. Players who are here get their characters back; the rest
            are yours to hand out.
          </span>
          <div className="cf-row-buttons">
            <button
              type="button"
              className="cf-primary cf-small"
              disabled={!!busy}
              onClick={async () => {
                setBusy('Starting…')
                const r = await restoreBackup(home, opened, (n, of) =>
                  setBusy(of ? `Uploading ${n} of ${files(of)}…` : 'Restoring…')
                )
                setBusy(null)
                if (typeof r === 'string') return setError(r)
                onMade(r.id, r.home, opened.backup.name)
              }}
            >
              {busy ?? 'Restore it here'}
            </button>
            <button
              type="button"
              className="cf-ghost cf-small"
              disabled={!!busy}
              onClick={() => setOpened(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="cf-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
