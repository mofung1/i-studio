'use client'

import { useEffect, useMemo, useState, type RefObject } from 'react'
import { CircleAlert, Info, LoaderCircle } from 'lucide-react'
import { useOverlayContainer } from '@/components/overlay-root'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { adminFetch, adminRequest, type AdminTask } from '@/lib/admin'
import { getAdminAccessToken } from '@/lib/api'
import {
  describeImageDelivery,
  generationFeatureLabel,
  generationImageResource,
  generationKind,
  generationKindLabels,
  generationTaskStatus,
  generationTraceResource,
  type GenerationTrace,
  type GenerationTraceStep,
} from '@/lib/generation-traces'
import { GenerationTraceGraph, orderTraceSteps, traceStageLabel, traceTime } from './generation-trace-graph'
import { AdminStatusBadge } from './status-badge'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'
import styles from './generation-trace.module.css'

const previewTypes = new Set([
  'image/avif', 'image/apng', 'image/bmp', 'image/gif', 'image/jpeg', 'image/png', 'image/webp',
])

type Preview = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; url: string }

function GenerationImagePreview({ resource, number }: { resource: string; number: number }) {
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<Preview>({ status: 'idle' })

  useEffect(() => {
    if (!attempt) return
    const controller = new AbortController()
    const token = getAdminAccessToken()
    let url: string | undefined
    adminFetch(resource, { method: 'GET', redirect: 'error', signal: controller.signal })
      .then((response) => response.blob())
      .then((blob) => {
        if (controller.signal.aborted) return
        if (token !== getAdminAccessToken() || !blob.size || !previewTypes.has(blob.type.split(';')[0]!)) {
          setPreview({ status: 'error' })
          return
        }
        url = URL.createObjectURL(blob)
        setPreview({ status: 'ready', url })
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreview({ status: 'error' })
      })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [resource, attempt])

  function togglePreview() {
    if (preview.status === 'ready') {
      setAttempt(0)
      setPreview({ status: 'idle' })
      return
    }
    setPreview({ status: 'loading' })
    setAttempt((value) => value + 1)
  }

  const label = {
    idle: '预览图片',
    loading: '正在加载…',
    error: '重试预览',
    ready: '收起预览',
  }[preview.status]

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-description={`第 ${number} 张交付图片`}
        disabled={preview.status === 'loading'}
        onClick={togglePreview}
      >
        {label}
      </Button>
      {preview.status === 'ready' && (
        <img
          className="max-h-72 w-full rounded-md border bg-muted object-contain"
          src={preview.url}
          alt={`生成图片 ${number}`}
          onError={() => {
            setAttempt(0)
            setPreview({ status: 'error' })
          }}
        />
      )}
      {preview.status === 'error' && <p role="status" className="text-sm text-muted-foreground">图片预览加载失败。</p>}
    </>
  )
}

function ResultData({ result }: { result: unknown }) {
  if (typeof result === 'string') return <pre className={styles.payload}>{result || '（空文本）'}</pre>
  if (result && typeof result === 'object' && 'text' in result && typeof result.text === 'string') {
    const { text, ...otherFields } = result
    return (
      <div className="space-y-3">
        <pre className={styles.payload}>{text || '（空文本）'}</pre>
        {Object.keys(otherFields).length > 0 && (
          <details className="space-y-2">
            <summary className="cursor-pointer text-sm font-medium">结构化结果</summary>
            <pre className={styles.payload}>{JSON.stringify(otherFields, null, 2)}</pre>
          </details>
        )}
      </div>
    )
  }
  return <pre className={styles.payload}>{JSON.stringify(result, null, 2)}</pre>
}

