import type { ReactNode } from 'react'
import { PixelRatio, Platform } from 'react-native'
import Svg from 'react-native-svg'

// A drawing over the whole map (grid, fog, darkness, movement), in the map's own units. Phones keep
// each one as a picture of its full size in memory (a 4000 px map would be about 350 MB a layer), so
// it's drawn at most this many pixels a side and stretched back over the map.
const MOST = 2560

export function MapSvg({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  const k = Platform.OS === 'web' ? 1 : Math.min(1, MOST / (Math.max(w, h) * PixelRatio.get()))
  return (
    <Svg
      width={w * k}
      height={h * k}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      style={{ position: 'absolute', left: 0, top: 0, ...(k < 1 ? { transformOrigin: '0 0', transform: [{ scale: 1 / k }] } : {}) }}
      pointerEvents="none"
    >
      {children}
    </Svg>
  )
}
