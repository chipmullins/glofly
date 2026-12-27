import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import type { TableInviteForMe } from '@glofly/shared'
import { Icon } from '@/ui/icons'
import { Text } from '@/ui/kit'
import { campfireApi } from './api'
import { useFire } from './lib'
import { FireButton } from './ui'

/** A Campfire invite link in a chat, as a card. Looked up once every few minutes. */
const cache = new Map<string, { at: number; result: ReturnType<typeof campfireApi.lookUpInvite> }>()

export function TableInviteCard({ code }: { code: string }) {
  const fire = useFire()
  const [p, setP] = useState<TableInviteForMe | 'dead' | null>(null)
  useEffect(() => {
    let live = true
    let hit = cache.get(code)
    if (!hit || Date.now() - hit.at > 5 * 60_000) cache.set(code, (hit = { at: Date.now(), result: campfireApi.lookUpInvite(code) }))
    // Only a dead link says so; anything else leaves just the link.
    void hit.result.then((r) => live && setP(r.ok ? r.data : r.error === 'not_found' ? 'dead' : null))
    return () => {
      live = false
    }
  }, [code])
  if (!p) return null
  return (
    <View style={{ width: 280, marginTop: 8, borderRadius: 16, padding: 12, backgroundColor: fire.panel, borderWidth: 1, borderColor: fire.line, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name="campfire" size={24} color={fire.amber} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text size={12} style={{ color: fire.muted }}>
          {p === 'dead' ? 'Campfire invite' : 'Come play'}
        </Text>
        <Text weight="bold" numberOfLines={2} style={{ color: fire.ink }}>
          {p === 'dead' ? 'This invite has ended.' : p.name}
        </Text>
      </View>
      {p === 'dead' ? null : (
        <FireButton
          label={p.already ? 'Open' : 'Join'}
          kind="primary"
          size={13}
          a11y={`${p.already ? 'Open' : 'Join'} ${p.name}`}
          onPress={() => {
            cache.delete(code)
            router.push({ pathname: '/t/[code]', params: { code } })
          }}
        />
      )}
    </View>
  )
}