function TraceResults({ trace, selection }: { trace: GenerationTrace; selection: AdminTask }) {
  const images = [...(trace.images ?? [])].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))
  const legacyImages = trace.record.resultDetails ?? selection.resultDetails ?? []
  const count = images.length || legacyImages.length
  const requested = trace.record.requestedCount ?? selection.requestedCount
  const imageTask = generationKind(selection) === 'image'
  const hasResult = trace.result != null

  return (
    <div className="space-y-3">
      {imageTask && (count > 0 || requested != null) && (
        <p className="text-sm font-medium">
          {count > 0 ? describeImageDelivery(count, requested) : `请求 ${requested} 张`}
        </p>
      )}
      {imageTask && count > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2" role="list">
          {images.length ? images.map((image, index) => {
            const number = index + 1
            const resource = generationImageResource(selection, image)
            const dimensions = [
              image.width != null ? `宽 ${image.width} px` : undefined,
              image.height != null ? `高 ${image.height} px` : undefined,
            ].filter(Boolean)
            return (
              <li key={image.id} className="min-w-0 space-y-2 rounded-lg border bg-card p-3">
                <h3 className="text-sm font-semibold">交付图片 {number}</h3>
                {image.position != null && <p className="text-sm text-muted-foreground">位置 {image.position}</p>}
                {dimensions.length > 0 && <p className="text-sm text-muted-foreground">{dimensions.join(' · ')}</p>}
                <p className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{image.id}</p>
                {resource && <GenerationImagePreview key={resource} resource={resource} number={number} />}
              </li>
            )
          }) : legacyImages.map((image, index) => (
            <li key={index} className="space-y-2 rounded-lg border bg-card p-3">
              <h3 className="text-sm font-semibold">交付图片 {index + 1}</h3>
              <p className="text-sm text-muted-foreground">{image.width} × {image.height} px</p>
              {image.elapsedMs != null && <p className="text-sm text-muted-foreground">耗时 {image.elapsedMs} 毫秒</p>}
            </li>
          ))}
        </ul>
      )}
      {hasResult && <ResultData result={trace.result} />}
      {!hasResult && (!imageTask || count === 0) && (
        <p className="text-sm text-muted-foreground">
          {trace.payloadExpired ? '生成结果快照已过期。' : '暂无已记录的生成结果。'}
        </p>
      )}
    </div>
  )
}

