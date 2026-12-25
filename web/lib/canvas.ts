import { frontendRequest } from './frontend-request'
import type { PublicImageModel } from './generation-models'

export type CanvasNodeType = 'text' | 'image' | 'video'

export interface CanvasNode {
  id: string
  type: CanvasNodeType
  x: number
  y: number
  w: number
  h: number
  data: Record<string, unknown>
  result: Record<string, unknown> | null
}

export interface CanvasEdge {
  id: string
  source: string
  target: string
}

export interface CanvasViewport {
  x: number
  y: number
  zoom: number
}

export interface CanvasGraph {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

export interface CanvasRecord {
  id: string
  name: string
  viewport: CanvasViewport
  graph: CanvasGraph
  createdAt: string
  updatedAt: string
}

export interface CanvasPreview {
  thumbnailPath?: string
  nodes: Pick<CanvasNode, 'id' | 'type' | 'x' | 'y' | 'w' | 'h'>[]
  edges: Pick<CanvasEdge, 'source' | 'target'>[]
}

export interface CanvasSummary {
  id: string
  name: string
  updatedAt: string
  nodeCount: number
  edgeCount: number
  preview?: CanvasPreview
}

export interface CanvasSaveInput {
  name?: string
  viewport: CanvasViewport
  graph: CanvasGraph
}

/** 节点类型到默认尺寸与标签；视频类型预留，尚未接入生成。 */
export const canvasNodeDefaults: Record<CanvasNodeType, { w: number; h: number; label: string }> = {
  text: { w: 320, h: 210, label: '文本' },
  image: { w: 360, h: 310, label: '生图' },
  video: { w: 360, h: 240, label: '视频' },
}

export const canvasReferenceNodeDefaults = {
  w: 260,
  h: 220,
  label: '参考图',
}

export function newCanvasNode(
  type: CanvasNodeType,
  x: number,
  y: number,
  variant: 'default' | 'reference' = 'default',
): CanvasNode {
  const isRef = type === 'image' && variant === 'reference'
  const defaults = isRef ? canvasReferenceNodeDefaults : canvasNodeDefaults[type]
  return {
    id: crypto.randomUUID(),
    type,
    x,
    y,
    w: defaults.w,
    h: defaults.h,
    data: isRef ? { kind: 'reference', inputAssetIds: [], referenceAssetIds: [] } : {},
    result: null,
  }
}

/** 文本节点配置：文生文 / 图生文。 */
export interface CanvasTextNodeData {
  prompt: string
  /** 可选任务说明，例如「改写得更口语化」「翻译成英文」；留空时默认润色。 */
  instruction: string
}

/** 文本节点结果：LLM 生成的文本。 */
export interface CanvasTextNodeResult {
  text: string
  model?: string
}

/** 图像节点配置：参考素材（kind='reference'）或 AI 生图（kind='generate'）。 */
export interface CanvasImageNodeData {
  kind: 'generate' | 'reference'
  prompt: string
  endpointId: string
  model: string
  aspectRatio: string
  resolution: string
  count: number
  style: string
  referenceStrength: 'low' | 'medium' | 'high'
  /** 指定结果图/素材作为下游参考的资产 ID 子集；为空表示全部都作为参考。 */
  referenceAssetIds: string[]
  /** 用户在本节点直接上传/选择的输入参考图，与上游连线参考合并。 */
  inputAssetIds: string[]
}

export interface CanvasImageResultDetail {
  contentPath: string
  width: number
  height: number
  sizeBytes: number
  elapsedMs: number | null
}

/** 图像节点结果：status 为 active 时记录 taskId，刷新后可续接轮询。 */
export interface CanvasImageNodeResult {
  status: string
  taskId?: string
  images: string[]
  details?: CanvasImageResultDetail[]
  error?: string
}

export function textNodeData(node: CanvasNode): CanvasTextNodeData {
  const data = (node.data ?? {}) as Partial<CanvasTextNodeData>
  return {
    prompt: typeof data.prompt === 'string' ? data.prompt : '',
    instruction: typeof data.instruction === 'string' ? data.instruction : '',
  }
}

/** 读取图像节点结果；服务端会把 null 归一化成空对象，这里统一按无结果处理。 */
export function imageNodeResult(node: CanvasNode): CanvasImageNodeResult | null {
  const result = node.result
  if (!result || typeof result !== 'object') return null
  const value = result as Partial<CanvasImageNodeResult>
  if (typeof value.status !== 'string') return null
  return {
    status: value.status,
    taskId: typeof value.taskId === 'string' ? value.taskId : undefined,
    images: Array.isArray(value.images)
      ? value.images.filter((path): path is string => typeof path === 'string')
      : [],
    details: Array.isArray(value.details) ? value.details : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
  }
}

/** 从结果图片的 contentPath（如 /v1/assets/{id}/content）取资产 ID，用于图生图引用。 */
export function assetIdFromContentPath(contentPath: string): string | null {
  return contentPath.match(/^\/v1\/assets\/([^/]+)\/content$/)?.[1] ?? null
}

/**
 * 连线类型约束：文本↔图像四种组合均允许（文生文 / 文生图 / 图生图 / 图生文），
 * 参考图节点仅作为数据源（允许输出给文本/生图，不允许接收上游连线），
 * 视频节点不参与连线。
 */
export function edgeAllowed(
  source: CanvasNodeType,
  target: CanvasNodeType,
  targetIsReference = false,
): boolean {
  if (source === 'video' || target === 'video') return false
  if (targetIsReference) return false
  return true
}

const REFERENCE_TOKEN = /@图(\d+)/g

/**
 * 解析生图/文本提示词里的「@图N」精确引用：只把指定序号的上游结果图作为参考图。
 * - 没有 @图N：回退为引用全部上游图（最多 6 张）。
 * - 有 @图N：按 1 起始序号从上游图列表挑图，去掉提示词里的 @图N 标记。
 */
export function resolveReferenceImages(
  prompt: string,
  imageAssetIds: string[],
): { referenceAssetIds: string[]; prompt: string } {
  if (imageAssetIds.length === 0) return { referenceAssetIds: [], prompt }
  const tokens = [...prompt.matchAll(REFERENCE_TOKEN)]
  if (tokens.length === 0) {
    return { referenceAssetIds: imageAssetIds.slice(0, 6), prompt }
  }
  const selected: string[] = []
  for (const token of tokens) {
    const index = Number(token[1]) - 1
    const id = imageAssetIds[index]
    if (id && !selected.includes(id)) selected.push(id)
  }
  // 去掉 @图N 标记后把可能残留的连续空格折叠成单个，避免「参考  和  的风格」这类双空格。
  const cleaned = prompt.replace(REFERENCE_TOKEN, ' ').replace(/\s+/g, ' ').trim()
  return { referenceAssetIds: selected.slice(0, 6), prompt: cleaned }
}

export function imageNodeData(node: CanvasNode): CanvasImageNodeData {
  const data = (node.data ?? {}) as Partial<CanvasImageNodeData>
  return {
    kind: data.kind === 'reference' ? 'reference' : 'generate',
    prompt: typeof data.prompt === 'string' ? data.prompt : '',
    endpointId: typeof data.endpointId === 'string' ? data.endpointId : '',
    model: typeof data.model === 'string' ? data.model : '',
    aspectRatio: typeof data.aspectRatio === 'string' ? data.aspectRatio : '1:1',
    resolution: typeof data.resolution === 'string' ? data.resolution : '2K',
    count: typeof data.count === 'number' ? data.count : 1,
    style: typeof data.style === 'string' ? data.style : 'unspecified',
    referenceStrength:
      data.referenceStrength === 'low' || data.referenceStrength === 'high'
        ? data.referenceStrength
        : 'medium',
    referenceAssetIds: Array.isArray(data.referenceAssetIds)
      ? data.referenceAssetIds.filter((id): id is string => typeof id === 'string')
      : [],
    inputAssetIds: Array.isArray(data.inputAssetIds)
      ? data.inputAssetIds.filter((id): id is string => typeof id === 'string')
      : [],
  }
}

export function isReferenceImageNode(node: CanvasNode): boolean {
  return node.type === 'image' && imageNodeData(node).kind === 'reference'
}

/** 收集某节点作为上游输出时能提供的图片资产 ID 列表。 */
export function exportedImageAssets(node: CanvasNode): string[] {
  if (node.type !== 'image') return []
  const data = imageNodeData(node)
  if (data.kind === 'reference') {
    if (data.referenceAssetIds.length > 0) {
      return data.inputAssetIds.filter((id) => data.referenceAssetIds.includes(id))
    }
    return data.inputAssetIds
  }
  const result = imageNodeResult(node)
  const ids: string[] = []
  for (const path of result?.images ?? []) {
    const id = assetIdFromContentPath(path)
    if (!id) continue
    if (data.referenceAssetIds.length > 0 && !data.referenceAssetIds.includes(id)) continue
    ids.push(id)
  }
  return ids
}

/** 按拓扑层序（从起点出发的所有可达节点）返回子图执行顺序；自动跳过参考图节点并防止环路死循环。 */
export function topologicalOrderFrom(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  startIds: string[],
): string[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const reachable = new Set<string>()
  const queue = [...startIds]
  while (queue.length > 0) {
    const current = queue.shift()!
    if (reachable.has(current) || !nodeMap.has(current)) continue
    reachable.add(current)
    for (const edge of edges) {
      if (edge.source === current && !reachable.has(edge.target)) {
        queue.push(edge.target)
      }
    }
  }

  const indegree = new Map<string, number>()
  for (const id of reachable) indegree.set(id, 0)
  for (const edge of edges) {
    if (reachable.has(edge.source) && reachable.has(edge.target)) {
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    }
  }

  const zeroQueue: string[] = []
  for (const [id, deg] of indegree) {
    if (deg === 0) zeroQueue.push(id)
  }

  const ordered: string[] = []
  while (zeroQueue.length > 0) {
    const id = zeroQueue.shift()!
    ordered.push(id)
    for (const edge of edges) {
      if (edge.source === id && reachable.has(edge.target)) {
        const nextDeg = (indegree.get(edge.target) ?? 1) - 1
        indegree.set(edge.target, nextDeg)
        if (nextDeg === 0) zeroQueue.push(edge.target)
      }
    }
  }

  return ordered.filter((id) => {
    const node = nodeMap.get(id)
    return node && !isReferenceImageNode(node) && node.type !== 'video'
  })
}

/** 自动将画布整理为左→右的流水线拓扑布局。 */
export function layoutCanvasGraph(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  sizes: Record<string, { w: number; h: number }> = {},
): CanvasNode[] {
  if (nodes.length === 0) return nodes
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const layerMap = new Map<string, number>()
  const parentsMap = new Map<string, string[]>()
  for (const n of nodes) {
    layerMap.set(n.id, 0)
    parentsMap.set(n.id, [])
  }
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue
    parentsMap.get(edge.target)!.push(edge.source)
  }

