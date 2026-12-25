'use client'
import { DialogActions } from '@/components/dialog-actions'
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/admin/ui/field'
import { Input } from '@/components/admin/ui/input'
import { Button } from '@/components/admin/ui/button'
import { Checkbox } from '@/components/admin/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/admin/ui/radio-group'
import { Textarea } from '@/components/admin/ui/textarea'

import Link from '@/routing/link'
import { useId, useRef, useState, type FormEvent } from 'react'
import { Check, LoaderCircle, RefreshCw, Save, Trash2, Zap } from 'lucide-react'
import {
  adminRequest,
  defaultModelCapabilities,
  type AdminModel as Model,
  type ImageQuality,
  type ModelCapabilities,
  type ModelChannel,
} from '@/lib/admin'
import { parseCredits } from '@/lib/credits'
import { ChannelMeasurements } from './channel-measurements'
import { useActionConfirmation } from '@/components/use-action-confirmation'
import { getAdminAccessToken } from '@/lib/api'
import type { ImageMeasurement } from '@/lib/admin'
import {
  imageProtocolLabels,
  publicModelPresets,
  upstreamModelSuggestions,
  type AIEndpoint,
  type AIProtocol,
  type PublicModelPreset,
} from '@/lib/ai-settings'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/select'
import styles from './model-editor.module.css'

const qualityOptions: Array<{ value: ImageQuality; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'low', label: '低（省成本）' },
  { value: 'medium', label: '中（均衡）' },
  { value: 'high', label: '高（旗舰画质）' },
]

const maxPriceMinor = 100000000

function sanitizeCapabilitiesForProtocol(
  capabilities: ModelCapabilities,
  protocol?: AIProtocol,
): ModelCapabilities {
  return {
    ...capabilities,
    maskEditing: false,
    transparentBackground:
      protocol === 'openai_images' || protocol === 'gemini_native'
        ? (capabilities.transparentBackground ?? false)
        : false,
    upscale: protocol === 'gemini_native' ? (capabilities.upscale ?? false) : false,
    quality: protocol === 'openai_images' ? capabilities.quality : undefined,
  }
}

type ChannelTest = {
  model: string
  success: boolean
  message: string
  measurement?: ImageMeasurement
}

