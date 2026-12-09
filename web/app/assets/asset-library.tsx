'use client'

import { DialogActions } from '@/components/dialog-actions'

import {
  Archive,
  ChevronDown,
  Clock3,
  Folder,
  Image as ImageIcon,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { downloadProtectedAsset } from '@/components/authenticated-image'
import {
  AssetLibraryActions,
  type AssetLibraryView,
} from '@/components/assets/asset-library-navigation'
import { AssetListCacheContext, type AssetListPage } from '@/components/assets/asset-list-cache'
import { AssetGrid } from '@/components/assets/asset-grid'
import { AssetSelectionToolbar } from '@/components/assets/asset-selection-toolbar'
import { AssetAdvancedFilters } from '@/components/assets/asset-advanced-filters'
import { AssetProjectDialog } from '@/components/assets/asset-project-dialog'
import { FavoriteStar } from '@/components/favorite-star'
import { TaskGrid } from '@/components/assets/task-grid'
import { TaskPreviewPanel, TaskDetails } from '@/components/assets/task-preview'
import {
  AssetPreview,
  AssetPreviewPanel,
  BatchAssetPreview,
} from '@/components/assets/asset-preview'
import layout from '@/components/assets/library-layout.module.css'
import { LibraryLoadMore } from '@/components/assets/library-load-more'
import { useLibraryPreview } from '@/components/assets/use-library-preview'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { InfoDialog } from '@/components/info-dialog'
import { LibraryDialog, LibrarySelect } from '@/components/library-controls'
import { usePromptReverse } from '@/components/prompt-reverse-provider'
import { ImageLightbox } from '@/components/workbench/image-lightbox'
import { LazyImageComparison } from '@/components/image-comparison-button'
import {
  comparisonCandidates,
  comparisonReferences,
  type ComparisonImage,
} from '@/lib/image-comparison'
import { historyWorkbenchUrl } from '@/components/workbench/use-workbench-handoff'
import {
  taskModeLabel,
  taskTitle,
  activeTaskStatuses,
  type HistoryTask,
} from '@/components/workbench/use-task-history'
import { deleteGeneratedAsset, deleteGenerationTask, getAccessToken } from '@/lib/api'
import {
  assetFilename,
  assetTitle,
  formatLibraryDate,
  downloadLibraryAssets,
  libraryRequest,
  mergeLibraryPage,
  type LibraryAsset,
  type LibraryProject,
} from '@/lib/library'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './asset-library.module.css'

const toolOptions: Array<[string, string]> = [
  ['all', '全部工具'],
  ['general', 'AI 生图'],
  ['product-main', '商品主图'],
  ['detail-page', '商品详情'],
  ['viral-recreate', '爆款复刻'],
  ['product-retouch', '产品精修'],
  ['clothing-set', '服装组图'],
]
const taskPollInterval = 5000
const taskBatchSize = 100

type AssetContentView = Exclude<AssetLibraryView, 'prompts'>
type ListRequest = 'first-page' | 'next-page'

export function AssetLibrary({ view }: { view: AssetContentView }) {
  const cache = useContext(AssetListCacheContext)?.assets
  const router = useRouter()
  const searchParams = useSearchParams()
  const { openReverse } = usePromptReverse()
  const showSidePreview = useLibraryPreview()
  const [projects, setProjects] = useState<LibraryProject[]>([])
  const [project, setProject] = useState(searchParams.get('project') || 'all')
  const [favorite, setFavorite] = useState(false)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [tool, setTool] = useState('all')
  const [tag, setTag] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState('newest')
  const [density, setDensity] = useState<'comfortable' | 'compact'>('compact')
  const [assets, setAssets] = useState<LibraryAsset[]>([])
  const [tasks, setTasks] = useState<HistoryTask[]>([])
  const [total, setTotal] = useState(0)
  const [cursor, setCursor] = useState('')
  const [loading, setLoading] = useState(true)
  const [listRequest, setListRequest] = useState<ListRequest | null>(null)
  const refreshing = listRequest === 'first-page'
  const loadingMore = listRequest === 'next-page'
  const [loadMoreError, setLoadMoreError] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [batchMode, setBatchMode] = useState(false)
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null)
  const [preview, setPreview] = useState<LibraryAsset | null>(null)
  const [lightbox, setLightbox] = useState<{ path: string; alt: string; filename: string } | null>(
    null,
  )
  const [comparison, setComparison] = useState<{
    candidates: ComparisonImage[]
    initialLeft: string
    initialRight?: string
    originalFallbackPaths?: string[]
    projectId?: string
  } | null>(null)
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null)
  const activeTask = tasks.find((task) => task.id === activeTaskId)
  const detailTask = tasks.find((task) => task.id === detailTaskId)
  const activeAsset = assets.find((asset) => asset.id === activeAssetId) ?? assets[0]
  const [editing, setEditing] = useState<LibraryAsset | null>(null)
  const [titleDraft, setTitleDraft] = useState('')
  const [tagsDraft, setTagsDraft] = useState('')
  const [projectDraft, setProjectDraft] = useState('')
  const [projectForm, setProjectForm] = useState<LibraryProject | 'new' | null>(null)
  const [projectName, setProjectName] = useState('')
  const [moveAssets, setMoveAssets] = useState<LibraryAsset[] | null>(null)
  const [confirm, setConfirm] = useState<{
    asset?: LibraryAsset
    task?: HistoryTask
    project?: LibraryProject
  } | null>(null)
  const epoch = useRef(0)
  const listScope = useRef<AbortController | null>(null)
  const pendingListRequest = useRef<ListRequest | null>(null)
  const recordsRef = useRef<HTMLDivElement>(null)
  const projectMenu = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])
  const filters = new URLSearchParams({ limit: '40', sort })
  if (project !== 'all') filters.set('projectId', project)
  if (query) filters.set('q', query)
  if (from) filters.set('from', from)
  if (to) filters.set('to', to)
  if (tool !== 'all') filters.set('taskType', tool)
  if (view === 'uploads') filters.set('kind', 'uploads')
  if (favorite && view !== 'tasks') filters.set('favorite', 'true')
  if (tag.trim() && view !== 'tasks') filters.set('tag', tag.trim())
  const filterKey = `${view}:${filters}`
  const queryString = filters.toString()
  const currentFilter = useRef(filterKey)
  currentFilter.current = filterKey

  const loadProjects = useCallback(async () => {
    const data = await libraryRequest<{ projects: LibraryProject[] }>('projects')
    setProjects(data.projects)
  }, [])
  const load = useCallback(
    async (next = '') => {
      const signal = listScope.current?.signal
      const requestFilter = `${view}:${queryString}`
      if (
        !signal ||
        signal.aborted ||
        requestFilter !== currentFilter.current ||
        (next && pendingListRequest.current)
      )
        return
      const append = Boolean(next)
      const requestEpoch = ++epoch.current
      const token = getAccessToken()
      const cacheRevision = cache?.revision ?? 0
      const request = append ? 'next-page' : 'first-page'
      pendingListRequest.current = request
      setListRequest(request)
      setLoadMoreError('')
      const isCurrent = () =>
        !signal.aborted &&
        requestEpoch === epoch.current &&
        requestFilter === currentFilter.current &&
        token === getAccessToken()
      const params = new URLSearchParams(queryString)
      if (view === 'tasks' && params.get('taskType') === 'general') {
        params.delete('taskType')
        params.set('mode', 'general')
      }
      if (next) params.set('cursor', next)
      try {
        const data = await libraryRequest<AssetListPage>(
          `${view === 'tasks' ? 'generation/tasks' : 'library/assets'}?${params}`,
          { signal },
        )
        if (!isCurrent()) return
        if (!append) cache?.write(requestFilter, data, cacheRevision)
        setAssets((previous) =>
          append ? mergeLibraryPage(previous, data.assets ?? []) : (data.assets ?? []),
        )
        if (!append)
          setSelected((previous) =>
            previous.filter((id) => data.assets?.some((item) => item.id === id)),
          )
        setTasks((previous) =>
          append ? mergeLibraryPage(previous, data.tasks ?? []) : (data.tasks ?? []),
        )
        setTotal(data.total)
        setCursor(data.nextCursor)
        if (!append) setError('')
      } catch (reason) {
        if (isCurrent()) {
          const message = reason instanceof Error ? reason.message : '加载失败'
          if (append) setLoadMoreError(message)
          else {
            setCursor('')
            setError(message)
          }
        }
      } finally {
        if (isCurrent()) {
          pendingListRequest.current = null
          setListRequest(null)
          setLoading(false)
        }
      }
    },
    [cache, queryString, view],
  )
  const loadMore = useCallback(() => {
    if (cursor) void load(cursor)
  }, [cursor, load])
  const latestLoad = useRef(load)
  latestLoad.current = load
  useLayoutEffect(() => {
    if (!getAccessToken()) {
      router.replace(`/login?next=${encodeURIComponent(`/assets?view=${view}`)}`)
      return
    }
    const controller = new AbortController()
    listScope.current = controller
    const previous = cache?.read(filterKey)
    setLoading(!previous)
    setAssets(previous?.assets ?? [])
    setTasks(previous?.tasks ?? [])
    setActiveAssetId(null)
    setActiveTaskId(null)
    setDetailTaskId(null)
    setSelected([])
    setBatchMode(false)
    setCursor('')
    setTotal(previous?.total ?? 0)
    setError('')
    if (recordsRef.current) recordsRef.current.scrollTop = 0
    void load()
    return () => {
      controller.abort()
      listScope.current = null
      epoch.current += 1
    }
  }, [cache, filterKey, load, router, view])
  useEffect(() => {
    if (getAccessToken()) void loadProjects().catch((reason) => setError(reason.message))
  }, [loadProjects])
  useEffect(() => {
    if (view !== 'tasks' || loading || refreshing) return
    const ids = tasks.filter((task) => activeTaskStatuses.has(task.status)).map((task) => task.id)
    if (!ids.length) return
    let controller: AbortController | undefined
    let timer: number | undefined

    function schedule(signal: AbortSignal) {
      timer = window.setTimeout(() => void refresh(signal), taskPollInterval)
    }

    async function refresh(signal: AbortSignal) {
      if (
        signal.aborted ||
        pendingListRequest.current === 'first-page' ||
        document.visibilityState === 'hidden'
      )
        return
      const requestEpoch = epoch.current
      const updates = new Map<string, HistoryTask>()
      const missing = new Set<string>()
      for (let offset = 0; offset < ids.length; offset += taskBatchSize) {
        const batch = ids.slice(offset, offset + taskBatchSize)
        try {
          const data = await libraryRequest<{ tasks: HistoryTask[] }>('generation/tasks/batch', {
            method: 'POST',
            body: JSON.stringify({ ids: batch }),
            signal,
          })
          for (const task of data.tasks) updates.set(task.id, task)
          for (const id of batch) if (!updates.has(id)) missing.add(id)
        } catch {
          // Keep this batch on screen and retry it on the next poll.
        }
        if (signal.aborted || currentFilter.current !== filterKey) return
        if (requestEpoch !== epoch.current) break
      }
      if (requestEpoch === epoch.current && (updates.size || missing.size)) {
        setTasks((current) =>
          current
            .filter((task) => !missing.has(task.id))
            .map((task) => updates.get(task.id) ?? task),
        )
        if (missing.size) setTotal((current) => Math.max(0, current - missing.size))
      }
      schedule(signal)
    }

    function pause() {
      window.clearTimeout(timer)
      controller?.abort()
      controller = undefined
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        pause()
      } else if (!controller) {
        controller = new AbortController()
        void refresh(controller.signal)
      }
    }

    if (document.visibilityState !== 'hidden') {
      controller = new AbortController()
      schedule(controller.signal)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      pause()
    }
  }, [tasks, filterKey, loading, refreshing, view])

  useEffect(() => {
    if (!batchMode || busy) return
    function clearOnEscape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      )
        return
      setSelected([])
      setBatchMode(false)
      setNotice('')
      setError('')
    }
    document.addEventListener('keydown', clearOnEscape)
    return () => document.removeEventListener('keydown', clearOnEscape)
  }, [batchMode, busy])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])

  async function act(key: string, action: () => Promise<void>, success = '') {
    if (busy) return
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await action()
      if (success) setNotice(success)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败')
    } finally {
      setBusy('')
    }
  }
  async function editAssets(ids: string[], change: Record<string, unknown>) {
    await libraryRequest('library/assets', {
      method: 'PATCH',
      body: JSON.stringify({ ids, ...change }),
    })
    cache?.invalidate()
    await latestLoad.current()
    await loadProjects()
    setSelected([])
  }
  function toggleSelect(id: string) {
    if (busy || !batchMode) return
    setNotice('')
    setError('')
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : previous.length < 100
          ? [...previous, id]
          : previous,
    )
  }
  const selectedAssets = assets.filter((item) => selected.includes(item.id))
  const allSelectedFavorite =
    selectedAssets.length > 0 && selectedAssets.every((item) => item.favorite)
  function canUpdateLoadedAssets(requestScope: AbortController | null) {
    cache?.invalidate()
    if (!currentFilter.current.startsWith(`${view}:`)) return false
    if (listScope.current !== requestScope || pendingListRequest.current === 'first-page') {
      void latestLoad.current()
      return false
    }
    epoch.current += 1
    pendingListRequest.current = null
    setListRequest(null)
    return true
  }
  async function updateFavorites(ids: string[], nextFavorite: boolean) {
    const requestScope = listScope.current
    await libraryRequest('library/assets', {
      method: 'PATCH',
      body: JSON.stringify({ ids, favorite: nextFavorite }),
    })
    if (!canUpdateLoadedAssets(requestScope)) return
    // Preserve the loaded pages and selection so another batch action can follow.
    setAssets((current) =>
      current.flatMap((item) => {
        if (!ids.includes(item.id)) return [item]
        return favorite && !nextFavorite ? [] : [{ ...item, favorite: nextFavorite }]
      }),
    )
    if (favorite && !nextFavorite) {
      setSelected((current) => current.filter((id) => !ids.includes(id)))
      setTotal((current) => Math.max(0, current - ids.length))
      if (assets.length === ids.length && total > ids.length) {
        setLoading(true)
        await latestLoad.current()
      }
    }
  }
  async function downloadSelected() {
    if (selectedAssets.length !== selected.length)
      throw new Error('部分图片已不在当前列表，请重新选择')
    const asset = selectedAssets[0]
    if (selectedAssets.length === 1 && asset) {
      await downloadProtectedAsset(asset.contentPath, assetFilename(asset))
    } else await downloadLibraryAssets(selected)
  }
  function inspectAsset(asset: LibraryAsset) {
    if (showSidePreview && !batchMode) setActiveAssetId(asset.id)
    else setPreview(asset)
  }
  function zoomAsset(asset: LibraryAsset) {
    setLightbox({ path: asset.contentPath, alt: assetTitle(asset), filename: assetFilename(asset) })
    setPreview(null)
  }
  function reverseAsset(asset: LibraryAsset) {
    setPreview(null)
    openReverse({ assetId: asset.id, imageName: assetTitle(asset) })
  }
  function moveAsset(asset: LibraryAsset) {
    setError('')
    setMoveAssets([asset])
  }
  function favoriteAsset(asset: LibraryAsset) {
    void act(asset.id, () => updateFavorites([asset.id], !asset.favorite))
  }
  function downloadAsset(asset: LibraryAsset) {
    void act('download', () => downloadProtectedAsset(asset.contentPath, assetFilename(asset)))
  }
  function compareAsset(asset: LibraryAsset) {
    const current = {
      path: asset.contentPath,
      label: assetTitle(asset),
      width: asset.width,
      height: asset.height,
    }
    const references = comparisonReferences(asset.task?.input).filter(
      (item) => item.path !== asset.contentPath,
    )
    const original = references[0]
    const candidates = comparisonCandidates([
      current,
      ...references,
      ...(asset.task?.resultImages ?? []).map((path, index) => ({
        path,
        label: `同次生成 · ${index + 1}`,
      })),
      ...assets
        .filter(
          (item) =>
            item.id !== asset.id &&
            ((asset.task?.id && item.task?.id === asset.task.id) ||
              (asset.projectId && item.projectId === asset.projectId)),
        )
        .map((item) => ({
          path: item.contentPath,
          label: assetTitle(item),
          width: item.width,
          height: item.height,
        })),
    ])
    setPreview(null)
    if (!candidates.some((item) => item.path === current.path)) {
      setError('这张图片暂不支持对比，请选择其他图片')
      return
    }
    setError('')
    setNotice('')
    setComparison({
      candidates,
      initialLeft: original?.path ?? current.path,
      initialRight: original ? current.path : undefined,
      originalFallbackPaths: original?.isProductOriginal
        ? references
            .slice(1)
            .filter((item) => item.isProductOriginal)
            .map((item) => item.path)
        : undefined,
      projectId: asset.projectId || undefined,
    })
  }
  async function moveToProject(projectId: string) {
    if (!moveAssets?.length) return
    const requestScope = listScope.current
    const ids = moveAssets.map((asset) => asset.id)
    await libraryRequest('library/assets', {
      method: 'PATCH',
      body: JSON.stringify({ ids, projectId }),
    })
    setMoveAssets(null)
    if (canUpdateLoadedAssets(requestScope)) {
      const leaving = project !== 'all' && project !== (projectId || 'unfiled')
      setAssets((current) =>
        current.flatMap((item) =>
          !ids.includes(item.id)
            ? [item]
            : leaving
              ? []
              : [
                  {
                    ...item,
                    projectId,
                    projectName: projects.find((item) => item.id === projectId)?.name || '',
                  },
                ],
        ),
      )
      if (leaving) {
        setSelected((current) => current.filter((id) => !ids.includes(id)))
        setTotal((current) => Math.max(0, current - ids.length))
        if (assets.length === ids.length && total > ids.length) {
          setLoading(true)
          await latestLoad.current()
        }
      }
    }
    await loadProjects()
  }
  function openEdit(asset: LibraryAsset) {
    setError('')
    setPreview(null)
    setEditing(asset)
    setTitleDraft(asset.title)
    setTagsDraft(asset.tags.join('、'))
    setProjectDraft(asset.projectId || 'unfiled')
  }
  async function saveMetadata() {
    await editAssets([editing!.id], {
      title: titleDraft,
      tags: tagsDraft.split(/[,，、\n]/),
      ...(projectDraft === (editing!.projectId || 'unfiled')
        ? {}
        : { projectId: projectDraft === 'unfiled' ? '' : projectDraft }),
    })
    setEditing(null)
  }
  async function saveProject() {
    await libraryRequest(
      projectForm === 'new' ? 'projects' : `projects/${(projectForm as LibraryProject).id}`,
      {
        method: projectForm === 'new' ? 'POST' : 'PATCH',
        body: JSON.stringify({ name: projectName }),
      },
    )
    cache?.invalidate()
    await loadProjects()
    setProjectForm(null)
  }
  async function removeConfirmed() {
    if (confirm?.asset) await deleteGeneratedAsset(confirm.asset.contentPath)
    if (confirm?.task) await deleteGenerationTask(confirm.task.id)
    if (confirm?.project) {
      await libraryRequest(`projects/${confirm.project.id}`, { method: 'DELETE' })
      if (project === confirm.project.id) setProject('all')
    }
    cache?.invalidate()
    setConfirm(null)
    await latestLoad.current()
    await loadProjects()
  }
  const currentProject = projects.find((item) => item.id === project)
  const projectOptions: Array<[string, string]> = [
    ['unfiled', '未分类'],
    ...projects
      .filter((item) => !item.archived || item.id === editing?.projectId)
      .map((item) => [item.id, item.name] as [string, string]),
  ]
  const assetCount = view === 'tasks' ? tasks.length : assets.length
  const listTitle = view === 'tasks' ? '创作记录' : view === 'uploads' ? '我的素材' : '全部作品'
  const ListIcon = view === 'tasks' ? Clock3 : Folder
  function closeProjects() {
    if (!projectMenu.current?.open) return
    projectMenu.current.open = false
    projectMenu.current.querySelector('summary')?.focus()
  }
  function chooseProject(id: string, archived = false) {
    setProject(id)
    if (!archived) setFavorite(false)
    closeProjects()
  }
  const hasFilters = Boolean(
    query || tool !== 'all' || tag.trim() || favorite || project !== 'all' || from || to,
  )
  function resetFilters() {
    setSearch('')
    setQuery('')
    setProject('all')
    setFavorite(false)
    setTool('all')
    setTag('')
    setFrom('')
    setTo('')
  }
  return (
    <>
      {currentProject && !currentProject.archived && (
        <AssetLibraryActions header>
          <Link
            className="studio-secondary"
            href={studioToolUrl(
              'general',
              undefined,
              new URLSearchParams({ projectId: currentProject.id }),
            )}
          >
            <Plus size={16} aria-hidden="true" />
            在项目中创作
          </Link>
        </AssetLibraryActions>
      )}
      <AssetLibraryActions>
        <div className={`${layout.controls} ${styles.topControls}`}>
          <label className="library-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索作品"
              placeholder="搜索名称、提示词或标签"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <LibrarySelect
            label="作品排序"
            value={sort}
            options={[
              ['newest', '最新优先'],
              ['oldest', '最早优先'],
            ]}
            onChange={setSort}
          />
          <button
            className="library-command"
            aria-label="刷新作品"
            title="刷新"
            disabled={loading || refreshing || !!busy}
            onClick={() => {
              setLoading(true)
              void load()
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
          {view !== 'tasks' && !batchMode && (
            <button
              type="button"
              className="library-command asset-batch-enter"
              disabled={loading || !!busy || !assets.length}
              onClick={() => {
                setBatchMode(true)
                setError('')
                setNotice('')
              }}
            >
              <ListChecks size={15} aria-hidden="true" />
              批量管理
            </button>
          )}
        </div>
      </AssetLibraryActions>
      <div className={`${layout.workspace} ${showSidePreview ? layout.split : ''}`}>
        <section
          className={`${layout.panel} asset-manager-results`}
          aria-labelledby="asset-list-title"
        >
          <div className={layout.panelHead}>
            <h1 id="asset-list-title" className={layout.heading}>
              <span className={layout.headingIcon}>
                <ListIcon size={15} aria-hidden="true" />
              </span>
              {listTitle}
            </h1>
            <div className={layout.controls}>
              {view !== 'tasks' && (
                <button
                  type="button"
                  className="library-command"
                  aria-pressed={favorite}
                  onClick={() => {
                    setFavorite(!favorite)
                    setProject('all')
                  }}
                >
                  <FavoriteStar active={favorite} />
                  我的收藏
                </button>
              )}
              <details
                ref={projectMenu}
                className={styles.projectFilter}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget))
                    event.currentTarget.open = false
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || !event.currentTarget.open) return
                  event.preventDefault()
                  event.stopPropagation()
                  closeProjects()
                }}
              >
                <summary className="library-command">
                  <span>
                    {currentProject?.name ?? (project === 'unfiled' ? '未分类' : '全部项目')}
                  </span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <div className="asset-projects" aria-label="按项目筛选">
                  <button
                    type="button"
                    aria-pressed={project === 'all'}
                    onClick={() => chooseProject('all')}
                  >
                    <ImageIcon size={16} aria-hidden="true" />
                    全部项目
                  </button>
                  <button
                    type="button"
                    aria-pressed={project === 'unfiled'}
                    onClick={() => chooseProject('unfiled')}
                  >
                    <Folder size={16} aria-hidden="true" />
                    未分类
                  </button>
                  <div className="asset-projects-title">
                    <span>项目</span>
                    <button
                      type="button"
                      aria-label="新建项目"
                      onClick={() => {
                        closeProjects()
                        setProjectForm('new')
                        setProjectName('')
                      }}
                    >
                      <Plus size={16} aria-hidden="true" />
                    </button>
                  </div>
                  {projects
                    .filter((item) => !item.archived)
                    .map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        aria-pressed={project === item.id}
                        onClick={() => chooseProject(item.id)}
                      >
                        <Folder size={15} aria-hidden="true" />
                        <span>{item.name}</span>
                        <small>{item.assetCount ?? 0}</small>
                      </button>
                    ))}
                  {projects.some((item) => item.archived) && (
                    <details>
                      <summary>
                        <Archive size={14} aria-hidden="true" />
                        已归档项目
                      </summary>
                      {projects
                        .filter((item) => item.archived)
                        .map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            aria-pressed={project === item.id}
                            onClick={() => chooseProject(item.id, true)}
                          >
                            <Folder size={14} aria-hidden="true" />
                            <span>{item.name}</span>
                          </button>
                        ))}
                    </details>
                  )}
                </div>
              </details>
              {view !== 'uploads' && (
                <LibrarySelect
                  label="筛选工具"
                  value={tool}
                  options={toolOptions}
                  onChange={setTool}
                />
              )}
            </div>
          </div>
          <div className={`asset-context-row ${styles.context}`}>
            {batchMode ? (
              <AssetSelectionToolbar
                count={selected.length}
                loadedCount={assets.length}
                allFavorite={allSelectedFavorite}
                busy={busy}
                error={error}
                notice={notice}
                onSelectLoaded={() => setSelected(assets.slice(0, 100).map((item) => item.id))}
                onClear={() => {
                  setSelected([])
                  setNotice('')
                  setError('')
                }}
                onDownload={() => void act('download', downloadSelected)}
                onMove={() => {
                  setError('')
                  setMoveAssets(selectedAssets)
                }}
                onFavorite={() =>
                  void act(
                    'favorite',
                    () => updateFavorites(selected, !allSelectedFavorite),
                    allSelectedFavorite ? '已取消收藏' : '已加入收藏',
                  )
                }
                onExit={() => {
                  setBatchMode(false)
                  setSelected([])
                  setNotice('')
                  setError('')
                }}
              />
            ) : (
              <div className={`${layout.controls} ${styles.filters}`}>
                <AssetAdvancedFilters
                  showTag={view !== 'tasks'}
                  tag={tag}
                  from={from}
                  to={to}
                  onTag={setTag}
                  onFrom={setFrom}
                  onTo={setTo}
                  onReset={() => {
                    setTag('')
                    setFrom('')
                    setTo('')
                  }}
                />
                {view !== 'tasks' && (
                  <button
                    className="library-density"
                    onClick={() =>
                      setDensity(density === 'comfortable' ? 'compact' : 'comfortable')
                    }
                  >
                    {density === 'comfortable' ? '紧凑视图' : '舒适视图'}
                  </button>
                )}
              </div>
            )}
            <span className="library-count">
              {loading ? '正在读取…' : `${total} ${view === 'tasks' ? '条记录' : '张图片'}`}
            </span>
          </div>
          {currentProject && (
            <div className="library-project-heading">
              <strong>
                {currentProject.name}
                {currentProject.archived && <small>已归档</small>}
              </strong>
              <div>
                <button
                  className="library-command"
                  onClick={() => {
                    setProjectForm(currentProject)
                    setProjectName(currentProject.name)
                  }}
                >
                  <Pencil size={14} />
                  改名
                </button>
                <button
                  className="library-command"
                  disabled={!!busy}
                  onClick={() =>
                    void act(
                      'archive',
                      async () => {
                        await libraryRequest(`projects/${currentProject.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ archived: !currentProject.archived }),
                        })
                        await loadProjects()
                      },
                      currentProject.archived ? '项目已恢复' : '项目已归档',
                    )
                  }
                >
                  <Archive size={14} />
                  {currentProject.archived ? '恢复' : '归档'}
                </button>
                <button
                  className="library-command"
                  onClick={() => setConfirm({ project: currentProject })}
                >
                  移除项目
                </button>
              </div>
            </div>
          )}
          {error && !batchMode && (
            <div className="library-feedback is-error" role="alert">
              {error}
              <button onClick={() => void load()}>重试</button>
            </div>
          )}
          {notice && !batchMode && (
            <p className="library-feedback" role="status">
              {notice}
            </p>
          )}
          <div
            ref={recordsRef}
            id="asset-records"
            className={`asset-records ${layout.scroll} ${styles.records} ${view === 'tasks' && showSidePreview ? styles.taskRows : ''}`}
            role="region"
            aria-label={view === 'tasks' ? '创作记录内容' : '资产内容'}
            aria-busy={loading}
            tabIndex={0}
          >
            {loading ? (
              <div className={`asset-grid is-${density}`} role="status" aria-label="正在加载资产">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="asset-card is-skeleton" aria-hidden="true">
                    <div className="asset-cover auth-image-loading" />
                    <div className="asset-card-copy">
                      <span className="skeleton-line" />
                    </div>
                  </div>
                ))}
              </div>
            ) : view !== 'tasks' ? (
              <AssetGrid
                assets={assets}
                selected={selected}
                previewId={showSidePreview && !batchMode ? activeAsset?.id : undefined}
                selectionMode={batchMode}
                density={density}
                busy={!!busy}
                onPreview={inspectAsset}
                onSelect={toggleSelect}
                onTag={setTag}
                onEdit={openEdit}
                onFavorite={favoriteAsset}
                onDownload={downloadAsset}
                onDelete={(asset) => setConfirm({ asset })}
                onMove={moveAsset}
              />
            ) : (
              <TaskGrid
                tasks={tasks}
                density={density}
                activeId={activeTask?.id}
                onSelect={showSidePreview ? (task) => setActiveTaskId(task.id) : undefined}
                onDetails={(task) => setDetailTaskId(task.id)}
                onDelete={(task) => setConfirm({ task })}
              />
            )}
            {!loading && assetCount === 0 && !error && (
              <div className="library-empty-state">
                <Folder size={32} />
                <strong>
                  {hasFilters
                    ? '没有匹配的作品'
                    : view === 'uploads'
                      ? '上传的参考素材会保存在这里'
                      : view === 'tasks'
                        ? '还没有创作记录'
                        : '从第一张图片开始'}
                </strong>
                {hasFilters ? (
                  <button className="studio-secondary" onClick={resetFilters}>
                    清除筛选
                  </button>
                ) : (
                  <Link className="studio-primary" href={studioToolUrl('general')}>
                    开始创作
                  </Link>
                )}
              </div>
            )}
            {!loading && cursor && (
              <LibraryLoadMore
                loading={loadingMore}
                paused={refreshing || Boolean(busy) || search.trim() !== query}
                error={loadMoreError}
                loadMore={loadMore}
              />
            )}
            {!loading && assetCount > 0 && (
              <p className="library-end-note">
                已加载 {assetCount} / {total} {view === 'tasks' ? '条记录' : '张图片'}
              </p>
            )}
          </div>
        </section>
        {showSidePreview &&
          (view === 'tasks' ? (
            <TaskPreviewPanel
              task={activeTask}
              onDetails={(task) => setDetailTaskId(task.id)}
              onOpenResult={(path, title, index) =>
                setLightbox({
                  path,
                  alt: `${title} · 生成结果 ${index}`,
                  filename: `生成结果-${index}`,
                })
              }
            />
          ) : batchMode ? (
            <BatchAssetPreview assets={selectedAssets} onPreview={setPreview} />
          ) : (
            <AssetPreviewPanel
              asset={activeAsset}
              title={view === 'uploads' ? '素材预览' : '作品预览'}
              loading={loading}
              busy={!!busy}
              onPreview={setPreview}
              onEdit={openEdit}
              onCompare={compareAsset}
              onZoom={zoomAsset}
              onMove={moveAsset}
              onFavorite={favoriteAsset}
              onDownload={downloadAsset}
              onTag={setTag}
            />
          ))}
      </div>
      {preview && (
        <AssetPreview
          asset={preview}
          onCompare={() => compareAsset(preview)}
          onClose={() => setPreview(null)}
          onEdit={() => openEdit(preview)}
          onZoom={() => zoomAsset(preview)}
          onReverse={() => reverseAsset(preview)}
        />
      )}
      {lightbox && <ImageLightbox {...lightbox} onClose={() => setLightbox(null)} />}
      {editing && (
        <LibraryDialog
          title="整理图片"
          onClose={() => {
            if (!busy) setEditing(null)
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void act('metadata', saveMetadata, '图片信息已保存')
            }}
          >
            <label>
              作品名称
              <input
                aria-label="作品名称"
                value={titleDraft}
                maxLength={160}
                placeholder={assetTitle(editing)}
                onChange={(event) => setTitleDraft(event.target.value)}
                disabled={!!busy}
              />
            </label>
            <label>
              标签
              <input
                aria-label="作品标签"
                value={tagsDraft}
                maxLength={400}
                placeholder="用逗号分隔，例如：产品、夏季"
                onChange={(event) => setTagsDraft(event.target.value)}
                disabled={!!busy}
              />
              <small>最多 12 个标签，每个 32 字</small>
            </label>
            <label>
              所属项目
              <LibrarySelect
                label="所属项目"
                value={projectDraft}
                onChange={setProjectDraft}
                disabled={!!busy}
                options={projectOptions}
              />
            </label>
            {error && (
              <p role="alert" className="settings-error">
                {error}
              </p>
            )}
            <DialogActions className="library-form-actions">
              <button
                className="studio-secondary"
                type="button"
                disabled={!!busy}
                onClick={() => setEditing(null)}
              >
                取消
              </button>
              <button className="studio-primary" disabled={!!busy}>
                {busy === 'metadata' ? '保存中…' : '保存'}
              </button>
            </DialogActions>
          </form>
        </LibraryDialog>
      )}
      {projectForm && (
        <LibraryDialog
          title={projectForm === 'new' ? '新建项目' : '项目改名'}
          onClose={() => {
            if (!busy) setProjectForm(null)
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void act('project', saveProject, '项目已保存')
            }}
          >
            <label>
              项目名称
              <input
                autoFocus
                aria-label="项目名称"
                required
                maxLength={80}
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                disabled={!!busy}
              />
            </label>
            {error && (
              <p role="alert" className="settings-error">
                {error}
              </p>
            )}
            <DialogActions className="library-form-actions">
              <button
                className="studio-secondary"
                type="button"
                disabled={!!busy}
                onClick={() => setProjectForm(null)}
              >
                取消
              </button>
              <button className="studio-primary" disabled={!!busy || !projectName.trim()}>
                保存项目
              </button>
            </DialogActions>
          </form>
        </LibraryDialog>
      )}
      {moveAssets && (
        <AssetProjectDialog
          assets={moveAssets}
          projects={projects}
          busy={!!busy}
          error={error}
          onClose={() => setMoveAssets(null)}
          onMove={(projectId) => void act('move', () => moveToProject(projectId), '图片已移动')}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={
            confirm.project
              ? '移除这个项目？'
              : confirm.task
                ? '删除这条创作记录？'
                : '删除这张图片？'
          }
          description={
            confirm.project?.name ||
            (confirm.task ? taskTitle(confirm.task.input) : assetTitle(confirm.asset!))
          }
          detail={
            confirm.project
              ? '项目中的图片和记录会保留，并回到未分类。'
              : '图片将从资产列表和生成结果中移除。历史创作使用过的原图会保留，以便恢复配置；生成中的素材暂不能删除。'
          }
          confirmLabel={confirm.project ? '移除项目' : '删除'}
          busy={!!busy}
          error={error}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void act('delete', removeConfirmed, '已完成')}
        />
      )}
      {detailTask && (
        <InfoDialog
          title="创作记录"
          subtitle={`${taskModeLabel(detailTask.input)} · ${formatLibraryDate(detailTask.createdAt)}`}
          onClose={() => setDetailTaskId(null)}
          hideActions
        >
          <TaskDetails task={detailTask} />
          <DialogActions className="library-form-actions">
            <Link className="studio-primary" href={historyWorkbenchUrl(detailTask)}>
              载入配置继续创作
            </Link>
          </DialogActions>
        </InfoDialog>
      )}
      {comparison && (
        <LazyImageComparison
          candidates={comparison.candidates}
          initialLeft={comparison.initialLeft}
          initialRight={comparison.initialRight}
          originalFallbackPaths={comparison.originalFallbackPaths}
          browseLibrary={{ projectId: comparison.projectId }}
          onClose={() => setComparison(null)}
        />
      )}
    </>
  )
}
