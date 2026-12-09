import { useEffect, useId, useMemo, useRef, type CSSProperties } from 'react'
import type { GenerationTraceStep } from '@/lib/generation-traces'
import { AdminStatusBadge } from './status-badge'
import { Button } from './ui/button'
import styles from './generation-trace.module.css'

const stageLabels = new Map([
  ['received', '接收请求'],
  ['admission', '准入检查'],
  ['queue', '任务排队'],
  ['prepare', '准备请求'],
  ['provider', '请求上游'],
  ['provider_poll', '轮询上游'],
  ['validate', '校验结果'],
  ['source', '读取源文件'],
  ['storage', '写入存储'],
  ['publish', '发布资源'],
  ['output', '交付结果'],
  ['settlement', '积分结算'],
  ['recovery', '恢复处理'],
])

const stepStatuses = {
  running: { label: '进行中', tone: 'warning' },
  succeeded: { label: '成功', tone: 'success' },
  failed: { label: '失败', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'neutral' },
  skipped: { label: '已跳过', tone: 'neutral' },
  interrupted: { label: '已中断', tone: 'warning' },
} as const

export function traceStageLabel(stage: string) {
  return stageLabels.get(stage) ?? (stage || '未知阶段')
}

function traceStepStatus(state: GenerationTraceStep['state']) {
  return Object.hasOwn(stepStatuses, state)
    ? stepStatuses[state]
    : { label: state || '未知状态', tone: 'neutral' as const }
}

