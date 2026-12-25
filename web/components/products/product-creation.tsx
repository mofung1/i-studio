'use client'

import { useEffect, useRef, useState } from 'react'
import { Columns2, Download, ImagePlus, RefreshCw, SlidersHorizontal } from 'lucide-react'
import {
  AuthenticatedImage,
  downloadProtectedAsset,
  useProtectedImageUrl,
} from '@/components/authenticated-image'
import { useAccount } from '@/components/account-provider'
import { useGenerationCost } from '@/components/generation-cost'
import { GenerationFooter } from '@/components/generation-footer'
import { ImageComparisonDialog } from '@/components/image-comparison-dialog'
import { LibrarySelect } from '@/components/library-controls'
import {
  generationStatusLabels,
  useGenerationTask,
} from '@/components/workbench/use-generation-task'
import { getAccessToken, uploadAsset } from '@/lib/api'
import type { ImageBackground, ImageQuality, ImageTask } from '@/lib/contracts'
import {
  compatibleImageParameters,
  maskEditResolution,
  maskEditResolutions,
  modelCompatibilityIssue,
  type PublicImageModel,
} from '@/lib/generation-models'
import {
  productApi,
  productPurposes,
  productPurposeLabel,
  productCreationDraftKey,
  restoreProductCreationDraft,
  type CommerceProduct,
  type ProductPurpose,
  type ProductVersion,
} from '@/lib/products'
import { ProductMaskEditor } from './product-mask-editor'
import styles from './products.module.css'

