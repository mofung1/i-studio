// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GenerationModel, ImageBackground, ImageQuality, ImageTask } from '@/lib/contracts'
import type { CreationPreset, PersonalApplication } from '@/lib/personal-prompts'
import { usePersonalApplication } from './use-personal-application'
import type { GeneralStyle, ModuleMode, ReferenceStrength } from './shared'

vi.mock('./use-personal-prompt-handoff', () => ({ usePersonalPromptHandoff: () => {} }))

interface Snapshot {
  prompt: string
  requirements: string
  endpointId: string
  model: GenerationModel
  aspectRatio: string
  resolution: string
  count: number
  style: GeneralStyle
  referenceStrength: ReferenceStrength
  platform: string
  outputLanguage: string
  moduleMode: ModuleMode
  moduleCounts: Record<string, number>
  recreateStrength: 'style' | 'high'
  enhancements: string[]
  background: ImageBackground
  imageTask: ImageTask
  quality: ImageQuality
}

const baseSnapshot: Snapshot = {
  prompt: '原始描述',
  requirements: '',
  endpointId: 'endpoint-1',
  model: 'model-1',
  aspectRatio: '1:1',
  resolution: '2K',
  count: 1,
  style: 'unspecified',
  referenceStrength: 'medium',
  platform: 'smart',
  outputLanguage: 'none',
  moduleMode: 'smart',
  moduleCounts: {},
  recreateStrength: 'style',
  enhancements: [],
  background: 'auto',
  imageTask: 'generate',
  quality: 'auto',
}

const baseConfig: CreationPreset = {
  mode: 'general',
  model: 'model-1',
  endpointId: 'endpoint-1',
  aspectRatio: '1:1',
  resolution: '2K',
  count: 1,
  style: 'unspecified',
  referenceStrength: 'medium',
}

let root: Root
let container: HTMLDivElement
let latest: {
  api: ReturnType<typeof usePersonalApplication>
  state: Snapshot
} | null = null

function Harness({ initial }: { initial?: Partial<Snapshot> }) {
  const start = { ...baseSnapshot, ...initial }
  const [prompt, setPrompt] = useState(start.prompt)
  const [requirements, setRequirements] = useState(start.requirements)
  const [endpointId, setEndpointId] = useState(start.endpointId)
  const [model, setModel] = useState<GenerationModel>(start.model)
  const [aspectRatio, setAspectRatio] = useState(start.aspectRatio)
  const [resolution, setResolution] = useState(start.resolution)
  const [count, setCount] = useState(start.count)
  const [style, setStyle] = useState<GeneralStyle>(start.style)
  const [referenceStrength, setReferenceStrength] = useState<ReferenceStrength>(
    start.referenceStrength,
  )
  const [platform, setPlatform] = useState(start.platform)
  const [outputLanguage, setOutputLanguage] = useState(start.outputLanguage)
  const [moduleMode, setModuleMode] = useState<ModuleMode>(start.moduleMode)
  const [moduleCounts, setModuleCounts] = useState(start.moduleCounts)
  const [recreateStrength, setRecreateStrength] = useState<'style' | 'high'>(start.recreateStrength)
  const [enhancements, setEnhancements] = useState(start.enhancements)
  const [background, setBackground] = useState(start.background)
  const [imageTask, setImageTask] = useState(start.imageTask)
  const [quality, setQuality] = useState(start.quality)
  const api = usePersonalApplication({
    mode: 'general',
    task: 'product-main',
    isSubmitting: false,
    isGenerating: false,
    aiEnabled: true,
    restoreHandoff: false,
    imageEndpoints: [
      {
        id: 'endpoint-1',
        name: '模型',
        model: 'model-1',
        capabilities: {
          referenceImages: true,
          transparentBackground: true,
          upscale: true,
          quality: 'high',
          aspectRatios: ['1:1'],
          resolutions: ['2K'],
        },
      },
    ],
    expectedCount: count,
    model,
    endpointId,
    aspectRatio,
    resolution,
    style,
    referenceStrength,
    platform,
    outputLanguage,
    moduleMode,
    moduleCounts,
    recreateStrength,
    enhancements,
    background,
    imageTask,
    quality,
    prompt,
    requirements,
    setPrompt,
    setRequirements,
    setEndpointId,
    setModel,
    setAspectRatio,
    setResolution,
    setCount,
    setStyle,
    setReferenceStrength,
    setPlatform,
    setOutputLanguage,
    setModuleMode,
    setModuleCounts,
    setRecreateStrength,
    setEnhancements,
    setBackground,
    setImageTask,
    setQuality,
    setConfigCollapsed: () => {},
    setInspirationTemplate: () => {},
    draft: { markEntryApplied: () => {} },
    setNotice: () => {},
  })
  latest = {
    api,
    state: {
      prompt,
      requirements,
      endpointId,
      model,
      aspectRatio,
      resolution,
      count,
      style,
      referenceStrength,
      platform,
      outputLanguage,
      moduleMode,
      moduleCounts,
      recreateStrength,
      enhancements,
      background,
      imageTask,
      quality,
    },
  }
  return null
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  latest = null
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function render(initial?: Partial<Snapshot>) {
  await act(async () => root.render(<Harness initial={initial} />))
}

it('round-trips background, image task and quality through apply and undo', async () => {
  await render({ background: 'transparent', quality: 'high' })
  expect(latest!.api.currentPreset()).toMatchObject({
    background: 'transparent',
    imageTask: 'generate',
    quality: 'high',
  })
  const next: PersonalApplication = {
    text: '另一个预设',
    config: { ...baseConfig, background: 'opaque', imageTask: 'generate', quality: 'low' },
    title: '另一个',
  }
  await act(async () => latest!.api.applyCollection(next))
  expect(latest!.state).toMatchObject({
    background: 'opaque',
    imageTask: 'generate',
    quality: 'low',
  })
  await act(async () => latest!.api.undoCollection())
  expect(latest!.state).toMatchObject({
    background: 'transparent',
    imageTask: 'generate',
    quality: 'high',
  })
})

it('restores upscale and falls back to defaults only for presets without new fields', async () => {
  await render({ imageTask: 'upscale' })
  expect(latest!.api.currentPreset()).toMatchObject({ imageTask: 'upscale' })
  const legacy: PersonalApplication = {
    text: '旧预设',
    config: { ...baseConfig },
    title: '旧预设',
  }
  await act(async () => latest!.api.applyCollection(legacy))
  expect(latest!.state).toMatchObject({
    background: 'auto',
    imageTask: 'generate',
    quality: 'auto',
  })
  await act(async () => latest!.api.undoCollection())
  expect(latest!.state).toMatchObject({ imageTask: 'upscale' })
})
