'use client'

import Link from 'next/link'
import {
  ArrowUpRight,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { BackToTop } from '@/components/back-to-top'
import { DialogActions } from '@/components/dialog-actions'
import { InfoDialog } from '@/components/info-dialog'
import { SavePersonalPrompt } from '@/components/save-personal-prompt'
import { useScrollLoadMore } from '@/components/use-scroll-load-more'
import {
  type InspirationPrompt,
  useInspirationPrompts,
} from '@/components/workbench/use-inspiration-prompts'
import { apiBaseUrl } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { inspirationWorkbenchUrl } from '@/lib/inspiration-handoff'
import styles from './home-inspiration-feed.module.css'

const SKELETON_HEIGHTS = [280, 210, 320, 240, 290, 220, 310, 250, 270, 230] as const

function resolveImageUrl(imageUrl: string) {
  return imageUrl.startsWith('/') ? `${apiBaseUrl}${imageUrl}` : imageUrl
}

function promptSeed(item: InspirationPrompt) {
  return {
    title: item.title,
    prompt: item.prompt,
    source: item.source || '发现灵感',
    favorite: true,
  }
}

function FeedImage({
  item,
  className,
}: {
  item: InspirationPrompt
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [item.imageUrl])
  if (!item.imageUrl || failed) {
    return (
      <span className={styles.imageFallback}>
        <ImageIcon size={26} aria-hidden="true" />
        <span>暂无预览</span>
      </span>
    )
  }
  return (
    <img
      src={resolveImageUrl(item.imageUrl)}
      alt={`${item.title}灵感作品`}
      width={item.width > 0 ? item.width : 800}
      height={item.height > 0 ? item.height : 1000}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setFailed(true)}
    />
  )
}

