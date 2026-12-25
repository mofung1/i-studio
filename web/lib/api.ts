import { appendCreationImages, isStoredImage, type CreationImage } from './creation-images'
import { refreshAccount } from './credits'

export const apiBaseUrl = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:4000').replace(
  /\/+$/,
  '',
)

export interface ApiErrorPayload {
  code?: string
  message?: string
}

export function getAccessToken() {
  return window.localStorage.getItem('istudio-access-token') ?? ''
}

export async function readApiError(response: Response, fallback: string) {
  try {
    const payload = (await response.json()) as ApiErrorPayload
    return payload.message ?? fallback
  } catch {
    return fallback
  }
}

let uploadSession = ''
let uploadedFiles = new WeakMap<File, string>()

export async function uploadAsset(file: CreationImage, token: string) {
  if (isStoredImage(file)) return file.assetId
  if (uploadSession !== token) {
    uploadedFiles = new WeakMap()
    uploadSession = token
  }
  const existing = uploadedFiles.get(file)
  if (existing) {
    const response = await fetch(
      `${apiBaseUrl}/v1/assets/${encodeURIComponent(existing)}/metadata`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    if (response.ok) return existing
    if (response.status !== 404)
      throw new Error(await readApiError(response, '素材状态确认失败，请重试'))
    uploadedFiles.delete(file)
  }
  const body = new FormData()
  body.append('file', file)

  const response = await fetch(`${apiBaseUrl}/v1/assets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body,
  })
  if (!response.ok) throw new Error(await readApiError(response, '图片上传失败'))

  const payload = (await response.json()) as { asset?: { id?: string } }
  if (!payload.asset?.id) throw new Error('图片上传响应不完整')
  if (uploadSession === token) uploadedFiles.set(file, payload.asset.id)
  return payload.asset.id
}

export type PromptEnhanceTarget = 'prompt' | 'requirements'

export interface PromptEnhanceInput {
  target: PromptEnhanceTarget
  /** 用户当前输入；与 files 至少有一个 */
  text: string
  files?: CreationImage[]
  context?: {
    taskType?: string
    platform?: string
    style?: string
    referenceStrength?: 'low' | 'medium' | 'high'
    /** 模块模式与已选模块（仅电商主图 / 详情页），用于让 AI 知道这组图要表达什么 */
    moduleMode?: string
    /** 可读模块名（模块名×张数），服务端不认识也能正常展示 */
    modules?: string[]
    /** 与 modules 一一对应的模块 key（key×张数），服务端据此补上模块表达要点 */
    moduleKeys?: string[]
    outputLanguage?: string
    recreateStrength?: string
    enhancements?: string[]
  }
}

export interface PromptEnhanceResult {
  text: string
  model?: string
  chargedMinor?: number
  availableMinor?: number
}

/** 未配置 Prompt AI 时按服务器中的模板整理文字，不调用 AI。 */
export async function formatPrompt(text: string, style: string): Promise<PromptEnhanceResult> {
  const response = await fetch(`${apiBaseUrl}/v1/prompts/format`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getAccessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, style }),
  })
  if (!response.ok) throw new Error(await readApiError(response, '提示词整理失败，请重试'))
  return response.json() as Promise<PromptEnhanceResult>
}

/** 删除一条生成记录（连同它生成的结果图片）。 */
export async function deleteGenerationTask(taskId: string) {
  const token = getAccessToken()
  const response = await fetch(`${apiBaseUrl}/v1/generation/tasks/${taskId}`, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  })
  if (response.status === 401) throw new Error('登录状态已失效，请重新登录')
  if (!response.ok) throw new Error(await readApiError(response, '删除失败，请稍后重试'))
}

/** 取消一条仍在生成的任务（全额退回冻结额度）；任务已终态时幂等返回成功。 */
export async function cancelGenerationTask(taskId: string) {
  const token = getAccessToken()
  const response = await fetch(`${apiBaseUrl}/v1/generation/tasks/${taskId}/cancel`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  })
  if (response.status === 401) throw new Error('登录状态已失效，请重新登录')
  if (!response.ok) throw new Error(await readApiError(response, '取消失败，请稍后重试'))
}

/** 删除资产库里的一张生成图片；contentPath 形如 /v1/assets/{id}/content。 */
export async function deleteGeneratedAsset(contentPath: string) {
  const token = getAccessToken()
  const response = await fetch(`${apiBaseUrl}${contentPath.replace(/\/content$/, '')}`, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  })
  if (response.status === 401) throw new Error('登录状态已失效，请重新登录')
  if (!response.ok) throw new Error(await readApiError(response, '删除失败，请稍后重试'))
}

/** AI 优化提示词 / AI 帮写：由后端调用默认提示词 Endpoint。 */
export async function enhancePrompt({
  target,
  text,
  files = [],
  context,
}: PromptEnhanceInput): Promise<PromptEnhanceResult> {
  const body = new FormData()
  body.append('target', target)
  body.append('text', text)
  if (context?.taskType) body.append('taskType', context.taskType)
  if (context?.platform) body.append('platform', context.platform)
  if (context?.style) body.append('style', context.style)
  if (context?.referenceStrength) body.append('referenceStrength', context.referenceStrength)
  if (context?.moduleMode) body.append('moduleMode', context.moduleMode)
  for (const item of context?.modules ?? []) body.append('modules', item)
  for (const item of context?.moduleKeys ?? []) body.append('moduleKeys', item)
  if (context?.outputLanguage) body.append('outputLanguage', context.outputLanguage)
  if (context?.recreateStrength) body.append('recreateStrength', context.recreateStrength)
  for (const item of context?.enhancements ?? []) body.append('enhancements', item)
  appendCreationImages(body, 'images', files)

  const token = getAccessToken()
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}/v1/prompts/enhance`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body,
    })
  } catch {
    throw new Error('无法连接 AI 服务，请检查网络后重试，原文已保留')
  }
  if (response.status === 401) throw new Error('登录状态已失效，请重新登录')
  if (!response.ok) throw new Error(await readApiError(response, 'AI 处理失败，请稍后重试'))
  let payload: PromptEnhanceResult
  try {
    payload = (await response.json()) as PromptEnhanceResult
  } catch {
    throw new Error('AI 返回的内容格式异常，请稍后重试，原文已保留')
  }
  if (typeof payload?.text !== 'string' || !payload.text.trim())
    throw new Error('AI 没有返回内容，请重试')
  if (typeof window !== 'undefined') refreshAccount()
  return payload
}

