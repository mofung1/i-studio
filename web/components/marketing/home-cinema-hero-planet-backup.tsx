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
  lerp,
  loginUrl,
  preloadImages,
  sphereNodes,
  toPlanetArtwork,
  type InspirationListResponse,
  type PlanetArtwork,
} from './home-cinema-hero-data'
import { HomeCinemaZoomModal } from './home-cinema-zoom-modal'
import styles from './home-cinema-hero-planet-backup.module.css'

const EXPAND_DURATION_MS = 1050
const CARD_STAGGER_MS = 14
const IMPLODE_DURATION_MS = 360
const STEADY_YAW_SPEED = 0.095 // calm planetary rotation (~66s per revolution)

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 4.2)
}

export function HomeCinemaHeroPlanetBackup({ brandName = 'iStudio' }: { brandName?: string }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const dockWrapRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([])
  const hoveredIndexRef = useRef<number | null>(null)
  const zoomedOpenRef = useRef(false)
  const suppressCardClickRef = useRef(false)

  // Live inspiration API pool + continuous background pagination
  const poolRef = useRef<PlanetArtwork[]>([...fallbackArtworks])
  const hasLiveDataRef = useRef(false)
  const pageRef = useRef(0)
  const hasMoreRef = useRef(true)
  const fetchingRef = useRef(false)
  const nextArtworkCursorRef = useRef(CARD_COUNT)
  const backSwappedRef = useRef<boolean[]>(Array.from({ length: CARD_COUNT }, () => false))

  // Shuffle implode -> swap -> smooth re-expand trigger state
  const shufflePhaseRef = useRef<'idle' | 'imploding'>('idle')
  const shuffleTimerRef = useRef(0)
  const pendingShuffleBatchRef = useRef<PlanetArtwork[] | null>(null)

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
        return false
      } finally {
        fetchingRef.current = false
      }
    },
    [],
  )

  useEffect(() => {
    const controller = new AbortController()
    void fetchInspirationPage(1, controller.signal)
    return () => controller.abort()
  }, [fetchInspirationPage])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const coarsePointer = window.matchMedia('(pointer: coarse)')

    let targetPointerX = 0
    let targetPointerY = 0
    let pointerX = 0
    let pointerY = 0
    let yawAngle = 0
    let pitchOffset = 0
    let speedFactor = 1
    let stageHoverAmt = 0
    let dockSettled = reducedMotion
    let expandElapsedMs = reducedMotion ? EXPAND_DURATION_MS + CARD_COUNT * CARD_STAGGER_MS : 0
    let ambientElapsedMs = 0
    let pausedUntil = 0
    let lastTime = performance.now()
    let rafId = 0
    let isInView = true
    let stageWidth = stage.clientWidth || window.innerWidth
    let stageHeight = stage.clientHeight || window.innerHeight

    // Interactive drag + inertia state
    let pointerDown = false
    let dragging = false
    let activePointerId: number | null = null
    let startX = 0
    let startY = 0
    let prevX = 0
    let prevY = 0
    let dragVelYaw = 0
    let dragVelPitch = 0

    // Per-card smooth hover interpolation (0 = idle, 1 = hovered)
    const hoverAmounts = new Float32Array(CARD_COUNT)

    const syncStageSize = () => {
      stageWidth = stage.clientWidth || window.innerWidth
      stageHeight = stage.clientHeight || window.innerHeight
    }

    const renderFrame = (dtMs: number, isStatic: boolean) => {
      const dtSec = dtMs / 1000
      const w = stageWidth
      const h = stageHeight
      const isNarrow = w <= 720

      // Framerate-independent smoothing factors
      const pointerAlpha = 1 - Math.exp(-dtSec * 6.5)
      pointerX += (targetPointerX - pointerX) * pointerAlpha
      pointerY += (targetPointerY - pointerY) * pointerAlpha

      // Bottom dock settles in once on mount and stays rock-solid across shuffles
      if (dockWrapRef.current) {
        if (isStatic || dockSettled) {
          dockWrapRef.current.style.opacity = '1'
          dockWrapRef.current.style.transform = 'translate3d(-50%, 0, 0)'
        } else {
          const dockProgress = Math.max(0, Math.min(1, (ambientElapsedMs - 140) / 520))
          const dockEase = 1 - Math.pow(1 - dockProgress, 3)
          const dockY = (1 - dockEase) * 14
          dockWrapRef.current.style.opacity = dockEase.toFixed(3)
          dockWrapRef.current.style.transform = `translate3d(-50%, ${dockY.toFixed(2)}px, 0)`
          if (dockProgress >= 1) dockSettled = true
        }
      }

      // Handle "换一批" implode -> swap -> clean re-expand (cards only; brand & dock stay fixed)
      let globalExpansion = 1
      let imploding = false

      if (!isStatic && shufflePhaseRef.current === 'imploding') {
        imploding = true
        shuffleTimerRef.current += dtMs
        const p = Math.min(1, shuffleTimerRef.current / IMPLODE_DURATION_MS)
        const implodeEase = p * p * (2.2 - 1.2 * p)
        globalExpansion = Math.max(0, 1 - implodeEase)

        if (p >= 1) {
          if (pendingShuffleBatchRef.current) {
            setSlotArtworks(pendingShuffleBatchRef.current)
            pendingShuffleBatchRef.current = null
          }
          shufflePhaseRef.current = 'idle'
          shuffleTimerRef.current = 0
          expandElapsedMs = 0
          globalExpansion = 0
        }
      }

      // Smoothly pause or slow rotation when hovering a card, dragging, or zoomed
      const hoveredIdx = hoveredIndexRef.current
      const isAnyHovered = hoveredIdx !== null && !dragging && !zoomedOpenRef.current
      const hoverTarget = isAnyHovered ? 1 : 0
      stageHoverAmt += (hoverTarget - stageHoverAmt) * (1 - Math.exp(-dtSec * 10))

      const targetSpeed = zoomedOpenRef.current || dragging ? 0 : isAnyHovered ? 0.14 : 1
      speedFactor += (targetSpeed - speedFactor) * (1 - Math.exp(-dtSec * 8))

      const overallExp = imploding
        ? globalExpansion
        : Math.min(1, expandElapsedMs / EXPAND_DURATION_MS)
      const baseSpin = imploding
        ? 0.55
        : lerp(0.36, STEADY_YAW_SPEED, smoothstep(0, 1, overallExp))

      if (!isStatic) {
        if (!dragging) {
          yawAngle += (baseSpin * speedFactor + dragVelYaw) * dtSec
          pitchOffset += dragVelPitch * dtSec
          const inertiaDecay = Math.exp(-dtSec * 3.8)
          dragVelYaw *= inertiaDecay
          dragVelPitch *= inertiaDecay
          pitchOffset *= Math.exp(-dtSec * 1.4)
        }
        pitchOffset = Math.max(-0.55, Math.min(0.55, pitchOffset))
      }

      // Subtle ambient light drift
      const t = ambientElapsedMs * 0.00024
      stage.style.setProperty('--lx', `${(Math.sin(t * 0.7) * 2.2 + pointerX * 3.0).toFixed(2)}%`)
      stage.style.setProperty('--ly', `${(Math.cos(t * 0.6) * 1.4 + pointerY * 2.0).toFixed(2)}%`)

      const macroRx = Math.min(w * (isNarrow ? 0.44 : 0.45), 650)
      const macroRy = Math.min(h * (isNarrow ? 0.38 : 0.41), 395)

      const yaw = yawAngle + pointerX * 0.22 * overallExp
      const pitch =
        0.18 +
        pitchOffset +
        (isStatic ? 0 : Math.sin(ambientElapsedMs * 0.00026) * 0.06) -
        pointerY * 0.16 * overallExp
      const cosY = Math.cos(yaw)
      const sinY = Math.sin(yaw)
      const cosP = Math.cos(pitch)
      const sinP = Math.sin(pitch)

      const backSwaps: number[] = []
      const cardHoverAlpha = 1 - Math.exp(-dtSec * 14)

      for (let i = 0; i < CARD_COUNT; i++) {
        const el = cardRefs.current[i]
        if (!el) continue

        // Per-card staggered clean expansion vs unified implode
        let cardExp = globalExpansion
        if (!isStatic && !imploding) {
          const localProgress = Math.max(
            0,
            Math.min(1, (expandElapsedMs - i * CARD_STAGGER_MS) / EXPAND_DURATION_MS),
          )
          cardExp = easeOutQuint(localProgress)
        }

        if (cardExp <= 0.001) {
          el.style.opacity = '0'
          continue
        }

        const node = sphereNodes[i]!

        // 3D sphere projection
        const x1 = node.ux * cosY - node.uz * sinY
        const z1 = node.ux * sinY + node.uz * cosY
        const y2 = node.uy * cosP - z1 * sinP
        const z2 = node.uy * sinP + z1 * cosP
        const x2 = x1

        const depth01 = (z2 + 1) * 0.5 // 0 = far back, 1 = closest front

        // Silent live-API refresh when a card glides behind the back pole
        if (!isStatic && cardExp > 0.95 && !zoomedOpenRef.current) {
          if (z2 < -0.84 && !backSwappedRef.current[i]) {
            backSwappedRef.current[i] = true
            backSwaps.push(i)
          } else if (z2 > -0.3) {
            backSwappedRef.current[i] = false
          }
        }

        // Smooth C1-continuous radial clearing around the centered wordmark (zero threshold jump)
        const r2d = Math.hypot(x2, y2)
        const frontWeight = smoothstep(-0.45, 0.25, z2)
        const radialProximity = r2d < 0.66 ? 1 - r2d / 0.66 : 0
        const repel = 1 + frontWeight * radialProximity * radialProximity * 0.42 * cardExp

        const floatBob = isStatic
          ? 0
          : Math.sin(ambientElapsedMs * 0.0009 + node.phase) * (4.5 * cardExp)

        const x = x2 * macroRx * cardExp * repel
        const y = y2 * macroRy * cardExp * repel + floatBob

        // Smooth scale from 0.42 -> macroScale (avoids subpixel mipmap blur on launch)
        const macroScale = (0.62 + depth01 * 0.46) * node.sizeScale
        const baseScale = lerp(0.42, macroScale, cardExp)

        // Spherical tangent tilt
        const rotY = x2 * (isNarrow ? 30 : 40)
        const rotX = -y2 * (isNarrow ? 18 : 24)

        // Smooth center translucency for back-passing cards + depth opacity
        const centerClear =
          r2d < 0.48 ? lerp(0.44 + (r2d / 0.48) * 0.56, 1, smoothstep(0.15, 0.65, z2)) : 1
        const burstFade = smoothstep(0, 0.35, cardExp)
        const macroOpacity = (0.24 + Math.pow(depth01, 1.28) * 0.76) * centerClear
        const baseOpacity = macroOpacity * burstFade

        // Per-card damped hover interpolation
        const targetHover =
          hoveredIdx === i && cardExp > 0.85 && !dragging && !zoomedOpenRef.current ? 1 : 0
        hoverAmounts[i] = hoverAmounts[i]! + (targetHover - hoverAmounts[i]!) * cardHoverAlpha
        const hAmt = hoverAmounts[i]!

        const liftY = -14 * hAmt
        const finalScale = lerp(baseScale, Math.max(baseScale * 1.15, 1.04), hAmt)
        const finalRotY = lerp(rotY, rotY * 0.1, hAmt)
        const finalRotX = lerp(rotX, rotX * 0.1, hAmt)
        // Gently soften background cards while one card is focused
        const focusDim = lerp(1, 0.76, stageHoverAmt * (1 - hAmt))
        const finalOpacity = lerp(baseOpacity * focusDim, 1, hAmt)
        const baseZ = z2 < 0 ? Math.round(6 + depth01 * 24) : Math.round(36 + depth01 * 16)
        const finalZ = hAmt > 0.35 ? 64 : baseZ

        el.style.transform = `translate3d(${x.toFixed(2)}px, ${(y + liftY).toFixed(2)}px, 0) rotateY(${finalRotY.toFixed(2)}deg) rotateX(${finalRotX.toFixed(2)}deg) scale(${finalScale.toFixed(4)})`
        el.style.opacity = finalOpacity.toFixed(3)
        el.style.zIndex = String(finalZ)
      }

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
        ambientElapsedMs += dtMs
        if (shufflePhaseRef.current === 'idle') {
          expandElapsedMs += dtMs
        }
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

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return
      const target = event.target as HTMLElement | null
      if (
        target?.closest('a, input, textarea, [role="dialog"]') ||
        target?.closest(`.${styles.dockWrap}`) ||
        zoomedOpenRef.current
      ) {
        return
      }
      pointerDown = true
      dragging = false
      activePointerId = event.pointerId
      startX = event.clientX
      startY = event.clientY
      prevX = event.clientX
      prevY = event.clientY
      dragVelYaw = 0
      dragVelPitch = 0
    }

    const onPointerMove = (event: PointerEvent) => {
      if (pointerDown && event.pointerId === activePointerId) {
        const dx = event.clientX - prevX
        const dy = event.clientY - prevY
        const dist = Math.hypot(event.clientX - startX, event.clientY - startY)
        if (!dragging && dist > 6) {
          dragging = true
          suppressCardClickRef.current = true
          stage.dataset.dragging = 'true'
          stage.setPointerCapture?.(event.pointerId)
        }
        if (dragging && stageWidth && stageHeight) {
          const dYaw = (dx / stageWidth) * 2.4
          const dPitch = -(dy / stageHeight) * 1.4
          yawAngle += dYaw
          pitchOffset = Math.max(-0.55, Math.min(0.55, pitchOffset + dPitch))
          dragVelYaw = dYaw * 42
          dragVelPitch = dPitch * 36
        }
        prevX = event.clientX
        prevY = event.clientY
        return
      }

      if (coarsePointer.matches || !stageWidth || !stageHeight) return
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      targetPointerX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      targetPointerY = ((event.clientY - rect.top) / rect.height) * 2 - 1
    }

    const endDrag = (event: PointerEvent) => {
      if (!pointerDown || event.pointerId !== activePointerId) return
      pointerDown = false
      if (dragging) {
        dragging = false
        delete stage.dataset.dragging
        stage.releasePointerCapture?.(event.pointerId)
        window.setTimeout(() => {
          suppressCardClickRef.current = false
        }, 60)
      }
      activePointerId = null
    }

    const onPointerLeave = () => {
      targetPointerX = 0
      targetPointerY = 0
    }

    const onThemeChange = () => {
      pausedUntil = performance.now() + 540
    }

    stage.addEventListener('pointerdown', onPointerDown)
    stage.addEventListener('pointermove', onPointerMove, { passive: true })
    stage.addEventListener('pointerup', endDrag)
    stage.addEventListener('pointercancel', endDrag)
    stage.addEventListener('pointerleave', onPointerLeave, { passive: true })
    window.addEventListener('resize', syncStageSize, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('istudio-theme-change', onThemeChange)

    return () => {
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      stage.removeEventListener('pointerdown', onPointerDown)
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerup', endDrag)
      stage.removeEventListener('pointercancel', endDrag)
      stage.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('resize', syncStageSize)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('istudio-theme-change', onThemeChange)
      stopLoop()
    }
  }, [fetchInspirationPage])

  function handleShuffle() {
    if (shufflePhaseRef.current === 'imploding') return
    const pool = poolRef.current
    if (pool.length > 0) {
      const start = nextArtworkCursorRef.current
      const batch = Array.from({ length: CARD_COUNT }, (_, i) => pool[(start + i) % pool.length]!)
      nextArtworkCursorRef.current = start + CARD_COUNT
      pendingShuffleBatchRef.current = batch
      preloadImages(batch.slice(0, INITIAL_EAGER_CARDS))
      if (
        hasLiveDataRef.current &&
        hasMoreRef.current &&
        !fetchingRef.current &&
        nextArtworkCursorRef.current >= pool.length - CARD_COUNT
      ) {
        void fetchInspirationPage(pageRef.current + 1)
      }
    }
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

        {/* 3D Cosmic Inspiration Planet (cleanly expands from behind centered brand) */}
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
                className={[styles.planetCard, node.hideOnMobile ? styles.hideMobile : '']
                  .filter(Boolean)
                  .join(' ')}
                aria-label={`放大查看灵感：${artwork.title}`}
                aria-haspopup="dialog"
                onClick={() => {
                  if (suppressCardClickRef.current) return
                  setZoomedCard(artwork)
                }}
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
        <div className={styles.centerBlurHalo} aria-hidden="true" />

        {/* Dead-center monumental brand wordmark & CTAs */}
        <div className={styles.center}>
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
