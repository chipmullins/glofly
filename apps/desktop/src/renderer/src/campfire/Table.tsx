import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SignedInUser } from '../../../preload/api-types'
import type {
  Character,
  MapTheme,
  MusicState,
  Point,
  Roll,
  Scene,
  Token
} from '@glofly/shared/campfire/types'
import { isFullCharacter, MAP_THEMES } from '@glofly/shared/campfire/types'
import { ammoStack, needsBothHands } from '@glofly/shared/campfire/builder'
import { useCalls } from '../calls/callState'
import { AvatarFace } from '../components/Avatar'
import { colorsFor } from '../lib/avatarColors'
import { cf, IMAGE_ACCEPT, pickFile, uploadFile } from './api'
import { CfContext, type Cf, type RollShare, type StatBlockFor, type Tab } from './ctx'
import { THEMES } from './geometry'
import MapView, { type FogBrush, type Tool } from './MapView'
import { useTable } from './useTable'
import { InitiativePrompt, InitiativeWaiting, TurnOrder } from './TurnOrder'
import { DiceTray, RollsPanel } from './Rolls'
import { SheetPanel } from './Sheet'
import { SheetWindow } from './SheetWindow'
import { StatBlock } from './StatBlock'
import { HandoutsPanel } from './Handouts'
import { MusicPanel } from './Music'
import { useMusicPlayer } from './musicPlayer'
import { AddPanel } from './AddPanel'
import { ApprovalBox, DyingCard, RollCardOverlay, TokenCard } from './Overlays'
import Builder from './Builder'
import { Hub } from './Hub'
import { SetupWizard } from './SetupWizard'
import { HowCampfireWorks, Tour } from './Tour'
import { tourSeen } from './tourState'
import { PracticeTable } from './Practice'
import HiddenMenu from './HiddenMenu'
import LightPanel from './LightPanel'
import DoorCard from './DoorCard'
import { QuickBar } from './QuickBar'
import { DemoScene } from './DemoScene'
import TablesPanel from './TablesPanel'
import { OpportunityPrompt } from './Companions'
import ImportMap from './ImportMap'
import AreaCard from './AreaCard'
import { AREA_NAMES, type AreaKind, type SpellArea } from '@glofly/shared/campfire/areas'
import { WallsBar, WallsLayer, type NewLight, type Picked, type WallMode } from './WallsTool'
import { normalizeGrid } from '@glofly/shared/campfire/map'
import { checkRange, reachOfAttack, reachText, type ArmedAttack } from './attackFlow'
import { GmScreenPanel, GroupBar, MovementBar, SoundsPanel, TableBanners } from './TableB'
import {
  speakingGlowOn,
  useMovement,
  reachFor,
  useSoundPlayer,
  useSpeakingTokens,
  useViewAs,
  useWhisperKey
} from './tableHooks'
import { FlameIcon, Icon } from './icons'

// The table: header with who's at the
// table, the tool rail, the map, and the side panels (turn order, rolls, sheet, handouts, music,
// and for GMs "Add to the map"), with the dice tray under them.

export default function Table({
  campaignId,
  me,
  callId,
  placeName,
  setup,
  playScene,
  onLeave
}: {
  campaignId: string
  me: SignedInUser
  callId: string | null
  placeName?: string
  /** Just made: open the game master's setup */
  setup?: boolean
  /** The demo: play its scene right away */
  playScene?: boolean
  onLeave: () => void
}): React.JSX.Element {
  const ctl = useTable(campaignId)
  const { t, error } = ctl
  if (error && !t)
    return (
      <div className="cf-empty">
        <p>{error}</p>
        <button type="button" className="cf-primary" onClick={onLeave}>
          Back
        </button>
      </div>
    )
  if (!t)
    return (
      <div className="cf-empty" role="status">
        <FlameIcon size={36} />
        <p>Lighting the campfire…</p>
      </div>
    )
  return (
    <TableReady
      ctl={ctl}
      me={me}
      callId={callId}
      placeName={placeName}
      setup={setup}
      playScene={playScene}
      onLeave={onLeave}
    />
  )
}

