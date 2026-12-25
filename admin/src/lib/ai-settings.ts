import type { ModelCapabilities } from './admin'

export type EndpointPurpose = 'prompt' | 'image'
export type AIProtocol = 'openai_chat' | 'openai_images' | 'gemini_native'
export interface AIEndpoint {
  id: string
  updatedAt?: string
  name: string
  purpose: EndpointPurpose
  protocol: AIProtocol
  baseUrl: string
  model: string
  timeoutSeconds: number
  capabilities: Record<string, boolean>
  enabled: boolean
  isDefault: boolean
  apiKeyConfigured: boolean
  apiKeyMasked: string
  apiKey?: string
}
export type EndpointInput = Omit<AIEndpoint, 'id' | 'apiKeyConfigured' | 'apiKeyMasked'> & {
  apiKey?: string
}
export interface PromptTemplate {
  key: string
  name: string
  category: string
  content: string
  defaultContent: string
  enabled: boolean
  sortOrder: number
  description?: string
  variables?: string[]
}
export interface AIConnectionTest {
  success: boolean
  model: string
  responseTimeMs: number
  message: string
}

export const imageProtocolLabels: Record<AIProtocol, string> = {
  openai_images: 'OpenAI 图片接口',
  openai_chat: 'Chat 多模态图片接口',
  gemini_native: 'Gemini 原生接口',
}

export const imageProtocolHelp: Record<AIProtocol, { description: string; baseUrl: string }> = {
  openai_images: {
    description: '用于 OpenAI 官方或兼容 Images API 的中转站，支持生成与参考图编辑。',
    baseUrl: 'https://api.openai.com/v1',
  },
  openai_chat: {
    description: '用于通过 Chat Completions 返回图片的中转站，需确认支持多模态图片输出。',
    baseUrl: 'https://your-provider.example/v1',
  },
  gemini_native: {
    description: '用于 Gemini 官方或兼容 generateContent 原生协议的中转站。',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
}

export const imageEndpointPresets: Array<{
  id: string
  label: string
  name: string
  protocol: AIProtocol
  baseUrl: string
}> = [
  {
    id: 'openai',
    label: 'OpenAI 官方',
    name: 'OpenAI 官方',
    protocol: 'openai_images',
    baseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'gemini',
    label: 'Gemini 官方',
    name: 'Gemini 官方',
    protocol: 'gemini_native',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  { id: 'custom', label: '兼容中转站', name: '', protocol: 'openai_images', baseUrl: '' },
]

export const upstreamModelSuggestions: Record<AIProtocol, string[]> = {
  openai_images: ['gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2', 'gpt-image-1.5'],
  gemini_native: [
    'gemini-nano-banana-3',
    'gemini-nano-banana-2.1',
    'gemini-3-pro-image-preview',
    'gemini-2.5-flash-image',
  ],
  openai_chat: ['gpt-image-2.5-sunburst', 'gemini-nano-banana-3', 'gemini-nano-banana-2.1'],
}

export interface PublicModelPreset {
  id: string
  label: string
  name: string
  protocol: AIProtocol
  upstreamModelId: string
  usageHint: string
  capabilities: ModelCapabilities
}

export const publicModelPresets: PublicModelPreset[] = [
  {
    id: 'nano-banana-3',
    label: 'Nano Banana 3（旗舰）',
    name: 'Nano Banana 3',
    protocol: 'gemini_native',
    upstreamModelId: 'gemini-nano-banana-3',
    usageHint: '旗舰全能模型，支持高分辨率出图、精准局部遮罩编辑、透明底与原生高清放大。',
    capabilities: {
      aspectRatios: ['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'],
      resolutions: ['1K', '2K', '4K'],
      referenceImages: true,
      maskEditing: false,
      transparentBackground: true,
      upscale: true,
    },
  },
  {
    id: 'nano-banana-2-1',
    label: 'Nano Banana 2.1（极速）',
    name: 'Nano Banana 2.1',
    protocol: 'gemini_native',
    upstreamModelId: 'gemini-nano-banana-2.1',
    usageHint: '高性价比快速出图模型，支持多参考图与多轮编辑，适合批量试稿与日常创作。',
    capabilities: {
      aspectRatios: ['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'],
      resolutions: ['1K', '2K'],
      referenceImages: true,
      maskEditing: false,
      transparentBackground: false,
      upscale: false,
    },
  },
  {
    id: 'gpt-image-2-5-sunburst',
    label: 'GPT-Image 2.5 Sunburst（高质）',
    name: 'GPT-Image 2.5 Sunburst',
    protocol: 'openai_images',
    upstreamModelId: 'gpt-image-2.5-sunburst',
    usageHint: 'OpenAI 高画质旗舰模型，文字排版、商业光影与复杂指令遵循表现出色，支持透明底。',
    capabilities: {
      aspectRatios: ['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'],
      resolutions: ['1K', '2K', '4K'],
      referenceImages: true,
      maskEditing: false,
      transparentBackground: true,
      upscale: false,
      quality: 'high',
    },
  },
  {
    id: 'gpt-image-2-5-flare',
    label: 'GPT-Image 2.5 Flare（均衡）',
    name: 'GPT-Image 2.5 Flare',
    protocol: 'openai_images',
    upstreamModelId: 'gpt-image-2.5-flare',
    usageHint: 'OpenAI 均衡高速模型，响应更快、成本更低，适合电商日常出图与透明底素材。',
    capabilities: {
      aspectRatios: ['1:1', '2:3', '3:4', '4:3', '9:16', '16:9'],
      resolutions: ['1K', '2K'],
      referenceImages: true,
      maskEditing: false,
      transparentBackground: true,
      upscale: false,
      quality: 'medium',
    },
  },
]
