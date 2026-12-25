'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useAccount } from '@/components/account-provider'
import { apiBaseUrl, getAccessToken, readApiError, uploadAsset } from '@/lib/api'
import {
  createChatSession,
  deleteChatSession,
  getChatSession,
  listChatSessions,
  streamChatMessage,
  type ChatMessage,
  type ChatSession,
  type ChatSessionSettings,
} from '@/lib/chat-generation'
import { isStoredImage, type CreationImage } from '@/lib/creation-images'
import { refreshAccount } from '@/lib/credits'
import type { InlineGenerationTask } from './use-generation-task'
import { activeTaskStatuses } from './use-task-history'

const taskPollInterval = 2500

export function useChatSession(options?: {
  projectId?: string
  initialSessionId?: string
  onRestoreSettings?: (settings: ChatSessionSettings) => void
}) {
  const { account } = useAccount()
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [sessionsError, setSessionsError] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    options?.initialSessionId ?? null,
  )
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [sessionLoading, setSessionLoading] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [sendError, setSendError] = useState('')
  const streamController = useRef<AbortController | null>(null)
  const onRestoreSettingsRef = useRef(options?.onRestoreSettings)
  onRestoreSettingsRef.current = options?.onRestoreSettings

  const refreshSessions = useCallback(async () => {
    if (!account.authenticated || !getAccessToken()) {
      setSessions([])
      return
    }
    setSessionsLoading(true)
    setSessionsError('')
    try {
      const list = await listChatSessions(40)
      setSessions(list)
    } catch (reason) {
      setSessionsError(reason instanceof Error ? reason.message : '对话列表加载失败')
    } finally {
      setSessionsLoading(false)
    }
  }, [account.authenticated])

  useEffect(() => {
    void refreshSessions()
  }, [refreshSessions])

  const openSession = useCallback(async (id: string) => {
    streamController.current?.abort()
    setIsStreaming(false)
    setSendError('')
    setSessionLoading(true)
    setActiveSessionId(id)
    try {
      const { session, messages: loaded } = await getChatSession(id)
      setMessages(loaded)
      if (session?.settings) onRestoreSettingsRef.current?.(session.settings)
      setSessions((prev) =>
        prev.some((item) => item.id === session.id)
          ? prev.map((item) => (item.id === session.id ? session : item))
          : [session, ...prev],
      )
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : '对话加载失败')
    } finally {
      setSessionLoading(false)
    }
  }, [])

  useEffect(() => {
    if (options?.initialSessionId && account.authenticated && getAccessToken()) {
      void openSession(options.initialSessionId)
    }
  }, [options?.initialSessionId, account.authenticated, openSession])

  const startNewChat = useCallback(() => {
    streamController.current?.abort()
    setIsStreaming(false)
    setSendError('')
    setActiveSessionId(null)
    setMessages([])
  }, [])

  const removeSession = useCallback(
    async (id: string) => {
      await deleteChatSession(id)
      setSessions((prev) => prev.filter((item) => item.id !== id))
      if (activeSessionId === id) {
        startNewChat()
      }
    },
    [activeSessionId, startNewChat],
  )

  const activeTaskIds = useMemo(
    () =>
      messages
        .map((msg) => msg.task)
        .filter((task): task is InlineGenerationTask => Boolean(task && activeTaskStatuses.has(task.status)))
        .map((task) => task.id),
    [messages],
  )

  // Poll active generation tasks linked inside chat messages.
  useEffect(() => {
    if (!activeTaskIds.length || !account.authenticated) return
    const token = getAccessToken()
    if (!token) return
    let stopped = false
    let timer: number | undefined
    let controller: AbortController | undefined

    const poll = async () => {
      if (stopped || document.visibilityState === 'hidden') return
      controller?.abort()
      controller = new AbortController()
      try {
        const response = await fetch(`${apiBaseUrl}/v1/generation/tasks/batch`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ids: activeTaskIds }),
        })
        if (response.ok) {
          const payload = (await response.json()) as { tasks?: InlineGenerationTask[] }
          const byId = new Map((payload.tasks ?? []).map((task) => [task.id, task]))
          let settledAny = false
          setMessages((prev) =>
            prev.map((msg) => {
              if (!msg.task) return msg
              const updated = byId.get(msg.task.id)
              if (!updated) return msg
              if (!activeTaskStatuses.has(updated.status) && activeTaskStatuses.has(msg.task.status)) {
                settledAny = true
              }
              return { ...msg, task: updated }
            }),
          )
          if (settledAny) {
            void refreshAccount()
          }
        }
      } catch {
        // Retry on next interval.
      }
      if (!stopped && !document.hidden) {
        timer = window.setTimeout(() => void poll(), taskPollInterval)
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(timer)
        controller?.abort()
      } else {
        void poll()
      }
    }

    timer = window.setTimeout(() => void poll(), taskPollInterval)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [activeTaskIds, account.authenticated])

  const sendMessage = useCallback(
    async ({
      content,
      files,
      agentEnabled,
      settings,
      expectedUnitPrice,
    }: {
      content: string
      files: CreationImage[]
      agentEnabled: boolean
      settings: ChatSessionSettings
      expectedUnitPrice?: number
    }) => {
      const token = getAccessToken()
      if (!token) {
        throw new Error('AUTH_REQUIRED')
      }
      setSendError('')
      setIsStreaming(true)
      streamController.current?.abort()
      const controller = new AbortController()
      streamController.current = controller

      try {
        const assetIds = await Promise.all(
          files.slice(0, 6).map(async (file) => (isStoredImage(file) ? file.assetId : uploadAsset(file, token))),
        )
        let sessionId = activeSessionId
        if (!sessionId) {
          const created = await createChatSession({
            projectId: options?.projectId,
            settings: { ...settings, agentEnabled },
          })
          sessionId = created.id
          setActiveSessionId(sessionId)
          setSessions((prev) => [created, ...prev])
        }

        const localUserId = `pending-user-${Date.now()}`
        const localAssistantId = `pending-assistant-${Date.now()}`
        const nowIso = new Date().toISOString()

        setMessages((prev) => [
          ...prev,
          {
            id: localUserId,
            sessionId,
            role: 'user',
            content,
            referenceAssets: assetIds.map((assetId) => ({
              assetId,
              contentPath: `/v1/assets/${assetId}/content`,
              thumbnailPath: `/v1/assets/${assetId}/thumbnail`,
            })),
            agentUsed: agentEnabled,
            suggestions: [],
            status: 'completed',
            createdAt: nowIso,
          },
          {
            id: localAssistantId,
            sessionId,
            role: 'assistant',
            content: '',
            referenceAssets: [],
            agentUsed: agentEnabled,
            suggestions: [],
            status: 'streaming',
            createdAt: nowIso,
          },
        ])

        let currentAssistantId = localAssistantId
        const requestKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `chat-${crypto.randomUUID()}`
            : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

        await streamChatMessage(
          sessionId,
          {
            content,
            referenceAssetIds: assetIds,
            agentEnabled,
            settings,
            expectedUnitPrice,
            requestKey,
          },
          (ev) => {
            switch (ev.event) {
              case 'session':
                setSessions((prev) =>
                  prev.some((item) => item.id === ev.data.session.id)
                    ? prev.map((item) => (item.id === ev.data.session.id ? ev.data.session : item))
                    : [ev.data.session, ...prev],
                )
                break
              case 'user_message':
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === localUserId ? ev.data.message : msg)),
                )
                break
              case 'assistant_start': {
                const prevId = currentAssistantId
                const realId = ev.data.messageId
                currentAssistantId = realId
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === prevId ? { ...msg, id: realId } : msg)),
                )
                break
              }
              case 'delta': {
                const targetId = currentAssistantId
                const chunk = ev.data.text
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === targetId ? { ...msg, content: msg.content + chunk } : msg,
                  ),
                )
                break
              }
              case 'tool_call': {
                const targetId = currentAssistantId
                const plan = ev.data.arguments
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === targetId ? { ...msg, plan } : msg)),
                )
                break
              }
              case 'task': {
                const targetId = currentAssistantId
                const task = ev.data.task
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === targetId ? { ...msg, taskId: task.id, task } : msg,
                  ),
                )
                void refreshAccount()
                break
              }
              case 'suggestions': {
                const targetId = currentAssistantId
                const suggestions = ev.data.suggestions
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === targetId ? { ...msg, suggestions } : msg)),
                )
                break
              }
              case 'error': {
                const targetId = currentAssistantId
                const errMsg = ev.data.message
                setSendError(errMsg)
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === targetId ? { ...msg, status: 'error', errorMessage: errMsg } : msg,
                  ),
                )
                break
              }
              case 'done': {
                const targetId = currentAssistantId
                const doneMessage = ev.data.message
                const doneSession = ev.data.session
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === targetId ? doneMessage : msg)),
                )
                setSessions((prev) =>
                  prev.some((item) => item.id === doneSession.id)
                    ? prev.map((item) => (item.id === doneSession.id ? doneSession : item))
                    : [doneSession, ...prev],
                )
                break
              }
            }
          },
          controller.signal,
        )
      } catch (reason) {
        if (!controller.signal.aborted) {
          const message = reason instanceof Error ? reason.message : '发送失败，请稍后重试'
          setSendError(message)
          setMessages((prev) =>
            prev.map((msg) =>
              msg.status === 'streaming'
                ? { ...msg, status: 'error', errorMessage: message }
                : msg,
            ),
          )
        }
        throw reason
      } finally {
        if (streamController.current === controller) {
          streamController.current = null
          setIsStreaming(false)
        }
      }
    },
    [activeSessionId, options?.projectId],
  )

  const cancelTask = useCallback(async (taskId: string) => {
    const token = getAccessToken()
    if (!token) return
    const response = await fetch(
      `${apiBaseUrl}/v1/generation/tasks/${encodeURIComponent(taskId)}/cancel`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
    )
    if (!response.ok) throw new Error(await readApiError(response, '取消任务失败'))
    setMessages((prev) =>
      prev.map((msg) =>
        msg.task?.id === taskId
          ? { ...msg, task: { ...msg.task, status: 'cancelled', errorMessage: '已取消' } }
          : msg,
      ),
    )
    void refreshAccount()
  }, [])

  const retryTask = useCallback(async (taskId: string) => {
    const token = getAccessToken()
    if (!token) return
    const response = await fetch(
      `${apiBaseUrl}/v1/generation/tasks/${encodeURIComponent(taskId)}/retry`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
    )
    if (!response.ok) throw new Error(await readApiError(response, '重试失败'))
    const payload = (await response.json()) as { task?: InlineGenerationTask }
    if (payload.task) {
      setMessages((prev) =>
        prev.map((msg) => (msg.task?.id === taskId ? { ...msg, task: payload.task } : msg)),
      )
    }
    void refreshAccount()
  }, [])

  return {
    sessions,
    sessionsLoading,
    sessionsError,
    activeSessionId,
    messages,
    sessionLoading,
    isStreaming,
    sendError,
    setSendError,
    refreshSessions,
    openSession,
    startNewChat,
    removeSession,
    sendMessage,
    cancelTask,
    retryTask,
  }
}
