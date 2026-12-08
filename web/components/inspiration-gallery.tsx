'use client'

import { BackToTop } from '@/components/back-to-top'
import { DialogActions } from '@/components/dialog-actions'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import Link from 'next/link'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'

import { apiBaseUrl } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import {
  inspirationTemplate,
  inspirationWorkbenchUrl,
  type InspirationTemplate,
} from '@/lib/inspiration-handoff'
import { InfoDialog } from './info-dialog'
import { LibrarySelect } from './library-controls'
import { useLibraryPreview } from './assets/use-library-preview'
import layout from './assets/library-layout.module.css'
import { arrangeInspirationRows, inspirationRowGap } from './inspiration-rows'
import { SavePersonalPrompt } from './save-personal-prompt'
import { useInspirationLoadMore } from './workbench/use-inspiration-load-more'
import { type InspirationPrompt, useInspirationPrompts } from './workbench/use-inspiration-prompts'
import styles from './inspiration-gallery.module.css'

const inspirationRecordsId = 'inspiration-records'

interface InspirationGalleryProps {
  onUsePrompt?: (template: InspirationTemplate) => void
}
interface InspirationCardProps extends InspirationGalleryProps {
  item: InspirationPrompt
  copied: boolean
  showCategory: boolean
  selected?: boolean
  onInspect: (item: InspirationPrompt) => void
  onCopy: (item: InspirationPrompt) => void
}

