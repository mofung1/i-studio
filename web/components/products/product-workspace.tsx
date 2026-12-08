'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  Box,
  Check,
  ChevronRight,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react'
import { AccountBoundary } from '@/components/account-access'
import { useAccount } from '@/components/account-provider'
import { AuthenticatedImage, useProtectedImageUrl } from '@/components/authenticated-image'
import { LibrarySelect } from '@/components/library-controls'
import { StudioShell } from '@/components/studio-shell'
import { frontendRequest } from '@/lib/frontend-request'
import { getAccessToken } from '@/lib/api'
import type { PublicImageModel } from '@/lib/generation-models'
import type { LibraryProject } from '@/lib/library'
import {
  productApi,
  productFields,
  productPurposes,
  restoreProductDraft,
  sameProductFields,
  type CommerceProduct,
} from '@/lib/products'
import { ProductEditor } from './product-editor'
import { ProductCreation } from './product-creation'
import styles from './products.module.css'

type ProductView = 'overview' | 'edit' | 'generate' | 'versions'

async function listProductPage(
  query: string,
  projectId: string,
  cursor = '',
  signal?: AbortSignal,
) {
  while (true) {
    const params = new URLSearchParams({ q: query, limit: '30' })
    if (cursor) params.set('cursor', cursor)
    const response = await productApi.list(params, signal)
    const products = (response.products ?? []).filter(
      (product) => !projectId || product.projectId === projectId,
    )
    const nextCursor = response.nextCursor === cursor ? '' : (response.nextCursor ?? '')
    if (products.length || !nextCursor || signal?.aborted) return { products, nextCursor }
    cursor = nextCursor
  }
}

function initialView(owner: string, product: CommerceProduct | null) {
  if (!product) return 'overview'
  const draft = restoreProductDraft(owner, product)
  return sameProductFields(draft, productFields(product)) ? 'overview' : 'edit'
}

export function ProductWorkspace({ initialProjectId = '' }: { initialProjectId?: string }) {
  const { account } = useAccount()
  return (
    <AccountBoundary
      section="products"
      title="商品档案"
      description="保存商品档案，制作并管理商品图片。"
      returnTo={`/products${initialProjectId ? `?${new URLSearchParams({ projectId: initialProjectId })}` : ''}`}
    >
      <ProductWorkspaceContent
        key={`${account.user?.id ?? 'guest'}:${initialProjectId}`}
        owner={account.user?.id ?? ''}
        initialProjectId={initialProjectId}
      />
    </AccountBoundary>
  )
}

