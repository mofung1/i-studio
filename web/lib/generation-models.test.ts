import { expect, it } from 'vitest'
import {
  compatibleImageParameters,
  maskEditResolution,
  maskEditResolutions,
  modelCompatibilityIssue,
  type PublicImageModel,
} from './generation-models'

const model: PublicImageModel = {
  id: 'limited',
  name: '受限模型',
  model: '受限模型',
  capabilities: { referenceImages: false, aspectRatios: ['3:4'], resolutions: ['1K'] },
}

it('identifies incompatible history and preset parameters without mutating them', () => {
  const parameters = { aspectRatio: '16:9', resolution: '4K', hasImages: true }
  const snapshot = { ...parameters }
  expect(modelCompatibilityIssue(model, parameters)).toContain('比例 16:9、清晰度 4K、参考图片')
  expect(compatibleImageParameters(model, parameters)).toEqual({
    aspectRatio: '3:4',
    resolution: '1K',
  })
  expect(parameters).toEqual(snapshot)
})

it('allows text-only use and requires image support for commerce even before upload', () => {
  const parameters = { aspectRatio: '3:4', resolution: '1K', hasImages: false }
  expect(modelCompatibilityIssue(model, parameters)).toBe('')
  expect(modelCompatibilityIssue(model, { ...parameters, requiresImages: true })).toContain(
    '此工具所需的图片输入',
  )
})

it('retains compatible choices and tolerates an older API during rolling upgrades', () => {
  const parameters = { aspectRatio: '3:4', resolution: '1K', hasImages: false }
  expect(compatibleImageParameters(model, parameters)).toEqual({
    aspectRatio: '3:4',
    resolution: '1K',
  })
  expect(modelCompatibilityIssue({ id: 'old', name: 'old', model: 'old' }, parameters)).toBe('')
})

it('reports capability and functional issues for background, upscale and quality', () => {
  const base: PublicImageModel = {
    id: 'extended',
    name: '扩展模型',
    model: 'extended',
    capabilities: {
      referenceImages: true,
      transparentBackground: false,
      upscale: false,
      quality: 'auto',
      aspectRatios: ['2:3'],
      resolutions: ['2K'],
    },
  }
  const parameters = { aspectRatio: '2:3', resolution: '2K', hasImages: true }
  expect(modelCompatibilityIssue(base, { ...parameters, background: 'transparent' })).toContain(
    '透明背景',
  )
  expect(modelCompatibilityIssue(base, { ...parameters, background: 'opaque' })).toContain(
    '不透明背景',
  )
  expect(modelCompatibilityIssue(base, { ...parameters, imageTask: 'upscale' })).toContain(
    '高清放大',
  )
  expect(modelCompatibilityIssue(base, { ...parameters, quality: 'high' })).toContain('画质档位')
  expect(
    modelCompatibilityIssue(base, { ...parameters, background: 'auto', quality: 'auto' }),
  ).toBe('')

  const capable: PublicImageModel = {
    ...base,
    capabilities: {
      ...base.capabilities!,
      transparentBackground: true,
      upscale: true,
      quality: 'high',
    },
  }
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      imageCount: 1,
      count: 1,
      imageTask: 'upscale',
      background: 'auto',
      quality: 'auto',
    }),
  ).toBe('')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      imageCount: 2,
      count: 1,
      imageTask: 'upscale',
    }),
  ).toContain('一张输入图片')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      imageCount: 1,
      count: 2,
      imageTask: 'upscale',
    }),
  ).toContain('一张图片')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      imageCount: 1,
      count: 1,
      imageTask: 'upscale',
      background: 'transparent',
    }),
  ).toContain('背景')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      imageCount: 1,
      count: 1,
      imageTask: 'upscale',
      quality: 'high',
    }),
  ).toContain('画质')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      hasMask: true,
      imageTask: 'upscale',
      imageCount: 1,
      count: 1,
    }),
  ).toContain('遮罩')
  expect(
    modelCompatibilityIssue(capable, {
      ...parameters,
      background: 'transparent',
      quality: 'medium',
    }),
  ).toBe('')
})

it('uses server mask edit resolution metadata without guessing protocol caps', () => {
  // Gemini native metadata caps mask edits at 2K.
  expect(maskEditResolution('4K', ['1K', '2K', '4K'], ['1K', '2K'])).toBe('2K')
  expect(maskEditResolution('4K', ['1K', '4K'], ['1K'])).toBe('1K')
  expect(maskEditResolution('2K', ['1K', '2K', '4K'], ['1K', '2K'])).toBe('2K')
  expect(maskEditResolutions(['1K', '2K', '4K'], ['1K', '2K'])).toEqual(['1K', '2K'])
  // OpenAI Images metadata keeps the full resolution list including 4K.
  expect(maskEditResolution('4K', ['1K', '2K', '4K'], ['1K', '2K', '4K'])).toBe('4K')
  expect(maskEditResolution('4K', ['4K'], ['4K'])).toBe('4K')
  expect(maskEditResolutions(['1K', '2K', '4K'], ['1K', '2K', '4K'])).toEqual(['1K', '2K', '4K'])
  // Older API deployments omit metadata; do not guess a cap and hide 4K.
  expect(maskEditResolution('4K', ['1K', '2K', '4K'])).toBe('4K')
  expect(maskEditResolution('4K', ['4K'])).toBe('4K')
  expect(maskEditResolutions(['1K', '2K', '4K'])).toEqual(['1K', '2K', '4K'])
})
