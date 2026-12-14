import type { InspirationPrompt } from '@/components/workbench/use-inspiration-prompts'
import { apiBaseUrl } from '@/lib/api'
import { inspirationWorkbenchUrl } from '@/lib/inspiration-handoff'
import { defaultReturnPath as workbenchUrl } from '@/lib/navigation'
import { studioToolUrl } from '@/lib/studio-navigation'

export const loginUrl = `/login?next=${encodeURIComponent(workbenchUrl)}`

export const heroDockLinks = [
  { label: 'AI 生图', href: '/studio?mode=general' },
  { label: '商品主图', href: studioToolUrl('commerce', 'product-main') },
  { label: '产品精修', href: studioToolUrl('commerce', 'product-retouch') },
  { label: '服装组图', href: studioToolUrl('commerce', 'clothing-set') },
  { label: '作品画廊', href: '/inspiration' },
  { label: '图片反推', href: '/tools/image-to-prompt' },
] as const

export interface PlanetArtwork {
  id: string
  title: string
  category: string
  source: string
  imageUrl: string
  prompt: string
  href: string
  instructions?: string
  requiresReference?: boolean
}

export interface InspirationListResponse {
  prompts?: InspirationPrompt[]
  page?: number
  pageSize?: number
  total?: number
}

export interface SphereNode {
  id: string
  ux: number
  uy: number
  uz: number
  sizeScale: number
  aspect: string
  phase: number
  hideOnMobile: boolean
}

/**
 * Fallback curated artworks used only if /v1/inspiration/prompts fails or returns empty.
 */
export const fallbackArtworks: readonly PlanetArtwork[] = [
  {
    id: 'fallback-amber-perfume',
    title: '琥珀折射香水',
    category: '商品主图',
    source: '首页精选',
    imageUrl: '/images/marketing/ecommerce/amber-perfume.webp',
    prompt: '棱面玻璃琥珀香水瓶置于粗粝洞石台面，午后侧逆阳光穿过瓶身在石墙上投下璀璨金色焦散光斑，建筑感静物大片。',
    href: studioToolUrl('commerce', 'product-main'),
  },
  {
    id: 'fallback-skincare-olive',
    title: '橄榄绿磨砂面霜',
    category: '产品精修',
    source: '首页精选',
    imageUrl: '/images/marketing/commerce-2026-10-22/skincare-scene.webp',
    prompt: '深橄榄绿哑光瓶盖与磨砂玻璃面霜罐陈列在暖色洞石台面，背景有柔和橄榄枝叶与斜射窗光阴影，高级护肤商业摄影。',
    href: studioToolUrl('commerce', 'product-retouch'),
  },
  {
    id: 'fallback-conservatory',
    title: '未来玻璃温室',
    category: '建筑空间',
    source: '首页精选',
    imageUrl: '/images/marketing/hero/future-conservatory.webp',
    prompt: '圆形穹顶玻璃温室中庭，百年橄榄树被柔和天光勾勒出金色叶缘，平静浅水池倒映建筑拱门与云影，极简超写实空间美学。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-editorial-fashion',
    title: '质感西装肖像',
    category: '人像时尚',
    source: '首页精选',
    imageUrl: '/images/marketing/hero/editorial-fashion.webp',
    prompt: '深海蓝精纺西装与米白衬衫穿搭，自然柔和的建筑侧窗光勾勒发丝与面部立体质感，高级杂志封面级时尚人像。',
    href: studioToolUrl('commerce', 'clothing-set'),
  },
  {
    id: 'fallback-leather-bag',
    title: '雾蓝真皮手袋',
    category: '商品主图',
    source: '首页精选',
    imageUrl: '/images/marketing/ecommerce/leather-accessory.webp',
    prompt: '雾霾蓝粒面牛皮方扣手袋置于洞石基座，自然光影与树叶斑驳投影落在灰蓝石墙上，凸显细腻皮质走线与金属扣光泽。',
    href: studioToolUrl('commerce', 'product-main'),
  },
  {
    id: 'fallback-sculptural-light',
    title: '雕塑感金属台灯',
    category: '室内静物',
    source: '首页精选',
    imageUrl: '/images/marketing/ecommerce/sculptural-light.webp',
    prompt: '奶白弧面灯罩与拉丝不锈钢底座台灯置于洞石圆桌，旁侧亚麻窗帘透出柔和日光，温暖宁静的现代主义家居静物摄影。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-coffee-ritual',
    title: '晨光手冲咖啡',
    category: '生活静物',
    source: '首页精选',
    imageUrl: '/images/marketing/ecommerce/coffee-ritual.webp',
    prompt: '哑光黑咖啡豆自立袋与粗陶咖啡杯陈列于深色胡桃木桌，暖阳斜照在肌理灰泥墙面，散发静谧克制的精品咖啡品牌质感。',
    href: studioToolUrl('commerce', 'product-main'),
  },
  {
    id: 'fallback-chromatic-fashion',
    title: '红墙建筑穿搭',
    category: '服装组图',
    source: '首页精选',
    imageUrl: '/images/marketing/tool-showcase/chromatic-fashion.webp',
    prompt: '克莱因蓝廓形西装行走在赤陶红极简几何建筑庭院，晴朗蓝天与锐利日光建筑投影形成强烈视觉张力，高端时装大片。',
    href: studioToolUrl('commerce', 'clothing-set'),
  },
  {
    id: 'fallback-chromatic-product',
    title: '钴蓝镜面香水',
    category: '产品精修',
    source: '首页精选',
    imageUrl: '/images/marketing/tool-showcase/chromatic-product.webp',
    prompt: '深钴蓝厚底方瓶香水置于暖橙几何台座，镜面球形金属盖映出蓝天建筑倒影，玻璃折射清澈通透的高饱和视觉大片。',
    href: studioToolUrl('commerce', 'product-retouch'),
  },
] as const

