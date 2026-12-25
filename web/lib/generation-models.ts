import type { ImageBackground, ImageQuality, ImageTask } from './contracts/generation'

export interface PublicImageModel {
  id: string
  name: string
  model: string
  usageHint?: string
  priceMinor?: number
  creditName?: string
  isDefault?: boolean
  /** Older API deployments may omit capabilities; server validation remains authoritative. */
  capabilities?: {
    referenceImages: boolean
    maskEditing?: boolean
    transparentBackground?: boolean
    upscale?: boolean
    quality?: ImageQuality
    aspectRatios: string[]
    resolutions: string[]
    /** Server-derived mask edit resolutions for the active channel protocol. */
    maskEditResolutions?: string[]
  }
}

export interface ImageModelParameters {
  aspectRatio: string
  resolution: string
  hasImages: boolean
  requiresImages?: boolean
  imageCount?: number
  count?: number
  background?: ImageBackground | ''
  imageTask?: ImageTask | ''
  quality?: ImageQuality | ''
  hasMask?: boolean
}

function explicitChoice<T extends string>(value: T | '' | undefined, neutral: T): T | '' {
  return !value || value === neutral ? '' : value
}

export function modelCompatibilityIssue(
  model: PublicImageModel | undefined,
  parameters: ImageModelParameters,
) {
  const capabilities = model?.capabilities
  if (!capabilities) return ''
  const background = explicitChoice(parameters.background, 'auto')
  const imageTask = explicitChoice(parameters.imageTask, 'generate')
  const quality = explicitChoice(parameters.quality, 'auto')
  if (imageTask === 'upscale') {
    if (parameters.hasMask) return '高清放大不支持局部修改或遮罩'
    if (parameters.count !== undefined && parameters.count !== 1)
      return '高清放大每次只能生成一张图片'
    if (background) return '高清放大不支持设置背景'
    if (quality) return '高清放大不支持设置画质档位'
    const images = parameters.imageCount ?? (parameters.hasImages ? 1 : 0)
    if (images !== 1) return '高清放大需要且只能使用一张输入图片'
  }
  const issues: string[] = []
  if (!capabilities.aspectRatios.includes(parameters.aspectRatio))
    issues.push(`比例 ${parameters.aspectRatio}`)
  if (!capabilities.resolutions.includes(parameters.resolution))
    issues.push(`清晰度 ${parameters.resolution}`)
  if (!capabilities.referenceImages && (parameters.hasImages || parameters.requiresImages))
    issues.push(parameters.requiresImages ? '此工具所需的图片输入' : '参考图片')
  if (background && !capabilities.transparentBackground)
    issues.push(background === 'transparent' ? '透明背景' : '不透明背景')
  if (imageTask === 'upscale' && !capabilities.upscale) issues.push('高清放大')
  if (
    quality &&
    capabilities.quality !== 'low' &&
    capabilities.quality !== 'medium' &&
    capabilities.quality !== 'high'
  )
    issues.push('画质档位')
  return issues.length
    ? `当前模型不支持${issues.join('、')}。已保留原配置和素材，请调整参数或选择兼容模型。`
    : ''
}

export function compatibleImageParameters(
  model: PublicImageModel | undefined,
  parameters: Pick<ImageModelParameters, 'aspectRatio' | 'resolution'>,
) {
  const capabilities = model?.capabilities
  return {
    aspectRatio: capabilities?.aspectRatios.includes(parameters.aspectRatio)
      ? parameters.aspectRatio
      : (capabilities?.aspectRatios[0] ?? parameters.aspectRatio),
    resolution: capabilities?.resolutions.includes(parameters.resolution)
      ? parameters.resolution
      : (capabilities?.resolutions[0] ?? parameters.resolution),
  }
}

// Only Gemini native binary-mask editing is capped at 2K by the provider.
// OpenAI Images mask edits may use 4K. The server derives maskEditResolutions
// from the active channel protocol; if an older API omits it, do not guess a
// cap and hide valid 4K choices because server validation remains authoritative.
function allowedMaskEditResolutions(resolutions: string[], maskEditResolutions?: string[]) {
  if (!maskEditResolutions?.length) return resolutions
  const allowed = resolutions.filter((resolution) => maskEditResolutions.includes(resolution))
  return allowed.length ? allowed : resolutions
}

export function maskEditResolution(
  resolution: string,
  resolutions: string[],
  maskEditResolutions?: string[],
) {
  const allowed = allowedMaskEditResolutions(resolutions, maskEditResolutions)
  if (allowed.includes(resolution)) return resolution
  if (allowed.includes('2K')) return '2K'
  if (allowed.includes('1K')) return '1K'
  return allowed[0] ?? resolution
}

export function maskEditResolutions(resolutions: string[], maskEditResolutions?: string[]) {
  return allowedMaskEditResolutions(resolutions, maskEditResolutions)
}
