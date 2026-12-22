// 1.0.2 demo: Behind the scenes (components/BehindTheScenes.tsx). A few places in the app note what
// they just did with the server, with how long it took; the panel shows them next to the live
// events. Nothing is kept or sent anywhere, and nothing is noted unless the panel is open.

export type TraceLine = { id: number; at: number; kind: 'send' | 'live' | 'api'; text: string }

type Listener = (line: TraceLine) => void
const listeners = new Set<Listener>()
let next = 1

export function onTrace(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Is anyone listening (the panel is open)? Saves timing work when nobody is. */
export const tracing = (): boolean => listeners.size > 0

export function trace(kind: TraceLine['kind'], text: string): void {
  if (!listeners.size) return
  const line = { id: next++, at: Date.now(), kind, text }
  for (const l of listeners) l(line)
}
