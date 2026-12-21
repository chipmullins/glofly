import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ConnectionState,
  DisconnectReason,
  Room,
  createLocalAudioTrack,
  type LocalAudioTrack,
  RoomEvent,
  Track,
  VideoPresets,
  type RemoteParticipant,
  type RemoteTrack,
  type VideoCaptureOptions,
  type VideoResolution
} from 'livekit-client'
import type {
  Call,
  CallJoin,
  ConversationSummary,
  PublicUser,
  SignedInUser
} from '../../../preload/api-types'
import { chatTitle } from '../lib/groups'
import { audioCapture, getCallPrefs, onCallPrefsChange, type CallPrefs } from '../lib/callPrefs'
import { playNoAnswer, playPtt, playSound, preloadPtt, soundCanPlay, startLoop } from '../lib/sounds'
import { effectiveVolume, onCallAudioChange } from '../lib/callAudio'
import { clearNotification, notificationsAllowed, notify, shouldNotify } from '../lib/notify'
import { sendErrorReport } from '../lib/errorReports'
import IncomingCall from '../components/IncomingCall'
import {
  CallsContext,
  firstName,
  isActive,
  memberState,
  type CallChat,
  type CallsValue,
  type CurrentCall,
  type ElsewhereCall,
  type IncomingCallInfo,
  type PttState
} from './callState'
import '../components/CallPanel.css'
import { isMac, isTouch, isWeb, privacySettingsPath } from '../lib/platform'
import { shareBrowserScreen, shareDesktopScreen } from '../lib/screenSound'

// Mac: what to do when macOS won't let Glofly see the screen. Builds before Oct 12 had a different
// signature, so an old "Glofly" switch in that list can look on while it no longer counts.
const MAC_SCREEN_PROBLEM =
  'In System Settings → Privacy & Security → Screen & System Audio Recording, remove Glofly with the – button, add it again with +, then quit and reopen Glofly.'

// Everything about calls in one place: the call you're in (and its LiveKit room), a call ringing
// for you, a call you're in on another device, and which chats have a call going on. It lives
// above the chats, so a call keeps going while you look at other chats; the call panel inside a
// chat just shows it.
//
// What the server says about each person (ringing / joined / out) decides what this device
// shows: ringing for you → the Incoming card; joined but not here → "on another device".

/** 1-on-1: how long the other person can drop out before the call is ended. */
const AWAY_LIMIT_MS = 30_000

/**
 * A call problem → Glofly Control → Errors (grouped by problem, with the browser and system; never
 * names or what was said). Calls used to fail without telling anyone, so "they couldn't hear me"
 * arrived with nothing to go on.
 */
function reportCall(problem: string): void {
  sendErrorReport({ message: `Call: ${problem}` }, 'call')
}

const errText = (err: unknown): string => {
  const e = err as { name?: string; message?: string } | null
  return [e?.name, e?.message].filter(Boolean).join(': ') || String(err)
}

/**
 * 1.0.2: turning a camera or microphone on while the call is getting back in (a network blip) fails
 * with "UnexpectedConnectionState" (seen in Safari). Wait for the call to reconnect, then try once
 * more, instead of telling the person their camera didn't start.
 */
async function onceConnected<T>(room: Room, start: () => Promise<T>): Promise<T> {
  try {
    return await start()
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    if (name !== 'UnexpectedConnectionState' || room.state === ConnectionState.Disconnected) throw err
    await new Promise<void>((resolve, reject) => {
      if (room.state === ConnectionState.Connected) return resolve()
      const done = (): void => {
        clearTimeout(timer)
        room.off(RoomEvent.Reconnected, done)
        resolve()
      }
      const timer = setTimeout(() => {
        room.off(RoomEvent.Reconnected, done)
        reject(err)
      }, 15_000)
      room.on(RoomEvent.Reconnected, done)
    })
    return start()
  }
}

/** A friendly explanation for a microphone or camera that won't start (and a report of it). */
function deviceProblem(err: unknown, device: 'microphone' | 'camera'): string {
  const name = (err as { name?: string })?.name
  // The other person can't hear (or see) you: worth knowing about. Not when the person said no to
  // the permission or has no microphone/camera: that's their choice or their computer, not a bug,
  // and the message below already tells them what to do (it only cluttered Control → Errors).
  if (!['NotAllowedError', 'SecurityError', 'NotFoundError', 'OverconstrainedError'].includes(name ?? ''))
    reportCall(`${device} didn't start: ${name ?? 'unknown'}`)
  const which = device === 'microphone' ? 'Microphone' : 'Camera'
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `Glofly isn't allowed to use your ${device}. Turn it on in ${privacySettingsPath(which)}.`
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return `No ${device} found. Plug one in, or pick another in Settings → Voice & video.`
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return `Your ${device} is busy in another app. Close it there and try again.`
  }
  return `Couldn't start your ${device}.`
}

/**
 * The camera to ask for.
 *
 * Desktop app and desktop browsers: 1280×720 (laptop webcams are 16:9, so nothing is lost).
 *
 * Tablets and phones in a browser (0.5.0 fix): their front cameras are 4:3 and the browser turns
 * the picture with the device. Asking for 16:9 made it cut most of the picture off when held
 * sideways (and look better upright, the "backwards" effect on a Pixel Tablet). So there it asks
 * only for about 1280 wide, in whatever shape the camera has, never cropped or stretched by the
 * browser (resizeMode "none", Chrome), and the front camera unless one was picked in Settings.
 * The tiles follow the picture's shape when the device turns (TrackVideo's resize → cameraFit).
 */
function cameraOptions(p: CallPrefs): VideoCaptureOptions {
  if (isWeb && isTouch) {
    return {
      ...(p.cameraId ? { deviceId: p.cameraId } : { facingMode: 'user' }),
      // Copied into the browser's camera request as-is: an ideal width, no height or shape. No
      // longer `resizeMode: 'none'`: the camera's raw frames came out of the Pixel
      // Tablet padded and off-center; Chrome's normal path still keeps the camera's own shape.
      resolution: {
        width: { ideal: 1280 },
        frameRate: 30
      } as unknown as VideoResolution
    }
  }
  return {
    ...(p.cameraId ? { deviceId: p.cameraId } : {}),
    resolution: VideoPresets.h720.resolution
  }
}

/**
 * The ringing and ongoing calls by chat, with this one's news. A call that moved to another chat
 * (Add people) leaves its old one.
 */
function withCall(map: Record<string, Call>, call: Call): Record<string, Call> {
  const next: Record<string, Call> = {}
  for (const [chatId, c] of Object.entries(map)) if (c.id !== call.id) next[chatId] = c
  if (isActive(call)) next[call.conversationId] = call
  return next
}

