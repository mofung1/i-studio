'use client'

import Link from 'next/link'
import { ArrowRight, ArrowUpRight, Check, Copy, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAccount } from '@/components/account-provider'
import { SavePersonalPrompt } from '@/components/save-personal-prompt'
import type { InspirationPrompt } from '@/components/workbench/use-inspiration-prompts'
import { apiBaseUrl } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { inspirationWorkbenchUrl } from '@/lib/inspiration-handoff'
import { defaultReturnPath as workbenchUrl } from '@/lib/navigation'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-cinema-hero.module.css'

const loginUrl = `/login?next=${encodeURIComponent(workbenchUrl)}`

const heroDockLinks = [
  { label: 'AI 生图', href: '/studio?mode=general' },
  { label: '商品主图', href: studioToolUrl('commerce', 'product-main') },
  { label: '产品精修', href: studioToolUrl('commerce', 'product-retouch') },
  { label: '服装组图', href: studioToolUrl('commerce', 'clothing-set') },
  { label: '作品画廊', href: '/inspiration' },
  { label: '图片反推', href: '/tools/image-to-prompt' },
] as const

interface PlanetArtwork {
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

interface InspirationListResponse {
  prompts?: InspirationPrompt[]
  page?: number
  pageSize?: number
  total?: number
}

interface SphereNode {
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
const fallbackArtworks: readonly PlanetArtwork[] = [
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

const CARD_COUNT = 26
const INITIAL_EAGER_CARDS = 8 // Only front-hemisphere cards load eagerly; remaining cards lazy-load
const API_PAGE_SIZE = 48 // Single initial page already supplies nearly 2x CARD_COUNT
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const ASPECT_CYCLE = ['3 / 4', '4 / 5', '1 / 1', '5 / 4'] as const
const SIZE_CYCLE = [1.14, 0.86, 1.0, 0.92, 1.18, 0.82, 1.06] as const

// Fibonacci sphere nodes: evenly distributed around a 3D globe from pole to pole
const sphereNodes: readonly SphereNode[] = Array.from({ length: CARD_COUNT }, (_, i) => {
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
const ISTUDIO_CALLIGRAPHY_PATH = [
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

// Non-blocking Signature Choreography Timings (ms):
// Brand wordmark & primary CTA are immediately visible on first paint (zero LCP blocking).
// 0 ~ 950ms    : Luminous pen-tip traces the calligraphic "iStudio" accent (first visit of the day)
// 450 ~ 1600ms : Inspiration cards erupt smoothly from behind the brand into orbit
// 950 ~ 1350ms : Handwritten accent dissolves gracefully
const INTRO_SEEN_STORAGE_KEY = 'istudio:home-intro-date'
const TRACE_END_MS = 950
const TRACE_FADE_END_MS = 1350
const BANG_START_MS = 450
const BANG_DURATION_MS = 1150
const IMPLODE_DURATION_MS = 480
const STEADY_YAW_SPEED = 0.11 // calm planetary rotation (~57s per revolution)

function getLocalDateKey(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function shouldSkipIntroToday(): boolean {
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

function toPlanetArtwork(item: InspirationPrompt): PlanetArtwork {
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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function promptSeed(item: PlanetArtwork) {
  return {
    title: item.title,
    prompt: item.prompt,
    source: item.source || '发现灵感',
    favorite: true,
  }
}

function preloadImages(items: readonly PlanetArtwork[]) {
  if (typeof window === 'undefined') return
  for (const item of items) {
    const img = new window.Image()
    img.decoding = 'async'
    img.src = item.imageUrl
  }
}

export function HomeCinemaHero({ brandName = 'iStudio' }: { brandName?: string }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const traceWrapRef = useRef<HTMLDivElement>(null)
  const traceStrokesRef = useRef<SVGGElement>(null)
  const traceGlowPathRef = useRef<SVGPathElement>(null)
  const traceCorePathRef = useRef<SVGPathElement>(null)
  const traceTipRef = useRef<SVGGElement>(null)
  const traceDot1Ref = useRef<SVGCircleElement>(null)
  const traceCrossRef = useRef<SVGPathElement>(null)
  const traceDot2Ref = useRef<SVGCircleElement>(null)
  const centerRef = useRef<HTMLDivElement>(null)
  const blurHaloRef = useRef<HTMLDivElement>(null)
  const dockWrapRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([])
  const skipIntroRef = useRef<boolean | null>(null)
  const hoveredIndexRef = useRef<number | null>(null)
  const zoomedOpenRef = useRef(false)

  // Live inspiration API pool + continuous background pagination
  const poolRef = useRef<PlanetArtwork[]>([...fallbackArtworks])
  const hasLiveDataRef = useRef(false)
  const pageRef = useRef(0)
  const hasMoreRef = useRef(true)
  const fetchingRef = useRef(false)
  const nextArtworkCursorRef = useRef(CARD_COUNT)
  const backSwappedRef = useRef<boolean[]>(Array.from({ length: CARD_COUNT }, () => false))

  // Shuffle implode->re-explode trigger state
  const shufflePhaseRef = useRef<'idle' | 'imploding'>('idle')
  const shuffleTimerRef = useRef(0)

  const { account } = useAccount()

  const [slotArtworks, setSlotArtworks] = useState<PlanetArtwork[]>(() =>
    Array.from({ length: CARD_COUNT }, (_, i) => fallbackArtworks[i % fallbackArtworks.length]!),
  )
  const [zoomedCard, setZoomedCard] = useState<PlanetArtwork | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copiedTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    zoomedOpenRef.current = zoomedCard !== null
  }, [zoomedCard])

  useEffect(() => {
    return () => window.clearTimeout(copiedTimer.current)
  }, [])

  // Close zoomed spotlight card on Escape
  useEffect(() => {
    if (!zoomedCard) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setZoomedCard(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [zoomedCard])

  // Fetch generous batches from /v1/inspiration/prompts (pageSize=48)
  const fetchInspirationPage = useCallback(
    async (targetPage: number, signal?: AbortSignal): Promise<boolean> => {
      if (fetchingRef.current) return false
      fetchingRef.current = true
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(API_PAGE_SIZE),
        })
        const response = await fetch(`${apiBaseUrl}/v1/inspiration/prompts?${params.toString()}`, {
          signal,
        })
        if (!response.ok) return false
        const data = (await response.json()) as InspirationListResponse
        if (signal?.aborted) return false

        const incoming = (data.prompts ?? [])
          .filter((item) => Boolean(item.imageUrl && item.imageUrl.trim()))
          .map(toPlanetArtwork)

        const serverPage = data.page ?? targetPage
        const serverPageSize = data.pageSize ?? API_PAGE_SIZE
        const serverTotal = data.total ?? 0
        pageRef.current = serverPage
        hasMoreRef.current =
          (data.prompts?.length ?? 0) > 0 &&
          serverPage >= targetPage &&
          serverPage * serverPageSize < serverTotal

        if (incoming.length === 0) return false

        if (!hasLiveDataRef.current) {
          hasLiveDataRef.current = true
          poolRef.current = incoming
          // Pre-decode only the initial front-hemisphere cards to avoid saturating bandwidth on first load
          preloadImages(incoming.slice(0, INITIAL_EAGER_CARDS))
          const initialBatch = Array.from(
            { length: CARD_COUNT },
            (_, i) => incoming[i % incoming.length]!,
          )
          nextArtworkCursorRef.current = Math.min(CARD_COUNT, incoming.length)
          setSlotArtworks(initialBatch)
        } else {
          const merged = new Map<string, PlanetArtwork>()
          for (const item of poolRef.current) merged.set(item.id, item)
          for (const item of incoming) merged.set(item.id, item)
          poolRef.current = [...merged.values()]
        }
        return hasMoreRef.current
      } catch {
        // Silently keep existing pool / fallback artworks if network fails
        return false
      } finally {
        fetchingRef.current = false
      }
    },
    [],
  )

  // Fetch page 1 on mount; subsequent pages load lazily during back-swaps or shuffle
  useEffect(() => {
    const controller = new AbortController()
    void fetchInspirationPage(1, controller.signal)
    return () => controller.abort()
  }, [fetchInspirationPage])

  // Single 60fps rAF loop powering:
  // Beat 1 (0 ~ 1.85s): Luminous pen-tip traces calligraphic "iStudio" SVG light trail
  // Beat 2 (1.85s ~ 2.15s): Signature glows & hands off seamlessly to the real centered iStudio wordmark
  // Beat 3 (2.10s+): Big Bang explosion of 26 real cards into the giant orbiting planet + perpetual gentle orbit
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const coarsePointer = window.matchMedia('(pointer: coarse)')

    if (skipIntroRef.current === null) {
      skipIntroRef.current = shouldSkipIntroToday()
    }
    const skipIntro = skipIntroRef.current

    let targetPointerX = 0
    let targetPointerY = 0
    let pointerX = 0
    let pointerY = 0
    let yawAngle = 0
    let speedFactor = 1
    let elapsedMs = reducedMotion
      ? BANG_START_MS + BANG_DURATION_MS + 100
      : skipIntro
        ? BANG_START_MS
        : 0
    let pausedUntil = 0
    let lastTime = performance.now()
    let rafId = 0
    let isInView = true
    let stageWidth = stage.clientWidth || window.innerWidth
    let stageHeight = stage.clientHeight || window.innerHeight

    const syncStageSize = () => {
      stageWidth = stage.clientWidth || window.innerWidth
      stageHeight = stage.clientHeight || window.innerHeight
    }

    // Measure SVG calligraphic path once for crisp 60fps stroke-dashoffset & tip tracking
    const totalPathLen = traceCorePathRef.current?.getTotalLength() ?? 1600
    if (traceGlowPathRef.current) {
      traceGlowPathRef.current.style.strokeDasharray = `${totalPathLen}`
      traceGlowPathRef.current.style.strokeDashoffset = `${totalPathLen}`
    }
    if (traceCorePathRef.current) {
      traceCorePathRef.current.style.strokeDasharray = `${totalPathLen}`
      traceCorePathRef.current.style.strokeDashoffset = `${totalPathLen}`
    }

    const updateTraceOverlay = () => {
      const wrap = traceWrapRef.current
      if (!wrap) return

      if (reducedMotion || skipIntro || elapsedMs > TRACE_FADE_END_MS) {
        wrap.style.opacity = '0'
        wrap.style.visibility = 'hidden'
        return
      }

      wrap.style.visibility = 'visible'

      const traceP = Math.max(0, Math.min(1, elapsedMs / TRACE_END_MS))
      // Gentle sinusoidal calligraphy pacing: smooth start, flowing body, poised finish
      const easedTrace =
        traceP < 0.5
          ? 0.5 * Math.pow(2 * traceP, 1.35)
          : 1 - 0.5 * Math.pow(2 * (1 - traceP), 1.35)

      const drawnLen = totalPathLen * easedTrace
      const offset = Math.max(0, totalPathLen - drawnLen)

      if (traceGlowPathRef.current) {
        traceGlowPathRef.current.style.strokeDashoffset = `${offset.toFixed(2)}`
      }
      if (traceCorePathRef.current) {
        traceCorePathRef.current.style.strokeDashoffset = `${offset.toFixed(2)}`
      }

      // Position the glowing meteor pen-tip right at the leading edge of the stroke
      if (traceTipRef.current && traceCorePathRef.current) {
        if (traceP > 0.005 && elapsedMs <= BANG_START_MS) {
          const pt = traceCorePathRef.current.getPointAtLength(drawnLen)
          const tipFade =
            elapsedMs <= TRACE_END_MS
              ? 1
              : Math.max(0, 1 - (elapsedMs - TRACE_END_MS) / (BANG_START_MS - TRACE_END_MS))
          traceTipRef.current.setAttribute('transform', `translate(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)})`)
          traceTipRef.current.style.opacity = tipFade.toFixed(3)
        } else {
          traceTipRef.current.style.opacity = '0'
        }
      }

      // Light up the two i-dots and t-crossbar right as the stroke passes each letter
      if (traceDot1Ref.current) {
        const d1 = Math.max(0, Math.min(1, (traceP - 0.1) / 0.08))
        traceDot1Ref.current.style.opacity = d1.toFixed(3)
      }
      if (traceCrossRef.current) {
        const tc = Math.max(0, Math.min(1, (traceP - 0.42) / 0.09))
        traceCrossRef.current.style.opacity = tc.toFixed(3)
      }
      if (traceDot2Ref.current) {
        const d2 = Math.max(0, Math.min(1, (traceP - 0.8) / 0.08))
        traceDot2Ref.current.style.opacity = d2.toFixed(3)
      }

      // Slowly, gracefully dissolve the hand-drawn signature (1800..2650ms)
      if (traceStrokesRef.current) {
        if (elapsedMs <= TRACE_END_MS) {
          traceStrokesRef.current.style.opacity = '1'
        } else if (elapsedMs <= TRACE_FADE_END_MS) {
          const p = (elapsedMs - TRACE_END_MS) / (TRACE_FADE_END_MS - TRACE_END_MS)
          const smoothFade = 1 - p * p * (3 - 2 * p)
          traceStrokesRef.current.style.opacity = smoothFade.toFixed(3)
        } else {
          traceStrokesRef.current.style.opacity = '0'
        }
      }

      wrap.style.opacity = '1'
    }

    const renderFrame = (dtMs: number, isStatic: boolean) => {
      const dtSec = dtMs / 1000
      const w = stageWidth
      const h = stageHeight
      const isNarrow = w <= 720

      pointerX += (targetPointerX - pointerX) * 0.055
      pointerY += (targetPointerY - pointerY) * 0.055

      updateTraceOverlay()

      // Handle "换一批" implode -> swap -> re-explode cycle
      let expansion = 1
      let brandReveal = 1

      if (!isStatic && shufflePhaseRef.current === 'imploding') {
        shuffleTimerRef.current += dtMs
        const p = Math.min(1, shuffleTimerRef.current / IMPLODE_DURATION_MS)
        const implodeEase = p * p * (3 - 2 * p)
        expansion = 1 - implodeEase
        brandReveal = Math.max(0.25, 1 - implodeEase * 0.75)

        if (p >= 1) {
          const pool = poolRef.current
          if (pool.length > 0) {
            const start = nextArtworkCursorRef.current
            const batch = Array.from(
              { length: CARD_COUNT },
              (_, i) => pool[(start + i) % pool.length]!,
            )
            nextArtworkCursorRef.current = start + CARD_COUNT
            setSlotArtworks(batch)
            if (
              hasLiveDataRef.current &&
              hasMoreRef.current &&
              !fetchingRef.current &&
              nextArtworkCursorRef.current >= pool.length - CARD_COUNT
            ) {
              void fetchInspirationPage(pageRef.current + 1)
            }
          }
          shufflePhaseRef.current = 'idle'
          shuffleTimerRef.current = 0
          elapsedMs = BANG_START_MS
          expansion = 0
        }
      } else if (!isStatic) {
        // Keep wordmark & CTAs immediately readable on first paint (zero LCP delay)
        brandReveal = 1

        // Cards erupt smoothly from behind iStudio into the orbiting planet
        const bangRaw = Math.max(0, Math.min(1, (elapsedMs - BANG_START_MS) / BANG_DURATION_MS))
        expansion =
          bangRaw <= 0
            ? 0
            : bangRaw >= 1
              ? 1
              : 1 - Math.pow(1 - bangRaw, 4) + Math.sin(bangRaw * Math.PI) * 0.05 * (1 - bangRaw)
      }

      // Sync centered brand wordmark & frosted blur halo
      if (centerRef.current) {
        const brandScale = 0.96 + 0.04 * brandReveal
        centerRef.current.style.opacity = brandReveal.toFixed(3)
        centerRef.current.style.transform = `scale(${brandScale.toFixed(4)})`
      }
      if (blurHaloRef.current) {
        const haloScale = 0.8 + 0.2 * brandReveal
        blurHaloRef.current.style.opacity = brandReveal.toFixed(3)
        blurHaloRef.current.style.transform = `translate(-50%, -50%) scale(${haloScale.toFixed(4)})`
      }
      if (dockWrapRef.current) {
        const dockRaw = isStatic
          ? 1
          : Math.max(0, Math.min(1, (elapsedMs - (BANG_START_MS + 100)) / 900))
        const dockEase = 1 - Math.pow(1 - dockRaw, 3)
        const dockY = (1 - dockEase) * 16
        dockWrapRef.current.style.opacity = dockEase.toFixed(3)
        dockWrapRef.current.style.transform = `translate3d(-50%, ${dockY.toFixed(2)}px, 0)`
      }

      // Smoothly slow down planetary rotation on hover or pause while a card is zoomed
      const targetSpeed = zoomedOpenRef.current ? 0 : hoveredIndexRef.current !== null ? 0.12 : 1
      speedFactor += (targetSpeed - speedFactor) * 0.08

      // Energetic spin during the burst, settling into calm planetary orbit
      const baseSpin =
        shufflePhaseRef.current === 'imploding'
          ? 2.8
          : lerp(1.9, STEADY_YAW_SPEED, Math.min(1, expansion))

      if (!isStatic) {
        yawAngle += baseSpin * speedFactor * dtSec
      }

      // Subtle ambient light drift
      const t = elapsedMs * 0.00024
      stage.style.setProperty('--lx', `${(Math.sin(t * 0.7) * 2.2 + pointerX * 3.0).toFixed(2)}%`)
      stage.style.setProperty('--ly', `${(Math.cos(t * 0.6) * 1.4 + pointerY * 2.0).toFixed(2)}%`)

      // Planetary radii: erupt straight from behind centered iStudio -> full-viewport orbital shell
      const macroRx = Math.min(w * (isNarrow ? 0.44 : 0.45), 650)
      const macroRy = Math.min(h * (isNarrow ? 0.38 : 0.41), 395)

      const curRx = macroRx * expansion
      const curRy = macroRy * expansion

      // Tilted planetary axis + subtle mouse orbital parallax
      const yaw = yawAngle + pointerX * 0.28 * Math.min(1, expansion)
      const pitch =
        0.2 +
        (isStatic ? 0 : Math.sin(elapsedMs * 0.00028) * 0.07) -
        pointerY * 0.2 * Math.min(1, expansion)
      const cosY = Math.cos(yaw)
      const sinY = Math.sin(yaw)
      const cosP = Math.cos(pitch)
      const sinP = Math.sin(pitch)

      const backSwaps: number[] = []
      const clampedExp = Math.max(0, Math.min(1, expansion))

      for (let i = 0; i < CARD_COUNT; i++) {
        const el = cardRefs.current[i]
        if (!el) continue

        // Stay completely hidden while the calligraphic iStudio light trace is writing
        if (clampedExp <= 0.001) {
          el.style.opacity = '0'
          continue
        }

        const node = sphereNodes[i]!

        // 3D sphere rotation
        const x1 = node.ux * cosY - node.uz * sinY
        const z1 = node.ux * sinY + node.uz * cosY
        const y2 = node.uy * cosP - z1 * sinP
        const z2 = node.uy * sinP + z1 * cosP
        const x2 = x1

        const depth01 = (z2 + 1) * 0.5 // 0 = far back, 1 = closest front

        // Silent live-API refresh when a card glides behind the back pole (z2 < -0.84)
        if (!isStatic && clampedExp > 0.95 && !zoomedOpenRef.current) {
          if (z2 < -0.84 && !backSwappedRef.current[i]) {
            backSwappedRef.current[i] = true
            backSwaps.push(i)
          } else if (z2 > -0.3) {
            backSwappedRef.current[i] = false
          }
        }

        // Gentle radial clearing around the centered brand once expanded
        const r2d = Math.hypot(x2, y2)
        let repel = 1
        if (clampedExp > 0 && z2 > -0.15 && r2d < 0.62) {
          const proximity = 1 - r2d / 0.62
          repel = 1 + proximity * proximity * 0.44 * clampedExp
        }

        const floatBob = isStatic
          ? 0
          : Math.sin(elapsedMs * 0.00095 + node.phase) * (5 * clampedExp)

        const x = x2 * curRx * repel
        const y = y2 * curRy * repel + floatBob

        // Burst smoothly straight out from behind the brand -> varied full-size orbital cards
        const macroScale = (0.58 + depth01 * 0.52) * node.sizeScale
        const baseScale = lerp(0.06, macroScale, clampedExp)

        // True spherical tangent orientation
        const rotY = x2 * (isNarrow ? 34 : 46)
        const rotX = -y2 * (isNarrow ? 22 : 28)

        // Depth opacity emerging cleanly on burst
        const centerFade =
          clampedExp > 0.3 && r2d < 0.46 ? 0.38 + (r2d / 0.46) * 0.62 : 1
        const burstFade = Math.min(1, clampedExp * 4.5)
        const macroOpacity = (0.22 + Math.pow(depth01, 1.35) * 0.78) * centerFade
        const baseOpacity = macroOpacity * burstFade

        const baseZ = z2 < 0 ? Math.round(6 + depth01 * 24) : Math.round(36 + depth01 * 16)

        const isHovered = hoveredIndexRef.current === i && clampedExp > 0.85 && !zoomedOpenRef.current
        const liftY = isHovered ? -14 : 0
        const finalScale = isHovered ? Math.max(baseScale * 1.18, 1.05) : baseScale
        const finalRotY = isHovered ? rotY * 0.12 : rotY
        const finalRotX = isHovered ? rotX * 0.12 : rotX
        const finalOpacity = isHovered ? 1 : baseOpacity
        const finalZ = isHovered ? 64 : baseZ

        el.style.transform = `translate3d(${x.toFixed(2)}px, ${(y + liftY).toFixed(2)}px, 0) scale(${finalScale.toFixed(4)}) perspective(1100px) rotateY(${finalRotY.toFixed(2)}deg) rotateX(${finalRotX.toFixed(2)}deg)`
        el.style.opacity = finalOpacity.toFixed(3)
        el.style.zIndex = String(finalZ)
      }

      // Silently feed fresh live inspiration cards into back-hemisphere nodes
      if (backSwaps.length > 0 && hasLiveDataRef.current) {
        const pool = poolRef.current
        if (pool.length > CARD_COUNT) {
          setSlotArtworks((prev) => {
            const next = [...prev]
            for (const slotIdx of backSwaps) {
              const candidate = pool[nextArtworkCursorRef.current % pool.length]!
              nextArtworkCursorRef.current += 1
              next[slotIdx] = candidate
            }
            return next
          })
          if (
            hasMoreRef.current &&
            !fetchingRef.current &&
            nextArtworkCursorRef.current >= pool.length - CARD_COUNT
          ) {
            void fetchInspirationPage(pageRef.current + 1)
          }
        }
      }
    }

    if (reducedMotion) {
      syncStageSize()
      renderFrame(0, true)
      const onResize = () => {
        syncStageSize()
        renderFrame(0, true)
      }
      window.addEventListener('resize', onResize, { passive: true })
      return () => window.removeEventListener('resize', onResize)
    }

    const startLoop = () => {
      if (rafId || document.hidden || !isInView) return
      lastTime = performance.now()
      rafId = window.requestAnimationFrame(tick)
    }

    const stopLoop = () => {
      if (!rafId) return
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }

    const tick = (now: number) => {
      rafId = 0
      if (document.hidden || !isInView) return
      const dtMs = Math.min(now - lastTime, 48)
      lastTime = now

      if (now >= pausedUntil) {
        elapsedMs += dtMs
        renderFrame(dtMs, false)
      }

      rafId = window.requestAnimationFrame(tick)
    }

    syncStageSize()
    renderFrame(0, false)
    startLoop()

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncStageSize()
          })
        : null
    resizeObserver?.observe(stage)

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const visible = entries.some((entry) => entry.isIntersecting)
              isInView = visible
              if (visible) {
                startLoop()
              } else {
                stopLoop()
              }
            },
            { threshold: 0.01 },
          )
        : null
    intersectionObserver?.observe(stage)

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop()
      } else {
        startLoop()
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (coarsePointer.matches || !stageWidth || !stageHeight) return
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      targetPointerX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      targetPointerY = ((event.clientY - rect.top) / rect.height) * 2 - 1
    }

