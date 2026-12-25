'use client'

import { AppWindow, ChevronRight, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'

import { AccountBoundary } from '@/components/account-access'
import { useProtectedImageUrl } from '@/components/authenticated-image'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { StudioShell } from '@/components/studio-shell'
import { formatLibraryDate } from '@/lib/library'
import {
  createCanvas,
  deleteCanvas,
  listCanvases,
  renameCanvas,
  type CanvasPreview,
  type CanvasSummary,
} from '@/lib/canvas'

const PREVIEW_WIDTH = 104
const PREVIEW_HEIGHT = 64
const PREVIEW_INSET = 8

function CanvasPreviewGraph({ nodes, edges }: CanvasPreview) {
  const left = Math.min(...nodes.map((node) => node.x))
  const top = Math.min(...nodes.map((node) => node.y))
  const width = Math.max(...nodes.map((node) => node.x + node.w)) - left
  const height = Math.max(...nodes.map((node) => node.y + node.h)) - top
  const scale = Math.min(
    (PREVIEW_WIDTH - PREVIEW_INSET * 2) / width,
    (PREVIEW_HEIGHT - PREVIEW_INSET * 2) / height,
  )
  const insetX = (PREVIEW_WIDTH - width * scale) / 2
  const insetY = (PREVIEW_HEIGHT - height * scale) / 2
  const boxes = nodes.map((node) => ({
    id: node.id,
    type: node.type,
    x: insetX + (node.x - left) * scale,
    y: insetY + (node.y - top) * scale,
    width: Math.max(2, node.w * scale),
    height: Math.max(2, node.h * scale),
  }))
  const boxesById = new Map(boxes.map((box) => [box.id, box]))

  return (
    <svg className="canvas-card-graph" viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`}>
      {edges?.map((edge, index) => {
        const source = boxesById.get(edge.source)
        const target = boxesById.get(edge.target)
        if (!source || !target) return null
        return (
          <line
            key={`${edge.source}:${edge.target}:${index}`}
            x1={source.x + source.width}
            y1={source.y + source.height / 2}
            x2={target.x}
            y2={target.y + target.height / 2}
          />
        )
      })}
      {boxes.map(({ id, type, ...rect }) => (
        <rect key={id} data-node-type={type} rx={2} {...rect} />
      ))}
    </svg>
  )
}

function CanvasCardPreview({ preview }: { preview?: CanvasPreview }) {
  const previewRef = useRef<HTMLSpanElement>(null)
  const [nearViewport, setNearViewport] = useState(false)
  const candidatePath = preview?.thumbnailPath ?? ''
  const thumbnailPath = /^\/v1\/assets\/[\w-]+\/thumbnail$/.test(candidatePath) ? candidatePath : ''

  useEffect(() => {
    const element = previewRef.current
    if (!element || !thumbnailPath || nearViewport) return
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        setNearViewport(true)
        observer.disconnect()
      },
      { rootMargin: '144px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [thumbnailPath, nearViewport])

  return (
    <span className="canvas-card-preview" ref={previewRef} aria-hidden="true">
      {preview?.nodes?.length ? <CanvasPreviewGraph {...preview} /> : <Layers size={19} />}
      {nearViewport && thumbnailPath && <CanvasCardThumbnail path={thumbnailPath} />}
    </span>
  )
}

function CanvasCardThumbnail({ path }: { path: string }) {
  const { source } = useProtectedImageUrl(path, path)
  const [loadedSource, setLoadedSource] = useState('')
  if (!source) return null

  return (
    <img
      className="canvas-card-thumbnail"
      data-loaded={loadedSource === source}
      alt=""
      src={source}
      decoding="async"
      draggable={false}
      onLoad={() => setLoadedSource(source)}
      onError={() => setLoadedSource('')}
    />
  )
}

export function CanvasList() {
  return (
    <AccountBoundary section="canvas" title="智能画布" description="登录后管理你的无限画布。">
      <CanvasListContent />
    </AccountBoundary>
  )
}

function CanvasListContent() {
  const router = useRouter()
  const [canvases, setCanvases] = useState<CanvasSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const cancelRenameRef = useRef(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setCanvases(await listCanvases())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '画布列表读取失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const onCreate = async () => {
    setCreating(true)
    setError('')
    try {
      const record = await createCanvas('未命名画布')
      router.push(`/canvas/${record.id}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '新建画布失败')
      setCreating(false)
    }
  }

  const startRename = (item: CanvasSummary) => {
    cancelRenameRef.current = false
    setRenamingId(item.id)
    setRenameValue(item.name)
    setError('')
  }

  const commitRename = async (item: CanvasSummary) => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false
      setRenamingId(null)
      return
    }
    const name = renameValue.trim()
    if (!name || name === item.name) {
      setRenamingId(null)
      return
    }
    setRenameBusy(true)
    setError('')
    try {
      await renameCanvas(item.id, name)
      setCanvases((current) => current.map((c) => (c.id === item.id ? { ...c, name } : c)))
      setRenamingId(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '画布重命名失败')
    } finally {
      setRenameBusy(false)
    }
  }

  const confirmDelete = async () => {
    const id = deletingId
    if (!id) return
    setDeleteBusy(true)
    setError('')
    try {
      await deleteCanvas(id)
      setCanvases((current) => current.filter((item) => item.id !== id))
      setDeletingId(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '画布删除失败')
    } finally {
      setDeleteBusy(false)
    }
  }

  const newButton = (
    <button type="button" className="studio-primary" onClick={onCreate} disabled={creating}>
      <Plus size={16} aria-hidden="true" />
      {creating ? '新建中…' : '新建画布'}
    </button>
  )

  return (
    <StudioShell section="canvas" title="智能画布" actions={false}>
      <main className="canvas-manager">
        <header className="canvas-page-toolbar">
          <div className="canvas-page-heading">
            <span className="canvas-heading-icon">
              <AppWindow size={15} aria-hidden="true" />
            </span>
            <h1>我的画布</h1>
            {!loading && !error && <span>{canvases.length} 个画布</span>}
          </div>
          {newButton}
        </header>
        <section className="canvas-gallery" aria-label="我的画布列表" aria-busy={loading}>
          {error && (
            <p className="canvas-manager-error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p className="canvas-manager-status" role="status">
              正在读取画布…
            </p>
          ) : canvases.length === 0 ? (
            <div className="canvas-manager-empty">
              <Layers size={34} aria-hidden="true" />
              <strong>还没有画布</strong>
              <p>新建一张画布，串联文本与图像节点。</p>
            </div>
          ) : (
            <ul className="canvas-card-list">
              {canvases.map((item) => {
                const renaming = renamingId === item.id
                return (
                  <li key={item.id} className="canvas-card">
                    <CanvasCardPreview preview={item.preview} />
                    {renaming ? (
                      <input
                        className="canvas-card-rename-input"
                        value={renameValue}
                        maxLength={120}
                        aria-label="画布名称"
                        disabled={renameBusy}
                        autoFocus
                        onChange={(event) => setRenameValue(event.target.value)}
                        onBlur={() => void commitRename(item)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return
                          if (event.key === 'Escape') cancelRenameRef.current = true
                          if (event.key === 'Enter' || event.key === 'Escape') {
                            event.currentTarget.blur()
                          }
                        }}
                      />
                    ) : (
                      <>
                        <Link href={`/canvas/${item.id}`} className="canvas-card-open">
                          <span className="canvas-card-copy">
                            <span className="canvas-card-name" title={item.name}>
                              {item.name}
                            </span>
                            <span className="canvas-card-meta">
                              <span>
                                {item.nodeCount} 个节点 · {item.edgeCount} 条连线
                              </span>
                              <time dateTime={item.updatedAt}>
                                {formatLibraryDate(item.updatedAt)}
                              </time>
                            </span>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </Link>
                        <div className="canvas-card-actions">
                          <button
                            type="button"
                            className="canvas-card-rename"
                            aria-label={`重命名画布 ${item.name}`}
                            title="重命名"
                            onClick={() => startRename(item)}
                          >
                            <Pencil size={14} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="canvas-card-delete"
                            aria-label={`删除画布 ${item.name}`}
                            title="删除画布"
                            onClick={() => setDeletingId(item.id)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </main>

      {deletingId && (
        <ConfirmDialog
          title="删除画布"
          description="删除后画布里的节点与连线会一并移除。"
          detail="此操作不可恢复。"
          confirmLabel="删除画布"
          intent="danger"
          busy={deleteBusy}
          error={error}
          onCancel={() => setDeletingId(null)}
          onConfirm={confirmDelete}
        />
      )}
    </StudioShell>
  )
}
