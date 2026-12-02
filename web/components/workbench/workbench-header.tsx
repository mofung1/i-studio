'use client'

import type { ReactNode } from 'react'
import { ThemeToggle } from '@/components/theme-toggle'

import { History, SlidersHorizontal, ListFilter } from 'lucide-react'
import Link from 'next/link'

import { AccountMenu } from '@/components/account-menu'
import type { CommerceTaskType } from '@/lib/contracts'

import { taskMeta, type WorkbenchMode } from './shared'
import { commercePanelIds, type CommerceMobileView } from './use-commerce-mobile-view'

interface WorkbenchHeaderProps {
  collectionTools?: ReactNode
  mode: WorkbenchMode
  task: CommerceTaskType
  projectId?: string | null
  panelOpen: boolean
  jumpToSettings?: boolean
  commerceView?: {
    view: CommerceMobileView
    resultLabel: string
    onChange: (view: CommerceMobileView, focusPanel?: boolean) => void
  }
  onShowDetails: () => void
  historyOpen: boolean
  onToggleHistory: () => void
  onTogglePanel: () => void
}

/** 当前创作上下文与画布辅助操作。 */
export function WorkbenchHeader({
  collectionTools,
  mode,
  task,
  projectId,
  panelOpen,
  jumpToSettings = false,
  commerceView,
  historyOpen,
  onShowDetails,
  onToggleHistory,
  onTogglePanel,
}: WorkbenchHeaderProps) {
  return (
    <header className="workbench-nav">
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
        {mode === 'commerce' ? (
          <>
            <span className="studio-commerce-crumb">电商工具</span>
            <span className="studio-commerce-crumb" aria-hidden="true">
              /
            </span>
            <strong>{taskMeta[task].title}</strong>
          </>
        ) : (
          <>
            <strong>生图工作区</strong>
          </>
        )}
      </div>

      <div className="workbench-nav-actions">
        {collectionTools}
        <button
          type="button"
          className="studio-secondary header-details"
          aria-label="参数详情"
          title="参数详情"
          onClick={onShowDetails}
        >
          <ListFilter size={16} />
          参数详情
        </button>
        <button
          type="button"
          className={`studio-secondary history-top-trigger ${historyOpen ? 'is-active' : ''}`}
          aria-label="历史记录"
          title="历史记录"
          aria-expanded={historyOpen}
          onClick={onToggleHistory}
        >
          <History size={16} />
          历史记录
        </button>
        {jumpToSettings ? (
          <a
            className="panel-toggle"
            href={`#${commercePanelIds.create}`}
            onClick={(event) => {
              if (!commerceView || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
                return
              event.preventDefault()
              commerceView.onChange('create', true)
            }}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            跳到创作设置
          </a>
        ) : (
          <button
            type="button"
            className="panel-toggle"
            aria-label="创作设置"
            title={panelOpen ? '收起创作设置' : '展开创作设置'}
            aria-controls="creation-settings"
            aria-expanded={panelOpen}
            onClick={onTogglePanel}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            创作设置
          </button>
        )}
        <ThemeToggle />
        <AccountMenu />
      </div>
      {commerceView && (
        <div className="commerce-view-switch" role="group" aria-label="电商工作区视图">
          <button
            type="button"
            aria-controls={commercePanelIds.create}
            aria-pressed={commerceView.view === 'create'}
            onClick={() => commerceView.onChange('create')}
          >
            创作
          </button>
          <button
            type="button"
            aria-controls={commercePanelIds.results}
            aria-pressed={commerceView.view === 'results'}
            onClick={() => commerceView.onChange('results')}
          >
            {commerceView.resultLabel}
          </button>
        </div>
      )}
    </header>
  )
}
