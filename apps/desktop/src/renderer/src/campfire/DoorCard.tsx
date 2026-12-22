import type { BuiltWall, Scene } from '@glofly/shared/campfire/types'
import { DOOR_REACH_FT, doorDistanceFt } from '@glofly/shared/campfire/vision'
import { cf } from './api'
import { useCf } from './ctx'

/** The card a door opens on the map: open, close or lock it, or (players) ask about a locked one. */
export default function DoorCard({
  scene,
  wall,
  onClose
}: {
  scene: Scene
  wall: BuiltWall
  onClose: () => void
}): React.JSX.Element | null {
  const { t, me, isGm, say } = useCf()
  const door = wall.door
  if (!door) return null
  const mine = t.tokens.filter(
    (k) =>
      k.controlledBy.includes(me.id) ||
      (!!k.characterId && t.characters.find((c) => c.id === k.characterId)?.ownerId === me.id)
  )
  const near = mine.find((k) => doorDistanceFt(k, wall.points, scene.grid) <= DOOR_REACH_FT + 0.01)
  const asked = t.requests?.find((r) => r.wallId === wall.id && r.createdBy === me.id)
  const base = `/campfire/scenes/${scene.id}/doors/${wall.id}`
  const set = async (state: string): Promise<void> => {
    const r = await cf.post(base, { state })
    if (!r.ok) say(r.message)
    else onClose()
  }
  const ask = async (kind: 'pick' | 'force'): Promise<void> => {
    if (!near) return
    const r = await cf.post(`${base}/request`, { tokenId: near.id, kind })
    if (!r.ok) say(r.message)
  }
  const title = door.secret ? 'Secret door' : door.state === 'locked' ? 'Locked door' : 'Door'
  return (
    <div className="cf-doorcard" role="dialog" aria-label={title}>
      <div className="cf-doorcard-head">
        <b>{title}</b>
        <button type="button" className="cf-ghost cf-small" onClick={onClose}>
          Close
        </button>
      </div>
      {isGm ? (
        <>
          <p className="cf-sub">
            {door.secret && door.state !== 'open'
              ? 'Players see a wall. Opening it shows them the door.'
              : `It's ${door.state}.`}
          </p>
          <div className="cf-seg">
            {(['open', 'closed', 'locked'] as const).map((s) => (
              <button
                key={s}
                type="button"
                disabled={door.state === s}
                className={s === 'open' ? 'cf-primary cf-small' : 'cf-ghost cf-small'}
                onClick={() => void set(s)}
              >
                {s === 'open' ? 'Open' : s === 'closed' ? 'Close' : 'Lock'}
              </button>
            ))}
          </div>
        </>
      ) : !near ? (
        <p className="cf-sub">Move your character next to it first.</p>
      ) : door.state === 'locked' ? (
        asked && asked.dc !== null && asked.total === null ? (
          <>
            <p className="cf-sub">The game master says: give it a try.</p>
            <button
              type="button"
              className="cf-primary"
              onClick={async () => {
                const r = await cf.post(`/campfire/requests/${asked.id}/roll`)
                if (!r.ok) say(r.message)
              }}
            >
              Roll to {asked.kind === 'pick' ? 'pick the lock' : 'force it'}
            </button>
          </>
        ) : asked && asked.total === null ? (
          <p className="cf-sub">Asked the game master. Waiting for their answer…</p>
        ) : (
          <>
            <p className="cf-sub">
              {asked ? `You rolled ${asked.total}. ` : ''}It won&apos;t open. Ask the game master
              to:
            </p>
            <div className="cf-seg">
              <button
                type="button"
                className="cf-primary cf-small"
                onClick={() => void ask('pick')}
              >
                Pick the lock
              </button>
              <button type="button" className="cf-ghost cf-small" onClick={() => void ask('force')}>
                Force it
              </button>
            </div>
            <p className="cf-sub">
              Thieves&apos; tools (Dexterity) or Athletics (Strength). The game master decides how
              hard it is, and you roll.
            </p>
          </>
        )
      ) : door.playersOpen ? (
        <button
          type="button"
          className="cf-primary"
          onClick={() => void set(door.state === 'open' ? 'closed' : 'open')}
        >
          {door.state === 'open' ? 'Close the door' : 'Open the door'}
        </button>
      ) : (
        <p className="cf-sub">The game master opens this one. Tell them you&apos;d like to.</p>
      )}
    </div>
  )
}