    const onPointerLeave = () => {
      targetPointerX = 0
      targetPointerY = 0
    }

    const onThemeChange = () => {
      pausedUntil = performance.now() + 540
    }

    stage.addEventListener('pointermove', onPointerMove, { passive: true })
    stage.addEventListener('pointerleave', onPointerLeave, { passive: true })
    window.addEventListener('resize', syncStageSize, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('istudio-theme-change', onThemeChange)

    return () => {
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('resize', syncStageSize)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('istudio-theme-change', onThemeChange)
      stopLoop()
    }
  }, [fetchInspirationPage])

  function handleShuffle() {
    if (shufflePhaseRef.current === 'imploding') return
    shufflePhaseRef.current = 'imploding'
    shuffleTimerRef.current = 0
  }

  async function handleCopy(card: PlanetArtwork) {
    try {
      await copyText(card.prompt)
      setCopiedId(card.id)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      // Ignore clipboard failure silently
    }
  }

  return (
    <section
      id="inspiration-feed"
      tabIndex={-1}
      className={styles.heroSection}
      aria-label={`${brandName} 灵感门户`}
    >
      <div ref={stageRef} className={styles.stage}>
        {/* Dual-mode atmospheric lighting: Morning Sunlight (Light) / Overhead Gallery Spotlight (Dark) */}
        <div className={styles.ambientLight} aria-hidden="true" />

        {/* Calligraphic iStudio light-trace SVG opening (writes iStudio -> triggers Big Bang) */}
        <div ref={traceWrapRef} className={styles.traceStage} aria-hidden="true">
          <svg
            className={styles.traceSvg}
            viewBox="0 0 640 180"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <filter id="istudio-trace-glow" x="-25%" y="-45%" width="150%" height="190%">
                <feGaussianBlur stdDeviation="5.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <radialGradient id="istudio-tip-aura" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--paper, #ffffff)" stopOpacity="1" />
                <stop offset="32%" stopColor="var(--accent, #4d7c0f)" stopOpacity="0.92" />
                <stop offset="100%" stopColor="var(--accent, #4d7c0f)" stopOpacity="0" />
              </radialGradient>
            </defs>

            <g ref={traceStrokesRef}>
              {/* Soft outer luminous aura stroke */}
              <path
                ref={traceGlowPathRef}
                d={ISTUDIO_CALLIGRAPHY_PATH}
                stroke="var(--accent, #4d7c0f)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.32"
                filter="url(#istudio-trace-glow)"
              />

              {/* Crisp calligraphic ink-of-light core stroke */}
              <path
                ref={traceCorePathRef}
                d={ISTUDIO_CALLIGRAPHY_PATH}
                stroke="var(--accent, #4d7c0f)"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                filter="url(#istudio-trace-glow)"
              />

              {/* Calligraphic accents: first i-dot, t-crossbar, second i-dot */}
              <circle
                ref={traceDot1Ref}
                cx="70"
                cy="56"
                r="3.2"
                fill="var(--accent, #4d7c0f)"
                filter="url(#istudio-trace-glow)"
                style={{ opacity: 0 }}
              />
              <path
                ref={traceCrossRef}
                d="M 188 70 Q 214 66 238 64"
                stroke="var(--accent, #4d7c0f)"
                strokeWidth="3"
                strokeLinecap="round"
                filter="url(#istudio-trace-glow)"
                style={{ opacity: 0 }}
              />
              <circle
                ref={traceDot2Ref}
                cx="468"
                cy="56"
                r="3.2"
                fill="var(--accent, #4d7c0f)"
                filter="url(#istudio-trace-glow)"
                style={{ opacity: 0 }}
              />

              {/* Luminous meteor pen-tip riding the live leading edge */}
              <g ref={traceTipRef} style={{ opacity: 0 }}>
                <circle cx="0" cy="0" r="18" fill="url(#istudio-tip-aura)" />
                <circle cx="0" cy="0" r="3.4" fill="var(--accent, #4d7c0f)" />
              </g>
            </g>
          </svg>
        </div>

        {/* 3D Cosmic Inspiration Planet (erupts from behind centered iStudio) */}
        <div className={styles.planetField}>
          {sphereNodes.map((node, index) => {
            const artwork = slotArtworks[index]!
            return (
              <button
                key={node.id}
                ref={(el) => {
                  cardRefs.current[index] = el
                }}
                type="button"
                className={[
                  styles.planetCard,
                  node.hideOnMobile ? styles.hideMobile : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-label={`放大查看灵感：${artwork.title}`}
                aria-haspopup="dialog"
                onClick={() => setZoomedCard(artwork)}
                onPointerEnter={() => {
                  hoveredIndexRef.current = index
                }}
                onPointerLeave={() => {
                  if (hoveredIndexRef.current === index) {
                    hoveredIndexRef.current = null
                  }
                }}
                onFocus={() => {
                  hoveredIndexRef.current = index
                }}
                onBlur={() => {
                  if (hoveredIndexRef.current === index) {
                    hoveredIndexRef.current = null
                  }
                }}
                style={{
                  aspectRatio: node.aspect,
                }}
              >
                <span className={styles.planetInner}>
                  <img
                    src={artwork.imageUrl}
                    alt={artwork.title}
                    loading={index < INITIAL_EAGER_CARDS ? 'eager' : 'lazy'}
                    fetchPriority={index < INITIAL_EAGER_CARDS ? 'high' : 'low'}
                    decoding="async"
                    className={styles.planetImg}
                    onError={(event) => {
                      const fallback = fallbackArtworks[index % fallbackArtworks.length]!.imageUrl
                      if (event.currentTarget.src !== fallback) {
                        event.currentTarget.src = fallback
                      }
                    }}
                  />
                  <span className={styles.planetSheen} aria-hidden="true" />
                  <span className={styles.planetCaption} aria-hidden="true">
                    {artwork.title}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        {/* Radial frosted blur aura surrounding the centered brand */}
        <div ref={blurHaloRef} className={styles.centerBlurHalo} aria-hidden="true" />

        {/* Dead-center monumental brand wordmark & CTAs emerging as the light trace finishes */}
        <div ref={centerRef} className={styles.center}>
          <h1 className={styles.brandWordmark}>{brandName}</h1>
          <p className={styles.tagline}>让灵感即刻涌现</p>

          <div className={styles.ctaRow}>
            <Link href="/studio?mode=general" className={styles.ctaPrimary}>
              <span>免费生成第一张图</span>
              <span className={styles.ctaArrowCircle} aria-hidden="true">
                <ArrowRight size={14} />
              </span>
            </Link>
            {account.authenticated ? (
              <Link href="/inspiration" className={styles.ctaSecondary}>
                作品画廊
              </Link>
            ) : (
              <Link href={loginUrl} className={styles.ctaSecondary}>
                登录
              </Link>
            )}
          </div>
        </div>

        {/* Bottom-center floating frosted dock pill */}
        <div ref={dockWrapRef} className={styles.dockWrap}>
          <div className={styles.dock}>
            <button type="button" className={styles.dockShuffle} onClick={handleShuffle}>
              <RefreshCw size={13} aria-hidden="true" />
              <span>换一批</span>
            </button>
            <span className={styles.dockDivider} aria-hidden="true" />
            <nav className={styles.dockNav} aria-label="核心能力快捷导航">
              {heroDockLinks.map((item) => (
                <Link key={item.label} href={item.href} className={styles.dockLink}>
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      </div>

      {/* Immersive Click-to-Zoom Card Spotlight Overlay */}
      {zoomedCard && (
        <div
          className={styles.zoomBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`放大预览：${zoomedCard.title}`}
          onClick={() => setZoomedCard(null)}
        >
          <div className={styles.zoomStage} onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className={styles.zoomClose}
              aria-label="关闭放大预览"
              onClick={() => setZoomedCard(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>

            <div className={styles.zoomArtworkFrame}>
              <img
                src={zoomedCard.imageUrl}
                alt={zoomedCard.title}
                className={styles.zoomImage}
              />
            </div>

            <div className={styles.zoomDetails}>
              <div className={styles.zoomMeta}>
                <span className={styles.zoomBadge}>{zoomedCard.category}</span>
                {zoomedCard.source && <span className={styles.zoomSource}>{zoomedCard.source}</span>}
              </div>
              <h2 className={styles.zoomTitle}>{zoomedCard.title}</h2>

              {zoomedCard.requiresReference && (
                <p className={styles.zoomHint}>
                  此模板需要参考图，带入工作台后请上传你自己的商品或人物素材。
                </p>
              )}
              {zoomedCard.instructions && (
                <p className={styles.zoomHint}>使用说明：{zoomedCard.instructions}</p>
              )}

              <div className={styles.zoomPromptBox}>
                <span className={styles.zoomPromptLabel}>提示词 Prompt</span>
                <p className={styles.zoomPromptText}>{zoomedCard.prompt}</p>
              </div>

              <div className={styles.zoomActions}>
                <button
                  type="button"
                  className="studio-secondary"
                  onClick={() => void handleCopy(zoomedCard)}
                >
                  {copiedId === zoomedCard.id ? (
                    <Check size={15} aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                  {copiedId === zoomedCard.id ? '已复制提示词' : '复制提示词'}
                </button>
                <SavePersonalPrompt seed={promptSeed(zoomedCard)} />
                <Link href={zoomedCard.href} className="studio-primary">
                  带入工作台去生图
                  <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
