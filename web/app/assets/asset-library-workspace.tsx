'use client'

import { useMemo, useState } from 'react'
import { AccountAccess } from '@/components/account-access'
import { useAccount } from '@/components/account-provider'
import {
  AssetLibrarySlots,
  AssetLibraryTabs,
  type AssetLibraryView,
} from '@/components/assets/asset-library-navigation'
import { AssetListCacheContext, createAssetListCache } from '@/components/assets/asset-list-cache'
import layout from '@/components/assets/library-layout.module.css'
import { BackToTop } from '@/components/back-to-top'
import { PersonalPromptLibrary } from '@/components/personal-prompt-library'
import promptStyles from '@/components/personal-prompt-library.module.css'
import { StudioShell } from '@/components/studio-shell'
import { getAccessToken } from '@/lib/api'
import { personalPromptLibraryUrl } from '@/lib/studio-navigation'
import { AssetLibrary } from './asset-library'
import styles from './asset-library.module.css'

export function AssetLibraryWorkspace({
  view,
  kind = 'prompt',
}: {
  view: AssetLibraryView
  kind?: 'prompt' | 'preset'
}) {
  const { account } = useAccount()
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [header, setHeader] = useState<HTMLDivElement | null>(null)
  const slots = useMemo(() => ({ toolbar, header }), [toolbar, header])
  const token = account.authenticated ? getAccessToken() : ''
  const owner = account.user?.id ?? ''
  const cache = useMemo(() => createAssetListCache(owner ? token : ''), [token, owner])
  const prompts = view === 'prompts'
  const returnTo = prompts ? personalPromptLibraryUrl(kind) : `/assets?view=${view}`

  return (
    <StudioShell
      section={view === 'tasks' ? 'history' : 'assets'}
      title="我的资产"
      actions={
        account.authenticated && (
          <>
            <div ref={setHeader} className={layout.slot} />
            <BackToTop
              key={owner}
              targetId={prompts ? 'prompt-records' : 'asset-records'}
              className={`studio-secondary ${styles.backToTop}`}
            />
          </>
        )
      }
    >
      <main className={`${layout.page} ${prompts ? promptStyles.page : styles.page}`}>
        <div className={layout.toolbar}>
          <AssetLibraryTabs view={view} />
          <div ref={setToolbar} className={layout.slot} />
        </div>
        {account.authenticated ? (
          <AssetLibrarySlots.Provider value={slots}>
            <AssetListCacheContext.Provider value={cache} key={owner}>
              {prompts ? <PersonalPromptLibrary kind={kind} /> : <AssetLibrary view={view} />}
            </AssetListCacheContext.Provider>
          </AssetLibrarySlots.Provider>
        ) : (
          <AccountAccess
            title="登录后查看我的资产"
            description={
              prompts
                ? '登录后管理你的私有提示词和创作预设。'
                : '登录后查看生成作品、上传素材和创作记录。'
            }
            returnTo={returnTo}
          />
        )}
      </main>
    </StudioShell>
  )
}
