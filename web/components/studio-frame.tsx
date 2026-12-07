'use client'

import { Plus } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react'

import { studioCommerceTask, studioToolUrl } from '@/lib/studio-navigation'
import { AccountMenu } from './account-menu'
import { ThemeToggle } from './theme-toggle'
import { CommerceToolStrip } from './workbench/commerce-tool-strip'
import { WorkbenchHeader, type WorkbenchHeaderProps } from './workbench/workbench-header'
import {
  WorkbenchRail,
  type StudioSection,
  type WorkbenchRailProps,
} from './workbench/workbench-rail'
import type { ConfigSide } from './workbench/shared'
import { workbenchPanelIds } from './workbench/use-workbench-mobile-view'

interface PageChrome {
  kind: 'page'
  section: StudioSection
  title: string
  subtitle?: string
  actions?: ReactNode
  projectId?: string | null
}

type WorkbenchChrome = WorkbenchHeaderProps &
  Pick<WorkbenchRailProps, 'onChangeMode' | 'onChangeTask' | 'onNewCreation'> & {
    kind: 'workbench'
    side?: ConfigSide
    collapsed?: boolean
    sheetOpen?: boolean
    recipeId?: string
  }

type StudioChrome = PageChrome | WorkbenchChrome
const StudioChromeContext = createContext<((chrome: StudioChrome) => () => void) | null>(null)

// A page publishes its actions before paint. The frame and its navigation keep their DOM and focus.
export function useStudioChrome(chrome: StudioChrome) {
  const publish = useContext(StudioChromeContext)
  useLayoutEffect(() => publish?.(chrome), [chrome, publish])
  return Boolean(publish)
}

const pages: Partial<Record<string, Pick<PageChrome, 'section' | 'title'>>> = {
  assets: { section: 'assets', title: '我的资产' },
  canvas: { section: 'canvas', title: '智能画布' },
  inspire: { section: 'inspire', title: '灵感库' },
  inspiration: { section: 'inspire', title: '灵感库' },
  products: { section: 'products', title: '商品档案' },
  account: { section: 'settings', title: '个人中心' },
}

export function StudioRouteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? ''
  const [, section = ''] = pathname.split('/')
  const workbench = section === 'studio' || section === 'workbench'
  const page = Object.hasOwn(pages, section) ? pages[section] : undefined
  if (!workbench && !page) return children
  const initialPage: PageChrome | undefined = page && {
    ...page,
    kind: 'page',
    title: pathname === '/inspire/submissions' ? '我的投稿' : page.title,
    actions: false,
  }
  return (
    <Suspense fallback={children}>
      <ManagedStudioFrame pathname={pathname} initialPage={initialPage}>
        {children}
      </ManagedStudioFrame>
    </Suspense>
  )
}

function ManagedStudioFrame({
  pathname,
  initialPage,
  children,
}: {
  pathname: string
  initialPage?: PageChrome
  children: ReactNode
}) {
  const query = useSearchParams()
  const [registration, setRegistration] = useState<{ pathname: string; chrome: StudioChrome }>()
  const publish = useCallback(
    (chrome: StudioChrome) => {
      const next = { pathname, chrome }
      setRegistration(next)
      return () => setRegistration((previous) => (previous === next ? undefined : previous))
    },
    [pathname],
  )
  const mode = query.get('mode') === 'commerce' ? 'commerce' : 'general'
  const initialChrome: StudioChrome = initialPage ?? {
    kind: 'workbench',
    mode,
    task: studioCommerceTask(query.get('task')),
    projectId: query.get('projectId'),
    panelOpen: true,
    mobileView: { view: 'create', resultLabel: mode === 'commerce' ? '效果示例' : '生成结果' },
  }
  const chrome = registration?.pathname === pathname ? registration.chrome : initialChrome
  return (
    <StudioChromeContext.Provider value={publish}>
      <StudioFrame chrome={chrome}>{children}</StudioFrame>
    </StudioChromeContext.Provider>
  )
}

export function WorkbenchFrame({
  children,
  ...props
}: Omit<WorkbenchChrome, 'kind'> & { children: ReactNode }) {
  const chrome = { ...props, kind: 'workbench' } as const
  const managed = useStudioChrome(chrome)
  return managed ? children : <StudioFrame chrome={chrome}>{children}</StudioFrame>
}

export function StudioFrame({ chrome, children }: { chrome: StudioChrome; children: ReactNode }) {
  const workbench = chrome.kind === 'workbench' ? chrome : undefined
  const section = chrome.kind === 'page' ? chrome.section : chrome.mode
  const mobileView = workbench?.mobileView?.view ?? 'create'
  const frameClass = workbench
    ? `workbench-shell floating-workbench mode-${workbench.mode} config-${workbench.side ?? 'left'}${workbench.sheetOpen ? ' panel-open' : ''}${workbench.collapsed ? ' creator-config-collapsed' : ''}`
    : 'studio-shell'
  return (
    <div className={workbench && 'workbench-page'} role={workbench ? 'main' : undefined}>
      <div
        className={frameClass}
        data-mobile-view={workbench && mobileView}
        data-commerce-recipe={workbench?.recipeId}
      >
        <a
          className="skip-link"
          href={workbench ? `#${workbenchPanelIds[mobileView]}` : '#studio-main'}
        >
          跳至主要内容
        </a>
        <WorkbenchRail
          section={section}
          projectId={chrome.projectId}
          onChangeMode={workbench?.onChangeMode}
          onChangeTask={workbench?.onChangeTask}
          onNewCreation={workbench?.onNewCreation}
        />
        <header className={workbench ? 'workbench-nav' : 'studio-topbar'}>
          {chrome.kind === 'workbench' ? (
            <WorkbenchHeader {...chrome} contentOnly />
          ) : (
            <PageHeader {...chrome} />
          )}
        </header>
        {workbench?.mode === 'commerce' && (
          <CommerceToolStrip task={workbench.task} onChangeTask={workbench.onChangeTask} />
        )}
        {children}
      </div>
    </div>
  )
}

function PageHeader({ section, title, subtitle, projectId, actions }: PageChrome) {
  return (
    <>
      <div className="studio-breadcrumb">
        {projectId && (
          <>
            <Link
              href={`/assets?${new URLSearchParams({ project: projectId })}`}
              aria-label="查看当前项目的素材与作品"
            >
              当前项目
            </Link>
            <span>/</span>
          </>
        )}
        <strong>{title}</strong>
        {subtitle && (
          <>
            <span>/</span>
            <span>{subtitle}</span>
          </>
        )}
      </div>
      <div className="studio-topbar-actions">
        {actions ??
          (section !== 'commerce' && section !== 'inspire' ? (
            <Link
              className="studio-primary"
              href={studioToolUrl(
                'general',
                undefined,
                projectId ? new URLSearchParams({ projectId }) : undefined,
              )}
            >
              <Plus size={16} />
              开始创作
            </Link>
          ) : null)}
        <ThemeToggle />
        <AccountMenu showBalance />
      </div>
    </>
  )
}