export function AdminModelEditor({
  editing,
  endpoints,
  unit,
  price,
  busy,
  onChange,
  onPriceChange,
  onRefreshEndpoints,
  onClose,
  onSubmit,
}: {
  editing: Model
  endpoints: AIEndpoint[]
  unit: string
  price: string
  busy: boolean
  onChange: (value: Model) => void
  onPriceChange: (value: string) => void
  onRefreshEndpoints?: () => Promise<void> | void
  onClose: () => void
  onSubmit: (event: FormEvent) => void
}) {
  const { ask, confirmation } = useActionConfirmation(getAdminAccessToken)
  const editorRef = useRef<HTMLElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const formId = useId()
  const [submitted, setSubmitted] = useState(false)
  const [testResults, setTestResults] = useState<Record<string, ChannelTest>>({})
  const [testing, setTesting] = useState('')
  const [refreshingEndpoints, setRefreshingEndpoints] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [presetNotice, setPresetNotice] = useState('')
  const [testRatio, setTestRatio] = useState('1:1')
  const [testResolution, setTestResolution] = useState('1K')
  const [testTransparent, setTestTransparent] = useState(false)
  const [measurementRevision, setMeasurementRevision] = useState(0)
  const channels = editing.channels ?? []
  const capabilities = editing.capabilities ?? defaultModelCapabilities
  const testRatioOptions = capabilities.aspectRatios.length
    ? capabilities.aspectRatios
    : defaultModelCapabilities.aspectRatios
  const testResolutionOptions = capabilities.resolutions.length
    ? capabilities.resolutions
    : defaultModelCapabilities.resolutions
  const effectiveTestRatio = testRatioOptions.includes(testRatio)
    ? testRatio
    : (testRatioOptions[0] ?? '1:1')
  const effectiveTestResolution = testResolutionOptions.includes(testResolution)
    ? testResolution
    : (testResolutionOptions[0] ?? '1K')
  const originalPrimary = useRef(channels.find((channel) => channel.isActive)?.endpointId)
  const primary = channels.find((channel) => channel.isActive)
  const primaryEndpoint = endpoints.find((endpoint) => endpoint.id === primary?.endpointId)
  const primaryChanged = primary?.endpointId !== originalPrimary.current
  const supportsMaskProtocol =
    primaryEndpoint?.protocol === 'openai_images' || primaryEndpoint?.protocol === 'gemini_native'
  const supportsTransparentProtocol =
    primaryEndpoint?.protocol === 'openai_images' || primaryEndpoint?.protocol === 'gemini_native'
  const supportsUpscaleProtocol = primaryEndpoint?.protocol === 'gemini_native'
  const supportsQualityProtocol = primaryEndpoint?.protocol === 'openai_images'
  const availableEndpoints = endpoints.filter(
    (endpoint) => !channels.some((channel) => channel.endpointId === endpoint.id),
  )
  const locked = busy || !!testing
  const parsedPrice = parseCredits(price)
  const priceInvalid = parsedPrice === null || parsedPrice < 0 || parsedPrice > maxPriceMinor
  const errors: string[] = []
  if (!editing.name.trim()) errors.push('填写前台显示名称。')
  if (priceInvalid)
    errors.push(`每张消耗${unit}需为 0 到 100 万之间的数字，最多保留两位小数。`)
  if (channels.some((channel) => !channel.upstreamModelId.trim()))
    errors.push('为每个绑定填写真实的上游模型 ID。')
  if (editing.enabled && (!primary || !primary.enabled || !primaryEndpoint?.enabled))
    errors.push('上架前请选择已启用的主渠道；也可以先取消上架，保存为草稿。')
  if (!capabilities.aspectRatios.length || !capabilities.resolutions.length)
    errors.push('至少保留一个画面比例和一个分辨率。')

  function applyPreset(preset: PublicModelPreset) {
    const matchedEndpoint = endpoints.find(
      (endpoint) => endpoint.protocol === preset.protocol && endpoint.enabled,
    )
    let nextChannels = channels
    if (matchedEndpoint) {
      const existingIndex = channels.findIndex((item) => item.endpointId === matchedEndpoint.id)
      if (existingIndex >= 0) {
        nextChannels = channels.map((item, i) => ({
          ...item,
          upstreamModelId: i === existingIndex ? preset.upstreamModelId : item.upstreamModelId,
          enabled: i === existingIndex ? true : item.enabled,
          isActive: i === existingIndex,
        }))
      } else {
        nextChannels = [
          ...channels.map((item) => ({ ...item, isActive: false })),
          {
            endpointId: matchedEndpoint.id,
            upstreamModelId: preset.upstreamModelId,
            enabled: true,
            isActive: true,
          },
        ]
      }
      setPresetNotice('')
    } else {
      setPresetNotice(
        `已填充「${preset.name}」参数，但未检测到已启用的${imageProtocolLabels[preset.protocol]}渠道，请先配置或手动绑定。`,
      )
    }
    onChange({
      ...editing,
      name: preset.name,
      usageHint: preset.usageHint,
      capabilities: {
        ...preset.capabilities,
        aspectRatios: [...preset.capabilities.aspectRatios],
        resolutions: [...preset.capabilities.resolutions],
      },
      channels: nextChannels,
    })
  }

  function changeChannel(index: number, patch: Partial<ModelChannel>) {
    const target = channels[index]
    const deactivatedActive =
      Boolean(target?.isActive) && (patch.enabled === false || patch.isActive === false)
    const upstreamChanged =
      Boolean(target?.isActive) &&
      Object.hasOwn(patch, 'upstreamModelId') &&
      patch.upstreamModelId !== target?.upstreamModelId
    // Verified capabilities belong to a specific upstream model; any switch or
    // deactivation of the active binding requires explicit re-verification.
    const resetVerifiedCapabilities = deactivatedActive || upstreamChanged
    onChange({
      ...editing,
      capabilities: resetVerifiedCapabilities
        ? sanitizeCapabilitiesForProtocol(capabilities, undefined)
        : capabilities,
      channels: channels.map((channel, i) => (i === index ? { ...channel, ...patch } : channel)),
    })
  }
  function submit(event: FormEvent) {
    if (locked) {
      event.preventDefault()
      return
    }
    if (errors.length) {
      event.preventDefault()
      setSubmitted(true)
      requestAnimationFrame(() => errorRef.current?.focus())
      return
    }
    onSubmit(event)
  }
  async function testChannel(channel: ModelChannel) {
    if (locked) return
    const endpoint = endpoints.find((item) => item.id === channel.endpointId)
    const channelSupportsTransparent =
      endpoint?.protocol === 'openai_images' || endpoint?.protocol === 'gemini_native'
    const useTransparent = Boolean(testTransparent && capabilities.transparentBackground && channelSupportsTransparent)
    const quality =
      endpoint?.protocol === 'openai_images' && capabilities.quality && capabilities.quality !== 'auto'
        ? capabilities.quality
        : undefined
    if (
      !(await ask({
        title: '确认真实生图测试',
        description: `将使用 ${channel.upstreamModelId}，按 ${effectiveTestRatio} / ${effectiveTestResolution}${useTransparent ? ' / 透明底' : ''} 生成 1 张测试图。`,
        detail: '这会调用真实上游接口，可能产生 API 费用。取消不会发起请求。',
        confirmLabel: '生成 1 张测试图',
        intent: 'warning',
      }))
    )
      return
    const model = channel.upstreamModelId.trim()
    setTesting(channel.endpointId)
    try {
      const result = await adminRequest<{
        success: boolean
        message: string
        measurement?: ImageMeasurement
      }>(`ai-endpoints/${channel.endpointId}/test`, 'POST', {
        mode: 'generate',
        confirmCost: true,
        upstreamModelId: model,
        aspectRatio: effectiveTestRatio,
        resolution: effectiveTestResolution,
        ...(useTransparent ? { background: 'transparent' } : {}),
        ...(quality ? { quality } : {}),
      })
      setTestResults((previous) => ({ ...previous, [channel.endpointId]: { ...result, model } }))
      setMeasurementRevision((previous) => previous + 1)
    } catch (error) {
      setTestResults((previous) => ({
        ...previous,
        [channel.endpointId]: {
          model,
          success: false,
          message: error instanceof Error ? error.message : '测试失败，请检查渠道配置后重试。',
        },
      }))
    } finally {
      setTesting('')
    }
  }

  return (
    <section
      ref={editorRef}
      className={`ops-card ops-editor model-channel-editor ${styles.editor}`}
      aria-label="编辑前台模型"
    >
      <form onSubmit={submit}>
        {submitted && errors.length > 0 && (
          <div ref={errorRef} tabIndex={-1} role="alert" className="model-validation">
            <strong>保存前还需要完成</strong>
            <ul>
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        )}
        {!editing.id && (
          <div className={styles.presets}>
            <span className={styles.presetsLabel}>快速填充主流模型预设</span>
            <div className={styles.presetsList}>
              {publicModelPresets.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={locked}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
            <small className="model-editor-hint">
              自动填充名称、推荐能力与使用建议；若已启用对应协议的生图渠道，将自动绑定主渠道和上游模型 ID。
            </small>
            {presetNotice && (
              <p className={styles.presetNotice} role="status">
                {presetNotice}
                <Link href="/admin/settings?tab=image" target="_blank" rel="noopener noreferrer">
                  前往渠道配置
                </Link>
              </p>
            )}
          </div>
        )}
        <FieldGroup className="ops-form-grid">
          <Field>
            <FieldLabel className="settings-field">
              <span>前台显示名称</span>
              <Input
                required
                maxLength={80}
                value={editing.name}
                disabled={locked}
                onChange={(event) => onChange({ ...editing, name: event.target.value })}
                placeholder="例如：GPT-Image 2.5 / Nano Banana 3"
              />
            </FieldLabel>
          </Field>
          <Field>
            <FieldLabel className="settings-field">
              <span>每张消耗{unit}</span>
              <Input
                required
                inputMode="decimal"
                disabled={locked}
                value={price}
                aria-invalid={submitted && priceInvalid}
                onChange={(event) => onPriceChange(event.target.value)}
              />
              <small>支持两位小数；0 表示免费模型</small>
            </FieldLabel>
          </Field>
        </FieldGroup>
        <Field className="settings-field">
          <FieldLabel htmlFor={`${formId}-usage-hint`}>使用建议（可选）</FieldLabel>
          <Textarea
            id={`${formId}-usage-hint`}
            aria-describedby={`${formId}-usage-help`}
            rows={3}
            maxLength={200}
            value={editing.usageHint ?? ''}
            disabled={locked}
            onChange={(event) => onChange({ ...editing, usageHint: event.target.value })}
            placeholder="根据实测填写适用场景，例如：适合商品场景与背景创作…"
          />
          <small id={`${formId}-usage-help`}>
            在前台模型选择区域展示，最多 200 字；留空不展示，不填写未经验证的效果或速度承诺。
          </small>
        </Field>
        <div className={styles.checks} role="group" aria-label="前台发布状态">
          <label>
            <Checkbox
              disabled={locked}
              checked={editing.enabled}
              onCheckedChange={(checked) =>
                onChange({
                  ...editing,
                  enabled: checked === true,
                  isDefault: checked === true && editing.isDefault,
                })
              }
            />
            上架到前台
          </label>
          <label>
            <Checkbox
              disabled={locked || !editing.enabled}
              checked={editing.isDefault}
              onCheckedChange={(checked) => onChange({ ...editing, isDefault: checked === true })}
            />
            默认模型
          </label>
          {!editing.enabled && <span className="model-draft-note">保存为草稿，前台暂不可见</span>}
        </div>

        <FieldSet disabled={locked} className="model-editor-section">
          <FieldLegend>渠道与主渠道</FieldLegend>
          <FieldGroup className={`ops-form-grid ${styles.testFields}`}>
            <Field>
              <FieldLabel className="settings-field">
                <span>测试画面比例</span>
                <Select value={effectiveTestRatio} onValueChange={setTestRatio} disabled={locked}>
                  <SelectTrigger aria-label="测试画面比例">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent portalContainer={editorRef.current}>
                    <SelectGroup>
                      {testRatioOptions.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FieldLabel>
            </Field>
            <Field>
              <FieldLabel className="settings-field">
                <span>测试请求档位</span>
                <Select value={effectiveTestResolution} onValueChange={setTestResolution} disabled={locked}>
                  <SelectTrigger aria-label="测试请求档位">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent portalContainer={editorRef.current}>
                    <SelectGroup>
                      {testResolutionOptions.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FieldLabel>
            </Field>
          </FieldGroup>
          {supportsTransparentProtocol && capabilities.transparentBackground && (
            <label className={styles.testExtraToggle}>
              <Checkbox
                checked={testTransparent}
                disabled={locked}
                onCheckedChange={(checked) => setTestTransparent(checked === true)}
              />
              测试时请求透明背景（RGBA 透明底）
            </label>
          )}
          <p className="model-editor-hint">
            每次测试只请求一张。高档位可能增加供应商费用；实际输出像素会独立记录，不进行本地放大。
          </p>
          <div
            className="model-primary-summary"
            data-ready={!!primary?.enabled && !!primaryEndpoint?.enabled}
          >
            <div>
              <span>{primaryChanged && primary ? '保存后使用' : '当前主渠道'}</span>
              <strong>{primaryEndpoint?.name ?? '尚未选择'}</strong>
            </div>
            <p>
              {primary
                ? '切换保存后仅影响新任务，已创建任务继续使用原渠道。'
                : '添加渠道、填写上游模型 ID，再选择一个主渠道。备用渠道只供手动切换。'}
            </p>
          </div>
          <div className="model-channel-list">
            {!channels.length && (
              <div className="model-channels-empty">
                <strong>还没有绑定渠道</strong>
                <p>从下方选择已配置的生图渠道，同一模型可绑定多个渠道。</p>
              </div>
            )}
            <RadioGroup
              value={primary?.endpointId ?? ''}
              onValueChange={(endpointId) => {
                if (!endpointId) return
                // Switching the active binding switches the upstream model, so
                // protocol-verified capabilities must be confirmed again.
                onChange({
                  ...editing,
                  capabilities: sanitizeCapabilitiesForProtocol(capabilities, undefined),
                  channels: channels.map((item) => ({
                    ...item,
                    isActive: item.endpointId === endpointId,
                  })),
                })
              }}
            >
              {channels.map((channel, index) => {
                const endpoint = endpoints.find((item) => item.id === channel.endpointId)
                const suggestions = endpoint
                  ? (upstreamModelSuggestions[endpoint.protocol] ?? [])
                  : []
                const suggestionListId = `${formId}-upstream-suggestions-${index}`
                const result = testResults[channel.endpointId]
                const showResult = result?.model === channel.upstreamModelId.trim()
                const stateLabel = channel.isActive
                  ? primaryChanged
                    ? '保存后使用'
                    : '当前使用'
                  : !channel.enabled
                    ? '绑定已停用'
                    : '备用渠道'
                return (
                  <div
                    key={channel.endpointId}
                    className="model-channel-card"
                    data-active={channel.isActive}
                  >
                    <div className="model-channel-card-heading">
                      <div>
                        <strong>{endpoint?.name ?? '渠道已删除'}</strong>
                        <span>
                          {endpoint ? imageProtocolLabels[endpoint.protocol] : '请移除此绑定'}
                          {endpoint && !endpoint.enabled && ' · 渠道已停用'}
                        </span>
                      </div>
                      <span className="model-channel-state">
                        {channel.isActive && <Check size={13} aria-hidden="true" />}
                        {stateLabel}
                      </span>
                    </div>
                    <Field>
                      <FieldLabel className="settings-field" htmlFor={`${formId}-upstream-${index}`}>
                        <span>上游模型 ID</span>
                        <Input
                          id={`${formId}-upstream-${index}`}
                          list={suggestions.length ? suggestionListId : undefined}
                          required
                          maxLength={200}
                          value={channel.upstreamModelId}
                          placeholder="填写或选择此渠道实际支持的模型 ID"
                          aria-invalid={submitted && !channel.upstreamModelId.trim()}
                          onChange={(event) =>
                            changeChannel(index, { upstreamModelId: event.target.value })
                          }
                        />
                        {suggestions.length > 0 && (
                          <datalist id={suggestionListId}>
                            {suggestions.map((suggestion) => (
                              <option key={suggestion} value={suggestion} />
                            ))}
                          </datalist>
                        )}
                      </FieldLabel>
                    </Field>
                    <div className="model-channel-card-controls">
                      <div className={styles.checks} role="group" aria-label="绑定状态">
                        <label>
                          <RadioGroupItem
                            value={channel.endpointId}
                            disabled={!channel.enabled || !endpoint?.enabled}
                          />
                          {channel.isActive ? '已选为主渠道' : '设为主渠道'}
                        </label>
                        <label>
                          <Checkbox
                            checked={channel.enabled}
                            onCheckedChange={(checked) =>
                              changeChannel(index, {
                                enabled: checked === true,
                                isActive: checked === true && channel.isActive,
                              })
                            }
                          />
                          启用绑定
                        </label>
                      </div>
                      <div className="model-channel-card-actions">
                        <Button
                          variant="outline"
                          type="button"
                          disabled={!endpoint?.enabled || !channel.upstreamModelId.trim()}
                          onClick={() => void testChannel(channel)}
                        >
                          {testing === channel.endpointId ? (
                            <LoaderCircle
                              data-icon="inline-start"
                              className="settings-spinner"
                              aria-hidden="true"
                            />
                          ) : (
                            <Zap data-icon="inline-start" aria-hidden="true" />
                          )}
                          {testing === channel.endpointId
                            ? '正在生成测试图…'
                            : '真实生图测试（可能收费）'}
                        </Button>
                        <Button
                          variant="outline"
                          type="button"
                          className="settings-command model-channel-remove"
                          aria-label={`删除绑定 ${endpoint?.name ?? ''}`}
                          onClick={() =>
                            onChange({
                              ...editing,
                              capabilities: channel.isActive
                                ? sanitizeCapabilitiesForProtocol(capabilities, undefined)
                                : capabilities,
                              channels: channels.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <Trash2 data-icon="inline-start" aria-hidden="true" />
                          删除绑定
                        </Button>
                      </div>
                    </div>
                    {showResult && (
                      <p
                        className="model-channel-test"
                        data-success={result.success}
                        role={result.success ? 'status' : 'alert'}
                      >
                        <strong>{result.success ? '测试通过' : '测试失败'}</strong>
                        <span>{result.message}</span>
                        {result.measurement && (
                          <span>
                            请求 {result.measurement.aspectRatio} / {result.measurement.resolution}
                            ；实际 {result.measurement.width} × {result.measurement.height} px ·{' '}
                            {(result.measurement.elapsedMs ?? 0) / 1000} 秒。供应商费用待账单核对。
                          </span>
                        )}
                      </p>
                    )}
                    <ChannelMeasurements
                      key={`${channel.endpointId}:${channel.upstreamModelId}`}
                      endpointId={channel.endpointId}
                      model={channel.upstreamModelId.trim()}
                      revision={measurementRevision}
                    />
                  </div>
                )
              })}
            </RadioGroup>
          </div>
          <div className={styles.addChannelRow}>
            <Field>
              <FieldLabel className="settings-field model-channel-add">
                <span>添加渠道</span>
                <Select
                  value=""
                  disabled={locked || !availableEndpoints.length}
                  onValueChange={(endpointId) =>
                    onChange({
                      ...editing,
                      channels: [
                        ...channels,
                        { endpointId, upstreamModelId: '', enabled: true, isActive: false },
                      ],
                    })
                  }
                >
                  <SelectTrigger aria-label="添加渠道">
                    <SelectValue
                      placeholder={
                        availableEndpoints.length
                          ? '选择尚未绑定的渠道'
                          : endpoints.length
                            ? '全部渠道已绑定'
                            : '请先配置生图渠道'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent portalContainer={editorRef.current}>
                    <SelectGroup>
                      {availableEndpoints.map((endpoint) => (
                        <SelectItem key={endpoint.id} value={endpoint.id}>
                          {endpoint.name}
                          {!endpoint.enabled && '（已停用）'}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FieldLabel>
            </Field>
            {onRefreshEndpoints && (
              <Button
                type="button"
                variant="outline"
                disabled={locked || refreshingEndpoints}
                onClick={async () => {
                  setRefreshingEndpoints(true)
                  setRefreshError('')
                  try {
                    await onRefreshEndpoints()
                  } catch (error) {
                    setRefreshError(
                      error instanceof Error && error.message
                        ? error.message
                        : '渠道刷新失败，请重试',
                    )
                  } finally {
                    setRefreshingEndpoints(false)
                  }
                }}
              >
                <RefreshCw
                  data-icon="inline-start"
                  className={refreshingEndpoints ? 'settings-spinner' : undefined}
                  aria-hidden="true"
                />
                {refreshingEndpoints ? '正在刷新…' : '刷新渠道'}
              </Button>
            )}
          </div>
          {refreshError && (
            <p className="settings-error" role="alert">
              {refreshError}
            </p>
          )}
          <p className="model-editor-hint">
            需要新渠道？
            <Link href="/admin/settings?tab=image" target="_blank" rel="noopener noreferrer">
              打开渠道配置（新标签页）
            </Link>
            ，保存后点击右侧「刷新渠道」即可直接选用。
          </p>
          {editing.enabled && (!primary || !primary.enabled || !primaryEndpoint?.enabled) && (
            <p className="model-channel-warning" role="status">
              上架前请选择已启用的主渠道。移除主绑定时，也可以先取消上架。
            </p>
          )}
        </FieldSet>

        <FieldSet disabled={locked} className="model-editor-section model-capabilities">
          <FieldLegend>生成能力</FieldLegend>
          <p className="model-editor-hint">
            按实际模型支持范围配置；切换渠道后，也请确认这些参数仍可用。
          </p>
          <div className={styles.capabilityChecks}>
            <label className="model-reference-toggle">
              <Checkbox
                checked={capabilities.referenceImages}
                onCheckedChange={(checked) =>
                  onChange({
                    ...editing,
                    capabilities: {
                      ...capabilities,
                      referenceImages: checked === true,
                      maskEditing: checked === true ? capabilities.maskEditing : false,
                      upscale: checked === true ? capabilities.upscale : false,
                    },
                  })
                }
              />
              支持参考图
            </label>
            <label className="model-reference-toggle">
              <Checkbox
                checked={capabilities.maskEditing ?? false}
                disabled={!capabilities.referenceImages || !supportsMaskProtocol}
                onCheckedChange={(checked) =>
                  onChange({
                    ...editing,
                    capabilities: { ...capabilities, maskEditing: checked === true },
                  })
                }
              />
              支持局部修改（已验证遮罩编辑）
            </label>
            <label className="model-reference-toggle">
              <Checkbox
                checked={capabilities.transparentBackground ?? false}
                disabled={!supportsTransparentProtocol}
                onCheckedChange={(checked) =>
                  onChange({
                    ...editing,
                    capabilities: { ...capabilities, transparentBackground: checked === true },
                  })
                }
              />
              支持透明背景（RGBA 透明底）
            </label>
            {supportsUpscaleProtocol && (
              <label className="model-reference-toggle">
                <Checkbox
                  checked={capabilities.upscale ?? false}
                  disabled={!capabilities.referenceImages}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...editing,
                      capabilities: { ...capabilities, upscale: checked === true },
                    })
                  }
                />
                支持原生高清放大（Upscale）
              </label>
            )}
          </div>
          <p className="model-editor-hint">
            局部修改支持 OpenAI Images 与 Gemini 原生渠道（如 Nano Banana 3），请验证主渠道后再开启；原生高清放大仅 Gemini 原生支持（如 Nano Banana 3）。
          </p>
          {supportsQualityProtocol && (
            <div className="model-capability-row">
              <span>默认画质档位</span>
              <div
                className={styles.qualityOptions}
                role="radiogroup"
                aria-label="默认画质档位"
              >
                {qualityOptions.map((option) => {
                  const active = (capabilities.quality ?? 'auto') === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={styles.qualityPill}
                      data-checked={active}
                      disabled={locked}
                      onClick={() =>
                        onChange({
                          ...editing,
                          capabilities: {
                            ...capabilities,
                            quality: option.value === 'auto' ? undefined : option.value,
                          },
                        })
                      }
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {(['aspectRatios', 'resolutions'] as const).map((field) => (
            <div key={field} className="model-capability-row">
              <span>{field === 'aspectRatios' ? '画面比例' : '分辨率'}</span>
              <div className="model-capability-options">
                {defaultModelCapabilities[field].map((value) => (
                  <label key={value} data-checked={capabilities[field].includes(value)}>
                    <Checkbox
                      checked={capabilities[field].includes(value)}
                      onCheckedChange={(checked) =>
                        onChange({
                          ...editing,
                          capabilities: {
                            ...capabilities,
                            [field]: checked === true
                              ? [...capabilities[field], value]
                              : capabilities[field].filter((item) => item !== value),
                          },
                        })
                      }
                    />
                    {value}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </FieldSet>
        <DialogActions sticky className="settings-form-actions model-editor-footer">
          {testing && (
            <span className={styles.testingNote} role="status">
              正在进行生图测试…
            </span>
          )}
          <Button variant="outline" type="button" disabled={locked} onClick={onClose}>
            取消
          </Button>
          <Button disabled={locked}>
            {busy ? (
              <LoaderCircle
                data-icon="inline-start"
                className="settings-spinner"
                aria-hidden="true"
              />
            ) : (
              <Save data-icon="inline-start" aria-hidden="true" />
            )}
            {busy ? '保存中…' : '保存模型'}
          </Button>
        </DialogActions>
      </form>
      {confirmation}
    </section>
  )
}
