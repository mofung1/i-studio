'use client'

import { isStoredImage, type CreationImage } from '@/lib/creation-images'

import { X } from 'lucide-react'
import { Fragment, memo, useRef, useState, type ReactNode } from 'react'
import { CreatorPanel } from './creator-panel'

import type { GenerationModel } from '@/lib/contracts'
import { formatCredits, type GenerationQuote } from '@/lib/credits'
import type { CreationExample } from '@/lib/creation-examples'
import { modelCompatibilityIssue, type PublicImageModel } from '@/lib/generation-models'
import { ModelCompatibilityNotice } from './model-compatibility-notice'

import type { CommerceTaskType, ImageBackground, ImageQuality, ImageTask } from '@/lib/contracts'

import { enhancePrompt, formatPrompt } from '@/lib/api'
import { downscaleImageFiles } from '@/lib/image-file'

import { AdvancedSettings } from './advanced-settings'
import { BasicSettings } from './basic-settings'
import { GenerateBar } from './generate-bar'
import type { CreditHelpNavigation } from '../generation-cost'
import { PromptEditor } from './prompt-editor'
import { ReferenceUploader } from './reference-uploader'
import {
  detailModules,
  moduleLabel,
  optionLabel,
  productMainModules,
  referenceLimit,
  modelOptions,
  type GeneralStyle,
  type ModuleMode,
  type ReferenceStrength,
  type WorkbenchMode,
  type ConfigSide,
} from './shared'
import type { GenerationNotice } from './use-generation-task'
import type { DraftStatus } from './use-creation-draft'
import noticeStyles from '../inspiration-template.module.css'

interface CreatorSidebarProps {
  mode: WorkbenchMode
  recipeTitle?: string
  templateNotice?: ReactNode
  templateBlockedReason?: string
  referenceRequired?: boolean
  draftStatus?: DraftStatus
  draftError?: string
  onRetryDraft?: () => Promise<void>
  configCollapsed?: boolean
  onToggleConfig?: () => void
  configSide?: ConfigSide
  onSetConfigSide?: (side: ConfigSide) => void
  onResetLayout?: () => void
  task: CommerceTaskType
  title: string
  requirementsPlaceholder: string
  productFiles: CreationImage[]
  referenceFiles: CreationImage[]
  prompt: string
  requirements: string
  platform: string
  outputLanguage: string
  style: GeneralStyle
  referenceStrength: ReferenceStrength
  moduleMode: ModuleMode
  moduleCounts: Record<string, number>
  recreateStrength: 'style' | 'high'
  enhancements: string[]
  model: GenerationModel
  aspectRatio: string
  resolution: string
  expectedCount: number
  background: ImageBackground
  imageTask: ImageTask
  quality: ImageQuality
  aiEnabled: boolean | null
  /** 后端是否配置了提示词模型 */
  promptEnhanceEnabled: boolean
  promptEnhanceCostMinor?: number
  creditName?: string
  promptVision: boolean
  imageEndpoints: PublicImageModel[]
  modelsLoading?: boolean
  modelsError?: string
  onReloadModels?: () => void
  endpointId: string
  onSetEndpoint: (id: string) => void
  notice: GenerationNotice | null
  isSubmitting: boolean
  isGenerating: boolean
  generationStatus: string | null
  hasDeliveredImages: boolean
  onSetProductFiles: (files: CreationImage[]) => void
  onSetReferenceFiles: (files: CreationImage[]) => void
  onSetPrompt: (prompt: string) => void
  onApplyExample?: (example: CreationExample) => void
  onSetRequirements: (requirements: string) => void
  onSetPlatform: (platform: string) => void
  onSetOutputLanguage: (language: string) => void
  onSetStyle: (style: GeneralStyle) => void
  onSetReferenceStrength: (strength: ReferenceStrength) => void
  onSetModuleMode: (mode: ModuleMode) => void
  onSetModuleCounts: (counts: Record<string, number>) => void
  onSetRecreateStrength: (strength: 'style' | 'high') => void
  onSetEnhancements: (enhancements: string[]) => void
  onSetCount: (count: number) => void
  onSetAspectRatio: (ratio: string) => void
  onSetResolution: (resolution: string) => void
  onSetBackground: (background: ImageBackground) => void
  onSetImageTask: (imageTask: ImageTask) => void
  onSetQuality: (quality: ImageQuality) => void
  onCloseSheet: () => void
  onSubmit: () => void
  onConfirmCost?: (quote: GenerationQuote) => void
  creditHelp?: CreditHelpNavigation
}

