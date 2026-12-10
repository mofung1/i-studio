'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, ImagePlus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'

import { marketingAssets } from '@/lib/marketing-assets'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-cinema-hero.module.css'

interface CinemaScene {
  id: string
  label: string
  src: string
  alt: string
  prompt: string
}

const cinemaScenes: readonly CinemaScene[] = [
  {
    id: 'space',
    label: '空间美学',
    src: marketingAssets.future.src,
    alt: marketingAssets.future.alt,
    prompt: '阳光穿过玻璃穹顶温室，橄榄树与静水池倒影，建筑空间摄影，柔和自然光',
  },
  {
    id: 'commerce',
    label: '商业静物',
    src: marketingAssets.perfume.src,
    alt: marketingAssets.perfume.alt,
    prompt: '琥珀色玻璃香水瓶置于阳光斑驳的天然石材窗台，法式静物摄影，高清商业主图',
  },
  {
    id: 'illustration',
    label: '奇幻插画',
    src: marketingAssets.city.src,
    alt: marketingAssets.city.alt,
    prompt: '午后阳光下的海滨小镇，黄色小机器人骑薄荷绿踏板车穿过鲜花街道，手作微缩 3D 质感',
  },
  {
    id: 'fashion',
    label: '秀场时装',
    src: marketingAssets.fashion.src,
    alt: marketingAssets.fashion.alt,
    prompt: '身穿极简深色西装的女性在柔和自然光影中拍摄的时尚大片，细腻胶片肤质与高级感',
  },
]

const quickPrompts = [
  { label: '商业静物', sceneIndex: 1 },
  { label: '海边温室', sceneIndex: 0 },
  { label: '奇幻插画', sceneIndex: 2 },
] as const

const CYCLE_MS = 6500

export function HomeCinemaHero() {
  const router = useRouter()
  const [activeIndex, setActiveIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [prompt, setPrompt] = useState('')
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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = prompt.trim()
    if (!trimmed) {
      router.push(studioToolUrl('general'))
      return
    }
    const query = new URLSearchParams({ mode: 'general', prompt: trimmed })
    router.push(`/studio?${query.toString()}`)
  }

  function applyQuickPrompt(sceneIndex: number) {
    const scene = cinemaScenes[sceneIndex]
    if (!scene) return
    setActiveIndex(sceneIndex)
    setPrompt(scene.prompt)
  }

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
              从一句灵感出发，创作商业视觉与 AI 艺术大片。写下画面描述，或直接从下方 798+
              精选灵感中一键复刻同款。
            </p>

            <form className={styles.promptForm} onSubmit={handleSubmit} role="search">
              <Link
                href={studioToolUrl('commerce', 'product-main')}
                className={styles.uploadShortcut}
                title="上传商品原图制作商品主图"
                aria-label="上传商品原图制作商品主图"
              >
                <ImagePlus size={19} aria-hidden="true" />
              </Link>
              <input
                type="text"
                className={styles.promptInput}
                value={prompt}
                onFocus={() => setPaused(true)}
                onBlur={() => setPaused(false)}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="描述你的画面，或上传商品原图..."
                aria-label="输入画面描述开始创作"
              />
              <button type="submit" className={styles.submitButton}>
                立即创作
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            </form>

            <div className={styles.quickChips} role="group" aria-label="快捷示例提示词">
              {quickPrompts.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className={styles.quickChip}
                  onClick={() => applyQuickPrompt(chip.sceneIndex)}
                >
                  {chip.label}
                </button>
              ))}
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
