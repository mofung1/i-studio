'use client'

import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, Check, Copy, Image as ImageIcon, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { DialogActions } from '@/components/dialog-actions'
import { InfoDialog } from '@/components/info-dialog'
import { SavePersonalPrompt } from '@/components/save-personal-prompt'
import {
  type InspirationPrompt,
  useInspirationPrompts,
} from '@/components/workbench/use-inspiration-prompts'
import { apiBaseUrl } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { inspirationWorkbenchUrl } from '@/lib/inspiration-handoff'
import { homeFaqs } from '@/lib/marketing-content'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-editorial-sections.module.css'

const capabilities = [
  {
    title: 'AI 生图',
    desc: '文字起稿，或拖入参考图锁住构图与光影。',
    href: '/studio?mode=general',
    image: '/images/marketing/hero/editorial-fashion.webp',
    alt: '自然窗光下的高定人像摄影概念示例',
  },
  {
    title: '商品主图与精修',
    desc: '实拍秒变影棚静物大片，去瑕疵、提材质与光线层次。',
    href: studioToolUrl('commerce', 'product-main'),
    image: '/images/commerce/recipes/product-main-scene.webp',
    alt: '自然日光下的商品主图静物场景示例',
  },
  {
    title: '服装组图与上身',
    desc: '单件服装延展多角度展示与自然光影模特穿搭组图。',
    href: studioToolUrl('commerce', 'clothing-set'),
    image: '/images/marketing/tool-showcase/chromatic-fashion.webp',
    alt: '建筑几何光影下的时装模特展示示例',
  },
  {
    title: '爆款复刻与反推',
    desc: '解析参考图构图、光线与材质基因，一键换品或提取双语提示词。',
    href: '/tools/image-to-prompt',
    image: '/images/marketing/tool-showcase/chromatic-product.webp',
    alt: '强对比日光下的香水玻璃静物摄影示例',
  },
] as const

const commerceShortcuts = [
  { label: '商品主图', href: studioToolUrl('commerce', 'product-main') },
  { label: '产品精修', href: studioToolUrl('commerce', 'product-retouch') },
  { label: '爆款复刻', href: studioToolUrl('commerce', 'viral-recreate') },
  { label: '服装组图', href: studioToolUrl('commerce', 'clothing-set') },
  { label: '商品详情', href: studioToolUrl('commerce', 'detail-page') },
] as const

const fallbackGallery = [
  {
    id: 'fallback-1',
    title: '未来玻璃温室光影',
    category: '建筑空间',
    imageUrl: '/images/marketing/hero/future-conservatory.webp',
    prompt:
      '圆形玻璃穹顶温室内部，居中百年橄榄树被柔和侧逆日光勾勒出金色叶缘，平静浅水倒映拱门与云影，低饱和米白石材步道，电影感自然空气透视。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-2',
    title: '自然窗光高定肖像',
    category: '人像摄影',
    imageUrl: '/images/marketing/hero/editorial-fashion.webp',
    prompt:
      '东亚女性肩部以上杂志肖像，深灰羊毛西装与米白真丝衬衫，左侧柔和窗光漫射，背景微弱斜射窗格阴影，低饱和冷灰墙面，克制高级感。',
    href: '/studio?mode=general',
  },
  {
    id: 'fallback-3',
    title: '建筑几何时装大片',
    category: '服装上身',
    imageUrl: '/images/marketing/tool-showcase/chromatic-fashion.webp',
    prompt:
      '陶土橙极简几何建筑庭院，模特身穿克莱因蓝廓形西装套装自然行走，午后硬朗阳光投下利落几何阴影，构图留白克制，高定商业大片。',
    href: studioToolUrl('commerce', 'clothing-set'),
  },
  {
    id: 'fallback-4',
    title: '琥珀玻璃香水静物',
    category: '商品主图',
    imageUrl: '/images/marketing/tool-showcase/chromatic-product.webp',
    prompt:
      '深钴蓝方瓶香水置于哑光橙红几何台座，金属球形瓶盖映出微弱天光，背景深蓝斜射棕榈光影，玻璃折射清晰通透，商业广告微距镜头。',
    href: studioToolUrl('commerce', 'product-main'),
  },
  {
    id: 'fallback-5',
    title: '洞石日光护肤静物',
    category: '产品精修',
    imageUrl: '/images/marketing/sunny/commerce/skincare-scene.webp',
    prompt:
      '极简护肤品置于温润米白洞石台面，45° 晨光斜射穿过绿植投下柔和光斑，低饱和暖白配色，干净商业精修质感。',
    href: studioToolUrl('commerce', 'product-retouch'),
  },
  {
    id: 'fallback-6',
    title: '地中海日光露台静物',
    category: '视觉概念',
    imageUrl: '/images/marketing/tool-showcase/sunny-prompt.webp',
    prompt:
      '地中海海岸石桌上的青釉陶瓶与白色雏菊，旁置透光琥珀玻璃球与赤陶小鸟摆件，午后明媚日光斑驳，浅景深远眺蔚蓝海面与白帆。',
    href: '/studio?mode=general',
  },
] as const