function TraceRecord({ record, selection, trace }: { record: AdminTask; selection: AdminTask; trace?: GenerationTrace }) {
  const status = generationTaskStatus(record.status)
  const fields = [
    ['用户', record.username],
    ['模型', record.modelName],
    ['功能', generationFeatureLabel(record.feature ?? selection.feature)],
    ['提交时间', traceTime(record.createdAt)],
    ['执行开始', traceTime(trace?.startedAt)],
    ['执行结束', traceTime(trace?.finishedAt)],
    ['链路 ID', trace?.traceId],
  ].filter(([, value]) => Boolean(value))

  return (
    <section aria-label="记录信息" className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <strong className="text-sm">{generationKindLabels[generationKind(selection)]}</strong>
        <AdminStatusBadge tone={status.tone}>
          <span className="max-w-32 truncate">{status.label}</span>
        </AdminStatusBadge>
      </div>
      {fields.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
          {fields.map(([label, value]) => (
            <div key={label} className="min-w-0 space-y-0.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="[overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function TraceFailure({ record, step }: { record: AdminTask; step?: GenerationTraceStep }) {
  if (!step && !record.errorMessage && record.status !== 'failed' && record.status !== 'expired') return null
  const heading = step
    ? `${step.state === 'interrupted' ? '中断节点' : '失败节点'} · ${traceStageLabel(step.stage)}`
    : '任务异常'
  const recordMessage = record.errorMessage !== step?.errorMessage ? record.errorMessage : undefined

  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle title={heading}>{heading}</AlertTitle>
      <AlertDescription className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {step?.errorCode && <code>{step.errorCode}</code>}
        {step?.errorMessage && <p>{step.errorMessage}</p>}
        {recordMessage && <p>业务记录 · {recordMessage}</p>}
        {!step && !recordMessage && <p>暂无已记录的异常详情。</p>}
      </AlertDescription>
    </Alert>
  )
}

function TraceParameters({ trace, steps }: { trace: GenerationTrace; steps: GenerationTraceStep[] }) {
  const calls = steps.filter((step) => step.stage === 'provider' && step.request != null)
  if (trace.input == null && calls.length === 0) {
    return <p className="text-sm text-muted-foreground">{trace.payloadExpired ? '请求参数快照已过期。' : '暂无已记录的请求参数。'}</p>
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">快照已脱敏，密钥、链接及图片数据不会显示。</p>
      {trace.input != null && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">业务参数</h3>
          <pre className={styles.payload}>{JSON.stringify(trace.input, null, 2)}</pre>
        </section>
      )}
      {calls.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">实际发送给上游的参数</h3>
          {calls.map((step, index) => (
            <details key={step.id} className="space-y-2 rounded-lg border bg-card p-3" open={calls.length === 1 || step.state === 'failed'}>
              <summary className="cursor-pointer text-sm font-medium [overflow-wrap:anywhere]">
                {step.position != null ? `第 ${step.position} 张` : `调用 ${index + 1}`}{step.path && ` · ${step.path}`}
              </summary>
              <pre className={styles.payload}>{JSON.stringify(step.request, null, 2)}</pre>
            </details>
          ))}
        </section>
      )}
    </div>
  )
}

function TraceDetails({ trace, selection }: { trace: GenerationTrace; selection: AdminTask }) {
  const steps = useMemo(() => orderTraceSteps(trace.steps ?? []), [trace.steps])
  const latest = [...steps].reverse()
  const failure = latest.find((step) => step.state === 'failed') ?? latest.find((step) => step.state === 'interrupted')
  const [selectedId, setSelectedId] = useState(failure?.id ?? steps[0]?.id)
  const selected = steps.find((step) => step.id === selectedId) ?? steps[0]
  const availability = trace.availability === 'unrecorded'
    ? '此生成记录尚无执行链路，可能早于功能上线或已超过保留期限。'
    : trace.availability === 'expired' ? '执行链路已过期。' : undefined

  return (
    <>
      <TraceFailure record={trace.record} step={failure} />
      {(availability || trace.payloadExpired) && (
        <Alert role="status">
          <Info aria-hidden="true" />
          <AlertDescription>
            {availability && <p>{availability}</p>}
            {trace.payloadExpired && <p>链路数据快照已过期。</p>}
          </AlertDescription>
        </Alert>
      )}
      <Tabs defaultValue="trace">
        <TabsList aria-label="生成记录详情" className="w-full sm:w-fit">
          <TabsTrigger value="trace">执行链路图</TabsTrigger>
          <TabsTrigger value="input">请求参数</TabsTrigger>
          <TabsTrigger value="output">生成结果</TabsTrigger>
        </TabsList>
        <TabsContent value="trace" className="min-w-0 pt-2">
          {selected ? (
            <GenerationTraceGraph steps={steps} selected={selected} onSelect={(step) => setSelectedId(step.id)} />
          ) : !availability && (
            <p className="text-sm text-muted-foreground">暂无已记录的执行节点。</p>
          )}
        </TabsContent>
        <TabsContent value="input" className="min-w-0 pt-2">
          <TraceParameters trace={trace} steps={steps} />
        </TabsContent>
        <TabsContent value="output" className="min-w-0 pt-2">
          <TraceResults trace={trace} selection={selection} />
        </TabsContent>
      </Tabs>
    </>
  )
}

type TraceLoad = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; trace: GenerationTrace }

function TracePanel({ selection }: { selection: AdminTask }) {
  const [attempt, setAttempt] = useState(0)
  const [load, setLoad] = useState<TraceLoad>({ status: 'loading' })
  const { id } = selection
  const kind = generationKind(selection)

  useEffect(() => {
    const controller = new AbortController()
    const token = getAdminAccessToken()
    adminRequest<GenerationTrace>(generationTraceResource({ id, kind }), 'GET', undefined, controller.signal)
      .then((trace) => {
        if (controller.signal.aborted) return
        if (token !== getAdminAccessToken()) throw new Error('后台登录状态已更新，请重试。')
        if (trace?.record?.id !== id || (trace.record.kind && trace.record.kind !== kind)) {
          throw new Error('返回的链路与所选记录不一致。')
        }
        setLoad({ status: 'ready', trace })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof Error && !(error instanceof TypeError)
          ? error.message
          : '无法读取生成链路，请重试。'
        setLoad({ status: 'error', message })
      })
    return () => controller.abort()
  }, [id, kind, attempt])

  const trace = load.status === 'ready' ? load.trace : undefined

  return (
    <>
      <TraceRecord record={trace?.record ?? selection} selection={selection} trace={trace} />
      {load.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          正在读取生成链路…
        </p>
      )}
      {load.status === 'error' && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>读取链路失败</AlertTitle>
          <AlertDescription className="[overflow-wrap:anywhere]">
            <p>{load.message}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setLoad({ status: 'loading' })
              setAttempt((value) => value + 1)
            }}>
              重试
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {trace && <TraceDetails trace={trace} selection={selection} />}
    </>
  )
}

export function GenerationTraceSheet({
  record,
  onClose,
  triggerRef,
}: {
  record: AdminTask | null
  onClose: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
}) {
  const portalContainer = useOverlayContainer()

  return (
    <Sheet open={record !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent
        portalContainer={portalContainer}
        className="w-full gap-0 sm:max-w-3xl"
        onCloseAutoFocus={(event) => {
          const trigger = triggerRef.current
          if (!trigger?.isConnected) return
          event.preventDefault()
          trigger.focus({ preventScroll: true })
        }}
      >
        <SheetHeader className="shrink-0 border-b px-4 py-4 pe-16 sm:ps-6">
          <SheetTitle className="text-lg">生成链路</SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">记录 {record?.id}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {record && <TracePanel key={generationTraceResource(record)} selection={record} />}
        </div>
      </SheetContent>
    </Sheet>
  )
}
