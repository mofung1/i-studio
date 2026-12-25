'use client'

import {
  ArrowLeftRight,
  Columns2,
  Download,
  ExternalLink,
  History,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useAccount } from '@/components/account-provider'
import { AuthenticatedImage, downloadProtectedAsset } from '@/components/authenticated-image'
import { ImageUploadDropArea } from '@/components/image-upload'
import { LazyImageComparison } from '@/components/image-comparison-button'
import { InfoDialog } from '@/components/info-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import { WorkbenchFrame } from '@/components/studio-frame'
import { enhancePrompt, getAccessToken } from '@/lib/api'
import type { ChatMessage } from '@/lib/chat-generation'
import { assetIdFromContentPath, createCanvas, newCanvasNode, saveCanvas } from '@/lib/canvas'
import { prepareGuestDraftLogin } from '@/lib/creation-drafts'
import { formatCredits } from '@/lib/credits'
import {
  creationImageTypes,
  isStoredImage,
  maxCreationImageSize,
  type CreationImage,
} from '@/lib/creation-images'
import type { GenerationModel } from '@/lib/contracts'
import { modelCompatibilityIssue } from '@/lib/generation-models'
import { downscaleImageFiles } from '@/lib/image-file'
import { comparisonCandidates, type ComparisonImage } from '@/lib/image-comparison'
import { formatLibraryDate } from '@/lib/library'
import { useGenerationCost } from '@/components/generation-cost'

import { GenerateBar } from './generate-bar'
import { GenerationSettings } from './image-parameters'
import { ImageLightbox } from './image-lightbox'
import { InspirationHandoffStatus } from './inspiration-template-notice'
import { ModelCompatibilityNotice } from './model-compatibility-notice'
import { PromptEditor } from './prompt-editor'
import { ReferenceUploader } from './reference-uploader'
import { styleOptions, type GeneralStyle } from './shared'
import { useChatSession } from './use-chat-session'
import { useInspirationHandoff } from './use-inspiration-handoff'
import { useModelCatalog } from './use-model-catalog'
import { activeTaskStatuses } from './use-task-history'

interface ChatImageWorkbenchProps {
  initialPrompt?: string
  initialModel?: string
  initialAspectRatio?: string
  initialResolution?: string
  initialCount?: string
}

type MascotPhase =
  | 'idle-home'
  | 'collapsing-to-run'
  | 'running-aside'
  | 'idle-docked'
  | 'running-home'

const statusLabels: Record<string, string> = {
  queued: '排队中，准备开始创作…',
  processing: '正在生成图像，请稍候…',
  waiting_provider: '正在等待生图服务响应…',
  failed: '本次生成未成功',
  cancelled: '任务已取消，积分已退回',
  expired: '任务已过期',
}

function groupSessionsByDate<T extends { updatedAt: string }>(items: T[]) {
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const dayMs = 24 * 60 * 60 * 1000
  const groups: Array<{ label: string; items: T[] }> = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '7 天内', items: [] },
    { label: '更早', items: [] },
  ]
  for (const item of items) {
    const t = new Date(item.updatedAt).getTime()
    if (!Number.isFinite(t) || t >= startToday) {
      groups[0]!.items.push(item)
    } else if (t >= startToday - dayMs) {
      groups[1]!.items.push(item)
    } else if (t >= startToday - 7 * dayMs) {
      groups[2]!.items.push(item)
    } else {
      groups[3]!.items.push(item)
    }
  }
  return groups.filter((g) => g.items.length > 0)
}

