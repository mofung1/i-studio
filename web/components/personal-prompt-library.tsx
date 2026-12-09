'use client'

import { FavoriteStar } from '@/components/favorite-star'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  BookMarked,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Type,
} from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from 'react'
import { AssetLibraryActions } from './assets/asset-library-navigation'
import { AssetListCacheContext, type PromptListPage } from './assets/asset-list-cache'
import { useLibraryPreview } from './assets/use-library-preview'
import layout from './assets/library-layout.module.css'
import { LibraryLoadMore } from './assets/library-load-more'
import styles from './personal-prompt-library.module.css'
import { LibrarySelect } from './library-controls'
import { ConfirmDialog } from './confirm-dialog'
import { PersonalPromptEditor } from './personal-prompt-editor'
import { PersonalPromptApply } from './personal-prompt-apply'
import { PersonalPromptShare } from './personal-prompt-share'
import { libraryRequest, mergeLibraryPage } from '@/lib/library'
import { copyText } from '@/lib/clipboard'
import { getAccessToken } from '@/lib/api'
import { personalPromptLibraryUrl } from '@/lib/studio-navigation'
import {
  personalWorkbenchURL,
  presetDescription,
  promptVariables,
  type PersonalPrompt,
} from '@/lib/personal-prompts'

export function PersonalPromptLibrary({ kind }: { kind: 'prompt' | 'preset' }) {
  const cache = useContext(AssetListCacheContext)?.prompts
  const router = useRouter()
  const showSidePreview = useLibraryPreview()
  const [items, setItems] = useState<PersonalPrompt[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedItem = items.find((item) => item.id === selectedId) ?? items[0]
  const recordsRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const [categories, setCategories] = useState<string[]>([])
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [favorite, setFavorite] = useState(false)
  const [trash, setTrash] = useState(false)
  const [filtersKind, setFiltersKind] = useState(kind)
  const [loading, setLoading] = useState(true)
  const [moreBusy, setMoreBusy] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState('')
  const [cursor, setCursor] = useState('')
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<PersonalPrompt | 'new' | null>(null)
  const [applying, setApplying] = useState<PersonalPrompt | null>(null)
  const [applyError, setApplyError] = useState<{ id: string; message: string } | null>(null)
  const [navigationTarget, setNavigationTarget] = useState('')
  const [navigating, startNavigation] = useTransition()
  const [deleting, setDeleting] = useState<PersonalPrompt | null>(null)
  const [sharing, setSharing] = useState<PersonalPrompt | null>(null)
  const [busy, setBusy] = useState('')
  const epoch = useRef(0)
  const listScope = useRef<AbortController | null>(null)
  const listRequestPending = useRef(false)
  const listToken = useRef('')
  const navigationLock = useRef(false)
  if (filtersKind !== kind) {
    setFiltersKind(kind)
    resetFilters()
  }
  const params = new URLSearchParams({ kind, limit: '40' })
  if (query) params.set('q', query)
  if (category !== 'all') params.set('category', category.slice(2))
  if (favorite) params.set('favorite', 'true')
  if (trash) params.set('trash', 'true')
  const key = params.toString()
  const filterRef = useRef(key)
  const hasFilters = Boolean(query || favorite || category !== 'all')
  filterRef.current = key
  useLayoutEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0
  }, [selectedItem?.id])
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])
  useEffect(() => {
    if (navigating || !navigationTarget) return
    navigationLock.current = false
    setNavigationTarget('')
  }, [navigating, navigationTarget])
  const load = useCallback(
    async (next = '') => {
      const signal = listScope.current?.signal
      if (
        !signal ||
        signal.aborted ||
        key !== filterRef.current ||
        (next && listRequestPending.current)
      )
        return
      listRequestPending.current = true
      setLoadMoreError('')
      const id = ++epoch.current
      const token = getAccessToken()
      const cacheRevision = cache?.revision ?? 0
      const isCurrent = () =>
        !signal.aborted &&
        id === epoch.current &&
        key === filterRef.current &&
        token === getAccessToken()
      const queryParams = new URLSearchParams(key)
      if (next) {
        queryParams.set('cursor', next)
        setMoreBusy(true)
      } else setCursor('')
      try {
        const data = await libraryRequest<PromptListPage>(`personal/prompts?${queryParams}`, {
          signal,
        })
        if (!isCurrent()) return
        if (!next) cache?.write(key, data, cacheRevision)
        listToken.current = token
        setItems((previous) => (next ? mergeLibraryPage(previous, data.items) : data.items))
        setCategories(data.categories)
        setTotal(data.total)
        setCursor(data.nextCursor)
        if (!next) setError('')
      } catch (reason) {
        if (isCurrent()) {
          const message = reason instanceof Error ? reason.message : '读取失败'
          if (next) setLoadMoreError(message)
          else setError(message)
        }
      } finally {
        if (isCurrent()) {
          listRequestPending.current = false
          setLoading(false)
          setMoreBusy(false)
        }
      }
    },
    [cache, key],
  )
  const loadMore = useCallback(() => {
    if (cursor) void load(cursor)
  }, [cursor, load])
  const reloadRef = useRef(load)
  reloadRef.current = load
  useLayoutEffect(() => {
    const token = getAccessToken()
    if (!token) {
      router.replace(`/login?next=${encodeURIComponent(personalPromptLibraryUrl(kind))}`)
      return
    }
    const controller = new AbortController()
    listScope.current = controller
    const previous = cache?.read(key)
    listToken.current = previous ? token : ''
    setLoading(!previous)
    setItems(previous?.items ?? [])
    setCategories(previous?.categories ?? [])
    setTotal(previous?.total ?? 0)
    setSelectedId(null)
    if (recordsRef.current) recordsRef.current.scrollTop = 0
    setError('')
    setMoreBusy(false)
    setApplyError(null)
    void load()
    return () => {
      controller.abort()
      listScope.current = null
      epoch.current += 1
    }
  }, [cache, key, load, router, kind])
  function reloadAfterChange() {
    cache?.invalidate()
    return reloadRef.current()
  }
  async function action(id: string, execute: () => Promise<void>, success = '') {
    if (busy) return
    setBusy(id)
    setError('')
    setNotice('')
    try {
      await execute()
      if (success) setNotice(success)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败')
    } finally {
      setBusy('')
    }
  }
  async function updateFavorite(item: PersonalPrompt) {
    await libraryRequest(`personal/prompts/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite: !item.favorite }),
    })
    await reloadAfterChange()
  }
  function bringToWorkbench(item: PersonalPrompt, values?: Record<string, string>) {
    if (navigationLock.current) return
    const token = getAccessToken()
    if (!token || token !== listToken.current) throw new Error('登录状态已变化，请刷新列表后重试。')
    if (!items.some((current) => current.id === item.id && current.version === item.version))
      throw new Error('提示词列表已更新，请重新选择。')
    const destination = personalWorkbenchURL(item, values)
    navigationLock.current = true
    setNavigationTarget(item.id)
    startNavigation(() => {
      try {
        router.push(destination)
      } catch (reason) {
        setApplyError({
          id: item.id,
          message: reason instanceof Error ? reason.message : '带入失败，请重试。',
        })
      }
    })
  }
  function resetFilters() {
    setSearch('')
    setQuery('')
    setCategory('all')
    setFavorite(false)
    setTrash(false)
  }
  function applyPrompt(item: PersonalPrompt) {
    setApplyError(null)
    if (item.kind === 'preset' || promptVariables(item.prompt).length) {
      setApplying(item)
      return
    }
    try {
      bringToWorkbench(item)
    } catch (reason) {
      setApplyError({
        id: item.id,
        message: reason instanceof Error ? reason.message : '带入失败，请重试。',
      })
    }
  }
  function renderFavorite(item: PersonalPrompt) {
    return (
      !trash && (
        <button
          type="button"
          className={styles.iconButton}
          aria-label={item.favorite ? `取消收藏 ${item.title}` : `收藏 ${item.title}`}
          aria-pressed={item.favorite}
          disabled={!!busy}
          onClick={() => void action(item.id, () => updateFavorite(item))}
        >
          <FavoriteStar active={item.favorite} />
        </button>
      )
    )
  }
  function renderEdit(item: PersonalPrompt, iconOnly: boolean) {
    return (
      <button
        type="button"
        className={iconOnly ? styles.iconButton : 'studio-secondary'}
        aria-label={`编辑 ${item.title}`}
        title="编辑与版本记录"
        onClick={() => {
          setError('')
          setEditing(item)
        }}
      >
        <Pencil size={15} aria-hidden="true" />
        {!iconOnly && '编辑'}
      </button>
    )
  }
  function renderPromptMaintenance(item: PersonalPrompt) {
    return (
      <>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`删除 ${item.title}`}
          title="移入回收站"
          onClick={() => setDeleting(item)}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
        {item.kind === 'prompt' && (
          <button
            type="button"
            className="studio-secondary"
            aria-label={`提交分享 ${item.title}`}
            onClick={() => {
              setError('')
              setSharing(item)
            }}
          >
            提交分享
          </button>
        )}
      </>
    )
  }
  function renderPromptActions(item: PersonalPrompt, inPanel = false) {
    return (
      <div className={`${layout.actions} ${styles.actions}`}>
        {trash ? (
          <button
            type="button"
            className="studio-secondary"
            disabled={!!busy}
            onClick={() =>
              void action(
                item.id,
                async () => {
                  await libraryRequest(`personal/prompts/${item.id}/restore`, { method: 'POST' })
                  await reloadAfterChange()
                },
                '内容已恢复',
              )
            }
          >
            恢复
          </button>
        ) : (
          <>
            <button
              type="button"
              className={inPanel ? 'studio-secondary' : styles.iconButton}
              aria-label={`复制 ${item.title}`}
              title="复制提示词"
              disabled={!!busy || !item.prompt}
              onClick={() => void action('copy', () => copyText(item.prompt), '已复制')}
            >
              <Copy size={15} aria-hidden="true" />
              {inPanel && '复制提示词'}
            </button>
            {!inPanel && (
              <>
                {renderEdit(item, true)}
                {renderPromptMaintenance(item)}
              </>
            )}
            <button
              type="button"
              className={`studio-primary ${layout.primaryAction}`}
              disabled={!!busy || !!navigationTarget}
              onClick={() => applyPrompt(item)}
            >
              {navigationTarget === item.id
                ? '正在带入…'
                : item.kind === 'preset'
                  ? '应用'
                  : promptVariables(item.prompt).length
                    ? '填写变量'
                    : '带入工作台'}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    )
  }
  function renderApplyError(item: PersonalPrompt) {
    return (
      applyError?.id === item.id && (
        <p className="library-feedback is-error" role="alert">
          {applyError.message}
        </p>
      )
    )
  }
  const title = kind === 'preset' ? '创作预设' : '私有提示词'
  const PromptIcon = kind === 'preset' ? SlidersHorizontal : Type
  return (
    <>
      <AssetLibraryActions>
        <div className={`${layout.controls} ${styles.toolbarControls}`}>
          <label className="library-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索我的提示词"
              placeholder="搜索名称、内容或标签"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="library-command"
            aria-pressed={favorite}
            onClick={() => setFavorite(!favorite)}
          >
            <FavoriteStar size={15} active={favorite} />
            收藏
          </button>
          <button
            type="button"
            className="library-command"
            aria-pressed={trash}
            onClick={() => setTrash(!trash)}
          >
            <Trash2 size={15} aria-hidden="true" />
            回收站
          </button>
          {kind === 'prompt' ? (
            <button
              type="button"
              className="studio-primary"
              onClick={() => {
                setError('')
                setEditing('new')
              }}
            >
              <Plus size={16} aria-hidden="true" />
              新增提示词
            </button>
          ) : (
            <Link className="studio-primary" href="/studio?mode=general">
              <Plus size={16} aria-hidden="true" />
              到工作台保存预设
            </Link>
          )}
        </div>
      </AssetLibraryActions>
      <div className={`${layout.workspace}${showSidePreview ? ` ${layout.split}` : ''}`}>
        <section
          className={layout.panel}
          aria-labelledby="personal-library-title"
          aria-busy={loading}
        >
          <h1 className="sr-only" id="personal-library-title">
            {trash ? '回收站' : title}
          </h1>
          <div className={layout.panelHead}>
            <nav className={layout.segments} aria-label="提示词与预设">
              <Link
                href={personalPromptLibraryUrl()}
                scroll={false}
                aria-current={kind === 'prompt' ? 'page' : undefined}
                onNavigate={kind === 'prompt' ? resetFilters : undefined}
              >
                私有提示词
              </Link>
              <Link
                href={personalPromptLibraryUrl('preset')}
                scroll={false}
                aria-current={kind === 'preset' ? 'page' : undefined}
                onNavigate={kind === 'preset' ? resetFilters : undefined}
              >
                创作预设
              </Link>
            </nav>
            <div className={layout.controls}>
              <span className="library-count">{total} 条</span>
              <LibrarySelect
                label="筛选私有分类"
                value={category}
                options={[
                  ['all', '全部分类'],
                  ...categories.map((value) => [`c:${value}`, value] as [string, string]),
                ]}
                onChange={setCategory}
              />
              <button
                type="button"
                className="library-command"
                aria-label="刷新私有提示词"
                disabled={loading}
                onClick={() => {
                  setLoading(true)
                  void load()
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
          {error && (
            <p className="library-feedback is-error" role="alert">
              {error}
              <button type="button" onClick={() => void load()}>
                重试
              </button>
            </p>
          )}
          {notice && (
            <p className="library-feedback" role="status">
              {notice}
              {notice === '已提交审核，通过后会在发现灵感中公开。' && (
                <Link href="/inspire/submissions">查看我的投稿</Link>
              )}
            </p>
          )}
          <div
            className={layout.scroll}
            ref={recordsRef}
            id="prompt-records"
            role="region"
            aria-label={title}
            tabIndex={0}
          >
            {loading ? (
              <div className={styles.grid} role="status" aria-label="正在加载提示词">
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className={`${styles.card} is-skeleton`} aria-hidden="true">
                    <span className="skeleton-line" />
                    <span className="skeleton-line" />
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.grid}>
                {items.map((item) => {
                  const selected = showSidePreview && selectedItem?.id === item.id
                  const summary = (
                    <>
                      <strong className={styles.cardTitle}>
                        <span className={layout.headingIcon}>
                          <PromptIcon size={15} aria-hidden="true" />
                        </span>
                        {item.title}
                      </strong>
                      <span className={styles.category}>{item.category || '未分类'}</span>
                      <span className="personal-prompt-excerpt">
                        {item.prompt || presetDescription(item.config)}
                      </span>
                      {item.kind === 'preset' && item.prompt && (
                        <span className="personal-preset-caption">
                          {presetDescription(item.config)}
                        </span>
                      )}
                      {item.tags.length > 0 && (
                        <span className="asset-tags">
                          {item.tags.map((tag) => (
                            <span key={tag}>{tag}</span>
                          ))}
                        </span>
                      )}
                    </>
                  )
                  return (
                    <article
                      key={item.id}
                      className={styles.card}
                      data-selected={selected || undefined}
                    >
                      <div className={styles.cardFavorite}>{renderFavorite(item)}</div>
                      {showSidePreview ? (
                        <button
                          type="button"
                          className={styles.cardSelect}
                          aria-label={`查看 ${item.title}`}
                          aria-pressed={selected}
                          onClick={() => setSelectedId(item.id)}
                        >
                          {summary}
                        </button>
                      ) : (
                        <>
                          <div className={styles.cardSummary}>{summary}</div>
                          {renderApplyError(item)}
                          {renderPromptActions(item)}
                        </>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
            {!loading && !items.length && !error && (
              <div className="library-empty-state">
                <BookMarked size={32} aria-hidden="true" />
                <strong>
                  {hasFilters
                    ? '没有匹配内容'
                    : trash
                      ? '回收站为空'
                      : kind === 'preset'
                        ? '把常用配置保存为创作预设'
                        : '建立自己的提示词收藏'}
                </strong>
                {hasFilters ? (
                  <button type="button" className="studio-secondary" onClick={resetFilters}>
                    清除筛选
                  </button>
                ) : !trash ? (
                  <p>
                    {kind === 'preset'
                      ? '在工作台点击“提示词与预设”，保存当前模型、比例、风格和描述。'
                      : '新增提示词，或从灵感、作品和图片反推中保存。'}
                  </p>
                ) : null}
              </div>
            )}
            {cursor && (
              <LibraryLoadMore
                loading={moreBusy}
                paused={Boolean(busy) || search.trim() !== query}
                error={loadMoreError}
                loadMore={loadMore}
              />
            )}
          </div>
        </section>
        {showSidePreview && (
          <aside className={layout.panel} aria-labelledby="prompt-preview-title">
            <div className={layout.panelHead}>
              <h2 className={layout.heading} id="prompt-preview-title">
                <span className={layout.headingIcon}>
                  <PromptIcon size={15} aria-hidden="true" />
                </span>
                {selectedItem?.title || (kind === 'preset' ? '预设详情' : '提示词详情')}
              </h2>
              {selectedItem && !loading && !trash && renderEdit(selectedItem, false)}
            </div>
            {selectedItem && !loading ? (
              <>
                <div
                  className={`${layout.scroll} ${layout.detail} ${styles.preview}`}
                  ref={detailRef}
                  role="region"
                  aria-label="创作详情"
                  tabIndex={0}
                >
                  <div className={layout.panelHead}>
                    <div className={styles.previewMetadata}>
                      <span className={styles.category}>{selectedItem.category || '未分类'}</span>
                      {selectedItem.tags.map((tag) => (
                        <span key={tag} className={styles.category}>
                          {tag}
                        </span>
                      ))}
                    </div>
                    {!trash && (
                      <div className={layout.actions}>{renderPromptMaintenance(selectedItem)}</div>
                    )}
                  </div>
                  {selectedItem.kind === 'preset' && (
                    <div className="personal-preset-summary">
                      {presetDescription(selectedItem.config)}
                    </div>
                  )}
                  {selectedItem.prompt && (
                    <>
                      <h3>提示词内容</h3>
                      <p className={styles.promptText}>{selectedItem.prompt}</p>
                    </>
                  )}
                  {renderApplyError(selectedItem)}
                </div>
                {renderPromptActions(selectedItem, true)}
              </>
            ) : (
              <div className={layout.empty}>
                <PromptIcon size={24} aria-hidden="true" />
                <p>{loading ? '正在读取…' : '暂无可预览的内容'}</p>
              </div>
            )}
          </aside>
        )}
      </div>
      {sharing && (
        <PersonalPromptShare
          key={`${sharing.id}-${sharing.version}`}
          source={sharing}
          onClose={() => setSharing(null)}
          onSaved={() => {
            setSharing(null)
            setNotice('已提交审核，通过后会在发现灵感中公开。')
          }}
        />
      )}
      {editing && (
        <PersonalPromptEditor
          key={editing === 'new' ? 'new' : editing.id}
          item={editing === 'new' ? undefined : editing}
          seed={editing === 'new' ? { prompt: '' } : undefined}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setNotice('已保存到个人创作库')
            void reloadAfterChange()
          }}
        />
      )}
      {applying && (
        <PersonalPromptApply
          item={applying}
          onClose={() => setApplying(null)}
          onApply={(_application, values) => {
            bringToWorkbench(applying, values)
            setApplying(null)
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="移入回收站？"
          description={deleting.title}
          detail="内容与版本记录会保留，可从回收站恢复。"
          confirmLabel="移入回收站"
          busy={!!busy}
          error={error}
          onCancel={() => setDeleting(null)}
          onConfirm={() =>
            void action(
              'delete',
              async () => {
                await libraryRequest(`personal/prompts/${deleting.id}`, { method: 'DELETE' })
                setDeleting(null)
                await reloadAfterChange()
              },
              '已移入回收站',
            )
          }
        />
      )}
    </>
  )
}
