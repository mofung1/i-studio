'use client'

import Image from 'next/image'
import Link from 'next/link'
import { ArrowDown, ArrowUpRight } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { useAccount } from '@/components/account-provider'
import { defaultReturnPath as workbenchUrl } from '@/lib/navigation'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-cinema-hero.module.css'

const loginUrl = `/login?next=${encodeURIComponent(workbenchUrl)}`

const heroRailLinks = [
  { label: 'AI 生图', href: '/studio?mode=general' },
  { label: '商品主图', href: studioToolUrl('commerce', 'product-main') },
  { label: '产品精修', href: studioToolUrl('commerce', 'product-retouch') },
  { label: '服装组图', href: studioToolUrl('commerce', 'clothing-set') },
  { label: '作品画廊', href: '/inspiration' },
  { label: '图片反推', href: '/tools/image-to-prompt' },
] as const

export function HomeCinemaHero({ brandName = 'iStudio' }: { brandName?: string }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const { account } = useAccount()

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarsePointer = window.matchMedia('(pointer: coarse)')
    if (reducedMotion.matches || coarsePointer.matches) return

    let targetX = 0
    let targetY = 0
    let currentX = 0
    let currentY = 0
    let rafId = 0

    const tick = () => {
      currentX += (targetX - currentX) * 0.06
      currentY += (targetY - currentY) * 0.06
      stage.style.setProperty('--mx', currentX.toFixed(4))
      stage.style.setProperty('--my', currentY.toFixed(4))

      if (Math.abs(targetX - currentX) > 0.001 || Math.abs(targetY - currentY) > 0.001) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        rafId = 0
      }
    }

    const startTick = () => {
      if (!rafId) rafId = window.requestAnimationFrame(tick)
    }

    const onPointerMove = (event: PointerEvent) => {
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      targetX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      targetY = ((event.clientY - rect.top) / rect.height) * 2 - 1
      startTick()
    }

    const onPointerLeave = () => {
      targetX = 0
      targetY = 0
      startTick()
    }

    stage.addEventListener('pointermove', onPointerMove, { passive: true })
    stage.addEventListener('pointerleave', onPointerLeave, { passive: true })

    return () => {
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerleave', onPointerLeave)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <section className={styles.heroSection} aria-label={`${brandName} 主视觉`}>
      <div ref={stageRef} className={styles.stage}>
        {/* Full-bleed architectural daylight conservatory photography */}
        <div className={styles.backdrop} aria-hidden="true">
          <div className={styles.backdropMotion}>
            <Image
              src="/images/marketing/hero/future-conservatory.webp"
              alt=""
              fill
              priority
              sizes="100vw"
              quality={85}
              className={styles.backdropImage}
            />
          </div>
          <div className={styles.backdropScrim} />
        </div>

        {/* Centered editorial statement */}
        <div className={styles.center}>
          <h1 className={styles.brandTitle}>{brandName}</h1>
          <p className={styles.tagline}>让灵感即刻涌现</p>

          <div className={styles.ctaRow}>
            <Link href="/studio?mode=general" className={styles.ctaPrimary}>
              免费生成第一张图
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
            {account.authenticated ? (
              <Link href="/inspiration" className={styles.ctaSecondary}>
                进入作品画廊
              </Link>
            ) : (
              <Link href={loginUrl} className={styles.ctaSecondary}>
                登录
              </Link>
            )}
          </div>
        </div>

        {/* Whisper-quiet bottom editorial rail */}
        <div className={styles.bottomBar}>
          <a href="#home-capabilities" className={styles.scrollCue}>
            向下探索
            <ArrowDown size={13} aria-hidden="true" />
          </a>

          <nav className={styles.railNav} aria-label="核心能力快捷导航">
            {heroRailLinks.map((item) => (
              <Link key={item.label} href={item.href} className={styles.railLink}>
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </section>
  )
}
