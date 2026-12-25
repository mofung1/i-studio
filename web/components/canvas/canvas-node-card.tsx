'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Delete,
  Download,
  Image as ImageIcon,
  ImagePlus,
  Link2,
  Loader2,
  Maximize2,
  Pin,
  Play,
  Sparkles,
  Type,
  Upload,
  Video,
  Wand2,
  X,
} from 'lucide-react'

import { AuthenticatedImage, downloadProtectedAsset } from '@/components/authenticated-image'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import { AssetPicker } from '@/components/workbench/asset-picker'
import { completeText, deleteGeneratedAsset, getAccessToken, uploadAsset } from '@/lib/api'
import {
  creationImageTypes,
  maxCreationImageSize,
  type CreationImage,
} from '@/lib/creation-images'
import type { GeneralGenerationInput } from '@/lib/contracts'
import { compatibleImageParameters, type PublicImageModel } from '@/lib/generation-models'
import {
  assetIdFromContentPath,
  canvasNodeDefaults,
  canvasReferenceNodeDefaults,
  imageNodeData,
  imageNodeResult,
  isReferenceImageNode,
  resolveReferenceImages,
  textNodeData,
  type CanvasImageNodeResult,
  type CanvasNode,
  type CanvasTextNodeResult,
} from '@/lib/canvas'
import { useCanvasImageGeneration } from './use-canvas-generation'

const activeStatuses = new Set(['queued', 'processing', 'waiting_provider'])

const DEFAULT_ASPECT_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9']
const DEFAULT_RESOLUTIONS = ['1K', '2K', '4K']
const STYLE_OPTIONS = [
  { value: 'unspecified', label: '风格默认' },
  { value: 'studio', label: '棚拍质感' },
  { value: 'minimal', label: '极简留白' },
  { value: 'fresh', label: '清新自然' },
  { value: 'technology', label: '科技未来' },
  { value: 'guochao', label: '东方国潮' },
  { value: 'handdrawn', label: '手绘插画' },
] as const

const TEXT_INSTRUCTION_PRESETS = [
  { label: '扩写提示词', value: '扩写为适合 AI 生图的高清中文视觉提示词，补充光影、材质与构图细节，直接输出提示词' },
  { label: '图生文反推', value: '详细分析输入图片的主体特征、构图机位、光线与风格，输出一段可直接用于 AI 生图的提示词' },
  { label: '译为英文', value: '将输入内容准确润色并翻译为英文 AI 绘图提示词，直接输出英文结果' },
]

interface CanvasNodeCardProps {
  node: CanvasNode
  selected: boolean
  active: boolean
  stale?: boolean
  hasDownstream?: boolean
  pipelineBusy?: boolean
  runSignal?: number
  imageEndpoints: PublicImageModel[]
  promptEnhanceEnabled: boolean
  /** 上游注入的参考图（图生图 / 图生文）资产 ID，按连线顺序展开 */
  referenceImages: string[]
  /** 上游注入的参考文本 */
  referenceTexts: string[]
  onPointerDown: (event: React.PointerEvent) => void
  onSelect: () => void
  onDelete: () => void
  onDuplicate: () => void
  onBeforeGenerate: () => void
  onRunDownstream?: () => void
  onRunComplete?: (succeeded: boolean) => void
  onPreviewImages?: (paths: string[], index: number) => void
  onUpdate: (patch: Partial<CanvasNode>) => void
  onSize: (id: string, width: number, height: number) => void
}