export function HomeInspirationFeed() {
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
  const [selectedPrompt, setSelectedPrompt] = useState<InspirationPrompt | null>(null)
  const [copyError, setCopyError] = useState<{ id: string; message: string } | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const copiedTimer = useRef<number | undefined>(undefined)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(copiedTimer.current)
    }
  }, [])

  // ⌘K / Ctrl+K quick focus to inspiration search bar
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const loadMoreRef = useScrollLoadMore(
    !selectedPrompt && hasMore && !isLoading && !loadMoreError && searchInput === query,
    loadMore,
  )

  const hasFilters = Boolean(category || searchInput || query)

  const similarItems = useMemo(() => {
    if (!selectedPrompt) return []
    const sameCategory = prompts.filter(
      (item) => item.id !== selectedPrompt.id && item.category === selectedPrompt.category,
    )
    const fallback = prompts.filter((item) => item.id !== selectedPrompt.id)
    return (sameCategory.length >= 3 ? sameCategory : fallback).slice(0, 3)
  }, [prompts, selectedPrompt])

  async function handleCopy(item: InspirationPrompt, openOnFailure = false) {
    setCopyError(null)
    try {
      await copyText(item.prompt)
      if (!mounted.current) return
      setCopiedId(item.id)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      if (!mounted.current) return
      setCopyError({ id: item.id, message: '浏览器未允许复制，可选中提示词后手动复制。' })
      if (openOnFailure) setSelectedPrompt((current) => current ?? item)
    }
  }

  return (
    <section
      id="inspiration-feed"
      tabIndex={-1}
      className={styles.feedSection}
      aria-labelledby="home-inspiration-title"
    >
      <span className="sr-only" role="status">
        {copiedId ? '提示词已复制' : ''}
      </span>

      <div className={styles.stickyBar}>
        <div className={styles.categoryRail} role="group" aria-label="灵感分类筛选">
          <button
            type="button"
            className={styles.categoryPill}
            aria-pressed={category === ''}
            onClick={() => changeCategory('')}
          >
            <span>全部</span>
            {!categoriesLoading && !categoriesError && allTotal > 0 && (
              <span className={styles.categoryCount}>{allTotal}</span>
            )}
          </button>
          {categories.map((item) => (
            <button
              key={item.category}
              type="button"
              className={styles.categoryPill}
              aria-pressed={category === item.category}
              onClick={() => changeCategory(item.category)}
            >
              <span>{item.category}</span>
            </button>
          ))}
          {categoriesError && (
            <button type="button" className={styles.categoryPill} onClick={reloadCategories}>
              重试分类
            </button>
          )}
        </div>

        <div className={styles.searchWrap} role="search">
          <Search size={15} className={styles.searchIcon} aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            className={styles.searchInput}
            placeholder="搜索提示词..."
            aria-label="搜索灵感提示词"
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
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className={styles.feedMeta}>
        <h2 id="home-inspiration-title" className={styles.feedHeading}>
          {category || '精选灵感瀑布流'}
        </h2>
        <div className={styles.feedMetaRight}>
          <span>
            {isLoading && !prompts.length
              ? '正在加载灵感作品…'
              : total > 0
                ? `${total} 个公开灵感模板`
                : '公开提示词与视觉范例'}
            {query ? ` · 搜索“${query}”` : ''}
          </span>
          {hasFilters && (
            <button type="button" className={styles.resetButton} onClick={resetFilters}>
              重置筛选
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.stateBox} role="alert">
          <ImageIcon size={28} aria-hidden="true" />
          <p>{error}</p>
          <button type="button" className={styles.stateAction} onClick={reload}>
            <RefreshCw size={14} aria-hidden="true" />
            重新加载
          </button>
        </div>
      )}

      {!error && !isLoading && prompts.length === 0 && (
        <div className={styles.stateBox}>
          <ImageIcon size={28} aria-hidden="true" />
          <p>
            {query
              ? `没有匹配“${query}”的灵感模板${category ? `（当前分类：${category}）` : ''}。`
              : category
                ? `“${category}”分类暂无公开灵感。`
                : '灵感库暂无公开作品，可以先直接进入工作台开始创作。'}
          </p>
          {hasFilters ? (
            <button type="button" className={styles.stateAction} onClick={resetFilters}>
              查看全部灵感
            </button>
          ) : (
            <Link className={styles.stateAction} href="/studio?mode=general">
              进入工作台创作
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      {isLoading && prompts.length === 0 && (
        <div className={styles.masonry} role="status" aria-label="正在加载灵感瀑布流">
          {SKELETON_HEIGHTS.map((height, index) => (
            <div
              key={index}
              className={styles.skeletonCard}
              style={{ height }}
              aria-hidden="true"
            />
          ))}
        </div>
      )}

      {prompts.length > 0 && (
        <div className={styles.masonry}>
          {prompts.map((item) => {
            const copied = copiedId === item.id
            const aspect =
              item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : undefined
            return (
              <article key={item.id} className={styles.card}>
                <button
                  type="button"
                  className={styles.cardTrigger}
                  aria-label={`查看「${item.title}」提示词详情`}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setCopyError(null)
                    setSelectedPrompt(item)
                  }}
                >
                  <span
                    className={styles.cover}
                    style={aspect ? { aspectRatio: aspect } : undefined}
                  >
                    <FeedImage item={item} className={styles.coverImage} />
                  </span>
                </button>

                {item.category && <span className={styles.categoryBadge}>{item.category}</span>}

                <div className={styles.bookmarkWrap}>
                  <SavePersonalPrompt
                    seed={promptSeed(item)}
                    className={styles.bookmarkButton}
                    iconOnly
                  />
                </div>

                <div className={styles.hoverOverlay}>
                  <span className={styles.hoverTitle} title={item.title}>
                    {item.title}
                  </span>
                  <div className={styles.hoverActions}>
                    <button
                      type="button"
                      className={styles.actionCopy}
                      onClick={() => void handleCopy(item, true)}
                    >
                      {copied ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                      {copied ? '已复制' : '复制'}
                    </button>
                    <Link
                      className={styles.actionCreate}
                      href={inspirationWorkbenchUrl(item.id)}
                      prefetch={false}
                    >
                      去生图
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {loadMoreError && (
        <div className={styles.loadMore} role="alert">
          <p>{loadMoreError}</p>
          <button type="button" className={styles.stateAction} onClick={loadMore}>
            重试加载更多
          </button>
        </div>
      )}

      {hasMore && !loadMoreError && (
        <div ref={loadMoreRef} className={styles.loadMore}>
          {isLoading ? (
            <span className={styles.loadSpinner} role="status">
              <Loader2 size={16} className={styles.spinnerIcon} aria-hidden="true" />
              正在加载更多灵感…
            </span>
          ) : (
            <button type="button" className={styles.stateAction} onClick={loadMore}>
              加载更多灵感（已显示 {prompts.length} / {total}）
            </button>
          )}
        </div>
      )}

      {!hasMore && prompts.length > 0 && !isLoading && (
        <p className={styles.endNote}>已展示全部 {prompts.length} 个精选灵感模板</p>
      )}

      <BackToTop targetId="marketing-main" className="studio-back-to-top" />

      {selectedPrompt && (
        <InfoDialog
          title={selectedPrompt.title}
          subtitle={[selectedPrompt.category, selectedPrompt.source].filter(Boolean).join(' · ')}
          onClose={() => setSelectedPrompt(null)}
          hideActions
          scrollBody
          footer={
            <DialogActions className={styles.detailActions}>
              <button
                type="button"
                className="studio-secondary"
                onClick={() => void handleCopy(selectedPrompt)}
              >
                {copiedId === selectedPrompt.id ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {copiedId === selectedPrompt.id ? '已复制提示词' : '复制提示词'}
              </button>
              <SavePersonalPrompt seed={promptSeed(selectedPrompt)} />
              <Link
                href={inspirationWorkbenchUrl(selectedPrompt.id)}
                className="studio-primary"
              >
                带入工作台去生图
                <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </DialogActions>
          }
        >
          <div className={styles.detailGrid}>
            <div className={styles.detailArtwork}>
              <FeedImage item={selectedPrompt} className={styles.detailImage} />
            </div>
            <div className={styles.detailPanel}>
              {copyError?.id === selectedPrompt.id && (
                <p className="settings-error" role="alert">
                  {copyError.message}
                </p>
              )}
              {selectedPrompt.requiresReference && (
                <p className={styles.detailHint}>
                  此模板需要参考图，带入工作台后请上传你自己的商品或人物素材。
                </p>
              )}
              {selectedPrompt.instructions && (
                <p className={styles.detailHint}>使用说明：{selectedPrompt.instructions}</p>
              )}
              <div className={styles.detailPromptBox}>
                <div className={styles.detailPromptHead}>
                  <h3 className={styles.detailPromptLabel}>提示词 Prompt</h3>
                </div>
                <p className={styles.detailPromptText}>{selectedPrompt.prompt}</p>
              </div>
              {similarItems.length > 0 && (
                <div className={styles.similarSection}>
                  <p className={styles.similarTitle}>相似灵感</p>
                  <div className={styles.similarRow}>
                    {similarItems.map((similar) => (
                      <button
                        key={similar.id}
                        type="button"
                        className={styles.similarThumb}
                        title={similar.title}
                        aria-label={`切换到相似灵感：${similar.title}`}
                        onClick={() => {
                          setCopyError(null)
                          setSelectedPrompt(similar)
                        }}
                      >
                        <FeedImage item={similar} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </InfoDialog>
      )}
    </section>
  )
}