function InspirationImage({ item, className }: { item: InspirationPrompt; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [item.imageUrl])
  const imageUrl = item.imageUrl.startsWith('/') ? `${apiBaseUrl}${item.imageUrl}` : item.imageUrl
  if (!item.imageUrl || failed)
    return (
      <span className={styles.imageFallback}>
        <ImageIcon size={30} aria-hidden="true" />
        <span>暂无预览</span>
      </span>
    )
  return (
    <img
      className={className}
      src={imageUrl}
      alt={`${item.title}案例图`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

function UseTemplate({
  item,
  onUsePrompt,
  className,
  compact = false,
}: InspirationGalleryProps & { item: InspirationPrompt; className?: string; compact?: boolean }) {
  const label = '去生图'
  const actionProps = {
    className,
    'aria-label': label,
    title: compact ? label : undefined,
  }
  const content = (
    <>
      <span className={compact ? styles.quickUseLabel : undefined}>{label}</span>
      <ArrowUpRight size={15} aria-hidden="true" />
    </>
  )
  return onUsePrompt ? (
    <button type="button" {...actionProps} onClick={() => onUsePrompt(inspirationTemplate(item))}>
      {content}
    </button>
  ) : (
    <Link
      {...actionProps}
      href={inspirationWorkbenchUrl(item.id)}
      prefetch={compact ? false : undefined}
    >
      {content}
    </Link>
  )
}

function promptSeed(item: InspirationPrompt) {
  return {
    title: item.title,
    prompt: item.prompt,
    source: item.source || '发现灵感',
    favorite: true,
  }
}

function InspirationCard({
  item,
  copied,
  showCategory,
  selected,
  onInspect,
  onCopy,
  onUsePrompt,
}: InspirationCardProps) {
  return (
    <article className={styles.card} data-selected={selected || undefined}>
      <button
        type="button"
        className={styles.cardTrigger}
        aria-label={`查看${item.title}的提示词`}
        aria-pressed={selected}
        aria-haspopup={selected === undefined ? 'dialog' : undefined}
        onClick={() => onInspect(item)}
      >
        <span className={styles.cover}>
          <InspirationImage item={item} />
        </span>
        <span className={styles.cardCaption}>
          <span className={styles.cardInfo}>
            <span className={styles.cardTitle} title={item.title}>
              {item.title}
            </span>
            {showCategory && item.category && (
              <span className={styles.cardCategory}>{item.category}</span>
            )}
          </span>
          {selected ? (
            <Check size={14} aria-hidden="true" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" />
          )}
        </span>
      </button>
      <div className={styles.cardActions} role="group" aria-label={`${item.title}的快捷操作`}>
        <UseTemplate item={item} onUsePrompt={onUsePrompt} className={styles.quickUse} compact />
        <button
          type="button"
          className={styles.quickIcon}
          aria-label={copied ? '已复制' : '复制提示词'}
          title={copied ? '已复制' : '复制提示词'}
          onClick={() => onCopy(item)}
        >
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
        </button>
        <SavePersonalPrompt seed={promptSeed(item)} className={styles.quickIcon} iconOnly />
      </div>
    </article>
  )
}

function CategoryChip({
  name,
  count,
  selected,
  onSelect,
}: {
  name: string
  count?: number
  selected: boolean
  onSelect: (name: string) => void
}) {
  return (
    <button
      type="button"
      className={styles.categoryChip}
      aria-pressed={selected}
      title={`${name || '全部'}${count === undefined ? '' : `：全库 ${count} 个模板`}`}
      onClick={() => onSelect(name)}
    >
      <span>{name || '全部'}</span>
    </button>
  )
}

function PromptDetail({
  item,
  error,
  copyAction,
}: {
  item: InspirationPrompt
  error?: string
  copyAction?: ReactNode
}) {
  return (
    <>
      {error && (
        <p className="settings-error" role="alert">
          {error}
        </p>
      )}
      {item.requiresReference && (
        <p className={styles.referenceTag}>
          <ImageIcon size={14} aria-hidden="true" />
          此模板需要参考图，请按说明准备自己的素材。
        </p>
      )}
      {item.instructions && (
        <p className={styles.detailInstructions}>使用说明：{item.instructions}</p>
      )}
      <div className={styles.promptContent}>
        <div className={styles.promptHead}>
          <h3 className={styles.detailLabel}>提示词</h3>
          {copyAction}
        </div>
        <p className={styles.detailPrompt}>{item.prompt}</p>
      </div>
    </>
  )
}

export function InspirationGallery({
  onUsePrompt,
  pageActions,
}: InspirationGalleryProps & { pageActions?: ReactNode }) {
  const wideViewport = useLibraryPreview()
  const isPage = pageActions != null
  const sidePreview = isPage && wideViewport
  const GalleryRoot = isPage ? 'main' : 'div'
  const {
    prompts,
    categories,
    category,
    searchInput,
    query,
    total,
    allTotal,
    isLoading,
    error,
    loadMoreError,
    hasMore,
    categoriesLoading,
    categoriesError,
    changeCategory,
    setSearchInput,
    clearSearch,
    resetFilters,
    loadMore,
    reload,
    reloadCategories,
  } = useInspirationPrompts()
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [activePromptId, setActivePromptId] = useState<string | null>(null)
  const [selectedPrompt, setSelectedPrompt] = useState<InspirationPrompt | null>(null)
  const [copyError, setCopyError] = useState<{ id: string; message: string } | null>(null)
  const activePrompt = prompts.find((item) => item.id === activePromptId) ?? prompts[0]
  const resultsRef = useRef<HTMLDivElement>(null)
  const sideDetailsRef = useRef<HTMLDivElement>(null)
  const [resultsWidth, setResultsWidth] = useState(0)
  const copiedTimer = useRef<number | undefined>(undefined)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      window.clearTimeout(copiedTimer.current)
    }
  }, [])

  const hasFilters = Boolean(category || searchInput || query)
  useLayoutEffect(() => {
    if (isPage) return
    const results = resultsRef.current
    if (!results) return
    const measure = () => setResultsWidth(results.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(results)
    return () => observer.disconnect()
  }, [isPage])
  useLayoutEffect(() => {
    if (sideDetailsRef.current) sideDetailsRef.current.scrollTop = 0
  }, [activePrompt?.id])
  useLayoutEffect(() => {
    if (isPage && resultsRef.current) resultsRef.current.scrollTop = 0
  }, [isPage, category, query])
  const rows = useMemo(
    () => (resultsWidth > 0 ? arrangeInspirationRows(prompts, resultsWidth) : null),
    [prompts, resultsWidth],
  )
  const loadMoreRef = useInspirationLoadMore(
    !onUsePrompt &&
      !selectedPrompt &&
      hasMore &&
      !isLoading &&
      !loadMoreError &&
      searchInput === query,
    loadMore,
  )

  async function copyPrompt(item: InspirationPrompt, showDetailsOnFailure = false) {
    setCopyError(null)
    try {
      await copyText(item.prompt)
      if (!active.current) return
      setCopiedId(item.id)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      if (!active.current) return
      setCopyError({ id: item.id, message: '浏览器未允许复制，可选中下方提示词后手动复制。' })
      if (showDetailsOnFailure) {
        if (sidePreview) setActivePromptId(item.id)
        else setSelectedPrompt((current) => current ?? item)
      }
    }
  }
  function inspect(item: InspirationPrompt) {
    setCopyError(null)
    if (sidePreview) setActivePromptId(item.id)
    else setSelectedPrompt(item)
  }
  function renderCopyButton(item: InspirationPrompt, concise = false) {
    const copied = copiedId === item.id
    const Icon = copied ? Check : Copy
    return (
      <button
        type="button"
        className={concise ? styles.panelCopy : 'studio-secondary'}
        onClick={() => void copyPrompt(item)}
      >
        <Icon size={15} aria-hidden="true" />
        {copied ? '已复制' : concise ? '复制' : '复制提示词'}
      </button>
    )
  }
  function renderCard(item: InspirationPrompt) {
    return (
      <InspirationCard
        key={item.id}
        item={item}
        copied={copiedId === item.id}
        showCategory={isPage}
        selected={sidePreview ? activePrompt?.id === item.id : undefined}
        onInspect={inspect}
        onCopy={(prompt) => void copyPrompt(prompt, true)}
        onUsePrompt={onUsePrompt}
      />
    )
  }

  return (
    <GalleryRoot
      className={`${styles.gallery}${isPage ? ` ${styles.pageGallery} ${layout.page}` : ''}`}
    >
      <span className="sr-only" role="status">
        {!selectedPrompt && copiedId ? '提示词已复制' : ''}
      </span>
      <header className={isPage ? `${layout.toolbar} ${styles.pageToolbar}` : styles.intro}>
        {onUsePrompt && <h2 className={styles.title}>选择灵感模板</h2>}
        <div className={styles.search} role="search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            placeholder="搜索标题、提示词或来源"
            aria-label="搜索提示词"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className={styles.searchClear}
              aria-label="清除搜索"
              onClick={clearSearch}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {isPage && (
          <LibrarySelect
            label="按分类筛选"
            value={category ? `category:${category}` : 'all'}
            options={[
              ['all', '全部分类'],
              ...categories.map((item) => [`category:${item.category}`, item.category] as const),
            ]}
            onChange={(value) =>
              changeCategory(value === 'all' ? '' : value.slice('category:'.length))
            }
          />
        )}
        {pageActions}
      </header>

      {(!isPage || categoriesError || (categoriesLoading && !categories.length)) && (
        <div className={styles.filters}>
          {!isPage && (
            <div className={styles.categoryRail} role="group" aria-label="按分类筛选">
              <CategoryChip
                name=""
                count={categoriesLoading || categoriesError ? undefined : allTotal}
                selected={category === ''}
                onSelect={changeCategory}
              />
              {categories.map((item) => (
                <CategoryChip
                  key={item.category}
                  name={item.category}
                  count={item.count}
                  selected={category === item.category}
                  onSelect={changeCategory}
                />
              ))}
            </div>
          )}
          {categoriesLoading && !categories.length && (
            <span className={styles.categoryHelp} role="status">
              正在加载分类…
            </span>
          )}
          {categoriesError && (
            <div className={styles.categoryError} role="alert">
              <span>{categoriesError}</span>
              <button type="button" onClick={reloadCategories}>
                重试分类
              </button>
            </div>
          )}
        </div>
      )}

      <div
        className={
          isPage ? `${layout.workspace}${sidePreview ? ` ${layout.split}` : ''}` : undefined
        }
      >
        <section
          className={isPage ? layout.panel : styles.results}
          aria-labelledby="inspiration-list-title"
          aria-busy={isLoading}
        >
          <div className={isPage ? layout.panelHead : styles.resultsHead}>
            <h2
              className={isPage ? layout.heading : styles.resultTitle}
              id="inspiration-list-title"
            >
              {isPage && (
                <span className={layout.headingIcon}>
                  <BookOpen size={15} aria-hidden="true" />
                </span>
              )}
              {category || '全部灵感'}
            </h2>
            <div className={layout.controls}>
              <span className={styles.resultCount}>
                {isLoading && !prompts.length ? '正在查找模板…' : `${total} 个模板`}
                {query ? ` / 搜索“${query}”` : ''}
              </span>
              {hasFilters && (
                <button type="button" className={styles.reset} onClick={resetFilters}>
                  重置筛选
                </button>
              )}
            </div>
          </div>
          <div
            ref={resultsRef}
            className={isPage ? layout.scroll : undefined}
            id={isPage ? inspirationRecordsId : undefined}
            role={isPage ? 'region' : undefined}
            aria-label={isPage ? '灵感作品' : undefined}
            tabIndex={isPage ? 0 : undefined}
          >
            {error && (
              <div className={styles.state} role="alert">
                <ImageIcon className={styles.stateIcon} size={28} aria-hidden="true" />
                <p>{error}</p>
                <button type="button" className={styles.stateAction} onClick={reload}>
                  <RefreshCw size={15} aria-hidden="true" />
                  重新加载
                </button>
              </div>
            )}
            {!prompts.length && !isLoading && !error && (
              <div className={styles.state}>
                <ImageIcon className={styles.stateIcon} size={30} aria-hidden="true" />
                <p>
                  {query
                    ? `没有匹配“${query}”的模板${category ? `，当前分类为“${category}”` : ''}。`
                    : category
                      ? `“${category}”分类暂无公开模板。`
                      : '灵感库还没有公开模板。'}
                </p>
                {hasFilters ? (
                  <button type="button" className={styles.stateAction} onClick={resetFilters}>
                    查看全部灵感
                  </button>
                ) : (
                  <Link className={styles.stateAction} href="/studio?mode=general">
                    开始创作
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}
            {rows
              ? rows.map((row) => (
                  <div
                    key={row.items[0]!.id}
                    className={styles.galleryRow}
                    style={
                      {
                        gridTemplateColumns: row.widths.map((width) => `${width}px`).join(' '),
                        '--cover-height': `${row.height}px`,
                        '--row-gap': `${inspirationRowGap(resultsWidth)}px`,
                      } as CSSProperties
                    }
                  >
                    {row.items.map(renderCard)}
                  </div>
                ))
              : prompts.length > 0 && <div className={styles.grid}>{prompts.map(renderCard)}</div>}
            {isLoading && !prompts.length && (
              <div className={styles.grid} role="status" aria-label="正在加载灵感">
                {Array.from({ length: 6 }, (_, index) => (
                  <div
                    className={`${styles.card} ${styles.skeleton}`}
                    key={index}
                    aria-hidden="true"
                  >
                    <span className={styles.cover} />
                    <div className={styles.cardCaption}>
                      <span className={styles.skeletonLine} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {loadMoreError && (
              <p className={styles.categoryError} role="alert">
                {loadMoreError}
              </p>
            )}
            {hasMore && (
              <div ref={loadMoreRef} className={styles.loadMore}>
                <button
                  type="button"
                  className={styles.stateAction}
                  disabled={isLoading}
                  onClick={loadMore}
                >
                  {isLoading ? '正在加载…' : loadMoreError ? '重试加载' : '加载更多'}
                </button>
                <span className={styles.resultCount}>
                  已显示 {prompts.length} / {total} 个模板
                </span>
              </div>
            )}
            {!hasMore && prompts.length > 0 && !isLoading && (
              <p className={styles.endNote}>
                {prompts.length === total ? '已展示全部' : '本次已展示'} {prompts.length} 个模板
              </p>
            )}
          </div>
          {isPage && (
            <BackToTop
              targetId={inspirationRecordsId}
              className={`studio-back-to-top ${styles.listBackToTop}`}
            />
          )}
        </section>
        {sidePreview && (
          <aside className={layout.panel} aria-labelledby="inspiration-preview-title">
            <div className={layout.panelHead}>
              <h2 className={layout.heading} id="inspiration-preview-title">
                <span className={layout.headingIcon}>
                  <ImageIcon size={15} aria-hidden="true" />
                </span>
                灵感详情
              </h2>
              {activePrompt && (
                <div className={layout.controls}>
                  {activePrompt.category && (
                    <span className={styles.panelCategory}>{activePrompt.category}</span>
                  )}
                  <button
                    type="button"
                    className="library-command"
                    aria-label="打开完整灵感详情"
                    aria-haspopup="dialog"
                    onClick={() => {
                      setCopyError(null)
                      setSelectedPrompt(activePrompt)
                    }}
                  >
                    <Maximize2 size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            {activePrompt ? (
              <>
                <div
                  ref={sideDetailsRef}
                  className={`${layout.detail} ${layout.scroll} ${styles.panelDetail}`}
                  role="region"
                  aria-label="灵感提示词内容"
                  tabIndex={0}
                >
                  <div className={styles.panelArtwork}>
                    <InspirationImage key={activePrompt.id} item={activePrompt} />
                  </div>
                  <div>
                    <h3 className={styles.panelTitle}>{activePrompt.title}</h3>
                    {activePrompt.source && (
                      <p className={styles.resultCount}>{activePrompt.source}</p>
                    )}
                  </div>
                  <PromptDetail
                    item={activePrompt}
                    error={copyError?.id === activePrompt.id ? copyError.message : undefined}
                    copyAction={renderCopyButton(activePrompt, true)}
                  />
                </div>
                <div className={layout.actions}>
                  <SavePersonalPrompt key={activePrompt.id} seed={promptSeed(activePrompt)} />
                  <UseTemplate
                    item={activePrompt}
                    onUsePrompt={onUsePrompt}
                    className={`studio-primary ${layout.primaryAction}`}
                  />
                </div>
              </>
            ) : (
              <div className={layout.empty}>
                <ImageIcon size={24} aria-hidden="true" />
                <p>{isLoading ? '正在加载灵感…' : '暂无可预览的灵感'}</p>
              </div>
            )}
          </aside>
        )}
      </div>

      {selectedPrompt && (
        <InfoDialog
          title={selectedPrompt.title}
          subtitle={[selectedPrompt.category, selectedPrompt.source].filter(Boolean).join(' · ')}
          onClose={() => setSelectedPrompt(null)}
          hideActions
          scrollBody
          footer={
            <DialogActions className={styles.detailActions}>
              {renderCopyButton(selectedPrompt)}
              <SavePersonalPrompt seed={promptSeed(selectedPrompt)} />
              <UseTemplate
                item={selectedPrompt}
                className="studio-primary"
                onUsePrompt={
                  onUsePrompt
                    ? (template) => {
                        onUsePrompt(template)
                        setSelectedPrompt(null)
                      }
                    : undefined
                }
              />
            </DialogActions>
          }
        >
          <div className={`dialog-scroll-body ${styles.detailContent}`} data-gallery-scroll>
            <div className={styles.detailArtwork}>
              <InspirationImage item={selectedPrompt} className={styles.detailImage} />
            </div>
            <div
              className={styles.detailText}
              role="region"
              aria-label="提示词详情"
              tabIndex={0}
              data-gallery-scroll
            >
              <span className="sr-only" role="status">
                {copiedId === selectedPrompt.id ? '提示词已复制' : ''}
              </span>
              <PromptDetail
                item={selectedPrompt}
                error={copyError?.id === selectedPrompt.id ? copyError.message : undefined}
              />
            </div>
          </div>
        </InfoDialog>
      )}
    </GalleryRoot>
  )
}
