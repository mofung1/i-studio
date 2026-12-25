import { z } from 'zod'

export const aspectRatioSchema = z.enum(['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'])
export const resolutionSchema = z.enum(['1K', '2K', '4K'])
export const imageBackgroundSchema = z.enum(['auto', 'transparent', 'opaque'])
export const imageTaskSchema = z.enum(['generate', 'upscale'])
export const imageQualitySchema = z.enum(['auto', 'low', 'medium', 'high'])
export type ImageBackground = z.infer<typeof imageBackgroundSchema>
export type ImageTask = z.infer<typeof imageTaskSchema>
export type ImageQuality = z.infer<typeof imageQualitySchema>
export const generationModelSchema = z
  .string()
  .trim()
  .min(1, '模型不能为空')
  .max(200, '模型名称过长')
  .default('gpt-image-2')
export const generationCountSchema = z
  .number()
  .int('生成数量必须为整数')
  .min(1, '生成数量至少为 1 张')
  .max(16, '一次最多生成 16 张')
  .default(1)
export const platformSchema = z.enum([
  'smart',
  'taobao',
  '1688',
  'tmall',
  'pinduoduo',
  'jd',
  'douyin',
  'amazon',
  'temu',
  'ebay',
])
export const outputLanguageSchema = z.enum([
  'none',
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'th',
  'ms',
  'id',
  'ru',
])

const imageSettingsSchema = z.object({
  endpointId: z.string().trim().min(1).optional(),
  model: generationModelSchema.default('gpt-image-2'),
  aspectRatio: aspectRatioSchema.default('1:1'),
  resolution: resolutionSchema.default('2K'),
  count: generationCountSchema,
  projectId: z.string().trim().min(1, '项目 ID 不能为空').optional(),
  productId: z.string().trim().min(1).max(200).optional(),
  productVersion: z.number().int().positive().optional(),
  productPurpose: z.enum(['main', 'scene', 'detail', 'selling-point']).optional(),
  productInstructions: z.string().trim().max(2000).optional(),
  parentAssetId: z.string().trim().min(1).max(200).optional(),
  maskAssetId: z.string().trim().min(1).max(200).optional(),
  background: imageBackgroundSchema.optional(),
  imageTask: imageTaskSchema.optional(),
  quality: imageQualitySchema.optional(),
})

const productAssetsSchema = z
  .array(z.string().min(1))
  .min(1, '请至少上传 1 张商品原图')
  .max(6, '商品原图最多上传 6 张')
const referenceAssetsSchema = z.array(z.string().min(1)).max(6, '参考图最多上传 6 张').default([])
const moduleOrderSchema = z.array(z.string().min(1).max(50)).min(1).max(16).optional()
const moduleCountsSchema = z
  .record(
    z.string(),
    z
      .number()
      .int('每个模块的张数必须为整数')
      .min(1, '每个模块至少生成 1 张')
      .max(4, '每个模块最多生成 4 张'),
  )
  .superRefine((counts, ctx) => {
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
    if (total > 16) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '自定义模块最多生成 16 张图片' })
    }
  })
  .default({})

export const generalGenerationInputSchema = imageSettingsSchema
  .extend({
    mode: z.literal('general'),
    // Clothing-only asset fields are rejected outside clothing-set tasks so the
    // contract matches the server's hydration rules.
    modelAssetId: z.never().optional(),
    sceneAssetId: z.never().optional(),
    prompt: z.string().trim().max(10000, '提示词过长，请精简到 10000 字以内').default(''),
    referenceAssetIds: referenceAssetsSchema,
    style: z
      .enum(['unspecified', 'studio', 'minimal', 'fresh', 'technology', 'guochao', 'handdrawn'])
      .default('unspecified'),
    referenceStrength: z.enum(['low', 'medium', 'high']).default('medium'),
  })
  .superRefine((input, ctx) => {
    const upscale = input.imageTask === 'upscale'
    if (!upscale && !input.prompt) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['prompt'], message: '请先输入提示词' })
    }
    if (!upscale) return
    if (input.count !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['count'],
        message: '高清放大每次只能生成一张图片',
      })
    }
    if (input.maskAssetId || input.parentAssetId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageTask'],
        message: '高清放大不支持局部修改或遮罩',
      })
    }
    if (input.background && input.background !== 'auto') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['background'],
        message: '高清放大不支持设置背景',
      })
    }
    if (input.quality && input.quality !== 'auto') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quality'],
        message: '高清放大不支持设置画质档位',
      })
    }
    const images = input.referenceAssetIds.length
    if (images > 1 || (!input.productId && images !== 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['referenceAssetIds'],
        message: '高清放大需要且只能使用一张输入图片',
      })
    }
  })