export interface TextCompleteInput {
  text: string
  /** 可选任务说明，例如「改写得更口语化」「翻译成英文」；留空时默认润色。 */
  instruction?: string
  /** 图生文的参考图片资产 ID（最多 4 张）；需要文本模型支持识图。 */
  imageAssetIds?: string[]
}

export interface TextCompleteResult {
  text: string
  model?: string
}

/** 画布文本节点「文生文 / 图生文」：按任务说明处理文本（可选带参考图），返回生成结果。 */
export async function completeText({
  text,
  instruction,
  imageAssetIds,
}: TextCompleteInput): Promise<TextCompleteResult> {
  const token = getAccessToken()
  const response = await fetch(`${apiBaseUrl}/v1/text/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text, instruction, imageAssetIds }),
  })
  if (response.status === 401) throw new Error('登录状态已失效，请重新登录')
  if (!response.ok) throw new Error(await readApiError(response, '文本生成失败，请重试'))
  let payload: TextCompleteResult
  try {
    payload = (await response.json()) as TextCompleteResult
  } catch {
    throw new Error('AI 返回的内容格式异常，请重试')
  }
  if (typeof payload?.text !== 'string' || !payload.text.trim())
    throw new Error('AI 没有返回内容，请重试')
  if (typeof window !== 'undefined') refreshAccount()
  return payload
}
