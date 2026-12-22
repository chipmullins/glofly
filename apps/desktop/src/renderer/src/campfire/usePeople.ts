import { useCallback, useEffect, useState } from 'react'
import type { PublicUser } from '@glofly/shared/types'
import { cf } from './api'
import { useCf } from './ctx'

type Person = { user: PublicUser; characters: string[] }
export type TablePeople = {
  people: (Person & { role: 'gm' | 'player'; here: boolean; removable: boolean })[]
  removed: (Person & { removedAt: string; removedBy: string | null })[]
}

/** Everyone with a place at this table, kept current while it's showing (game masters). */
export function usePeople(): { list: TablePeople | null; reload: () => void } {
  const { t, isGm } = useCf()
  const [list, setList] = useState<TablePeople | null>(null)
  const id = t.campaign.id
  const reload = useCallback(() => {
    if (isGm)
      void cf
        .get<TablePeople>(`/campfire/campaigns/${id}/people`)
        .then((r) => r.ok && setList(r.data))
  }, [id, isGm])
  // Someone joined, left or was removed.
  useEffect(reload, [reload, t.members, t.present])
  return { list, reload }
}