const commerceBaseSchema = imageSettingsSchema.extend({
  mode: z.literal('commerce'),
  productAssetIds: productAssetsSchema,
  platform: platformSchema.default('smart'),
  consistencyProtection: z.boolean().default(true),
  modelAssetId: z.never().optional(),
  sceneAssetId: z.never().optional(),
})

export const productMainInputSchema = commerceBaseSchema.extend({
  taskType: z.literal('product-main'),
  requirements: z.string().trim().max(2000, '需求描述过长，请精简到 2000 字以内').default(''),
  outputLanguage: outputLanguageSchema.default('none'),
  moduleMode: z.enum(['smart', 'custom']).default('smart'),
  moduleCounts: moduleCountsSchema,
  moduleOrder: moduleOrderSchema,
})

export const detailPageInputSchema = commerceBaseSchema.extend({
  taskType: z.literal('detail-page'),
  requirements: z.string().trim().max(2000, '需求描述过长，请精简到 2000 字以内').default(''),
  outputLanguage: outputLanguageSchema.default('none'),
  moduleMode: z.enum(['smart', 'custom']).default('smart'),
  moduleCounts: moduleCountsSchema,
  moduleOrder: moduleOrderSchema,
})

export const viralRecreateInputSchema = commerceBaseSchema.extend({
  taskType: z.literal('viral-recreate'),
  referenceAssetIds: z.array(z.string().min(1)).length(1, '爆款复刻需要上传 1 张参考爆款图'),
  recreateStrength: z.enum(['style', 'high']).default('style'),
  requirements: z.string().trim().max(1000, '需求描述过长，请精简到 1000 字以内').default(''),
  outputLanguage: outputLanguageSchema.default('none'),
})

export const productRetouchInputSchema = commerceBaseSchema.extend({
  taskType: z.literal('product-retouch'),
  enhancements: z
    .array(z.enum(['gloss', 'repair', 'clarity', 'color', 'perspective', 'background']))
    .default([]),
  requirements: z.string().trim().max(1000, '需求描述过长，请精简到 1000 字以内').default(''),
})

export const clothingModuleKeys = [
  'clothing-front',
  'clothing-back',
  'clothing-3d',
  'clothing-mannequin',
  'clothing-detail',
  'clothing-selling',
  'clothing-model',
] as const
export const clothingShotSchema = z.object({
  id: z.string().min(1).max(80),
  moduleKey: z.enum(clothingModuleKeys),
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(2000),
})
export type ClothingShot = z.infer<typeof clothingShotSchema>
export type ClothingMode = 'product' | 'model'
export type ClothingStyle = 'studio' | 'natural' | 'street' | 'editorial'
export interface ClothingPlan {
  summary: string
  warnings: string[]
  shots: ClothingShot[]
}

export const clothingInputSchema = commerceBaseSchema.extend({
  taskType: z.literal('clothing-set'),
  clothingMode: z.enum(['product', 'model']),
  clothingStyle: z.enum(['studio', 'natural', 'street', 'editorial']).default('studio'),
  clothingModelSource: z.literal('generated').optional(),
  modelAssetId: z.string().min(1).max(200).optional(),
  sceneAssetId: z.string().min(1).max(200).optional(),
  requirements: z.string().trim().max(2000).default(''),
  outputLanguage: outputLanguageSchema.default('none'),
  moduleCounts: moduleCountsSchema,
  clothingPlan: z.array(clothingShotSchema).min(1).max(16),
})