const ASSET_LABELS: Record<CommerceTaskType, string> = {
  'product-main': '产品素材',
  'detail-page': '产品素材',
  'viral-recreate': '商品原图',
  'product-retouch': '商品原图',
  'clothing-set': '服装原图',
}

/**
 * 创作控制区。常用生成参数直接显示，生成按钮固定在面板底部。
 */
export const CreatorSidebar = memo(function CreatorSidebar(props: CreatorSidebarProps) {
  const {
    mode,
    task,
    title,
    requirementsPlaceholder,
    productFiles,
    referenceFiles,
    prompt,
    requirements,
    platform,
    outputLanguage,
    style,
    referenceStrength,
    moduleMode,
    moduleCounts,
    recreateStrength,
    enhancements,
    model,
    aspectRatio,
    resolution,
    expectedCount,
    background,
    imageTask,
    quality,
    aiEnabled,
    promptEnhanceEnabled,
    notice,
    isSubmitting,
    isGenerating,
    onSetProductFiles,
    onSetReferenceFiles,
    onSetPrompt,
    onSetRequirements,
    onSetPlatform,
    onSetOutputLanguage,
    onSetStyle,
    onSetReferenceStrength,
    onSetModuleMode,
    onSetModuleCounts,
    onSetRecreateStrength,
    onSetEnhancements,
    onSetCount,
    onSetAspectRatio,
    onSetResolution,
    onSetBackground,
    onSetImageTask,
    onSetQuality,
    onCloseSheet,
    onSubmit,
  } = props

  const selectedModel = props.imageEndpoints.find((endpoint) => endpoint.id === props.endpointId)
  const imageCount =
    mode === 'general'
      ? referenceFiles.length
      : task === 'viral-recreate'
        ? productFiles.length + referenceFiles.length
        : productFiles.length
  const modelParameters = {
    aspectRatio,
    resolution,
    hasImages: imageCount > 0,
    requiresImages: mode === 'commerce',
    imageCount,
    count: expectedCount,
    background,
    imageTask,
    quality,
    hasMask: false,
  }
  const compatibilityIssue = modelCompatibilityIssue(selectedModel, modelParameters)
  const canShortcutSubmit =
    !isSubmitting &&
    !isGenerating &&
    aiEnabled === true &&
    !props.templateBlockedReason &&
    !compatibilityIssue &&
    !(Boolean(props.recipeTitle) && productFiles.length === 0) &&
    !props.onConfirmCost
  const referenceDisabledReason =
    selectedModel?.capabilities?.referenceImages === false
      ? '当前模型不支持图片输入，请选择兼容模型；已有素材仍会保留。'
      : undefined

  const isGeneral = mode === 'general'
  const recipeSettingsCollapsible = Boolean(props.recipeTitle) && task !== 'product-main'
  const SettingsGroup = recipeSettingsCollapsible ? 'details' : Fragment
  const dockPromptCardRef = useRef<HTMLDivElement>(null)
  const [dockPromptHeight, setDockPromptHeight] = useState<number | null>(null)
  const startDockResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const target = event.currentTarget
    const pointerId = event.pointerId
    target.setPointerCapture?.(pointerId)
    const textarea = dockPromptCardRef.current?.querySelector<HTMLTextAreaElement>('textarea')
    const startHeight = textarea?.getBoundingClientRect().height ?? 42
    const startY = event.clientY
    const maxHeight = Math.max(180, Math.round(window.innerHeight * 0.45))
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(startHeight + (startY - moveEvent.clientY))
      setDockPromptHeight(Math.max(38, Math.min(maxHeight, next)))
    }
    const onUp = () => {
      target.releasePointerCapture?.(pointerId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }
  const assetLabel = isGeneral ? '参考图片' : ASSET_LABELS[task]
  const assetFiles = isGeneral ? referenceFiles : productFiles
  const maxFiles = referenceLimit(mode, task)
  const needsSingleReference = !isGeneral && task === 'viral-recreate'

  // 主图 / 详情页是按模块成套产出的，把用户选中的模块（含张数）交给 AI，
  // 否则详情页只能拿到一段与详情页无关的通用商品图描述。
  // modules 传可读的「中文名×张数」，moduleKeys 并行传「key×张数」，
  // 由服务端补上该模块的表达要点（与真正出图时的 moduleHint 同源）。
  const usesModules = !isGeneral && (task === 'product-main' || task === 'detail-page')
  const moduleKeys = props.recipeTitle
    ? Object.keys(moduleCounts)
    : (task === 'detail-page' ? detailModules : productMainModules).map(([key]) => key)
  const selectedModules = usesModules
    ? moduleKeys
        .filter((key) => (moduleCounts[key] ?? 0) > 0)
        .map((key) => ({ key, label: moduleLabel(task, key), count: moduleCounts[key] }))
    : []

  const requirementsLabel =
    task === 'product-main' ? '主图需求' : task === 'detail-page' ? '详情图需求' : '补充要求'

  // AI 改写的输入：图片或文字至少有一个（图片按目标类型取对应的素材）
  const enhanceImages = isGeneral
    ? referenceFiles
    : task === 'viral-recreate'
      ? [...productFiles, ...referenceFiles]
      : productFiles
  // 空输入时点按钮给出的具体指引（比“请先上传图片或输入文字”更好照做）
  const enhanceBlockedReason = isGeneral
    ? '请先上传参考图片，或输入画面描述'
    : task === 'viral-recreate'
      ? '请先上传商品原图与爆款参考图，或输入补充要求'
      : task === 'product-retouch'
        ? '请先上传商品原图，或输入补充要求'
        : `请先上传商品原图，或输入${requirementsLabel}`

  /** 通过服务端协议客户端改写提示词。 */
  async function runEnhance(target: 'prompt' | 'requirements', text: string) {
    if (!promptEnhanceEnabled) throw new Error('请先在设置中配置提示词 AI 服务')
    if (!props.promptVision && !text.trim())
      throw new Error(
        '当前提示词模型不支持图片识别，请先输入大概的生图内容，再提交给 AI 优化提示词。',
      )
    const files = props.promptVision
      ? await Promise.all(
          enhanceImages
            .slice(0, 4)
            .map(async (image) =>
              isStoredImage(image) ? image : ((await downscaleImageFiles([image]))[0] ?? image),
            ),
        )
      : []
    if (files.some((image) => !isStoredImage(image) && image.size > 5 * 1024 * 1024))
      throw new Error('参考图压缩失败或仍超过 5 MB，请换用较小图片后再优化，原文已保留')
    const result = await enhancePrompt({
      target,
      text,
      files,
      context: {
        taskType: isGeneral ? undefined : task,
        platform: isGeneral ? undefined : platform,
        style,
        referenceStrength: isGeneral && files.length > 0 ? referenceStrength : undefined,
        moduleMode: usesModules ? moduleMode : undefined,
        modules: usesModules
          ? selectedModules.map(({ label, count }) => `${label}×${count}`)
          : undefined,
        moduleKeys: usesModules
          ? selectedModules.map(({ key, count }) => `${key}×${count}`)
          : undefined,
        outputLanguage: isGeneral ? undefined : outputLanguage,
        recreateStrength: task === 'viral-recreate' ? recreateStrength : undefined,
        enhancements: task === 'product-retouch' ? enhancements : undefined,
      },
    })
    return result.text
  }

  const parameterSettings = (
    <BasicSettings
      mode={mode}
      task={task}
      moduleMode={moduleMode}
      resolution={resolution}
      expectedCount={expectedCount}
      imageEndpoints={props.imageEndpoints}
      modelsLoading={props.modelsLoading}
      modelsError={props.modelsError}
      onReloadModels={props.onReloadModels}
      endpointId={props.endpointId}
      onSetEndpoint={props.onSetEndpoint}
      onSetResolution={onSetResolution}
      onSetCount={onSetCount}
      aspectRatio={aspectRatio}
      platform={platform}
      onSetPlatform={onSetPlatform}
      outputLanguage={outputLanguage}
      onSetOutputLanguage={onSetOutputLanguage}
      onSetAspectRatio={onSetAspectRatio}
      style={style}
      referenceStrength={referenceStrength}
      onSetStyle={onSetStyle}
      onSetReferenceStrength={onSetReferenceStrength}
      background={background}
      onSetBackground={onSetBackground}
      imageTask={imageTask}
      onSetImageTask={onSetImageTask}
      quality={quality}
      onSetQuality={onSetQuality}
    />
  )

  const currentModelName =
    props.imageEndpoints.find((endpoint) => endpoint.id === props.endpointId)?.name ??
    optionLabel(modelOptions, model)

  return (
    <CreatorPanel
      className={isGeneral ? 'general-composer' : 'commerce-settings'}
      title={isGeneral ? undefined : props.title}
      side={props.configSide ?? 'left'}
      collapsed={!!props.configCollapsed}
      onSetSide={props.onSetConfigSide}
      onToggle={props.onToggleConfig}
      onResetLayout={props.onResetLayout}
      currentModel={currentModelName}
      notice={notice}
      isSubmitting={isSubmitting}
      isGenerating={isGenerating}
      taskStatus={props.generationStatus}
      hasDeliveredImages={props.hasDeliveredImages}
    >
      {isGeneral && !props.configCollapsed && (
        <div
          className="general-composer-resize-handle"
          role="separator"
          aria-orientation="horizontal"
          aria-label="向上拖动调整输入框高度"
          title="向上拖动调整高度，双击恢复默认"
          tabIndex={0}
          onPointerDown={startDockResize}
          onDoubleClick={() => setDockPromptHeight(null)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            const current =
              dockPromptHeight ??
              Math.round(
                dockPromptCardRef.current
                  ?.querySelector<HTMLTextAreaElement>('textarea')
                  ?.getBoundingClientRect().height ?? 42,
              )
            const maxHeight = Math.max(180, Math.round(window.innerHeight * 0.45))
            const next = current + (event.key === 'ArrowUp' ? 24 : -24)
            setDockPromptHeight(Math.max(38, Math.min(maxHeight, next)))
          }}
        />
      )}
      <div
        id="creation-settings-body"
        className="configuration-scroll"
        hidden={Boolean(props.configCollapsed)}
      >
        <div className="composer-surface">
          <div className="creator-sheet-head">
            <span>创作设置</span>
            <button type="button" aria-label="收起创作设置" onClick={onCloseSheet}>
              <X size={16} />
            </button>
          </div>

          {props.templateNotice}
          {props.recipeTitle && task !== 'product-main' && (
            <section className={noticeStyles.notice} aria-label="同款套图配置">
              <strong>{props.recipeTitle}</strong>
              <p>
                {moduleMode === 'custom'
                  ? selectedModules.map(({ label, count }) => `${label} × ${count}`).join(' · ') ||
                    '请选择图片模块'
                  : '智能生成'}
              </p>
            </section>
          )}
          {isGeneral ? (
            <div className="composer-input-grid">
              <div ref={dockPromptCardRef} className="form-section config-card config-card-prompt">
                <PromptEditor
                  draftStatus={props.draftStatus}
                  draftError={props.draftError}
                  onRetryDraft={props.onRetryDraft}
                  value={prompt}
                  onChange={onSetPrompt}
                  onSubmit={canShortcutSubmit ? onSubmit : undefined}
                  allowExpand={false}
                  enhanceIconOnly
                  hideEnhanceFailure
                  customHeight={dockPromptHeight}
                  ariaLabel="画面描述"
                  placeholder="描述主体、场景和风格，或添加参考图片。"
                  enhance={async (value) => {
                    if (!promptEnhanceEnabled) return (await formatPrompt(value, style)).text
                    try {
                      return await runEnhance('prompt', value)
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : ''
                      if (
                        value.trim() &&
                        !msg.includes('不足') &&
                        !msg.includes('登录') &&
                        !msg.includes('停用')
                      ) {
                        try {
                          return (await formatPrompt(value, style)).text
                        } catch {
                          throw err
                        }
                      }
                      throw err
                    }
                  }}
                  enhanceDisabledReason={
                    !prompt.trim() && (!promptEnhanceEnabled || enhanceImages.length === 0)
                      ? promptEnhanceEnabled
                        ? enhanceBlockedReason
                        : '请先输入画面描述'
                      : undefined
                  }
                  enhanceLabel={promptEnhanceEnabled ? 'AI 优化' : '整理描述'}
                  compact
                  collapsed={props.configCollapsed}
                />
              </div>
              <div className="composer-media" aria-label="参考图片">
                <div className="composer-media-heading">
                  <span>参考图片</span>
                  <small>
                    {assetFiles.length
                      ? `${assetFiles.length}/${maxFiles} 张`
                      : props.referenceRequired
                        ? '模板必需'
                        : '可选'}
                  </small>
                </div>
                <ReferenceUploader
                  disabledReason={referenceDisabledReason}
                  files={assetFiles}
                  max={maxFiles}
                  onChange={onSetReferenceFiles}
                  labelFor={(index) => `参考 ${index + 1}`}
                  emptyTitle="参考素材"
                  emptyHint="选择本地图片或素材库"
                  acceptedHint={`JPG / PNG / WebP · 最多 ${maxFiles} 张`}
                  collapseAt={2}
                />
              </div>
            </div>
          ) : null}

          {!isGeneral && (
            <fieldset className="form-section config-card config-card-assets composer-media">
              <div className="field-heading">
                <legend>{props.recipeTitle ? '商品原图' : assetLabel}</legend>
                <span aria-live={props.recipeTitle ? 'polite' : undefined}>
                  {props.recipeTitle && productFiles.length
                    ? `已选 ${productFiles.length} 张`
                    : maxFiles === 1
                      ? '必须 1 张'
                      : `1–${maxFiles} 张`}
                </span>
              </div>
              <ReferenceUploader
                collapseAt={2}
                disabledReason={referenceDisabledReason}
                files={productFiles}
                max={maxFiles}
                onChange={onSetProductFiles}
                labelFor={(index) => (index === 0 ? '主图' : `素材 ${index + 1}`)}
                emptyTitle="上传商品原图"
                emptyHint=""
                acceptedHint=""
              />
            </fieldset>
          )}

          {needsSingleReference && (
            <fieldset className="form-section config-card config-card-assets composer-media">
              <div className="field-heading">
                <legend>参考图（爆款图）</legend>
                <span>必须 1 张</span>
              </div>
              <ReferenceUploader
                files={referenceFiles}
                disabledReason={referenceDisabledReason}
                max={1}
                onChange={onSetReferenceFiles}
                labelFor={() => '参考图'}
                emptyTitle="添加参考爆款图"
                emptyHint=""
                acceptedHint=""
              />
            </fieldset>
          )}

          {isGeneral ? (
            <div className="composer-control-row">{parameterSettings}</div>
          ) : (
            parameterSettings
          )}

          {!isGeneral && (
            <SettingsGroup>
              {recipeSettingsCollapsible && (
                <summary className="recipe-settings-summary">
                  调整套图设置
                  {(compatibilityIssue || props.modelsError || aiEnabled === false) &&
                    '（查看模型设置）'}
                </summary>
              )}
              <div className="commerce-form-settings">
                <AdvancedSettings
                  task={task}
                  moduleMode={moduleMode}
                  moduleCounts={moduleCounts}
                  recreateStrength={recreateStrength}
                  enhancements={enhancements}
                  onSetModuleMode={onSetModuleMode}
                  onSetModuleCounts={onSetModuleCounts}
                  onSetRecreateStrength={onSetRecreateStrength}
                  onSetEnhancements={onSetEnhancements}
                />
                <PromptEditor
                  draftStatus={props.draftStatus}
                  draftError={props.draftError}
                  onRetryDraft={props.onRetryDraft}
                  value={requirements}
                  onChange={onSetRequirements}
                  onSubmit={canShortcutSubmit ? onSubmit : undefined}
                  ariaLabel={requirementsLabel}
                  maxLength={usesModules ? 2000 : 1000}
                  placeholder={requirementsPlaceholder}
                  enhance={async (value) =>
                    promptEnhanceEnabled
                      ? runEnhance('requirements', value)
                      : (await formatPrompt(value, style)).text
                  }
                  enhanceLabel={promptEnhanceEnabled ? 'AI 帮写' : '整理描述'}
                  enhanceTitle={
                    promptEnhanceEnabled && (props.promptEnhanceCostMinor ?? 0) > 0
                      ? `用 AI 整理当前描述（消耗 ${formatCredits(props.promptEnhanceCostMinor!)} ${props.creditName ?? '积分'}）`
                      : undefined
                  }
                  enhanceDisabledReason={
                    !requirements.trim() && (!promptEnhanceEnabled || enhanceImages.length === 0)
                      ? promptEnhanceEnabled
                        ? enhanceBlockedReason
                        : '请先输入补充需求'
                      : undefined
                  }
                />
              </div>
            </SettingsGroup>
          )}
          {isGeneral && notice && (
            <p className={`form-notice ${notice.kind}`} role="status">
              {notice.message}
            </p>
          )}
          <ModelCompatibilityNotice
            model={selectedModel}
            parameters={modelParameters}
            onApply={(compatible) => {
              onSetAspectRatio(compatible.aspectRatio)
              onSetResolution(compatible.resolution)
            }}
          />
        </div>
      </div>
      <GenerateBar
        modelId={props.endpointId}
        title={title}
        buttonLabel={isGeneral ? `生成 ${expectedCount} 张` : '立即生成'}
        expectedCount={expectedCount}
        aspectRatio={aspectRatio}
        resolution={resolution}
        notice={isGeneral ? null : notice}
        isSubmitting={isSubmitting}
        isGenerating={isGenerating}
        aiEnabled={aiEnabled}
        onConfirmCost={props.onConfirmCost}
        creditHelp={props.creditHelp}
        hideCost
        hideMeta={!isGeneral}
        iconOnlySubmit={isGeneral}
        disabledReason={props.templateBlockedReason || compatibilityIssue}
        needsProductImage={Boolean(props.recipeTitle) && productFiles.length === 0}
        onSubmit={onSubmit}
      />
    </CreatorPanel>
  )
})