export function traceTime(value?: string) {
  if (!value) return
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

export function orderTraceSteps(steps: GenerationTraceStep[]) {
  function startedAt(step: GenerationTraceStep) {
    const time = Date.parse(step.startedAt)
    return Number.isNaN(time) ? Infinity : time
  }
  return [...steps].sort((a, b) => startedAt(a) - startedAt(b))
}

function traceConnections(steps: GenerationTraceStep[]) {
  const indices = new Map(steps.map((step, index) => [step.id, index]))
  const edges = steps.flatMap((step, to) => {
    const from = step.dependsOn ? indices.get(step.dependsOn) : undefined
    if (from === undefined || from === to) return []
    return [{ from, to, start: Math.min(from, to), end: Math.max(from, to) }]
  })
  edges.sort((a, b) => a.start - b.start || a.end - b.end)
  const laneEnds: number[] = []
  const connections = edges.map((edge) => {
    const reusable = laneEnds.findIndex((end) => end <= edge.start)
    const lane = reusable === -1 ? laneEnds.length : reusable
    laneEnds[lane] = edge.end
    return { ...edge, lane }
  })
  return { connections, laneCount: laneEnds.length }
}

function StepEvidence({
  id,
  step,
  dependency,
}: {
  id: string
  step: GenerationTraceStep
  dependency?: GenerationTraceStep
}) {
  const heading = useId()
  const status = traceStepStatus(step.state)
  const httpStatus = step.httpStatus
  const fields = [
    ['阶段代码', step.stage],
    ['节点 ID', step.id],
    ['依赖节点', dependency ? `${traceStageLabel(dependency.stage)} · ${dependency.id}` : step.dependsOn],
    ['开始时间', traceTime(step.startedAt)],
    ['结束时间', traceTime(step.finishedAt)],
    ['耗时', step.elapsedMs == null ? undefined : `${step.elapsedMs} 毫秒`],
    ['位置', step.position],
    ['错误代码', step.errorCode],
    ['错误信息', step.errorMessage],
    ['HTTP 状态', httpStatus != null && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : undefined],
    ['上游请求 ID', step.providerRequestId],
    ['请求方法', step.method],
    ['请求路径', step.path],
    ['协议', step.protocol],
    ['模型', step.model],
    ['渠道', step.channel],
    ['超时设置', step.timeoutMs == null ? undefined : `${step.timeoutMs} 毫秒`],
  ].filter(([, value]) => value != null && value !== '')
  const snapshots = [
    { label: '节点详情', value: step.details },
    { label: '请求快照', value: step.request },
    { label: '响应快照', value: step.response },
  ].filter(({ value }) => value != null)

  return (
    <section id={id} aria-labelledby={heading} className="min-w-0 space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={heading} className="min-w-0 font-semibold [overflow-wrap:anywhere]">{traceStageLabel(step.stage)}</h3>
        <AdminStatusBadge tone={status.tone}><span className="max-w-32 truncate">{status.label}</span></AdminStatusBadge>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-sm">
        {fields.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {snapshots.map(({ label, value }) => (
        <section key={label} className="space-y-1.5">
          <h4 className="text-sm font-medium">{label}</h4>
          <pre className={styles.payload}>{JSON.stringify(value, null, 2)}</pre>
        </section>
      ))}
    </section>
  )
}

export function GenerationTraceGraph({
  steps,
  selected,
  onSelect,
}: {
  steps: GenerationTraceStep[]
  selected: GenerationTraceStep
  onSelect: (step: GenerationTraceStep) => void
}) {
  const { connections, laneCount } = useMemo(() => traceConnections(steps), [steps])
  const viewport = useRef<HTMLDivElement>(null)
  const evidenceId = useId()
  const dependency = steps.find((step) => step.id === selected.dependsOn)

  useEffect(() => {
    const container = viewport.current
    const node = container?.querySelector('[aria-pressed="true"]')
    if (!container || !node) return
    const view = container.getBoundingClientRect()
    const rect = node.getBoundingClientRect()
    if (rect.top < view.top) container.scrollTop += rect.top - view.top - 4
    if (rect.bottom > view.bottom) container.scrollTop += rect.bottom - view.bottom + 4
  }, [selected.id])

  return (
    <div className="grid min-w-0 items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div ref={viewport} className="min-w-0 max-h-[min(42dvh,24rem)] overflow-y-auto overscroll-contain p-1 md:max-h-[60dvh]">
        <div
          className={styles.graph}
          style={{ '--trace-gutter': laneCount ? `min(${12 + laneCount * 8}px, 4rem)` : 0 } as CSSProperties}
        >
          <div aria-hidden="true" className={styles.edges}>
            {connections.map(({ from, to, start, end, lane }) => (
              <span
                key={to}
                className={styles.edge}
                data-dependency-from={steps[from]?.id}
                data-dependency-to={steps[to]?.id}
                data-backward={from > to}
                style={{
                  '--edge-start': start,
                  '--edge-length': end - start,
                  '--edge-inset': (laneCount - lane - 1) / laneCount,
                } as CSSProperties}
              />
            ))}
          </div>
          <ol aria-label="已记录的执行节点" role="list" className={styles.nodes}>
            {steps.map((step) => {
              const status = traceStepStatus(step.state)
              const label = traceStageLabel(step.stage)
              return (
                <li key={step.id} className="min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    title={label}
                    className={`${styles.node} w-full flex-col items-start justify-center gap-1 px-3 text-left shadow-none aria-pressed:border-primary aria-pressed:bg-muted`}
                    aria-pressed={step.id === selected.id}
                    aria-controls={evidenceId}
                    onClick={() => onSelect(step)}
                  >
                    <span className="flex w-full min-w-0 items-center justify-between gap-1 font-semibold">
                      <span className="truncate">{label}</span>
                      {step.position != null && <span className="shrink-0 text-xs font-normal text-muted-foreground">第 {step.position} 张</span>}
                    </span>
                    <span className="flex w-full items-center gap-2 text-xs tabular-nums text-muted-foreground">
                      <AdminStatusBadge tone={status.tone}><span className="max-w-24 truncate">{status.label}</span></AdminStatusBadge>
                      {step.elapsedMs != null && <span className="truncate">{step.elapsedMs} 毫秒</span>}
                    </span>
                  </Button>
                </li>
              )
            })}
          </ol>
        </div>
      </div>
      <StepEvidence id={evidenceId} step={selected} dependency={dependency} />
    </div>
  )
}