const promptTags = ['居中特写', '45° 侧逆窗光', '洞石台面', '上方 30% 留白'] as const

function resolveImageUrl(imageUrl: string) {
  return imageUrl.startsWith('/') ? `${apiBaseUrl}${imageUrl}` : imageUrl
}

function promptSeed(item: InspirationPrompt) {
  return {
    title: item.title,
    prompt: item.prompt,
    source: item.source || '发现灵感',
    favorite: true,
  }
}

export function HomeCapabilitiesSection({ brandName = 'iStudio' }: { brandName?: string }) {
  return (
    <section
      id="home-capabilities"
      className={styles.section}
      aria-labelledby="home-capabilities-title"
    >
      <div className={styles.container}>
        <header className={styles.sectionHeader}>
          <h2 id="home-capabilities-title" className={styles.sectionTitle}>
            把脑海里的光影，落成眼前的作品
          </h2>
          <p className={styles.sectionLead}>
            在 {brandName}
            ，一句描述可以生出静帧，一张商品实拍可以延展为整套商业大片；参考、精修与灵感复用留在同一间画室里，创作不必在工具之间中断。
          </p>
        </header>

        <div className={styles.capabilityGrid}>
          {capabilities.map((item) => (
            <Link key={item.title} href={item.href} className={styles.capabilityCard}>
              <div className={styles.capabilityMedia}>
                <Image
                  src={item.image}
                  alt={item.alt}
                  fill
                  sizes="(max-width: 760px) 100vw, 50vw"
                  quality={85}
                  className={styles.capabilityImage}
                />
              </div>
              <div className={styles.capabilityBody}>
                <div className={styles.capabilityTitleRow}>
                  <h3 className={styles.capabilityTitle}>{item.title}</h3>
                  <span className={styles.capabilityArrow} aria-hidden="true">
                    <ArrowUpRight size={15} />
                  </span>
                </div>
                <p className={styles.capabilityDesc}>{item.desc}</p>
              </div>
            </Link>
          ))}
        </div>

        <div className={styles.shortcutStrip} aria-label="电商工具直达">
          <span className={styles.shortcutLabel}>电商工作流直达</span>
          <div className={styles.shortcutLinks}>
            {commerceShortcuts.map((item) => (
              <Link key={item.label} href={item.href} className={styles.shortcutPill}>
                {item.label}
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

export function HomeCuratedGallery() {
  const { prompts, isLoading } = useInspirationPrompts()
  const [selectedPrompt, setSelectedPrompt] = useState<InspirationPrompt | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copiedTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => window.clearTimeout(copiedTimer.current)
  }, [])

  const liveItems = prompts.slice(0, 6)
  const showFallback = !isLoading && liveItems.length === 0

  async function handleCopy(id: string, prompt: string) {
    try {
      await copyText(prompt)
      setCopiedId(id)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      // Ignore clipboard failure silently on quick-copy button
    }
  }

  return (
    <section
      id="inspiration-feed"
      tabIndex={-1}
      className={styles.section}
      aria-labelledby="home-gallery-title"
    >
      <div className={styles.container}>
        <div className={styles.galleryHeader}>
          <h2 id="home-gallery-title" className={styles.sectionTitle}>
            此刻，画室里正在生长的作品
          </h2>
          <Link href="/inspiration" className={styles.textLink}>
            进入作品画廊
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>

        {isLoading && liveItems.length === 0 && (
          <div className={styles.galleryGrid} role="status" aria-label="正在加载精选作品">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className={styles.gallerySkeleton} aria-hidden="true" />
            ))}
          </div>
        )}

        {liveItems.length > 0 && (
          <div className={styles.galleryGrid}>
            {liveItems.map((item) => {
              const copied = copiedId === item.id
              return (
                <article key={item.id} className={styles.galleryCard}>
                  <button
                    type="button"
                    className={styles.galleryTrigger}
                    aria-label={`查看「${item.title}」提示词详情`}
                    aria-haspopup="dialog"
                    onClick={() => setSelectedPrompt(item)}
                  >
                    <span className={styles.galleryFrame}>
                      {item.imageUrl ? (
                        <img
                          src={resolveImageUrl(item.imageUrl)}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          className={styles.galleryImg}
                        />
                      ) : (
                        <span className={styles.galleryFallbackIcon}>
                          <ImageIcon size={24} aria-hidden="true" />
                        </span>
                      )}
                    </span>
                    <span className={styles.galleryCaption}>
                      <span className={styles.galleryTitle}>{item.title}</span>
                      {item.category && (
                        <span className={styles.galleryCategory}>{item.category}</span>
                      )}
                    </span>
                  </button>

                  <div className={styles.galleryHoverActions}>
                    <button
                      type="button"
                      className={styles.hoverPillLight}
                      onClick={() => void handleCopy(item.id, item.prompt)}
                    >
                      {copied ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                      {copied ? '已复制' : '复制'}
                    </button>
                    <Link
                      href={inspirationWorkbenchUrl(item.id)}
                      prefetch={false}
                      className={styles.hoverPillDark}
                    >
                      去生图
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {showFallback && (
          <div className={styles.galleryGrid}>
            {fallbackGallery.map((item) => (
              <Link key={item.id} href={item.href} className={styles.galleryCard}>
                <span className={styles.galleryFrame}>
                  <Image
                    src={item.imageUrl}
                    alt={item.title}
                    fill
                    sizes="(max-width: 760px) 100vw, 33vw"
                    quality={85}
                    className={styles.galleryImg}
                  />
                </span>
                <span className={styles.galleryCaption}>
                  <span className={styles.galleryTitle}>{item.title}</span>
                  <span className={styles.galleryCategory}>{item.category}</span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      {selectedPrompt && (
        <InfoDialog
          title={selectedPrompt.title}
          subtitle={[selectedPrompt.category, selectedPrompt.source].filter(Boolean).join(' · ')}
          onClose={() => setSelectedPrompt(null)}
          hideActions
          scrollBody
          footer={
            <DialogActions className={styles.dialogActions}>
              <button
                type="button"
                className="studio-secondary"
                onClick={() => void handleCopy(selectedPrompt.id, selectedPrompt.prompt)}
              >
                {copiedId === selectedPrompt.id ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {copiedId === selectedPrompt.id ? '已复制提示词' : '复制提示词'}
              </button>
              <SavePersonalPrompt seed={promptSeed(selectedPrompt)} />
              <Link
                href={inspirationWorkbenchUrl(selectedPrompt.id)}
                className="studio-primary"
              >
                带入工作台去生图
                <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </DialogActions>
          }
        >
          <div className={styles.detailGrid}>
            <div className={styles.detailArtwork}>
              {selectedPrompt.imageUrl && (
                <img
                  src={resolveImageUrl(selectedPrompt.imageUrl)}
                  alt={selectedPrompt.title}
                  className={styles.detailImage}
                />
              )}
            </div>
            <div className={styles.detailPanel}>
              <div className={styles.detailPromptBox}>
                <h3 className={styles.detailPromptLabel}>提示词 Prompt</h3>
                <p className={styles.detailPromptText}>{selectedPrompt.prompt}</p>
              </div>
            </div>
          </div>
        </InfoDialog>
      )}
    </section>
  )
}

export function HomePromptGuideSection() {
  return (
    <section className={styles.section} aria-labelledby="home-prompt-guide-title">
      <div className={styles.container}>
        <div className={styles.galleryHeader}>
          <div className={styles.sectionHeaderCompact}>
            <h2 id="home-prompt-guide-title" className={styles.sectionTitle}>
              把空洞的形容词，换成光影、构图与质感
            </h2>
            <p className={styles.sectionLead}>
              少堆“高清、高级感”，像摄影师一样直接交代镜头、光线与材质。
            </p>
          </div>
          <Link href="/tools/image-to-prompt" className={styles.textLink}>
            试试图片反推
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>

        <div className={styles.compareGrid}>
          <article className={styles.compareCardMuted}>
            <div className={styles.compareTop}>
              <span className={styles.compareLabelMuted}>凭感觉描述</span>
              <p className={styles.compareQuoteMuted}>“一个好看的护肤品主图，高级感、高清。”</p>
              <p className={styles.compareNote}>缺少景别、光源方向、台面材质与色彩边界</p>
            </div>
            <div className={styles.compareThumb}>
              <Image
                src="/images/marketing/sunny/commerce/skincare-base.webp"
                alt="缺少光线与场景交代的基础商品图"
                fill
                sizes="(max-width: 760px) 100vw, 50vw"
                quality={85}
                className={styles.compareImage}
              />
            </div>
          </article>

          <article className={styles.compareCardStrong}>
            <div className={styles.compareTop}>
              <span className={styles.compareLabelStrong}>像摄影师一样交代画面</span>
              <p className={styles.compareQuoteStrong}>
                “磨砂玻璃精华瓶居中特写，45° 侧逆窗光在温润米白洞石台面上投下柔和长影，低饱和暖白配色，上方留白
                30% 便于排版。”
              </p>
              <div className={styles.tagRow}>
                {promptTags.map((tag) => (
                  <span key={tag} className={styles.tagChip}>
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className={styles.compareThumb}>
              <Image
                src="/images/marketing/sunny/commerce/skincare-scene.webp"
                alt="交代光线、材质与留白后的商业场景成图"
                fill
                sizes="(max-width: 760px) 100vw, 50vw"
                quality={85}
                className={styles.compareImage}
              />
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}

export function HomeFaqAndClosingSection({ brandName = 'iStudio' }: { brandName?: string }) {
  const faqItems = homeFaqs.slice(0, 4)

  return (
    <>
      <section className={styles.section} aria-labelledby="home-faq-title">
        <div className={styles.containerNarrow}>
          <h2 id="home-faq-title" className={styles.sectionTitle}>
            你可能会关心
          </h2>
          <div className={styles.faqList}>
            {faqItems.map((item) => (
              <details key={item.question} className={styles.faqItem}>
                <summary className={styles.faqSummary}>
                  <span>{item.question.replaceAll('iStudio', brandName)}</span>
                  <Plus size={16} className={styles.faqIcon} aria-hidden="true" />
                </summary>
                <p className={styles.faqAnswer}>{item.answer.replaceAll('iStudio', brandName)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.closingSection} aria-labelledby="home-closing-title">
        <div className={styles.container}>
          <div className={styles.closingCard}>
            <h2 id="home-closing-title" className={styles.closingTitle}>
              下一个脑海里的画面，现在就让它出现
            </h2>
            <p className={styles.closingSubtitle}>
              打开 {brandName}，从第一句提示词、一张商品实拍或一幅画廊灵感开始。
            </p>
            <div className={styles.closingActions}>
              <Link href="/studio?mode=general" className={styles.closingPrimary}>
                免费生成第一张图
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/inspiration" className={styles.closingSecondary}>
                浏览作品画廊
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