export function ProductCreation({
  product,
  dirty,
  editorBusy,
  models,
  showForm = true,
  showVersions = true,
  inlineMask = false,
  onProductUpdated,
}: {
  product: CommerceProduct
  dirty: boolean
  editorBusy: boolean
  models: PublicImageModel[]
  showForm?: boolean
  showVersions?: boolean
  inlineMask?: boolean
  onProductUpdated: (product: CommerceProduct) => void
}) {
  const { account } = useAccount()
  const owner = account.user?.id ?? ''
  const [initial] = useState(() => restoreProductCreationDraft(owner, product.id))
  const [purpose, setPurpose] = useState<ProductPurpose>(initial.purpose)
  const [instructions, setInstructions] = useState(initial.instructions)
  const [modelId, setModelId] = useState(initial.modelId)
  const [aspectRatio, setAspectRatio] = useState<string>(initial.aspectRatio)
  const [resolution, setResolution] = useState<string>(initial.resolution)
  const [count, setCount] = useState(initial.count)
  const [background, setBackground] = useState<ImageBackground>(initial.background)
  const [imageTask, setImageTask] = useState<ImageTask>(initial.imageTask)
  const [quality, setQuality] = useState<ImageQuality>(initial.quality)
  const [versions, setVersions] = useState<ProductVersion[]>([])
  const [versionId, setVersionId] = useState('')
  const [nextCursor, setNextCursor] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const [adopting, setAdopting] = useState('')
  const [editing, setEditing] = useState<ProductVersion | null>(null)
  const [comparison, setComparison] = useState<ProductVersion | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const active = useRef(true)
  const editTrigger = useRef<HTMLButtonElement>(null)
  const generation = useGenerationTask(`product:${product.id}`)
  const eligibleModels = models.filter((item) => item.capabilities?.referenceImages !== false)
  const selected = eligibleModels.find((item) => item.id === modelId)
  const aspectRatios = selected?.capabilities?.aspectRatios ?? [
    '1:1',
    '2:3',
    '3:4',
    '4:3',
    '9:16',
    '16:9',
  ]
  const resolutions = selected?.capabilities?.resolutions ?? ['1K', '2K', '4K']
  const maskResolutions = selected?.capabilities?.maskEditResolutions
  const selectableResolutions = editing
    ? maskEditResolutions(resolutions, maskResolutions)
    : resolutions
  const cost = useGenerationCost(showForm ? selected?.id : undefined, count)
  const pending = generation.isSubmitting || generation.isGenerating
  const supportsBackground = Boolean(selected?.capabilities?.transparentBackground)
  const supportsUpscale = Boolean(selected?.capabilities?.upscale)
  const supportsQuality =
    selected?.capabilities?.quality === 'low' ||
    selected?.capabilities?.quality === 'medium' ||
    selected?.capabilities?.quality === 'high'
  const imageCount = product.productAssetIds.length + product.referenceAssetIds.length
  const compatibility = modelCompatibilityIssue(selected, {
    aspectRatio,
    resolution,
    hasImages: true,
    requiresImages: true,
    imageCount,
    count,
    background,
    imageTask,
    quality,
    hasMask: false,
  })
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(
        productCreationDraftKey(owner, product.id),
        JSON.stringify({
          purpose,
          instructions,
          modelId,
          aspectRatio,
          resolution,
          count,
          background,
          imageTask,
          quality,
        }),
      )
    } catch {
      /* Saved product records and generation tasks remain available on the server. */
    }
  }, [
    owner,
    product.id,
    purpose,
    instructions,
    modelId,
    aspectRatio,
    resolution,
    count,
    background,
    imageTask,
    quality,
  ])
  useEffect(() => {
    // Missing capabilities (older API response or failed catalog request) must
    // not silently reset restored background/upscale/quality preferences.
    if (!selected?.capabilities) return
    if (background !== 'auto' && !supportsBackground) setBackground('auto')
    if (imageTask !== 'generate' && !supportsUpscale) setImageTask('generate')
    if (quality !== 'auto' && !supportsQuality) setQuality('auto')
  }, [
    selected,
    background,
    imageTask,
    quality,
    supportsBackground,
    supportsUpscale,
    supportsQuality,
  ])
  useEffect(() => {
    if (modelId) return
    const model = eligibleModels.find((item) => item.isDefault) ?? eligibleModels[0]
    if (model) {
      setModelId(model.id)
      const values = compatibleImageParameters(model, { aspectRatio, resolution })
      setAspectRatio(values.aspectRatio)
      setResolution(values.resolution)
    }
  }, [models, modelId])
  useEffect(() => {
    if (!showVersions) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    productApi
      .versions(product.id, '', controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setVersions(data.versions ?? [])
        setNextCursor(data.nextCursor ?? '')
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : '图片读取失败')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [product.id, revision, showVersions])
  const delivered = generation.generationTask?.resultImages?.length ?? 0
  useEffect(() => {
    if (delivered || generation.generationTask?.status === 'succeeded') {
      setVersionId('')
      setRevision((value) => value + 1)
    }
  }, [generation.generationTask?.id, generation.generationTask?.status, delivered])

  async function more() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const data = await productApi.versions(product.id, nextCursor)
      if (!active.current) return
      setVersions((items) => [
        ...items,
        ...data.versions.filter((item) => !items.some((old) => old.assetId === item.assetId)),
      ])
      setNextCursor(data.nextCursor ?? '')
    } catch (error) {
      if (active.current) setError(error instanceof Error ? error.message : '读取失败')
    } finally {
      if (active.current) setLoadingMore(false)
    }
  }
  async function submit(mask?: File, editInstructions?: string): Promise<boolean> {
    if (!selected || dirty || editorBusy || pending) return false
    let submitted = false
    setError('')
    setNotice('')
    let maskAssetId: string | undefined
    if (mask) {
      maskAssetId = await uploadAsset(mask, getAccessToken())
      if (!active.current) return false
    }
    await generation.submit({
      productFiles: [],
      referenceFiles: [],
      buildPayload: () => ({
        mode: 'general',
        model: selected.model,
        endpointId: selected.id,
        aspectRatio,
        resolution: mask
          ? maskEditResolution(resolution, resolutions, maskResolutions)
          : resolution,
        count: mask ? 1 : count,
        ...(mask ? {} : imageTask === 'upscale' ? { imageTask } : {}),
        ...(background !== 'auto' ? { background } : {}),
        ...(quality !== 'auto' ? { quality } : {}),
        prompt: editInstructions || instructions || productPurposeLabel(purpose),
        referenceAssetIds: [],
        style: 'unspecified',
        referenceStrength: 'high',
        productId: product.id,
        productVersion: product.version,
        productPurpose: mask && editing ? editing.purpose : purpose,
        productInstructions: editInstructions ?? instructions,
        ...(product.projectId ? { projectId: product.projectId } : {}),
        ...(mask && editing ? { parentAssetId: editing.assetId, maskAssetId } : {}),
      }),
      onAuthRequired: () => setError('登录状态已失效，请重新登录'),
      onSubmitted: () => {
        submitted = true
      },
    })
    return submitted
  }
  async function adopt(version: ProductVersion) {
    setAdopting(version.assetId)
    setError('')
    setNotice('')
    const token = getAccessToken()
    try {
      const data = await productApi.adopt(product.id, version.assetId)
      if (!active.current || token !== getAccessToken()) return
      onProductUpdated(data.product)
      setNotice(`已将这张图片设为${productPurposeLabel(version.purpose)}的采用版本`)
    } catch (error) {
      if (active.current) setError(error instanceof Error ? error.message : '采用失败')
    } finally {
      if (active.current) setAdopting('')
    }
  }
  const blocked = dirty
    ? '档案有未保存的修改，请先保存再生成。'
    : !product.productAssetIds.length
      ? '请在商品档案中添加至少 1 张商品原图。'
      : !selected
        ? '暂无支持商品参考图的可用模型。'
        : compatibility
  const preview = versions.find((version) => version.assetId === versionId) ?? versions[0]
  const adopted = preview && product.adoptedAssetIds?.[preview.purpose] === preview.assetId
  const canEdit = Boolean(selected?.capabilities?.maskEditing)
  return (
    <>
      <section
        className={styles.creation}
        aria-label="选择用途与生成"
        hidden={!showForm || Boolean(editing)}
      >
        <div className={styles.sectionHead}>
          <h2>生成候选</h2>
        </div>
        <div className={styles.purposes} role="group" aria-label="图片用途">
          {productPurposes.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={purpose === item.value}
              onClick={() => setPurpose(item.value)}
              disabled={pending}
            >
              <strong>{item.label}</strong>
              <span>{item.description}</span>
            </button>
          ))}
        </div>
        <label className={styles.instruction}>
          补充要求（选填）
          <textarea
            value={instructions}
            rows={3}
            maxLength={2000}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="描述本次想要的场景、构图和光线。商品资料会自动带入。"
            disabled={pending}
          />
        </label>
        <div className={styles.settings}>
          <label>
            生图模型
            <LibrarySelect
              label="生图模型"
              placeholder="选择模型"
              value={selected?.id ?? ''}
              options={eligibleModels.map(({ id, name }) => [id, name] as const)}
              disabled={pending || !eligibleModels.length}
              onChange={(value) => {
                const next = eligibleModels.find((item) => item.id === value)
                setModelId(value)
                const parameters = compatibleImageParameters(next, { aspectRatio, resolution })
                setAspectRatio(parameters.aspectRatio)
                setResolution(parameters.resolution)
              }}
            />
          </label>
          <label>
            画面比例
            <LibrarySelect
              label="画面比例"
              placeholder={aspectRatio}
              value={aspectRatios.includes(aspectRatio) ? aspectRatio : ''}
              options={aspectRatios.map((ratio) => [ratio, ratio] as const)}
              disabled={pending}
              onChange={setAspectRatio}
            />
          </label>
          <label>
            清晰度
            <LibrarySelect
              label="清晰度"
              placeholder={resolution}
              value={selectableResolutions.includes(resolution) ? resolution : ''}
              options={selectableResolutions.map((value) => [value, value] as const)}
              disabled={pending}
              onChange={setResolution}
            />
          </label>
          <label>
            生成张数
            <LibrarySelect
              label="生成张数"
              value={String(count)}
              options={[1, 2, 3, 4].map((value) => [String(value), `${value} 张`] as const)}
              disabled={pending}
              onChange={(value) => setCount(Number(value))}
            />
          </label>
          {supportsUpscale && (
            <label>
              生成任务
              <LibrarySelect
                label="生成任务"
                value={imageTask}
                options={[
                  ['generate', '标准生成'],
                  ['upscale', '高清放大'],
                ]}
                disabled={pending}
                onChange={(value) => {
                  const next = value as ImageTask
                  setImageTask(next)
                  if (next === 'upscale') {
                    setBackground('auto')
                    setQuality('auto')
                    setCount(1)
                  }
                }}
              />
            </label>
          )}
          {supportsBackground && (
            <label>
              背景
              <LibrarySelect
                label="背景"
                value={background}
                options={[
                  ['auto', '默认'],
                  ['transparent', '透明背景'],
                  ['opaque', '不透明背景'],
                ]}
                disabled={pending || imageTask === 'upscale'}
                onChange={(value) => setBackground(value as ImageBackground)}
              />
            </label>
          )}
          {supportsQuality && (
            <label>
              画质档位
              <LibrarySelect
                label="画质档位"
                value={quality}
                options={[
                  ['auto', '默认'],
                  ['low', '低'],
                  ['medium', '中'],
                  ['high', '高'],
                ]}
                disabled={pending || imageTask === 'upscale'}
                onChange={(value) => setQuality(value as ImageQuality)}
              />
            </label>
          )}
        </div>
        <footer className={styles.generateFooter}>
          <GenerationFooter
            cost={cost}
            label={
              generation.isSubmitting
                ? '正在提交…'
                : generation.isGenerating
                  ? '正在生成…'
                  : `生成${productPurposeLabel(purpose)}`
            }
            busy={pending}
            disabled={Boolean(blocked) || pending || editorBusy}
            onSubmit={() => void submit()}
          >
            {blocked && (
              <p role="status" className={styles.hint}>
                {blocked}
              </p>
            )}
            {pending && (
              <p className={styles.hint} role="status">
                {generationStatusLabels[generation.generationTask?.status ?? ''] ||
                  '正在提交生成任务'}
                。离开页面后任务仍会继续。
              </p>
            )}
            {generation.notice && (
              <p
                role={generation.notice.kind === 'error' ? 'alert' : 'status'}
                className={generation.notice.kind === 'error' ? styles.error : styles.notice}
              >
                {generation.notice.message}
              </p>
            )}
            {generation.generationTask?.errorMessage && !pending && (
              <p className={styles.error} role="alert">
                {generation.generationTask.errorMessage}
              </p>
            )}
          </GenerationFooter>
        </footer>
      </section>
      <section className={styles.versions} aria-label="商品图片版本" hidden={!showVersions}>
        <div className={styles.sectionHead}>
          <h2>候选与采用版本</h2>
          <button
            className={styles.iconButton}
            type="button"
            aria-label="刷新商品图片版本"
            disabled={loading}
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        </div>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className={styles.notice}>
            {notice}
          </p>
        )}
        {loading && !versions.length ? (
          <p role="status" className={styles.empty}>
            正在读取图片版本…
          </p>
        ) : !preview ? (
          <div className={styles.empty}>
            <ImagePlus size={26} aria-hidden="true" />
            <strong>暂无候选图片</strong>
            <p>生成候选后，可在这里比较、修改与采用。</p>
          </div>
        ) : (
          <article className={styles.candidate}>
            <div className={styles.versionImage}>
              <AuthenticatedImage
                key={preview.assetId}
                path={preview.thumbnailPath || preview.contentPath}
                alt={`${product.name} · ${productPurposeLabel(preview.purpose)}`}
              />
            </div>
            <div className={styles.versionStrip} role="group" aria-label="候选图片">
              {versions.map((version, index) => (
                <CandidateThumbnail
                  key={version.assetId}
                  version={version}
                  index={index}
                  active={version.assetId === preview.assetId}
                  onChoose={() => setVersionId(version.assetId)}
                />
              ))}
            </div>
            <div className={styles.versionMeta}>
              <span>用途</span>
              <strong>{productPurposeLabel(preview.purpose)}</strong>
              {adopted && <span className={styles.adoptedBadge}>已采用</span>}
              {preview.width > 0 && preview.height > 0 && (
                <span>
                  {preview.width} × {preview.height}
                </span>
              )}
              {preview.parentAssetId && <span>局部修改版本</span>}
            </div>
            <div className={styles.versionActions}>
              <button
                type="button"
                className="studio-secondary"
                onClick={() => setComparison(preview)}
              >
                <Columns2 size={14} aria-hidden="true" />
                对比图
              </button>
              <button
                ref={editTrigger}
                type="button"
                className="studio-secondary"
                disabled={!canEdit || pending || dirty || editorBusy || (inlineMask && !!editing)}
                title={
                  !canEdit
                    ? '当前模型暂未开放局部修改，请选择支持的模型'
                    : dirty
                      ? '请先保存商品档案'
                      : '涂抹需要修改的区域'
                }
                onClick={() => {
                  generation.setNotice(null)
                  setEditing(preview)
                }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                局部修改
              </button>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`下载${productPurposeLabel(preview.purpose)}图片`}
                onClick={() => {
                  void downloadProtectedAsset(
                    preview.contentPath,
                    `${product.name}-${productPurposeLabel(preview.purpose)}.png`,
                  ).catch((error) => setError(error instanceof Error ? error.message : '下载失败'))
                }}
              >
                <Download size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={adopted ? 'studio-secondary' : 'studio-primary'}
                disabled={Boolean(adopting) || adopted}
                onClick={() => void adopt(preview)}
              >
                {adopting === preview.assetId ? '保存中…' : adopted ? '当前采用' : '采用此图'}
              </button>
            </div>
          </article>
        )}
        {nextCursor && (
          <div className={styles.loadMore}>
            <button className="studio-secondary" disabled={loadingMore} onClick={() => void more()}>
              {loadingMore ? '正在加载…' : '加载更多版本'}
            </button>
          </div>
        )}
      </section>
      {editing && selected && (
        <ProductMaskEditor
          key={editing.assetId}
          inline={inlineMask}
          hidden={!showVersions}
          version={editing}
          modelId={selected.id}
          modelName={selected.name}
          submissionError={
            generation.notice?.kind === 'error' ? generation.notice.message : undefined
          }
          onSubmit={(mask, text) => submit(mask, text)}
          onClose={() => {
            setEditing(null)
            if (inlineMask && showVersions)
              window.requestAnimationFrame(() =>
                editTrigger.current?.focus({ preventScroll: true }),
              )
          }}
        />
      )}
      {comparison && (
        <ImageComparisonDialog
          candidates={[
            ...product.productAssetIds.slice(0, 1).map((assetId) => ({
              id: assetId,
              path: `/v1/assets/${encodeURIComponent(assetId)}/content`,
              label: '商品原图',
            })),
            ...versions.map((version) => ({
              id: version.assetId,
              path: version.contentPath,
              label: `${productPurposeLabel(version.purpose)}${product.adoptedAssetIds?.[version.purpose] === version.assetId ? '（已采用）' : ''}`,
            })),
          ]}
          initialLeft={comparison.contentPath}
          initialRight={
            comparison.parentAssetId
              ? `/v1/assets/${encodeURIComponent(comparison.parentAssetId)}/content`
              : product.productAssetIds[0]
                ? `/v1/assets/${encodeURIComponent(product.productAssetIds[0])}/content`
                : undefined
          }
          onClose={() => setComparison(null)}
        />
      )}
    </>
  )
}

function CandidateThumbnail({
  version,
  index,
  active,
  onChoose,
}: {
  version: ProductVersion
  index: number
  active: boolean
  onChoose: () => void
}) {
  const { source } = useProtectedImageUrl(
    version.thumbnailPath || version.contentPath,
    version.assetId,
  )
  return (
    <button
      type="button"
      className={styles.versionThumbnail}
      aria-label={`查看第 ${index + 1} 张候选图，${productPurposeLabel(version.purpose)}`}
      aria-pressed={active}
      onClick={onChoose}
    >
      {source ? <img alt="" src={source} /> : <ImagePlus size={18} aria-hidden="true" />}
    </button>
  )
}
