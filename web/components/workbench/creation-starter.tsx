import { ArrowUpRight } from 'lucide-react'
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
        <h2>效果示例</h2>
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
      <h2>{canApply ? '从一个想法开始' : '继续完善这次创作'}</h2>
      <p className="creation-starter-lead">
        {canApply
          ? '写下主体、场景和风格，也可以从下面的描述示例开始。'
          : '描述可继续编辑，也可以按需添加参考图片；准备好后再确认参数与积分。'}
      </p>
      {canApply && (
        <div className="creation-example-list" role="group" aria-label="描述示例">
          {generalCreationExamples.map((example) => (
            <button
              key={example.title}
              type="button"
              aria-label={`填入描述 ${example.title}`}
              disabled={disabled}
              onClick={() => onApply(example)}
            >
              <span className="creation-example-art">
                <Image
                  src={example.preview.src}
                  alt=""
                  fill
                  sizes="(max-width: 1080px) 134px, 196px"
                  style={{ objectPosition: example.preview.position }}
                />
              </span>
              <span className="creation-example-label">
                <strong>{example.title}</strong>
                <span>填入描述</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {canApply && <p className="creation-starter-note">图片为风格示意，填入描述后可继续编辑。</p>}
    </section>
  )
}
