'use client'

import Link from 'next/link'
import { ArrowUpRight, Check, Copy, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { SavePersonalPrompt } from '@/components/save-personal-prompt'
import { useDialogFocus } from '@/components/use-dialog-focus'
import { copyText } from '@/lib/clipboard'
import { type PlanetArtwork, promptSeed } from './home-cinema-hero-data'
import styles from './home-cinema-hero.module.css'

export function HomeCinemaZoomModal({
  card,
  onClose,
}: {
  card: PlanetArtwork
  onClose: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copiedTimer = useRef<number | undefined>(undefined)

  useDialogFocus(dialogRef, onClose, 'button[aria-label="关闭放大预览"]')

  useEffect(() => {
    return () => window.clearTimeout(copiedTimer.current)
  }, [])

  async function handleCopy() {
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
    <div
      className={styles.zoomBackdrop}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className={styles.zoomStage}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <button
          type="button"
          className={styles.zoomClose}
          aria-label="关闭放大预览"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>

        <div className={styles.zoomArtworkFrame}>
          <img src={card.imageUrl} alt={card.title} className={styles.zoomImage} />
        </div>

        <div className={styles.zoomDetails}>
          <div className={styles.zoomMeta}>
            <span className={styles.zoomBadge}>{card.category}</span>
            {card.source && <span className={styles.zoomSource}>{card.source}</span>}
          </div>
          <h2 id={titleId} className={styles.zoomTitle}>
            {card.title}
          </h2>

          {card.requiresReference && (
            <p className={styles.zoomHint}>
              此模板需要参考图，带入工作台后请上传你自己的商品或人物素材。
            </p>
          )}
          {card.instructions && <p className={styles.zoomHint}>使用说明：{card.instructions}</p>}

          <div className={styles.zoomPromptBox}>
            <span className={styles.zoomPromptLabel}>提示词 Prompt</span>
            <p className={styles.zoomPromptText}>{card.prompt}</p>
          </div>

          <div className={styles.zoomActions}>
            <button type="button" className="studio-secondary" onClick={() => void handleCopy()}>
              {copiedId === card.id ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {copiedId === card.id ? '已复制提示词' : '复制提示词'}
            </button>
            <SavePersonalPrompt seed={promptSeed(card)} />
            <Link href={card.href} className="studio-primary">
              带入工作台去生图
              <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
