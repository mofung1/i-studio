'use client'

import { ChevronDown, ChevronUp, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import type { PublicImageModel } from '@/lib/generation-models'
import { generalCountOptions, ratioOptions, resolutionOptions } from './shared'

interface GenerationSettingsProps {
  imageEndpoints: PublicImageModel[]
  endpointId: string
  onSetEndpoint: (id: string) => void
  modelsLoading?: boolean
  modelsError?: string
  onReloadModels?: () => void
  aspectRatio: string
  resolution: string
  onSetAspectRatio: (value: string) => void
  onSetResolution: (value: string) => void
  quantity: { value: number; onChange: (value: number) => void } | { value: number; source: string }
  compactPopover?: boolean
  children: ReactNode
}

export function GenerationSettings({
  imageEndpoints,
  endpointId,
  onSetEndpoint,
  modelsLoading = false,
  modelsError,
  onReloadModels,
  aspectRatio,
  resolution,
  onSetAspectRatio,
  onSetResolution,
  quantity,
  compactPopover = false,
  children,
}: GenerationSettingsProps) {
  const popoverId = useId()
  const popoverWrapRef = useRef<HTMLDetailsElement>(null)
  const [paramsOpen, setParamsOpen] = useState(false)

  useEffect(() => {
    if (!compactPopover || !paramsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (
        !popoverWrapRef.current?.contains(target) &&
        !target.closest('[role="listbox"], [data-radix-popper-content-wrapper], [data-slot="select-content"]')
      ) {
        if (popoverWrapRef.current) popoverWrapRef.current.open = false
        setParamsOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (popoverWrapRef.current) popoverWrapRef.current.open = false
        setParamsOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [compactPopover, paramsOpen])
  const model = imageEndpoints.find((endpoint) => endpoint.id === endpointId)
  const capabilities = model?.capabilities
  const modelPlaceholder = modelsLoading
    ? '正在读取模型…'
    : imageEndpoints.length
      ? '请选择模型'
      : '暂无可用模型'

  const outputFields = (
    <div className="generation-output-fields">
      <label className="settings-field">
        <span>尺寸比例</span>
        <Select value={aspectRatio} onValueChange={onSetAspectRatio}>
          <SelectTrigger aria-label="尺寸比例">
            <SelectValue>{aspectRatio}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {ratioOptions
              .filter(([value]) => !capabilities || capabilities.aspectRatios.includes(value))
              .map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </label>
      <label className="settings-field">
        <span>清晰度</span>
        <Select value={resolution} onValueChange={onSetResolution}>
          <SelectTrigger aria-label="清晰度">
            <SelectValue>{resolution}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {resolutionOptions
              .filter(([value]) => !capabilities || capabilities.resolutions.includes(value))
              .map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </label>
      {'onChange' in quantity ? (
        <label className="settings-field">
          <span>生成数量</span>
          <Select
            value={String(quantity.value)}
            onValueChange={(value) => quantity.onChange(Number(value))}
          >
            <SelectTrigger aria-label="生成数量">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {generalCountOptions.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      ) : (
        <dl className="settings-field">
          <dt>生成数量</dt>
          <dd className="generation-quantity">
            <span>{quantity.value} 张</span>
            <small>{quantity.source}</small>
          </dd>
        </dl>
      )}
    </div>
  )

  return (
    <section className="generation-settings" aria-label="生成参数">
      <label className="settings-field">
        <span>生成模型</span>
        <Select
          value={model?.id ?? ''}
          onValueChange={onSetEndpoint}
          disabled={modelsLoading || !imageEndpoints.length}
        >
          <SelectTrigger
            className="generation-model-select"
            aria-label="生成模型"
            title={model?.name ?? modelPlaceholder}
          >
            <Sparkles size={14} aria-hidden="true" />
            <SelectValue placeholder={modelPlaceholder}>{model?.name}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {imageEndpoints.map((endpoint) => (
              <SelectItem key={endpoint.id} value={endpoint.id} title={endpoint.name}>
                {endpoint.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      {!modelsLoading && (modelsError || (!imageEndpoints.length && onReloadModels)) && (
        <div className="model-availability-note">
          <span role={modelsError ? 'alert' : 'status'}>
            {modelsError || '暂无可用生图模型，请联系网站管理员启用。'}
          </span>
          {onReloadModels && (
            <button
              type="button"
              className="studio-secondary"
              aria-label="重新加载模型列表"
              onClick={onReloadModels}
            >
              <RefreshCw size={14} aria-hidden="true" />
              重新加载
            </button>
          )}
        </div>
      )}
      {compactPopover ? (
        <details
          ref={popoverWrapRef}
          className="generation-params-popover-wrap"
          onToggle={(event) => setParamsOpen(event.currentTarget.open)}
        >
          <summary className="generation-params-trigger" aria-controls={popoverId}>
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>创作参数</span>
            <span className="generation-params-dot" aria-hidden="true">
              ·
            </span>
            <span className="generation-params-summary">
              {aspectRatio} · {resolution} · {quantity.value} 张
            </span>
            {paramsOpen ? (
              <ChevronDown size={13} aria-hidden="true" />
            ) : (
              <ChevronUp size={13} aria-hidden="true" />
            )}
          </summary>
          <div id={popoverId} className="generation-params-popover">
            {outputFields}
            <div className="generation-advanced-fields">{children}</div>
          </div>
        </details>
      ) : (
        <>
          {outputFields}
          <details className="generation-advanced-settings">
            <summary>
              更多参数
              <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <div className="generation-advanced-fields">{children}</div>
          </details>
        </>
      )}
    </section>
  )
}