  // 松弛计算最长前驱路径作为水平列序号（最多 nodes.length 轮，防环路）
  for (let i = 0; i < nodes.length; i++) {
    let changed = false
    for (const edge of edges) {
      const sLayer = layerMap.get(edge.source)
      const tLayer = layerMap.get(edge.target)
      if (sLayer !== undefined && tLayer !== undefined && sLayer + 1 > tLayer) {
        layerMap.set(edge.target, sLayer + 1)
        changed = true
      }
    }
    if (!changed) break
  }

  const maxLayer = Math.max(0, ...layerMap.values())
  const columns: CanvasNode[][] = Array.from({ length: maxLayer + 1 }, () => [])
  for (const node of nodes) {
    columns[layerMap.get(node.id) ?? 0]!.push(node)
  }

  // 每一列内先按原始 y 排序，后续列结合父节点 y 重心减少交叉连线
  const yCenter = new Map<string, number>()
  const sizeOf = (n: CanvasNode) => sizes[n.id] ?? { w: n.w, h: n.h }
  const COL_GAP = 104
  const ROW_GAP = 40
  let curX = 80
  const positioned = new Map<string, { x: number; y: number }>()

  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const col = columns[colIdx]!
    if (col.length === 0) continue
    col.sort((a, b) => {
      const pa = parentsMap.get(a.id) ?? []
      const pb = parentsMap.get(b.id) ?? []
      const ya =
        pa.length > 0
          ? pa.reduce((sum, pid) => sum + (yCenter.get(pid) ?? 0), 0) / pa.length
          : a.y
      const yb =
        pb.length > 0
          ? pb.reduce((sum, pid) => sum + (yCenter.get(pid) ?? 0), 0) / pb.length
          : b.y
      return ya - yb || a.y - b.y
    })