const chatOf = (c: ConversationSummary): CallChat => ({
  kind: c.kind,
  title: chatTitle(c),
  people: c.members
})

type CallProviderProps = {
  me: SignedInUser
  conversations: ConversationSummary[]
  /** Your friends (Add people picks from them) */
  friends?: PublicUser[]
  /**
   * 0.5.2 Add people moved the call you're in from a 1-on-1 chat to a new group (`to`: its
   * summary, when this app has it already). The screen shows the group instead of the old chat.
   */
  onCallMoved?: (from: string, toId: string, to: ConversationSummary | null) => void
  /** Opens a chat (answering a call opens its chat). */
  onOpenChat: (conversationId: string) => void
  /** Shows a short message (say, "Jacob didn't pick up."). */
  onNotice: (message: string) => void
  onSessionExpired: () => void
  /** Lets the screen around the provider start calls too (friend menus, profile cards). */
  controlsRef?: React.MutableRefObject<CallsValue | null>
  children: React.ReactNode
}

const NO_FRIENDS: PublicUser[] = []

export function CallProvider({
  me,
  conversations,
  friends = NO_FRIENDS,
  onCallMoved,
  onOpenChat,
  onNotice,
  onSessionExpired,
  controlsRef,
  children
}: CallProviderProps): React.JSX.Element {
  const [current, setCurrentState] = useState<CurrentCall | null>(null)
  const [incoming, setIncomingState] = useState<IncomingCallInfo | null>(null)
  const [elsewhere, setElsewhereState] = useState<ElsewhereCall | null>(null)
  /** Ringing and ongoing calls in my chats, by chat */
  const [active, setActive] = useState<Record<string, Call>>({})
  const [room, setRoom] = useState<Room | null>(null)
  const [tick, setTick] = useState(0)
  /**
   * The browser is refusing to play the call's sound until the page is tapped (phone and tablet
   * browsers' autoplay rule). The other person's voice arrives but stays silent here, so they can
   * talk to you but you can't hear them. Never happens in the desktop app.
   */
  const [soundBlocked, setSoundBlocked] = useState(false)
  /** Push to talk while in a call (null = open mic) */
  const [ptt, setPtt] = useState<PttState | null>(null)
  /** True while push to talk is working: the microphone stays off unless the key is held */
  const pttLive = useRef(false)

  // The latest of everything, for event handlers and async steps.
  const currentRef = useRef<CurrentCall | null>(null)
  const incomingRef = useRef<IncomingCallInfo | null>(null)
  const elsewhereRef = useRef<ElsewhereCall | null>(null)
  const activeRef = useRef<Record<string, Call>>({})
  const roomRef = useRef<Room | null>(null)
  const conversationsRef = useRef(conversations)
  const callbacks = useRef({ onOpenChat, onNotice, onSessionExpired, onCallMoved })
  useEffect(() => {
    conversationsRef.current = conversations
    callbacks.current = { onOpenChat, onNotice, onSessionExpired, onCallMoved }
    activeRef.current = active
  })

  const setCurrent = useCallback(
    (next: CurrentCall | null | ((c: CurrentCall | null) => CurrentCall | null)) => {
      const value = typeof next === 'function' ? next(currentRef.current) : next
      currentRef.current = value
      setCurrentState(value)
    },
    []
  )
  const setIncoming = useCallback((value: IncomingCallInfo | null) => {
    incomingRef.current = value
    setIncomingState(value)
  }, [])
  const setElsewhere = useCallback((value: ElsewhereCall | null) => {
    elsewhereRef.current = value
    setElsewhereState(value)
  }, [])

  // Every attempt to start, answer or join a call gets a number. Hanging up bumps it, so any
  // step still in flight from an older attempt knows to stop.
  const attemptRef = useRef(0)
  const audioRoot = useRef<HTMLDivElement>(null)
  const awayTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const ringEnd = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopOutgoing = useRef<() => void>(() => {})
  const stopRingtone = useRef<() => void>(() => {})
  /** Rooms Glofly closed on purpose (so their "disconnected" isn't treated as a dropped call). */
  const closing = useRef(new WeakSet<Room>())
  /** Calls just hung up here: a late update saying "you're in it" isn't "on another device". */
  const justLeft = useRef(new Set<string>())
  /** Rung in a group this app hasn't loaded yet (Add people just made it): rings once it has. */
  const waitingRing = useRef<{ call: Call; caller: PublicUser | null } | null>(null)

  const bump = useCallback(() => setTick((t) => t + 1), [])

  // Call sounds (Settings → Notifications & sounds). "Connected" the first moment you're in a
  // call with someone else; then, in groups, "Someone joins" / "Someone leaves" as people come
  // and go; "Call ended" when the call goes away after that. A call nobody answered, or that
  // you hung up while it rang, makes no connected/ended sound (the jingle already stopped).
  const heard = useRef<{ callId: string | null; live: boolean; others: Set<string> }>({
    callId: null,
    live: false,
    others: new Set()
  })
  useEffect(() => {
    const h = heard.current
    const call = current?.call ?? null
    if (!current || (h.callId && call && call.id !== h.callId)) {
      if (h.live) playSound('callEnded')
      heard.current = { callId: null, live: false, others: new Set() }
      if (!current) return
    }
    if (!call) return
    const inIt = current.phase === 'connected' || current.phase === 'reconnecting'
    const others = new Set(
      call.members.filter((m) => m.userId !== me.id && m.state === 'joined').map((m) => m.userId)
    )
    const now = heard.current
    now.callId = call.id
    if (!now.live) {
      if (inIt && others.size > 0) {
        playSound('callConnected')
        heard.current = { callId: call.id, live: true, others }
      }
      return
    }
    if (current.chat.kind === 'group') {
      if ([...others].some((id) => !now.others.has(id))) playSound('memberJoined')
      if ([...now.others].some((id) => !others.has(id))) playSound('memberLeft')
    }
    now.others = others
  }, [current, me.id])

  const chatFor = useCallback((conversationId: string): CallChat | null => {
    const c = conversationsRef.current.find((x) => x.id === conversationId)
    return c ? chatOf(c) : null
  }, [])

  const problem = useCallback(
    (message: string) => setCurrent((c) => (c ? { ...c, problem: message } : c)),
    [setCurrent]
  )

  const clearIncoming = useCallback(() => {
    const ringing = incomingRef.current
    if (ringing) clearNotification(`call:${ringing.call.id}`)
    stopRingtone.current()
    stopRingtone.current = () => {}
    if (ringEnd.current) clearTimeout(ringEnd.current)
    ringEnd.current = null
    setIncoming(null)
  }, [setIncoming])

  /** Leaves the room and forgets the call here (doesn't tell the server: see hangUp). */
  const teardown = useCallback(() => {
    attemptRef.current += 1
    stopOutgoing.current()
    stopOutgoing.current = () => {}
    if (awayTimer.current) clearTimeout(awayTimer.current)
    awayTimer.current = null
    const old = roomRef.current
    roomRef.current = null
    if (old) {
      closing.current.add(old)
      void old.disconnect()
    }
    audioRoot.current?.replaceChildren()
    setRoom(null)
    setSoundBlocked(false)
    setCurrent(null)
  }, [setCurrent])

  const hangUp = useCallback(() => {
    const id = currentRef.current?.call?.id
    teardown()
    if (id) {
      justLeft.current.add(id)
      setTimeout(() => justLeft.current.delete(id), 5000)
      void window.glofly.calls.leave(id)
    }
  }, [teardown])

  // Defined below; connectRoom and rejoin call each other when a connection drops.
  const rejoinRef = useRef<(reason: DisconnectReason | undefined) => void>(() => {})

  /** Joins the call's LiveKit room and turns on the microphone (and camera, for video). */
  const connectRoom = useCallback(
    async (join: CallJoin, camera: boolean, attempt: number): Promise<void> => {
      const prefs = getCallPrefs()
      const next = new Room({
        adaptiveStream: true,
        dynacast: true,
        // Tablets and phones in a browser send one full-size picture. Their camera isn't 16:9, so
        // the smaller simulcast copies came out at odd sizes (like 288×180) that the tablet's
        // video encoder pads with black: the PC (which watches a small copy in a tile) saw a small
        // off-center strip. Calls are small, so one copy is plenty.
        ...(isWeb && isTouch ? { publishDefaults: { simulcast: false } } : {}),
        audioCaptureDefaults: audioCapture(prefs),
        videoCaptureDefaults: cameraOptions(prefs),
        ...(prefs.speakerId ? { audioOutput: { deviceId: prefs.speakerId } } : {})
      })

      next
        .on(
          RoomEvent.TrackSubscribed,
          (track: RemoteTrack, _publication: unknown, participant: RemoteParticipant) => {
            // Their voices play through hidden audio elements (on the speakers picked in Settings),
            // at the volume set for the call and for them (the call's Audio button).
            if (track.kind === Track.Kind.Audio) {
              audioRoot.current?.append(track.attach())
              participant.setVolume(effectiveVolume(participant.identity))
            }
            bump()
          }
        )
        .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
          for (const el of track.detach()) el.remove()
          bump()
        })
        .on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
          participant.setVolume(effectiveVolume(participant.identity))
          if (awayTimer.current) clearTimeout(awayTimer.current)
          awayTimer.current = null
          setCurrent((c) => (c ? { ...c, partnerAway: false } : c))
          bump()
        })
        .on(RoomEvent.ParticipantDisconnected, () => {
          // 1-on-1: they dropped out. Give them a moment to come back before ending the call.
          // (Groups carry on; the server notices if someone doesn't come back.)
          const c = currentRef.current
          if (c?.chat.kind === 'dm' && (c.phase === 'connected' || c.phase === 'reconnecting')) {
            setCurrent((x) => (x ? { ...x, partnerAway: true } : x))
            if (awayTimer.current) clearTimeout(awayTimer.current)
            awayTimer.current = setTimeout(() => {
              const who = currentRef.current?.chat.people[0]
              hangUp()
              if (who) {
                callbacks.current.onNotice(
                  `The call ended because ${firstName(who)}'s connection dropped.`
                )
              }
            }, AWAY_LIMIT_MS)
          }
          bump()
        })
        .on(RoomEvent.Reconnecting, () =>
          setCurrent((c) => (c ? { ...c, phase: 'reconnecting' } : c))
        )
        .on(RoomEvent.Reconnected, () =>
          setCurrent((c) =>
            c ? { ...c, phase: c.call?.status === 'ongoing' ? 'connected' : 'ringing' } : c
          )
        )
        .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (closing.current.has(next)) return
          rejoinRef.current(reason)
        })
        .on(RoomEvent.MediaDevicesError, (err: Error) => problem(deviceProblem(err, 'microphone')))
        // The browser blocked (or later allowed) the call's sound: LiveKit tells us, and waits
        // for startAudio() from a tap. Before, nothing listened, so the call just stayed silent.
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (roomRef.current === next) setSoundBlocked(!next.canPlaybackAudio)
        })
      for (const e of [
        RoomEvent.TrackMuted,
        RoomEvent.TrackUnmuted,
        RoomEvent.TrackPublished,
        RoomEvent.TrackUnpublished,
        RoomEvent.LocalTrackPublished,
        RoomEvent.LocalTrackUnpublished,
        RoomEvent.ActiveSpeakersChanged
      ]) {
        next.on(e, bump)
      }

      const previous = roomRef.current
      if (previous) {
        closing.current.add(previous)
        void previous.disconnect()
      }
      roomRef.current = next
      setRoom(next)

      // Browser version: the microphone opens BEFORE joining. Joining first let the other person's
      // voice start playing before the mic did, and on a phone's browser the first call of a visit
      // came out silent for you (they could hear you only from the second call on): the browser
      // only allows a page's sound for sure once it's using the mic, and on Android starting the mic
      // switches the phone into call audio, cutting off a voice that was already playing. Opening it
      // first (like the iPhone app since Oct 13) means both are settled before any voice arrives.
      // The desktop app (Electron) never had this, so it keeps its order.
      let earlyMic: LocalAudioTrack | null = null
      if (isWeb) {
        try {
          earlyMic = await createLocalAudioTrack(audioCapture(prefs))
        } catch {
          // Refused or busy: setMicrophoneEnabled below tries again and says what's wrong.
        }
        if (attempt !== attemptRef.current || roomRef.current !== next) {
          earlyMic?.stop()
          return
        }
      }
      try {
        await next.connect(join.url, join.token)
      } catch (err) {
        earlyMic?.stop()
        if (attempt !== attemptRef.current) return
        reportCall(`couldn't connect: ${errText(err)}`)
        hangUp()
        callbacks.current.onNotice(
          "Couldn't connect the call. Check your connection and try again."
        )
        return
      }
      if (attempt !== attemptRef.current || roomRef.current !== next) {
        earlyMic?.stop()
        closing.current.add(next)
        void next.disconnect()
        return
      }
      setSoundBlocked(!next.canPlaybackAudio)
      try {
        if (earlyMic) await next.localParticipant.publishTrack(earlyMic)
        else await next.localParticipant.setMicrophoneEnabled(true)
        // Push to talk: the microphone is ready but stays off until the key is held.
        if (pttLive.current) await next.localParticipant.setMicrophoneEnabled(false)
      } catch (err) {
        earlyMic?.stop()
        problem(deviceProblem(err, 'microphone'))
      }
      // Browser version: with the mic on, start (or restart) every voice that's playing, in case
      // the browser held it back or the phone's switch to call audio cut it off.
      if (isWeb) {
        void next.startAudio().then(
          () => {
            if (roomRef.current === next) setSoundBlocked(!next.canPlaybackAudio)
          },
          () => {}
        )
      }
      if (camera) {
        try {
          await onceConnected(next, () => next.localParticipant.setCameraEnabled(true))
        } catch (err) {
          problem(deviceProblem(err, 'camera'))
        }
      }
      bump()
    },
    [bump, hangUp, problem, setCurrent]
  )

  // The connection to the call's room was lost (not by hanging up).
  useEffect(() => {
    rejoinRef.current = (reason) => {
      const c = currentRef.current
      if (!c?.call) return
      const call = c.call
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
        // You picked up the same call on another device: it carries on there.
        teardown()
        setElsewhere({ call, chat: c.chat })
        callbacks.current.onNotice('Your call moved to another device.')
        return
      }
      if (
        reason === DisconnectReason.PARTICIPANT_REMOVED ||
        reason === DisconnectReason.ROOM_DELETED ||
        reason === DisconnectReason.ROOM_CLOSED
      ) {
        teardown() // taken out of the call, or the call is over (the server says so too)
        return
      }
      // Anything else: try once to get back in.
      const camera = roomRef.current?.localParticipant.isCameraEnabled ?? false
      const attempt = ++attemptRef.current
      setCurrent((x) => (x ? { ...x, phase: 'reconnecting' } : x))
      void window.glofly.calls.join(call.id).then((result) => {
        if (attempt !== attemptRef.current) return
        if (!result.ok) {
          if (result.error !== 'conflict') {
            const why = reason !== undefined ? String(DisconnectReason[reason] ?? reason) : 'no reason'
            reportCall(`dropped (${why}), couldn't get back in: ${result.error}`)
          }
          teardown()
          callbacks.current.onNotice(
            result.error === 'conflict'
              ? 'The call ended.'
              : 'You lost your connection to the call.'
          )
          return
        }
        setCurrent((x) =>
          x
            ? {
                ...x,
                call: result.data.call,
                phase: result.data.call.status === 'ongoing' ? 'connected' : 'ringing'
              }
            : x
        )
        void connectRoom(result.data, camera, attempt)
      })
    }
  }, [connectRoom, setCurrent, setElsewhere, teardown])

  const failed = useCallback((error: string, message: string) => {
    if (error === 'unauthorized') callbacks.current.onSessionExpired()
    else callbacks.current.onNotice(message)
  }, [])

  /** Gets into a call through the server (answer, or join a group call), then its room. */
  const enter = useCallback(
    (call: Call, chat: CallChat, video: boolean, how: 'answer' | 'join') => {
      const attempt = ++attemptRef.current
      setCurrent({
        conversationId: call.conversationId,
        chat,
        call,
        video,
        phase: 'connecting',
        problem: null,
        partnerAway: false
      })
      if (chat.kind !== 'nebula') callbacks.current.onOpenChat(call.conversationId)
      void window.glofly.calls[how](call.id).then((result) => {
        if (attempt !== attemptRef.current) {
          if (result.ok) void window.glofly.calls.leave(result.data.call.id)
          return
        }
        if (!result.ok) {
          teardown()
          failed(result.error, result.message)
          return
        }
        const status = result.data.call.status
        setCurrent((c) =>
          c
            ? {
                ...c,
                call: result.data.call,
                phase: status === 'ongoing' ? 'connected' : 'ringing'
              }
            : c
        )
        void connectRoom(result.data, video, attempt)
      })
    },
    [connectRoom, failed, setCurrent, teardown]
  )

  const start = useCallback(
    (conversation: ConversationSummary, video: boolean, ring?: string[]) => {
      if (currentRef.current) {
        callbacks.current.onNotice("You're already in a call. Hang up first.")
        return
      }
      const chat = chatOf(conversation)
      // A group call already going on: join it rather than start another.
      const existing = activeRef.current[conversation.id]
      if (existing && conversation.kind === 'group') {
        enter(existing, chat, video, 'join')
        return
      }
      const attempt = ++attemptRef.current
      setCurrent({
        conversationId: conversation.id,
        chat,
        call: null,
        video,
        phase: 'starting',
        problem: null,
        partnerAway: false
      })
      stopOutgoing.current = startLoop('outgoing')
      const only = conversation.kind === 'group' && ring?.length ? ring : undefined
      void window.glofly.calls.start(conversation.id, video, only).then((result) => {
        if (attempt !== attemptRef.current) {
          // Hung up before the server answered: cancel it there too.
          if (result.ok) void window.glofly.calls.leave(result.data.call.id)
          return
        }
        if (!result.ok) {
          teardown()
          failed(result.error, result.message)
          return
        }
        const call = result.data.call
        setActive((map) => ({ ...map, [call.conversationId]: call }))
        setCurrent((c) =>
          c ? { ...c, call, phase: call.status === 'ongoing' ? 'connected' : 'ringing' } : c
        )
        void connectRoom(result.data, video, attempt)
      })
    },
    [connectRoom, enter, failed, setCurrent, teardown]
  )

  const answer = useCallback(
    async (video: boolean) => {
      const inc = incomingRef.current
      if (!inc) return
      clearIncoming()
      // Already in a call: that one ends (or you leave it) first.
      const previous = currentRef.current?.call?.id
      if (currentRef.current) teardown()
      if (previous) await window.glofly.calls.leave(previous)
      enter(inc.call, inc.chat, video, 'answer')
    },
    [clearIncoming, enter, teardown]
  )

  const decline = useCallback(
    async (message?: string) => {
      const inc = incomingRef.current
      if (!inc) return
      clearIncoming()
      if (message) await window.glofly.conversations.send(inc.call.conversationId, message)
      const result = await window.glofly.calls.decline(inc.call.id)
      if (!result.ok && result.error === 'unauthorized') callbacks.current.onSessionExpired()
    },
    [clearIncoming]
  )

  const moveHere = useCallback(() => {
    const away = elsewhereRef.current
    if (!away || currentRef.current) return
    setElsewhere(null)
    enter(away.call, away.chat, false, 'join')
  }, [enter, setElsewhere])

  // Drop into a voice nebula. Nobody is rung; the room opens if nobody's in it yet.
  const joinVoice = useCallback(
    (chat: CallChat & { nebula: { constellationId: string; nebulaId: string } }) => {
      const previous = currentRef.current?.call?.id
      if (currentRef.current) teardown()
      if (previous) void window.glofly.calls.leave(previous)
      const attempt = ++attemptRef.current
      const { constellationId, nebulaId } = chat.nebula
      setCurrent({
        conversationId: '',
        chat,
        call: null,
        video: false,
        phase: 'connecting',
        problem: null,
        partnerAway: false
      })
      void window.glofly.constellations
        .request<CallJoin>('POST', `/constellations/${constellationId}/nebulas/${nebulaId}/voice`)
        .then((result) => {
          if (attempt !== attemptRef.current) {
            if (result.ok) void window.glofly.calls.leave(result.data.call.id)
            return
          }
          if (!result.ok) {
            teardown()
            failed(result.error, result.message)
            return
          }
          playSound('callConnected')
          setCurrent((c) =>
            c
              ? {
                  ...c,
                  conversationId: result.data.call.conversationId,
                  call: result.data.call,
                  phase: 'connected'
                }
              : c
          )
          void connectRoom(result.data, false, attempt)
        })
    },
    [connectRoom, failed, setCurrent, teardown]
  )

  // Voice nebulas: sharing your screen shows a LIVE badge to everyone in the constellation.
  const reportSharing = useCallback((sharing: boolean) => {
    const c = currentRef.current
    if (c?.chat.kind !== 'nebula' || !c.chat.nebula || !c.call) return
    void window.glofly.constellations.request(
      'POST',
      `/constellations/${c.chat.nebula.constellationId}/voice/sharing`,
      { callId: c.call.id, sharing }
    )
  }, [])

  const ring = useCallback(
    async (userIds: string[]) => {
      const id = currentRef.current?.call?.id
      if (!id || userIds.length === 0) return
      const result = await window.glofly.calls.ring(id, userIds)
      if (!result.ok) failed(result.error, result.message)
    },
    [failed]
  )

  /** The call you're in now belongs to another chat (Add people made a group of it). */
  const moveCurrent = useCallback(
    (call: Call, summary: ConversationSummary | null) => {
      const cur = currentRef.current
      if (!cur || cur.call?.id !== call.id || cur.conversationId === call.conversationId) return
      const from = cur.conversationId
      const known = summary ? chatOf(summary) : chatFor(call.conversationId)
      // Until this app has loaded the new group: a group of the same people (the list catches up).
      const chat: CallChat = known ?? {
        kind: 'group',
        title: cur.chat.people.map(firstName).join(', '),
        people: cur.chat.people
      }
      setCurrent((c) =>
        c && c.call?.id === call.id
          ? { ...c, conversationId: call.conversationId, chat, call, partnerAway: false }
          : c
      )
      if (awayTimer.current) clearTimeout(awayTimer.current) // a group doesn't end when one drops
      awayTimer.current = null
      callbacks.current.onCallMoved?.(from, call.conversationId, summary)
    },
    [chatFor, setCurrent]
  )

  const addPeople = useCallback(
    async (userIds: string[]): Promise<string | null> => {
      const id = currentRef.current?.call?.id
      if (!id || userIds.length === 0) return null
      const result = await window.glofly.calls.add(id, userIds)
      if (!result.ok) {
        if (result.error === 'unauthorized') callbacks.current.onSessionExpired()
        return result.message
      }
      const { call, conversation } = result.data
      setActive((map) => withCall(map, call))
      if (currentRef.current?.call?.id === call.id) {
        if (currentRef.current.conversationId !== call.conversationId) {
          moveCurrent(call, conversation)
        } else {
          setCurrent((c) => (c && c.call?.id === call.id ? { ...c, call } : c))
        }
      }
      return null
    },
    [moveCurrent, setCurrent]
  )

  const stay = useCallback(() => {
    const id = currentRef.current?.call?.id
    if (!id) return
    void window.glofly.calls.stay(id).then((result) => {
      if (!result.ok && result.error === 'unauthorized') callbacks.current.onSessionExpired()
    })
  }, [])

  const toggleMic = useCallback(() => {
    const local = roomRef.current?.localParticipant
    if (!local) return
    local
      .setMicrophoneEnabled(!local.isMicrophoneEnabled)
      .then(() => setCurrent((c) => (c ? { ...c, problem: null } : c)))
      .catch((err) => problem(deviceProblem(err, 'microphone')))
      .finally(bump)
  }, [bump, problem, setCurrent])

  const toggleCamera = useCallback(() => {
    const room = roomRef.current
    const local = room?.localParticipant
    if (!room || !local) return
    const on = !local.isCameraEnabled
    onceConnected(room, () => local.setCameraEnabled(on, cameraOptions(getCallPrefs())))
      .then(() => setCurrent((c) => (c ? { ...c, problem: null } : c)))
      .catch((err) => problem(deviceProblem(err, 'camera')))
      .finally(bump)
  }, [bump, problem, setCurrent])

  const shareScreen = useCallback(
    async (sourceId: string, sound = false) => {
      const local = roomRef.current?.localParticipant
      if (!local) return
      // In a browser, the browser shows its own picker (a tab, a window or the whole screen),
      // and can share that tab's sound or the computer's sound with it (Chrome and Edge).
      if (isWeb) {
        try {
          await shareBrowserScreen(local, true)
          reportSharing(true)
        } catch (err) {
          const e = err as { name?: string }
          // Cancelled in the browser's picker: nothing to say.
          if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') {
            problem("Couldn't share your screen. Try again, or pick something else to share.")
          }
        }
        bump()
        return
      }
      try {
        // With sound: only the shared app's (a window), or everything but Glofly (a screen).
        await shareDesktopScreen(local, sourceId, sound)
        reportSharing(true)
      } catch (err) {
        // Glofly's own picker has already been answered by now, so any failure here is real
        // (an AbortError too: that's how Electron reports a share it couldn't start). It used to
        // be skipped, which is why sharing on a Mac could do nothing at all with no message.
        const e = err as { name?: string; message?: string }
        console.warn('[screen share] could not start', e?.name, e?.message)
        if (isMac && (await window.glofly.calls.screenAccess()) !== 'granted') {
          problem(MAC_SCREEN_PROBLEM)
        } else if (isMac) {
          problem(`Couldn't share your screen. ${MAC_SCREEN_PROBLEM} (${e?.name ?? 'Error'})`)
        } else {
          problem("Couldn't share your screen. Try again, or pick a different window.")
        }
      }
      bump()
    },
    [bump, problem, reportSharing]
  )

  const stopSharing = useCallback(() => {
    void roomRef.current?.localParticipant.setScreenShareEnabled(false).finally(bump)
    reportSharing(false)
  }, [bump, reportSharing])

  const turnOnSound = useCallback(() => {
    const r = roomRef.current
    if (!r) return
    // Must run inside the tap itself (the browser's rule), so no awaiting before it.
    void r.startAudio().then(
      () => setSoundBlocked(!r.canPlaybackAudio),
      () => setSoundBlocked(true)
    )
  }, [])

  // While the sound is blocked, the first tap, click or key anywhere on the page turns it on, so
  // it fixes itself even if they never see the button in the call panel. A finger only counts as
  // a tap once it lifts (pointerup/touchend; a touch's pointerdown is too early for the browser).
  useEffect(() => {
    if (!soundBlocked) return
    const unblock = (): void => turnOnSound()
    const events = ['pointerup', 'touchend', 'click', 'keydown'] as const
    const opts = { capture: true, passive: true }
    for (const e of events) document.addEventListener(e, unblock, opts)
    return () => {
      for (const e of events) document.removeEventListener(e, unblock, opts)
    }
  }, [soundBlocked, turnOnSound])

  // Someone's voice is arriving (subscribed, unmuted, live) but isn't playing here, for 10
  // seconds: the browser blocked it without saying so, or its player stopped. Show "Tap to hear"
  // and tell Control once per call, so one-way audio shows up even if nobody reports it.
  useEffect(() => {
    if (!room) return
    let silentChecks = 0
    let reported = false
    const timer = setInterval(() => {
      const stuck: string[] = []
      for (const p of room.remoteParticipants.values()) {
        const pub = p.getTrackPublication(Track.Source.Microphone)
        const track = pub?.audioTrack
        if (!pub || pub.isMuted || !track || track.mediaStreamTrack.readyState !== 'live') continue
        const els = track.attachedElements.filter(
          (e): e is HTMLMediaElement => e instanceof HTMLMediaElement
        )
        if (!room.canPlaybackAudio) stuck.push('sound blocked')
        else if (!els.length) stuck.push('no player')
        else if (els.every((e) => e.paused)) stuck.push('player paused')
      }
      silentChecks = stuck.length ? silentChecks + 1 : 0
      if (silentChecks < 2) return
      // Try to start it again (works if it was only paused); the button stays until it plays.
      setSoundBlocked(true)
      if (!reported) {
        reported = true
        reportCall(`voice arriving but not playing (${[...new Set(stuck)].join(', ')})`)
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [room])

  const clearProblem = useCallback(
    () => setCurrent((c) => (c ? { ...c, problem: null } : c)),
    [setCurrent]
  )

  // A call changed somewhere (rang, was answered, someone joined or left, it ended).
  const onCallUpdate = useCallback(
    (call: Call, caller: PublicUser | null) => {
      setActive((map) => withCall(map, call))
      const cur = currentRef.current
      // This device is starting a call in that chat and hasn't heard back yet: that's ours.
      if (
        cur &&
        !cur.call &&
        cur.conversationId === call.conversationId &&
        call.callerId === me.id
      ) {
        return
      }
      const mine = memberState(call, me.id)

      if (cur?.call?.id === call.id) {
        if (!isActive(call)) {
          // Over. If nobody picked up, say so.
          const unanswered = call.callerId === me.id && call.status !== 'ended'
          teardown()
          if (call.endReason === 'alone') {
            callbacks.current.onNotice(
              'The call ended because nobody else was in it for 7 minutes.'
            )
          } else if (unanswered) {
            playNoAnswer() // Dim: always the same sound, after the ringing stops
            const partner = cur.chat.kind === 'dm' ? cur.chat.people[0] : undefined
            callbacks.current.onNotice(
              partner ? `${firstName(partner)} didn't pick up.` : 'Nobody picked up.'
            )
          }
          return
        }
        if (!call.members.some((m) => m.userId === me.id)) {
          teardown() // no longer in the group (or taken out of a voice nebula)
          callbacks.current.onNotice(
            cur.chat.kind === 'nebula'
              ? `You're no longer in ${cur.chat.title}.`
              : "You're no longer in this group, so you've left its call."
          )
          return
        }
        if (call.status === 'ongoing') stopOutgoing.current()
        // Add people: the call moved to a new group.
        if (call.conversationId !== cur.conversationId) moveCurrent(call, null)
        setCurrent((c) => {
          if (!c) return c
          let phase = c.phase
          if (c.phase === 'connecting') {
            if (mine === 'joined') phase = call.status === 'ongoing' ? 'connected' : 'ringing'
          } else if (c.phase !== 'reconnecting') {
            phase = call.status === 'ongoing' ? 'connected' : 'ringing'
          }
          return { ...c, call, phase }
        })
        return
      }

      // Not the call I'm in here.
      const chat = chatFor(call.conversationId)
      // Rung in a group this app hasn't loaded yet (just made by Add people): ring once it has.
      if (!chat && isActive(call) && mine === 'ringing') waitingRing.current = { call, caller }
      const inc = incomingRef.current
      if (isActive(call) && mine === 'ringing' && chat) {
        if (inc?.call.id !== call.id) {
          const who = caller ?? chat.people.find((p) => p.id === call.callerId) ?? chat.people[0]
          if (!who) return
          clearIncoming()
          setIncoming({ call, caller: who, chat })
          stopRingtone.current = startLoop('ringtone')
          window.glofly.window.attention()
          // Not looking at Glofly: a Windows notification too (clicking it opens the call). In a
          // browser tab nobody has tapped yet, the ringtone can't play: the notification is then
          // the only thing the device can ring with, so it's shown even with the tab in front.
          if (shouldNotify() || (isWeb && !soundCanPlay() && notificationsAllowed())) {
            const kind = call.video ? 'Video call' : 'Voice call'
            const group = chat.kind === 'group'
            void notify(
              {
                key: `call:${call.id}`,
                conversationId: call.conversationId,
                call: true,
                title: group
                  ? `${firstName(who)} is calling ${chat.title}`
                  : `${who.displayName} is calling you`,
                body: `${kind} · Click to answer`,
                // Windows' call style: it stays up with Answer / Decline while it rings.
                rich: {
                  kind: 'call',
                  callScenario: true,
                  attribution: group ? `Glofly · ${chat.title}`.slice(0, 120) : 'Glofly · Direct call',
                  buttons: [
                    { id: 'answer', label: group ? 'Join' : 'Answer', style: 'success' },
                    ...(call.video
                      ? [{ id: 'answer-voice' as const, label: 'Voice only' }]
                      : []),
                    { id: 'decline', label: group ? 'Not now' : 'Decline', style: 'critical' }
                  ]
                }
              },
              who
            )
          }
        } else {
          setIncoming({ ...inc, call })
        }
        // Stop ringing when its time is up, even if nothing else is heard.
        const until = call.members.find((m) => m.userId === me.id)?.ringingUntil
        if (until) {
          if (ringEnd.current) clearTimeout(ringEnd.current)
          ringEnd.current = setTimeout(
            () => {
              if (incomingRef.current?.call.id === call.id) clearIncoming()
            },
            Math.max(0, new Date(until).getTime() - Date.now())
          )
        }
      } else if (inc?.call.id === call.id) {
        clearIncoming() // answered elsewhere, declined, or over
        // It rang out (or they hung up) while you were away.
        if (call.status === 'missed' && shouldNotify()) {
          void notify(
            {
              key: call.conversationId,
              conversationId: call.conversationId,
              title:
                inc.chat.kind === 'group'
                  ? `${firstName(inc.caller)} · ${inc.chat.title}`
                  : inc.caller.displayName,
              body: `Missed ${call.video ? 'video' : 'voice'} call`
            },
            inc.caller
          )
        }
      }

      if (isActive(call) && mine === 'joined' && chat && !justLeft.current.has(call.id)) {
        if (!cur || cur.call?.id !== call.id) setElsewhere({ call, chat })
      } else if (elsewhereRef.current?.call.id === call.id) {
        setElsewhere(null)
      }
    },
    [chatFor, clearIncoming, me.id, moveCurrent, setCurrent, setElsewhere, setIncoming, teardown]
  )

  // The chat list changed: the call you're in follows its chat (its name, people added to the
  // group), and a call that rang for a group this app hadn't loaded yet rings now.
  useEffect(() => {
    const cur = currentRef.current
    const c = cur ? conversations.find((x) => x.id === cur.conversationId) : undefined
    if (cur && c) {
      const next = chatOf(c)
      const same =
        next.kind === cur.chat.kind &&
        next.title === cur.chat.title &&
        next.people.length === cur.chat.people.length &&
        next.people.every((p, i) => p.id === cur.chat.people[i]?.id)
      if (!same) setCurrent((x) => (x && x.conversationId === c.id ? { ...x, chat: next } : x))
    }
    const waiting = waitingRing.current
    if (waiting && conversations.some((x) => x.id === waiting.call.conversationId)) {
      waitingRing.current = null
      const latest = activeRef.current[waiting.call.conversationId]
      if (latest?.id === waiting.call.id) onCallUpdate(latest, waiting.caller)
    }
  }, [conversations, onCallUpdate, setCurrent])

  /** Catches up with the server: calls in my chats, ringing for me, or mine elsewhere. */
  const syncActive = useCallback(async () => {
    const result = await window.glofly.calls.active()
    if (!result.ok) return
    const ids = new Set(result.data.map((a) => a.call.id))
    setActive(Object.fromEntries(result.data.map((a) => [a.call.conversationId, a.call])))
    if (incomingRef.current && !ids.has(incomingRef.current.call.id)) clearIncoming()
    if (elsewhereRef.current && !ids.has(elsewhereRef.current.call.id)) setElsewhere(null)
    const cur = currentRef.current
    if (cur?.call && cur.phase !== 'starting' && !ids.has(cur.call.id)) teardown()
    for (const { call } of result.data) onCallUpdate(call, null)
  }, [clearIncoming, onCallUpdate, setElsewhere, teardown])

  useEffect(() => {
    return window.glofly.onEvent((event) => {
      if (event.type === 'call:updated') onCallUpdate(event.call, event.caller)
      if (event.type === 'connection' && event.connected) void syncActive()
    })
  }, [onCallUpdate, syncActive])

  // Answer / Voice only / Decline on the Windows call notification.
  useEffect(() => {
    return window.glofly.onEvent((event) => {
      if (event.type !== 'notification:action' || !event.key.startsWith('call:')) return
      const inc = incomingRef.current
      if (!inc || `call:${inc.call.id}` !== event.key) return
      if (event.action === 'answer') void answer(inc.call.video)
      else if (event.action === 'answer-voice') void answer(false)
      else if (event.action === 'decline') void decline()
    })
  }, [answer, decline])

  // On sign-in, once the chat list is here (calls need it to know who's who).
  const synced = useRef(false)
  useEffect(() => {
    if (synced.current || conversations.length === 0) return
    synced.current = true
    void syncActive()
  }, [conversations.length, syncActive])

  // Ringing tiles and "4 of 6" go stale when someone's ringing runs out: refresh once a second
  // while anyone's being rung.
  useEffect(() => {
    const anyRinging = Object.values(active).some((c) =>
      c.members.some((m) => m.state === 'ringing')
    )
    if (!anyRinging) return
    const timer = setInterval(bump, 1000)
    return () => clearInterval(timer)
  }, [active, bump])

  // Changing devices in Settings → Voice & video during a call switches them right away.
  // Only what actually changed. Before, any change (a new microphone, push to talk, the
  // mirror) also re-opened the camera that was already running; on Windows a camera can't be
  // opened twice, so the restart failed and the camera stayed off until you rejoined. The
  // microphone was also restarted twice (switch + restart) for one change.
  const appliedPrefs = useRef(getCallPrefs())
  useEffect(() => {
    return onCallPrefsChange((p) => {
      const before = appliedPrefs.current
      appliedPrefs.current = p
      const r = roomRef.current
      if (!r) return
      const micChanged = p.micId !== before.micId
      const processingChanged =
        p.echoCancellation !== before.echoCancellation ||
        p.noiseSuppression !== before.noiseSuppression ||
        p.autoGainControl !== before.autoGainControl
      const mic = r.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack
      if (processingChanged && mic && 'restartTrack' in mic) {
        // One restart with the new device and settings together.
        void (mic as { restartTrack: (o: unknown) => Promise<void> })
          .restartTrack(audioCapture(p))
          .catch(() => {})
      } else if (micChanged) {
        void r.switchActiveDevice('audioinput', p.micId || 'default').catch(() => {})
      }
      if (p.cameraId !== before.cameraId) {
        void r.switchActiveDevice('videoinput', p.cameraId || 'default').catch(() => {})
      }
      if (p.speakerId !== before.speakerId) {
        void r.switchActiveDevice('audiooutput', p.speakerId || 'default').catch(() => {})
      }
      bump()
    })
  }, [bump])

  // Call volume and each person's volume (the Audio button, or right-clicking a tile) apply
  // straight away.
  useEffect(() => {
    return onCallAudioChange((a) => {
      const r = roomRef.current
      if (!r) return
      for (const p of r.remoteParticipants.values()) p.setVolume(effectiveVolume(p.identity, a))
      bump()
    })
  }, [bump])

  // Push to talk (Settings → Voice & video). While in a call, the main process listens for
  // the chosen key, even with a game in front; holding it turns the microphone on. Letting go
  // turns it off a moment later, so the end of a word isn't cut off.
  useEffect(() => {
    if (!room) return
    let mode: CallPrefs['inputMode'] | null = null
    let key: string | null = null
    let ended = false
    let release: ReturnType<typeof setTimeout> | null = null
    const setMic = (on: boolean): void => {
      void room.localParticipant
        .setMicrophoneEnabled(on)
        .catch((err) => problem(deviceProblem(err, 'microphone')))
        .finally(bump)
    }
    const apply = async (p: CallPrefs): Promise<void> => {
      if (p.inputMode === mode && p.pttKey === key) return
      const wasPtt = mode === 'ptt'
      mode = p.inputMode
      key = p.pttKey
      if (p.inputMode !== 'ptt') {
        window.glofly.ptt.stop()
        pttLive.current = false
        setPtt(null)
        if (wasPtt) setMic(true) // back to open mic
        return
      }
      preloadPtt(p.pttSound)
      const status = await window.glofly.ptt.start(p.pttKey)
      if (ended || key !== p.pttKey) return
      pttLive.current = status === 'ok'
      setPtt({ label: p.pttLabel, held: false, status })
      // If the key can't be heard, the microphone stays on rather than leaving you unheard.
      setMic(status !== 'ok')
      if (status === 'unavailable') {
        problem("Push to talk isn't working on this computer, so your microphone is on.")
      }
    }
    void apply(getCallPrefs())
    const stopPrefs = onCallPrefsChange((p) => void apply(p))
    const stopEvents = window.glofly.onEvent((e) => {
      if (e.type !== 'ptt' || !pttLive.current) return
      if (release) clearTimeout(release)
      release = null
      const sound = getCallPrefs().pttSound
      if (e.down) {
        playPtt(sound, 'down')
        setMic(true)
        setPtt((x) => (x ? { ...x, held: true } : x))
      } else {
        playPtt(sound, 'up')
        release = setTimeout(() => {
          setMic(false)
          setPtt((x) => (x ? { ...x, held: false } : x))
        }, 150)
      }
    })
    return () => {
      ended = true
      stopPrefs()
      stopEvents()
      if (release) clearTimeout(release)
      if (mode === 'ptt') window.glofly.ptt.stop()
      pttLive.current = false
      setPtt(null)
    }
  }, [room, bump, problem])

  // Signing out (or the window closing) ends the call.
  useEffect(() => {
    return () => {
      // A call still ringing in: its ringtone, ring timer and notification go too.
      clearIncoming()
      const id = currentRef.current?.call?.id
      teardown()
      if (id) void window.glofly.calls.leave(id)
    }
  }, [teardown, clearIncoming])

  const callIn = useCallback((conversationId: string) => active[conversationId] ?? null, [active])

  const value: CallsValue = {
    current,
    incoming,
    elsewhere,
    room,
    tick,
    ptt,
    callIn,
    start,
    answer,
    decline,
    hangUp,
    toggleMic,
    toggleCamera,
    shareScreen,
    stopSharing,
    ring,
    addPeople,
    stay,
    friends,
    moveHere,
    joinVoice,
    clearProblem,
    soundBlocked,
    turnOnSound,
    showProblem: problem
  }
  useEffect(() => {
    if (controlsRef) controlsRef.current = value
  })

  // 0.7.0 game overlay (Windows): what the overlay shows of this call, and its buttons, which
  // run here (the call lives in this window).
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  })
  useEffect(() => {
    const overlay = window.glofly.overlay
    if (!overlay) return
    if (!current) {
      overlay.sendVoice(null)
      return
    }
    const local = room?.localParticipant
    const connected = current.phase === 'connected' || current.phase === 'reconnecting'
    const byId = new Map(current.chat.people.map((p) => [p.id, p]))
    const others = room
      ? [...room.remoteParticipants.values()].map((p) => {
          const person = byId.get(p.identity)
          return {
            id: p.identity,
            displayName: person?.displayName ?? (p.name || 'Someone'),
            avatarVersion: person?.avatarVersion ?? null,
            speaking: p.isSpeaking,
            muted: !p.isMicrophoneEnabled,
            me: false
          }
        })
      : current.chat.people.slice(0, 1).map((p) => ({
          id: p.id,
          displayName: p.displayName,
          avatarVersion: p.avatarVersion,
          speaking: false,
          muted: false,
          me: false
        }))
    overlay.sendVoice({
      title: current.chat.title,
      kind: current.chat.kind,
      people: [
        {
          id: me.id,
          displayName: me.displayName,
          avatarVersion: me.avatarVersion,
          speaking: !!local?.isSpeaking,
          muted: connected && !local?.isMicrophoneEnabled,
          me: true
        },
        ...others
      ],
      micOn: !!local?.isMicrophoneEnabled,
      sharing: !!local?.isScreenShareEnabled,
      connected
    })
  }, [current, room, tick, me])
  useEffect(() => {
    const overlay = window.glofly.overlay
    if (!overlay) return
    return overlay.onCommand((c) => {
      const calls = latest.current
      if (c.cmd === 'mute') {
        if (calls.current) calls.toggleMic()
      } else if (c.cmd === 'leave') calls.hangUp()
      else if (c.cmd === 'answer') void calls.answer(false)
      else if (c.cmd === 'decline') void calls.decline()
      else if (c.cmd === 'share-game') void calls.shareScreen(c.sourceId, true)
    })
  }, [])

  return (
    <CallsContext.Provider value={value}>
      {children}
      {/* Their voices play from here, whichever chat is open. */}
      <div ref={audioRoot} hidden />
      {incoming && (
        <IncomingCall
          info={incoming}
          busy={current !== null}
          onAnswer={(video) => void answer(video)}
          onDecline={(message) => void decline(message)}
        />
      )}
    </CallsContext.Provider>
  )
}
