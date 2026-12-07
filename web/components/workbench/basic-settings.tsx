'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import type { CommerceTaskType } from '@/lib/contracts'
import type { PublicImageModel } from '@/lib/generation-models'
import { GenerationSettings } from './image-parameters'
import { ProductPlatformSelector } from './product-platform-selector'
import {
  languageOptions,
  styleOptions,
  type GeneralStyle,
  type ModuleMode,
  type ReferenceStrength,
  type WorkbenchMode,
} from './shared'

interface BasicSettingsProps {
  mode: WorkbenchMode
  task: CommerceTaskType
  moduleMode: ModuleMode
  aspectRatio: string
  resolution: string
  expectedCount: number
  imageEndpoints: PublicImageModel[]
  modelsLoading?: boolean
  modelsError?: string
  onReloadModels?: () => void
  endpointId: string
  onSetEndpoint: (id: string) => void
  onSetResolution: (resolution: string) => void
  onSetCount: (count: number) => void
  platform: string
  onSetPlatform: (platform: string) => void
  outputLanguage: string
  onSetOutputLanguage: (language: string) => void
  onSetAspectRatio: (ratio: string) => void
  style: GeneralStyle
  referenceStrength: ReferenceStrength
  onSetStyle: (style: GeneralStyle) => void
  onSetReferenceStrength: (strength: ReferenceStrength) => void
}

export function BasicSettings({
  mode,
  task,
  moduleMode,
  aspectRatio,
  resolution,
  expectedCount,
  imageEndpoints,
  endpointId,
  onSetEndpoint,
  onSetResolution,
  onSetCount,
  platform,
  onSetPlatform,
  outputLanguage,
  onSetOutputLanguage,
  onSetAspectRatio,
  style,
  referenceStrength,
  onSetStyle,
  onSetReferenceStrength,
  modelsLoading,
  modelsError,
  onReloadModels,
}: BasicSettingsProps) {
  const isGeneral = mode === 'general'
  const usesModules = task === 'product-main' || task === 'detail-page'
  const quantitySource = usesModules
    ? moduleMode === 'custom'
      ? '图种合计'
      : '智能选择'
    : '固定张数'

  return (
    <GenerationSettings
      key={isGeneral ? mode : task}
      imageEndpoints={imageEndpoints}
      endpointId={endpointId}
      onSetEndpoint={onSetEndpoint}
      modelsLoading={modelsLoading}
      modelsError={modelsError}
      onReloadModels={onReloadModels}
      aspectRatio={aspectRatio}
      resolution={resolution}
      onSetAspectRatio={onSetAspectRatio}
      onSetResolution={onSetResolution}
      quantity={
        isGeneral
          ? { value: expectedCount, onChange: onSetCount }
          : { value: expectedCount, source: quantitySource }
      }
    >
      {isGeneral ? (
        <>
          <label className="settings-field">
            <span>创作风格</span>
            <Select value={style} onValueChange={(value) => onSetStyle(value as GeneralStyle)}>
              <SelectTrigger aria-label="创作风格">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {styleOptions.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="settings-field">
            <span>参考强度</span>
            <Select
              value={referenceStrength}
              onValueChange={(value) => onSetReferenceStrength(value as ReferenceStrength)}
            >
              <SelectTrigger aria-label="参考强度">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="low">低</SelectItem>
                <SelectItem value="medium">中</SelectItem>
                <SelectItem value="high">高</SelectItem>
              </SelectContent>
            </Select>
          </label>
        </>
      ) : (
        <>
          <ProductPlatformSelector value={platform} onChange={onSetPlatform} />
          {task !== 'product-retouch' && (
            <label className="settings-field">
              <span>目标语言</span>
              <Select value={outputLanguage} onValueChange={onSetOutputLanguage}>
                <SelectTrigger aria-label="目标语言">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {languageOptions.map(([value, label]) => (
                    <SelectItem key={value} value={value} title={label}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          )}
        </>
      )}
    </GenerationSettings>
  )
}
