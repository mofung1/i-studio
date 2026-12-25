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
    id: 'fallback-coastal-creator',
    title: '地中海阳光灵感',
    category: 'AI 生图',
    source: '首页精选',
    imageUrl: '/images/marketing/hero/coastal-creator-2x.webp',
    prompt:
      '午后阳光下的地中海沿海小镇，错落有致的粉彩房屋与鲜花街道，一只黄色小机器人骑着薄荷绿踏板车穿过海边小路，手作微缩 3D 质感，温暖明亮，不出现文字。',
    href: '/studio?mode=general',
  },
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
  {
    id: 'fallback-flower-still-life',
    title: '奶油花束静物',
    category: 'AI 生图',
    source: '首页精选',
    imageUrl: '/images/marketing/sunny/gallery/flower-still-life.webp',
    prompt: '晨光穿过亚麻纱窗洒在手工陶瓷花瓶与奶油色洋桔梗花束上，柔和胶片颗粒与法式静物光影质感。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-little-art-shop',
    title: '街头小画廊',
    category: '插画艺术',
    source: '首页精选',
    imageUrl: '/images/marketing/sunny/gallery/little-art-shop.webp',
    prompt: '南欧阳光街角的微型艺术画廊店铺，木质橱窗陈列着彩色画作与绿植盆栽，温暖手作微缩插画风。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-coastal-detail',
    title: '海岸微缩建筑',
    category: '空间美学',
    source: '首页精选',
    imageUrl: '/images/marketing/gallery/coastal-detail-2x.webp',
    prompt: '蔚蓝地中海沿岸粉彩阶梯小屋与九重葛花墙，午后明亮光线与细腻微缩建筑材质。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-sunny-perfume',
    title: '日光琥珀香氛',
    category: '商品主图',
    source: '首页精选',
    imageUrl: '/images/marketing/sunny/commerce/perfume.webp',
    prompt: '极简透明玻璃香水瓶置于温润浅米石材台面，细腻折射焦散光影与柔和阴影轮廓。',
    href: studioToolUrl('commerce', 'product-main'),
  },
] as const

export const CARD_COUNT = 26
export const CONCAVE_CARD_COUNT = 42
export const INITIAL_EAGER_CARDS = 12
export const API_PAGE_SIZE = 48
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const ASPECT_CYCLE = ['3 / 4', '4 / 5', '1 / 1', '5 / 4'] as const
const SIZE_CYCLE = [1.08, 0.92, 1.0, 0.95, 1.12, 0.88, 1.04] as const

export const concaveNodes: readonly SphereNode[] = Array.from(
  { length: CONCAVE_CARD_COUNT },
  (_, i) => {
    const uy = 1 - ((i + 0.5) / CONCAVE_CARD_COUNT) * 2
    const radiusAtY = Math.sqrt(Math.max(0, 1 - uy * uy))
    const phi = i * GOLDEN_ANGLE
    return {
      id: `concave-node-${i}`,
      ux: Math.cos(phi) * radiusAtY,
      uy,
      uz: Math.sin(phi) * radiusAtY,
      sizeScale: SIZE_CYCLE[i % SIZE_CYCLE.length]!,
      aspect: ASPECT_CYCLE[i % ASPECT_CYCLE.length]!,
      phase: i * 0.68,
      hideOnMobile: i % 3 === 2,
    }
  },
)

const HERO_NOISE_PATTERNS = [
  '图表',
  '信息图',
  '表格',
  '导图',
  '流程图',
  '贴纸',
  '表情',
  'minecraft',
  '皮肤',
  '九宫格',
  '四宫格',
  '证件照',
  '试卷',
  '手写',
  '草稿',
  '排版',
  '截图',
  '直播',
  '抖音',
  '界面',
  '交互',
  '图标',
  '网页',
  '日历',
  '列表',
  '聊天',
  'ui',
  '线稿',
  '简笔画',
  '白底',
  '杂谈',
  '配信',
  '攻略',
  '副业',
  '副業',
  '教程',
  '月30万',
  '宣传',
  '文字',
  '字样',
  '海报',
  '漫画',
  '头像',
  'こんにちは',
]

/**
 * Keep noisy multi-grid sticker sheets, UI screenshots, and dense text charts out of the
 * primary 3D vault when rich visual photography, illustration, architecture, or commerce works are available.
 */
export function filterHeroArtworks(items: readonly PlanetArtwork[]): PlanetArtwork[] {
  const clean: PlanetArtwork[] = []
  const fallbackPool: PlanetArtwork[] = []
  for (const item of items) {
    const text = `${item.category} ${item.title} ${item.prompt}`.toLowerCase()
    if (HERO_NOISE_PATTERNS.some((kw) => text.includes(kw))) {
      fallbackPool.push(item)
    } else {
      clean.push(item)
    }
  }
  return clean.length >= 12 ? clean : [...clean, ...fallbackPool]
}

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
