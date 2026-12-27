import { useCallback, useEffect, useState } from 'react'
import type { Paused, RegisterRequest, SignedInUser, UpdateRequired } from '../../preload/api-types'
import LoginScreen, { type LoginDetails, type LoginProblem } from './screens/LoginScreen'
import RegisterScreen, { type RegisterPhoto } from './screens/RegisterScreen'
import MainScreen from './screens/MainScreen'
import FireflyTakeoff from './components/FireflyTakeoff'
import UpdateRequiredScreen from './components/UpdateRequired'
import PausedScreen from './components/Paused'
import { playSound, playSoundToEnd } from './lib/sounds'
import { isWeb } from './lib/platform'
import { markWhatsNewSeen } from './lib/whatsNew'
import { startWelcomeFlow } from './lib/welcome'
import { DemoSwitch, demoStartedFrom, takeDemoParam } from './components/DemoBar'
import {
  noteJoinedWith,
  peekDeepLink,
  pushDeepLink,
  startDeepLinks,
  takeDeepLink,
  useDeepLinks
} from './lib/deepLink'

type AuthScreen = 'login' | 'register'

type Screen =
  | { name: 'starting' } // checking for a saved "Keep me signed in" session
  | { name: 'auth'; form: AuthScreen; notice?: string }
  | { name: 'takeoff'; form: AuthScreen; user: SignedInUser; isNew: boolean } // firefly flying over the form
  | { name: 'app'; user: SignedInUser }
  // 1.0.1 Sam's demo link opened in a browser that's already signed in
  | { name: 'demo-switch'; user: SignedInUser; code: string }

// The takeoff's welcome screen is fully visible at about 2.5s. Hold it a moment, then open the app.
const TAKEOFF_MS = 3200

