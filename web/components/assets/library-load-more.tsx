'use client'

import { useScrollLoadMore } from '@/components/use-scroll-load-more'
import layout from './library-layout.module.css'

export function LibraryLoadMore({
  loading,
  paused,
  error,
  loadMore,
}: {
  loading: boolean
  paused: boolean
  error: string
  loadMore: () => void
}) {
  const sentinelRef = useScrollLoadMore(!loading && !paused && !error, loadMore)
  const showButton = Boolean(error) || typeof IntersectionObserver === 'undefined'

  return (
    <div ref={sentinelRef} className={layout.pagination}>
      {error && (
        <p className="library-feedback is-error" role="alert">
          {error}
        </p>
      )}
      {showButton ? (
        <button
          type="button"
          className="library-load-more"
          disabled={loading || paused}
          onClick={loadMore}
        >
          {loading ? '正在加载…' : error ? '重试加载' : '加载更多'}
        </button>
      ) : (
        <p className={`library-end-note ${layout.paginationStatus}`} role="status">
          {loading && '正在加载更多…'}
        </p>
      )}
    </div>
  )
}
