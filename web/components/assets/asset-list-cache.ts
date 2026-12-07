import { createContext } from 'react'
import { getAccessToken } from '@/lib/api'
import type { LibraryAsset } from '@/lib/library'
import type { PersonalPrompt } from '@/lib/personal-prompts'
import type { HistoryTask } from '../workbench/use-task-history'

interface ListPage {
  total: number
  nextCursor: string
}

export interface AssetListPage extends ListPage {
  assets?: LibraryAsset[]
  tasks?: HistoryTask[]
}

export interface PromptListPage extends ListPage {
  items: PersonalPrompt[]
  categories: string[]
}

const reuseWindowMs = 60_000
const maxCachedLists = 16

function createListCache<Page extends ListPage>(token: string) {
  const lists = new Map<string, { page: Page; storedAt: number }>()
  let revision = 0
  const isCurrentAccount = () => Boolean(token) && getAccessToken() === token

  return {
    get revision() {
      return revision
    },
    read(key: string) {
      if (!isCurrentAccount()) return
      const entry = lists.get(key)
      if (entry && Date.now() - entry.storedAt < reuseWindowMs) return entry.page
      lists.delete(key)
    },
    write(key: string, page: Page, requestRevision: number) {
      if (!isCurrentAccount() || revision !== requestRevision) return
      lists.delete(key)
      lists.set(key, { page, storedAt: Date.now() })
      if (lists.size > maxCachedLists) {
        const oldest = lists.keys().next().value
        if (oldest !== undefined) lists.delete(oldest)
      }
    },
    invalidate() {
      revision += 1
      lists.clear()
    },
  }
}

export function createAssetListCache(token: string) {
  return {
    assets: createListCache<AssetListPage>(token),
    prompts: createListCache<PromptListPage>(token),
  }
}

export const AssetListCacheContext = createContext<ReturnType<typeof createAssetListCache> | null>(
  null,
)
