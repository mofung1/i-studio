'use client'

import type { CreationImage } from '@/lib/creation-images'

import { useCallback, useEffect, useRef, useState } from 'react'

import { generationInputSchema, type GenerationInput } from '@/lib/contracts'
import { clothingModelRecipe } from '@/lib/commerce-recipe'

import { displayedUnitPrice, fetchGenerationQuote } from '../generation-cost'
import { refreshAccount, type GenerationQuote } from '@/lib/credits'
import { apiBaseUrl, getAccessToken, readApiError, uploadAsset } from '@/lib/api'
import { useAccount } from '@/components/account-provider'

export type InlineGenerationTask = {
  id: string
  status: string
  input?: GenerationInput & ImageRedoMetadata
  resultImages?: string[]
  billing?: {
    quantity: number
    reservedMinor: number
    chargedMinor: number
    refundedMinor: number
    settled: boolean
  }
  resultDetails?: Array<{
    contentPath: string
    width: number
    height: number
    sizeBytes: number
    elapsedMs: number | null
  }>
  /** 与 resultImages 逐项对应的模块 key（custom 模块化生成时才有） */
  resultModules?: string[]
  errorMessage?: string
}

export interface ImageRedoMetadata {
  redoSourceTaskId?: string
  redoSourceAssetId?: string
  redoModelAssetId?: string
  redoInstructions?: string
}

interface RedoImageInput {
  assetId: string
  requirements: string
}

export type SubmitImageRedo = (
  sourceTaskId: string,
  input: RedoImageInput,
  confirmedQuote: GenerationQuote,
) => Promise<void>

type GenerationSubmission = {
  key: string
  expected: number
} & (
  | { input: GenerationInput; sourceTaskId?: undefined }
  | {
      input: RedoImageInput
      sourceTaskId: string
    }
)

function sendSubmission(submission: GenerationSubmission, token: string, signal?: AbortSignal) {
  const taskPath = submission.sourceTaskId
    ? `/${encodeURIComponent(submission.sourceTaskId)}/redo-image`
    : ''
  return fetch(`${apiBaseUrl}/v1/generation/tasks${taskPath}`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': submission.key,
      'X-Expected-Unit-Price': String(submission.expected),
    },
    body: JSON.stringify(submission.input),
  })
}

function pendingSubmissionKey(token: string, scope: string) {
  return `istudio-pending-submit:${token.slice(-16)}:${scope}`
}

function readPendingSubmission(storageKey: string): GenerationSubmission | null {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
  } catch {
    return null
  }
}

function persistSubmission(storageKey: string, submission: GenerationSubmission | null) {
  try {
    if (submission) sessionStorage.setItem(storageKey, JSON.stringify(submission))
    else sessionStorage.removeItem(storageKey)
  } catch {
    // In-memory recovery is still available when browser storage is disabled.
  }
}

const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'expired'])
const activeStatuses = new Set(['queued', 'processing', 'waiting_provider'])