function TableReady({
  ctl,
  me,
  callId,
  placeName,
  setup,
  playScene,
  onLeave
}: {
  ctl: ReturnType<typeof useTable>
  me: SignedInUser
  callId: string | null
  placeName?: string
  setup?: boolean
  playScene?: boolean
  onLeave: () => void
}): React.JSX.Element {
  const t = ctl.t!
  const isGm = t.myRole === 'gm'
  const [hubOpen, setHubOpen] = useState(false)
  const [wizard, setWizard] = useState<1 | 2 | null>(setup && isGm ? 1 : null)
  const [touring, setTouring] = useState(() => !setup && !me.demo && !tourSeen(isGm))
  const [help, setHelp] = useState(false)
  const [practice, setPractice] = useState(false)
  // Round B
  const [multi, setMulti] = useState<string[]>([])
  const [whisperTo, setWhisperTo] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [fogMode, setFogMode] = useState<'reveal' | 'hide'>('reveal')
  const [fogBrush, setFogBrush] = useState<FogBrush>('box')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // A single click only selects a token; a double-click opens its card (menu)
  const [cardId, setCardId] = useState<string | null>(null)
  const [targetId, setTargetId] = useState<string | null>(null)
  const [armed, setArmed] = useState<ArmedAttack | null>(null)
  const gridNow = normalizeGrid(t.scene?.grid)
  const [share, setShare] = useState<RollShare>({ mode: 'all', to: [] })
  const [tab, setTab] = useState<Tab>(isGm ? 'turn' : 'sheet')
  const [message, setMessage] = useState<string | null>(null)
  const [builder, setBuilder] = useState<{ sceneId: string | null } | null>(null)
  const [asPlayer, setAsPlayer] = useState(false)
  // 1.1: walls and lights, doors, and the map as one player sees it
  const [wallMode, setWallMode] = useState<WallMode>('wall')
  const [picked, setPicked] = useState<Picked>(null)
  const [newLight, setNewLight] = useState<NewLight>({
    bright: 20,
    dim: 40,
    color: '#ffb347',
    flicker: true
  })
  const [doorId, setDoorId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [seeAs, setSeeAs] = useState<string | null>(null)
  const [sightOf, setSightOf] = useState<string | null>(null)
  const lit = !!t.scene?.lighting
  const mapSave = useRef<number | null>(null)
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [statBlock, setStatBlock] = useState<StatBlockFor | null>(null)
  const [templateFt, setTemplateFt] = useState(20)
  const [templateKind, setTemplateKind] = useState<AreaKind>('circle')
  const [area, setArea] = useState<(SpellArea & { sceneId: string; n: number }) | null>(null)
  const centerRef = useRef<(() => Point) | null>(null)
  const msgTimer = useRef<number | null>(null)
  const calls = useCalls()
  const music = useMusicPlayer(t.music, t.tracks, ctl.serverOffset)
  // Round B
  const movement = useMovement(t, me.id, isGm)
  const speaking = useSpeakingTokens(t, calls.room, calls.tick, speakingGlowOn())
  useSoundPlayer(ctl.live.sound)
  const multiSet = useMemo(() => new Set(multi), [multi])

  const say = useCallback((m: string) => {
    setMessage(m)
    if (msgTimer.current) window.clearTimeout(msgTimer.current)
    msgTimer.current = window.setTimeout(() => setMessage(null), 4500)
  }, [])
  const viewAs = useViewAs(t, isGm && lit ? (asPlayer ? seeAs : sightOf) : null, say)
  const whispering = useWhisperKey(t.campaign.id, isGm ? calls.room : null, whisperTo, say)
  const { op: combatOp } = useCombat2(ctl, t.campaign.id, say)

  const names = useMemo(
    () => new Map(t.members.map((m) => [m.userId, m.user?.displayName ?? 'Someone'])),
    [t.members]
  )
  const nameOf = useCallback(
    (id: string | null) =>
      id ? (id === me.id ? 'You' : (names.get(id) ?? 'Someone')) : 'Game master',
    [names, me.id]
  )

  // GMs opening it from a call light it there ("Campfire is lit · Join" for everyone in the call).
  useEffect(() => {
    if (!isGm || !callId || t.campaign.openInCallId === callId) return
    void cf.post(`/campfire/campaigns/${t.campaign.id}/open`, { callId }).then((r) => {
      if (r.ok) ctl.update((s) => ({ ...s, campaign: { ...s.campaign, openInCallId: callId } }))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGm, callId])

  // Pings say who pinged (while the ping shows).
  const lastPing = ctl.pings[ctl.pings.length - 1]
  const pingLine =
    lastPing && lastPing.userId !== me.id ? `${nameOf(lastPing.userId)} pinged a spot` : null
  const line = message ?? pingLine

  const hideRef = useRef<((id: string, hidden: boolean) => Promise<void>) | null>(null)
  // Ctrl+Z puts back your last token moves (newest first).
  const undoMoves = useRef<{ id: string; x: number; y: number }[]>([])
  const undoRef = useRef<(() => void) | null>(null)
  // Escape lets go of the selected token, its card and the target; T targets the selected token
  // (unless typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !builder) {
        e.preventDefault()
        undoRef.current?.()
      } else if (e.key === 'Escape') {
        setArmed(null)
        setSelectedId(null)
        setCardId(null)
        setTargetId(null)
      } else if (
        e.key.toLowerCase() === 'h' &&
        isGm &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        selectedId
      ) {
        // H hides the selected creature from players (or shows it again).
        const tk = t.tokens.find((x) => x.id === selectedId)
        if (tk && tk.layer !== 'map') void hideRef.current?.(tk.id, tk.layer !== 'gm')
      } else if (
        e.key.toLowerCase() === 't' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        selectedId
      ) {
        setTargetId((cur) => (cur === selectedId ? null : selectedId))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId, isGm, t.tokens, builder])

  const roll = useCallback(
    async (
      expression: string,
      opts: { label?: string; characterId?: string | null } = {}
    ): Promise<boolean> => {
      if (share.mode === 'whisper' && !share.to.length) {
        say('Pick who to whisper to (under the dice).')
        return false
      }
      const r = await cf.post<Roll>(`/campfire/campaigns/${t.campaign.id}/rolls`, {
        expression,
        ...(opts.label ? { label: opts.label.slice(0, 100) } : {}),
        ...(opts.characterId ? { characterId: opts.characterId } : {}),
        visibility: share.mode,
        ...(share.mode === 'whisper' ? { whisperTo: share.to } : {})
      })
      if (!r.ok) {
        say(r.message)
        return false
      }
      ctl.update((s) =>
        s.rolls.some((x) => x.id === r.data.id)
          ? s
          : { ...s, rolls: [r.data, ...s.rolls].slice(0, 200) }
      )
      return true
    },
    [share, t.campaign.id, ctl, say]
  )

  const pcIds = useMemo(
    () => new Set(t.characters.filter((c) => c.kind === 'pc').map((c) => c.id)),
    [t.characters]
  )
  const ownerOf = useMemo(() => new Map(t.characters.map((c) => [c.id, c.ownerId])), [t.characters])
  const controls = useCallback(
    (tk: Token) =>
      isGm ||
      tk.controlledBy.includes(me.id) ||
      (!!tk.characterId && ownerOf.get(tk.characterId) === me.id),
    [isGm, me.id, ownerOf]
  )
  const tokenOf = useCallback(
    (characterId: string) =>
      t.tokens.find((x) => x.characterId === characterId && x.layer !== 'map') ?? null,
    [t.tokens]
  )

  const cfv: Cf = {
    ctl,
    t,
    me,
    isGm,
    nameOf,
    say,
    message,
    selectedId,
    setSelectedId,
    targetId,
    setTargetId,
    attackWith: async (attacker, a, fire, fallback) => {
      // A two-handed weapon needs both hands (no shield held).
      const ch = attacker?.characterId
        ? t.characters.find((c) => c.id === attacker.characterId)
        : null
      const sheet = ch && isFullCharacter(ch) && ch.kind !== 'npc' ? ch.sheet : null
      if (
        sheet &&
        needsBothHands(a) &&
        sheet.inventory.some((i) => i.equipped && i.kind === 'shield')
      )
        return say(
          `${ch!.name} has a shield equipped. Unequip it (Equipment) to use ${a.name.replace(/ \(two hands\)$/, '')} with both hands.`
        )
      // Each shot takes one arrow / bolt / bullet from the inventory (when it's tracked).
      const ammo = sheet ? ammoStack(sheet.inventory, a) : null
      if (ammo && ammo.qty <= 0) return say(`${ch!.name} is out of ${ammo.name.toLowerCase()}.`)
      if (ammo && ch) {
        const shoot = fire
        fire = async (target, dis) => {
          await shoot(target, dis)
          // The sheet as it is now (the attack may wait a while for its target, and the sheet can
          // change meanwhile): saving an older copy would undo those changes.
          const fresh = await cf.get<Character>(`/campfire/characters/${ch.id}`)
          const now = fresh.ok ? fresh.data : null
          if (!now || !isFullCharacter(now)) return
          const inventory = now.sheet.inventory.map((i) =>
            i.id === ammo.id ? { ...i, qty: Math.max(0, i.qty - 1) } : i
          )
          const left = inventory.find((i) => i.id === ammo.id)?.qty ?? 0
          const r = await cf.patch<Character>(`/campfire/characters/${ch.id}`, {
            sheet: { ...now.sheet, inventory }
          })
          if (r.ok)
            ctl.update((st) => ({
              ...st,
              characters: st.characters.map((c) => (c.id === r.data.id ? r.data : c))
            }))
          if (left <= 3)
            say(
              left
                ? `${ammo.name}: ${left} left.`
                : `That was the last of the ${ammo.name.toLowerCase()}.`
            )
        }
      }
      if (!attacker) return fallback()
      const reach = reachOfAttack(a)
      const target = targetId ? t.tokens.find((x) => x.id === targetId) : null
      if (target && target.id !== attacker.id) {
        const c = checkRange(reach, attacker, target, gridNow, a.name)
        if (!c.ok) return say(c.why)
        return fire(target, c.dis)
      }
      setArmed({ attackerId: attacker.id, name: a.name, reach, fire })
    },
    share,
    setShare,
    roll,
    mapCenter: () => centerRef.current?.() ?? [0, 0],
    tokenOf,
    openTab: setTab,
    openBuilder: (sceneId) => setBuilder({ sceneId: sceneId ?? t.scene?.id ?? null }),
    openSheet: (id) => {
      setStatBlock(null)
      setSheetId(id)
    },
    openStatBlock: (what) => {
      // Players: only creatures they run themselves.
      if (
        !isGm &&
        !(
          'characterId' in what &&
          t.characters.some((c) => c.id === what.characterId && isFullCharacter(c))
        )
      )
        return
      setSheetId(null)
      setStatBlock(what)
    }
  }

  const scene = t.scene
  const combat = t.combat
  const currentToken = combat?.current ? t.tokens.find((x) => x.id === combat.current) : null
  const myTurn = !!currentToken && !isGm && controls(currentToken)
  // "Players move only on their turn": a player's token in the fight waits for its turn
  // (the server refuses the move too).
  const turnLocked = (tk: Token): boolean =>
    !isGm &&
    !!t.campaign.settings.moveOnTurn &&
    !!combat?.entries.length &&
    combat.entries.some((e) => e.tokenId === tk.id) &&
    combat.current !== tk.id
  const myPc = t.characters.find((c) => c.ownerId === me.id && c.kind === 'pc')
  const carded = cardId ? t.tokens.find((x) => x.id === cardId) : null
  const currentTrack = t.music ? t.tracks.find((x) => x.id === t.music!.trackId) : null

  const musicOp = async (body: Record<string, unknown>): Promise<void> => {
    const r = await cf.post<{ music: MusicState | null }>(
      `/campfire/campaigns/${t.campaign.id}/music`,
      body
    )
    if (!r.ok) say(r.message)
    else ctl.update((s) => ({ ...s, music: r.data.music }))
  }
  // Hide a creature from players (the GM layer) or show it again.
  const setTokenHidden = async (id: string, hidden: boolean): Promise<void> => {
    const r = await cf.patch<Token>(`/campfire/tokens/${id}`, { layer: hidden ? 'gm' : 'tokens' })
    if (!r.ok) say(r.message)
    else {
      ctl.upsertToken(r.data)
      say(
        `${r.data.name || 'Token'} ${hidden ? 'is hidden from players' : 'is showing to players'}.`
      )
    }
  }
  useEffect(() => {
    hideRef.current = setTokenHidden
    undoRef.current = () => {
      const last = undoMoves.current.pop()
      if (!last) return say('Nothing to undo.')
      const tk = t.tokens.find((k) => k.id === last.id)
      if (!tk) return
      ctl.upsertToken({ ...tk, x: last.x, y: last.y })
      void cf.patch<Token>(`/campfire/tokens/${tk.id}`, { x: last.x, y: last.y }).then((r) => {
        if (!r.ok) {
          say(r.message)
          ctl.upsertToken(tk)
        } else {
          ctl.upsertToken(r.data)
          say(`${tk.name || 'Token'} is back where it was.`)
        }
      })
    }
  })
  const patchScene = async (body: Record<string, unknown>): Promise<void> => {
    if (!scene) return
    const r = await cf.patch<Scene>(`/campfire/scenes/${scene.id}`, body)
    if (!r.ok) say(r.message)
    else
      ctl.update((s) => ({ ...s, scene: s.scene && s.scene.id === r.data.id ? r.data : s.scene }))
  }
  const fog = async (op: string, shape?: unknown): Promise<void> => {
    if (!scene) return
    const r = await cf.post(`/campfire/scenes/${scene.id}/fog`, { op, ...(shape ? { shape } : {}) })
    if (!r.ok) say(r.message)
  }

  const revealRoom = async (at: Point): Promise<void> => {
    if (!scene) return
    const r = await cf.post(`/campfire/scenes/${scene.id}/reveal-room`, {
      x: Math.round(at[0]),
      y: Math.round(at[1])
    })
    say(r.ok ? 'Players have that room on their map now.' : r.message)
  }

  const newScene = async (kind: 'upload' | 'build'): Promise<void> => {
    if (kind === 'build') {
      const r = await cf.post<Scene>(`/campfire/campaigns/${t.campaign.id}/scenes`, {
        name: `Scene ${t.scenes.length + 1}`,
        widthPx: 1400,
        heightPx: 980
      })
      if (!r.ok) return say(r.message)
      setBuilder({ sceneId: r.data.id })
      return
    }
    const file = await pickFile(IMAGE_ACCEPT)
    if (!file) return
    say('Uploading the map…')
    const up = await uploadFile(t.campaign.id, 'map', file)
    if (!up.ok) return say(up.message)
    const r = await cf.post<Scene>(`/campfire/campaigns/${t.campaign.id}/scenes`, {
      name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || `Scene ${t.scenes.length + 1}`,
      backgroundFileId: up.data.id,
      widthPx: Math.max(100, Math.min(20000, up.data.width ?? 1400)),
      heightPx: Math.max(100, Math.min(20000, up.data.height ?? 1000))
    })
    if (!r.ok) return say(r.message)
    say('Map ready.')
    if (t.campaign.activeSceneId)
      await cf.post(`/campfire/campaigns/${t.campaign.id}/scenes/${r.data.id}/activate`)
    ctl.reload()
  }

  // The walls tool: shown at once, saved together a moment later.
  const changeMap = (built: Scene['built']): void => {
    if (!scene) return
    ctl.update((s) => (s.scene?.id === scene.id ? { ...s, scene: { ...s.scene, built } } : s))
    if (mapSave.current) window.clearTimeout(mapSave.current)
    mapSave.current = window.setTimeout(() => {
      mapSave.current = null
      void cf.patch<Scene>(`/campfire/scenes/${scene.id}`, { built }).then((r) => {
        if (!r.ok) {
          say(r.message)
          ctl.reload()
        }
      })
    }, 500)
  }
  const doorWall = doorId ? scene?.built.walls.find((w) => w.id === doorId) : undefined
  const seePeople = t.members.filter((m) => m.role === 'player')

  if (builder && isGm) {
    return (
      <CfContext.Provider value={cfv}>
        <Builder sceneId={builder.sceneId} onClose={() => setBuilder(null)} />
      </CfContext.Provider>
    )
  }

  const rail: {
    id: Tool | 'draw' | 'scenes' | 'music'
    label: string
    icon: string
    gm?: boolean
  }[] = [
    { id: 'select', label: 'Select and move', icon: 'select' },
    { id: 'measure', label: 'Measure', icon: 'measure' },
    { id: 'ping', label: 'Ping', icon: 'ping' },
    { id: 'fog', label: 'Fog of war', icon: 'fog', gm: true },
    { id: 'walls', label: 'Walls and lights', icon: 'walls', gm: true },
    { id: 'draw', label: 'Map builder', icon: 'draw', gm: true },
    { id: 'template', label: 'Spell templates', icon: 'template' },
    { id: 'scenes', label: 'Maps and scenes', icon: 'image', gm: true },
    { id: 'music', label: 'Music and ambience', icon: 'music' }
  ]

  const tabs: { id: Tab; label: string }[] = isGm
    ? [
        { id: 'turn', label: 'Turn order' },
        { id: 'gm', label: 'GM screen' },
        { id: 'light', label: t.requests?.length ? `Lighting (${t.requests.length})` : 'Lighting' },
        { id: 'tables', label: 'Tables' },
        { id: 'rolls', label: 'Rolls' },
        { id: 'sheet', label: 'Sheet' },
        { id: 'handouts', label: 'Handouts' },
        { id: 'music', label: 'Music' },
        { id: 'sounds', label: 'Sounds' },
        { id: 'add', label: 'Add' }
      ]
    : [
        { id: 'sheet', label: 'Sheet' },
        { id: 'rolls', label: 'Rolls' },
        { id: 'handouts', label: 'Handouts' },
        { id: 'music', label: 'Music' }
      ]

  const panel =
    tab === 'turn' ? (
      <TurnOrder withRolls />
    ) : tab === 'rolls' ? (
      <RollsPanel />
    ) : tab === 'sheet' ? (
      <SheetPanel />
    ) : tab === 'handouts' ? (
      <HandoutsPanel />
    ) : tab === 'music' ? (
      <MusicPanel />
    ) : tab === 'tables' && isGm ? (
      <TablesPanel />
    ) : tab === 'light' && scene ? (
      <LightPanel
        scene={scene}
        picked={picked}
        setPicked={setPicked}
        onMap={changeMap}
        patchScene={patchScene}
        mode={tool === 'walls' ? wallMode : null}
        setMode={(m) => {
          setTool('walls')
          setWallMode(m)
        }}
        newLight={newLight}
        setNewLight={setNewLight}
        sightOf={sightOf}
        setSightOf={setSightOf}
        onRevealRoom={() => {
          setTool('fog')
          setFogMode('reveal')
          setFogBrush('room')
        }}
      />
    ) : tab === 'gm' ? (
      <GmScreenPanel
        onWhere={() => {
          const c = centerRef.current?.() ?? [0, 0]
          return { x: Math.round(c[0]), y: Math.round(c[1]) }
        }}
      />
    ) : tab === 'sounds' ? (
      <SoundsPanel room={calls.room} whisperTo={whisperTo} setWhisperTo={setWhisperTo} />
    ) : (
      <AddPanel />
    )

  const inCall = !!calls.current && !!calls.room
  const live = t.campaign.live
  const frozenForMe = !isGm && (!!live?.paused || !!t.campaign.settings.tokensLocked)
  const micOn = calls.room?.localParticipant.isMicrophoneEnabled ?? false

  return (
    <CfContext.Provider value={cfv}>
      <div className={`cf-table${isGm ? ' cf-table--gm' : ' cf-table--player'}`}>
        <header className="cf-head">
          <span className="cf-head-mark" aria-hidden="true">
            <FlameIcon size={20} />
          </span>
          <div className="cf-head-title">
            <h1>{t.campaign.name}</h1>
            <span>
              Campfire{placeName ? ` · ${placeName}` : ''} ·{' '}
              {isGm ? 'Game master view' : myPc ? `Playing as ${myPc.name}` : 'Player'}
            </span>
          </div>
          <ul className="cf-people" aria-label="At the table">
            {t.members.slice(0, 10).map((m) => {
              const [bg, fg] = colorsFor(m.userId)
              const here = t.present.includes(m.userId)
              return (
                <li
                  key={m.userId}
                  className={here ? 'cf-person cf-person--here' : 'cf-person'}
                  style={{ background: bg, color: fg }}
                  title={`${m.user?.displayName ?? 'Someone'}${m.role === 'gm' ? ' (game master)' : ''}${here ? '' : ' (away)'}`}
                >
                  <AvatarFace
                    id={m.userId}
                    name={m.user?.displayName ?? '?'}
                    avatarVersion={m.user?.avatarVersion}
                  />
                  <span className="cf-sr">
                    {m.user?.displayName}
                    {here ? ', at the table' : ', away'}
                  </span>
                </li>
              )
            })}
          </ul>
          {inCall && (
            <button
              type="button"
              className={micOn ? 'cf-round' : 'cf-round cf-round--off'}
              aria-label={micOn ? 'Mute' : 'Unmute'}
              aria-pressed={!micOn}
              onClick={calls.toggleMic}
            >
              <Icon name={micOn ? 'mic' : 'micOff'} size={18} />
            </button>
          )}
          {music.blocked && (
            <button type="button" className="cf-soft" onClick={music.resume}>
              ♫ Play the music
            </button>
          )}
          {isGm && t.campaign.openInCallId && (
            <button
              type="button"
              className="cf-ghost"
              title="Everyone in the call stops seeing the Join banner"
              onClick={async () => {
                const r = await cf.post(`/campfire/campaigns/${t.campaign.id}/close`)
                if (!r.ok) say(r.message)
                else ctl.update((s) => ({ ...s, campaign: { ...s.campaign, openInCallId: null } }))
              }}
            >
              Put out the campfire
            </button>
          )}
          <button
            type="button"
            className="cf-ghost cf-chats"
            title="Your Glofly chats (or move the mouse to the bottom edge)"
            onClick={() => window.dispatchEvent(new Event('glofly:dock-show'))}
          >
            <Icon name="chat" size={16} />
            Chats
          </button>
          <button
            type="button"
            className="cf-ghost"
            data-tour="hub"
            onClick={() => setHubOpen(true)}
          >
            Campaign hub
          </button>
          <button
            type="button"
            className="cf-round"
            aria-label="How Campfire works"
            title="How Campfire works"
            onClick={() => setHelp(true)}
          >
            ?
          </button>
          <button type="button" className="cf-leave" onClick={onLeave}>
            <Icon name="leave" size={16} />
            Leave table
          </button>
        </header>

        <div className="cf-body">
          <nav className="cf-rail" aria-label="Table tools">
            {rail
              .filter((r) => !r.gm || isGm)
              .map((r) => {
                const on = r.id === tool || (r.id === 'music' && tab === 'music')
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={on ? 'cf-rail-button cf-rail-button--on' : 'cf-rail-button'}
                    aria-label={r.label}
                    data-tour={['fog', 'walls', 'draw'].includes(r.id) ? r.id : undefined}
                    aria-pressed={on}
                    title={r.label}
                    onClick={() => {
                      if (r.id === 'draw' || r.id === 'scenes')
                        setBuilder({ sceneId: scene?.id ?? null })
                      else if (r.id === 'music') setTab('music')
                      else {
                        setTool(r.id)
                        if (r.id === 'walls') setTab('light')
                      }
                    }}
                  >
                    <Icon name={r.icon} size={20} />
                  </button>
                )
              })}
          </nav>

          {!isGm && (
            <aside className="cf-left" aria-label="Turn order" data-tour="turn">
              <TurnOrder />
            </aside>
          )}

          <main className="cf-main" data-tour="map">
            <div className="cf-topbar">
              {combat && (
                <span className="cf-turn-pill">
                  {combat.rolling
                    ? 'Rolling initiative…'
                    : myTurn
                      ? `Your turn · Round ${combat.round}`
                      : `Round ${combat.round}${currentToken ? ` · ${currentToken.name}'s turn` : ''}`}
                </span>
              )}
              {myTurn && currentToken && (
                <span className="cf-sub">Drag {currentToken.name} to move</span>
              )}
              {isGm && t.scenes.length > 0 && (
                <label className="cf-topfield">
                  Scene
                  <select
                    value={t.campaign.activeSceneId ?? ''}
                    onChange={async (e) => {
                      const r = await cf.post(
                        `/campfire/campaigns/${t.campaign.id}/scenes/${e.target.value}/activate`
                      )
                      if (!r.ok) say(r.message)
                    }}
                  >
                    {t.scenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {isGm && scene && !scene.backgroundFileId && (
                <label className="cf-topfield cf-theme">
                  <span className="cf-swatch" aria-hidden="true">
                    {THEMES[scene.theme].swatch.map((c) => (
                      <span key={c} style={{ background: c }} />
                    ))}
                  </span>
                  <span className="cf-sr">Map theme</span>
                  <select
                    aria-label="Map theme"
                    value={scene.theme}
                    onChange={(e) => void patchScene({ theme: e.target.value as MapTheme })}
                  >
                    {MAP_THEMES.map((m) => (
                      <option key={m} value={m}>
                        Map theme: {THEMES[m].label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {currentTrack && t.music && (
                <div className="cf-music-chip">
                  <Icon name="music" size={16} />
                  <span>
                    {currentTrack.title}
                    {!t.music.playing && <span className="cf-sub"> · paused</span>}
                  </span>
                  {isGm && (
                    <button
                      type="button"
                      aria-label={t.music.playing ? 'Pause music' : 'Play music'}
                      onClick={() => void musicOp({ op: t.music!.playing ? 'pause' : 'play' })}
                    >
                      {t.music.playing ? '❚❚' : '▶'}
                    </button>
                  )}
                </div>
              )}
              <span className="cf-spacer" />
              {tool === 'template' && (
                <>
                  <label className="cf-topfield">
                    Shape
                    <select
                      value={templateKind}
                      onChange={(e) => {
                        setTemplateKind(e.target.value as AreaKind)
                        setArea(null)
                      }}
                    >
                      {(Object.keys(AREA_NAMES) as AreaKind[]).map((k) => (
                        <option key={k} value={k}>
                          {AREA_NAMES[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cf-topfield">
                    {templateKind === 'circle' ? 'Radius' : 'Size'}
                    <select
                      value={templateFt}
                      onChange={(e) => {
                        setTemplateFt(Number(e.target.value))
                        setArea(area && { ...area, ft: Number(e.target.value) })
                      }}
                    >
                      {[5, 10, 15, 20, 30, 40, 60, 100].map((n) => (
                        <option key={n} value={n}>
                          {n} ft
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {isGm && scene && (
                <button
                  type="button"
                  className={tool === 'fog' ? 'cf-ghost cf-ghost--on' : 'cf-ghost'}
                  aria-pressed={tool === 'fog'}
                  onClick={() => setTool(tool === 'fog' ? 'select' : 'fog')}
                >
                  <Icon name="eye" size={16} />
                  {tool === 'fog' ? 'Done with fog' : 'Reveal area'}
                </button>
              )}
              {isGm && scene && (
                <HiddenMenu
                  built={scene.built}
                  onSave={(built) => void patchScene({ built })}
                  tokens={t.tokens.filter((x) => x.sceneId === scene.id)}
                  onShowTokens={(ids) => ids.forEach((id) => void setTokenHidden(id, false))}
                  onHideToken={(id) => void setTokenHidden(id, true)}
                  isParty={(tk) =>
                    tk.controlledBy.length > 0 || (!!tk.characterId && pcIds.has(tk.characterId))
                  }
                />
              )}
              {isGm && scene && (
                <button
                  type="button"
                  className={asPlayer ? 'cf-ghost cf-ghost--on' : 'cf-ghost'}
                  aria-pressed={asPlayer}
                  onClick={() => {
                    setAsPlayer((v) => !v)
                    if (tool === 'walls') setTool('select')
                    if (!seeAs) setSeeAs(seePeople[0]?.userId ?? null)
                  }}
                >
                  {asPlayer ? 'Back to GM view' : 'See as a player'}
                </button>
              )}
              {isGm && asPlayer && lit && seePeople.length > 0 && (
                <label className="cf-topfield">
                  Seeing as
                  <select value={seeAs ?? ''} onChange={(e) => setSeeAs(e.target.value)}>
                    {seePeople.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {t.characters.find((c) => c.kind === 'pc' && c.ownerId === m.userId)
                          ?.name ??
                          m.user?.displayName ??
                          'Someone'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {myTurn && (
                <button
                  type="button"
                  className="cf-primary"
                  onClick={() => void combatOp({ op: 'next' })}
                >
                  End my turn
                </button>
              )}
              {isGm && combat && (
                <button
                  type="button"
                  className="cf-primary"
                  onClick={() => void combatOp({ op: 'next' })}
                >
                  <Icon name="next" size={16} />
                  Next turn
                </button>
              )}
            </div>
            {tool === 'walls' && isGm && scene && (
              <WallsBar mode={wallMode} setMode={setWallMode} onDone={() => setTool('select')} />
            )}
            {tool === 'fog' && isGm && scene && (
              <div className="cf-fogbar" role="toolbar" aria-label="Fog of war">
                <span className="cf-sub">
                  {fogBrush === 'room'
                    ? 'Click inside a room: its walls and doors close it off'
                    : fogBrush === 'box'
                      ? 'Drag a box'
                      : fogBrush === 'lasso'
                        ? 'Draw around an area'
                        : 'Click corners, then Enter'}
                  {fogBrush !== 'room' && ' · Shift: the other way'}
                </span>
                <div className="cf-seg" role="radiogroup" aria-label="Fog shape">
                  {(
                    [
                      ['box', 'Box'],
                      ['lasso', 'Freehand'],
                      ['points', 'Corners'],
                      ['room', 'A room']
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={fogBrush === id}
                      className={fogBrush === id ? 'cf-chip cf-chip--on' : 'cf-chip'}
                      onClick={() => {
                        setFogBrush(id)
                        if (id === 'room') setFogMode('reveal')
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="cf-seg" role="radiogroup" aria-label="Fog brush">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={fogMode === 'reveal'}
                    className={fogMode === 'reveal' ? 'cf-chip cf-chip--on' : 'cf-chip'}
                    onClick={() => setFogMode('reveal')}
                  >
                    Reveal
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={fogMode === 'hide'}
                    className={fogMode === 'hide' ? 'cf-chip cf-chip--on' : 'cf-chip'}
                    onClick={() => setFogMode('hide')}
                  >
                    Hide
                  </button>
                </div>
                <button
                  type="button"
                  className="cf-ghost cf-small"
                  onClick={() => void fog('reset')}
                >
                  Fog everything
                </button>
                <button
                  type="button"
                  className="cf-ghost cf-small"
                  onClick={() => void fog('revealAll')}
                >
                  No fog
                </button>
              </div>
            )}
            {me.demo && isGm && (
              <DemoScene
                autoPlay={!!playScene}
                asPlayer={asPlayer}
                seen={
                  asPlayer && viewAs ? viewAs.tokens.filter((x) => x.layer !== 'map').length : null
                }
                total={t.tokens.filter((x) => x.sceneId === scene?.id && x.layer !== 'map').length}
                onView={(as) => {
                  setAsPlayer(as !== null)
                  setSeeAs(as ?? seePeople[0]?.userId ?? null)
                }}
                onLeave={onLeave}
              />
            )}
            {scene ? (
              <MapView
                scene={asPlayer && viewAs ? viewAs.scene : scene}
                tokens={asPlayer && viewAs ? viewAs.tokens : t.tokens}
                vision={isGm ? (asPlayer ? viewAs?.vision : null) : t.vision}
                sight={asPlayer ? null : viewAs?.vision}
                onDoor={asPlayer ? undefined : setDoorId}
                overlay={
                  isGm && tool === 'walls' && !asPlayer
                    ? ({ z, toWorld }) => (
                        <WallsLayer
                          scene={scene}
                          z={z}
                          toWorld={toWorld}
                          mode={wallMode}
                          picked={picked}
                          onPick={(what) => {
                            setPicked(what)
                            if (what) setTab('light')
                          }}
                          newLight={newLight}
                          onChange={changeMap}
                        />
                      )
                    : undefined
                }
                isGm={isGm}
                asPlayer={asPlayer}
                isParty={(tk) =>
                  tk.controlledBy.length > 0 || (!!tk.characterId && pcIds.has(tk.characterId))
                }
                canMove={(tk) =>
                  controls(tk) &&
                  !turnLocked(tk) &&
                  !(!isGm && (frozenForMe || tk.locked)) &&
                  (tool === 'select' || tool === 'fog')
                }
                movement={
                  movement
                    ? {
                        tokenId: movement.tokenId,
                        left: movement.left,
                        dashExtra: movement.dashExtra
                      }
                    : null
                }
                speaking={speaking}
                reachOf={reachFor(t)}
                aim={
                  armed
                    ? { attackerId: armed.attackerId, reach: armed.reach, name: armed.name }
                    : null
                }
                multi={isGm ? multiSet : undefined}
                onMulti={isGm ? setMulti : undefined}
                focus={
                  ctl.live.focus && ctl.live.focus.sceneId === scene.id ? ctl.live.focus : null
                }
                onLocked={(tk) =>
                  controls(tk) &&
                  turnLocked(tk) &&
                  say(`Not your turn yet: ${tk.name} moves on its turn.`)
                }
                diagonal={t.campaign.settings.diagonal}
                tool={tool}
                fogMode={fogMode}
                fogBrush={fogBrush}
                selectedId={selectedId}
                onSelect={(id) => {
                  // An attack waiting for its target: this click picks it.
                  if (armed && id && id !== armed.attackerId) {
                    const attacker = t.tokens.find((x) => x.id === armed.attackerId)
                    const target = t.tokens.find((x) => x.id === id)
                    if (!attacker || !target) return setArmed(null)
                    const c = checkRange(armed.reach, attacker, target, gridNow, armed.name)
                    if (!c.ok) return say(c.why)
                    setArmed(null)
                    setTargetId(id)
                    void armed.fire(target, c.dis)
                    return
                  }
                  setSelectedId(id)
                  // Another token (or the empty map) closes an open card.
                  setCardId((c) => (c && c === id ? c : null))
                }}
                canOpen={(tk) => isGm || controls(tk)}
                onOpen={(id) => {
                  setSelectedId(id)
                  setCardId(id)
                }}
                targetId={targetId}
                onTarget={setTargetId}
                activeTokenId={combat?.current ?? null}
                onDragLive={(id, x, y) => window.glofly.campfire.move(id, x, y)}
                onDrop={async (id, x, y, path) => {
                  const tk = t.tokens.find((k) => k.id === id)
                  if (!tk || (tk.x === x && tk.y === y)) return
                  ctl.upsertToken({ ...tk, x, y })
                  const r = await cf.patch<Token>(`/campfire/tokens/${id}`, {
                    x,
                    y,
                    ...(path?.length
                      ? { path: path.map(([px, py]) => [Math.round(px), Math.round(py)]) }
                      : {})
                  })
                  if (!r.ok) {
                    say(r.message)
                    ctl.upsertToken(tk)
                  } else {
                    ctl.upsertToken(r.data)
                    undoMoves.current = [...undoMoves.current.slice(-19), { id, x: tk.x, y: tk.y }]
                  }
                }}
                onPing={(x, y) =>
                  void cf
                    .post(`/campfire/campaigns/${t.campaign.id}/ping`, { sceneId: scene.id, x, y })
                    .then((r) => !r.ok && say(r.message))
                }
                onFogRoom={(at) => void revealRoom(at)}
                onFogShape={(shape, mode) => void fog(mode, shape)}
                hits={ctl.hits}
                pings={ctl.pings}
                nameOf={nameOf}
                prevBars={ctl.prevBars}
                templateFt={templateFt}
                templateKind={templateKind}
                area={tool === 'template' && area?.sceneId === scene.id ? area : null}
                onArea={(a) => setArea({ ...a, sceneId: scene.id, n: Date.now() })}
                centerRef={centerRef}
              >
                <RollCardOverlay />
                {doorWall && tool === 'select' && (
                  <DoorCard scene={scene} wall={doorWall} onClose={() => setDoorId(null)} />
                )}
                {area && tool === 'template' && area.sceneId === scene.id && (
                  <AreaCard
                    key={area.n}
                    area={area}
                    grid={scene.grid}
                    onClose={() => setArea(null)}
                  />
                )}
                {movement && tool === 'select' && <MovementBar />}
                {isGm && multi.length > 1 && <GroupBar ids={multi} onClear={() => setMulti([])} />}
                <TableBanners
                  fx={ctl.live}
                  onResume={() =>
                    void cf
                      .post(`/campfire/campaigns/${t.campaign.id}/pause`, { on: false })
                      .then((r) => !r.ok && say(r.message))
                  }
                />
                {whispering && whisperTo && (
                  <div className="cfb-banner cfb-banner--violet cfb-whisper" role="status">
                    <b>Whispering to {nameOf(whisperTo)}</b>
                    <span>Only they hear you while you hold V</span>
                  </div>
                )}
                {isGm && !asPlayer && <ApprovalBox />}
                {!isGm && <DyingCard />}
                {!isGm && <InitiativePrompt />}
                {armed && (
                  <div className="cfb-banner cfb-banner--amber cf-armed" role="status">
                    <b>{armed.name}: click the token to attack</b>
                    <span>{reachText(armed.reach)}</span>
                    <button
                      type="button"
                      className="cf-ghost cf-small"
                      onClick={() => setArmed(null)}
                    >
                      Cancel (Esc)
                    </button>
                  </div>
                )}
                {isGm && !asPlayer && <InitiativeWaiting />}
                <OpportunityPrompt />
                {carded && tool === 'select' && (isGm || controls(carded)) && (
                  <TokenCard
                    key={carded.id}
                    token={carded}
                    targeted={targetId === carded.id}
                    onTarget={() => setTargetId((cur) => (cur === carded.id ? null : carded.id))}
                    onClose={() => setCardId(null)}
                  />
                )}
                {line && (
                  <div className="cf-toast" role="status">
                    <span className="cf-toast-dot" aria-hidden="true" />
                    {line}
                  </div>
                )}
              </MapView>
            ) : (
              <div className="cf-map cf-map--empty">
                {isGm ? (
                  <div className="cf-start-scene">
                    <h2 className="cf-h2">Set up the first scene</h2>
                    <p className="cf-hint">
                      Upload a battle map picture, or build one room by room.
                    </p>
                    <div className="cf-row-buttons">
                      <button
                        type="button"
                        className="cf-primary"
                        onClick={() => void newScene('upload')}
                      >
                        Upload a map image
                      </button>
                      <button
                        type="button"
                        className="cf-ghost"
                        onClick={() => void newScene('build')}
                      >
                        Build a map
                      </button>
                      <button type="button" className="cf-ghost" onClick={() => setImporting(true)}>
                        Import one with walls
                      </button>
                    </div>
                    {importing && <ImportMap onClose={() => setImporting(false)} />}
                  </div>
                ) : (
                  <p className="cf-hint">Waiting for the game master to set out a map.</p>
                )}
                {message && (
                  <div className="cf-toast" role="status">
                    {message}
                  </div>
                )}
              </div>
            )}
            {scene && (
              <div data-tour="quick" style={{ display: 'contents' }}>
                <QuickBar hidden={tool !== 'select' || asPlayer} />
              </div>
            )}
          </main>

          <aside className="cf-side" aria-label="Table panels">
            <div className="cf-tabs" role="tablist" aria-label="Panels" data-tour="tabs">
              {tabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  data-tour={x.id === 'sheet' ? 'sheet' : x.id === 'turn' ? 'turn' : undefined}
                  aria-selected={tab === x.id}
                  className={tab === x.id ? 'cf-tab cf-tab--on' : 'cf-tab'}
                  onClick={() => setTab(x.id)}
                >
                  {x.label}
                  {x.id === 'handouts' && t.handouts.length > 0 && (
                    <span className="cf-tab-count">{t.handouts.length}</span>
                  )}
                </button>
              ))}
            </div>
            <div className="cf-side-body" role="tabpanel">
              {panel}
            </div>
            <div data-tour="dice">
              <DiceTray />
            </div>
          </aside>
        </div>
        {sheetId && t.characters.some((c) => c.id === sheetId) && (
          <SheetWindow key={sheetId} characterId={sheetId} onClose={() => setSheetId(null)} />
        )}
        {hubOpen && (
          <Hub
            onClose={() => setHubOpen(false)}
            onSettings={() => {
              setHubOpen(false)
              setWizard(2)
            }}
          />
        )}
        {wizard && isGm && (
          <SetupWizard
            start={wizard}
            onClose={() => {
              setWizard(null)
              if (!tourSeen(true)) setTouring(true)
            }}
            onScene={(kind) => newScene(kind)}
          />
        )}
        {help && (
          <HowCampfireWorks
            onClose={() => setHelp(false)}
            onTour={() => {
              setHelp(false)
              setTouring(true)
            }}
            onPractice={() => {
              setHelp(false)
              setPractice(true)
            }}
          />
        )}
        {touring && !wizard && !hubOpen && !help && (
          <Tour
            onDone={() => setTouring(false)}
            onHelp={() => setHelp(true)}
            onPractice={() => {
              setTouring(false)
              setPractice(true)
            }}
          />
        )}
        {practice && !help && (
          <PracticeTable onClose={() => setPractice(false)} onHelp={() => setHelp(true)} />
        )}
        {statBlock && (
          <StatBlock
            key={'slug' in statBlock ? statBlock.slug : statBlock.characterId}
            what={statBlock}
            onClose={() => setStatBlock(null)}
          />
        )}
      </div>
    </CfContext.Provider>
  )
}

/** The combat route outside the context (the top bar's Next turn). */
function useCombat2(
  ctl: ReturnType<typeof useTable>,
  campaignId: string,
  say: (m: string) => void
): { op: (body: Record<string, unknown>) => Promise<void> } {
  return {
    op: async (body) => {
      const r = await cf.post<{ combat: NonNullable<typeof ctl.t>['combat'] }>(
        `/campfire/campaigns/${campaignId}/combat`,
        body
      )
      if (r.ok) ctl.update((s) => ({ ...s, combat: r.data.combat }))
      else say(r.message)
    }
  }
}
