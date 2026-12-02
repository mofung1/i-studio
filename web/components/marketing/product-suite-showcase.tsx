import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'

import { CommerceExampleGallery } from '@/components/commerce-example-gallery'
import { commerceRecipeUrl, productMainRecipe } from '@/lib/commerce-recipe'
import styles from './product-suite-showcase.module.css'

export function ProductSuiteShowcase() {
  return (
    <section
      className={`marketing-section ${styles.section}`}
      aria-labelledby="product-suite-title"
    >
      <div className={styles.intro}>
        <h2 id="product-suite-title">一张商品原图，三张上架图。</h2>
        <p>换上你的商品原图，按需要调整描述，再确认积分生成整套。</p>
      </div>
      <CommerceExampleGallery
        recipeId={productMainRecipe.id}
        className={styles.photos}
        sizes="(max-width: 760px) 46vw, (max-width: 1320px) 23vw, 300px"
      />
      <Link
        href={commerceRecipeUrl(productMainRecipe)}
        className={`marketing-button ${styles.action}`}
      >
        用我的商品做同款 <ArrowUpRight size={17} aria-hidden="true" />
      </Link>
    </section>
  )
}