export function CanvasNodeCard({
  node,
  selected,
  active,
  stale = false,
  hasDownstream = false,
  pipelineBusy = false,
  runSignal = 0,
  imageEndpoints,
  promptEnhanceEnabled,
  referenceImages,
  referenceTexts,
  onPointerDown,
  onSelect,
  onDelete,
  onDuplicate,
  onBeforeGenerate,
  onRunDownstream,
  onRunComplete,
  onPreviewImages,
  onUpdate,
  onSize,
}: CanvasNodeCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const isRef = isReferenceImageNode(node)
  const label = isRef ? canvasReferenceNodeDefaults.label : canvasNodeDefaults[node.type].label
  const Icon = isRef
    ? ImagePlus
    : node.type === 'text'
      ? Type
      : node.type === 'image'
        ? Sparkles
        : Video
  const config = node.type === 'image' && !isRef ? imageNodeData(node) : null
  const refData = isRef ? imageNodeData(node) : null
  const endpoint = config && imageEndpoints.find((item) => item.id === config.endpointId)
  const model = endpoint?.name || config?.model || (!config?.endpointId && imageEndpoints[0]?.name)

  // 节点高度随内容变化（结果图、文本），用实测尺寸定位端口与连线。
  useEffect(() => {
    const el = cardRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) onSize(node.id, entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(el)
    onSize(node.id, el.offsetWidth, el.offsetHeight)
    return () => observer.disconnect()
  }, [node.id, onSize])

  return (
    <div
      ref={cardRef}
      className={`canvas-node is-${node.type}${isRef ? ' is-reference' : ''}${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}`}
      style={{ left: node.x, top: node.y, width: node.w, minHeight: node.h }}
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) onPointerDown(event)
      }}
      onFocus={(event) => {
        if (event.currentTarget.contains(event.target)) onSelect()
      }}
      role="group"
      aria-label={`${label}节点`}
      tabIndex={0}
    >
      <div className="canvas-node-head">
        <span className="canvas-node-type">
          <span className="canvas-node-icon">
            <Icon size={14} aria-hidden="true" />
          </span>
          {label}
        </span>
        {stale && (
          <span className="canvas-node-stale-badge" title="上游节点已有新输出，建议重新生成">
            上游已更新
          </span>
        )}
        {refData && (
          <span className="canvas-node-spec">{refData.inputAssetIds.length} / 6 张</span>
        )}
        {config && model && (
          <span
            className="canvas-node-spec"
            title={`${model} · ${config.aspectRatio} · ${config.resolution}`}
          >
            {model} · {config.aspectRatio} · {config.resolution}
          </span>
        )}
        <div className="canvas-node-actions">
          <button
            type="button"
            className="canvas-node-duplicate"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onDuplicate()
            }}
            aria-label={`复制${label}节点`}
            title="复制节点 (⌘D)"
          >
            <Copy size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-node-delete"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
            aria-label={`删除${label}节点`}
            title="删除节点"
          >
            <Delete size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="canvas-node-body">
        {node.type === 'text' ? (
          <TextNodeBody
            node={node}
            promptEnhanceEnabled={promptEnhanceEnabled}
            referenceImages={referenceImages}
            referenceTexts={referenceTexts}
            hasDownstream={hasDownstream}
            pipelineBusy={pipelineBusy}
            runSignal={runSignal}
            onBeforeGenerate={onBeforeGenerate}
            onRunDownstream={onRunDownstream}
            onRunComplete={onRunComplete}
            onUpdate={onUpdate}
          />
        ) : isRef ? (
          <ReferenceImageNodeBody
            node={node}
            onPreviewImages={onPreviewImages}
            onUpdate={onUpdate}
          />
        ) : node.type === 'image' ? (
          <ImageNodeBody
            node={node}
            imageEndpoints={imageEndpoints}
            referenceImages={referenceImages}
            referenceTexts={referenceTexts}
            hasDownstream={hasDownstream}
            pipelineBusy={pipelineBusy}
            runSignal={runSignal}
            onBeforeGenerate={onBeforeGenerate}
            onRunDownstream={onRunDownstream}
            onRunComplete={onRunComplete}
            onPreviewImages={onPreviewImages}
            onUpdate={onUpdate}
          />
        ) : (
          <p className="canvas-node-placeholder">视频节点 · 即将支持</p>
        )}
      </div>
    </div>
  )
}

function stopPointer(event: React.PointerEvent) {
  event.stopPropagation()
}

/** 结果图 hover 元信息：分辨率 × 生成耗时。 */
function formatResultMeta(detail?: { width: number; height: number; elapsedMs: number | null }) {
  const parts: string[] = []
  if (detail?.width && detail?.height) parts.push(`${detail.width}×${detail.height}`)
  if (detail?.elapsedMs != null) parts.push(`${(detail.elapsedMs / 1000).toFixed(1)}s`)
  return parts.join(' · ')
}

function insertReferenceToken(
  textarea: HTMLTextAreaElement | null,
  currentValue: string,
  index: number,
  onChange: (next: string) => void,
) {
  const token = `@图${index + 1}`
  if (!textarea) {
    const glue = currentValue && !/\s$/.test(currentValue) ? ' ' : ''
    onChange(`${currentValue}${glue}${token} `)
    return
  }
  const start = textarea.selectionStart ?? currentValue.length
  const end = textarea.selectionEnd ?? currentValue.length
  const before = currentValue.slice(0, start)
  const after = currentValue.slice(end)
  const padLeft = before && !/\s$/.test(before) ? ' ' : ''
  const padRight = after && !/^\s/.test(after) ? ' ' : ''
  const next = `${before}${padLeft}${token}${padRight}${after}`
  onChange(next)
  window.requestAnimationFrame(() => {
    textarea.focus()
    const pos = before.length + padLeft.length + token.length + padRight.length
    textarea.setSelectionRange(pos, pos)
  })
}

function filterValidImageFiles(files: File[]): File[] {
  return files.filter(
    (file) => creationImageTypes.includes(file.type) && file.size <= maxCreationImageSize,
  )
}

