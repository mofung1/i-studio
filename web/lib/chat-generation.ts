import { apiBaseUrl, getAccessToken, readApiError } from '@/lib/api'
import type { InlineGenerationTask } from '@/components/workbench/use-generation-task'

export interface ChatSessionSettings {
  endpointId?: string
  model?: string
  aspectRatio?: string
  resolution?: string
  count?: number
  style?: string
  agentEnabled?: boolean
}

export interface ChatSession {
  id: string
  title: string
  projectId?: string
  settings: ChatSessionSettings
  messageCount: number
  lastPreview?: string
  createdAt: string
  updatedAt: string
}

export interface ChatReferenceAsset {
  assetId: string
  contentPath: string
  thumbnailPath: string
  name?: string
}

export interface ChatPlan {
  prompt?: string
  aspectRatio?: string
  resolution?: string
  count?: number
  style?: string
  referenceAssetIds?: string[]
  inheritedPrevious?: boolean
}

export interface ChatMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  referenceAssets: ChatReferenceAsset[]
  agentUsed: boolean
  taskId?: string
  task?: InlineGenerationTask
  plan?: ChatPlan
  suggestions: string[]
  status: 'streaming' | 'completed' | 'error'
  errorMessage?: string
  createdAt: string
}

export type ChatStreamEvent =
  | { event: 'session'; data: { session: ChatSession } }
  | { event: 'user_message'; data: { message: ChatMessage } }
  | { event: 'assistant_start'; data: { messageId: string } }
  | { event: 'delta'; data: { messageId: string; text: string } }
  | {
      event: 'tool_call'
      data: { messageId: string; name: string; status: string; arguments: ChatPlan }
    }
  | { event: 'task'; data: { messageId: string; task: InlineGenerationTask } }
  | { event: 'suggestions'; data: { messageId: string; suggestions: string[] } }
  | { event: 'done'; data: { messageId: string; message: ChatMessage; session: ChatSession } }
  | { event: 'error'; data: { messageId?: string; code?: string; message: string } }

function authHeaders(json = false): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getAccessToken()}`,
  }
  if (json) headers['Content-Type'] = 'application/json'
  return headers
}

export async function listChatSessions(limit = 40): Promise<ChatSession[]> {
  const response = await fetch(`${apiBaseUrl}/v1/chat/sessions?limit=${limit}`, {
    headers: authHeaders(),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(await readApiError(response, '对话列表读取失败'))
  const data = (await response.json()) as { sessions?: ChatSession[] }
  return data.sessions ?? []
}

export async function createChatSession(input?: {
  title?: string
  projectId?: string
  settings?: ChatSessionSettings
}): Promise<ChatSession> {
  const response = await fetch(`${apiBaseUrl}/v1/chat/sessions`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify(input ?? {}),
  })
  if (!response.ok) throw new Error(await readApiError(response, '创建对话失败'))
  const data = (await response.json()) as { session: ChatSession }
  return data.session
}

export async function getChatSession(
  id: string,
): Promise<{ session: ChatSession; messages: ChatMessage[] }> {
  const response = await fetch(`${apiBaseUrl}/v1/chat/sessions/${encodeURIComponent(id)}`, {
    headers: authHeaders(),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(await readApiError(response, '读取对话失败'))
  const data = (await response.json()) as { session: ChatSession; messages?: ChatMessage[] }
  return { session: data.session, messages: data.messages ?? [] }
}

export async function deleteChatSession(id: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/v1/chat/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  })
  if (!response.ok) throw new Error(await readApiError(response, '删除对话失败'))
}

export async function streamChatMessage(
  sessionId: string,
  payload: {
    content: string
    referenceAssetIds: string[]
    agentEnabled: boolean
    settings: ChatSessionSettings
    expectedUnitPrice?: number
    requestKey: string
  },
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${apiBaseUrl}/v1/chat/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: 'POST',
      headers: {
        ...authHeaders(true),
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal,
    },
  )
  if (!response.ok) {
    throw new Error(await readApiError(response, '发送失败，请稍后重试'))
  }
  if (!response.body) {
    throw new Error('服务未返回流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const dispatchFrame = (frame: string) => {
    const lines = frame.split(/\r?\n/)
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    if (!dataLines.length) return
    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData)
      onEvent({ event: eventName, data: parsed } as ChatStreamEvent)
    } catch {
      // Ignore malformed keepalive frames.
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (value) {
      buffer += decoder.decode(value, { stream: !done })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        if (frame.trim()) dispatchFrame(frame)
        boundary = buffer.indexOf('\n\n')
      }
    }
    if (done) {
      const tail = buffer.trim()
      if (tail) dispatchFrame(tail)
      break
    }
  }
}
