'use client'

import Image from 'next/image'
import Link from 'next/link'
import { ArrowUpRight, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'

import { marketingAssets } from '@/lib/marketing-assets'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-cinema-hero.module.css'

interface CinemaScene {
  id: string
  label: string
  src: string
  alt: string
}

const cinemaScenes: readonly CinemaScene[] = [
  {
    id: 'space',
    label: '空间美学',
    src: marketingAssets.future.src,
    alt: marketingAssets.future.alt,
  },
  {
    id: 'commerce',
    label: '商业静物',
    src: marketingAssets.perfume.src,
    alt: marketingAssets.perfume.alt,
  },
  {
    id: 'illustration',
    label: '奇幻插画',
    src: marketingAssets.city.src,
    alt: marketingAssets.city.alt,
  },
  {
    id: 'fashion',
    label: '秀场时装',
    src: marketingAssets.fashion.src,
    alt: marketingAssets.fashion.alt,
  },
]

const CYCLE_MS = 6500

export function HomeCinemaHero() {
  const [activeIndex, setActiveIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReducedMotion(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    if (paused || reducedMotion) return
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % cinemaScenes.length)
    }, CYCLE_MS)
    return () => window.clearInterval(timer)
  }, [paused, reducedMotion])

  return (
    <section className={styles.heroSection} aria-labelledby="hero-title">
      <div
        className={`${styles.stage}${paused ? ` ${styles.slidePaused}` : ''}`}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className={styles.backdrop} aria-hidden="true">
          {cinemaScenes.map((scene, index) => {
            const active = index === activeIndex
            return (
              <div
                key={scene.id}
                className={`${styles.slide}${active ? ` ${styles.slideActive}` : ''}`}
              >
                <div className={styles.slideMedia}>
                  <Image
                    src={scene.src}
                    alt={scene.alt}
                    fill
                    priority={index === 0}
                    sizes="(max-width: 1480px) 100vw, 1440px"
                    quality={85}
                    className={styles.slideImage}
                  />
                </div>
              </div>
            )
          })}
        </div>
        <div className={styles.scrim} aria-hidden="true" />

        <div className={styles.content}>
          <div className={styles.copy}>
            <h1 id="hero-title" className={styles.headline}>
              想象，不止于画面。
            </h1>
            <p className={styles.subtitle}>
              专注商品主图、产品精修与商业视觉大片。一键直达电商工作台，或从下方精选灵感中直接复用同款。
            </p>

            <div className={styles.ctaRow}>
              <Link
                href={studioToolUrl('commerce', 'product-main')}
                className={styles.ctaPrimary}
              >
                <span>进入电商工作台</span>
                <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
              <Link href={studioToolUrl('general')} className={styles.ctaSecondary}>
                <Sparkles size={15} aria-hidden="true" />
                <span>AI 自由生图</span>
              </Link>
            </div>
          </div>
        </div>

        <div className={styles.switcherWrap}>
          <div className={styles.switcherList} role="tablist" aria-label="精选视觉场景切换">
            {cinemaScenes.map((scene, index) => {
              const active = index === activeIndex
              return (
                <button
                  key={scene.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.switcherPill}${active ? ` ${styles.switcherPillActive}` : ''}`}
                  onClick={() => setActiveIndex(index)}
                >
                  <span className={styles.switcherThumb}>
                    <Image
                      src={scene.src}
                      alt={`${scene.label}预览缩略图`}
                      fill
                      sizes="32px"
                      className={styles.switcherThumbImage}
                    />
                  </span>
                  <span>{scene.label}</span>
                </button>
              )
            })}
          </div>
          <div className={styles.progressTrack} aria-hidden="true">
            {cinemaScenes.map((scene, index) => (
              <span key={scene.id} className={styles.progressSegment}>
                <span
                  key={`${scene.id}-${activeIndex}`}
                  className={`${styles.progressFill}${
                    index < activeIndex
                      ? ` ${styles.progressFillDone}`
                      : index === activeIndex
                        ? ` ${styles.progressFillActive}${paused ? ` ${styles.progressFillPaused}` : ''}`
                        : ''
                  }`}
                />
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
