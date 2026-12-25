import { describe, expect, it } from 'vitest'

import {
  generationInputSchema,
  generalGenerationInputSchema,
  productMainInputSchema,
} from './generation'

describe('generation input contracts', () => {
  it('preserves the product version and edit lineage through submission validation', () => {
    const input = {
      mode: 'general',
      prompt: '只修改背景',
      productId: 'product-1',
      productVersion: 2,
      productPurpose: 'main',
      productInstructions: '只修改背景',
      parentAssetId: 'result-1',
      maskAssetId: 'mask-1',
      count: 1,
    }
    expect(generationInputSchema.parse(input)).toMatchObject(input)
    expect(generationInputSchema.safeParse({ ...input, count: 2 }).success).toBe(false)
    expect(generationInputSchema.safeParse({ ...input, maskAssetId: undefined }).success).toBe(
      false,
    )
    expect(generationInputSchema.safeParse({ ...input, productId: undefined }).success).toBe(false)
    expect(generationInputSchema.safeParse({ ...input, productVersion: undefined }).success).toBe(
      false,
    )
  })
  it('accepts configured models and keeps the selected endpoint', () => {
    const result = generalGenerationInputSchema.parse({
      mode: 'general',
      prompt: '商品摄影',
      model: 'custom/future-image-model',
      endpointId: 'endpoint-1',
    })
    expect(result.model).toBe('custom/future-image-model')
    expect(result.endpointId).toBe('endpoint-1')
  })
  it('defaults general generation to one image', () => {
    const result = generalGenerationInputSchema.parse({
      mode: 'general',
      prompt: '极简商品摄影',
      referenceAssetIds: [],
    })

    expect(result.count).toBe(1)
    expect(result.aspectRatio).toBe('1:1')
  })

  it('defaults product-main to no text without product metadata', () => {
    const result = productMainInputSchema.parse({
      mode: 'commerce',
      taskType: 'product-main',
      productAssetIds: ['asset-1'],
    })

    expect(result.taskType).toBe('product-main')
    expect(result.outputLanguage).toBe('none')
    expect('productName' in result).toBe(false)
  })

  it('accepts six references and sixteen images, but rejects larger requests', () => {
    const input = {
      mode: 'general',
      prompt: '商品摄影',
      referenceAssetIds: Array(6).fill('asset-1'),
      count: 16,
    }
    expect(generalGenerationInputSchema.safeParse(input).success).toBe(true)
    expect(generalGenerationInputSchema.safeParse({ ...input, count: 17 }).success).toBe(false)
    expect(
      generalGenerationInputSchema.safeParse({
        ...input,
        referenceAssetIds: [...input.referenceAssetIds, 'asset-7'],
      }).success,
    ).toBe(false)
  })

  it('keeps an optional project association', () => {
    const result = generalGenerationInputSchema.parse({
      mode: 'general',
      prompt: '极简商品摄影',
      projectId: 'project-1',
    })

    expect(result.projectId).toBe('project-1')
  })
  it('rejects custom module totals over sixteen images', () => {
    const result = productMainInputSchema.safeParse({
      mode: 'commerce',
      taskType: 'product-main',
      productAssetIds: ['asset-1'],
      moduleMode: 'custom',
      moduleCounts: { hero: 4, white: 4, selling: 4, scene: 4, detail: 1 },
      count: 17,
    })
    expect(result.success).toBe(false)
  })

  it('validates the explicit delivery order of a case while keeping older submissions valid', () => {
    const input = {
      mode: 'commerce',
      taskType: 'product-main',
      productAssetIds: ['own-product'],
      moduleMode: 'custom',
      moduleCounts: { detail: 1, scene: 1, white: 2 },
      count: 4,
    }
    const moduleOrder = ['white', 'scene', 'detail']
    expect(generationInputSchema.parse({ ...input, moduleOrder })).toHaveProperty(
      'moduleOrder',
      moduleOrder,
    )
    expect(generationInputSchema.parse(input)).not.toHaveProperty('moduleOrder')
    for (const order of [['scene'], ['white', 'scene', 'scene'], ['white', 'scene', 'hero']]) {
      expect(generationInputSchema.safeParse({ ...input, moduleOrder: order }).success).toBe(false)
    }
    expect(
      generationInputSchema.safeParse({ ...input, moduleOrder, moduleMode: 'smart' }).success,
    ).toBe(false)
  })
})

describe('extended generation capability contract', () => {
  const upscaleBase = {
    mode: 'general' as const,
    prompt: '放大图片',
    aspectRatio: '2:3' as const,
    resolution: '2K' as const,
    count: 1,
    referenceAssetIds: ['asset-1'],
    imageTask: 'upscale' as const,
    background: 'auto' as const,
    quality: 'auto' as const,
  }

  it('accepts 2:3 and preserves explicit background, task and quality fields', () => {
    const result = generalGenerationInputSchema.parse({
      mode: 'general',
      prompt: '商品摄影',
      aspectRatio: '2:3',
      background: 'transparent',
      quality: 'high',
      imageTask: 'generate',
    })
    expect(result).toMatchObject({
      aspectRatio: '2:3',
      background: 'transparent',
      quality: 'high',
      imageTask: 'generate',
    })
  })

  it('requires one input image, one output and no mask/background/quality for upscale', () => {
    expect(generalGenerationInputSchema.safeParse(upscaleBase).success).toBe(true)
    expect(generalGenerationInputSchema.safeParse({ ...upscaleBase, prompt: '' }).success).toBe(
      true,
    )
    expect(
      generalGenerationInputSchema.safeParse({
        ...upscaleBase,
        referenceAssetIds: [],
        productId: 'product-1',
        productVersion: 1,
        productPurpose: 'main',
      }).success,
    ).toBe(true)
    expect(
      generalGenerationInputSchema.safeParse({ ...upscaleBase, imageTask: 'generate', prompt: '' })
        .success,
    ).toBe(false)
    for (const patch of [
      { count: 2 },
      { referenceAssetIds: ['a', 'b'] },
      { referenceAssetIds: [] },
      { maskAssetId: 'mask', parentAssetId: 'parent' },
      { background: 'transparent' },
      { quality: 'high' },
      { background: 'green' },
      { quality: 'ultra' },
      { imageTask: 'resize' },
    ]) {
      expect(generalGenerationInputSchema.safeParse({ ...upscaleBase, ...patch }).success).toBe(
        false,
      )
    }
    expect(
      generationInputSchema.safeParse({
        mode: 'commerce',
        taskType: 'product-retouch',
        productAssetIds: ['asset-1'],
        imageTask: 'upscale',
        count: 1,
      }).success,
    ).toBe(false)
  })

  it('rejects clothing-only asset fields outside clothing-set tasks', () => {
    for (const input of [
      { ...upscaleBase, modelAssetId: 'model' },
      { ...upscaleBase, sceneAssetId: 'scene' },
      { mode: 'general', prompt: 'photo', modelAssetId: 'model' },
      { mode: 'general', prompt: 'photo', sceneAssetId: 'scene' },
      {
        mode: 'commerce',
        taskType: 'product-main',
        productAssetIds: ['asset-1'],
        modelAssetId: 'model',
      },
    ]) {
      expect(generalGenerationInputSchema.safeParse(input).success).toBe(false)
      expect(generationInputSchema.safeParse(input).success).toBe(false)
    }
    expect(
      generalGenerationInputSchema.safeParse({ ...upscaleBase, modelAssetId: undefined }).success,
    ).toBe(true)
  })
})