    let curY = 80
    let maxColW = 0
    for (const node of col) {
      const s = sizeOf(node)
      positioned.set(node.id, { x: curX, y: curY })
      yCenter.set(node.id, curY + s.h / 2)
      curY += s.h + ROW_GAP
      maxColW = Math.max(maxColW, s.w)
    }
    curX += maxColW + COL_GAP
  }

  return nodes.map((node) => {
    const pos = positioned.get(node.id)
    return pos ? { ...node, x: Math.round(pos.x), y: Math.round(pos.y) } : node
  })
}

export interface CanvasTemplate {
  id: 'product-fission' | 'prompt-batch' | 'reverse-recreate'
  title: string
  subtitle: string
  pipeline: string
}

export const canvasTemplates: CanvasTemplate[] = [
  {
    id: 'product-fission',
    title: '一图多风格裂变',
    subtitle: '上传 1 张商品/主体图，同时输出 3 种风格或场景方案',
    pipeline: '参考图 → 3 路并行生图',
  },
  {
    id: 'prompt-batch',
    title: '灵感扩写 → 批量出图',
    subtitle: '用一句话扩写出专业提示词，同步生成竖版与横版多比例成片',
    pipeline: '文本扩写 → 3:4 & 16:9 生图',
  },
  {
    id: 'reverse-recreate',
    title: '参考反推 → 复刻重绘',
    subtitle: '识别参考图光影构图生成提示词，再结合原图微调重绘',
    pipeline: '参考图 → 图生文反推 → 生图',
  },
]