export const commerceGenerationInputSchema = z
  .discriminatedUnion('taskType', [
    productMainInputSchema,
    detailPageInputSchema,
    viralRecreateInputSchema,
    productRetouchInputSchema,
    clothingInputSchema,
  ])
  .superRefine((input, ctx) => {
    if (
      (input.taskType === 'product-main' || input.taskType === 'detail-page') &&
      input.moduleOrder
    ) {
      const order = input.moduleOrder
      if (
        input.moduleMode !== 'custom' ||
        order.length !== Object.keys(input.moduleCounts).length ||
        new Set(order).size !== order.length ||
        order.some((key) => !Object.hasOwn(input.moduleCounts, key))
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['moduleOrder'],
          message: '出图顺序须包含每个已选模块且不可重复',
        })
      }
    }
    if (input.taskType !== 'clothing-set') return
    const counts = input.moduleCounts
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
    if (input.clothingMode === 'model') {
      if (input.clothingModelSource && input.modelAssetId)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '生成模特和上传模特照片只能选一种' })
      if (!input.clothingModelSource && !input.modelAssetId)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '模特上身需要上传模特照片' })
      if (Object.keys(counts).some((key) => key !== 'clothing-model') || total > 4)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '模特上身一次支持 1–4 张' })
    } else if (
      input.clothingModelSource ||
      input.modelAssetId ||
      input.sceneAssetId ||
      Object.keys(counts).some(
        (key) =>
          key === 'clothing-model' ||
          !clothingModuleKeys.includes(key as (typeof clothingModuleKeys)[number]),
      )
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '商品组图的素材或图种不正确' })
    }
    const actual: Record<string, number> = {}
    input.clothingPlan.forEach((shot) => {
      actual[shot.moduleKey] = (actual[shot.moduleKey] ?? 0) + 1
    })
    if (
      !total ||
      input.count !== total ||
      input.clothingPlan.length !== total ||
      Object.keys(actual).some((key) => actual[key] !== counts[key]) ||
      Object.keys(counts).some((key) => counts[key] !== actual[key]) ||
      new Set(input.clothingPlan.map((shot) => shot.id)).size !== total
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '生成规划必须与所选图种和张数一致' })
    }
  })

export const generationInputSchema = z
  .union([generalGenerationInputSchema, commerceGenerationInputSchema])
  .superRefine((input, ctx) => {
    if (
      input.productId &&
      (input.mode !== 'general' || !input.productVersion || !input.productPurpose)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '请选择已保存的商品档案和图片用途' })
    }
    if (
      !input.productId &&
      (input.productVersion ||
        input.productPurpose ||
        input.productInstructions !== undefined ||
        input.parentAssetId ||
        input.maskAssetId)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '商品生成参数需要关联商品档案' })
    }
    if (
      (input.maskAssetId || input.parentAssetId) &&
      (!input.maskAssetId || !input.parentAssetId || input.count !== 1)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '局部修改需要原图和选区，每次修改一张' })
    }
    if (input.mode === 'commerce' && input.imageTask === 'upscale') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '高清放大仅支持通用创作模式' })
    }
    if (input.mode === 'commerce' && input.imageTask === 'upscale') {
      if (input.count !== 1)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '高清放大每次只能生成一张图片' })
      if (input.maskAssetId || input.parentAssetId)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '高清放大不支持局部修改或遮罩' })
      if (input.background && input.background !== 'auto')
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '高清放大不支持设置背景' })
      if (input.quality && input.quality !== 'auto')
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '高清放大不支持设置画质档位' })
    }
  })

export type GeneralGenerationInput = z.infer<typeof generalGenerationInputSchema>
export type CommerceGenerationInput = z.infer<typeof commerceGenerationInputSchema>
export type GenerationInput = z.infer<typeof generationInputSchema>
export type GenerationModel = z.infer<typeof generationModelSchema>
export type CommerceTaskType = CommerceGenerationInput['taskType']
