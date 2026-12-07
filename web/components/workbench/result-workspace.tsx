'use client'

import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Download,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import {
  AuthenticatedImage,
  downloadProtectedAsset,
  useProtectedImageUrl,
} from '@/components/authenticated-image'
import { ImageComparisonButton } from '@/components/image-comparison-button'
import { useAccount } from '@/components/account-provider'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { apiBaseUrl, cancelGenerationTask, getAccessToken, readApiError } from '@/lib/api'
import { formatCredits } from '@/lib/credits'
import { clothingModelRecipe, detailPageRecipe, productMainRecipe } from '@/lib/commerce-recipe'
import { FrontendRequestError, frontendRequest } from '@/lib/frontend-request'
import { comparisonCandidates, comparisonReferences } from '@/lib/image-comparison'

import type { CommerceTaskType } from '@/lib/contracts'

import { GenerationFilmstrip } from './generation-filmstrip'
import { GenerationLoading } from './generation-loading'
import { FailureNotice } from './failure-notice'
import { HistoryDrawer } from './history-drawer'
import { ImageLightbox } from './image-lightbox'
import { ImageViewport } from './image-viewport'
import { RedoImageDialog } from './redo-image-dialog'
import { moduleLabel, taskMeta, type WorkbenchMode } from './shared'
import { workbenchPanelIds } from './use-workbench-mobile-view'
import { activeTaskStatuses, taskModeLabel, type HistoryTask } from './use-task-history'
import {
  generationStatusLabels,
  type InlineGenerationTask,
  type SubmitImageRedo,
} from './use-generation-task'

/** 图片来源：决定「用作参考图」跳到哪个生图配置页 */
export interface ImageSource {
  mode: WorkbenchMode
  taskType: CommerceTaskType
}

interface ResultWorkspaceProps {
  mode: WorkbenchMode
  task: CommerceTaskType
  aspectRatio: string
  resolution: string
  expectedCount: number
  /** 提交生成时快照的产出张数：生成中修改参数不会影响加载占位数量 */
  generatingCount: number | null
  resultHistory: InlineGenerationTask[]
  activeResultIndex: number
  activeResult: InlineGenerationTask | null
  generationTask: InlineGenerationTask | null
  isGenerating: boolean
  isSubmitting: boolean
  /** 历史记录抽屉 */
  historyOpen: boolean
  historyTask: HistoryTask | null
  loadingHistoryConfigId: string | null
  isRegeneratingHistory: boolean
  onToggleHistory: () => void
  onSelectHistory: (task: HistoryTask) => void
  onExitHistoryView: () => void
  onLoadHistoryConfig: (task: HistoryTask) => void
  onRegenerateFromHistory: (task: HistoryTask) => void
  /** 删除一条历史记录 */
  onDeleteHistoryTask: (task: HistoryTask) => Promise<void>
  onUseImageAsReference: (path: string, source: ImageSource) => void
  onSetActiveResultIndex: (updater: (index: number) => number) => void
  /** 重新生成（是否二次确认由父级决定） */
  onRegenerate: () => void
  onRedoImage?: SubmitImageRedo
  isRecipe?: boolean
  onConfigure?: () => void
  starter?: ReactNode
}

const MAX_SKELETONS = 8
const groupTitles: Partial<Record<CommerceTaskType, string>> = {
  'product-main': productMainRecipe.title,
  'detail-page': detailPageRecipe.title,
  'clothing-set': '服装组图',
}

interface RedoSelection {
  taskId: string
  assetId: string
  modelId: string
  label: string
}

interface PreviewImage {
  group: string
  path: string
  source: string
}

interface LoadedPreview extends PreviewImage {
  width: number
  height: number
}

type ArchiveDownload = { taskId: string } & (
  | { imageCount: number; expectedCount: number }
  | { error: string }
)

interface TaskCancellation {
  taskId: string
  phase: 'confirm' | 'sending' | 'requested'
  error?: string
}

