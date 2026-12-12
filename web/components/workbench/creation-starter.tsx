import { ArrowUpRight, Sparkles } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { CommerceExampleGallery } from '@/components/commerce-example-gallery'
import {
  commerceRecipeUrl,
  getCommerceRecipeForTask,
  type CommerceRecipe,
} from '@/lib/commerce-recipe'
import type { CommerceTaskType } from '@/lib/contracts'
import {
  creationExamples,
  generalCreationExamples,
  type CreationExample,
} from '@/lib/creation-examples'
import { CommerceCasePreview } from './commerce-case-preview'
import { DescriptionExamplesMenu } from './description-examples-menu'
import { taskMeta } from './shared'

export function CreationStarter({
  mode,
  task,
  canApply,
  projectId,
  recipePreview,
  disabled,
  onApply,
  onOpenRecipe,
}: {
  mode: 'general' | 'commerce'
  task: CommerceTaskType
  canApply: boolean
  projectId?: string | null
  recipePreview?: CommerceRecipe
  disabled?: boolean
  onApply: (example: CreationExample) => void
  onOpenRecipe: (href: string) => void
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
    const recipe = getCommerceRecipeForTask(task)
    const project = projectId ? new URLSearchParams({ projectId }) : undefined
    const recipeHref = recipe ? commerceRecipeUrl(recipe, project) : undefined
    return (
      <section
        className="creation-starter creation-starter-commerce"
        aria-label={`${taskMeta[task].title}效果示例`}
      >
        <CommerceCasePreview task={task} />
        {(recipeHref || canApply) && (
          <div className="commerce-starter-actions">
            {recipeHref && (
              <Link
                className="studio-secondary"
                href={recipeHref}
                aria-disabled={disabled || undefined}
                onNavigate={(event) => {
                  event.preventDefault()
                  if (!disabled) onOpenRecipe(recipeHref)
                }}
              >
                用我的商品做同款
                <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            )}
            {canApply && (
              <DescriptionExamplesMenu
                examples={creationExamples(mode, task)}
                disabled={disabled}
                onApply={onApply}
              />
            )}
          </div>
        )}
      </section>
    )
  }

  return (
    <section className="creation-starter creation-starter-general" aria-label="创作入门">
      <div className="creation-preview-empty">
        <span className="creation-starter-badge">
          <Sparkles size={13} aria-hidden="true" />
          灵感工作台
        </span>
        <h2>从一句话，开启视觉创作</h2>
        <p className="creation-starter-lead">
          {canApply
            ? '输入画面描述，或点击下方精选灵感一键填入同款参数'
            : '提交创作后，可在这里查看进度和成片。'}
        </p>
      </div>
      {canApply && (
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
      )}
    </section>
  )
}
