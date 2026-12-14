'use client'

import Link from 'next/link'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAccount } from '@/components/account-provider'
import { apiBaseUrl } from '@/lib/api'
import {
  API_PAGE_SIZE,
  CARD_COUNT,
  fallbackArtworks,
  heroDockLinks,
  INITIAL_EAGER_CARDS,
  ISTUDIO_CALLIGRAPHY_PATH,
  lerp,
  loginUrl,
  preloadImages,
  shouldSkipIntroToday,
  sphereNodes,
  toPlanetArtwork,
  type InspirationListResponse,
  type PlanetArtwork,
} from './home-cinema-hero-data'
import { HomeCinemaZoomModal } from './home-cinema-zoom-modal'
import styles from './home-cinema-hero.module.css'

// Non-blocking Signature Choreography Timings (ms):
// Brand wordmark & primary CTA are immediately visible on first paint (zero LCP blocking).
// 0 ~ 950ms    : Luminous pen-tip traces the calligraphic "iStudio" accent (first visit of the day)
// 450 ~ 1600ms : Inspiration cards erupt smoothly from behind the brand into orbit
// 950 ~ 1350ms : Handwritten accent dissolves gracefully
const TRACE_END_MS = 950
const TRACE_FADE_END_MS = 1350
const BANG_START_MS = 450
const BANG_DURATION_MS = 1150
const IMPLODE_DURATION_MS = 480
const STEADY_YAW_SPEED = 0.11 // calm planetary rotation (~57s per revolution)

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

  useEffect(() => {
    zoomedOpenRef.current = zoomedCard !== null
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
      {zoomedCard && <HomeCinemaZoomModal card={zoomedCard} onClose={() => setZoomedCard(null)} />}
    </section>
  )
}