function ReferenceImageNodeBody({
  node,
  onPreviewImages,
  onUpdate,
}: {
  node: CanvasNode
  onPreviewImages?: (paths: string[], index: number) => void
  onUpdate: (patch: Partial<CanvasNode>) => void
}) {
  const data = imageNodeData(node)
  const [picking, setPicking] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const inputAssetIds = useRef(data.inputAssetIds)
  inputAssetIds.current = data.inputAssetIds
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const uploadImages = async (images: CreationImage[]) => {
    if (images.length === 0) return
    const token = getAccessToken()
    if (!token) {
      setError('登录状态已失效，请重新登录')
      return
    }
    setUploading(true)
    setError('')
    const ids: string[] = []
    try {
      for (const image of images) {
        ids.push(await uploadAsset(image, token))
        if (!alive.current || token !== getAccessToken()) return
      }
    } catch (reason) {
      if (alive.current && token === getAccessToken()) {
        setError(reason instanceof Error ? reason.message : '上传图片失败，请重试')
      }
    } finally {
      if (alive.current) {
        setUploading(false)
        if (ids.length && token === getAccessToken()) {
          const merged = [...new Set([...inputAssetIds.current, ...ids])].slice(0, 6)
          onUpdate({ data: { inputAssetIds: merged } })
        }
      }
    }
  }

  const togglePin = (assetId: string) => {
    const next = data.referenceAssetIds.includes(assetId)
      ? data.referenceAssetIds.filter((id) => id !== assetId)
      : [...data.referenceAssetIds, assetId]
    onUpdate({ data: { referenceAssetIds: next } })
  }

  const removeImage = (assetId: string) => {
    onUpdate({
      data: {
        inputAssetIds: data.inputAssetIds.filter((id) => id !== assetId),
        referenceAssetIds: data.referenceAssetIds.filter((id) => id !== assetId),
      },
    })
  }

  const paths = data.inputAssetIds.map((id) => `/v1/assets/${id}/content`)

  return (
    <div
      className={`canvas-node-form canvas-ref-dropzone${dragActive ? ' is-drag-over' : ''}`}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault()
          event.stopPropagation()
          setDragActive(true)
        }
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragActive(false)
        const files = filterValidImageFiles(Array.from(event.dataTransfer.files))
        if (files.length === 0) {
          setError('仅支持 10MB 以内的 JPG / PNG / WebP 图片')
          return
        }
        void uploadImages(files.slice(0, 6 - data.inputAssetIds.length))
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(event) => {
          const files = filterValidImageFiles(Array.from(event.target.files ?? []))
          event.target.value = ''
          if (files.length > 0) void uploadImages(files.slice(0, 6 - data.inputAssetIds.length))
        }}
      />

      {paths.length > 0 ? (
        <div className={`canvas-ref-grid${paths.length === 1 ? ' is-single' : ''}`}>
          {data.inputAssetIds.map((assetId, idx) => {
            const path = `/v1/assets/${assetId}/content`
            const isPinned = data.referenceAssetIds.includes(assetId)
            return (
              <div key={assetId} className="canvas-ref-card">
                <button
                  type="button"
                  className="canvas-ref-preview-btn"
                  onPointerDown={stopPointer}
                  onClick={() => onPreviewImages?.(paths, idx)}
                  title="点击查看大图"
                >
                  <AuthenticatedImage
                    path={path}
                    alt={`参考图 ${idx + 1}`}
                    className="canvas-ref-image"
                  />
                </button>
                {data.inputAssetIds.length > 1 && (
                  <button
                    type="button"
                    className={`canvas-ref-pin${isPinned ? ' is-active' : ''}`}
                    title={isPinned ? '取消指定输出' : '仅输出此图给下游'}
                    onPointerDown={stopPointer}
                    onClick={() => togglePin(assetId)}
                  >
                    <Pin size={11} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="canvas-ref-remove"
                  aria-label="移除参考图"
                  title="移除"
                  onPointerDown={stopPointer}
                  onClick={() => removeImage(assetId)}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <button
          type="button"
          className="canvas-ref-empty"
          disabled={uploading}
          onPointerDown={stopPointer}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2 size={20} className="is-spinning" aria-hidden="true" />
          ) : (
            <Upload size={20} aria-hidden="true" />
          )}
          <span>{uploading ? '上传中…' : '拖入或点击上传图片'}</span>
          <small>输出可同时接入多个下游节点</small>
        </button>
      )}

      <div className="canvas-ref-toolbar">
        <button
          type="button"
          className="canvas-node-mini-btn"
          disabled={uploading || data.inputAssetIds.length >= 6}
          onPointerDown={stopPointer}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={12} aria-hidden="true" />
          本地上传
        </button>
        <button
          type="button"
          className="canvas-node-mini-btn"
          disabled={uploading || data.inputAssetIds.length >= 6}
          onPointerDown={stopPointer}
          onClick={() => setPicking(true)}
        >
          <ImageIcon size={12} aria-hidden="true" />
          资产库
        </button>
      </div>

      {error && (
        <p className="canvas-node-error" role="alert">
          {error}
        </p>
      )}

      {picking && (
        <AssetPicker
          title="选择参考图"
          limit={6 - data.inputAssetIds.length}
          excludedIds={data.inputAssetIds}
          onClose={() => setPicking(false)}
          onSelect={(images) => void uploadImages(images)}
        />
      )}
    </div>
  )
}

function TextNodeBody({
  node,
  promptEnhanceEnabled,
  referenceImages,
  referenceTexts,
  hasDownstream,
  pipelineBusy,
  runSignal,
  onBeforeGenerate,
  onRunDownstream,
  onRunComplete,
  onUpdate,
}: {
  node: CanvasNode
  promptEnhanceEnabled: boolean
  referenceImages: string[]
  referenceTexts: string[]
  hasDownstream: boolean
  pipelineBusy: boolean
  runSignal: number
  onBeforeGenerate: () => void
  onRunDownstream?: () => void
  onRunComplete?: (succeeded: boolean) => void
  onUpdate: (patch: Partial<CanvasNode>) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const lastRunSignalRef = useRef(runSignal)
  const data = textNodeData(node)
  const result = node.result as CanvasTextNodeResult | null

  // 与图像节点一致：支持 @图N 精确引用上游图片，去掉标记后作为正文。
  const { referenceAssetIds, prompt: cleanedPrompt } = resolveReferenceImages(
    data.prompt,
    referenceImages,
  )
  const referenceCount = Math.min(referenceAssetIds.length, 4)

  // 上游文本作为上下文拼在输入之后；本节点自己的文本为空时也能用上游结果生成。
  const effectiveText = [cleanedPrompt, ...referenceTexts]
    .map((value) => value.trim())
    .filter(Boolean)
    .join('\n\n')

  const run = async (fromPipeline = false) => {
    if (!effectiveText && referenceAssetIds.length === 0) {
      setError('请先输入文本或接入上游节点')
      if (fromPipeline) onRunComplete?.(false)
      return
    }
    if (!promptEnhanceEnabled) {
      setError('未配置 AI 文本能力')
      if (fromPipeline) onRunComplete?.(false)
      return
    }
    if (!fromPipeline) onBeforeGenerate()
    setBusy(true)
    setError('')
    try {
      const res = await completeText({
        text: effectiveText,
        instruction: data.instruction.trim(),
        imageAssetIds: referenceAssetIds.slice(0, 4),
      })
      onUpdate({ result: { text: res.text, model: res.model } })
      onRunComplete?.(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '生成失败，请重试')
      onRunComplete?.(false)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (runSignal > lastRunSignalRef.current) {
      lastRunSignalRef.current = runSignal
      void run(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSignal])

  const copyResult = async () => {
    if (!result?.text) return
    try {
      await navigator.clipboard.writeText(result.text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // ignore clipboard denial
    }
  }

  return (
    <div className="canvas-node-form">
      {(referenceTexts.length > 0 || referenceImages.length > 0) && (
        <div className="canvas-node-ref-bar">
          <span className="canvas-node-ref-hint">
            <Link2 size={12} aria-hidden="true" />
            {referenceTexts.length > 0 && `上游文本 ×${referenceTexts.length}`}
            {referenceImages.length > 0 && ` 上游图片 ×${referenceCount}`}
          </span>
          {referenceImages.length > 0 && (
            <div className="canvas-node-at-chips">
              {referenceImages.slice(0, 4).map((id, idx) => (
                <button
                  key={`${id}-${idx}`}
                  type="button"
                  className="canvas-node-at-chip"
                  title={`插入 @图${idx + 1} 到提示词`}
                  onPointerDown={stopPointer}
                  onClick={() =>
                    insertReferenceToken(promptRef.current, data.prompt, idx, (next) =>
                      onUpdate({ data: { prompt: next } }),
                    )
                  }
                >
                  @图{idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <textarea
        ref={promptRef}
        className="canvas-node-prompt"
        value={data.prompt}
        rows={3}
        placeholder="输入基础描述或留空（自动承接上游文本/图片进行加工）"
        aria-label="文本内容"
        onPointerDown={stopPointer}
        onChange={(event) => onUpdate({ data: { prompt: event.target.value } })}
      />
      <input
        className="canvas-node-instruction"
        value={data.instruction}
        placeholder="处理指令（如：扩写为商业摄影提示词 / 图生文反推）"
        aria-label="任务说明"
        onPointerDown={stopPointer}
        onChange={(event) => onUpdate({ data: { instruction: event.target.value } })}
      />
      {!data.instruction && (
        <div className="canvas-node-preset-row">
          {TEXT_INSTRUCTION_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="canvas-node-preset-chip"
              onPointerDown={stopPointer}
              onClick={() => onUpdate({ data: { instruction: preset.value } })}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
      <div className="canvas-node-controls">
        <button
          type="button"
          className="canvas-node-generate"
          disabled={busy || !promptEnhanceEnabled}
          title={promptEnhanceEnabled ? undefined : '未配置 AI 文本能力'}
          onPointerDown={stopPointer}
          onClick={() => void run(false)}
        >
          {busy ? (
            <Loader2 size={14} className="is-spinning" aria-hidden="true" />
          ) : (
            <Wand2 size={14} aria-hidden="true" />
          )}
          {busy ? '生成中…' : '生成文本'}
        </button>
        {hasDownstream && onRunDownstream && (
          <button
            type="button"
            className="canvas-node-chain-btn"
            disabled={busy || pipelineBusy || !promptEnhanceEnabled}
            title="运行本节点并自动串联运行下游节点"
            onPointerDown={stopPointer}
            onClick={onRunDownstream}
          >
            <Play size={12} aria-hidden="true" />
            运行下游
          </button>
        )}
      </div>
      {error && (
        <p className="canvas-node-error" role="alert">
          {error}
        </p>
      )}
      {result?.text && (
        <div className="canvas-node-text-result">
          <div className="canvas-node-text-result-head">
            <small>{result.model ? `模型：${result.model}` : '文本输出'}</small>
            <button
              type="button"
              className="canvas-node-copy-text"
              onPointerDown={stopPointer}
              onClick={() => void copyResult()}
              title="复制输出文本"
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <p>{result.text}</p>
        </div>
      )}
    </div>
  )
}

function ImageNodeBody({
  node,
  imageEndpoints,
  referenceImages,
  referenceTexts,
  hasDownstream,
  pipelineBusy,
  runSignal,
  onBeforeGenerate,
  onRunDownstream,
  onRunComplete,
  onPreviewImages,
  onUpdate,
}: {
  node: CanvasNode
  imageEndpoints: PublicImageModel[]
  referenceImages: string[]
  referenceTexts: string[]
  hasDownstream: boolean
  pipelineBusy: boolean
  runSignal: number
  onBeforeGenerate: () => void
  onRunDownstream?: () => void
  onRunComplete?: (succeeded: boolean) => void
  onPreviewImages?: (paths: string[], index: number) => void
  onUpdate: (patch: Partial<CanvasNode>) => void
}) {
  const data = imageNodeData(node)
  const result = imageNodeResult(node)
  const endpointId = data.endpointId || imageEndpoints[0]?.id || ''
  const endpoint = imageEndpoints.find((item) => item.id === endpointId)
  const active = result ? activeStatuses.has(result.status) : false
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastRunSignalRef = useRef(runSignal)
  const onRunCompleteRef = useRef(onRunComplete)
  onRunCompleteRef.current = onRunComplete

  const { generate, isSubmitting, isGenerating, notice } = useCanvasImageGeneration({
    initialTaskId: active && result?.taskId ? result.taskId : null,
    onResult: (next) => onUpdate({ result: next as unknown as Record<string, unknown> }),
    onFinished: (succeeded) => onRunCompleteRef.current?.(succeeded),
  })

  const busy = isSubmitting || isGenerating

  const [picking, setPicking] = useState(false)
  const [adding, setAdding] = useState(false)
  const [imageError, setImageError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const inputAssetIds = useRef(data.inputAssetIds)
  inputAssetIds.current = data.inputAssetIds
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 解析提示词里的 @图N 精确引用，再拼上游文本作为生图上下文。
  const { referenceAssetIds: linkedAssetIds, prompt: cleanedPrompt } = resolveReferenceImages(
    data.prompt,
    referenceImages,
  )
  // 本节点直接上传/选择的输入参考图与上游连线参考合并（去重，最多 6 张）。
  const referenceAssetIds = [...new Set([...data.inputAssetIds, ...linkedAssetIds])].slice(0, 6)
  const effectivePrompt = [cleanedPrompt, ...referenceTexts]
    .map((value) => value.trim())
    .filter(Boolean)
    .join('\n\n')

  const aspectRatioOptions = endpoint?.capabilities?.aspectRatios?.length
    ? endpoint.capabilities.aspectRatios
    : DEFAULT_ASPECT_RATIOS
  const resolutionOptions = endpoint?.capabilities?.resolutions?.length
    ? endpoint.capabilities.resolutions
    : DEFAULT_RESOLUTIONS
  const activeAspectRatio = aspectRatioOptions.includes(data.aspectRatio)
    ? data.aspectRatio
    : (aspectRatioOptions[0] ?? '1:1')
  const activeResolution = resolutionOptions.includes(data.resolution)
    ? data.resolution
    : (resolutionOptions[0] ?? '2K')

  const run = (fromPipeline = false) => {
    const model = endpoint?.model ?? data.model
    if (!endpointId || !model) {
      onUpdate({ result: { status: 'failed', images: [], error: '请选择可用的生图模型' } })
      if (fromPipeline) onRunCompleteRef.current?.(false)
      return
    }
    if (!fromPipeline) onBeforeGenerate()
    void generate({
      mode: 'general',
      prompt: effectivePrompt,
      endpointId,
      model,
      aspectRatio: activeAspectRatio as GeneralGenerationInput['aspectRatio'],
      resolution: activeResolution as GeneralGenerationInput['resolution'],
      count: data.count,
      style: data.style as GeneralGenerationInput['style'],
      referenceStrength: data.referenceStrength,
      referenceAssetIds,
    })
  }

  useEffect(() => {
    if (runSignal > lastRunSignalRef.current) {
      lastRunSignalRef.current = runSignal
      run(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSignal])

  const terminal = result && !activeStatuses.has(result.status)
  const hasResults = Boolean(terminal && result?.images.length)

  // 切换某张结果图是否为下游参考：非空子集时下游只注入勾选的图，空则注入全部。
  const toggleReference = (assetId: string) => {
    const current = data.referenceAssetIds
    const next = current.includes(assetId)
      ? current.filter((id) => id !== assetId)
      : [...current, assetId]
    onUpdate({ data: { referenceAssetIds: next } })
  }

  // 删除单张结果图：移除资产并同步从结果与参考子集里剔除。
  const removeResultImage = (path: string, assetId: string | null) => {
    if (!result) return
    void deleteGeneratedAsset(path).catch(() => {})
    onUpdate({
      result: {
        ...result,
        images: result.images.filter((p) => p !== path),
        details: result.details?.filter((d) => d.contentPath !== path),
      },
      data: assetId
        ? { referenceAssetIds: data.referenceAssetIds.filter((id) => id !== assetId) }
        : undefined,
    })
  }

  const addInputImages = async (images: CreationImage[]) => {
    if (images.length === 0) return
    const token = getAccessToken()
    if (!token) {
      setImageError('登录状态已失效，请重新登录')
      return
    }
    setAdding(true)
    setImageError('')
    const ids: string[] = []
    try {
      for (const image of images) {
        ids.push(await uploadAsset(image, token))
        if (!alive.current || token !== getAccessToken()) return
      }
    } catch (reason) {
      if (alive.current && token === getAccessToken())
        setImageError(reason instanceof Error ? reason.message : '添加参考图失败，请重试')
    } finally {
      if (alive.current) {
        setAdding(false)
        if (ids.length && token === getAccessToken()) {
          const merged = [...new Set([...inputAssetIds.current, ...ids])].slice(0, 6)
          onUpdate({ data: { inputAssetIds: merged } })
        }
      }
    }
  }

  const removeInputImage = (assetId: string) => {
    onUpdate({ data: { inputAssetIds: data.inputAssetIds.filter((id) => id !== assetId) } })
  }

  return (
    <div
      className={`canvas-node-form${dragActive ? ' is-drag-over' : ''}`}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault()
          event.stopPropagation()
          setDragActive(true)
        }
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragActive(false)
        const files = filterValidImageFiles(Array.from(event.dataTransfer.files))
        if (files.length === 0) {
          setImageError('仅支持 10MB 以内的 JPG / PNG / WebP 图片')
          return
        }
        void addInputImages(files.slice(0, 6 - data.inputAssetIds.length))
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(event) => {
          const files = filterValidImageFiles(Array.from(event.target.files ?? []))
          event.target.value = ''
          if (files.length > 0) void addInputImages(files.slice(0, 6 - data.inputAssetIds.length))
        }}
      />

      {result && hasResults && (
        <ImageNodeResults
          result={result}
          referenceAssetIds={data.referenceAssetIds}
          onPreview={(idx) => onPreviewImages?.(result.images, idx)}
          onReference={toggleReference}
          onRemove={removeResultImage}
        />
      )}

      {(referenceTexts.length > 0 || referenceImages.length > 0) && (
        <div className="canvas-node-ref-bar">
          <span className="canvas-node-ref-hint">
            <Link2 size={12} aria-hidden="true" />
            {referenceTexts.length > 0 && `上游文本 ×${referenceTexts.length}`}
            {referenceImages.length > 0 && ` 上游图片 ×${referenceImages.length}`}
          </span>
          {referenceImages.length > 0 && (
            <div className="canvas-node-at-chips">
              {referenceImages.slice(0, 6).map((id, idx) => (
                <button
                  key={`${id}-${idx}`}
                  type="button"
                  className="canvas-node-at-chip"
                  title={`插入 @图${idx + 1} 到提示词`}
                  onPointerDown={stopPointer}
                  onClick={() =>
                    insertReferenceToken(promptRef.current, data.prompt, idx, (next) =>
                      onUpdate({ data: { prompt: next } }),
                    )
                  }
                >
                  @图{idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <textarea
        ref={promptRef}
        className="canvas-node-prompt"
        value={data.prompt}
        rows={hasResults ? 2 : 3}
        placeholder="描述你想生成的画面（已连线时也可直接留空，复用上游文本）"
        aria-label="生图提示词"
        onPointerDown={stopPointer}
        onChange={(event) => onUpdate({ data: { prompt: event.target.value } })}
      />

      <div className="canvas-node-param-grid">
        <Select
          value={endpointId}
          onValueChange={(value) => {
            const selected = imageEndpoints.find((item) => item.id === value)
            const compat = compatibleImageParameters(selected, {
              aspectRatio: data.aspectRatio,
              resolution: data.resolution,
            })
            onUpdate({
              data: {
                endpointId: value,
                model: selected?.model ?? data.model,
                aspectRatio: compat.aspectRatio,
                resolution: compat.resolution,
              },
            })
          }}
        >
          <SelectTrigger
            className="canvas-node-select-trigger"
            aria-label="生图模型"
            title={endpoint?.name ?? endpoint?.model}
            onPointerDown={stopPointer}
          >
            <SelectValue placeholder="选择模型" />
          </SelectTrigger>
          <SelectContent>
            {imageEndpoints.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name || item.model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={activeAspectRatio}
          onValueChange={(value) => onUpdate({ data: { aspectRatio: value } })}
        >
          <SelectTrigger
            className="canvas-node-ratio-trigger"
            aria-label="图片比例"
            title="图片比例"
            onPointerDown={stopPointer}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {aspectRatioOptions.map((ratio) => (
              <SelectItem key={ratio} value={ratio}>
                {ratio}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={activeResolution}
          onValueChange={(value) => onUpdate({ data: { resolution: value } })}
        >
          <SelectTrigger
            className="canvas-node-res-trigger"
            aria-label="清晰度"
            title="清晰度"
            onPointerDown={stopPointer}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {resolutionOptions.map((res) => (
              <SelectItem key={res} value={res}>
                {res}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={data.style}
          onValueChange={(value) => onUpdate({ data: { style: value } })}
        >
          <SelectTrigger
            className="canvas-node-style-trigger"
            aria-label="画面风格"
            title="画面风格"
            onPointerDown={stopPointer}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STYLE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={String(data.count)}
          onValueChange={(value) => onUpdate({ data: { count: Number(value) } })}
        >
          <SelectTrigger
            className="canvas-node-count-trigger"
            aria-label="生成张数"
            title="一次生成张数"
            onPointerDown={stopPointer}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[1, 2, 3, 4].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n} 张
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <details
        className="canvas-node-parameters"
        open={data.inputAssetIds.length > 0 || referenceAssetIds.length > 0}
      >
        <summary onPointerDown={stopPointer}>
          本地垫图与参考强度
          {referenceAssetIds.length > 0 ? `（共 ${referenceAssetIds.length} 张参考）` : ''}
        </summary>
        <div className="canvas-node-form">
          <div className="canvas-node-input-thumbs">
            {data.inputAssetIds.map((assetId) => (
              <div key={assetId} className="canvas-node-input-thumb">
                <AuthenticatedImage
                  path={`/v1/assets/${assetId}/content`}
                  alt="输入参考图"
                  className="canvas-node-input-image"
                />
                <button
                  type="button"
                  className="canvas-node-input-remove"
                  aria-label="移除输入参考图"
                  title="移除"
                  onPointerDown={stopPointer}
                  onClick={() => removeInputImage(assetId)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={`canvas-node-input-add${adding ? ' is-uploading' : ''}`}
              disabled={adding || data.inputAssetIds.length >= 6}
              aria-label="本地上传参考图"
              title="从本地上传参考图"
              onPointerDown={stopPointer}
              onClick={() => fileInputRef.current?.click()}
            >
              {adding ? (
                <Loader2 size={13} className="is-spinning" aria-hidden="true" />
              ) : (
                <Upload size={13} aria-hidden="true" />
              )}
              <span>{adding ? '上传' : '本地'}</span>
            </button>
            <button
              type="button"
              className="canvas-node-input-add"
              disabled={adding || data.inputAssetIds.length >= 6}
              aria-label="从资产库选择参考图"
              title="从资产库选择参考图"
              onPointerDown={stopPointer}
              onClick={() => setPicking(true)}
            >
              <ImagePlus size={13} aria-hidden="true" />
              <span>资产库</span>
            </button>
          </div>
          {imageError && (
            <p className="canvas-node-error" role="alert">
              {imageError}
            </p>
          )}
          {referenceAssetIds.length > 0 && (
            <div className="canvas-node-ref-row">
              <p className="canvas-node-ref-hint">图生图参考强度</p>
              <Select
                value={data.referenceStrength}
                onValueChange={(value) =>
                  onUpdate({ data: { referenceStrength: value as 'low' | 'medium' | 'high' } })
                }
              >
                <SelectTrigger
                  className="canvas-node-strength-trigger"
                  aria-label="参考强度"
                  title="图生图参考强度"
                  onPointerDown={stopPointer}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">低强度</SelectItem>
                  <SelectItem value="medium">中强度</SelectItem>
                  <SelectItem value="high">高强度</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </details>

      <div className="canvas-node-controls">
        <button
          type="button"
          className="canvas-node-generate canvas-node-run"
          disabled={busy || adding || !endpointId}
          onPointerDown={stopPointer}
          onClick={() => run(false)}
        >
          {busy ? (
            <Loader2 size={14} className="is-spinning" aria-hidden="true" />
          ) : (
            <Wand2 size={14} aria-hidden="true" />
          )}
          {busy ? '生成中…' : hasResults ? '重新生成' : '立即生成'}
        </button>
        {hasDownstream && onRunDownstream && (
          <button
            type="button"
            className="canvas-node-chain-btn"
            disabled={busy || adding || pipelineBusy || !endpointId}
            title="运行本节点并自动串联运行下游节点"
            onPointerDown={stopPointer}
            onClick={onRunDownstream}
          >
            <Play size={12} aria-hidden="true" />
            运行下游
          </button>
        )}
      </div>

      {(notice || (terminal && result?.error)) && (
        <p className="canvas-node-error" role="alert">
          {notice || result?.error}
        </p>
      )}
      {busy && <p className="canvas-node-status">正在生成，结果将回填到本节点…</p>}
      {terminal && result && !hasResults && !result.error && (
        <p className="canvas-node-placeholder">暂无结果</p>
      )}
      {picking && (
        <AssetPicker
          title="选择参考图"
          limit={6 - data.inputAssetIds.length}
          excludedIds={data.inputAssetIds}
          onClose={() => setPicking(false)}
          onSelect={(images) => void addInputImages(images)}
        />
      )}
    </div>
  )
}

function ImageNodeResults({
  result,
  referenceAssetIds,
  onPreview,
  onReference,
  onRemove,
}: {
  result: CanvasImageNodeResult
  referenceAssetIds: string[]
  onPreview: (index: number) => void
  onReference: (assetId: string) => void
  onRemove: (path: string, assetId: string | null) => void
}) {
  return (
    <div className="canvas-node-results">
      {result.images.map((path, index) => {
        const assetId = assetIdFromContentPath(path)
        const isRef = assetId !== null && referenceAssetIds.includes(assetId)
        const meta = formatResultMeta(result.details?.find((detail) => detail.contentPath === path))
        return (
          <div key={path} className="canvas-node-result-item">
            <div className="canvas-node-result-media">
              <button
                type="button"
                className="canvas-node-result-preview-btn"
                aria-label="放大查看大图"
                title="点击放大查看"
                onPointerDown={stopPointer}
                onClick={() => onPreview(index)}
              >
                <AuthenticatedImage
                  path={path}
                  alt="生成结果"
                  className="canvas-node-result-image"
                />
              </button>
              {meta && <span className="canvas-node-result-info">{meta}</span>}
            </div>
            <div className="canvas-node-result-actions">
              <button
                type="button"
                className={`canvas-node-result-pin${isRef ? ' is-active' : ''}`}
                aria-label={isRef ? '取消作为参考' : '设为参考'}
                aria-pressed={isRef}
                title={isRef ? '已设为参考（点击取消）' : '设为参考'}
                onPointerDown={stopPointer}
                onClick={() => assetId && onReference(assetId)}
                disabled={!assetId}
              >
                <Pin size={13} aria-hidden="true" />
                <span>{isRef ? '已设参考' : '设参考'}</span>
              </button>
              <button
                type="button"
                className="canvas-node-result-zoom"
                aria-label="放大预览"
                title="放大预览"
                onPointerDown={stopPointer}
                onClick={() => onPreview(index)}
              >
                <Maximize2 size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="canvas-node-result-download"
                aria-label="下载结果图"
                title="下载"
                onPointerDown={stopPointer}
                onClick={() => {
                  void downloadProtectedAsset(path, `istudio-${assetId ?? 'image'}.png`).catch(
                    () => {},
                  )
                }}
              >
                <Download size={13} aria-hidden="true" />
                <span>下载</span>
              </button>
              <button
                type="button"
                className="canvas-node-result-remove"
                aria-label="删除结果图"
                title="删除"
                onPointerDown={stopPointer}
                onClick={() => onRemove(path, assetId)}
              >
                <Delete size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
