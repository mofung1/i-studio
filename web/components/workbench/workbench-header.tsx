'use client'

import type { ReactNode } from 'react'
import { ThemeToggle } from '@/components/theme-toggle'

import { History, SlidersHorizontal, ListFilter } from 'lucide-react'
import Link from 'next/link'

import { AccountMenu } from '@/components/account-menu'
import type { CommerceTaskType } from '@/lib/contracts'

import { taskMeta, type WorkbenchMode } from './shared'
import { workbenchPanelIds, type WorkbenchMobileView } from './use-workbench-mobile-view'

export interface WorkbenchHeaderProps {
  collectionTools?: ReactNode
  mode: WorkbenchMode
  task: CommerceTaskType
  projectId?: string | null
  panelOpen: boolean
  jumpToSettings?: boolean
  mobileView?: {
    view: WorkbenchMobileView
    resultLabel: string
    onChange?: (view: WorkbenchMobileView, focusPanel?: boolean) => void
  }
  onShowDetails?: () => void
  historyOpen?: boolean
  onToggleHistory?: () => void
  onTogglePanel?: () => void
  contentOnly?: boolean
}

/** 当前创作上下文与画布辅助操作。 */
export function WorkbenchHeader({
  collectionTools,
  mode,
  task,
  projectId,
  panelOpen,
  jumpToSettings = false,
  mobileView,
  historyOpen = false,
  onShowDetails,
  onToggleHistory,
  onTogglePanel,
  contentOnly = false,
}: WorkbenchHeaderProps) {
  const content = (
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
        {mode === 'commerce' ? (
          <>
            <span className="studio-commerce-crumb">电商工具</span>
            <span className="studio-commerce-crumb" aria-hidden="true">
              /
            </span>
            <strong>{taskMeta[task].title}</strong>
          </>
        ) : (
          <strong>AI 生图</strong>
        )}
      </div>

      <div className="workbench-nav-actions">
        {collectionTools}
        <button
          type="button"
          className="studio-secondary header-details"
          aria-label="参数详情"
          title="参数详情"
          disabled={!onShowDetails}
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
          disabled={!onToggleHistory}
          onClick={onToggleHistory}
        >
          <History size={16} />
          历史记录
        </button>
        {jumpToSettings ? (
          <a
            className="panel-toggle"
            href={`#${workbenchPanelIds.create}`}
            onClick={(event) => {
              if (
                !mobileView?.onChange ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey
              )
                return
              event.preventDefault()
              mobileView.onChange('create', true)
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
            disabled={!onTogglePanel}
            onClick={onTogglePanel}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            创作设置
          </button>
        )}
        <ThemeToggle />
        <AccountMenu showBalance />
      </div>
      {mobileView && (
        <div
          className="workbench-view-switch"
          role="group"
          aria-label={mode === 'commerce' ? '电商工作区视图' : 'AI 生图工作区视图'}
        >
          <button
            type="button"
            aria-controls={workbenchPanelIds.create}
            aria-pressed={mobileView.view === 'create'}
            disabled={!mobileView.onChange}
            onClick={() => mobileView.onChange?.('create')}
          >
            创作设置
          </button>
          <button
            type="button"
            aria-controls={workbenchPanelIds.results}
            aria-pressed={mobileView.view === 'results'}
            disabled={!mobileView.onChange}
            onClick={() => mobileView.onChange?.('results')}
          >
            {mobileView.resultLabel}
          </button>
        </div>
      )}
    </>
  )
  return contentOnly ? content : <header className="workbench-nav">{content}</header>
}
