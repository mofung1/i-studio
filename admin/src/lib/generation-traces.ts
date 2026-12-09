import type { AdminTask, AdminTaskKind } from './admin'
import { assertRequestScope } from './request-scope'

type TracePayload = Record<string, unknown>

export interface GenerationTraceImage {
  id: string
  position?: number
  width?: number
  height?: number
  contentPath?: string
}

export interface GenerationTraceStep {
  id: string
  dependsOn?: string
  stage: string
  state: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped' | 'interrupted'
  startedAt: string
  finishedAt?: string
  elapsedMs?: number
  position?: number
  errorCode?: string
  errorMessage?: string
  httpStatus?: number
  providerRequestId?: string
  method?: string
  path?: string
  protocol?: string
  model?: string
  channel?: string
  timeoutMs?: number
  details?: TracePayload
  request?: TracePayload
  response?: TracePayload
}

export interface GenerationTrace {
  record: AdminTask
  traceId?: string
  availability: 'available' | 'unrecorded' | 'expired'
  payloadExpired?: boolean
  startedAt?: string
  finishedAt?: string
  input?: TracePayload
  result?: unknown
  images: GenerationTraceImage[]
  steps: GenerationTraceStep[]
}

export const generationKindLabels = { image: '生图', text: '文本' } satisfies Record<AdminTaskKind, string>

const generationFeatures = new Map([
  ['image_generation', '图片生成'],
  ['text_complete', '画布文本生成'],
  ['prompt_enhance', '提示词优化'],
  ['image_reverse', '图片反推'],
  ['clothing_plan', '服装规划'],
  ['product_analysis', '商品分析'],
  ['product-main', '商品主图'],
  ['detail-page', '商品详情图'],
  ['product-retouch', '商品精修'],
  ['clothing-set', '服装套图'],
])

export function generationFeatureLabel(feature?: string) {
  return feature ? generationFeatures.get(feature) ?? feature : undefined
}

type RecordKey = Pick<AdminTask, 'id' | 'kind'>

export function generationKind(record: Pick<AdminTask, 'kind'>): AdminTaskKind {
  return record.kind === 'text' ? 'text' : 'image'
}

export function generationTraceResource(record: RecordKey) {
  return `generation-traces/${generationKind(record)}/${encodeURIComponent(record.id)}`
}

export function generationImageResource(record: RecordKey, image: GenerationTraceImage) {
  if (generationKind(record) !== 'image' || !record.id || !image.id || !image.contentPath) return
  const path = `${generationTraceResource(record)}/images/${encodeURIComponent(image.id)}`
  if (image.contentPath !== `/v1/admin/${path}`) return
  try {
    assertRequestScope(path)
    return path
  } catch {
    return
  }
}

export function describeImageDelivery(delivered: number, requested?: number) {
  if (typeof requested !== 'number') return `已交付 ${delivered} 张`
  const partial = delivered > 0 && delivered < requested
  return `已交付 ${delivered} / ${requested} 张${partial ? ' · 部分交付' : ''}`
}

const taskStatuses = {
  queued: { label: '排队中', tone: 'warning' },
  processing: { label: '生成中', tone: 'warning' },
  waiting_provider: { label: '等待上游', tone: 'warning' },
  succeeded: { label: '生成完成', tone: 'success' },
  failed: { label: '生成失败', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'neutral' },
  interrupted: { label: '执行中断', tone: 'warning' },
  expired: { label: '已过期', tone: 'danger' },
} as const

export function generationTaskStatus(status: string) {
  return Object.hasOwn(taskStatuses, status)
    ? taskStatuses[status as keyof typeof taskStatuses]
    : { label: status || '未知状态', tone: 'neutral' as const }
}
