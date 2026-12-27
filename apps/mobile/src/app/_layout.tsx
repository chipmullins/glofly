import { useEffect } from 'react'
import { Stack, usePathname } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useFonts } from 'expo-font'
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans'
import { Outfit_500Medium, Outfit_600SemiBold, Outfit_700Bold } from '@expo-google-fonts/outfit'
import * as SystemUI from 'expo-system-ui'
import { ThemeOverride, followSystemContrast, useTheme, useThemeChoice, type AccentChoice, type ContrastChoice, type ThemeChoice } from '@/ui/theme'
import { useCx } from '@/state/constellations'
import { DialogHost } from '@/ui/dialogs'
import { PhotoCropperHost } from '@/ui/PhotoCropper'
import { SheetHost } from '@/ui/sheets'
import { UpdateRequired } from '@/ui/UpdateRequired'
import { Paused } from '@/ui/Paused'
import { restoreSession, useSession } from '@/state/session'
import { prefs } from '@/lib/storage'
import { loadPhonePrefs } from '@/state/prefs'
import { setupWebRTC } from '@/calls/media'
import { lockPortrait } from '@/lib/orientation'
import { installErrorReports, noteWhere } from '@/lib/errorReports'
import { ErrorBoundary } from '@/ui/ErrorBoundary'

// Errors nothing caught are reported (Settings → Privacy can turn it off).
installErrorReports()

// LiveKit needs WebRTC's globals before anything uses it.
setupWebRTC()

void SplashScreen.preventAutoHideAsync().catch(() => {})

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_700Bold,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
  })
  const status = useSession((s) => s.status)
  const { c, dark } = useTheme()
  // Error reports say which screen was open (they all said "app" before).
  const pathname = usePathname()
  useEffect(() => noteWhere((pathname || 'app').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id')), [pathname])

  useEffect(() => {
    lockPortrait() // only the call screen turns sideways
    void prefs.get<ThemeChoice>('theme', 'system').then((t) => useThemeChoice.getState().set(t))
    void prefs.get<AccentChoice>('accent', 'orange').then((a) => useThemeChoice.getState().setAccent(a))
    void prefs.get<ContrastChoice>('contrast', 'system').then((v) => useThemeChoice.getState().setContrast(v))
    void loadPhonePrefs()
    void restoreSession()
  }, [])

  // The phone's own contrast setting, for Contrast → Match system.
  useEffect(() => followSystemContrast(), [])

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(c.bg).catch(() => {})
  }, [c.bg])

  // A font that fails to load falls back to the system font instead of keeping the splash
  // screen up for good.
  const fontsReady = fontsLoaded || !!fontError
  const ready = fontsReady && status !== 'starting'
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {})
  }, [ready])

  if (!ready) return null
  const signedIn = status === 'signedIn'
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.bg }}>
      <SafeAreaProvider>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <ErrorBoundary bg={c.bg}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }}>
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="(main)" />
            </Stack.Protected>
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
            {/* A computer's sign-in QR code (glofly://qr-login/<id>), signed in or not */}
            <Stack.Screen name="qr-login/[id]" />
            {/* A friend's invite link (glofly://i/<code>), signed in or not */}
            <Stack.Screen name="i/[code]" />
            {/* A Campfire invite (glofly://t/<code>), signed in or not */}
            <Stack.Screen name="t/[code]" />
          </Stack>
        </ErrorBoundary>
        <OverlayHosts />
        <PhotoCropperHost />
        <Paused />
        <UpdateRequired />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

/** Menus, sheets and dialogs: in the night colors while Constellations is on screen (Glofly 2.0). */
function OverlayHosts() {
  const night = useCx((s) => s.front)
  return (
    <ThemeOverride mode={night ? 'night' : null}>
      <SheetHost />
      <DialogHost />
    </ThemeOverride>
  )
}