export function buildTemplateGraph(
  templateId: CanvasTemplate['id'],
  endpoints: PublicImageModel[],
): CanvasGraph {
  const defaultEp = endpoints[0]
  const baseImageData = (overrides: Partial<CanvasImageNodeData> = {}) => ({
    kind: 'generate' as const,
    prompt: '',
    endpointId: defaultEp?.id ?? '',
    model: defaultEp?.model ?? '',
    aspectRatio: '1:1',
    resolution: '2K',
    count: 1,
    style: 'unspecified',
    referenceStrength: 'medium' as const,
    referenceAssetIds: [],
    inputAssetIds: [],
    ...overrides,
  })

  if (templateId === 'product-fission') {
    const ref = newCanvasNode('image', 80, 260, 'reference')
    const g1 = {
      ...newCanvasNode('image', 460, 40),
      data: baseImageData({
        prompt: '放置在极简奶油白石膏台面，柔和清晨自然侧光，高级商业静物摄影',
        style: 'minimal',
        aspectRatio: '1:1',
      }),
    }
    const g2 = {
      ...newCanvasNode('image', 460, 390),
      data: baseImageData({
        prompt: '阳光穿过绿叶斑驳光影，木质桌面，清新自然生活方式摄影质感',
        style: 'fresh',
        aspectRatio: '3:4',
      }),
    }
    const g3 = {
      ...newCanvasNode('image', 460, 740),
      data: baseImageData({
        prompt: '专业影棚暗调高级质感，立体轮廓光，高对比度奢品视觉大片',
        style: 'studio',
        aspectRatio: '16:9',
      }),
    }
    return {
      nodes: [ref, g1, g2, g3],
      edges: [
        { id: crypto.randomUUID(), source: ref.id, target: g1.id },
        { id: crypto.randomUUID(), source: ref.id, target: g2.id },
        { id: crypto.randomUUID(), source: ref.id, target: g3.id },
      ],
    }
  }

  if (templateId === 'prompt-batch') {
    const text = {
      ...newCanvasNode('text', 80, 220),
      data: {
        prompt: '一只戴着墨镜的柴犬坐在复古咖啡馆门口晒太阳',
        instruction: '扩写为适合 AI 生图的高清中文视觉提示词，补充材质、光影、景深与色彩细节，直接输出提示词',
      },
    }
    const g1 = {
      ...newCanvasNode('image', 500, 80),
      data: baseImageData({ prompt: '', aspectRatio: '3:4' }),
    }
    const g2 = {
      ...newCanvasNode('image', 500, 420),
      data: baseImageData({ prompt: '', aspectRatio: '16:9' }),
    }
    return {
      nodes: [text, g1, g2],
      edges: [
        { id: crypto.randomUUID(), source: text.id, target: g1.id },
        { id: crypto.randomUUID(), source: text.id, target: g2.id },
      ],
    }
  }

  // reverse-recreate
  const ref = newCanvasNode('image', 80, 140, 'reference')
  const reverseText = {
    ...newCanvasNode('text', 440, 140),
    data: {
      prompt: '',
      instruction: '详细分析输入图片的主体特征、构图机位、光线氛围与材质风格，输出一段可直接用于 AI 生图的中文提示词',
    },
  }
  const gen = {
    ...newCanvasNode('image', 860, 140),
    data: baseImageData({ prompt: '@图1 ', aspectRatio: '3:4', referenceStrength: 'medium' }),
  }
  return {
    nodes: [ref, reverseText, gen],
    edges: [
      { id: crypto.randomUUID(), source: ref.id, target: reverseText.id },
      { id: crypto.randomUUID(), source: reverseText.id, target: gen.id },
      { id: crypto.randomUUID(), source: ref.id, target: gen.id },
    ],
  }
}

export async function listCanvases(): Promise<CanvasSummary[]> {
  const payload = await frontendRequest<{ canvases: CanvasSummary[] }>('canvases')
  return payload.canvases ?? []
}

export async function createCanvas(name: string): Promise<CanvasRecord> {
  const payload = await frontendRequest<{ canvas: CanvasRecord }>('canvases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  return payload.canvas
}

export async function getCanvas(id: string): Promise<CanvasRecord> {
  const payload = await frontendRequest<{ canvas: CanvasRecord }>(`canvases/${id}`)
  return payload.canvas
}

export async function saveCanvas(id: string, input: CanvasSaveInput): Promise<void> {
  await frontendRequest<{ updated: string }>(`canvases/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export async function deleteCanvas(id: string): Promise<void> {
  await frontendRequest<{ deleted: string }>(`canvases/${id}`, {
    method: 'DELETE',
  })
}

export async function renameCanvas(id: string, name: string): Promise<void> {
  await frontendRequest<{ updated: string }>(`canvases/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}