export function ChatImageWorkbench({
  initialPrompt = '',
  initialModel,
  initialAspectRatio = '3:4',
  initialResolution = '1K',
  initialCount = '1',
}: ChatImageWorkbenchProps) {
  const { account } = useAccount()
  const userInitial = account.user?.username?.trim().slice(0, 1).toUpperCase() || ''
  const router = useRouter()
  const pathname = usePathname() ?? '/studio'
  const searchParams = useSearchParams()
  const projectId = searchParams.get('projectId') ?? undefined
  const initialSessionId = searchParams.get('sessionId') ?? undefined

  const [prompt, setPrompt] = useState(initialPrompt)
  const [referenceFiles, setReferenceFiles] = useState<CreationImage[]>([])
  const [endpointId, setEndpointId] = useState('')
  const [model, setModel] = useState<GenerationModel>('')
  const [aspectRatio, setAspectRatio] = useState(initialAspectRatio || '3:4')
  const [resolution, setResolution] = useState(initialResolution || '1K')
  const [count, setCount] = useState(() => {
    const parsed = Number.parseInt(initialCount || '1', 10)
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 4 ? parsed : 1
  })
  const [style, setStyle] = useState<GeneralStyle>('unspecified')
  const [agentMode, setAgentMode] = useState(true)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [composerCollapsed, setComposerCollapsed] = useState(false)
  const [mascotPhase, setMascotPhase] = useState<MascotPhase>('idle-home')
  const [centerDragging, setCenterDragging] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; message: string } | null>(null)
  const [selectedThumbByMsg, setSelectedThumbByMsg] = useState<Record<string, number>>({})
  const [lightbox, setLightbox] = useState<{
    images: string[]
    index: number
    title: string
  } | null>(null)
  const [comparison, setComparison] = useState<{
    candidates: ComparisonImage[]
    initialLeft: string
    initialRight?: string
  } | null>(null)
  const [canvasBusyPath, setCanvasBusyPath] = useState('')

  const dockPromptCardRef = useRef<HTMLDivElement>(null)
  const composerAsideRef = useRef<HTMLElement>(null)
  const centerFileInputRef = useRef<HTMLInputElement>(null)
  const threadScrollRef = useRef<HTMLDivElement>(null)
  const threadInnerRef = useRef<HTMLDivElement>(null)
  const mascotTimersRef = useRef<number[]>([])
  const mascotTimingRef = useRef({ awayMs: 780, homeMs: 760 })
  const pinnedToBottomRef = useRef(true)
  const programmaticScrollRef = useRef(false)
  const [dockPromptHeight, setDockPromptHeight] = useState<number | null>(null)

  const catalog = useModelCatalog({
    initialModel,
    ready: true,
    restorationFailed: false,
    endpointId,
    setEndpointId,
    setModel,
  })

  const selectedModel = catalog.imageEndpoints.find((item) => item.id === endpointId)
  const cost = useGenerationCost(endpointId, count)

  const chat = useChatSession({
    projectId,
    initialSessionId,
    onRestoreSettings: (settings) => {
      if (settings.endpointId) setEndpointId(settings.endpointId)
      if (settings.model) setModel(settings.model)
      if (settings.aspectRatio) setAspectRatio(settings.aspectRatio)
      if (settings.resolution) setResolution(settings.resolution)
      if (typeof settings.count === 'number' && settings.count >= 1 && settings.count <= 4) {
        setCount(settings.count)
      }
      if (settings.style) setStyle(settings.style as GeneralStyle)
      if (typeof settings.agentEnabled === 'boolean') setAgentMode(settings.agentEnabled)
    },
  })

  const clearMascotTimers = useCallback(() => {
    for (const timer of mascotTimersRef.current) {
      window.clearTimeout(timer)
    }
    mascotTimersRef.current = []
  }, [])

  useEffect(() => clearMascotTimers, [clearMascotTimers])

  const scrollToLatest = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = threadScrollRef.current
    if (!el) return
    const targetTop = Math.max(0, el.scrollHeight - el.clientHeight)
    programmaticScrollRef.current = true
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: targetTop, behavior })
    } else {
      el.scrollTop = targetTop
    }
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false
    })
  }, [])

  const syncMascotAnchor = useCallback(() => {
    const scrollEl = threadScrollRef.current
    const composer = composerAsideRef.current
    if (!scrollEl || !composer) return
    const columnEl = composer.parentElement
    const h = composer.offsetHeight
    const w = composer.offsetWidth
    if (columnEl && w > 0 && h > 0) {
      const rightGap = Math.max(0, (columnEl.clientWidth - w) / 2)
      const restRight = Math.max(18, Math.round(rightGap + 24))
      const restBottom = Math.max(16, Math.round(columnEl.clientHeight - composer.offsetTop - 6))
      const travelDist = Math.max(80, restRight - 20)
      const awayMs = Math.round(Math.min(1150, Math.max(480, (travelDist / 520) * 1000)))
      const homeMs = Math.round(Math.min(1150, Math.max(480, (travelDist / 560) * 1000)))
      const leapDelayMs = Math.max(120, homeMs - 320)
      mascotTimingRef.current = { awayMs, homeMs }
      columnEl.style.setProperty('--chat-mascot-rest-right', `${restRight}px`)
      columnEl.style.setProperty('--chat-mascot-rest-bottom', `${restBottom}px`)
      columnEl.style.setProperty('--chat-mascot-away-duration', `${awayMs}ms`)
      columnEl.style.setProperty('--chat-mascot-home-duration', `${homeMs}ms`)
      columnEl.style.setProperty('--chat-mascot-leap-delay', `${leapDelayMs}ms`)
    }
    const clearance = composerCollapsed ? 28 : Math.max(188, Math.ceil((h || 142) + 52))
    scrollEl.style.setProperty('--chat-composer-clearance', `${clearance}px`)
    if (pinnedToBottomRef.current) {
      scrollToLatest('auto')
    }
  }, [composerCollapsed, scrollToLatest])

  const setComposerOpenState = useCallback(
    (collapsed: boolean) => {
      clearMascotTimers()
      syncMascotAnchor()
      const { awayMs, homeMs } = mascotTimingRef.current
      setComposerCollapsed(collapsed)
      if (collapsed) {
        setMascotPhase('collapsing-to-run')
        const startRunTimer = window.setTimeout(() => {
          setMascotPhase('running-aside')
        }, 260)
        const dockTimer = window.setTimeout(() => {
          setMascotPhase('idle-docked')
        }, 260 + awayMs)
        mascotTimersRef.current = [startRunTimer, dockTimer]
      } else {
        setMascotPhase((prev) => {
          if (prev === 'idle-home') return 'idle-home'
          const homeTimer = window.setTimeout(() => {
            setMascotPhase('idle-home')
          }, homeMs)
          mascotTimersRef.current = [homeTimer]
          return 'running-home'
        })
      }
    },
    [clearMascotTimers, syncMascotAnchor],
  )

  const inspiration = useInspirationHandoff({
    ready: true,
    onApply: (template) => {
      if (template.prompt) setPrompt(template.prompt)
      setComposerOpenState(false)
    },
  })

  const lastMessage = chat.messages[chat.messages.length - 1]
  const latestFeedSignature = `${chat.messages.length}:${lastMessage?.id ?? ''}:${lastMessage?.status ?? ''}:${lastMessage?.content.length ?? 0}:${lastMessage?.plan?.prompt?.length ?? 0}:${lastMessage?.task?.status ?? ''}:${lastMessage?.task?.resultImages?.length ?? 0}:${chat.isStreaming ? 1 : 0}`

  // Re-pin to bottom when switching sessions or loading history completes
  useEffect(() => {
    if (!chat.sessionLoading) {
      pinnedToBottomRef.current = true
      scrollToLatest('auto')
    }
  }, [chat.activeSessionId, chat.sessionLoading, scrollToLatest])

  // Follow streaming deltas, polling task updates, and generated images when pinned to bottom
  useEffect(() => {
    if (!pinnedToBottomRef.current) return
    const raf = window.requestAnimationFrame(() => {
      scrollToLatest(chat.messages.length <= 2 ? 'smooth' : 'auto')
    })
    return () => window.cancelAnimationFrame(raf)
  }, [latestFeedSignature, chat.messages.length, scrollToLatest])

  // Keep scrolling smoothly to bottom as images decode or composer resizes
  useEffect(() => {
    const inner = threadInnerRef.current
    const composer = composerAsideRef.current
    if (typeof ResizeObserver === 'undefined') return

    const innerObserver = inner
      ? new ResizeObserver(() => {
          if (pinnedToBottomRef.current) {
            scrollToLatest('auto')
          }
        })
      : null
    if (inner && innerObserver) innerObserver.observe(inner)

    syncMascotAnchor()
    const columnEl = composer?.parentElement ?? null
    const composerObserver = composer || columnEl ? new ResizeObserver(syncMascotAnchor) : null
    if (composer && composerObserver) composerObserver.observe(composer)
    if (columnEl && composerObserver) composerObserver.observe(columnEl)
    window.addEventListener('resize', syncMascotAnchor)

    return () => {
      innerObserver?.disconnect()
      composerObserver?.disconnect()
      window.removeEventListener('resize', syncMascotAnchor)
    }
  }, [scrollToLatest, syncMascotAnchor])

  useEffect(() => {
    const scrollEl = threadScrollRef.current
    const composer = composerAsideRef.current
    if (!scrollEl) return
    const height = composer?.getBoundingClientRect().height ?? 142
    const clearance = composerCollapsed ? 28 : Math.max(188, Math.ceil(height + 52))
    scrollEl.style.setProperty('--chat-composer-clearance', `${clearance}px`)
  }, [composerCollapsed])

  // Align parameters with model capabilities whenever endpoint changes.
  useEffect(() => {
    if (!selectedModel?.capabilities) return
    const caps = selectedModel.capabilities
    const defaultRatio = caps.aspectRatios[0]
    if (defaultRatio && !caps.aspectRatios.includes(aspectRatio)) {
      setAspectRatio(defaultRatio)
    }
    const defaultResolution = caps.resolutions[0]
    if (defaultResolution && !caps.resolutions.includes(resolution)) {
      setResolution(defaultResolution)
    }
  }, [selectedModel, aspectRatio, resolution])

  const modelParameters = {
    aspectRatio,
    resolution,
    hasImages: referenceFiles.length > 0,
    requiresImages: false,
    imageCount: referenceFiles.length,
    count,
    background: 'auto' as const,
    imageTask: 'generate' as const,
    quality: 'auto' as const,
    hasMask: false,
  }
  const compatibilityIssue = modelCompatibilityIssue(selectedModel, modelParameters)

  const effectiveAgentEnabled = agentMode && catalog.agentEnabled
  const placeholder = effectiveAgentEnabled
    ? '描述你想生成的画面，或直接对上一张图说修改要求（如：把背景换成海边）…'
    : '输入画面描述，如：微缩沿海小镇插画，温暖柔和阳光…'

  const startDockResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const target = event.currentTarget
    const pointerId = event.pointerId
    target.setPointerCapture?.(pointerId)
    const textarea = dockPromptCardRef.current?.querySelector<HTMLTextAreaElement>('textarea')
    const startHeight = textarea?.getBoundingClientRect().height ?? 42
    const startY = event.clientY
    const maxHeight = Math.max(180, Math.round(window.innerHeight * 0.45))
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(startHeight + (startY - moveEvent.clientY))
      setDockPromptHeight(Math.max(38, Math.min(maxHeight, next)))
    }
    const onUp = () => {
      target.releasePointerCapture?.(pointerId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  async function runEnhance(text: string) {
    if (!account.authenticated || !getAccessToken()) {
      const msg = '请先登录后再使用 AI 优化'
      setNotice({ kind: 'error', message: msg })
      throw new Error(msg)
    }
    if (!catalog.promptEnhanceEnabled) throw new Error('请先在设置中配置提示词 AI 服务')
    if (!catalog.promptVision && !text.trim()) {
      throw new Error('当前提示词模型不支持图片识别，请先输入大概的生图内容')
    }
    setNotice(null)
    const files = catalog.promptVision
      ? await Promise.all(
          referenceFiles
            .slice(0, 4)
            .map(async (img) =>
              isStoredImage(img) ? img : ((await downscaleImageFiles([img]))[0] ?? img),
            ),
        )
      : []
    try {
      const result = await enhancePrompt({
        target: 'prompt',
        text,
        files,
        context: { style },
      })
      return result.text
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI 处理失败，请稍后重试'
      if (message.includes('不足') || message.includes('登录') || message.includes('停用')) {
        setNotice({ kind: 'error', message })
      }
      throw err
    }
  }

  const focusComposer = useCallback(() => {
    setComposerOpenState(false)
    window.requestAnimationFrame(() => {
      const textarea = dockPromptCardRef.current?.querySelector<HTMLTextAreaElement>('textarea')
      textarea?.focus()
    })
  }, [setComposerOpenState])

  function acceptCenterFiles(selected: File[]) {
    if (!selected.length || selectedModel?.capabilities?.referenceImages === false) return
    if (referenceFiles.length >= 6) {
      setNotice({ kind: 'error', message: '参考素材最多支持 6 张，请先移除部分图片后再添加。' })
      setComposerOpenState(false)
      return
    }
    const valid = selected.filter(
      (file) => creationImageTypes.includes(file.type) && file.size <= maxCreationImageSize,
    )
    if (!valid.length) {
      setNotice({ kind: 'error', message: '仅支持 JPG / PNG / WebP，单张不超过 10 MB。' })
      return
    }
    setNotice(null)
    setReferenceFiles((prev) => [...prev, ...valid].slice(0, 6))
    focusComposer()
  }

  const handleSubmit = useCallback(
    async (overrideContent?: string) => {
      const text = (overrideContent ?? prompt).trim()
      if (!text && referenceFiles.length === 0) {
        setNotice({ kind: 'error', message: '请先输入画面描述或上传参考图片' })
        return
      }
      if (!account.authenticated || !getAccessToken()) {
        const query = searchParams.toString()
        const currentUrl = query ? `${pathname}?${query}` : pathname
        await prepareGuestDraftLogin(currentUrl).catch(() => {})
        router.push(`/login?next=${encodeURIComponent(currentUrl)}`)
        return
      }
      setNotice(null)
      pinnedToBottomRef.current = true
      const submittedPrompt = prompt
      const submittedRefs = referenceFiles
      if (!overrideContent) {
        setPrompt('')
        setReferenceFiles([])
      }
      try {
        await chat.sendMessage({
          content: text,
          files: overrideContent ? [] : submittedRefs,
          agentEnabled: effectiveAgentEnabled,
          settings: {
            endpointId,
            model,
            aspectRatio,
            resolution,
            count,
            style,
            agentEnabled: effectiveAgentEnabled,
          },
          expectedUnitPrice: cost.quote?.unitPriceMinor ?? selectedModel?.priceMinor,
        })
      } catch (reason) {
        if (!overrideContent) {
          setPrompt(submittedPrompt)
          setReferenceFiles(submittedRefs)
        }
        const message = reason instanceof Error ? reason.message : '发送失败，请稍后重试'
        if (message !== 'AUTH_REQUIRED' && !chat.messages.some((m) => m.status === 'error')) {
          setNotice({ kind: 'error', message })
        }
      }
    },
    [
      account.authenticated,
      aspectRatio,
      chat,
      cost.quote?.unitPriceMinor,
      count,
      effectiveAgentEnabled,
      endpointId,
      model,
      pathname,
      prompt,
      referenceFiles,
      resolution,
      router,
      searchParams,
      selectedModel?.priceMinor,
      style,
    ],
  )

  function handleUseAsReference(contentPath: string) {
    const assetId = assetIdFromContentPath(contentPath)
    if (!assetId) {
      setNotice({ kind: 'error', message: '暂不支持引用该图片' })
      return
    }
    setReferenceFiles((prev) => {
      if (prev.some((item) => isStoredImage(item) && item.assetId === assetId)) return prev
      return [
        ...prev.slice(0, 5),
        {
          kind: 'asset',
          assetId,
          name: '引用生成图',
          type: 'image/png',
          size: 0,
          width: 0,
          height: 0,
          contentPath,
          thumbnailPath: contentPath.replace(/\/content$/, '/thumbnail'),
        },
      ]
    })
    focusComposer()
  }

  async function handleSendToCanvas(contentPath: string, titleText: string) {
    if (canvasBusyPath) return
    setCanvasBusyPath(contentPath)
    try {
      const canvas = await createCanvas(titleText ? `对话创作：${titleText.slice(0, 16)}` : '对话创作画布')
      const node = newCanvasNode('image', 120, 100)
      node.data = { prompt: titleText || '', endpointId, model, aspectRatio, resolution, count: 1 }
      node.result = { status: 'succeeded', images: [contentPath] }
      await saveCanvas(canvas.id, {
        name: canvas.name,
        viewport: canvas.viewport,
        graph: { nodes: [node], edges: [] },
      })
      router.push(`/canvas/${encodeURIComponent(canvas.id)}`)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof Error ? reason.message : '导入画布失败' })
    } finally {
      setCanvasBusyPath('')
    }
  }

  function handleCompare(msg: ChatMessage, contentPath: string) {
    const refPaths = (msg.referenceAssets ?? []).map((item) => item.contentPath)
    const resultPaths = msg.task?.resultImages ?? []
    const candidates = comparisonCandidates(
      [...refPaths, ...resultPaths].map((path, index) => ({
        path,
        label: index < refPaths.length ? `参考图 ${index + 1}` : `生成结果 ${index - refPaths.length + 1}`,
      })),
    )
    if (!candidates.length) return
    setComparison({
      candidates,
      initialLeft: contentPath,
      initialRight: refPaths[0] ?? candidates.find((item) => item.path !== contentPath)?.path,
    })
  }

  const hasAnyActiveTask = useMemo(
    () => chat.messages.some((m) => m.task && activeTaskStatuses.has(m.task.status)),
    [chat.messages],
  )

  return (
    <WorkbenchFrame
      mode="general"
      task="product-main"
      projectId={projectId}
      panelOpen={true}
      jumpToSettings={false}
      mobileView={{ view: 'results', resultLabel: '对话', onChange: () => {} }}
      historyOpen={historyOpen}
      onShowDetails={() => setDetailsOpen(true)}
      onToggleHistory={() => setHistoryOpen((open) => !open)}
      onNewCreation={() => {
        chat.startNewChat()
        setPrompt('')
        setReferenceFiles([])
        setNotice(null)
      }}
    >
      <div className="chat-workspace-shell">
        {historyOpen && (
          <aside className="chat-history-drawer" aria-label="对话历史">
            <div className="chat-history-head">
              <strong>创作对话 ({chat.sessions.length})</strong>
              <button
                type="button"
                className="chat-history-close"
                aria-label="收起历史"
                onClick={() => setHistoryOpen(false)}
              >
                收起
              </button>
            </div>

            {chat.sessionsLoading ? (
              <p className="chat-history-empty">正在读取对话…</p>
            ) : chat.sessionsError ? (
              <p className="chat-history-empty" role="alert">
                {chat.sessionsError}
              </p>
            ) : !chat.sessions.length ? (
              <p className="chat-history-empty">
                {account.authenticated ? '发送第一条创作需求后，对话会自动保存在这里。' : '登录后自动保存你的多轮创作对话。'}
              </p>
            ) : (
              <div className="chat-history-scroll">
                {groupSessionsByDate(chat.sessions).map((group) => (
                  <div key={group.label} className="chat-history-group">
                    <span className="chat-history-group-label">{group.label}</span>
                    <ul className="chat-history-list">
                      {group.items.map((item) => (
                        <li
                          key={item.id}
                          className={`chat-history-item${chat.activeSessionId === item.id ? ' is-active' : ''}`}
                        >
                          <button
                            type="button"
                            className="chat-history-select"
                            onClick={() => {
                              void chat.openSession(item.id)
                            }}
                          >
                            <span className="chat-history-title">{item.title || '未命名对话'}</span>
                            <span className="chat-history-meta">
                              {item.messageCount} 条对话 · {formatLibraryDate(item.updatedAt)}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="chat-history-delete"
                            aria-label={`删除对话 ${item.title || '未命名'}`}
                            onClick={() => void chat.removeSession(item.id)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}

            <div className="chat-history-footer">
              <Link href="/assets?view=tasks">
                <History size={14} aria-hidden="true" />
                查看全部出图任务记录
              </Link>
            </div>
          </aside>
        )}

        <div className="chat-canvas-column">
          <main className="creation-canvas chat-canvas-stage" aria-label="对话生图工作台">

        <div
          ref={threadScrollRef}
          className="chat-thread-scroll"
          role="region"
          aria-label="创作对话流"
          onScroll={() => {
            if (programmaticScrollRef.current) return
            const el = threadScrollRef.current
            if (!el) return
            const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
            pinnedToBottomRef.current = distanceFromBottom <= 72
          }}
        >
          <div
            ref={threadInnerRef}
            className="chat-thread-inner"
            onLoadCapture={() => {
              if (pinnedToBottomRef.current) {
                scrollToLatest('auto')
              }
            }}
          >
            {chat.sessionLoading ? (
              <div className="chat-empty-state">
                <Loader2 size={24} className="animate-spin" aria-hidden="true" />
                <p>正在恢复对话上下文…</p>
              </div>
            ) : !chat.messages.length ? (
              <div className="chat-empty-starter">
                <InspirationHandoffStatus handoff={inspiration} />
                <div className={`chat-empty-frame-card${centerDragging ? ' is-dragging' : ''}`}>
                  <input
                    ref={centerFileInputRef}
                    type="file"
                    accept={creationImageTypes.join(',')}
                    multiple
                    hidden
                    aria-label="选择参考图片开始创作"
                    disabled={selectedModel?.capabilities?.referenceImages === false}
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? [])
                      event.currentTarget.value = ''
                      acceptCenterFiles(files)
                    }}
                  />
                  <ImageUploadDropArea
                    onFiles={acceptCenterFiles}
                    onDraggingChange={setCenterDragging}
                    disabled={selectedModel?.capabilities?.referenceImages === false}
                  >
                    <button
                      type="button"
                      className="chat-empty-frame-button"
                      disabled={selectedModel?.capabilities?.referenceImages === false}
                      onClick={() => centerFileInputRef.current?.click()}
                    >
                      <span className="chat-empty-frame-icon" aria-hidden="true">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                          <rect
                            x="3.5"
                            y="4.5"
                            width="15"
                            height="15"
                            rx="3.5"
                            stroke="currentColor"
                            strokeWidth="1.6"
                          />
                          <circle cx="8.2" cy="9.2" r="1.3" fill="currentColor" />
                          <path
                            d="M4.2 16.4 8.7 12.4a1 1 0 0 1 1.35.02l2.15 2.02a1 1 0 0 0 1.34.03l1.75-1.52a1 1 0 0 1 1.33.03L18.5 14.8"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <path
                            d="M19.5 2.2v3.6M17.7 4h3.6"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                          />
                        </svg>
                      </span>
                      <strong>上传或拖入参考图</strong>
                      <span className="chat-empty-frame-hint">
                        {selectedModel?.capabilities?.referenceImages === false
                          ? '当前模型暂不支持参考图，可直接输入文字描述'
                          : '点击选择或拖拽到此处，也可直接在下方输入描述'}
                      </span>
                      <span className="chat-empty-frame-formats">PNG · JPG · WEBP · 单张不超过 10 MB</span>
                    </button>
                  </ImageUploadDropArea>
                </div>
              </div>
            ) : (
              chat.messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="chat-turn is-user">
                      <div className="chat-user-bubble">
                        {msg.referenceAssets.length > 0 && (
                          <div className="chat-user-refs">
                            {msg.referenceAssets.map((ref) => (
                              <div key={ref.assetId} className="chat-user-ref-thumb">
                                <AuthenticatedImage
                                  path={ref.thumbnailPath || ref.contentPath}
                                  alt={ref.name || '参考图'}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        {msg.content && <p className="chat-user-text">{msg.content}</p>}
                      </div>
                      <div className="chat-avatar is-user" aria-hidden="true">
                        {userInitial ? <span>{userInitial}</span> : <User size={15} />}
                      </div>
                    </div>
                  )
                }

                const task = msg.task
                const images = task?.resultImages ?? []
                const activeIndex = Math.min(
                  selectedThumbByMsg[msg.id] ?? 0,
                  Math.max(0, images.length - 1),
                )
                const activeImage = images[activeIndex]
                const taskActive = task ? activeTaskStatuses.has(task.status) : false
                const isPlanning = msg.status === 'streaming' && !task && Boolean(msg.plan?.prompt)

                return (
                  <div key={msg.id} className="chat-turn is-assistant">
                    <div className="chat-avatar is-assistant" aria-hidden="true">
                      <img src="/images/studio-mascot.png" alt="" className="chat-avatar-mascot" />
                    </div>
                    <div className="chat-assistant-body">
                      {msg.content ? (
                        <p className="chat-assistant-text">
                          {msg.content}
                          {msg.status === 'streaming' && (
                            <span className="chat-stream-cursor" aria-hidden="true" />
                          )}
                        </p>
                      ) : msg.status === 'streaming' ? (
                        <p className="chat-assistant-text is-thinking">
                          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          <span>{effectiveAgentEnabled ? '正在理解需求并规划画面…' : '正在提交生图任务…'}</span>
                        </p>
                      ) : null}

                      {isPlanning && (
                        <div className="chat-task-progress">
                          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                          <span>正在下发生图任务…</span>
                        </div>
                      )}

                      {task && taskActive && (
                        <div className="chat-task-card is-loading">
                          <div className="chat-task-spinner">
                            <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                            <span>{statusLabels[task.status] ?? '正在生成…'}</span>
                          </div>
                          <button
                            type="button"
                            className="chat-task-cancel"
                            onClick={() => void chat.cancelTask(task.id)}
                          >
                            取消任务
                          </button>
                        </div>
                      )}

                      {task && !taskActive && images.length === 0 && (
                        <div className="chat-task-card is-failed" role="alert">
                          <span>{task.errorMessage || statusLabels[task.status] || '生成未完成'}</span>
                          <button
                            type="button"
                            className="studio-secondary"
                            onClick={() => void chat.retryTask(task.id)}
                          >
                            <RotateCcw size={13} aria-hidden="true" />
                            重试生成
                          </button>
                        </div>
                      )}

                      {msg.status === 'error' && msg.errorMessage && !task && (
                        <p className="chat-turn-error" role="alert">
                          {msg.errorMessage}
                        </p>
                      )}

                      {images.length > 0 && activeImage && (
                        <div className="chat-result-block">
                          <div className={`chat-result-stage${images.length > 1 ? ' has-strip' : ''}`}>
                            <button
                              type="button"
                              className="chat-result-main"
                              onClick={() =>
                                setLightbox({
                                  images,
                                  index: activeIndex,
                                  title: msg.plan?.prompt || msg.content || '生成结果',
                                })
                              }
                            >
                              <AuthenticatedImage
                                path={activeImage}
                                alt={msg.plan?.prompt || 'AI 生成结果'}
                              />
                              <span className="chat-result-badge">
                                {task?.input?.model || model || 'AI'} ·{' '}
                                {task?.input?.aspectRatio || aspectRatio} ·{' '}
                                {task?.input?.resolution || resolution}
                              </span>
                            </button>

                            {images.length > 1 && (
                              <div className="chat-result-strip" aria-label="切换本轮结果图">
                                {images.map((path, idx) => (
                                  <button
                                    key={path}
                                    type="button"
                                    className={idx === activeIndex ? 'is-selected' : ''}
                                    onClick={() =>
                                      setSelectedThumbByMsg((prev) => ({ ...prev, [msg.id]: idx }))
                                    }
                                    aria-label={`查看第 ${idx + 1} 张结果`}
                                  >
                                    <AuthenticatedImage
                                      path={path.replace(/\/content$/, '/thumbnail')}
                                      alt={`结果 ${idx + 1}`}
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="chat-result-actions">
                            <button
                              type="button"
                              className="is-primary-action"
                              onClick={() => handleUseAsReference(activeImage)}
                            >
                              <ArrowLeftRight size={13} aria-hidden="true" />
                              参考此图继续改
                            </button>
                            <button
                              type="button"
                              disabled={canvasBusyPath === activeImage}
                              onClick={() =>
                                void handleSendToCanvas(activeImage, msg.plan?.prompt || msg.content)
                              }
                            >
                              <ExternalLink size={13} aria-hidden="true" />
                              {canvasBusyPath === activeImage ? '正在打开…' : '去画布'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void downloadProtectedAsset(
                                  activeImage,
                                  `istudio-${task?.id ?? msg.id}-${activeIndex + 1}.png`,
                                )
                              }
                            >
                              <Download size={13} aria-hidden="true" />
                              下载
                            </button>
                            {(images.length > 1 || msg.referenceAssets.length > 0) && (
                              <button
                                type="button"
                                onClick={() => handleCompare(msg, activeImage)}
                              >
                                <Columns2 size={13} aria-hidden="true" />
                                对比
                              </button>
                            )}
                            {task && (
                              <button type="button" onClick={() => void chat.retryTask(task.id)}>
                                <RotateCcw size={13} aria-hidden="true" />
                                重做
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
            )}
            {notice && (
              <p className="chat-turn-error" role="alert">
                {notice.message}
              </p>
            )}
          </div>
        </div>
      </main>

      <button
        type="button"
        className={`chat-mascot-toggle is-${mascotPhase}${composerCollapsed ? ' is-docked-aside' : ''}`}
        aria-label={composerCollapsed ? '展开底部输入框' : '收起底部输入框'}
        aria-expanded={!composerCollapsed}
        title={composerCollapsed ? '点击跑回并展开输入框' : '点击收起输入框'}
        onClick={() => setComposerOpenState(!composerCollapsed)}
      >
        <img
          className="chat-mascot-idle"
          src="/images/studio-mascot.png"
          alt=""
          width={58}
          height={75}
          draggable={false}
          aria-hidden="true"
        />
        <span className="chat-mascot-run" aria-hidden="true" />
      </button>

      {/* Preserved Bottom Frosted Floating Composer */}
      <aside
        ref={composerAsideRef}
        className={`configuration-panel general-composer${composerCollapsed ? ' is-collapsed' : ''}`}
        aria-label="对话创作输入"
        aria-hidden={composerCollapsed || undefined}
      >
        <div
          className="general-composer-resize-handle"
          role="separator"
          aria-orientation="horizontal"
          aria-label="上下拖动调整输入框高度"
          onPointerDown={startDockResize}
        />

        <div className="composer-input-grid">
          <div className="composer-media">
            <ReferenceUploader
              files={referenceFiles}
              max={6}
              labelFor={(index) => `参考 ${index + 1}`}
              emptyTitle="参考素材"
              emptyHint="支持上传 JPG / PNG / WebP"
              acceptedHint="最多 6 张，单张不超过 10MB"
              collapseAt={2}
              disabledReason={
                selectedModel?.capabilities?.referenceImages === false
                  ? '当前模型不支持参考图输入'
                  : undefined
              }
              onChange={setReferenceFiles}
            />
          </div>

          <div ref={dockPromptCardRef} className="config-card config-card-prompt">
            <PromptEditor
              ariaLabel="画面描述"
              value={prompt}
              placeholder={placeholder}
              enhance={catalog.promptEnhanceEnabled ? runEnhance : undefined}
              enhanceLabel={
                catalog.promptEnhanceCostMinor > 0
                  ? `AI 优化提示词（消耗 ${formatCredits(catalog.promptEnhanceCostMinor)} ${catalog.creditName}）`
                  : 'AI 优化提示词'
              }
              enhanceIconOnly
              hideEnhanceFailure
              allowExpand={false}
              compact
              customHeight={dockPromptHeight}
              onChange={setPrompt}
              onSubmit={() => {
                if (!chat.isStreaming) void handleSubmit()
              }}
            />
          </div>
        </div>

        <div className="composer-control-row">
          <GenerationSettings
            compactPopover
            imageEndpoints={catalog.imageEndpoints}
            endpointId={endpointId}
            onSetEndpoint={catalog.selectEndpoint}
            modelsLoading={catalog.modelsLoading}
            modelsError={catalog.modelsError}
            onReloadModels={catalog.reloadModels}
            aspectRatio={aspectRatio}
            resolution={resolution}
            onSetAspectRatio={setAspectRatio}
            onSetResolution={setResolution}
            quantity={{ value: count, onChange: setCount }}
          >
            <label className="settings-field">
              <span>创作风格</span>
              <Select value={style} onValueChange={(v) => setStyle(v as GeneralStyle)}>
                <SelectTrigger aria-label="创作风格">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {styleOptions.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </GenerationSettings>

          <button
            type="button"
            className={`chat-agent-switch${effectiveAgentEnabled ? ' is-on' : ''}`}
            aria-pressed={effectiveAgentEnabled}
            disabled={!catalog.agentEnabled}
            title={
              catalog.agentEnabled
                ? '开启后由 AI 对话规划、看图修改并推荐下一步建议；关闭后直接将输入送往生图模型'
                : '后台暂未配置文本 AI 服务，当前将直接按输入生成'
            }
            onClick={() => setAgentMode((prev) => !prev)}
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>生图 Agent</span>
            <span className="chat-agent-pill" aria-hidden="true">
              <span className="chat-agent-knob" />
            </span>
          </button>
        </div>

        <ModelCompatibilityNotice
          model={selectedModel}
          parameters={modelParameters}
          onApply={(next) => {
            if (next.aspectRatio) setAspectRatio(next.aspectRatio)
            if (next.resolution) setResolution(next.resolution)
          }}
        />

        <GenerateBar
          modelId={endpointId}
          title="图片"
          expectedCount={count}
          aspectRatio={aspectRatio}
          resolution={resolution}
          notice={null}
          isSubmitting={chat.isStreaming}
          isGenerating={hasAnyActiveTask}
          aiEnabled={catalog.aiEnabled}
          disabledReason={compatibilityIssue}
          onSubmit={() => void handleSubmit()}
          hideCost
          iconOnlySubmit
        />
      </aside>
        </div>
      </div>

      {detailsOpen && (
        <InfoDialog
          title="当前对话创作参数"
          subtitle={selectedModel?.name || model || '未选择模型'}
          hideActions
          onClose={() => setDetailsOpen(false)}
        >
          <dl className="library-parameters">
            <div>
              <dt>对话模式</dt>
              <dd>{effectiveAgentEnabled ? '生图 Agent（多轮规划 + SSE）' : '直出生图'}</dd>
            </div>
            <div>
              <dt>模型</dt>
              <dd>{selectedModel?.name || model || '未选择'}</dd>
            </div>
            <div>
              <dt>尺寸比例 / 清晰度</dt>
              <dd>
                {aspectRatio} / {resolution}
              </dd>
            </div>
            <div>
              <dt>每次出图张数</dt>
              <dd>{count} 张</dd>
            </div>
            <div>
              <dt>参考素材数</dt>
              <dd>{referenceFiles.length} 张</dd>
            </div>
          </dl>
        </InfoDialog>
      )}

      {lightbox && (
        <ImageLightbox
          path={lightbox.images[lightbox.index] ?? ''}
          alt={lightbox.title}
          filename={`istudio-chat-${lightbox.index + 1}`}
          hasPrev={lightbox.index > 0}
          hasNext={lightbox.index < lightbox.images.length - 1}
          onPrev={() =>
            setLightbox((prev) => (prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null))
          }
          onNext={() =>
            setLightbox((prev) =>
              prev ? { ...prev, index: Math.min(prev.images.length - 1, prev.index + 1) } : null,
            )
          }
          onClose={() => setLightbox(null)}
        />
      )}

      {comparison && (
        <LazyImageComparison
          candidates={comparison.candidates}
          initialLeft={comparison.initialLeft}
          initialRight={comparison.initialRight}
          onClose={() => setComparison(null)}
        />
      )}
    </WorkbenchFrame>
  )
}