/** 结果工作区：当前任务结果、历史记录与图片查看。 */
export const ResultWorkspace = memo(function ResultWorkspace({
  mode,
  task,
  aspectRatio,
  resolution,
  expectedCount,
  generatingCount,
  resultHistory,
  activeResultIndex,
  activeResult,
  generationTask,
  isGenerating,
  isSubmitting,
  historyOpen,
  historyTask,
  loadingHistoryConfigId,
  isRegeneratingHistory,
  onToggleHistory,
  onSelectHistory,
  onExitHistoryView,
  onLoadHistoryConfig,
  onRegenerateFromHistory,
  onDeleteHistoryTask,
  onUseImageAsReference,
  onSetActiveResultIndex,
  onRegenerate,
  onRedoImage,
  isRecipe,
  onConfigure,
  starter,
}: ResultWorkspaceProps) {
  const currentTask = taskMeta[task]
  const title = mode === 'general' ? '通用生图' : currentTask.title

  const [activeImageIndex, setActiveImageIndex] = useState(0)
  // 从「最近生成」里指定了具体某张图时，切版本后要落在这张图上而不是第一张
  const pendingImageRef = useRef<{ taskId: string; index: number } | null>(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [downloadError, setDownloadError] = useState<{ taskId?: string; message: string } | null>(
    null,
  )
  const [downloadGroupBusy, setDownloadGroupBusy] = useState(false)
  const [archiveDownload, setArchiveDownload] = useState<ArchiveDownload | null>(null)
  const [redoSelection, setRedoSelection] = useState<RedoSelection | null>(null)
  const [dismissedEmptyTaskId, setDismissedEmptyTaskId] = useState<string | null>(null)
  const [cancellation, setCancellation] = useState<TaskCancellation | null>(null)
  const [redoOriginBusy, setRedoOriginBusy] = useState(false)
  const [redoOriginError, setRedoOriginError] = useState('')
  const redoOriginRequest = useRef<AbortController | null>(null)
  const resultHeader = useRef<HTMLElement>(null)
  const [loadedPreview, setLoadedPreview] = useState<LoadedPreview | null>(null)
  const [failedPreview, setFailedPreview] = useState<PreviewImage | null>(null)

  const { account } = useAccount()
  const isHistoryView = Boolean(historyTask)
  const cancellableTaskId =
    !isHistoryView &&
    isGenerating &&
    generationTask &&
    activeTaskStatuses.has(generationTask.status)
      ? generationTask.id
      : null
  const currentCancellation = cancellation?.taskId === cancellableTaskId ? cancellation : null
  const failedGeneration =
    !isGenerating && generationTask?.status !== 'succeeded' ? generationTask : null
  // 已取消且无成片的任务、失败的单张重做均显示自己的状态，直到用户选择旧成片。
  const emptyTerminalTask =
    failedGeneration &&
    (failedGeneration.status === 'cancelled' || failedGeneration.input?.redoSourceTaskId) &&
    !failedGeneration.resultImages?.length &&
    failedGeneration.id !== dismissedEmptyTaskId
      ? failedGeneration
      : null
  const failedRedo = emptyTerminalTask?.input?.redoSourceTaskId ? emptyTerminalTask : null
  const displayTask =
    historyTask ?? (isGenerating ? generationTask : (emptyTerminalTask ?? activeResult))
  const isCancelled = displayTask?.status === 'cancelled'
  const displayTaskId = displayTask?.id
  const images = displayTask?.resultImages ?? []
  const displayModules = displayTask?.resultModules
  const imageDetails = displayTask?.resultDetails
  const generationTotal = generationTask?.input?.count ?? generatingCount ?? expectedCount
  const safeIndex = Math.min(activeImageIndex, Math.max(images.length - 1, 0))
  const heroImage = images[safeIndex] ?? ''
  const actualDetail = imageDetails?.find((item) => item.contentPath === heroImage)
  const hasResults = images.length > 0
  const displayInput = displayTask?.input
  const displayRatio = displayInput?.aspectRatio ?? aspectRatio
  const displayResolution = displayInput?.resolution ?? resolution
  const heroGroup = displayTaskId ?? 'current'
  const {
    source: heroSource,
    resolvedPath,
    state: heroState,
    retry: retryHero,
  } = useProtectedImageUrl(heroImage, heroGroup)
  const selectedPreview =
    heroState === 'loaded' && resolvedPath === heroImage && heroSource
      ? { group: heroGroup, path: heroImage, source: heroSource }
      : null
  // 保留已完成浏览器加载的旧图，等新图触发 load 后再把同一个节点切到前台。
  const visiblePreview =
    loadedPreview?.group === heroGroup && images.includes(loadedPreview.path) ? loadedPreview : null
  if (loadedPreview && !visiblePreview) setLoadedPreview(null)
  const heroFailed =
    heroState === 'failed' ||
    (selectedPreview !== null &&
      failedPreview?.group === heroGroup &&
      failedPreview.path === selectedPreview.path &&
      failedPreview.source === selectedPreview.source)
  const heroReady =
    !heroFailed &&
    selectedPreview !== null &&
    visiblePreview?.path === selectedPreview.path &&
    visiblePreview.source === selectedPreview.source
  const previews: PreviewImage[] = visiblePreview ? [visiblePreview] : []
  if (selectedPreview && !heroReady && !heroFailed) previews.push(selectedPreview)
  const visibleIndex =
    visiblePreview && !heroFailed ? images.indexOf(visiblePreview.path) : safeIndex

  const [ratioWidth, ratioHeight] = displayRatio.split(':').map(Number)
  const heroRatio = ratioWidth && ratioHeight ? ratioWidth / ratioHeight : 1
  const imageRatio = visiblePreview ? visiblePreview.width / visiblePreview.height : heroRatio
  const generatingImages = Math.min(Math.max(generationTotal, 1), MAX_SKELETONS)
  const displayedFailure =
    displayTask && displayTask.status !== 'succeeded' && !activeTaskStatuses.has(displayTask.status)
      ? displayTask
      : null
  const failureTask =
    displayedFailure ??
    (!isHistoryView &&
    !failedGeneration?.input?.redoSourceTaskId &&
    failedGeneration?.status !== 'cancelled'
      ? failedGeneration
      : null)
  const failureMessage =
    failureTask && !isCancelled ? failureTask.errorMessage || '供应商未返回错误详情，请重试。' : ''
  const deliveryTask = displayTask ?? failureTask
  const billing = deliveryTask?.billing
  const requestedCount =
    billing?.quantity ??
    deliveryTask?.input?.count ??
    (isGenerating && !isHistoryView ? generationTotal : undefined)
  const deliveredCount = deliveryTask?.resultImages?.length ?? 0
  const redoInput = displayInput?.redoSourceTaskId ? displayInput : undefined

  // 跨工具历史重做生成的任务仍归属于原电商工具。
  const imageSource: ImageSource =
    isHistoryView || displayInput?.redoSourceTaskId
      ? {
          mode: displayInput?.mode === 'commerce' ? 'commerce' : 'general',
          taskType:
            (displayInput && 'taskType' in displayInput
              ? (displayInput.taskType as CommerceTaskType)
              : undefined) ?? 'product-main',
        }
      : { mode, taskType: task }
  const comparisonSources = comparisonReferences(
    displayInput,
    imageSource.taskType === 'clothing-set' ? '服装原图' : '商品原图',
  )
  const comparisonImages = useMemo(
    () =>
      comparisonCandidates([
        ...images.map((path, index) => ({ path, label: `当前结果 · 第 ${index + 1} 张` })),
        ...comparisonSources,
        ...resultHistory.flatMap((item, index) =>
          (item.resultImages ?? []).map((path, imageIndex) => ({
            path,
            label: `版本 ${index + 1} · 第 ${imageIndex + 1} 张`,
          })),
        ),
      ]),
    [images, comparisonSources, resultHistory],
  )
  const productOriginals =
    imageSource.mode === 'commerce' && comparisonImages.some(({ path }) => path === heroImage)
      ? comparisonSources.filter(
          ({ path, isProductOriginal }) => isProductOriginal && path !== heroImage,
        )
      : []
  const [productOriginal, ...fallbackOriginals] = productOriginals
  const referenceTarget =
    imageSource.mode === 'general'
      ? '通用生图'
      : (taskMeta[imageSource.taskType]?.title ?? '电商设计')
  const referenceTitle = `用作「${referenceTarget}」的参考图`
  const isGeneratedClothing =
    displayInput &&
    'clothingModelSource' in displayInput &&
    displayInput.clothingModelSource === 'generated'
  const plannedCount = displayInput?.count ?? (isGenerating && !isHistoryView ? generationTotal : 0)
  const viewingRecipe = !isHistoryView && isRecipe
  const isClothing = imageSource.taskType === 'clothing-set'
  const useClothingRecipeTitle =
    isClothing && (isGeneratedClothing || (!displayInput && viewingRecipe))
  const archiveTitle = useClothingRecipeTitle
    ? clothingModelRecipe.title
    : groupTitles[imageSource.taskType]
  const groupTitle =
    imageSource.mode === 'commerce' &&
    !displayInput?.redoSourceTaskId &&
    (!historyTask || historyTask.input.taskType) &&
    (viewingRecipe || isClothing || plannedCount > 1 || images.length > 1)
      ? archiveTitle
      : undefined
  const partialGroup = displayTask?.status !== 'succeeded' || plannedCount > images.length
  const archiveResult = archiveDownload?.taskId === displayTaskId ? archiveDownload : null
  const archiveError = archiveResult && 'error' in archiveResult ? archiveResult.error : ''
  const downloadedArchive = archiveResult && 'imageCount' in archiveResult ? archiveResult : null
  const archiveMissing = downloadedArchive
    ? downloadedArchive.expectedCount - downloadedArchive.imageCount
    : Math.max(0, plannedCount - images.length)
  const archiveWarning = archiveError !== '' || archiveMissing > 0
  const missingNotice = archiveMissing > 0 ? `，缺少 ${archiveMissing} 张` : ''
  let archiveNotice = ''
  if (archiveError) {
    archiveNotice = archiveError
  } else if (downloadedArchive) {
    archiveNotice = `ZIP 已打包 ${downloadedArchive.imageCount} / ${downloadedArchive.expectedCount} 张${missingNotice}。`
  } else if (archiveMissing > 0 && (!isGenerating || isHistoryView)) {
    archiveNotice = `本套已有 ${images.length} / ${plannedCount} 张成片${missingNotice}。`
  }
  const currentModule = displayModules?.[safeIndex] ?? ''
  // 删除或缺失一张结果后，图片下标可能已经与原拍摄顺序不同。
  const shot =
    isGeneratedClothing && displayInput.clothingPlan?.length === images.length
      ? displayInput.clothingPlan[safeIndex]
      : undefined
  const imageLabel =
    shot?.moduleKey === currentModule
      ? shot.label
      : moduleLabel(imageSource.taskType, currentModule)
  const redoAssetId = /^\/v1\/assets\/([\w-]+)\/content$/.exec(heroImage)?.[1]
  const redoModelId = displayInput?.endpointId
  const redoCandidate: RedoSelection | null =
    onRedoImage &&
    displayTaskId &&
    redoAssetId &&
    redoModelId &&
    !activeTaskStatuses.has(displayTask?.status ?? '') &&
    imageSource.mode === 'commerce' &&
    imageLabel &&
    (imageSource.taskType === 'product-main' ||
      imageSource.taskType === 'detail-page' ||
      isGeneratedClothing)
      ? { taskId: displayTaskId, assetId: redoAssetId, modelId: redoModelId, label: imageLabel }
      : null
  useEffect(() => {
    const pending = pendingImageRef.current
    setActiveImageIndex(pending && pending.taskId === displayTaskId ? pending.index : 0)
    pendingImageRef.current = null
    setLightboxOpen(false)
  }, [displayTaskId])

  useEffect(() => {
    setRedoOriginBusy(false)
    setRedoOriginError('')
    return () => redoOriginRequest.current?.abort()
  }, [displayTaskId, isHistoryView])

  // 生成完成后刷新历史抽屉，新结果会立刻出现在记录里
  useEffect(() => {
    if (!isGenerating && generationTask) setRefreshKey((value) => value + 1)
  }, [generationTask?.id, generationTask?.status, isGenerating])

  async function confirmCancellation() {
    if (currentCancellation?.phase !== 'confirm') return
    const { taskId } = currentCancellation
    const pending: TaskCancellation = { taskId, phase: 'sending' }
    setCancellation(pending)
    try {
      await cancelGenerationTask(taskId)
      // 取消接口也会接受刚刚完成的任务，最终状态和结算仍由轮询确认。
      setCancellation((current) => (current === pending ? { taskId, phase: 'requested' } : current))
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          resultHeader.current?.focus({ preventScroll: true })
        }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '取消失败，请稍后重试'
      setCancellation((current) =>
        current === pending ? { taskId, phase: 'confirm', error: message } : current,
      )
    }
  }

  function downloadCurrent() {
    if (!heroReady) return
    const prefix = displayTaskId?.slice(0, 8)
    downloadImage(heroImage, `istudio-${prefix ?? 'result'}-${safeIndex + 1}.png`)
  }

  function downloadImage(path: string, filename: string) {
    setDownloadError(null)
    void downloadProtectedAsset(path, filename).catch(() =>
      setDownloadError({ taskId: displayTaskId, message: '下载失败，请检查连接后重试' }),
    )
  }

  async function downloadGroup(id: string, title: string) {
    setDownloadError(null)
    setArchiveDownload(null)
    setDownloadGroupBusy(true)
    try {
      const token = getAccessToken()
      const response = await fetch(
        `${apiBaseUrl}/v1/generation/tasks/${encodeURIComponent(id)}/download`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      if (!response.ok) throw new Error(await readApiError(response, '图组下载失败'))
      const imageCount = Number(response.headers.get('X-Archive-Image-Count'))
      const expectedCount = Number(response.headers.get('X-Archive-Expected-Count'))
      if (
        !Number.isSafeInteger(imageCount) ||
        imageCount < 1 ||
        !Number.isSafeInteger(expectedCount) ||
        expectedCount < imageCount
      ) {
        throw new Error('无法确认 ZIP 的图片数量，请重试')
      }
      const archive = await response.blob()
      if (getAccessToken() !== token) throw new Error('账号已切换，请重新下载')
      const missing = expectedCount - imageCount
      const suffix = missing > 0 ? `-缺${missing}张` : ''
      const url = URL.createObjectURL(archive)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${title}${suffix}.zip`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      setArchiveDownload({ taskId: id, imageCount, expectedCount })
    } catch (error) {
      setArchiveDownload({
        taskId: id,
        error: error instanceof Error ? error.message : '图组下载失败',
      })
    } finally {
      setDownloadGroupBusy(false)
    }
  }

  async function openRedoOrigin() {
    const id = redoInput?.redoSourceTaskId
    if (!id || redoOriginBusy) return
    const originalAssetId = redoInput.redoSourceAssetId
    const unavailableMessage = '原版图片已删除或不可用'
    redoOriginRequest.current?.abort()
    const controller = new AbortController()
    redoOriginRequest.current = controller
    setRedoOriginBusy(true)
    setRedoOriginError('')
    try {
      const { task: origin } = await frontendRequest<{ task: HistoryTask }>(
        `generation/tasks/${encodeURIComponent(id)}`,
        { signal: controller.signal },
        '原版读取失败，请重试',
      )
      if (controller.signal.aborted) return
      const originalImages = origin.resultImages ?? []
      const originalIndex = originalAssetId
        ? originalImages.indexOf(`/v1/assets/${originalAssetId}/content`)
        : originalImages.length === 1 && (origin.input?.count ?? 1) === 1
          ? 0
          : -1
      if (originalIndex < 0) {
        setRedoOriginError(unavailableMessage)
        return
      }
      if (origin.id === displayTaskId) setActiveImageIndex(originalIndex)
      else pendingImageRef.current = { taskId: origin.id, index: originalIndex }
      onSelectHistory(origin)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason instanceof FrontendRequestError && reason.status === 404) {
        setRedoOriginError(unavailableMessage)
      } else {
        setRedoOriginError(reason instanceof Error ? reason.message : '原版读取失败，请重试')
      }
    } finally {
      if (!controller.signal.aborted) {
        redoOriginRequest.current = null
        setRedoOriginBusy(false)
      }
    }
  }

  function cancelRedoOrigin() {
    redoOriginRequest.current?.abort()
    redoOriginRequest.current = null
    setRedoOriginBusy(false)
    setRedoOriginError('')
  }

  function step(direction: -1 | 1) {
    const next = safeIndex + direction
    if (next < 0 || next >= images.length) return
    setActiveImageIndex(next)
  }

  const recentHistory =
    !isGenerating && resultHistory.length > 0 ? (
      <GenerationFilmstrip
        initiallyExpanded={mode === 'general'}
        onViewAll={onToggleHistory}
        items={resultHistory}
        activeIndex={isHistoryView || emptyTerminalTask ? -1 : activeResultIndex}
        activeImageIndex={safeIndex}
        onSelect={(resultIndex, imageIndex) => {
          const result = resultHistory[resultIndex]
          if (!result) return
          cancelRedoOrigin()
          if (emptyTerminalTask) setDismissedEmptyTaskId(emptyTerminalTask.id)
          if (result.id === displayTaskId) {
            setActiveImageIndex(imageIndex)
            pendingImageRef.current = null
          } else {
            pendingImageRef.current = { taskId: result.id, index: imageIndex }
          }
          if (isHistoryView) onExitHistoryView()
          onSetActiveResultIndex(() => resultIndex)
        }}
      />
    ) : null

  const groupGeneralActions = mode === 'general' && imageSource.mode === 'general'
  const downloadAction = (
    <button
      type="button"
      className="studio-secondary"
      disabled={!heroReady}
      onClick={downloadCurrent}
    >
      <Download size={15} aria-hidden="true" />
      下载图片
    </button>
  )
  const referenceAction = (
    <button
      type="button"
      className="studio-secondary"
      disabled={!heroReady}
      title={referenceTitle}
      onClick={() => onUseImageAsReference(heroImage, imageSource)}
    >
      <ImageIcon size={15} aria-hidden="true" />
      用作参考图
    </button>
  )
  const fullscreenAction = (
    <button
      type="button"
      className="studio-secondary result-fullscreen-command"
      disabled={!heroReady}
      onClick={() => setLightboxOpen(true)}
    >
      <Maximize2 size={15} aria-hidden="true" />
      全屏查看
    </button>
  )
  const compareAction = (
    <ImageComparisonButton
      candidates={comparisonImages}
      initialLeft={productOriginal?.path ?? heroImage}
      initialRight={productOriginal ? heroImage : undefined}
      originalFallbackPaths={fallbackOriginals.map(({ path }) => path)}
      disabled={!heroReady}
    />
  )

  return (
    <section
      className="creation-canvas result-workspace"
      id={workbenchPanelIds.results}
      tabIndex={-1}
      aria-label={mode === 'commerce' ? '电商效果与生成结果' : '生成结果'}
    >
      <header className="result-head" ref={resultHeader} tabIndex={-1}>
        <h2 className="workbench-card-title">
          <span>
            <ImageIcon size={15} aria-hidden="true" />
          </span>
          {mode === 'commerce' &&
          !isGenerating &&
          !hasResults &&
          !failureMessage &&
          !isHistoryView &&
          !isCancelled
            ? '效果示例'
            : '生成结果'}
        </h2>
        <div className="result-meta">
          {isHistoryView && historyTask ? (
            <>
              <span className="meta-chip">
                历史记录 · {taskModeLabel(historyTask.input)} · {images.length} 张
              </span>
              <button
                type="button"
                className="meta-action is-primary"
                title="用该记录配置重新生成图片"
                disabled={isRegeneratingHistory}
                onClick={() => onRegenerateFromHistory(historyTask)}
              >
                {isRegeneratingHistory ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw size={14} aria-hidden="true" />
                )}
                重新生成
              </button>
              <button
                type="button"
                className="meta-action"
                onClick={() => {
                  cancelRedoOrigin()
                  onExitHistoryView()
                }}
              >
                回到当前任务
              </button>
            </>
          ) : (
            <>
              {hasResults && !isGenerating && !isCancelled && (
                <span className="meta-chip is-status">
                  <Check size={12} aria-hidden="true" />
                  {displayTask?.status === 'succeeded' ? '生成完成' : '部分完成'}
                </span>
              )}
              {isGenerating && (
                <span className="meta-chip is-status">
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  {generationStatusLabels[generationTask?.status ?? ''] ?? '任务处理中'}
                </span>
              )}
              {(hasResults || isGenerating) && (
                <>
                  <span className="meta-chip">{displayRatio}</span>
                  <span className="meta-chip">请求档位 {displayResolution}</span>
                  {cancellableTaskId ? (
                    <button
                      type="button"
                      className="meta-action"
                      disabled={currentCancellation?.phase === 'requested'}
                      onClick={() =>
                        setCancellation({ taskId: cancellableTaskId, phase: 'confirm' })
                      }
                    >
                      {currentCancellation?.phase === 'requested' ? '正在取消…' : '取消任务'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="meta-action is-primary"
                      title="用当前创作设置重新生成"
                      disabled={isSubmitting || isGenerating}
                      onClick={onRegenerate}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      重新生成
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {hasResults && isCancelled && (
            <span className="meta-chip" role="status">
              已取消
            </span>
          )}
          {redoInput?.redoSourceTaskId && (
            <button
              type="button"
              className="meta-action"
              onClick={() => void openRedoOrigin()}
              disabled={redoOriginBusy}
            >
              {redoOriginBusy ? '正在查看原版…' : '查看原版'}
            </button>
          )}
        </div>
      </header>

      {(requestedCount || billing) && (
        <div className="result-delivery" role="status">
          {requestedCount && (
            <span>
              已交付{' '}
              <strong>
                {deliveredCount} / {requestedCount}
              </strong>{' '}
              张
            </span>
          )}
          {billing?.settled ? (
            <span>
              扣除 <strong>{formatCredits(billing.chargedMinor)}</strong> {account.creditName}，退回{' '}
              <strong>{formatCredits(billing.refundedMinor)}</strong> {account.creditName}
            </span>
          ) : (
            billing && (
              <span>
                预留 <strong>{formatCredits(billing.reservedMinor)}</strong> {account.creditName}
              </span>
            )
          )}
        </div>
      )}
      {downloadError && downloadError.taskId === displayTaskId && (
        <p className="form-notice error" role="alert">
          {downloadError.message}
        </p>
      )}
      {redoOriginError && (
        <p className="form-notice error" role="alert">
          {redoOriginError}
        </p>
      )}

      <div className={`result-layout${recentHistory ? ' has-recent-history' : ''}`}>
        <div className="result-body">
          {isGenerating && !isHistoryView && !hasResults && (
            <div className="result-generating">
              <div className={`result-stage${generatingImages > 1 ? ' has-strip' : ''}`}>
                {/* 占位尺寸与生成后的主图一致：同比例、同最大高度 */}
                <ImageViewport aspectRatio={heroRatio} loading>
                  <GenerationLoading
                    status={generationTask?.status ?? 'processing'}
                    count={generationTotal}
                  />
                </ImageViewport>
                {generatingImages > 1 && (
                  <div className="result-strip-skeleton" aria-hidden="true">
                    {Array.from({ length: generatingImages }, (_, index) => (
                      <span key={index} className="generation-pending-thumbnail">
                        <span>{index + 1}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {isGenerating && !isHistoryView && hasResults && (
            <p className="form-notice" role="status" aria-live="polite" aria-atomic="true">
              已保存 {images.length} / {generationTotal} 张，可先查看和下载；其余图片仍在生成。
            </p>
          )}

          {!isGenerating && !hasResults && !isHistoryView && !isCancelled && (
            <div className={failureMessage ? 'result-empty result-empty-message' : 'result-empty'}>
              {failureMessage ? (
                <FailureNotice
                  message={failureMessage}
                  title={
                    failedRedo
                      ? failedRedo.status === 'failed'
                        ? '单张重做失败'
                        : '单张重做未完成'
                      : undefined
                  }
                />
              ) : starter ? (
                starter
              ) : (
                <img
                  className="empty-creation-image"
                  src="/empty-creation.svg"
                  width={420}
                  height={280}
                  alt="暂无生成结果，黑白抽象画幅空态插画"
                  draggable={false}
                />
              )}
              {onConfigure && !failedRedo && (
                <button type="button" className="studio-secondary" onClick={onConfigure}>
                  上传服装，开始规划
                </button>
              )}
            </div>
          )}

          {isCancelled && !hasResults && (
            <div className="result-empty result-empty-message" role="status">
              <span className="result-empty-icon">
                <CircleStop size={22} aria-hidden="true" />
              </span>
              <h2>任务已取消</h2>
            </div>
          )}

          {isHistoryView && !hasResults && !isCancelled && (
            <div className="result-empty result-empty-message">
              <span className="result-empty-icon">
                <AlertTriangle size={22} aria-hidden="true" />
              </span>
              <h2>
                {historyTask?.status === 'failed'
                  ? redoInput
                    ? '单张重做失败'
                    : '这条记录生成失败'
                  : '这条记录还没有生成结果'}
              </h2>
              <p>
                {historyTask?.status === 'failed'
                  ? '可以回到当前任务调整设置后重新生成。'
                  : '任务可能还在进行中，稍后刷新历史记录再看。'}
              </p>
              {historyTask?.errorMessage && (
                <FailureNotice message={historyTask.errorMessage} compact={Boolean(redoInput)} />
              )}
            </div>
          )}

          {failureMessage && hasResults && !isHistoryView && !isGenerating && (
            <FailureNotice message={failureMessage} compact />
          )}

          {heroImage !== '' && (
            <div className="result-result">
              <div
                className={`result-image-toolbar${groupGeneralActions ? ' is-grouped' : ''}`}
                role="group"
                aria-label="图片查看操作"
              >
                <span className="result-image-info" aria-live="polite">
                  <strong>
                    {visibleIndex + 1} / {images.length}
                  </strong>
                  {heroReady && (
                    <span>
                      实际 {visiblePreview.width} × {visiblePreview.height} px
                    </span>
                  )}
                  {heroReady && actualDetail?.elapsedMs != null && (
                    <span>生成耗时 {(actualDetail.elapsedMs / 1000).toFixed(1)} 秒</span>
                  )}
                </span>
                <div className="result-image-commands">
                  {groupGeneralActions ? (
                    <>
                      <div className="result-image-action-group" role="group" aria-label="使用图片">
                        {downloadAction}
                        {referenceAction}
                      </div>
                      <div
                        className="result-image-action-group is-view-group"
                        role="group"
                        aria-label="查看图片"
                      >
                        {fullscreenAction}
                        {compareAction}
                      </div>
                    </>
                  ) : (
                    <>
                      {downloadAction}
                      {groupTitle && displayTaskId && (
                        <button
                          type="button"
                          className="studio-secondary"
                          disabled={downloadGroupBusy}
                          onClick={() => void downloadGroup(displayTaskId, groupTitle)}
                        >
                          <Download size={15} aria-hidden="true" />
                          {downloadGroupBusy
                            ? '打包中…'
                            : partialGroup
                              ? '下载已完成图片'
                              : '下载整套'}
                        </button>
                      )}
                      {redoCandidate && (
                        <button
                          type="button"
                          className="studio-secondary"
                          disabled={!heroReady || isGenerating || isSubmitting}
                          onClick={() => setRedoSelection(redoCandidate)}
                        >
                          <RotateCcw size={15} aria-hidden="true" />
                          只重做这张
                        </button>
                      )}
                      {fullscreenAction}
                      {referenceAction}
                      {compareAction}
                    </>
                  )}
                </div>
                {groupTitle && (
                  <p
                    className={`form-notice result-archive-notice ${
                      archiveNotice ? (archiveWarning ? 'error' : 'success') : 'sr-only'
                    }`}
                    role={archiveError ? 'alert' : 'status'}
                  >
                    {archiveNotice && (
                      <>
                        {archiveWarning ? (
                          <AlertTriangle size={15} aria-hidden="true" />
                        ) : (
                          <Check size={15} aria-hidden="true" />
                        )}
                        <span>{archiveNotice}</span>
                      </>
                    )}
                  </p>
                )}
              </div>
              <div className={`result-stage${images.length > 1 ? ' has-strip' : ''}`}>
                <div
                  className={`result-image-area${images.length > 1 ? ' has-navigation' : ''}`}
                  role="group"
                  aria-label="生成图片查看区域"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault()
                      step(event.key === 'ArrowLeft' ? -1 : 1)
                    }
                  }}
                >
                  <ImageViewport aspectRatio={imageRatio}>
                    {previews.length > 0 && (
                      <button
                        key={heroGroup}
                        type="button"
                        className="result-hero-open"
                        disabled={!heroReady}
                        aria-label={heroReady ? `放大查看第 ${safeIndex + 1} 张` : undefined}
                        title={heroReady ? '点击查看大图' : undefined}
                        onClick={() => setLightboxOpen(true)}
                      >
                        {previews.map((preview) => {
                          const loaded = preview === visiblePreview
                          const show = loaded && !heroFailed
                          const selected =
                            preview.path === selectedPreview?.path &&
                            preview.source === selectedPreview.source
                          return (
                            <img
                              key={JSON.stringify([preview.path, preview.source])}
                              className={`result-hero-image${show ? '' : ' is-preloading'}`}
                              data-loaded={loaded || undefined}
                              src={preview.source}
                              alt={show ? `AI 生成结果 ${visibleIndex + 1}` : ''}
                              onLoad={({ currentTarget: image }) => {
                                if (selected && image.naturalWidth > 0 && image.naturalHeight > 0)
                                  setLoadedPreview({
                                    ...preview,
                                    width: image.naturalWidth,
                                    height: image.naturalHeight,
                                  })
                              }}
                              onError={() => {
                                if (selected) setFailedPreview(preview)
                              }}
                            />
                          )
                        })}
                        {heroReady && (
                          <span className="result-hero-zoom" aria-hidden="true">
                            <Maximize2 size={17} />
                          </span>
                        )}
                      </button>
                    )}
                    {!heroReady && (
                      <div
                        className={`result-hero-pending${visiblePreview && !heroFailed ? ' is-switching' : ''}`}
                        role={heroFailed ? 'alert' : 'status'}
                      >
                        <span>
                          {heroFailed
                            ? '图片加载失败'
                            : visiblePreview
                              ? '正在切换图片…'
                              : '正在加载图片…'}
                          {heroFailed && (
                            <button
                              type="button"
                              onClick={() => {
                                setFailedPreview(null)
                                retryHero()
                              }}
                              title="重新加载"
                              aria-label="重新加载结果图"
                            >
                              <RefreshCw size={16} aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      </div>
                    )}

                    {heroReady && imageLabel && <span className="module-badge">{imageLabel}</span>}
                  </ImageViewport>
                  {images.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="image-side-nav is-prev"
                        aria-label="上一张"
                        disabled={safeIndex === 0}
                        onClick={() => step(-1)}
                      >
                        <ChevronLeft size={20} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="image-side-nav is-next"
                        aria-label="下一张"
                        disabled={safeIndex === images.length - 1}
                        onClick={() => step(1)}
                      >
                        <ChevronRight size={20} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>

                {images.length > 1 && (
                  <ol className="result-strip" aria-label="本次生成的图片">
                    {images.map((path, index) => (
                      <li key={path}>
                        <button
                          type="button"
                          aria-pressed={index === safeIndex}
                          className={index === safeIndex ? 'selected' : ''}
                          aria-label={`查看第 ${index + 1} 张`}
                          onClick={() => setActiveImageIndex(index)}
                        >
                          <AuthenticatedImage path={path} alt={`第 ${index + 1} 张缩略图`} />
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>
        {recentHistory}
      </div>

      <HistoryDrawer
        open={historyOpen}
        mode={mode}
        task={task}
        selectedId={historyTask?.id ?? null}
        loadingConfigId={loadingHistoryConfigId}
        refreshKey={refreshKey}
        onClose={onToggleHistory}
        onSelect={(record) => {
          cancelRedoOrigin()
          onSelectHistory(record)
        }}
        onDownload={downloadImage}
        onUseAsReference={onUseImageAsReference}
        onLoadConfig={onLoadHistoryConfig}
        onRegenerate={onRegenerateFromHistory}
        onDelete={onDeleteHistoryTask}
      />

      {currentCancellation && currentCancellation.phase !== 'requested' && (
        <ConfirmDialog
          title="取消这次生成？"
          description={`已交付的图片可以继续下载，未交付部分的预留${account.creditName}会退回。`}
          confirmLabel="确认取消"
          busy={currentCancellation.phase === 'sending'}
          error={currentCancellation.error}
          onCancel={() => setCancellation(null)}
          onConfirm={() => void confirmCancellation()}
        />
      )}

      {redoSelection && onRedoImage && (
        <RedoImageDialog
          modelId={redoSelection.modelId}
          imageLabel={redoSelection.label}
          busy={isGenerating || isSubmitting}
          onCancel={() => setRedoSelection(null)}
          onSubmit={async (requirements, quote) => {
            await onRedoImage(
              redoSelection.taskId,
              { assetId: redoSelection.assetId, requirements },
              quote,
            )
            setRedoSelection(null)
            onExitHistoryView()
            requestAnimationFrame(() => resultHeader.current?.focus())
          }}
        />
      )}

      {lightboxOpen && heroImage && (
        <ImageLightbox
          path={heroImage}
          alt={`${title}生成结果 ${safeIndex + 1}`}
          filename={`istudio-${displayTaskId?.slice(0, 8) ?? 'result'}-${safeIndex + 1}`}
          fullscreen
          hasPrev={images.length > 1 && safeIndex > 0}
          hasNext={images.length > 1 && safeIndex < images.length - 1}
          onPrev={images.length > 1 ? () => step(-1) : undefined}
          onNext={images.length > 1 ? () => step(1) : undefined}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </section>
  )
})