export default function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({ name: 'starting' })
  // The server needs a newer Glofly (Control → minimum app version): covers everything.
  const [updateRequired, setUpdateRequired] = useState<UpdateRequired | null>(null)
  // Glofly is paused (Glofly Control → Server): covers everything until it's back.
  const [paused, setPaused] = useState<Paused | null>(null)
  useEffect(() => {
    void window.glofly.appStatus.updateRequired().then((info) => info && setUpdateRequired(info))
    void window.glofly.appStatus.paused().then((info) => info && setPaused(info))
    return window.glofly.onEvent((event) => {
      if (event.type === 'app:update-required') {
        setUpdateRequired({
          message: event.message,
          minVersion: event.minVersion,
          downloadUrl: event.downloadUrl
        })
      }
      if (event.type === 'app:paused') setPaused({ message: event.message, since: event.since })
      // Back: start fresh (signs back in with the saved session and reconnects).
      if (event.type === 'app:resumed') window.location.reload()
    })
  }, [])

  // Quitting Glofly plays the log-off sound if you're signed in; the main
  // process waits for it (at most 2.5 s) before quitting.
  const signedIn = screen.name === 'app'
  useEffect(() => {
    return window.glofly.onEvent((event) => {
      if (event.type !== 'app:goodbye') return
      const done = (): void => window.glofly.app.goodbyeDone?.()
      if (!signedIn) return done()
      void playSoundToEnd('logout').finally(done)
    })
  }, [signedIn])

  // glofly:// links and chat.glofly.app/?friend=<code> (a friend's invite link).
  useEffect(() => startDeepLinks(), [])
  // Signed out with a friend's invite link waiting: sign-up (the link makes you friends), and
  // the code goes with it. Signed in, MainScreen asks "Add Chip as a friend?".
  const [friendCode, setFriendCode] = useState<string | null>(null)
  // The same for a Campfire invite: sign up (or log in), then a seat at the table. `auto`: they
  // signed up from it, so nothing more to ask.
  const [tableInvite, setTableInvite] = useState<{ code: string; auto: boolean } | null>(null)
  const screenName = screen.name
  const onLink = useCallback(() => {
    const link = peekDeepLink()
    if (!link || screenName === 'app' || screenName === 'starting') return
    if (link.kind !== 'friend' && link.kind !== 'table') return
    takeDeepLink()
    if (link.kind === 'friend') setFriendCode(link.code)
    else setTableInvite({ code: link.code, auto: false })
    const form = link.kind === 'table' && link.login ? 'login' : 'register'
    setScreen((s) => (s.name === 'auth' ? { name: 'auth', form } : s))
  }, [screenName])
  useDeepLinks(onLink)
  // Logged in instead of signing up: the app asks "Add Chip as a friend?" with the same link.
  useEffect(() => {
    if (screenName !== 'app' || !friendCode) return
    pushDeepLink({ kind: 'friend', code: friendCode })
    setFriendCode(null)
  }, [screenName, friendCode])
  useEffect(() => {
    if (screenName !== 'app' || !tableInvite) return
    pushDeepLink({ kind: 'table', ...tableInvite })
    setTableInvite(null)
  }, [screenName, tableInvite])

  // On launch, try the saved session. If it's valid, go straight into the app.
  useEffect(() => {
    let cancelled = false
    // 1.0.1 Try the demo (browser only): ?demo=start from glofly.app, or ?demo=<code> (Sam).
    const demo = isWeb && window.glofly.auth.demoStart ? takeDemoParam() : null
    window.glofly.auth
      .restore()
      .catch(() => null) // (never stuck on the blank starting screen)
      .then(async (user) => {
        if (cancelled) return
        if (demo && demo !== 'start' && user && !(user.demo && user.displayName === 'Sam')) {
          setScreen({ name: 'demo-switch', user, code: demo })
          return
        }
        if (demo && !user) {
          const r = demo === 'start' ? await startDemo() : await joinDemo(demo)
          if (cancelled) return
          if (r) setScreen({ name: 'auth', form: 'login', notice: r })
          return
        }
        const link = user ? null : peekDeepLink()
        const signUp = link?.kind === 'friend' || (link?.kind === 'table' && !link.login)
        // Opening Glofly signed in plays the login sound too (after the launch
        // updater, which runs before this window exists). Not when it starts hidden in the tray
        // with the computer, and not in a browser (every page load would chime).
        if (user && !isWeb && !window.glofly.app.launchedHidden) playSound('login')
        setScreen(
          user ? { name: 'app', user } : { name: 'auth', form: signUp ? 'register' : 'login' }
        )
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Match the window buttons to whichever screen is showing.
  const theme = screen.name === 'app' ? 'app' : 'login'
  useEffect(() => {
    window.glofly.window.setTheme(theme)
  }, [theme])

  // After the takeoff, open the app.
  useEffect(() => {
    if (screen.name !== 'takeoff') return
    const timer = setTimeout(() => {
      playSound('login')
      setScreen({ name: 'app', user: screen.user })
    }, TAKEOFF_MS)
    return () => clearTimeout(timer)
  }, [screen])

  async function handleLogin(details: LoginDetails): Promise<LoginProblem | null> {
    const result = await window.glofly.auth.login(details)
    if (!result.ok) {
      if (result.reason === 'two_step') return { twoStep: result.twoStep }
      return result.reason === 'deletion_scheduled' && 'deleteAfter' in result && result.deleteAfter
        ? { deleteAfter: result.deleteAfter }
        : { message: result.message }
    }
    setScreen({ name: 'takeoff', form: 'login', user: result.user, isNew: false })
    return null
  }

  // 1.0.1 Try the demo (browser only): signs in as Riley in a new demo world. Null, or what went wrong.
  async function startDemo(): Promise<string | null> {
    const result = await window.glofly.auth.demoStart?.(demoStartedFrom())
    if (!result) return null
    if (!result.ok) return result.message
    setScreen({ name: 'takeoff', form: 'login', user: result.user, isNew: false })
    return null
  }
  // Sam's link: signs this browser in as Sam.
  async function joinDemo(code: string): Promise<string | null> {
    const result = await window.glofly.auth.demoJoin?.(code)
    if (!result) return null
    if (!result.ok) return result.message
    setScreen({ name: 'takeoff', form: 'login', user: result.user, isNew: false })
    return null
  }

  // Signed in with a two-step code or a QR code.
  const handleSignedIn = useCallback(
    (user: SignedInUser) => setScreen({ name: 'takeoff', form: 'login', user, isNew: false }),
    []
  )

  async function handleRegister(
    request: RegisterRequest,
    photo: RegisterPhoto | null
  ): Promise<{ fields: Record<string, string>; message?: string } | null> {
    const result = await window.glofly.auth.register(
      friendCode ? { ...request, friendLink: friendCode } : request
    )
    if (!result.ok) return { fields: result.fields, message: result.message }
    // Signed up from a friend's invite link: "You and Chip are friends now!" once inside.
    if (friendCode) {
      setFriendCode(null)
      noteJoinedWith(result.linkedFriend ?? null)
    }
    // The welcome flow shows once the app opens (photo, look, friends).
    // Someone invited to a Campfire table goes to their seat instead.
    if (tableInvite) {
      setTableInvite({ ...tableInvite, auto: true })
      markWhatsNewSeen()
    } else startWelcomeFlow(result.user.id)
    setScreen({ name: 'takeoff', form: 'register', user: result.user, isNew: true })
    // The photo picked on the Register screen goes up while the firefly flies. If it doesn't
    // make it, the account is fine: they can add a photo later in Edit profile.
    if (photo) {
      void window.glofly.profile.setPhoto(photo.data, photo.type).then((uploaded) => {
        if (!uploaded.ok) return
        const { avatarVersion } = uploaded.data
        setScreen((s) =>
          (s.name === 'takeoff' || s.name === 'app') && s.user.id === result.user.id
            ? { ...s, user: { ...s.user, avatarVersion } }
            : s
        )
      })
    }
    return null
  }

  async function handleLogout(): Promise<void> {
    playSound('logout')
    try {
      await window.glofly.auth.logout()
    } finally {
      setScreen({ name: 'auth', form: 'login' })
    }
  }

  // 1.0.2: "Make your own account" from a demo: out of the demo, onto the sign-up form (which
  // remembers the demo for Control → Insights; web/src/bridge/auth.ts).
  async function handleMakeAccount(world: string | null): Promise<void> {
    try {
      if (world) sessionStorage.setItem('glofly.fromDemo', world)
    } catch {
      // storage off: the account is made all the same
    }
    try {
      await window.glofly.auth.logout()
    } finally {
      setScreen({ name: 'auth', form: 'register' })
    }
  }

  // The server ended the session (it expired, or was signed out elsewhere).
  const handleSessionExpired = useCallback(() => setScreen({ name: 'auth', form: 'login' }), [])

  // Deleted from Settings → Account: this device is already signed out.
  const handleAccountDeleted = useCallback((deleteAfter: string) => {
    const date = new Date(deleteAfter).toLocaleDateString(undefined, {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    })
    setScreen({
      name: 'auth',
      form: 'login',
      notice: `Your account will be deleted on ${date}. Log in before then if you change your mind.`
    })
  }, [])

  // Your name or photo changed: update it everywhere.
  const handleUserChange = useCallback(
    (changes: Pick<SignedInUser, 'displayName' | 'avatarVersion'>) =>
      setScreen((s) => (s.name === 'app' ? { ...s, user: { ...s.user, ...changes } } : s)),
    []
  )

  const showForm = (form: AuthScreen) => () => setScreen({ name: 'auth', form })

  if (updateRequired) return <UpdateRequiredScreen info={updateRequired} />
  if (paused) return <PausedScreen info={paused} />

  switch (screen.name) {
    case 'starting':
      return <div className="starting" aria-busy="true" />
    case 'auth':
    case 'takeoff': {
      // Same tree either way, so the form stays put underneath the firefly.
      const flying = screen.name === 'takeoff'
      return (
        <>
          {screen.form === 'login' ? (
            <LoginScreen
              onLogin={handleLogin}
              onTryDemo={isWeb && window.glofly.auth.demoStart ? startDemo : undefined}
              onCreateAccount={showForm('register')}
              onSignedIn={handleSignedIn}
              busy={flying}
              notice={screen.name === 'auth' ? screen.notice : null}
            />
          ) : (
            <RegisterScreen
              onRegister={handleRegister}
              onLogin={showForm('login')}
              busy={flying}
              friendCode={friendCode}
              tableCode={tableInvite?.code}
            />
          )}
          {flying && (
            <FireflyTakeoff
              title={
                screen.isNew
                  ? `Welcome to Glofly, ${screen.user.displayName}`
                  : screen.user.demo
                    ? `Welcome, ${screen.user.displayName}`
                    : `Welcome back, ${screen.user.displayName}`
              }
              status={screen.isNew ? 'Getting things ready' : 'Loading your chats'}
            />
          )}
        </>
      )
    }
    case 'demo-switch':
      return (
        <DemoSwitch
          user={screen.user}
          onStay={() => setScreen({ name: 'app', user: screen.user })}
          onSwitch={async () => {
            await window.glofly.auth.logout().catch(() => undefined)
            const problem = await joinDemo(screen.code)
            if (problem) setScreen({ name: 'auth', form: 'login', notice: problem })
            return null
          }}
        />
      )
    case 'app':
      return (
        <MainScreen
          user={screen.user}
          onLogout={handleLogout}
          onMakeAccount={(world) => void handleMakeAccount(world)}
          onSessionExpired={handleSessionExpired}
          onAccountDeleted={handleAccountDeleted}
          onUserChange={handleUserChange}
        />
      )
  }
}
