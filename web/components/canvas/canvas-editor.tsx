'use client'

import {
  Folder,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Maximize,
  Minus,
  MousePointer2,
  Pencil,
  Play,
  Plus,
  Redo2,
  Sparkles,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { AccountBoundary } from '@/components/account-access'
import { StudioShell } from '@/components/studio-shell'
import { ImageLightbox } from '@/components/workbench/image-lightbox'
import { apiBaseUrl, cancelGenerationTask, getAccessToken, uploadAsset } from '@/lib/api'
import { creationImageTypes, maxCreationImageSize } from '@/lib/creation-images'
import {
  buildTemplateGraph,
  canvasTemplates,
  edgeAllowed,
  exportedImageAssets,
  getCanvas,
  imageNodeResult,
  isReferenceImageNode,
  layoutCanvasGraph,
  newCanvasNode,
  renameCanvas,
  saveCanvas,
  topologicalOrderFrom,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeType,
  type CanvasRecord,
  type CanvasTemplate,
  type CanvasTextNodeResult,
  type CanvasViewport,
} from '@/lib/canvas'
import { CanvasNodeCard } from './canvas-node-card'
import { useCanvasCapabilities } from './use-canvas-capabilities'

const ZOOM_MIN = 0.15
const ZOOM_MAX = 4
const SAVE_DEBOUNCE_MS = 700
const PORT_R = 8
const PORT_HIT_RADIUS = 22
const EDGE_PAD = 96
const MINIMAP_W = 140
const MINIMAP_H = 82
const MINIMAP_PAD = 12
const ACTIVE_GENERATION_STATUSES = new Set(['queued', 'processing', 'waiting_provider'])

interface DragState {
  kind: 'pan' | 'node' | 'marquee'
  nodeId?: string
  startX: number
  startY: number
  originViewport?: CanvasViewport
  originNodes?: { id: string; x: number; y: number }[]
  marqueeStart?: { x: number; y: number }
  pendingSnapshot?: GraphSnapshot
}

interface GraphSnapshot {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

interface PipelineState {
  pending: Set<string>
  running: Set<string>
  done: Set<string>
  failed: Set<string>
}

interface NodeAdderOption {
  id: 'reference' | 'text' | 'image'
  type: CanvasNodeType
  variant: 'default' | 'reference'
  label: string
  hint: string
  icon: typeof Type
}

const nodeAdders: NodeAdderOption[] = [
  {
    id: 'reference',
    type: 'image',
    variant: 'reference',
    label: '参考图',
    hint: '本地上传或资产库选图，分流给下游节点',
    icon: ImagePlus,
  },
  {
    id: 'text',
    type: 'text',
    variant: 'default',
    label: '文本',
    hint: '提示词扩写、润色或图生文反推',
    icon: Type,
  },
  {
    id: 'image',
    type: 'image',
    variant: 'default',
    label: '生图',
    hint: '文生图 / 图生图输出与多图对比',
    icon: Sparkles,
  },
]

export function CanvasEditor({ id }: { id: string }) {
  return (
    <AccountBoundary section="canvas" title="智能画布" description="登录后编辑你的无限画布。">
      <CanvasEditorContent id={id} />
    </AccountBoundary>
  )
}

function CanvasEditorContent({ id }: { id: string }) {
  const [canvas, setCanvas] = useState<CanvasRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [error, setError] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const renameButton = useRef<HTMLButtonElement>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<{
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const [viewport, setViewport] = useState<CanvasViewport>({ x: 0, y: 0, zoom: 1 })
  const [nodes, setNodes] = useState<CanvasNode[]>([])
  const [edges, setEdges] = useState<CanvasEdge[]>([])
  const [nodeSizes, setNodeSizes] = useState<Record<string, { w: number; h: number }>>({})
  const [surfaceSize, setSurfaceSize] = useState({ w: 0, h: 0 })
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [toolMode, setToolMode] = useState<'select' | 'hand'>('select')
  const [spacePressed, setSpacePressed] = useState(false)
  const [wheelMode, setWheelMode] = useState<'trackpad' | 'mouse'>('trackpad')
  const [surfaceDragOver, setSurfaceDragOver] = useState(false)
  const [emptyDismissed, setEmptyDismissed] = useState(false)
  const [draftEdge, setDraftEdge] = useState<{
    sourceId: string
    x: number
    y: number
    startClientX: number
    startClientY: number
  } | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{
    x: number
    y: number
    wx: number
    wy: number
    connectFromId?: string
  } | null>(null)
  const [menuQuery, setMenuQuery] = useState('')
  const [lightbox, setLightbox] = useState<{ paths: string[]; index: number } | null>(null)
  const [staleIds, setStaleIds] = useState<Set<string>>(new Set())
  const [pipeline, setPipeline] = useState<PipelineState | null>(null)
  const [runSignals, setRunSignals] = useState<Record<string, number>>({})

  const surfaceRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const draftSourceRef = useRef<{ sourceId: string; startX: number; startY: number } | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const canvasIdRef = useRef<string | null>(null)
  const clipboardRef = useRef<CanvasNode[]>([])
  const historyRef = useRef<{ undo: GraphSnapshot[]; redo: GraphSnapshot[] }>({
    undo: [],
    redo: [],
  })
  const cancelledTaskIdsRef = useRef<Set<string>>(new Set())

  const syncHistory = useCallback(() => {
    setCanUndo(historyRef.current.undo.length > 0)
    setCanRedo(historyRef.current.redo.length > 0)
  }, [])

  const selectedIdsRef = useRef<string[]>([])
  const suppressFocusSelectRef = useRef(false)
  const editTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingEditRef = useRef<GraphSnapshot | null>(null)

  const stateRef = useRef({ viewport, nodes, edges })
  stateRef.current = { viewport, nodes, edges }
  canvasIdRef.current = canvas?.id ?? null

  const applySelection = useCallback((ids: string[]) => {
    selectedIdsRef.current = ids
    setSelectedIds(ids)
  }, [])

  const selectOnly = useCallback(
    (id: string) => {
      applySelection([id])
      setSelectedEdgeId(null)
    },
    [applySelection],
  )

  const toggleSelect = useCallback(
    (id: string) => {
      const current = selectedIdsRef.current
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
      applySelection(next)
      setSelectedEdgeId(null)
    },
    [applySelection],
  )

  const clearSelection = useCallback(() => {
    applySelection([])
    setSelectedEdgeId(null)
  }, [applySelection])

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    setSaveState('saving')
    saveTimer.current = setTimeout(async () => {
      const canvasId = canvasIdRef.current
      if (!canvasId) return
      const token = getAccessToken()
      const { viewport: vp, nodes: nds, edges: eds } = stateRef.current
      try {
        await saveCanvas(canvasId, { viewport: vp, graph: { nodes: nds, edges: eds } })
        if (getAccessToken() === token && canvasIdRef.current === canvasId) setSaveState('saved')
      } catch (reason) {
        if (getAccessToken() === token && canvasIdRef.current === canvasId) {
          setSaveState('error')
          setError(reason instanceof Error ? reason.message : '自动保存失败')
        }
      }
    }, SAVE_DEBOUNCE_MS)
  }, [])

  const flushSave = useCallback(() => {
    if (!saveTimer.current) return
    clearTimeout(saveTimer.current)
    saveTimer.current = null
    const canvasId = canvasIdRef.current
    if (!canvasId) return
    const token = getAccessToken()
    if (!token) return
    const { viewport: vp, nodes: nds, edges: eds } = stateRef.current
    void fetch(`${apiBaseUrl}/v1/canvases/${canvasId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ viewport: vp, graph: { nodes: nds, edges: eds } }),
      keepalive: true,
    })
  }, [])

  useEffect(() => {
    const onPageHide = () => flushSave()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave()
    }
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [flushSave])

  const capabilities = useCanvasCapabilities()

  // 记录 surface 实际尺寸，供小地图与适应视图计算。
  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setSurfaceSize({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(surface)
    setSurfaceSize({ w: surface.clientWidth, h: surface.clientHeight })
    return () => observer.disconnect()
  }, [])

  const commitHistory = useCallback(() => {
    if (pendingEditRef.current) {
      historyRef.current.undo.push(pendingEditRef.current)
      pendingEditRef.current = null
      if (editTimerRef.current) {
        clearTimeout(editTimerRef.current)
        editTimerRef.current = null
      }
    }
    const { nodes: nds, edges: eds } = stateRef.current
    historyRef.current.undo.push({ nodes: nds, edges: eds })
    if (historyRef.current.undo.length > 100) historyRef.current.undo.shift()
    historyRef.current.redo = []
    syncHistory()
  }, [syncHistory])

  const markDownstreamStale = useCallback((sourceId: string, clearSelf = true) => {
    const { nodes: nds, edges: eds } = stateRef.current
    const downstream = topologicalOrderFrom(nds, eds, [sourceId]).filter((nid) => nid !== sourceId)
    setStaleIds((prev) => {
      const next = new Set(prev)
      if (clearSelf) next.delete(sourceId)
      for (const did of downstream) next.add(did)
      return next
    })
  }, [])

  const updateNode = useCallback(
    (nodeId: string, patch: Partial<CanvasNode>) => {
      if (patch.data && !pendingEditRef.current) {
        pendingEditRef.current = { nodes: stateRef.current.nodes, edges: stateRef.current.edges }
      }
      setNodes((current) =>
        current.map((n) => {
          if (n.id !== nodeId) return n
          const next = { ...n, ...patch }
          if (patch.data) next.data = { ...n.data, ...patch.data }
          return next
        }),
      )
      // 参考图节点或结果回填完成时，标记下游待重新运行
      if (patch.result !== undefined) {
        const res = patch.result as { status?: string; text?: string } | null
        if (res && (res.status === 'succeeded' || typeof res.text === 'string')) {
          markDownstreamStale(nodeId, true)
        }
      } else if (patch.data && ('inputAssetIds' in patch.data || 'referenceAssetIds' in patch.data)) {
        const target = stateRef.current.nodes.find((n) => n.id === nodeId)
        if (target && isReferenceImageNode(target)) {
          markDownstreamStale(nodeId, false)
        }
      }
      scheduleSave()
      if (patch.data) {
        if (editTimerRef.current) clearTimeout(editTimerRef.current)
        editTimerRef.current = setTimeout(() => {
          const before = pendingEditRef.current
          pendingEditRef.current = null
          if (!before) return
          historyRef.current.undo.push(before)
          if (historyRef.current.undo.length > 100) historyRef.current.undo.shift()
          historyRef.current.redo = []
          syncHistory()
        }, 800)
      }
    },
    [markDownstreamStale, scheduleSave, syncHistory],
  )

  const onNodeSize = useCallback((nodeId: string, w: number, h: number) => {
    setNodeSizes((previous) => {
      const current = previous[nodeId]
      if (current && Math.abs(current.w - w) < 1 && Math.abs(current.h - h) < 1) return previous
      return { ...previous, [nodeId]: { w, h } }
    })
  }, [])

  const applySnapshot = useCallback(
    (snap: GraphSnapshot) => {
      if (editTimerRef.current) {
        clearTimeout(editTimerRef.current)
        editTimerRef.current = null
      }
      pendingEditRef.current = null
      const cancelled = cancelledTaskIdsRef.current
      const nextNodes =
        cancelled.size > 0
          ? snap.nodes.map((n) => {
              if (n.type !== 'image') return n
              const result = imageNodeResult(n)
              if (result?.taskId && cancelled.has(result.taskId)) {
                return { ...n, result: null }
              }
              return n
            })
          : snap.nodes
      setNodes(nextNodes)
      setEdges(snap.edges)
      scheduleSave()
    },
    [scheduleSave],
  )

  const undo = useCallback(() => {
    const previous = historyRef.current.undo.pop()
    if (!previous) return
    historyRef.current.redo.push({ nodes: stateRef.current.nodes, edges: stateRef.current.edges })
    applySnapshot(previous)
    clearSelection()
    syncHistory()
  }, [applySnapshot, clearSelection, syncHistory])

  const redo = useCallback(() => {
    const next = historyRef.current.redo.pop()
    if (!next) return
    historyRef.current.undo.push({ nodes: stateRef.current.nodes, edges: stateRef.current.edges })
    applySnapshot(next)
    clearSelection()
    syncHistory()
  }, [applySnapshot, clearSelection, syncHistory])

  const spawnClones = useCallback(
    (sources: CanvasNode[]) => {
      const created = sources.map((source) => ({
        ...structuredClone(source),
        id: crypto.randomUUID(),
        x: source.x + 32,
        y: source.y + 32,
        result: null,
      }))
      setNodes((current) => [...current, ...created])
      applySelection(created.map((n) => n.id))
      setSelectedEdgeId(null)
      scheduleSave()
    },
    [applySelection, scheduleSave],
  )

  const duplicateNodes = useCallback(
    (ids: string[]) => {
      const sources = stateRef.current.nodes.filter((n) => ids.includes(n.id))
      if (sources.length === 0) return
      commitHistory()
      spawnClones(sources)
    },
    [commitHistory, spawnClones],
  )

  const copySelected = useCallback(() => {
    const sources = stateRef.current.nodes.filter((n) => selectedIds.includes(n.id))
    if (sources.length === 0) return
    clipboardRef.current = sources.map((n) => structuredClone(n))
  }, [selectedIds])

  const pasteClipboard = useCallback(() => {
    const sources = clipboardRef.current
    if (sources.length === 0) return
    commitHistory()
    spawnClones(sources)
  }, [commitHistory, spawnClones])

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      if (editTimerRef.current) clearTimeout(editTimerRef.current)
    },
    [],
  )

  const applyGraph = useCallback(
    (record: CanvasRecord) => {
      setCanvas(record)
      setSaveState('saved')
      setViewport(record.viewport)
      setNodes(record.graph.nodes ?? [])
      setEdges(record.graph.edges ?? [])
      setNodeSizes({})
      setStaleIds(new Set())
      setPipeline(null)
      historyRef.current = { undo: [], redo: [] }
      syncHistory()
    },
    [syncHistory],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setLoadFailed(false)
    try {
      applyGraph(await getCanvas(id))
    } catch (reason) {
      setLoadFailed(true)
      setError(reason instanceof Error ? reason.message : '画布读取失败')
    } finally {
      setLoading(false)
    }
  }, [applyGraph, id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    editorRef.current?.focus()
  }, [])

  // 水平流水线端口（左入右出）：与左→右有向图一致。
  const nodeRect = useCallback(
    (node: CanvasNode) => {
      const size = nodeSizes[node.id]
      return { w: size?.w ?? node.w, h: size?.h ?? node.h }
    },
    [nodeSizes],
  )
  const outputPort = useCallback(
    (node: CanvasNode) => {
      const r = nodeRect(node)
      return { x: node.x + r.w, y: node.y + r.h / 2 }
    },
    [nodeRect],
  )
  const inputPort = useCallback(
    (node: CanvasNode) => {
      const r = nodeRect(node)
      return { x: node.x, y: node.y + r.h / 2 }
    },
    [nodeRect],
  )

  const edgePath = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(60, Math.abs(x2 - x1) * 0.5)
    return `M ${x1} ${y1} C ${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
  }

  const clientToWorld = (clientX: number, clientY: number): [number, number] => {
    const rect = surfaceRef.current?.getBoundingClientRect()
    const left = rect?.left ?? 0
    const top = rect?.top ?? 0
    return [
      (clientX - left - viewport.x) / viewport.zoom,
      (clientY - top - viewport.y) / viewport.zoom,
    ]
  }

  const normalizeRect = (x1: number, y1: number, x2: number, y2: number) => ({
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  })

  const nodesInRect = (rect: { x: number; y: number; w: number; h: number }): string[] => {
    const ids: string[] = []
    for (const node of nodes) {
      const r = nodeRect(node)
      if (
        node.x < rect.x + rect.w &&
        node.x + r.w > rect.x &&
        node.y < rect.y + rect.h &&
        node.y + r.h > rect.y
      ) {
        ids.push(node.id)
      }
    }
    return ids
  }

  /** 命中检测：指针世界坐标附近的合法输入端口（节点 ID 或 null）。 */
  const validInputTarget = (sourceId: string, wx: number, wy: number): string | null => {
    const source = nodes.find((n) => n.id === sourceId)
    if (!source) return null
    const radius = PORT_HIT_RADIUS / viewport.zoom
    let bestId: string | null = null
    let bestDist = Infinity
    for (const node of nodes) {
      if (node.id === sourceId || node.type === 'video') continue
      if (!edgeAllowed(source.type, node.type, isReferenceImageNode(node))) continue
      if (source.type === 'image' && node.type === 'text' && !capabilities.promptVision) continue
      const p = inputPort(node)
      const dist = Math.hypot(p.x - wx, p.y - wy)
      if (dist < radius && dist < bestDist) {
        bestDist = dist
        bestId = node.id
      }
    }
    return bestId
  }

  const referencesFor = useCallback(
    (nodeId: string) => {
      const referenceImages: string[] = []
      const referenceTexts: string[] = []
      for (const edge of edges) {
        if (edge.target !== nodeId) continue
        const source = nodes.find((n) => n.id === edge.source)
        if (!source) continue
        if (source.type === 'image') {
          referenceImages.push(...exportedImageAssets(source))
        } else if (source.type === 'text') {
          const result = source.result as CanvasTextNodeResult | null
          const text = result?.text?.trim()
          if (text) referenceTexts.push(text)
        }
      }
      return { referenceImages, referenceTexts }
    },
    [edges, nodes],
  )

  // 计算每条入边的「图1/图2」序号标签（仅当某下游节点接入了多条图像来源边时显示编号）
  const edgeLabelMap = useMemo(() => {
    const imageInByTarget = new Map<string, string[]>()
    for (const edge of edges) {
      const source = nodes.find((n) => n.id === edge.source)
      if (source?.type === 'image') {
        const list = imageInByTarget.get(edge.target) ?? []
        list.push(edge.id)
        imageInByTarget.set(edge.target, list)
      }
    }
    const labels = new Map<string, string>()
    for (const edge of edges) {
      const source = nodes.find((n) => n.id === edge.source)
      if (!source) continue
      if (source.type === 'text') {
        labels.set(edge.id, '文')
      } else if (source.type === 'image') {
        const list = imageInByTarget.get(edge.target) ?? []
        if (list.length > 1) {
          labels.set(edge.id, `图${list.indexOf(edge.id) + 1}`)
        } else {
          labels.set(edge.id, '图')
        }
      }
    }
    return labels
  }, [edges, nodes])

  const activeNodeIds = useMemo(() => {
    const ids = new Set<string>(pipeline?.running ?? [])
    for (const node of nodes) {
      if (node.type !== 'image') continue
      const result = imageNodeResult(node)
      if (result && ACTIVE_GENERATION_STATUSES.has(result.status)) ids.add(node.id)
    }
    return ids
  }, [nodes, pipeline])

  const buildNodeWithDefaults = useCallback(
    (type: CanvasNodeType, variant: 'default' | 'reference', wx: number, wy: number) => {
      const node = newCanvasNode(type, wx, wy, variant)
      if (type === 'image' && variant === 'default') {
        const fallback = capabilities.imageEndpoints[0]
        node.data = {
          kind: 'generate',
          prompt: '',
          endpointId: fallback?.id ?? '',
          model: fallback?.model ?? '',
          aspectRatio: '1:1',
          resolution: '2K',
          count: 1,
          style: 'unspecified',
          referenceStrength: 'medium',
          referenceAssetIds: [],
          inputAssetIds: [],
        }
      } else if (type === 'text') {
        node.data = { prompt: '', instruction: '' }
      }
      return node
    },
    [capabilities.imageEndpoints],
  )

  const addNodeAt = useCallback(
    (
      type: CanvasNodeType,
      variant: 'default' | 'reference' = 'default',
      wx?: number,
      wy?: number,
      connectFromId?: string,
    ) => {
      let x = wx
      let y = wy
      if (x == null || y == null) {
        const surface = surfaceRef.current
        const rect = surface?.getBoundingClientRect()
        const w = rect?.width ?? 800
        const h = rect?.height ?? 600
        const offset = nodes.length * 24
        x = (w / 2 - viewport.x) / viewport.zoom - 160 + offset
        y = (h / 2 - viewport.y) / viewport.zoom - 130 + offset
      }
      const node = buildNodeWithDefaults(type, variant, x, y)
      commitHistory()
      setNodes((current) => [...current, node])
      if (connectFromId) {
        const source = stateRef.current.nodes.find((n) => n.id === connectFromId)
        if (source && edgeAllowed(source.type, node.type, isReferenceImageNode(node))) {
          setEdges((current) => [
            ...current,
            { id: crypto.randomUUID(), source: connectFromId, target: node.id },
          ])
        }
      }
      applySelection([node.id])
      setSelectedEdgeId(null)
      scheduleSave()
      return node
    },
    [applySelection, buildNodeWithDefaults, commitHistory, nodes.length, scheduleSave, viewport],
  )

  /** 从本地图片文件列表在指定世界坐标创建「参考图」节点并上传图片。 */
  const createReferenceNodeFromFiles = useCallback(
    async (files: File[], wx?: number, wy?: number) => {
      const valid = files
        .filter((f) => creationImageTypes.includes(f.type) && f.size <= maxCreationImageSize)
        .slice(0, 6)
      if (valid.length === 0) {
        setError('请拖入或粘贴 10MB 以内的 JPG / PNG / WebP 图片')
        return
      }
      const token = getAccessToken()
      if (!token) {
        setError('登录状态已失效，请重新登录')
        return
      }
      const created = addNodeAt('image', 'reference', wx, wy)
      setError('')
      try {
        const uploadedIds: string[] = []
        for (const file of valid) {
          uploadedIds.push(await uploadAsset(file, token))
          if (token !== getAccessToken()) return
        }
        updateNode(created.id, { data: { inputAssetIds: uploadedIds } })
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : '图片上传失败，请重试')
      }
    },
    [addNodeAt, updateNode],
  )

  // 全局粘贴监听：支持直接 ⌘V 粘贴截图文件生成参考图节点
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return
      }
      const items = Array.from(event.clipboardData?.items ?? [])
      const files: File[] = []
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) files.push(file)
        }
      }
      if (files.length > 0) {
        event.preventDefault()
        void createReferenceNodeFromFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [createReferenceNodeFromFiles])

  // Space 键临时抓手平移
  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpacePressed(false)
    }
    const onBlur = () => setSpacePressed(false)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const closeContextMenu = () => setCtxMenu(null)

  const openMenuAt = (clientX: number, clientY: number, wx: number, wy: number, connectFromId?: string) => {
    const x = Math.min(clientX, window.innerWidth - 220)
    const y = Math.min(clientY, window.innerHeight - 210)
    setMenuQuery('')
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), wx, wy, connectFromId })
  }

  const onSurfaceContextMenu = (event: React.MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target || !event.currentTarget.contains(target)) return
    if (target.closest('.canvas-node, .canvas-minimap')) {
      closeContextMenu()
      return
    }
    event.preventDefault()
    const [wx, wy] = clientToWorld(event.clientX, event.clientY)
    openMenuAt(event.clientX, event.clientY, wx, wy)
  }

  const addNodeFromMenu = (item: NodeAdderOption) => {
    const menu = ctxMenu
    if (!menu) return
    addNodeAt(item.type, item.variant, menu.wx, menu.wy - 80, menu.connectFromId)
    closeContextMenu()
  }

  const deleteNodes = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return
      commitHistory()
      const removing = new Set(ids)
      for (const nodeId of ids) {
        const node = stateRef.current.nodes.find((n) => n.id === nodeId)
        if (node && node.type === 'image') {
          const result = imageNodeResult(node)
          const active = result && ACTIVE_GENERATION_STATUSES.has(result.status)
          if (active && result.taskId) {
            cancelledTaskIdsRef.current.add(result.taskId)
            void cancelGenerationTask(result.taskId).catch(() => {})
          }
        }
      }
      setNodes((current) => current.filter((node) => !removing.has(node.id)))
      setEdges((current) =>
        current.filter((edge) => !removing.has(edge.source) && !removing.has(edge.target)),
      )
      applySelection([])
      scheduleSave()
    },
    [applySelection, commitHistory, scheduleSave],
  )

  const onBeforeGenerate = useCallback(() => {
    commitHistory()
  }, [commitHistory])

  const deleteEdgeById = useCallback(
    (edgeId: string) => {
      commitHistory()
      setEdges((current) => current.filter((edge) => edge.id !== edgeId))
      setSelectedEdgeId((curr) => (curr === edgeId ? null : curr))
      setHoveredEdgeId((curr) => (curr === edgeId ? null : curr))
      scheduleSave()
    },
    [commitHistory, scheduleSave],
  )

  const onDeleteEdge = () => {
    if (!selectedEdgeId) return
    deleteEdgeById(selectedEdgeId)
  }

  // 一键适应所有节点视角
  const fitNodesInView = useCallback(
    (targetNodes: CanvasNode[]) => {
      const surface = surfaceRef.current
      if (!surface) return
      if (targetNodes.length === 0) {
        setViewport({ x: 0, y: 0, zoom: 1 })
        scheduleSave()
        return
      }
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const node of targetNodes) {
        const r = nodeRect(node)
        minX = Math.min(minX, node.x)
        minY = Math.min(minY, node.y)
        maxX = Math.max(maxX, node.x + r.w)
        maxY = Math.max(maxY, node.y + r.h)
      }
      const rect = surface.getBoundingClientRect()
      const pad = 72
      const zoom = Math.min(
        1.15,
        Math.max(
          ZOOM_MIN,
          Math.min(rect.width / (maxX - minX + pad * 2), rect.height / (maxY - minY + pad * 2)),
        ),
      )
      const worldCX = (minX + maxX) / 2
      const worldCY = (minY + maxY) / 2
      setViewport({
        zoom,
        x: rect.width / 2 - worldCX * zoom,
        y: rect.height / 2 - worldCY * zoom,
      })
      scheduleSave()
    },
    [nodeRect, scheduleSave],
  )

  const fitAll = useCallback(() => {
    fitNodesInView(nodes)
  }, [fitNodesInView, nodes])

  const applyTemplate = (templateId: CanvasTemplate['id']) => {
    const graph = buildTemplateGraph(templateId, capabilities.imageEndpoints)
    commitHistory()
    setNodes(graph.nodes)
    setEdges(graph.edges)
    setStaleIds(new Set())
    applySelection([])
    setSelectedEdgeId(null)
    window.requestAnimationFrame(() => fitNodesInView(graph.nodes))
    scheduleSave()
  }

  const autoLayout = () => {
    if (nodes.length === 0) return
    commitHistory()
    const arranged = layoutCanvasGraph(nodes, edges, nodeSizes)
    setNodes(arranged)
    window.requestAnimationFrame(() => fitNodesInView(arranged))
    scheduleSave()
  }

  // DAG 级联执行调度器
  const startPipeline = useCallback((startIds: string[]) => {
    const { nodes: nds, edges: eds } = stateRef.current
    const ordered = topologicalOrderFrom(nds, eds, startIds)
    if (ordered.length === 0) {
      setError('当前链路没有可执行的文本或生图节点')
      return
    }
    setError('')
    commitHistory()
    setPipeline({
      pending: new Set(ordered),
      running: new Set(),
      done: new Set(),
      failed: new Set(),
    })
  }, [commitHistory])

  const runAllPipeline = () => {
    const roots = nodes
      .filter((n) => !edges.some((e) => e.target === n.id))
      .map((n) => n.id)
    startPipeline(roots.length > 0 ? roots : nodes.map((n) => n.id))
  }

  const stopPipeline = () => {
    setPipeline(null)
  }

  useEffect(() => {
    if (!pipeline) return
    if (pipeline.pending.size === 0 && pipeline.running.size === 0) {
      setPipeline(null)
      return
    }
    const { nodes: nds, edges: eds } = stateRef.current
    const allInScope = new Set([
      ...pipeline.pending,
      ...pipeline.running,
      ...pipeline.done,
      ...pipeline.failed,
    ])

    const nextPending = new Set(pipeline.pending)
    const nextRunning = new Set(pipeline.running)
    const nextFailed = new Set(pipeline.failed)
    const toTrigger: string[] = []

    for (const nodeId of pipeline.pending) {
      const upstreamInScope = eds
        .filter((e) => e.target === nodeId && allInScope.has(e.source))
        .map((e) => e.source)
        .filter((sid) => {
          const s = nds.find((n) => n.id === sid)
          return s && !isReferenceImageNode(s) && s.type !== 'video'
        })

      if (upstreamInScope.some((sid) => nextFailed.has(sid))) {
        nextPending.delete(nodeId)
        nextFailed.add(nodeId)
        continue
      }
      if (upstreamInScope.every((sid) => pipeline.done.has(sid))) {
        nextPending.delete(nodeId)
        nextRunning.add(nodeId)
        toTrigger.push(nodeId)
      }
    }

    if (toTrigger.length > 0 || nextPending.size !== pipeline.pending.size) {
      setPipeline({
        pending: nextPending,
        running: nextRunning,
        done: pipeline.done,
        failed: nextFailed,
      })
      if (toTrigger.length > 0) {
        setRunSignals((prev) => {
          const next = { ...prev }
          for (const tid of toTrigger) next[tid] = (next[tid] ?? 0) + 1
          return next
        })
      }
    }
  }, [pipeline])

  const handleNodeRunComplete = useCallback((nodeId: string, succeeded: boolean) => {
    setPipeline((current) => {
      if (!current || !current.running.has(nodeId)) return current
      const nextRunning = new Set(current.running)
      nextRunning.delete(nodeId)
      const nextDone = new Set(current.done)
      const nextFailed = new Set(current.failed)
      if (succeeded) nextDone.add(nodeId)
      else nextFailed.add(nodeId)
      return {
        pending: current.pending,
        running: nextRunning,
        done: nextDone,
        failed: nextFailed,
      }
    })
  }, [])

  const commitName = async () => {
    const name = nameDraft?.trim()
    setNameDraft(null)
    if (!canvas || !name || name === canvas.name) return

    const token = getAccessToken()
    const canvasId = canvas.id
    setRenaming(true)
    setError('')
    try {
      await renameCanvas(canvasId, name)
      if (getAccessToken() !== token || canvasIdRef.current !== canvasId) return
      setCanvas((current) => (current?.id === canvasId ? { ...current, name } : current))
    } catch (reason) {
      if (getAccessToken() === token && canvasIdRef.current === canvasId) {
        setError(reason instanceof Error ? reason.message : '画布重命名失败')
      }
    } finally {
      if (canvasIdRef.current === canvasId) setRenaming(false)
    }
  }

  // 指针事件：选择模式空白处直接框选（中键/Space/抓手模式为平移）。
  const isPanningAction = (event: React.PointerEvent) =>
    event.button === 1 || spacePressed || toolMode === 'hand'

  const onSurfacePointerDown = (event: React.PointerEvent) => {
    if (!event.currentTarget.contains(event.target as Node)) return
    setCtxMenu(null)
    if (event.button !== 0 && event.button !== 1) return
    const surface = surfaceRef.current
    if (!surface) return

    if (isPanningAction(event)) {
      clearSelection()
      dragRef.current = {
        kind: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        originViewport: viewport,
      }
      surface.setPointerCapture(event.pointerId)
      return
    }

    if (event.button === 0) {
      const [wx, wy] = clientToWorld(event.clientX, event.clientY)
      clearSelection()
      dragRef.current = {
        kind: 'marquee',
        startX: event.clientX,
        startY: event.clientY,
        marqueeStart: { x: wx, y: wy },
      }
      setMarquee({ x1: wx, y1: wy, x2: wx, y2: wy })
      surface.setPointerCapture(event.pointerId)
    }
  }

  const onNodePointerDown = (event: React.PointerEvent, node: CanvasNode) => {
    setCtxMenu(null)
    if (event.button !== 0) return
    if (spacePressed || toolMode === 'hand') return
    event.stopPropagation()
    suppressFocusSelectRef.current = true
    window.setTimeout(() => {
      suppressFocusSelectRef.current = false
    }, 0)
    if (event.shiftKey) {
      toggleSelect(node.id)
      return
    }
    const movingIds = selectedIdsRef.current.includes(node.id) ? selectedIdsRef.current : [node.id]
    if (!selectedIdsRef.current.includes(node.id)) selectOnly(node.id)
    else setSelectedEdgeId(null)
    const originNodes = movingIds
      .map((nid) => {
        const found = stateRef.current.nodes.find((n) => n.id === nid)
        return found ? { id: nid, x: found.x, y: found.y } : null
      })
      .filter((item): item is { id: string; x: number; y: number } => item !== null)
    dragRef.current = {
      kind: 'node',
      nodeId: node.id,
      startX: event.clientX,
      startY: event.clientY,
      originNodes,
      pendingSnapshot: { nodes: stateRef.current.nodes, edges: stateRef.current.edges },
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (drag.kind === 'pan' && drag.originViewport) {
      setViewport({
        ...drag.originViewport,
        x: drag.originViewport.x + dx,
        y: drag.originViewport.y + dy,
      })
      return
    }
    if (drag.kind === 'marquee' && drag.marqueeStart) {
      const [wx, wy] = clientToWorld(event.clientX, event.clientY)
      setMarquee({ x1: drag.marqueeStart.x, y1: drag.marqueeStart.y, x2: wx, y2: wy })
      return
    }
    if (drag.kind === 'node' && drag.nodeId && drag.originNodes) {
      const zoom = viewport.zoom || 1
      const dxWorld = dx / zoom
      const dyWorld = dy / zoom
      setNodes((current) =>
        current.map((node) => {
          const origin = drag.originNodes!.find((o) => o.id === node.id)
          if (!origin) return node
          return { ...node, x: origin.x + dxWorld, y: origin.y + dyWorld }
        }),
      )
    }
  }

  const finalizeNodeDrag = (drag: DragState) => {
    if (drag.kind !== 'node' || !drag.pendingSnapshot || !drag.originNodes) return
    const moved = stateRef.current.nodes.find((n) => n.id === drag.nodeId)
    const origin = drag.originNodes.find((o) => o.id === drag.nodeId)
    if (moved && origin && (moved.x !== origin.x || moved.y !== origin.y)) {
      historyRef.current.undo.push(drag.pendingSnapshot)
      if (historyRef.current.undo.length > 100) historyRef.current.undo.shift()
      historyRef.current.redo = []
      syncHistory()
    }
  }

  const onPointerUp = (event: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    if (drag.kind === 'marquee') {
      const [wx, wy] = clientToWorld(event.clientX, event.clientY)
      const rect = normalizeRect(drag.marqueeStart!.x, drag.marqueeStart!.y, wx, wy)
      if (rect.w > 4 || rect.h > 4) {
        applySelection(nodesInRect(rect))
      }
      setSelectedEdgeId(null)
      setMarquee(null)
      return
    }
    finalizeNodeDrag(drag)
    scheduleSave()
  }

  const onPointerCancel = () => {
    const drag = dragRef.current
    dragRef.current = null
    setMarquee(null)
    if (drag) finalizeNodeDrag(drag)
  }

  // 连线拖拽：命中输入端自动连线；拖到空白处松手（或轻点输出口）直接弹出下游快捷新建菜单
  const startEdgeDraw = (node: CanvasNode, event: React.PointerEvent) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    const [wx, wy] = clientToWorld(event.clientX, event.clientY)
    draftSourceRef.current = {
      sourceId: node.id,
      startX: event.clientX,
      startY: event.clientY,
    }
    setDraftEdge({
      sourceId: node.id,
      x: wx,
      y: wy,
      startClientX: event.clientX,
      startClientY: event.clientY,
    })
    clearSelection()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }

  const moveEdgeDraw = (event: React.PointerEvent) => {
    if (!draftSourceRef.current) return
    const [wx, wy] = clientToWorld(event.clientX, event.clientY)
    setDraftEdge((current) => (current ? { ...current, x: wx, y: wy } : current))
  }

  const endEdgeDraw = (event: React.PointerEvent) => {
    const draft = draftSourceRef.current
    draftSourceRef.current = null
    setDraftEdge(null)
    if (!draft) return
    const [wx, wy] = clientToWorld(event.clientX, event.clientY)
    const targetId = validInputTarget(draft.sourceId, wx, wy)
    if (targetId) {
      const duplicate = edges.some(
        (edge) => edge.source === draft.sourceId && edge.target === targetId,
      )
      if (duplicate) return
      commitHistory()
      setEdges((current) => [
        ...current,
        { id: crypto.randomUUID(), source: draft.sourceId, target: targetId },
      ])
      scheduleSave()
      return
    }
    // 未命中已有输入端：在落点弹出快捷创建下游节点菜单（如果是轻点输出口，自动偏移到节点右侧）
    const dist = Math.hypot(event.clientX - draft.startX, event.clientY - draft.startY)
    if (dist <= 6) {
      const source = nodes.find((n) => n.id === draft.sourceId)
      if (source) {
        const sp = outputPort(source)
        openMenuAt(event.clientX + 20, event.clientY - 20, sp.x + 96, sp.y - 40, draft.sourceId)
      }
    } else {
      openMenuAt(event.clientX, event.clientY, wx, wy, draft.sourceId)
    }
  }

  // 触控板模式：双指滚轮平移画布，双指捏合 (ctrlKey) 或 ⌘+滚轮 缩放；鼠标模式：滚轮直接缩放。
  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const vp = stateRef.current.viewport
      const shouldZoom = wheelMode === 'mouse' || event.ctrlKey || event.metaKey
      if (shouldZoom) {
        const rect = surface.getBoundingClientRect()
        const intensity = event.ctrlKey ? 0.012 : 0.004
        const factor = Math.exp(-event.deltaY * intensity)
        const nextZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, vp.zoom * factor))
        if (nextZoom === vp.zoom) return
        const worldX = (event.clientX - rect.left - vp.x) / vp.zoom
        const worldY = (event.clientY - rect.top - vp.y) / vp.zoom
        setViewport({
          zoom: nextZoom,
          x: event.clientX - rect.left - worldX * nextZoom,
          y: event.clientY - rect.top - worldY * nextZoom,
        })
      } else {
        setViewport({
          ...vp,
          x: vp.x - event.deltaX,
          y: vp.y - event.deltaY,
        })
      }
      scheduleSave()
    }
    surface.addEventListener('wheel', handleWheel, { passive: false })
    return () => surface.removeEventListener('wheel', handleWheel)
  }, [scheduleSave, wheelMode])

  const zoomAt = useCallback(
    (nextZoom: number, anchorClientX: number, anchorClientY: number) => {
      const surface = surfaceRef.current
      if (!surface) return
      const vp = stateRef.current.viewport
      const rect = surface.getBoundingClientRect()
      const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextZoom))
      if (clamped === vp.zoom) return
      const worldX = (anchorClientX - rect.left - vp.x) / vp.zoom
      const worldY = (anchorClientY - rect.top - vp.y) / vp.zoom
      setViewport({
        zoom: clamped,
        x: anchorClientX - rect.left - worldX * clamped,
        y: anchorClientY - rect.top - worldY * clamped,
      })
      scheduleSave()
    },
    [scheduleSave],
  )

  const surfaceCenter = () => {
    const rect = surfaceRef.current?.getBoundingClientRect()
    if (!rect) return null
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  }

  const zoomIn = () => {
    const c = surfaceCenter()
    if (c) zoomAt(stateRef.current.viewport.zoom * 1.25, c.x, c.y)
  }

  const zoomOut = () => {
    const c = surfaceCenter()
    if (c) zoomAt(stateRef.current.viewport.zoom / 1.25, c.x, c.y)
  }

  const resetZoom = () => {
    const c = surfaceCenter()
    if (c) zoomAt(1, c.x, c.y)
  }

  const minimap = useMemo(() => {
    if (nodes.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of nodes) {
      const r = nodeRect(node)
      minX = Math.min(minX, node.x)
      minY = Math.min(minY, node.y)
      maxX = Math.max(maxX, node.x + r.w)
      maxY = Math.max(maxY, node.y + r.h)
    }
    const worldW = maxX - minX
    const worldH = maxY - minY
    const scale = Math.min(
      MINIMAP_W / (worldW + MINIMAP_PAD * 2),
      MINIMAP_H / (worldH + MINIMAP_PAD * 2),
    )
    const offsetX = (MINIMAP_W - worldW * scale) / 2
    const offsetY = (MINIMAP_H - worldH * scale) / 2
    return {
      minX,
      minY,
      scale,
      offsetX,
      offsetY,
      toMini: (wx: number, wy: number) => ({
        x: offsetX + (wx - minX) * scale,
        y: offsetY + (wy - minY) * scale,
      }),
    }
  }, [nodeRect, nodes])

  const viewportRect = useMemo(() => {
    if (!minimap || surfaceSize.w === 0 || surfaceSize.h === 0) return null
    const vx = -viewport.x / viewport.zoom
    const vy = -viewport.y / viewport.zoom
    const tl = minimap.toMini(vx, vy)
    const br = minimap.toMini(
      vx + surfaceSize.w / viewport.zoom,
      vy + surfaceSize.h / viewport.zoom,
    )
    return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y }
  }, [minimap, viewport, surfaceSize])

  const onMinimapPointerDown = (event: React.PointerEvent) => {
    if (!minimap || surfaceSize.w === 0 || surfaceSize.h === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const mx = event.clientX - rect.left
    const my = event.clientY - rect.top
    const wx = minimap.minX + (mx - minimap.offsetX) / minimap.scale
    const wy = minimap.minY + (my - minimap.offsetY) / minimap.scale
    setViewport({
      zoom: viewport.zoom,
      x: surfaceSize.w / 2 - wx * viewport.zoom,
      y: surfaceSize.h / 2 - wy * viewport.zoom,
    })
    scheduleSave()
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || !event.currentTarget.contains(target)) return
    const isEditing =
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    if (isEditing) return

    if (event.code === 'Space') {
      event.preventDefault()
      setSpacePressed(true)
      return
    }

    const mod = event.metaKey || event.ctrlKey

    if ((event.key === 'Delete' || event.key === 'Backspace') && !mod) {
      event.preventDefault()
      if (selectedEdgeId) onDeleteEdge()
      else deleteNodes(selectedIds)
      return
    }

    if (event.key === 'Escape' && !mod) {
      setCtxMenu(null)
      clearSelection()
      return
    }

    if (!mod) {
      const lower = event.key.toLowerCase()
      if (lower === 'v') setToolMode('select')
      else if (lower === 'h') setToolMode('hand')
      return
    }

    const key = event.key.toLowerCase()
    if (key === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if (key === 'y') {
      event.preventDefault()
      redo()
    } else if (key === 'd') {
      event.preventDefault()
      if (selectedIds.length > 0) duplicateNodes(selectedIds)
    } else if (key === 'c') {
      if (selectedIds.length > 0) {
        event.preventDefault()
        copySelected()
      }
    } else if (key === 'v') {
      if (clipboardRef.current.length > 0) {
        event.preventDefault()
        pasteClipboard()
      }
    }
  }

  const bounds = useMemo(() => {
    if (nodes.length === 0) return { x: 0, y: 0, width: 0, height: 0 }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of nodes) {
      const r = nodeRect(node)
      minX = Math.min(minX, node.x)
      minY = Math.min(minY, node.y)
      maxX = Math.max(maxX, node.x + r.w)
      maxY = Math.max(maxY, node.y + r.h)
    }
    return {
      x: minX - EDGE_PAD,
      y: minY - EDGE_PAD,
      width: maxX - minX + EDGE_PAD * 2,
      height: maxY - minY + EDGE_PAD * 2,
    }
  }, [nodeRect, nodes])

  const draftTargetId = draftEdge
    ? validInputTarget(draftEdge.sourceId, draftEdge.x, draftEdge.y)
    : null

  const filteredAdders = useMemo(() => {
    const query = menuQuery.trim()
    const connectSource = ctxMenu?.connectFromId
      ? nodes.find((n) => n.id === ctxMenu.connectFromId)
      : undefined
    return nodeAdders.filter((item) => {
      if (connectSource && isReferenceImageNode(newCanvasNode(item.type, 0, 0, item.variant))) {
        return false
      }
      if (
        connectSource?.type === 'image' &&
        item.type === 'text' &&
        !capabilities.promptVision
      ) {
        return false
      }
      return !query || item.label.includes(query) || item.hint.includes(query)
    })
  }, [capabilities.promptVision, ctxMenu, menuQuery, nodes])

  const visibleSaveState = renaming ? 'saving' : saveState
  const saveLabel = {
    idle: '',
    saving: '保存中…',
    saved: '已保存',
    error: '保存失败',
  }[visibleSaveState]

  const isHandCursor = spacePressed || toolMode === 'hand'
  const pipelineBusy = Boolean(
    pipeline && (pipeline.pending.size > 0 || pipeline.running.size > 0),
  )

  return (
    <StudioShell section="canvas" title="智能画布" actions={false}>
      {loadFailed ? (
        <div className="canvas-manager-empty canvas-manager-empty--center">
          <ImageIcon size={34} aria-hidden="true" />
          <strong>画布不存在或已删除</strong>
          <p>{error}</p>
          <Link className="studio-primary" href="/canvas">
            返回画布列表
          </Link>
        </div>
      ) : (
        <div
          className={`canvas-editor${loading ? ' is-loading' : ''}${isHandCursor ? ' is-hand-mode' : ''}`}
          onKeyDown={onKeyDown}
          onPointerDown={() => setCtxMenu(null)}
          tabIndex={-1}
          ref={editorRef}
        >
          <header className="canvas-page-toolbar canvas-editor-header">
            <Link
              className="studio-secondary canvas-editor-back"
              href="/canvas"
              onClick={flushSave}
            >
              <Folder size={15} aria-hidden="true" />
              画布列表
            </Link>
            <div className="canvas-editor-name">
              {nameDraft === null ? (
                <>
                  <h1 title={canvas?.name}>{canvas?.name ?? '正在读取画布…'}</h1>
                  <button
                    ref={renameButton}
                    type="button"
                    className="canvas-tool"
                    aria-label="重命名画布"
                    disabled={!canvas || renaming}
                    onClick={() => canvas && setNameDraft(canvas.name)}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    <span>重命名</span>
                  </button>
                </>
              ) : (
                <input
                  className="canvas-name-input"
                  value={nameDraft}
                  aria-label="画布名称"
                  maxLength={120}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onBlur={() => void commitName()}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter') event.currentTarget.blur()
                    else if (event.key === 'Escape') setNameDraft(null)
                    else return
                    event.preventDefault()
                    window.requestAnimationFrame(() => renameButton.current?.focus())
                  }}
                />
              )}
            </div>
            <div className="canvas-header-right">
              {nodes.length > 0 && (
                <button
                  type="button"
                  className={`canvas-run-all-btn${pipelineBusy ? ' is-running' : ''}`}
                  onClick={pipelineBusy ? stopPipeline : runAllPipeline}
                  disabled={loading}
                  title={pipelineBusy ? '停止后续链路调度' : '按拓扑顺序一键运行整条画布工作流'}
                >
                  {pipelineBusy ? (
                    <Square size={13} aria-hidden="true" />
                  ) : (
                    <Play size={13} aria-hidden="true" />
                  )}
                  <span>{pipelineBusy ? '停止链路' : '运行全链路'}</span>
                </button>
              )}
              <span className={`canvas-save-state is-${visibleSaveState}`} role="status">
                {saveLabel}
              </span>
            </div>
          </header>

          <div className="canvas-stage" aria-busy={loading}>
            <div className="canvas-toolbar" role="group" aria-label="节点与编辑历史">
              {nodeAdders.map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="canvas-tool"
                    onClick={() => addNodeAt(item.type, item.variant)}
                    disabled={loading}
                    title={item.hint}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                )
              })}
              <span className="canvas-toolbar-divider" aria-hidden="true" />
              <button
                type="button"
                className="canvas-tool"
                onClick={autoLayout}
                disabled={nodes.length === 0}
                title="按数据流向一键整理排版"
              >
                <LayoutGrid size={15} aria-hidden="true" />
                <span>整理排版</span>
              </button>
              <button
                type="button"
                className="canvas-tool"
                onClick={undo}
                disabled={!canUndo}
                title="撤销 (⌘Z)"
              >
                <Undo2 size={15} aria-hidden="true" />
                <span>撤销</span>
              </button>
              <button
                type="button"
                className="canvas-tool"
                onClick={redo}
                disabled={!canRedo}
                title="重做 (⇧⌘Z)"
              >
                <Redo2 size={15} aria-hidden="true" />
                <span>重做</span>
              </button>
            </div>

            <div className="canvas-zoom-toolbar" role="group" aria-label="画布操控与缩放">
              <div className="canvas-zoom-controls">
                <button
                  type="button"
                  className={`canvas-tool canvas-tool-icon${toolMode === 'select' && !spacePressed ? ' is-active' : ''}`}
                  onClick={() => setToolMode('select')}
                  title="选择与框选 (V)"
                  aria-label="选择工具"
                  aria-pressed={toolMode === 'select' && !spacePressed}
                >
                  <MousePointer2 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`canvas-tool canvas-tool-icon${isHandCursor ? ' is-active' : ''}`}
                  onClick={() => setToolMode('hand')}
                  title="抓手平移画布 (H / 按住空格)"
                  aria-label="抓手工具"
                  aria-pressed={isHandCursor}
                >
                  <Hand size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="canvas-zoom-controls">
                <button
                  type="button"
                  className="canvas-tool"
                  onClick={zoomOut}
                  title="缩小"
                  aria-label="缩小"
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="canvas-zoom-value"
                  onClick={resetZoom}
                  title="重置为 100%"
                  aria-label="重置缩放"
                >
                  {Math.round(viewport.zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="canvas-tool"
                  onClick={zoomIn}
                  title="放大"
                  aria-label="放大"
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                className="canvas-tool canvas-fit-tool"
                onClick={fitAll}
                aria-label="适应全部"
                title="居中显示全部节点"
              >
                <Maximize size={14} aria-hidden="true" />
                <span>适应全部</span>
              </button>
              <button
                type="button"
                className="canvas-tool canvas-wheel-mode-btn"
                onClick={() => setWheelMode((m) => (m === 'trackpad' ? 'mouse' : 'trackpad'))}
                title="切换触控板双指平移 / 鼠标滚轮直接缩放"
              >
                <span>{wheelMode === 'trackpad' ? '触控板模式' : '鼠标滚轮缩放'}</span>
              </button>
            </div>

            <div
              className={`canvas-surface${surfaceDragOver ? ' is-file-drop' : ''}`}
              ref={surfaceRef}
              onPointerDown={onSurfacePointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onContextMenu={onSurfaceContextMenu}
              onDragOver={(event) => {
                if (Array.from(event.dataTransfer.types).includes('Files')) {
                  event.preventDefault()
                  setSurfaceDragOver(true)
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                  setSurfaceDragOver(false)
                }
              }}
              onDrop={(event) => {
                if (!Array.from(event.dataTransfer.types).includes('Files')) return
                event.preventDefault()
                setSurfaceDragOver(false)
                const files = Array.from(event.dataTransfer.files)
                const [wx, wy] = clientToWorld(event.clientX, event.clientY)
                void createReferenceNodeFromFiles(files, wx - 130, wy - 110)
              }}
            >
              <div
                className="canvas-world"
                style={{
                  transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
                }}
              >
                <svg
                  className="canvas-edges"
                  style={{
                    left: bounds.x,
                    top: bounds.y,
                    width: Math.max(bounds.width, 1),
                    height: Math.max(bounds.height, 1),
                  }}
                  aria-hidden="true"
                >
                  <g transform={`translate(${-bounds.x}, ${-bounds.y})`}>
                    {edges.map((edge) => {
                      const source = nodes.find((n) => n.id === edge.source)
                      const target = nodes.find((n) => n.id === edge.target)
                      if (!source || !target) return null
                      const sp = outputPort(source)
                      const tp = inputPort(target)
                      const d = edgePath(sp.x, sp.y, tp.x, tp.y)
                      const selected = selectedEdgeId === edge.id
                      const hovered = hoveredEdgeId === edge.id
                      const flowing = activeNodeIds.has(edge.target)
                      const label = edgeLabelMap.get(edge.id) ?? '图'
                      const lx = (sp.x + tp.x) / 2
                      const ly = (sp.y + tp.y) / 2
                      return (
                        <g
                          key={edge.id}
                          onPointerEnter={() => setHoveredEdgeId(edge.id)}
                          onPointerLeave={() =>
                            setHoveredEdgeId((curr) => (curr === edge.id ? null : curr))
                          }
                        >
                          <path
                            className="canvas-edge-hit"
                            d={d}
                            onPointerDown={(event) => {
                              event.stopPropagation()
                              setSelectedEdgeId(edge.id)
                              applySelection([])
                            }}
                          />
                          <path
                            className={`canvas-edge${selected ? ' is-selected' : ''}`}
                            d={d}
                          />
                          {flowing && <path className="canvas-edge-flow" d={d} />}
                          <g className="canvas-edge-label" transform={`translate(${lx}, ${ly})`}>
                            <rect
                              x={label.length > 1 ? -14 : -10}
                              y={-9}
                              width={label.length > 1 ? 28 : 20}
                              height={18}
                              rx={5}
                            />
                            <text textAnchor="middle" dominantBaseline="central">
                              {label}
                            </text>
                          </g>
                          {(selected || hovered) && (
                            <g
                              className="canvas-edge-disconnect"
                              transform={`translate(${lx + (label.length > 1 ? 22 : 18)}, ${ly})`}
                              onPointerDown={(event) => {
                                event.stopPropagation()
                                deleteEdgeById(edge.id)
                              }}
                            >
                              <circle r={9} />
                              <path d="M -3 -3 L 3 3 M 3 -3 L -3 3" />
                            </g>
                          )}
                        </g>
                      )
                    })}
                    {draftEdge &&
                      (() => {
                        const source = nodes.find((n) => n.id === draftEdge.sourceId)
                        if (!source) return null
                        const sp = outputPort(source)
                        return (
                          <path
                            className="canvas-edge is-draft"
                            d={edgePath(sp.x, sp.y, draftEdge.x, draftEdge.y)}
                          />
                        )
                      })()}
                  </g>
                </svg>

                {marquee && (
                  <div
                    className="canvas-marquee"
                    style={{
                      left: Math.min(marquee.x1, marquee.x2),
                      top: Math.min(marquee.y1, marquee.y2),
                      width: Math.abs(marquee.x2 - marquee.x1),
                      height: Math.abs(marquee.y2 - marquee.y1),
                    }}
                    aria-hidden="true"
                  />
                )}

                {nodes.map((node) => {
                  const refs = referencesFor(node.id)
                  const hasDownstream = edges.some((e) => e.source === node.id)
                  return (
                    <CanvasNodeCard
                      key={node.id}
                      node={node}
                      selected={selectedIds.includes(node.id)}
                      active={activeNodeIds.has(node.id)}
                      stale={staleIds.has(node.id)}
                      hasDownstream={hasDownstream}
                      pipelineBusy={pipelineBusy}
                      runSignal={runSignals[node.id] ?? 0}
                      imageEndpoints={capabilities.imageEndpoints}
                      promptEnhanceEnabled={capabilities.promptEnhanceEnabled}
                      referenceImages={refs.referenceImages}
                      referenceTexts={refs.referenceTexts}
                      onPointerDown={(event) => onNodePointerDown(event, node)}
                      onSelect={() => {
                        if (suppressFocusSelectRef.current) return
                        if (!selectedIdsRef.current.includes(node.id)) selectOnly(node.id)
                      }}
                      onDelete={() => deleteNodes([node.id])}
                      onDuplicate={() => duplicateNodes([node.id])}
                      onBeforeGenerate={onBeforeGenerate}
                      onRunDownstream={() => startPipeline([node.id])}
                      onRunComplete={(ok) => handleNodeRunComplete(node.id, ok)}
                      onPreviewImages={(paths, index) => setLightbox({ paths, index })}
                      onUpdate={(patch) => updateNode(node.id, patch)}
                      onSize={onNodeSize}
                    />
                  )
                })}

                {nodes.map((node) => {
                  if (node.type === 'video') return null
                  const isRef = isReferenceImageNode(node)
                  const out = outputPort(node)
                  const inp = inputPort(node)
                  return (
                    <div key={`ports-${node.id}`}>
                      {!isRef && (
                        <div
                          className={`canvas-port is-input${draftTargetId === node.id ? ' is-highlight' : ''}`}
                          style={{ left: inp.x - PORT_R, top: inp.y - PORT_R }}
                          aria-hidden="true"
                        />
                      )}
                      <div
                        className="canvas-port is-output"
                        style={{ left: out.x - PORT_R, top: out.y - PORT_R }}
                        aria-hidden="true"
                        title="拖出连线到下游节点，或点击快速创建下游节点"
                        onPointerDown={(event) => startEdgeDraw(node, event)}
                        onPointerMove={moveEdgeDraw}
                        onPointerUp={endEdgeDraw}
                        onPointerCancel={() => {
                          draftSourceRef.current = null
                          setDraftEdge(null)
                        }}
                      />
                    </div>
                  )
                })}
              </div>

              {surfaceDragOver && (
                <div className="canvas-drop-overlay" aria-hidden="true">
                  <ImagePlus size={26} />
                  <span>松手放置，自动创建参考图节点</span>
                </div>
              )}

              {!loading && nodes.length === 0 && (
                <div
                  className="canvas-onboarding"
                  role="region"
                  aria-label="画布模板"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="canvas-onboarding-head">
                    <h2>{emptyDismissed ? '画布已就绪' : '从工作流模板开始'}</h2>
                    <p>
                      {emptyDismissed
                        ? '从上方添加节点、拖入本地图片，或右键画布快速创建'
                        : '选一个模板一键铺开横向节点链路，或直接拖入图片 / ⌘V 粘贴截图'}
                    </p>
                  </div>
                  {!emptyDismissed && (
                    <div className="canvas-template-grid">
                      {canvasTemplates.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className="canvas-template-card"
                          onClick={() => applyTemplate(tpl.id)}
                        >
                          <span className="canvas-template-flow">{tpl.pipeline}</span>
                          <strong>{tpl.title}</strong>
                          <small>{tpl.subtitle}</small>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="canvas-onboarding-actions">
                    {!emptyDismissed && (
                      <button
                        type="button"
                        className="studio-secondary"
                        onClick={() => setEmptyDismissed(true)}
                      >
                        暂不用模板，自由搭建
                      </button>
                    )}
                    {emptyDismissed && (
                      <button
                        type="button"
                        className="studio-secondary"
                        onClick={() => setEmptyDismissed(false)}
                      >
                        查看工作流模板
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {minimap && (
              <div
                className="canvas-minimap"
                style={{ width: MINIMAP_W, height: MINIMAP_H }}
                onPointerDown={onMinimapPointerDown}
                role="presentation"
                aria-label="画布小地图"
              >
                <svg
                  className="canvas-minimap-svg"
                  width={MINIMAP_W}
                  height={MINIMAP_H}
                  aria-hidden="true"
                >
                  {edges.map((edge) => {
                    const source = nodes.find((n) => n.id === edge.source)
                    const target = nodes.find((n) => n.id === edge.target)
                    if (!source || !target) return null
                    const sp = outputPort(source)
                    const tp = inputPort(target)
                    const a = minimap.toMini(sp.x, sp.y)
                    const b = minimap.toMini(tp.x, tp.y)
                    return (
                      <line
                        key={edge.id}
                        className="canvas-minimap-edge"
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                      />
                    )
                  })}
                </svg>
                {nodes.map((node) => {
                  const r = nodeRect(node)
                  const tl = minimap.toMini(node.x, node.y)
                  return (
                    <div
                      key={node.id}
                      className={`canvas-minimap-node${selectedIds.includes(node.id) ? ' is-selected' : ''}`}
                      style={{
                        left: tl.x,
                        top: tl.y,
                        width: Math.max(r.w * minimap.scale, 2),
                        height: Math.max(r.h * minimap.scale, 2),
                      }}
                    />
                  )
                })}
                {viewportRect && (
                  <div
                    className="canvas-minimap-viewport"
                    style={{
                      left: viewportRect.x,
                      top: viewportRect.y,
                      width: viewportRect.w,
                      height: viewportRect.h,
                    }}
                  />
                )}
              </div>
            )}

            {error && (
              <div className="canvas-error" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="canvas-error-close"
                  aria-label="关闭提示"
                  onClick={() => setError('')}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}

            {ctxMenu && (
              <div
                className="canvas-context-menu"
                style={{ left: ctxMenu.x, top: ctxMenu.y }}
                role="menu"
                aria-label={ctxMenu.connectFromId ? '添加并连接下游节点' : '添加节点'}
                onContextMenu={(event) => event.preventDefault()}
                onPointerDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  event.stopPropagation()
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    closeContextMenu()
                  } else if (event.key === 'Enter') {
                    const first = filteredAdders[0]
                    if (first) {
                      event.preventDefault()
                      addNodeFromMenu(first)
                    }
                  }
                }}
              >
                <div className="canvas-context-menu-title">
                  {ctxMenu.connectFromId ? '添加下游节点' : '添加节点'}
                </div>
                <input
                  className="canvas-context-menu-search"
                  placeholder="搜索节点…"
                  value={menuQuery}
                  autoFocus
                  aria-label="搜索节点"
                  onChange={(event) => setMenuQuery(event.target.value)}
                />
                {filteredAdders.length === 0 ? (
                  <p className="canvas-context-menu-empty">没有匹配的节点</p>
                ) : (
                  filteredAdders.map((item) => {
                    const Icon = item.icon
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className="canvas-context-menu-item"
                        onClick={() => addNodeFromMenu(item)}
                      >
                        <Icon size={14} aria-hidden="true" />
                        <span className="canvas-context-menu-item-copy">
                          <span>{item.label}</span>
                          <small>{item.hint}</small>
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </div>

          {lightbox && lightbox.paths[lightbox.index] && (
            <ImageLightbox
              path={lightbox.paths[lightbox.index]!}
              alt="画布生成结果预览"
              filename={`istudio-canvas-${lightbox.index + 1}`}
              hasPrev={lightbox.index > 0}
              hasNext={lightbox.index < lightbox.paths.length - 1}
              onPrev={() =>
                setLightbox((curr) =>
                  curr && curr.index > 0 ? { ...curr, index: curr.index - 1 } : curr,
                )
              }
              onNext={() =>
                setLightbox((curr) =>
                  curr && curr.index < curr.paths.length - 1
                    ? { ...curr, index: curr.index + 1 }
                    : curr,
                )
              }
              onClose={() => setLightbox(null)}
            />
          )}
        </div>
      )}
    </StudioShell>
  )
}