function pendingTaskId(scope: string, value?: string | null) {
  try {
    const key = `istudio-pending-generation:${scope.startsWith('general:') ? 'general' : scope}`
    if (value === null) window.sessionStorage.removeItem(key)
    else if (value !== undefined) window.sessionStorage.setItem(key, value)
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

export const generationStatusLabels: Record<string, string> = {
  queued: '排队中，前面还有任务',
  processing: '正在生成',
  waiting_provider: '已提交给 AI 服务，等待返回',
}

export type GenerationNotice = { kind: 'success' | 'error'; message: string }

export type SubmitParams = {
  productFiles: CreationImage[]
  referenceFiles: CreationImage[]
  confirmedQuote?: GenerationQuote
  modelFile?: CreationImage
  sceneFile?: CreationImage
  /** 用已上传资产 ID 构建待提交的 payload；返回 null 表示前置校验未过 */
  buildPayload: (
    productAssetIds: string[],
    referenceAssetIds: string[],
    roles?: { modelAssetId?: string; sceneAssetId?: string },
  ) => unknown
  /** 未登录或 401 时的跳转回调 */
  onAuthRequired: () => void
  /** 任务创建成功后调整工作台布局，不在校验或提交失败时触发。 */
  onSubmitted?: () => void
}

export function useGenerationTask(scopeKey = 'default', { restoreLatest = true } = {}) {
  const { account } = useAccount()
  const owner = account.user?.id ?? ''
  const [resultOwner, setResultOwner] = useState(owner)
  // 历史生成结果列表；即使任务失败，只要有部分图片也保留结果，支持切换查看
  const [resultHistory, setResultHistory] = useState<InlineGenerationTask[]>([])
  const [activeResultIndex, setActiveResultIndex] = useState(0)
  const [generationTask, setGenerationTask] = useState<InlineGenerationTask | null>(null)
  const [generationTaskScope, setGenerationTaskScope] = useState(scopeKey)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [recoveryRevision, setRecoveryRevision] = useState(0)
  const [notice, setNotice] = useState<GenerationNotice | null>(null)
  const preparedSubmission = useRef<GenerationSubmission | null>(null)
  const submissionId = useRef(0)
  const submittingRef = useRef(false)

  const isGenerating = Boolean(generationTask && !terminalStatuses.has(generationTask.status))
  const activeResult = resultHistory[activeResultIndex] ?? null

  const rememberCompletedTask = useCallback((task: InlineGenerationTask) => {
    if (!terminalStatuses.has(task.status) || !task.resultImages?.length) return
    setResultHistory((previous) => {
      const existing = previous.findIndex((item) => item.id === task.id)
      const index = existing < 0 ? previous.length : existing
      setActiveResultIndex(index)
      return existing < 0
        ? [...previous, task]
        : previous.map((item, position) => (position === existing ? task : item))
    })
  }, [])

  useEffect(() => {
    if (generationTask && terminalStatuses.has(generationTask.status)) refreshAccount()
  }, [generationTask?.id, generationTask?.status])

  const reset = useCallback(() => {
    setGenerationTask(null)
    setNotice(null)
  }, [])

  const removeResult = useCallback(
    (id: string) => {
      const removedIndex = resultHistory.findIndex((item) => item.id === id)
      if (removedIndex >= 0) {
        setResultHistory((previous) => previous.filter((item) => item.id !== id))
        setActiveResultIndex((index) => Math.max(0, index - (removedIndex <= index ? 1 : 0)))
      }
      setGenerationTask((current) => (current?.id === id ? null : current))
    },
    [resultHistory],
  )

  // 通用生图和电商生图使用不同的结果作用域，切换工作台时不能沿用另一类结果。
  useEffect(() => {
    setResultOwner(owner)
    setResultHistory([])
    setActiveResultIndex(0)
    setGenerationTask(null)
    preparedSubmission.current = null
    setGenerationTaskScope(scopeKey)
    setNotice(null)
    setIsSubmitting(false)
    submittingRef.current = false
    submissionId.current += 1
    const requestId = submissionId.current
    const controller = new AbortController()
    const token = getAccessToken()
    // Navigation only stops browser polling. Reconnect to the server-owned task on return.
    const restoreTask = async () => {
      if (!token) return
      const savedId = pendingTaskId(scopeKey)
      if (!savedId && !restoreLatest) return
      const productId = scopeKey.startsWith('product:') ? scopeKey.slice('product:'.length) : ''
      const [scopeMode = 'general', taskType] = scopeKey.split(':')
      const mode = productId ? 'general' : scopeMode
      const params = new URLSearchParams({ limit: '50', mode })
      if (productId) params.set('productId', productId)
      if (mode === 'commerce' && taskType) params.set('taskType', taskType)
      const matchesScope = ({ input }: InlineGenerationTask) => {
        if (!input || input.mode !== mode) return false
        if (input.mode === 'general') return (input.productId ?? '') === productId
        if (input.taskType !== taskType) return false
        if (input.taskType !== 'clothing-set') return true
        const clothingScope =
          input.clothingModelSource === 'generated'
            ? `commerce:clothing-set:${clothingModelRecipe.id}:${input.projectId ?? ''}`
            : 'commerce:clothing-set'
        return scopeKey === clothingScope
      }
      const isCurrent = () => !controller.signal.aborted && requestId === submissionId.current
      try {
        const load = async (suffix: string) => {
          const response = await fetch(`${apiBaseUrl}/v1/generation/tasks${suffix}`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          })
          if (!isCurrent()) return
          if (!response.ok) {
            if (savedId && (response.status === 401 || response.status === 404))
              pendingTaskId(scopeKey, null)
            throw new Error('任务读取失败')
          }
          return (await response.json()) as {
            task?: InlineGenerationTask
            tasks?: InlineGenerationTask[]
          }
        }
        let restored: InlineGenerationTask | undefined
        if (savedId) {
          restored = (await load(`/${encodeURIComponent(savedId)}`))?.task
          if (!isCurrent()) return
          if (!restored || (!restored.input?.redoSourceTaskId && !matchesScope(restored))) {
            pendingTaskId(scopeKey, null)
            restored = undefined
          }
        }
        if (!restored && restoreLatest) {
          const data = await load(`?${params}`)
          restored = data?.tasks?.find(
            (item) => activeStatuses.has(item.status) && matchesScope(item),
          )
        }
        if (!restored || !isCurrent()) return
        setGenerationTask(restored)
        if (terminalStatuses.has(restored.status)) {
          pendingTaskId(scopeKey, null)
          if (restored.resultImages?.length) setResultHistory([restored])
        } else pendingTaskId(scopeKey, restored.id)
      } catch {
        // A read failure must not block creating a new task or report a generation failure.
      }
    }
    void restoreTask()
    return () => {
      controller.abort()
      submissionId.current += 1
    }
  }, [scopeKey, owner, restoreLatest])

  useEffect(() => {
    if (notice?.kind !== 'success') return

    const timer = window.setTimeout(() => {
      setNotice((current) => (current === notice ? null : current))
    }, 10_000)

    return () => window.clearTimeout(timer)
  }, [notice])

  // Recover uncertain creation responses without depending on the current form or balance.
  useEffect(() => {
    const token = getAccessToken()
    if (!token) return
    const key = pendingSubmissionKey(token, scopeKey)
    let cancelled = false
    let timer = 0
    const controller = new AbortController()
    async function recover() {
      const pending = preparedSubmission.current ?? readPendingSubmission(key)
      if (!pending || cancelled) return
      if (submittingRef.current) {
        timer = window.setTimeout(recover, 3000)
        return
      }
      setIsSubmitting(true)
      try {
        const response = await sendSubmission(pending, token, controller.signal)
        if (cancelled) return
        if (!response.ok && response.status >= 500) throw new Error('正在核对上次提交，请稍候')
        if (!response.ok) {
          preparedSubmission.current = null
          persistSubmission(key, null)
          setNotice({ kind: 'error', message: await readApiError(response, '请重新提交创作') })
          setIsSubmitting(false)
          refreshAccount()
          return
        }
        const data = (await response.json()) as { task: InlineGenerationTask }
        if (!data.task?.id) throw new Error('任务响应不完整，正在重试查询')
        preparedSubmission.current = null
        persistSubmission(key, null)
        pendingTaskId(scopeKey, data.task.id)
        setGenerationTask(data.task)
        setGenerationTaskScope(scopeKey)
        rememberCompletedTask(data.task)
        setIsSubmitting(false)
        setNotice(null)
        refreshAccount()
      } catch {
        if (cancelled) return
        setNotice({ kind: 'error', message: '连接中断，正在核对上次提交；恢复连接后会自动继续。' })
        timer = window.setTimeout(recover, 5000)
      }
    }
    void recover()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [scopeKey, recoveryRevision, owner])

  // 轮询任务状态，结束后把成功结果追加到历史并切到最新
  useEffect(() => {
    if (
      generationTaskScope !== scopeKey ||
      !generationTask ||
      terminalStatuses.has(generationTask.status)
    )
      return

    let cancelled = false
    let timer = 0
    let pollingNotice: GenerationNotice | null = null
    const loadTask = async () => {
      try {
        const token = getAccessToken()
        if (!token) return
        const response = await fetch(`${apiBaseUrl}/v1/generation/tasks/${generationTask.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!response.ok) throw new Error(await readApiError(response, '任务状态获取失败'))
        const data = (await response.json()) as { task: InlineGenerationTask }
        if (cancelled) return
        if (!data.task?.id || !data.task.status) throw new Error('任务响应不完整')
        setNotice((current) => (current === pollingNotice ? null : current))
        setGenerationTask(data.task)
        if (terminalStatuses.has(data.task.status) && pendingTaskId(scopeKey) === data.task.id)
          pendingTaskId(scopeKey, null)
        rememberCompletedTask(data.task)
        if (!terminalStatuses.has(data.task.status)) timer = window.setTimeout(loadTask, 3000)
      } catch (error) {
        if (cancelled) return
        pollingNotice = {
          kind: 'error',
          message: `${error instanceof Error ? error.message : '任务状态获取失败'}，正在重试查询`,
        }
        setNotice(pollingNotice)
        timer = window.setTimeout(loadTask, 3000)
      }
    }

    void loadTask()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [generationTask?.id, generationTask?.status, generationTaskScope, scopeKey, owner])

  const submit = useCallback(
    async ({
      productFiles,
      referenceFiles,
      confirmedQuote,
      modelFile,
      sceneFile,
      buildPayload,
      onAuthRequired,
      onSubmitted,
    }: SubmitParams) => {
      if (submittingRef.current) return
      const token = getAccessToken()
      if (!token) {
        onAuthRequired()
        return
      }

      const requestId = ++submissionId.current
      const isCurrent = () => requestId === submissionId.current && token === getAccessToken()
      submittingRef.current = true
      setIsSubmitting(true)
      setNotice(null)
      setGenerationTask(null)
      setGenerationTaskScope(scopeKey)
      try {
        // Reconcile an uncertain accepted request before creating another intent.
        const storageKey = pendingSubmissionKey(token, scopeKey)
        preparedSubmission.current ??= readPendingSubmission(storageKey)
        const prepared = preparedSubmission.current
        if (prepared?.sourceTaskId !== undefined) {
          setRecoveryRevision((value) => value + 1)
          return
        }
        let validatedInput: GenerationInput
        if (prepared) {
          validatedInput = prepared.input
        } else {
          const draftResult = generationInputSchema.safeParse(
            buildPayload(
              productFiles.map((_, index) => `pending-product-${index}`),
              referenceFiles.map((_, index) => `pending-reference-${index}`),
              {
                modelAssetId: modelFile ? 'pending-model' : undefined,
                sceneAssetId: sceneFile ? 'pending-scene' : undefined,
              },
            ),
          )
          if (!draftResult.success) {
            const firstIssue = draftResult.error.issues[0]
            throw new Error(firstIssue?.message ?? '请完成必填配置')
          }
          const modelId = draftResult.data.endpointId ?? ''
          if (!modelId) throw new Error('请选择可用的生图模型')
          const quotedPrice = confirmedQuote?.unitPriceMinor ?? displayedUnitPrice(modelId)
          const quote = await fetchGenerationQuote(modelId, draftResult.data.count ?? 1)
          if (
            (quotedPrice !== undefined && quote.unitPriceMinor !== quotedPrice) ||
            (confirmedQuote &&
              (quote.totalMinor !== confirmedQuote.totalMinor ||
                quote.quantity !== confirmedQuote.quantity ||
                quote.modelId !== confirmedQuote.modelId ||
                quote.creditName !== confirmedQuote.creditName))
          ) {
            refreshAccount()
            throw new Error('模型价格已变更，请确认最新费用后重新提交')
          }
          if (!quote.canAfford) {
            refreshAccount()
            throw new Error(`${quote.creditName}不足，请前往个人中心查看余额`)
          }
          const [productAssetIds, referenceAssetIds, modelAssetId, sceneAssetId] =
            await Promise.all([
              Promise.all(productFiles.map((file) => uploadAsset(file, token))),
              Promise.all(referenceFiles.map((file) => uploadAsset(file, token))),
              modelFile ? uploadAsset(modelFile, token) : undefined,
              sceneFile ? uploadAsset(sceneFile, token) : undefined,
            ])
          if (!isCurrent()) return
          const result = generationInputSchema.safeParse(
            buildPayload(productAssetIds, referenceAssetIds, { modelAssetId, sceneAssetId }),
          )

          if (!result.success) {
            const firstIssue = result.error.issues[0]
            throw new Error(firstIssue?.message ?? '请完成必填配置')
          }

          validatedInput = result.data
          preparedSubmission.current = {
            key: crypto.randomUUID(),
            input: validatedInput,
            expected: quote.unitPriceMinor,
          }
          persistSubmission(storageKey, preparedSubmission.current)
        }
        const intent = preparedSubmission.current!

        const response = await sendSubmission(intent, token)
        if (!isCurrent() && !response.ok) return
        if (response.status === 401) {
          onAuthRequired()
          return
        }
        if (!response.ok) {
          if (response.status < 500) {
            preparedSubmission.current = null
            persistSubmission(storageKey, null)
          }
          refreshAccount()
          throw new Error(
            await readApiError(response, '任务创建失败；再次提交会核对原任务，不重复扣费'),
          )
        }
        const data = (await response.json()) as { task: InlineGenerationTask; message: string }
        preparedSubmission.current = null
        persistSubmission(storageKey, null)
        refreshAccount()
        if (isCurrent() || !pendingTaskId(scopeKey)) pendingTaskId(scopeKey, data.task.id)
        if (!isCurrent()) return
        setGenerationTask(data.task)
        rememberCompletedTask(data.task)
        onSubmitted?.()
      } catch (error) {
        if (isCurrent()) {
          setNotice({
            kind: 'error',
            message: error instanceof Error ? error.message : '任务创建失败，请稍后重试',
          })
          if (preparedSubmission.current) setRecoveryRevision((value) => value + 1)
        }
      } finally {
        if (isCurrent()) {
          submittingRef.current = false
          setIsSubmitting(false)
        }
      }
    },
    [scopeKey, rememberCompletedTask],
  )

  const submitImageRedo: SubmitImageRedo = useCallback(
    async (sourceTaskId, input, confirmedQuote) => {
      if (submittingRef.current || isGenerating) throw new Error('请等待当前任务提交或生成完成')
      const token = getAccessToken()
      if (!token) throw new Error('请重新登录后重做图片')
      const storageKey = pendingSubmissionKey(token, scopeKey)
      if (preparedSubmission.current || readPendingSubmission(storageKey)) {
        setRecoveryRevision((value) => value + 1)
        throw new Error('正在核对上次提交，请稍候')
      }

      const requestId = ++submissionId.current
      const isCurrent = () => requestId === submissionId.current && token === getAccessToken()
      submittingRef.current = true
      setIsSubmitting(true)
      setNotice(null)
      let intent: GenerationSubmission | null = null
      try {
        const quote = await fetchGenerationQuote(confirmedQuote.modelId, 1)
        if (!isCurrent()) return
        if (
          quote.modelId !== confirmedQuote.modelId ||
          quote.unitPriceMinor !== confirmedQuote.unitPriceMinor ||
          quote.totalMinor !== confirmedQuote.totalMinor ||
          quote.creditName !== confirmedQuote.creditName ||
          quote.quantity !== 1
        ) {
          throw new Error('单张费用已变更，请确认最新费用后重新提交')
        }
        if (!quote.canAfford) throw new Error(`${quote.creditName}不足，请前往个人中心查看余额`)
        intent = { key: crypto.randomUUID(), sourceTaskId, input, expected: quote.unitPriceMinor }
        preparedSubmission.current = intent
        persistSubmission(storageKey, intent)
        const response = await sendSubmission(intent, token)
        if (!response.ok && response.status < 500) {
          if (isCurrent()) preparedSubmission.current = null
          persistSubmission(storageKey, null)
          intent = null
          throw new Error(await readApiError(response, '任务创建失败，请重试'))
        }
        if (!response.ok) throw new Error('任务提交结果待核对')
        const data = (await response.json()) as { task: InlineGenerationTask }
        if (!data.task?.id || !data.task.status) throw new Error('任务响应不完整')
        if (isCurrent() || !pendingTaskId(scopeKey)) pendingTaskId(scopeKey, data.task.id)
        persistSubmission(storageKey, null)
        if (!isCurrent()) return
        preparedSubmission.current = null
        setGenerationTaskScope(scopeKey)
        setGenerationTask(data.task)
        rememberCompletedTask(data.task)
        refreshAccount()
      } catch (error) {
        if (!isCurrent()) return
        if (!intent) {
          refreshAccount()
          throw error
        }
        setNotice({ kind: 'error', message: '连接中断，正在核对上次提交；恢复连接后会自动继续。' })
        setRecoveryRevision((value) => value + 1)
      } finally {
        if (isCurrent()) {
          submittingRef.current = false
          setIsSubmitting(false)
        }
      }
    },
    [isGenerating, rememberCompletedTask, scopeKey],
  )

  return {
    generationTask: resultOwner === owner ? generationTask : null,
    resultHistory: resultOwner === owner ? resultHistory : [],
    activeResultIndex,
    activeResult: resultOwner === owner ? activeResult : null,
    isSubmitting: resultOwner === owner && isSubmitting,
    isGenerating: resultOwner === owner && isGenerating,
    notice: resultOwner === owner ? notice : null,
    setNotice,
    setActiveResultIndex,
    submit,
    submitImageRedo,
    reset,
    removeResult,
  }
}
