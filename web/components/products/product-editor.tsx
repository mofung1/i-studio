'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box,
  Check,
  Image as ImageIcon,
  LoaderCircle,
  Pencil,
  Save,
  Sparkles,
  X,
} from 'lucide-react'
import { AuthenticatedImage } from '@/components/authenticated-image'
import { ImageUploadButton, ImageUploadDropArea } from '@/components/image-upload'
import { LibrarySelect } from '@/components/library-controls'
import { AssetPicker } from '@/components/workbench/asset-picker'
import { getAccessToken, uploadAsset } from '@/lib/api'
import { creationImageTypes, maxCreationImageSize, type CreationImage } from '@/lib/creation-images'
import { FrontendRequestError } from '@/lib/frontend-request'
import type { LibraryProject } from '@/lib/library'
import {
  productApi,
  productDraftKey,
  productFields,
  restoreProductDraft,
  sameProductFields,
  type CommerceProduct,
  type ProductAnalysis,
  type ProductDraft,
} from '@/lib/products'
import styles from './products.module.css'

type ProductImageRole = 'productAssetIds' | 'referenceAssetIds'

export function ProductEditor({
  owner,
  product,
  defaultProjectId = '',
  projects = [],
  visionEnabled,
  workflowHeader,
  summaryAside,
  action,
  editing,
  onEditingChange,
  onSaved,
  onDirty,
  onBusy,
}: {
  owner: string
  product?: CommerceProduct
  defaultProjectId?: string
  projects?: LibraryProject[]
  visionEnabled: boolean
  workflowHeader?: ReactNode
  summaryAside?: ReactNode
  action?: ReactNode
  editing?: boolean
  onEditingChange?: (editing: boolean) => void
  onSaved: (product: CommerceProduct) => void
  onDirty: (dirty: boolean) => void
  onBusy: (busy: boolean) => void
}) {
  const [draft, setDraft] = useState(() => restoreProductDraft(owner, product, defaultProjectId))
  const [localOpen, setLocalOpen] = useState(
    () => !sameProductFields(draft, productFields(product)),
  )
  const open = !product || (editing ?? localOpen)
  const [busy, setBusy] = useState('')
  const [pickingRole, setPickingRole] = useState<ProductImageRole | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [analysis, setAnalysis] = useState<ProductAnalysis | null>(null)
  const alive = useRef(true)
  const dirty = !sameProductFields(draft, productFields(product))
  const stale = Boolean(product && dirty && draft.version !== product.version)
  const key = productDraftKey(owner, product?.id, defaultProjectId)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])
  useEffect(() => {
    onBusy(Boolean(busy))
    return () => onBusy(false)
  }, [busy, onBusy])
  useEffect(() => {
    try {
      if (dirty) localStorage.setItem(key, JSON.stringify(draft))
      else localStorage.removeItem(key)
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }, [draft, dirty, key])
  function setOpen(next: boolean) {
    if (onEditingChange) onEditingChange(next)
    else setLocalOpen(next)
  }

  function change<K extends keyof ProductDraft>(name: K, value: ProductDraft[K]) {
    setDraft((current) => ({ ...current, [name]: value }))
    setNotice('')
    setAnalysis(null)
  }
  async function save() {
    if (stale) {
      setError('商品档案已有更新，请先确认如何处理本地草稿')
      return
    }
    if (!draft.name.trim()) {
      setError('请填写商品名称')
      return
    }
    setBusy('save')
    setError('')
    setNotice('')
    const token = getAccessToken()
    try {
      const { product: saved } = await productApi.save(draft, product?.id)
      if (!alive.current || getAccessToken() !== token) return
      try {
        localStorage.removeItem(key)
      } catch {
        /* Saved on the server. */
      }
      setDraft(productFields(saved))
      onSaved(saved)
      setOpen(false)
      setNotice('商品档案已保存')
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : '保存失败，草稿已保留')
      if (product && error instanceof FrontendRequestError && error.status === 409) {
        try {
          const { product: latest } = await productApi.get(product.id)
          if (alive.current && getAccessToken() === token) onSaved(latest)
        } catch {
          /* Keep the unsaved draft and original conflict message. */
        }
      }
    } finally {
      if (alive.current) setBusy('')
    }
  }
  async function addImages(images: CreationImage[], role: ProductImageRole) {
    if (busy || !images.length) return
    const total = draft.productAssetIds.length + draft.referenceAssetIds.length
    if (total + images.length > 6) {
      setError(`两类图片合计最多 6 张，目前还可添加 ${6 - total} 张`)
      return
    }
    if (
      images.some(
        (image) =>
          !creationImageTypes.includes(image.type) ||
          !image.size ||
          image.size > maxCreationImageSize,
      )
    ) {
      setError('请选择非空 JPG、PNG 或 WebP 图片，单张不超过 10 MB。')
      return
    }
    setBusy(role)
    setError('')
    setAnalysis(null)
    const token = getAccessToken()
    const existing = new Set([...draft.productAssetIds, ...draft.referenceAssetIds])
    try {
      if (!token) throw new Error('请先登录后添加图片')
      for (const image of images) {
        const assetId = await uploadAsset(image, token)
        if (!alive.current || getAccessToken() !== token) return
        if (existing.has(assetId)) continue
        existing.add(assetId)
        setDraft((current) => ({ ...current, [role]: [...current[role], assetId] }))
      }
    } catch (error) {
      if (alive.current && getAccessToken() === token)
        setError(error instanceof Error ? error.message : '添加图片失败，请重试')
    } finally {
      if (alive.current) setBusy('')
    }
  }
  async function analyze() {
    setBusy('analyze')
    setError('')
    setAnalysis(null)
    const token = getAccessToken()
    try {
      const result = await productApi.analyze(draft)
      if (alive.current && token === getAccessToken()) setAnalysis(result)
    } catch (error) {
      if (alive.current)
        setError(error instanceof Error ? error.message : '分析失败，可以继续手动填写')
    } finally {
      if (alive.current) setBusy('')
    }
  }
  const totalImages = draft.productAssetIds.length + draft.referenceAssetIds.length
  return (
    <section className={styles.editor} aria-label="商品档案">
      {workflowHeader}
      <div className={styles.sectionHead}>
        <h2 className={styles.productTitle}>
          <span className={styles.headingIcon}>
            <Box size={15} aria-hidden="true" />
          </span>
          <span>{product ? (open ? '编辑商品档案' : product.name) : '建立商品档案'}</span>
        </h2>
        {product && (
          <div className={styles.actions}>
            <button
              type="button"
              className="studio-secondary"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              disabled={Boolean(busy)}
            >
              {open ? <X size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />}
              {open ? '收起档案' : '编辑档案'}
            </button>
            {action}
          </div>
        )}
      </div>
      {!open && product && (
        <div className={styles.productSummary} data-split={Boolean(summaryAside)}>
          <section className={styles.productDetails} aria-label="商品资料">
            <h3>商品资料</h3>
            <ProductSourceImage
              key={product.productAssetIds[0]}
              assetId={product.productAssetIds[0]}
            />
            {(product.productAssetIds.length > 1 || product.referenceAssetIds.length > 0) && (
              <div className={styles.summaryImages}>
                {product.productAssetIds.slice(1).map((id, index) => (
                  <AuthenticatedImage
                    key={id}
                    path={`/v1/assets/${encodeURIComponent(id)}/thumbnail`}
                    alt={`商品原图 ${index + 2}`}
                  />
                ))}
                {product.referenceAssetIds.map((id, index) => (
                  <AuthenticatedImage
                    key={id}
                    path={`/v1/assets/${encodeURIComponent(id)}/thumbnail`}
                    alt={`风格参考 ${index + 1}`}
                  />
                ))}
              </div>
            )}
            <dl className={styles.detailRows}>
              <div>
                <dt>商品描述</dt>
                <dd>{product.description || '未填写'}</dd>
              </div>
              <div>
                <dt>已确认的卖点</dt>
                <dd>{product.sellingPoints || '未填写'}</dd>
              </div>
              <div>
                <dt>必须保留的细节</dt>
                <dd>{product.preserveDetails || '未填写'}</dd>
              </div>
              <div>
                <dt>所属项目</dt>
                <dd>
                  {product.projectId
                    ? (projects.find(({ id }) => id === product.projectId)?.name ?? '当前项目')
                    : '不归入项目'}
                </dd>
              </div>
            </dl>
          </section>
          {summaryAside}
        </div>
      )}
      {open && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          {product && draft.productAssetIds[0] && (
            <ProductSourceImage key={draft.productAssetIds[0]} assetId={draft.productAssetIds[0]} />
          )}
          {stale && (
            <div className={styles.analysis} role="alert">
              <strong>商品档案已有新版本，本地草稿尚未覆盖它</strong>
              <p>可以读取最新内容，或确认将当前草稿应用到最新版本后再保存。</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className="studio-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    setDraft(productFields(product))
                    setError('')
                  }}
                >
                  载入最新档案
                </button>
                <button
                  type="button"
                  className="studio-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    setDraft((value) => ({ ...value, version: product?.version }))
                    setError('')
                  }}
                >
                  继续使用当前草稿
                </button>
              </div>
            </div>
          )}
          <fieldset disabled={Boolean(busy)} className={styles.fields}>
            <div className={styles.twoColumns}>
              <label>
                商品名称
                <input
                  value={draft.name}
                  maxLength={120}
                  required
                  placeholder="例如：琥珀色香水 50 ml"
                  onChange={(event) => change('name', event.target.value)}
                />
              </label>
              <label>
                所属项目
                <LibrarySelect
                  label="所属项目"
                  value={draft.projectId ? `project:${draft.projectId}` : 'unfiled'}
                  disabled={Boolean(busy)}
                  options={[
                    ['unfiled', '不归入项目'],
                    ...(draft.projectId && !projects.some(({ id }) => id === draft.projectId)
                      ? [[`project:${draft.projectId}`, '当前项目'] as const]
                      : []),
                    ...projects.map(({ id, name }) => [`project:${id}`, name] as const),
                  ]}
                  onChange={(value) =>
                    change('projectId', value === 'unfiled' ? '' : value.slice('project:'.length))
                  }
                />
              </label>
            </div>
            <label>
              商品描述
              <textarea
                value={draft.description}
                maxLength={2000}
                rows={3}
                placeholder="填写品类、颜色、材质和商家确认的规格。"
                onChange={(event) => change('description', event.target.value)}
              />
            </label>
            <div className={styles.twoColumns}>
              <label>
                已确认的卖点
                <textarea
                  value={draft.sellingPoints}
                  maxLength={2000}
                  rows={3}
                  placeholder="每行一条，只填写确定的信息。"
                  onChange={(event) => change('sellingPoints', event.target.value)}
                />
              </label>
              <label>
                必须保留的细节
                <textarea
                  value={draft.preserveDetails}
                  maxLength={2000}
                  rows={3}
                  placeholder="例如：瓶身形状、琥珀色、标签与 Logo。"
                  onChange={(event) => change('preserveDetails', event.target.value)}
                />
              </label>
            </div>
            <div className={styles.twoColumns}>
              {(['productAssetIds', 'referenceAssetIds'] as const).map((role) => (
                <div key={role} className={styles.imageField}>
                  <div>
                    <strong>{role === 'productAssetIds' ? '商品原图' : '风格参考（选填）'}</strong>
                    <p>
                      {role === 'productAssetIds'
                        ? '提供真实外观、包装和细节。'
                        : '只参考光线、背景与画面风格。'}
                    </p>
                  </div>
                  <div className={styles.imageStrip}>
                    {draft[role].map((id, index) => (
                      <div key={id} className={styles.uploadedImage}>
                        <AuthenticatedImage
                          path={`/v1/assets/${encodeURIComponent(id)}/thumbnail`}
                          alt={`${role === 'productAssetIds' ? '商品原图' : '风格参考'} ${index + 1}`}
                        />
                        <button
                          type="button"
                          aria-label={`移除${role === 'productAssetIds' ? '商品原图' : '风格参考'} ${index + 1}`}
                          onClick={() =>
                            change(
                              role,
                              draft[role].filter((value) => value !== id),
                            )
                          }
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                    {totalImages < 6 && (
                      <ImageUploadDropArea
                        disabled={Boolean(busy)}
                        onFiles={(files) => void addImages(files, role)}
                      >
                        <ImageUploadButton
                          variant="tile"
                          className={styles.uploadButton}
                          label={role === 'productAssetIds' ? '添加原图' : '添加参考'}
                          disabled={Boolean(busy)}
                          onClick={() => setPickingRole(role)}
                        />
                      </ImageUploadDropArea>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </fieldset>
          <div className={styles.formToolbar}>
            <span>
              {totalImages}/6 张 ·{' '}
              {dirty
                ? storageError
                  ? '本地草稿不可用，请及时保存'
                  : '草稿已保存在此浏览器'
                : '档案已同步'}
            </span>
            <div>
              {visionEnabled && (
                <button
                  type="button"
                  className="studio-secondary"
                  disabled={Boolean(busy) || !draft.productAssetIds.length}
                  onClick={() => void analyze()}
                >
                  {busy === 'analyze' ? (
                    <LoaderCircle className={styles.spinner} size={15} />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  识图整理资料
                </button>
              )}
              <button
                type="submit"
                className="studio-primary"
                disabled={
                  Boolean(busy) || stale || !draft.name.trim() || Boolean(product && !dirty)
                }
              >
                {busy === 'save' ? (
                  <LoaderCircle className={styles.spinner} size={15} />
                ) : (
                  <Save size={15} />
                )}
                保存档案
              </button>
            </div>
          </div>
          {analysis && (
            <div className={styles.analysis} aria-label="商品资料建议">
              <strong>核对以下建议，再应用到档案</strong>
              <dl>
                <dt>商品描述</dt>
                <dd>{analysis.analysis.description}</dd>
                <dt>卖点</dt>
                <dd>{analysis.analysis.sellingPoints || '没有足够信息，请手动补充'}</dd>
                <dt>保留细节</dt>
                <dd>{analysis.analysis.preserveDetails}</dd>
              </dl>
              {analysis.warnings?.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
              <div className={styles.actions}>
                <button
                  className="studio-secondary"
                  type="button"
                  onClick={() => setAnalysis(null)}
                >
                  不应用
                </button>
                <button
                  className="studio-primary"
                  type="button"
                  onClick={() => {
                    setDraft((current) => ({ ...current, ...analysis.analysis }))
                    setAnalysis(null)
                    setNotice('建议已填入，请核对并保存档案')
                  }}
                >
                  <Check size={15} />
                  应用建议
                </button>
              </div>
            </div>
          )}
        </form>
      )}
      {open && pickingRole && (
        <AssetPicker
          limit={6 - totalImages}
          excludedIds={[...draft.productAssetIds, ...draft.referenceAssetIds]}
          onClose={() => setPickingRole(null)}
          onSelect={(images) => void addImages(images, pickingRole)}
        />
      )}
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
    </section>
  )
}

function ProductSourceImage({ assetId }: { assetId?: string }) {
  return (
    <div className={styles.sourceImage}>
      {assetId ? (
        <AuthenticatedImage
          path={`/v1/assets/${encodeURIComponent(assetId)}/thumbnail`}
          alt="商品原图"
        />
      ) : (
        <>
          <ImageIcon size={19} aria-hidden="true" />
          暂无商品原图
        </>
      )}
    </div>
  )
}
