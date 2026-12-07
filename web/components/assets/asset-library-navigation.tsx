'use client'

import { StudioNavigationLink } from '@/components/studio-navigation-link'
import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { personalPromptLibraryUrl } from '@/lib/studio-navigation'
import layout from './library-layout.module.css'

const assetViews = [
  ['images', '生成作品', '/assets'],
  ['uploads', '我的素材', '/assets?view=uploads'],
  ['tasks', '创作记录', '/assets?view=tasks'],
  ['prompts', '我的提示词', personalPromptLibraryUrl()],
] as const

export type AssetLibraryView = (typeof assetViews)[number][0]

export function AssetLibraryTabs({ view }: { view: AssetLibraryView }) {
  return (
    <nav className={`${layout.segments} ${layout.assetTabs}`} aria-label="资产库视图">
      {assetViews.map(([id, label, href]) => (
        <StudioNavigationLink
          key={id}
          href={href}
          scroll={false}
          aria-current={view === id ? 'page' : undefined}
        >
          {label}
        </StudioNavigationLink>
      ))}
    </nav>
  )
}

export const AssetLibrarySlots = createContext<{
  toolbar: HTMLDivElement | null
  header: HTMLDivElement | null
}>({ toolbar: null, header: null })

export function AssetLibraryActions({
  children,
  header = false,
}: {
  children: ReactNode
  header?: boolean
}) {
  const slots = useContext(AssetLibrarySlots)
  const container = header ? slots.header : slots.toolbar
  return container ? createPortal(children, container) : null
}
