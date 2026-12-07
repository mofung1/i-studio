'use client'

import type { ReactNode } from 'react'
import { BackToTop } from './back-to-top'
import { StudioFrame, useStudioChrome } from './studio-frame'
import type { StudioSection } from './workbench/workbench-rail'

export function StudioShell({
  section,
  title,
  subtitle,
  actions,
  projectId,
  backToTop,
  children,
}: {
  section: StudioSection
  title: string
  subtitle?: string
  actions?: ReactNode
  projectId?: string | null
  backToTop?: true | string
  children: ReactNode
}) {
  const chrome = { kind: 'page', section, title, subtitle, actions, projectId } as const
  const managed = useStudioChrome(chrome)
  const content = (
    <>
      <div className="studio-content" id="studio-main" tabIndex={-1}>
        {children}
      </div>
      {backToTop && <BackToTop targetId={backToTop === true ? 'studio-main' : backToTop} />}
    </>
  )
  return managed ? content : <StudioFrame chrome={chrome}>{content}</StudioFrame>
}
