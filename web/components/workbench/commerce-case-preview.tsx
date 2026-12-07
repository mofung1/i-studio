'use client'

import { ChevronRight, Columns2 } from 'lucide-react'
import Image from 'next/image'
import { useState, type CSSProperties } from 'react'
import { CommerceComparison } from '@/components/commerce-comparison'
import { ExampleFrame } from '@/components/commerce-example-frame'
import { InfoDialog } from '@/components/info-dialog'
import { getCommerceRecipeForTask, type CommerceRecipe } from '@/lib/commerce-recipe'
import { commerceComparisonExamples, commerceRecipeExamples } from '@/lib/commerce-recipe-examples'
import type { CommerceTaskType } from '@/lib/contracts'
import styles from './commerce-case-preview.module.css'

export function CommerceCasePreview({ task }: { task: CommerceTaskType }) {
  if (task === 'product-retouch' || task === 'viral-recreate')
    return <ComparisonExample key={task} task={task} />
  const recipe = getCommerceRecipeForTask(task)
  return recipe ? <RecipeExample key={recipe.id} recipeId={recipe.id} /> : null
}

function RecipeExample({ recipeId }: { recipeId: CommerceRecipe['id'] }) {
  const { source, outputs } = commerceRecipeExamples[recipeId]
  const exampleName = {
    'product-main-trio': '米白面霜罐',
    'detail-page-trio': '绿玻璃滴管瓶',
    'clothing-model-duo': '米白开领衬衫',
  }[recipeId]
  const [preview, setPreview] = useState<(typeof outputs)[number] | typeof source | null>(null)
  const productMainOutputs = commerceRecipeExamples['product-main-trio'].outputs
  const caseImages =
    recipeId === 'product-main-trio'
      ? [productMainOutputs[1], productMainOutputs[0], productMainOutputs[2]]
      : outputs

  return (
    <>
      <div className={styles.gallery} data-case-count={caseImages.length} data-recipe={recipeId}>
        {caseImages.map((image) => (
          <button
            key={image.src}
            type="button"
            className={styles.sample}
            aria-label={`查看${image.label}`}
            onClick={() => setPreview(image)}
          >
            <Image src={image.src} alt={image.alt} fill unoptimized />
            <span>{image.label}</span>
          </button>
        ))}
      </div>
      <div className={styles.source}>
        <p>
          <strong>{source.label === '服装原图' ? '示例服装' : '示例商品'}</strong> {exampleName}
        </p>
        <button type="button" className="studio-secondary" onClick={() => setPreview(source)}>
          查看原图 <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      {preview && (
        <InfoDialog title={preview.label} hideActions onClose={() => setPreview(null)}>
          <Image
            className={styles.fullImage}
            src={preview.src}
            alt={preview.alt}
            width={preview.width}
            height={preview.height}
            unoptimized
          />
        </InfoDialog>
      )}
    </>
  )
}

function ComparisonExample({ task }: { task: keyof typeof commerceComparisonExamples }) {
  const { src, ratio, before, after } = commerceComparisonExamples[task]
  const [compare, setCompare] = useState(false)
  const isRetouch = task === 'product-retouch'
  return (
    <>
      <div
        className={styles.pair}
        role="group"
        aria-label={isRetouch ? '精修前后效果' : '参考版式与套用商品对照'}
      >
        {[before, after].map(({ alt, label }, index) => (
          <figure key={label}>
            <div
              className={styles.pairFrame}
              style={{ '--case-image-ratio': ratio } as CSSProperties}
            >
              <ExampleFrame src={src} index={index} frames={2} ratio={ratio} alt={alt} contain />
            </div>
            <figcaption>{label}</figcaption>
          </figure>
        ))}
      </div>
      {isRetouch && (
        <div className={styles.compareActions}>
          <button type="button" className="studio-secondary" onClick={() => setCompare(true)}>
            <Columns2 size={15} aria-hidden="true" /> 滑动对比
          </button>
        </div>
      )}
      {compare && (
        <InfoDialog title="产品精修对比" hideActions onClose={() => setCompare(false)}>
          <CommerceComparison
            src={src}
            title="产品精修"
            beforeAlt={before.alt}
            afterAlt={after.alt}
            beforeLabel={before.label}
            afterLabel={after.label}
            frameRatio={ratio}
          />
        </InfoDialog>
      )}
    </>
  )
}
