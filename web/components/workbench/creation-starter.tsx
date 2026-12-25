import { ArrowUpRight } from 'lucide-react'
import Image from 'next/image'
import { CommerceExampleGallery } from '@/components/commerce-example-gallery'
import type { CommerceRecipe } from '@/lib/commerce-recipe'
import type { CommerceTaskType } from '@/lib/contracts'
import { generalCreationExamples, type CreationExample } from '@/lib/creation-examples'
import { CommerceCasePreview } from './commerce-case-preview'
import { taskMeta } from './shared'

export function CreationStarter({
  mode,
  task,
  canApply,
  recipePreview,
  disabled,
  onApply,
}: {
  mode: 'general' | 'commerce'
  task: CommerceTaskType
  canApply: boolean
  projectId?: string | null
  recipePreview?: CommerceRecipe
  disabled?: boolean
  onApply: (example: CreationExample) => void
  onOpenRecipe?: (href: string) => void
}) {
  if (recipePreview) {
    const title = `${recipePreview.title}案例效果`
    return (
      <section className="creation-starter creation-starter-recipe" aria-label={title}>
        <h2>{title}</h2>
        <CommerceExampleGallery
          recipeId={recipePreview.id}
          sizes="(max-width: 560px) 45vw, (max-width: 780px) 24vw, 252px"
        />
      </section>
    )
  }

  if (mode === 'commerce') {
    return (
      <section
        className="creation-starter creation-starter-commerce"
        aria-label={`${taskMeta[task].title}效果示例`}
      >
        <CommerceCasePreview task={task} />
      </section>
    )
  }

  if (!canApply) return null

  return (
    <section className="creation-starter creation-starter-general" aria-label="创作入门">
      <div className="creation-example-suggestions" role="group" aria-label="精选灵感推荐">
        <h3>精选灵感推荐</h3>
        <div className="creation-example-list">
          {generalCreationExamples.map((example) => (
            <button
              key={example.title}
              type="button"
              aria-label={`填入描述 ${example.title}`}
              disabled={disabled}
              onClick={() => onApply(example)}
            >
              <span className="creation-example-art">
                {example.preview && (
                  <Image
                    src={example.preview.src}
                    alt=""
                    fill
                    sizes="(max-width: 780px) 92vw, (max-width: 1280px) 34vw, 380px"
                    style={{ objectPosition: example.preview.position }}
                  />
                )}
                <span className="creation-example-pill" aria-hidden="true">
                  一键同款
                  <ArrowUpRight size={12} />
                </span>
              </span>
              <span className="creation-example-label">
                <strong>{example.title}</strong>
                {example.tag && <span className="creation-example-tag">{example.tag}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