export const CARD_COUNT = 26
export const INITIAL_EAGER_CARDS = 8
export const API_PAGE_SIZE = 48
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const ASPECT_CYCLE = ['3 / 4', '4 / 5', '1 / 1', '5 / 4'] as const
const SIZE_CYCLE = [1.14, 0.86, 1.0, 0.92, 1.18, 0.82, 1.06] as const

// Fibonacci sphere nodes: evenly distributed around a 3D globe from pole to pole
export const sphereNodes: readonly SphereNode[] = Array.from({ length: CARD_COUNT }, (_, i) => {
  const uy = 1 - ((i + 0.5) / CARD_COUNT) * 2
  const radiusAtY = Math.sqrt(Math.max(0, 1 - uy * uy))
  const phi = i * GOLDEN_ANGLE
  return {
    id: `planet-node-${i}`,
    ux: Math.cos(phi) * radiusAtY,
    uy,
    uz: Math.sin(phi) * radiusAtY,
    sizeScale: SIZE_CYCLE[i % SIZE_CYCLE.length]!,
    aspect: ASPECT_CYCLE[i % ASPECT_CYCLE.length]!,
    phase: i * 0.72,
    hideOnMobile: i % 3 === 2,
  }
})

// Single continuous italic calligraphic path spelling "iStudio" on viewBox 0 0 640 180
export const ISTUDIO_CALLIGRAPHY_PATH = [
  // i
  'M 38 106 C 48 96 58 84 64 78 C 58 96 50 118 52 124 C 54 130 68 126 84 114',
  // S (capital italic S)
  'C 114 90 156 62 164 46 C 170 34 140 30 120 40 C 102 50 100 66 116 76 C 134 86 158 94 154 112 C 150 130 120 136 98 126 C 88 121 92 110 106 112 C 128 115 162 118 184 106',
  // t
  'C 198 96 212 62 222 40 C 214 68 202 106 202 122 C 202 132 220 128 240 112',
  // u
  'C 250 104 258 90 264 80 C 258 98 252 118 256 125 C 260 132 280 124 298 102 C 304 94 308 86 312 80 C 306 98 300 118 304 125 C 308 132 324 126 340 112',
  // d
  'C 350 102 366 82 384 82 C 394 82 396 90 392 98 C 384 114 366 130 354 126 C 344 122 346 102 362 90 C 378 78 398 86 404 94 C 412 76 422 50 428 36 C 420 64 406 108 406 123 C 406 132 422 128 438 112',
  // i
  'C 448 102 456 90 462 80 C 456 98 448 118 450 124 C 452 130 468 128 486 114',
  // o + graceful finishing sweep
  'C 502 102 522 80 546 80 C 568 80 576 96 566 114 C 556 130 532 134 516 124 C 502 114 508 94 526 84 C 546 74 574 82 598 76',
].join(' ')

const INTRO_SEEN_STORAGE_KEY = 'istudio:home-intro-date'

function getLocalDateKey(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function shouldSkipIntroToday(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get('intro') === '1') return false
    const today = getLocalDateKey()
    const seen = window.localStorage.getItem(INTRO_SEEN_STORAGE_KEY)
    if (seen === today) return true
    window.localStorage.setItem(INTRO_SEEN_STORAGE_KEY, today)
    return false
  } catch {
    return false
  }
}

function resolveImageUrl(imageUrl: string): string {
  return imageUrl.startsWith('/') ? `${apiBaseUrl}${imageUrl}` : imageUrl
}

export function toPlanetArtwork(item: InspirationPrompt): PlanetArtwork {
  return {
    id: item.id,
    title: item.title || '灵感作品',
    category: item.category || '灵感广场',
    source: item.source || '发现灵感',
    imageUrl: resolveImageUrl(item.imageUrl),
    prompt: item.prompt,
    href: inspirationWorkbenchUrl(item.id),
    instructions: item.instructions,
    requiresReference: item.requiresReference,
  }
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function promptSeed(item: PlanetArtwork) {
  return {
    title: item.title,
    prompt: item.prompt,
    source: item.source || '发现灵感',
    favorite: true,
  }
}

export function preloadImages(items: readonly PlanetArtwork[]) {
  if (typeof window === 'undefined') return
  for (const item of items) {
    const img = new window.Image()
    img.decoding = 'async'
    img.src = item.imageUrl
  }
}
