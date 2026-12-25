import { apiBaseUrl, getAdminAccessToken, readApiError } from './api'
import type { AIEndpoint } from './ai-settings'
import { assertRequestScope } from './request-scope'

export interface ModelChannel {
  id?: string
  endpointId: string
  upstreamModelId: string
  enabled: boolean
  isActive: boolean
}
export type ImageQuality = 'auto' | 'low' | 'medium' | 'high'

export interface ModelCapabilities {
  referenceImages: boolean
  maskEditing?: boolean
  transparentBackground?: boolean
  upscale?: boolean
  quality?: ImageQuality
  aspectRatios: string[]
  resolutions: string[]
}
export const defaultModelCapabilities: ModelCapabilities = {
  referenceImages: true,
  maskEditing: false,
  transparentBackground: false,
  upscale: false,
  quality: 'auto',
  aspectRatios: ['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'],
  resolutions: ['1K', '2K', '4K'],
}

export interface AdminModel {
  id: string
  name: string
  usageHint?: string
  version: number
  channels: ModelChannel[]
  capabilities: ModelCapabilities
  priceMinor: number
  enabled: boolean
  isDefault: boolean
}

export interface AdminMember {
  environmentManaged?: boolean
  id: string
  username: string
  role: string
  status: string
  available: number
  held: number
}

export interface AdminOperations {
  creditName: string
  registrationEnabled: boolean
  signupGiftMinor: number
  checkinEnabled?: boolean
  checkinRewardMinor?: number
  checkinDailyBudgetMinor?: number
  announcementEnabled?: boolean
  announcementTitle?: string
  announcementContent?: string
  maxConcurrentTasks: number
  generationRequestsPerHour: number
  auxiliaryRequestsPerHour: number
  promptEnhanceCostMinor?: number
  platformAuxiliaryConcurrent?: number
  platformAuxiliaryPerDay?: number
  signupGiftDailyBudgetMinor?: number
  dailyCreditAlertMinor?: number
  accountStorageLimitBytes?: number
  registrationInviteRequired?: boolean
  registrationInviteConfigured?: boolean
  registrationInviteCode?: string
}

export interface ImageOutputDetail {
  contentPath?: string
  width: number
  height: number
  elapsedMs: number | null
  sizeBytes?: number
}

export interface ImageMeasurement extends ImageOutputDetail {
  id: string
  endpointId: string
  model: string
  aspectRatio: string
  resolution: string
  success: boolean
  errorMessage: string
  estimatedCostMicros: number | null
  actualCostMicros: number | null
  currency: string
  costNote: string
  createdAt: string
}

export type AdminTaskKind = 'image' | 'text'

export interface AdminTask {
  kind?: AdminTaskKind
  feature?: string
  requestedCount?: number
  aspectRatio?: string
  resolution?: string
  resultDetails?: ImageOutputDetail[]
  id: string
  username: string
  modelName: string
  status: string
  reserved: number
  charged: number
  refunded: number
  settled: boolean
  errorMessage: string
  createdAt: string
}

export interface AdminAudit {
  id: number
  actor: string
  action: string
  targetId: string
  detail: string
  createdAt: string
}

export interface AdminTrendDay {
  date: string
  submitted: number
  completed: number
  failed: number
  charged: number
}

export interface AdminOverviewData {
  users?: number
  activeTasks?: number
  todayTasks?: number
  todayFailed?: number
  todayCharged?: number
  available?: number
  held?: number
  dailyCreditAlertMinor?: number
  signupGiftToday?: number
  signupGiftDailyBudgetMinor?: number
  auxiliaryToday?: number
  auxiliaryDailyLimit?: number
  auxiliaryActive?: number
  auxiliaryConcurrentLimit?: number
  storageFullAccounts?: number
  storageBytes?: number
  taskTrend?: AdminTrendDay[]
}

export interface OperationalMonitoring {
  checkedAt: string
  queueWaitSeconds: number
  leaseGraceSeconds: number
  generationQueued: number
  reverseQueued: number
  generationOverdue: number
  reverseOverdue: number
  oldestGenerationWaitSeconds: number
  oldestReverseWaitSeconds: number
  expiredGenerationLeases: number
  expiredReverseRuns: number
  terminalReservations: number
  agedReservations: number
  heldMismatchAccounts: number
  storageFailures24h: number
  deletionRetryPending: number
  deletionRetryRepeated: number
  storageMonitoringDropped: number
  issues: Array<{
    kind: string
    id: string
    status: string
    ageSeconds: number
    heldMinor: number
    expectedHeldMinor: number
  }>
  storageFailures: Array<{
    id: string
    operation: string
    backend: string
    objectReference: string
    createdAt: string
  }>
}

export interface AdminPage {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface AdminTaskPage extends AdminPage {
  tasks: AdminTask[]
}
export interface AdminUserPage extends AdminPage {
  users: AdminMember[]
}
export interface AdminModelPage extends AdminPage {
  models: AdminModel[]
}
export interface AdminAuditPage extends AdminPage {
  audit: AdminAudit[]
}

/**
 * Build a saveable draft copy of a model.
 *
 * A copied primary binding must still point to an existing, enabled image
 * endpoint. Otherwise the server rejects the whole draft, so stale primary
 * bindings are deactivated (and deleted endpoint bindings dropped) instead of
 * being copied verbatim.
 */
export function duplicateAdminModel(
  model: AdminModel,
  endpoints: ReadonlyArray<Pick<AIEndpoint, 'id' | 'enabled' | 'purpose'>>,
): AdminModel {
  const imageEndpoints = new Map(
    endpoints
      .filter((endpoint) => endpoint.purpose === 'image')
      .map((endpoint) => [endpoint.id, endpoint]),
  )
  let primarySelected = false
  const channels = (model.channels ?? []).flatMap((channel) => {
    const endpoint = imageEndpoints.get(channel.endpointId)
    if (!endpoint) return []
    let isActive = channel.isActive && channel.enabled && endpoint.enabled
    if (isActive) {
      if (primarySelected) isActive = false
      else primarySelected = true
    }
    return [{ ...channel, isActive }]
  })
  return {
    ...model,
    id: '',
    version: 0,
    name: `${model.name}（副本）`.slice(0, 80),
    enabled: false,
    isDefault: false,
    capabilities: {
      ...model.capabilities,
      aspectRatios: [...(model.capabilities?.aspectRatios ?? ['1:1'])],
      resolutions: [...(model.capabilities?.resolutions ?? ['1K'])],
    },
    channels,
  }
}

export async function adminFetch(path: string, options: RequestInit = {}) {
  assertRequestScope(path)
  const token = getAdminAccessToken()
  if (!token) throw new Error('请先登录运营后台')
  const headers = new Headers(options.headers)
  headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${apiBaseUrl}/v1/admin/${path}`, {
    ...options,
    cache: 'no-store',
    headers,
  })
  if (response.status === 401 && getAdminAccessToken() === token) {
    window.localStorage.removeItem('istudio-admin-token')
    window.dispatchEvent(new Event('istudio-admin-refresh'))
  }
  if (!response.ok) throw new Error(await readApiError(response, '后台请求失败，请重试'))
  return response
}

export async function adminRequest<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await adminFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  return response.json() as Promise<T>
}
