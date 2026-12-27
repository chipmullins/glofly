import { useCallback, useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TABLE_INVITE_DEAD, TABLE_INVITE_PATTERN, type TableInviteForMe, type TableInviteJoined, type TableInvitePreview } from '@glofly/shared'
import { campfireApi } from '@/campfire/api'
import { takeWaitingInvite, waitWithInvite } from '@/campfire/invite'
import { useFire } from '@/campfire/lib'
import { FireButton } from '@/campfire/ui'
import { useSession } from '@/state/session'
import { ThemeOverride } from '@/ui/theme'
import { Icon } from '@/ui/icons'
import { Spinner, Text } from '@/ui/kit'

// A Campfire invite opened on this phone (glofly://t/<code> from "Open in the app" on
// glofly.app/t/<code>, or its card in a chat): "Chip saved you a seat". Signed out: sign up or log
// in first, and it comes back by itself (campfire/invite.ts).

type State =
  | { kind: 'loading' }
  | { kind: 'signedOut'; p: TableInvitePreview }
  | { kind: 'ask'; p: TableInviteForMe }
  | { kind: 'busy' }
  | { kind: 'done'; r: TableInviteJoined }
  | { kind: 'gone'; message: string }

export default function TableInviteRoute() {
  const { code, auto } = useLocalSearchParams<{ code: string; auto?: string }>()
  return (
    <ThemeOverride mode="night">
      <Seat code={String(code ?? '')} auto={auto === '1'} />
    </ThemeOverride>
  )
}

const close = () => (router.canGoBack() ? router.back() : router.replace('/'))
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function Seat({ code, auto }: { code: string; auto: boolean }) {
  const fire = useFire()
  const insets = useSafeAreaInsets()
  const signedIn = useSession((s) => s.status === 'signedIn')
  const [state, setState] = useState<State>({ kind: 'loading' })
  const join = useCallback(async () => {
    setState({ kind: 'busy' })
    const r = await campfireApi.joinInvite(code)
    setState(r.ok ? { kind: 'done', r: r.data } : { kind: 'gone', message: r.message })
  }, [code])
  const asked = useRef<string | null>(null)
  useEffect(() => {
    const key = `${code}:${signedIn}`
    if (asked.current === key) return
    asked.current = key
    if (!TABLE_INVITE_PATTERN.test(code)) return setState({ kind: 'gone', message: TABLE_INVITE_DEAD })
    if (!signedIn) {
      void campfireApi.inviteInfo(code).then((r) => setState(r.ok ? { kind: 'signedOut', p: r.data } : { kind: 'gone', message: r.message || TABLE_INVITE_DEAD }))
      return
    }
    // Back from signing up: they've said yes already.
    const yes = takeWaitingInvite(code)?.auto || auto
    void campfireApi.lookUpInvite(code).then((r) => {
      if (!r.ok) setState({ kind: 'gone', message: r.message })
      else if ((yes && !r.data.mine) || r.data.already) void join()
      else setState({ kind: 'ask', p: r.data })
    })
  }, [code, signedIn, auto, join])

  const title = (t: string) => (
    <Text accessibilityRole="header" style={{ fontFamily: 'Outfit_700Bold', fontSize: 30, lineHeight: 35, color: fire.ink, textAlign: 'center' }}>
      {t}
    </Text>
  )
  const line = (t: string, strong = false) => (
    <Text size={strong ? 16 : 14} style={{ color: strong ? fire.ink : fire.muted, textAlign: 'center', lineHeight: strong ? 23 : 20 }}>
      {t}
    </Text>
  )
  const about = (p: TableInvitePreview) => (
    <>
      {line(`${p.by.displayName} saved you a seat`, true)}
      {title(p.name)}
      {p.pitch ? line(p.pitch, true) : null}
      {line(`5e, ${p.rules} rules · ${p.people} at the table${p.nextSession ? `\nNext session ${when(p.nextSession)}` : ''}`)}
    </>
  )
  const out = (to: '/register' | '/login') => {
    waitWithInvite(code)
    if (to === '/register') router.push(to)
    else router.replace(to)
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: fire.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 14, paddingHorizontal: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, maxWidth: 520, width: '100%', alignSelf: 'center' }}>
      <View style={{ alignSelf: 'center', width: 88, height: 88, borderRadius: 30, backgroundColor: fire.amberSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
        <Icon name="campfire" size={44} color={fire.amber} />
      </View>
      {state.kind === 'loading' || state.kind === 'busy' ? (
        <View style={{ alignItems: 'center', gap: 14 }}>
          <Spinner />
          {line(state.kind === 'busy' ? 'Pulling up a log for you…' : 'Opening the invite…')}
        </View>
      ) : state.kind === 'gone' ? (
        <>
          {title('That didn’t work')}
          {line(state.message, true)}
          <FireButton label="OK" height={52} onPress={close} />
        </>
      ) : state.kind === 'signedOut' ? (
        <>
          {about(state.p)}
          <FireButton label="Sign up and join" kind="primary" height={54} style={{ marginTop: 8 }} onPress={() => out('/register')} />
          <FireButton label="I have an account" height={50} onPress={() => out('/login')} />
        </>
      ) : state.kind === 'ask' ? (
        <>
          {state.p.mine ? line('This is your invite', true) : about(state.p)}
          {state.p.mine ? title(state.p.name) : null}
          {!state.p.mine && !state.p.inConstellation
            ? line(state.p.asks ? `${state.p.constellation ?? 'Its constellation'} lets people in one by one, so this asks to join.` : state.p.constellation ? `You’ll also join the constellation ${state.p.constellation}.` : 'You’ll also join the party’s chat.')
            : null}
          <FireButton label={state.p.mine ? 'OK' : state.p.asks ? 'Ask to join' : 'Join the party'} kind="primary" height={54} style={{ marginTop: 8 }} onPress={() => (state.p.mine ? close() : void join())} />
          {state.p.mine ? null : <FireButton label="Not now" kind="quiet" onPress={close} />}
        </>
      ) : state.r.status === 'asked' ? (
        <>
          {title('You’ve asked to join')}
          {line(`Someone there will let you in. Your seat at ${state.r.campaign} is saved, and it shows up under Friends → Campfire when you’re in.`, true)}
          <FireButton label="OK" kind="primary" height={52} onPress={close} />
        </>
      ) : (
        <>
          {title(state.r.status === 'already' ? 'You’re already in' : 'You’re in')}
          {state.r.hidden
            ? line(`You joined ${state.r.place?.name}, but this table is only for some roles. Ask your game master for the role, then find it under Friends → Campfire.`, true)
            : line(state.r.place && state.r.place.name !== state.r.campaign ? `${state.r.place.name}, and a seat at ${state.r.campaign}.` : `You have a seat at ${state.r.campaign}, and you’re in the party’s chat.`, true)}
          {state.r.hidden ? null : (
            <FireButton label={state.r.status === 'already' ? 'Open the table' : 'Make your character'} kind="primary" height={54} style={{ marginTop: 8 }} onPress={() => router.replace({ pathname: '/campfire/[id]', params: { id: state.r.campaignId } })} />
          )}
          <FireButton label={state.r.hidden ? 'OK' : 'Look around first'} kind="quiet" onPress={close} />
        </>
      )}
    </ScrollView>
  )
}
