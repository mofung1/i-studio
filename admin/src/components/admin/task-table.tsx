'use client'

import { useRef, useState } from 'react'
import { formatCredits } from '@/lib/credits'
import type { AdminTask as Task } from '@/lib/admin'
import {
  describeImageDelivery,
  generationFeatureLabel,
  generationKind,
  generationKindLabels,
  generationTaskStatus,
} from '@/lib/generation-traces'
import {
  AdminCellText,
  AdminDataTable,
  type AdminColumn,
  type AdminSortProps,
  type AdminTableToolbarProps,
} from './data-table'
import { GenerationTraceSheet } from './generation-trace-sheet'
import { AdminStatusBadge } from './status-badge'
import { Button } from './ui/button'

const billingColumns = ['reserved', 'charged', 'refunded'] as const

function hasBilling(task: Task) {
  return generationKind(task) === 'image' || billingColumns.some((id) => Boolean(task[id]))
}

function OutputSummary({ task }: { task: Task }) {
  const details = task.resultDetails
  const first = details?.[0]
  if (!details || !first) return <span className="admin-cell-secondary">暂无可交付图片</span>

  const delivery = describeImageDelivery(details.length, task.requestedCount)
  const describe = (item: NonNullable<Task['resultDetails']>[number]) =>
    `${item.width} × ${item.height} px${item.elapsedMs == null ? '' : ` · ${(item.elapsedMs / 1000).toFixed(1)} 秒`}`

  if (details.length === 1) {
    return <span className="admin-cell-secondary">{delivery} · {describe(first)}</span>
  }

  return (
    <details className="admin-cell-disclosure admin-cell-secondary">
      <summary>{delivery} · {first.width} × {first.height} px</summary>
      <ol className="admin-cell-output-list">
        {details.map((item, index) => (
          <li key={index}>{describe(item)}</li>
        ))}
      </ol>
    </details>
  )
}

export function AdminTaskTable({
  tasks,
  loading = false,
  sorting,
  onSortingChange,
  ...tableProps
}: { tasks: Task[]; loading?: boolean } & AdminSortProps & AdminTableToolbarProps) {
  const [selected, setSelected] = useState<Task | null>(null)
  const traceTrigger = useRef<HTMLButtonElement | null>(null)

  function openTrace(task: Task, trigger: HTMLButtonElement | null) {
    traceTrigger.current = trigger
    setSelected(task)
  }

  const columns: AdminColumn<Task>[] = [
    {
      id: 'createdAt',
      header: '时间 / 任务',
      size: 166,
      pin: 'left',
      sortable: true,
      cell: (task) => (
        <div className="admin-cell-stack">
          <span>{new Date(task.createdAt).toLocaleString('zh-CN')}</span>
          <div className="admin-cell-secondary">
            <AdminCellText value={task.id} previewLimit={12} />
          </div>
        </div>
      ),
    },
    {
      id: 'kind',
      header: '类型 / 功能',
      size: 116,
      cell: (task) => (
        <div className="admin-cell-stack">
          <span>{generationKindLabels[generationKind(task)]}</span>
          {task.feature && (
            <div className="admin-cell-secondary">
              <AdminCellText value={generationFeatureLabel(task.feature) ?? task.feature} previewLimit={16} />
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'status',
      header: '状态',
      size: 114,
      sortable: true,
      cell: (task) => {
        const status = generationTaskStatus(task.status)
        return (
          <div className="admin-cell-stack">
            <AdminStatusBadge tone={status.tone}>{status.label}</AdminStatusBadge>
            {task.errorMessage && (
              <div className="admin-cell-secondary admin-task-compact-error">
                <AdminCellText value={task.errorMessage} previewLimit={20} />
              </div>
            )}
            {hasBilling(task) && !task.settled && <span className="admin-cell-secondary">等待结算</span>}
          </div>
        )
      },
    },
    {
      id: 'message',
      header: '失败原因 / 说明',
      size: 224,
      cell: (task) => <AdminCellText value={task.errorMessage || '—'} />,
    },
    {
      id: 'username',
      header: '用户 / 模型',
      size: 170,
      sortable: true,
      cell: (task) => (
        <div className="admin-cell-stack">
          <strong>{task.username}</strong>
          <span className="admin-cell-secondary">{task.modelName || '历史任务'}</span>
        </div>
      ),
    },
    {
      id: 'output',
      header: '请求档位 / 实际输出',
      size: 250,
      cell: (task) => generationKind(task) === 'text' ? (
        <span className="admin-cell-secondary">—</span>
      ) : (
        <div className="admin-cell-stack">
          <span>
            请求 {task.aspectRatio || '未知'} / {task.resolution || '未知'}
            {typeof task.requestedCount === 'number' && ` · ${task.requestedCount} 张`}
          </span>
          <OutputSummary task={task} />
        </div>
      ),
    },
    ...billingColumns.map((id) => ({
      id,
      header: { reserved: '预留', charged: '实扣', refunded: '退回' }[id],
      size: 100,
      align: 'right' as const,
      sortable: true,
      cell: (task: Task) => (
        <span className="admin-cell-number">
          {hasBilling(task) && typeof task[id] === 'number' ? formatCredits(task[id]) : '—'}
        </span>
      ),
    })),
    {
      id: 'actions',
      header: '操作',
      size: 104,
      pin: 'right',
      cell: (task) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-haspopup="dialog"
          aria-description={`记录 ${task.id}`}
          data-generation-trace-trigger=""
          onClick={(event) => openTrace(task, event.currentTarget)}
        >
          查看链路
        </Button>
      ),
    },
  ]
  return (
    <>
      <AdminDataTable
        {...tableProps}
        title="生成记录"
        preferenceId="生成任务列表"
        hideTitle
        columns={columns}
        data={tasks}
        getRowId={(task) => `${generationKind(task)}:${task.id}`}
        onRowClick={(task, event) => {
          openTrace(task, event.currentTarget.querySelector('[data-generation-trace-trigger]'))
        }}
        loading={loading}
        sorting={sorting}
        onSortingChange={onSortingChange}
        emptyDescription="当前筛选下暂无生成记录。"
      />
      <GenerationTraceSheet
        record={selected}
        onClose={() => setSelected(null)}
        triggerRef={traceTrigger}
      />
    </>
  )
}
