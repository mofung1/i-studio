'use client'

import { Clock3, SlidersHorizontal } from 'lucide-react'
import Link from 'next/link'
import { AssetImageCover } from '@/components/asset-image-cover'
import { FailureNotice } from '@/components/workbench/failure-notice'
import { historyWorkbenchUrl } from '@/components/workbench/use-workbench-handoff'
import { taskModeLabel, taskTitle, type HistoryTask } from '@/components/workbench/use-task-history'
import { formatLibraryDate } from '@/lib/library'
import { taskStatusLabel } from './task-grid'
import layout from './library-layout.module.css'
import styles from './asset-preview.module.css'

export function TaskDetails({ task }: { task: HistoryTask }) {
  return (
    <>
      {task.errorMessage && <FailureNotice message={task.errorMessage} compact />}
      <p className="library-task-prompt">
        {task.input.prompt || task.input.requirements || '未填写补充描述'}
      </p>
      <dl className="library-parameters">
        <div>
          <dt>模型</dt>
          <dd>{task.input.model || '—'}</dd>
        </div>
        <div>
          <dt>比例 / 清晰度</dt>
          <dd>
            {[task.input.aspectRatio, task.input.resolution].filter(Boolean).join(' / ') || '—'}
          </dd>
        </div>
      </dl>
    </>
  )
}

export function TaskPreviewPanel({
  task,
  onDetails,
  onOpenResult,
}: {
  task?: HistoryTask
  onDetails: (task: HistoryTask) => void
  onOpenResult: (path: string, title: string, index: number) => void
}) {
  const resultImages = task?.resultImages ?? []
  const title = task ? taskTitle(task.input) : ''
  return (
    <aside className={layout.panel} aria-labelledby="asset-task-preview-title">
      <div className={layout.panelHead}>
        <h2 id="asset-task-preview-title" className={layout.heading}>
          <span className={layout.headingIcon}>
            <Clock3 size={15} aria-hidden="true" />
          </span>
          任务详情
        </h2>
        {task && <span className="library-count">{taskStatusLabel(task)}</span>}
      </div>
      {task ? (
        <>
          <div
            key={task.id}
            className={`${layout.scroll} ${layout.detail} ${styles.libraryDetails}`}
            tabIndex={0}
            role="region"
            aria-label="任务配置和结果"
          >
            <h3 className={styles.title}>{title}</h3>
            <p className="library-count">
              {taskModeLabel(task.input)} / {formatLibraryDate(task.createdAt)}
              {resultImages.length > 0 && ` / 已生成 ${resultImages.length} 张`}
            </p>
            <TaskDetails task={task} />
            {resultImages.length > 0 && (
              <div className={styles.batchThumbnails} role="group" aria-label="交付图片">
                {resultImages.map((path, index) => (
                  <AssetImageCover
                    key={`${index}:${path}`}
                    path={path.replace(/\/content$/, '/thumbnail')}
                    alt={`生成结果 ${index + 1}`}
                    onOpen={() => onOpenResult(path, title, index + 1)}
                  />
                ))}
              </div>
            )}
          </div>
          <div className={layout.actions}>
            <button type="button" className="studio-secondary" onClick={() => onDetails(task)}>
              <SlidersHorizontal size={15} aria-hidden="true" />
              查看配置
            </button>
            <Link
              className={`studio-primary ${layout.primaryAction}`}
              href={historyWorkbenchUrl(task)}
            >
              继续创作
            </Link>
          </div>
        </>
      ) : (
        <div className={layout.empty}>
          <Clock3 size={24} aria-hidden="true" />
          <p>选中一条任务，查看配置和已生成的图片。</p>
        </div>
      )}
    </aside>
  )
}