function ProductWorkspaceContent({
  owner,
  initialProjectId,
}: {
  owner: string
  initialProjectId: string
}) {
  const [products, setProducts] = useState<CommerceProduct[]>([])
  const [selected, setSelected] = useState<CommerceProduct | null>(null)
  const initialized = useRef(false)
  const [view, setView] = useState<ProductView>('overview')
  const [query, setQuery] = useState('')
  const [projectFilter, setProjectFilter] = useState('')
  const [projects, setProjects] = useState<LibraryProject[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nextCursor, setNextCursor] = useState('')
  const [error, setError] = useState('')
  const [modelsError, setModelsError] = useState('')
  const [revision, setRevision] = useState(0)
  const [models, setModels] = useState<PublicImageModel[]>([])
  const [visionEnabled, setVisionEnabled] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editorBusy, setEditorBusy] = useState(false)
  const moreRequest = useRef<AbortController | null>(null)
  const editorPane = useRef<HTMLElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const inOperation = Boolean(selected && view !== 'overview')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadingMore(false)
    setNextCursor('')
    setError('')
    const timer = window.setTimeout(
      () => {
        listProductPage(query, projectFilter, '', controller.signal)
          .then((data) => {
            if (controller.signal.aborted) return
            setProducts(data.products)
            setNextCursor(data.nextCursor)
            if (!initialized.current) {
              const first = data.products[0] ?? null
              initialized.current = true
              setSelected(first)
              setView(initialView(owner, first))
            } else {
              setSelected((current) =>
                current ? (data.products.find((item) => item.id === current.id) ?? current) : null,
              )
            }
          })
          .catch((error) => {
            if (!controller.signal.aborted)
              setError(error instanceof Error ? error.message : '商品档案读取失败')
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false)
          })
      },
      query ? 250 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
      moreRequest.current?.abort()
      moreRequest.current = null
    }
  }, [owner, projectFilter, query, revision])

  useEffect(() => {
    const controller = new AbortController()
    frontendRequest<{ projects: LibraryProject[] }>('projects', { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setProjects(data.projects ?? [])
      })
      .catch(() => {
        /* Keep the saved project association if its name cannot be loaded. */
      })
    return () => controller.abort()
  }, [revision])

  useEffect(() => {
    const controller = new AbortController()
    setModelsError('')
    frontendRequest<{
      imageEndpoints: PublicImageModel[]
      promptVision?: boolean
      promptEnhanceEnabled?: boolean
    }>('generation/capabilities', { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return
        setModels(data.imageEndpoints ?? [])
        setVisionEnabled(Boolean(data.promptVision && data.promptEnhanceEnabled))
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setModelsError(error instanceof Error ? error.message : '模型读取失败')
      })
    return () => controller.abort()
  }, [revision])

  function saved(product: CommerceProduct) {
    initialized.current = true
    setProducts((current) => {
      if (projectFilter && product.projectId !== projectFilter)
        return current.filter((item) => item.id !== product.id)
      return current.some((item) => item.id === product.id)
        ? current.map((item) => (item.id === product.id ? product : item))
        : [product, ...current]
    })
    setSelected(product)
  }

  async function more() {
    if (!nextCursor || moreRequest.current) return
    const request = new AbortController()
    moreRequest.current = request
    const token = getAccessToken()
    setLoadingMore(true)
    setError('')
    try {
      const data = await listProductPage(query, projectFilter, nextCursor, request.signal)
      if (request.signal.aborted || token !== getAccessToken()) return
      setProducts((current) => [
        ...current,
        ...data.products.filter((item) => !current.some((existing) => existing.id === item.id)),
      ])
      setNextCursor(data.nextCursor)
    } catch (error) {
      if (!request.signal.aborted)
        setError(error instanceof Error ? error.message : '商品档案读取失败')
    } finally {
      if (moreRequest.current === request) {
        moreRequest.current = null
        setLoadingMore(false)
      }
    }
  }

  function choose(product: CommerceProduct | null) {
    if (editorPane.current) editorPane.current.scrollTop = 0
    initialized.current = true
    setSelected(product)
    setView(initialView(owner, product))
    setDirty(false)
  }

  function open(next: ProductView) {
    if (editorPane.current) editorPane.current.scrollTop = 0
    setView(next)
    if ((next === 'overview') !== (view === 'overview')) {
      window.requestAnimationFrame(() => toolbar.current?.focus())
    }
  }

  return (
    <StudioShell
      section="products"
      title="商品档案"
      projectId={selected?.projectId || initialProjectId}
      actions={false}
    >
      <div className={styles.workspace}>
        <div className={styles.toolbar} tabIndex={-1} ref={toolbar}>
          {inOperation ? (
            <>
              <div className={styles.toolbarGroup}>
                <button type="button" className="studio-secondary" onClick={() => open('overview')}>
                  <ArrowLeft size={15} aria-hidden="true" />
                  商品档案
                </button>
                <h1>商品资料、候选与单张调整</h1>
              </div>
              <button
                type="button"
                className="studio-primary"
                disabled={editorBusy || view === 'generate'}
                onClick={() => open('generate')}
              >
                <Sparkles size={16} aria-hidden="true" />
                生成候选
              </button>
            </>
          ) : (
            <>
              <div className={styles.toolbarGroup}>
                <label className={styles.search}>
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="搜索商品"
                    placeholder="搜索商品名称"
                    maxLength={200}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <LibrarySelect
                  className={styles.projectFilter}
                  label="按所属项目筛选"
                  value={projectFilter ? `project:${projectFilter}` : 'all'}
                  options={[
                    ['all', '全部项目'],
                    ...projects.map(({ id, name }) => [`project:${id}`, name] as const),
                  ]}
                  onChange={(value) =>
                    setProjectFilter(value === 'all' ? '' : value.slice('project:'.length))
                  }
                />
              </div>
              <button
                type="button"
                className="studio-primary"
                disabled={editorBusy}
                onClick={() => choose(null)}
              >
                <Plus size={16} aria-hidden="true" />
                建立商品档案
              </button>
            </>
          )}
        </div>
        <div className={styles.workArea} data-operation={inOperation}>
          <aside className={styles.catalog} aria-label="商品列表" hidden={inOperation}>
            <div className={styles.catalogTitle}>
              <h1>
                <span className={styles.headingIcon}>
                  <Archive size={15} aria-hidden="true" />
                </span>
                我的商品
              </h1>
              <button
                type="button"
                className={styles.iconButton}
                aria-label="刷新商品列表"
                disabled={loading || editorBusy}
                onClick={() => setRevision((value) => value + 1)}
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
            <div className={styles.catalogResults} aria-busy={loading || loadingMore}>
              {error && (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              )}
              {loading ? (
                <p role="status" className={styles.muted}>
                  正在读取商品…
                </p>
              ) : !products.length ? (
                <div className={styles.catalogEmpty}>
                  <Box size={24} aria-hidden="true" />
                  <p>{query || projectFilter ? '没有找到商品' : '还没有商品档案。'}</p>
                </div>
              ) : (
                <div className={styles.productList}>
                  {products.map((product) => {
                    const adoptedCount = Object.values(product.adoptedAssetIds ?? {}).filter(
                      Boolean,
                    ).length
                    const current = selected?.id === product.id
                    return (
                      <button
                        key={product.id}
                        type="button"
                        disabled={editorBusy}
                        className={styles.productItem}
                        aria-current={current ? 'true' : undefined}
                        onClick={() => choose(product)}
                      >
                        <ProductThumbnail assetId={product.productAssetIds[0]} />
                        <span>
                          <strong>{product.name}</strong>
                          <small>
                            {adoptedCount ? `已采用 ${adoptedCount} 个用途` : '等待采用'}
                          </small>
                        </span>
                        {current ? (
                          <Check size={15} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={15} aria-hidden="true" />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
              {nextCursor && (
                <button
                  type="button"
                  className="studio-secondary"
                  disabled={loadingMore}
                  onClick={() => void more()}
                >
                  {loadingMore ? '正在读取…' : '更多商品'}
                </button>
              )}
            </div>
          </aside>
          <main className={styles.main} ref={editorPane} data-view={selected ? view : 'overview'}>
            {modelsError && (
              <p role="alert" className={styles.error}>
                {modelsError}{' '}
                <button type="button" onClick={() => setRevision((value) => value + 1)}>
                  重新读取
                </button>
              </p>
            )}
            {!initialized.current && loading ? (
              <p role="status" className={styles.empty}>
                正在读取商品档案…
              </p>
            ) : (
              <ProductEditor
                key={`editor:${owner}:${selected?.id ?? `new:${initialProjectId}`}`}
                owner={owner}
                defaultProjectId={initialProjectId}
                product={selected ?? undefined}
                projects={projects}
                visionEnabled={visionEnabled}
                editing={view === 'edit'}
                onEditingChange={(editing) => open(editing ? 'edit' : 'overview')}
                workflowHeader={selected ? undefined : <NewProductWorkflow />}
                summaryAside={
                  selected && !inOperation ? (
                    <AdoptedAssets product={selected} onViewCandidates={() => open('versions')} />
                  ) : undefined
                }
                action={
                  selected && !inOperation ? (
                    <button
                      type="button"
                      className="studio-primary"
                      disabled={editorBusy}
                      onClick={() => open('generate')}
                    >
                      <Sparkles size={16} aria-hidden="true" />
                      生成候选
                    </button>
                  ) : undefined
                }
                onSaved={saved}
                onDirty={setDirty}
                onBusy={setEditorBusy}
              />
            )}
            {selected && (
              <ProductCreation
                key={`creation:${owner}:${selected.id}`}
                product={selected}
                dirty={dirty}
                editorBusy={editorBusy}
                models={models}
                showForm={view === 'generate'}
                showVersions={inOperation}
                inlineMask
                onProductUpdated={saved}
              />
            )}
          </main>
        </div>
      </div>
    </StudioShell>
  )
}

function ProductThumbnail({ assetId }: { assetId?: string }) {
  const path = assetId ? `/v1/assets/${encodeURIComponent(assetId)}/thumbnail` : ''
  const { source } = useProtectedImageUrl(path, assetId)
  return (
    <span className={styles.productThumb} aria-hidden="true">
      {source ? <img alt="" src={source} /> : <Box size={19} aria-hidden="true" />}
    </span>
  )
}

function AdoptedAssets({
  product,
  onViewCandidates,
}: {
  product: CommerceProduct
  onViewCandidates: () => void
}) {
  return (
    <section className={styles.adoptedAssets} aria-label="按用途采用">
      <div className={styles.detailHead}>
        <h3>按用途采用</h3>
        <button type="button" className="studio-secondary" onClick={onViewCandidates}>
          查看候选
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.adoptedGrid}>
        {productPurposes.map(({ value, label }) => {
          const assetId = product.adoptedAssetIds?.[value]
          return (
            <article key={value} className={styles.purposeCard}>
              <div className={styles.purposeTitle}>
                <h4>{label}</h4>
                {assetId && <span className={styles.adoptedBadge}>已采用</span>}
              </div>
              <div className={styles.purposeImage} data-empty={!assetId}>
                {assetId ? (
                  <AuthenticatedImage
                    key={assetId}
                    path={`/v1/assets/${encodeURIComponent(assetId)}/thumbnail`}
                    alt={`${product.name} · ${label}`}
                  />
                ) : (
                  <>
                    <ImageIcon size={18} aria-hidden="true" />
                    等待采用
                  </>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function NewProductWorkflow() {
  return (
    <header className={styles.workflowHeader}>
      <ol className={styles.steps} role="list" aria-label="商品创作流程">
        <li aria-current="step">
          <span>建立档案</span>
        </li>
        <li>
          <span>选择用途并生成</span>
        </li>
        <li>
          <span>修改与采用</span>
        </li>
      </ol>
    </header>
  )
}
