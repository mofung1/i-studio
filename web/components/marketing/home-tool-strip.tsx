import Image from 'next/image'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'

import type { CommerceTaskType } from '@/lib/contracts'
import { studioToolUrl } from '@/lib/studio-navigation'
import styles from './home-tool-strip.module.css'

interface ToolShortcut {
  task: CommerceTaskType
  title: string
  desc: string
  thumb: string
  thumbAlt: string
  hoverThumb?: string
  hoverAlt?: string
}

const toolShortcuts: readonly ToolShortcut[] = [
  {
    task: 'product-main',
    title: '商品主图',
    desc: '实拍秒变大片主图',
    thumb: '/images/commerce/recipes/product-main-scene.webp',
    thumbAlt: '商品主图场景成图示例',
    hoverThumb: '/images/commerce/recipes/product-main-detail.webp',
    hoverAlt: '商品主图特写细节示例',
  },
  {
    task: 'product-retouch',
    title: '产品精修',
    desc: '去瑕疵提材质光影',
    thumb: '/images/commerce/retouch.webp',
    thumbAlt: '产品精修质感提升示例',
  },
  {
    task: 'viral-recreate',
    title: '爆款复刻',
    desc: '参考版式一键换品',
    thumb: '/images/commerce/recreate.webp',
    thumbAlt: '爆款复刻版式套用示例',
  },
  {
    task: 'clothing-set',
    title: '服装组图',
    desc: '单件成套多角度上身',
    thumb: '/images/commerce/recipes/clothing-set-front.webp',
    thumbAlt: '服装组图正面穿搭示例',
    hoverThumb: '/images/commerce/recipes/clothing-set-side.webp',
    hoverAlt: '服装组图侧面穿搭示例',
  },
  {
    task: 'detail-page',
    title: '商品详情',
    desc: '一张原图出整套详情',
    thumb: '/images/commerce/recipes/detail-page-hero.webp',
    thumbAlt: '商品详情首图成图示例',
    hoverThumb: '/images/commerce/recipes/detail-page-material.webp',
    hoverAlt: '商品详情材质微距示例',
  },
]

export function HomeToolStrip() {
  return (
    <section id="home-tools" className={styles.stripSection} aria-label="电商视觉工具快捷入口">
      <div className={styles.grid}>
        {toolShortcuts.map((item) => (
          <Link
            key={item.task}
            href={studioToolUrl('commerce', item.task)}
            className={styles.card}
          >
            <span className={styles.thumbFrame} aria-hidden="true">
              <Image
                src={item.thumb}
                alt={item.thumbAlt}
                fill
                sizes="72px"
                className={styles.thumbPrimary}
              />
              {item.hoverThumb && (
                <Image
                  src={item.hoverThumb}
                  alt={item.hoverAlt ?? item.thumbAlt}
                  fill
                  sizes="72px"
                  className={styles.thumbReveal}
                />
              )}
              <span className={styles.thumbSheen} />
            </span>

            <span className={styles.meta}>
              <strong className={styles.title}>{item.title}</strong>
              <span className={styles.desc}>{item.desc}</span>
            </span>

            <span className={styles.arrow} aria-hidden="true">
              <ArrowUpRight size={14} />
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}
