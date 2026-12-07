import Image from 'next/image'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { commerceComparisonExamples, commerceRecipeExamples } from '@/lib/commerce-recipe-examples'
import { heroArtwork, marketingAssets, productComparison } from '@/lib/marketing-assets'
import { tools, type ToolContent } from '@/lib/marketing-content'
import { FeatureImage } from './feature-image'
import { BottomCta, Example, Faq, Steps } from './sections'
import { ProductComparison } from './product-comparison'

const toolArtwork: Partial<Record<string, { src: string; alt: string }>> = {
  'ai-image-generator': heroArtwork,
  'image-to-prompt': marketingAssets.perfume,
  'ai-product-photo': commerceRecipeExamples['product-main-trio'].outputs[1],
  'ai-fashion-model': commerceRecipeExamples['clothing-model-duo'].outputs[0],
}

function RetouchPreview() {
  const { src, after } = commerceComparisonExamples['product-retouch']
  return (
    <figure className="marketing-card marketing-feature-image">
      <div className="marketing-retouch-preview">
        <div className="marketing-retouch-frame">
          <Image src={src} alt={after.alt} width={1800} height={600} unoptimized priority />
        </div>
      </div>
      <figcaption>效果示例</figcaption>
    </figure>
  )
}

export function ToolPage({ tool }: { tool: ToolContent }) {
  const artwork = toolArtwork[tool.slug] ?? tool.examples.find((example) => example.image)?.image
  return (
    <>
      <main id="marketing-main" className="marketing-container marketing-tool-page" tabIndex={-1}>
        <section
          className="marketing-hero marketing-tool-hero"
          aria-labelledby="marketing-tool-title"
        >
          <div className="marketing-card marketing-hero-copy">
            <h1 id="marketing-tool-title">{tool.h1}</h1>
            <p>{tool.intro}</p>
            <Link className="marketing-button" href={tool.href}>
              {tool.cta} <ChevronRight size={16} aria-hidden="true" />
            </Link>
            <span className="marketing-cta-note">进入工具后登录使用，生图前可查看预计积分。</span>
          </div>
          {tool.slug === 'product-retouch' ? (
            <RetouchPreview />
          ) : (
            artwork && (
              <FeatureImage
                image={artwork}
                caption="效果示例"
                sizes="(max-width: 760px) 94vw, (max-width: 1440px) 53vw, 740px"
                priority
              />
            )
          )}
        </section>
        <section className="marketing-compact-section" aria-labelledby="tool-steps">
          <h2 id="tool-steps">使用步骤</h2>
          <Steps steps={tool.steps} />
        </section>
        <section className="marketing-section" aria-labelledby="tool-features">
          <h2 id="tool-features" className="marketing-tool-feature-title">
            <span>{tool.name}，</span>
            <span>从这里了解</span>
          </h2>
          <div className="marketing-highlight-grid">
            {tool.highlights.map((item, i) => (
              <article
                key={item.title}
                id={tool.slug === 'ai-image-generator' && i === 1 ? 'reference' : undefined}
                className="marketing-card"
              >
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="marketing-section" aria-labelledby="tool-examples">
          <div className="marketing-section-heading">
            <h2 id="tool-examples">{tool.name}的画面与思路</h2>
          </div>
          <div className="marketing-tool-examples">
            {tool.slug === 'ai-product-photo' && <ProductComparison {...productComparison} />}
            {tool.examples.map((example) => (
              <Example key={example.title} example={example} />
            ))}
          </div>
          <p className="marketing-example-note">{tool.note}</p>
        </section>
        <section className="marketing-section marketing-faq-section" aria-labelledby="tool-faq">
          <div>
            <h2 id="tool-faq">
              开始之前，
              <br />
              你可能想了解
            </h2>
            <p>关于{tool.name}的常见问题。</p>
          </div>
          <Faq items={tool.faqs} />
        </section>
        <section className="marketing-section marketing-related" aria-labelledby="related-tools">
          <h2 id="related-tools">继续探索创作工具</h2>
          <div>
            {tools
              .filter((other) => other.slug !== tool.slug)
              .map((other) => (
                <Link
                  className="marketing-button marketing-button-secondary"
                  key={other.slug}
                  href={`/tools/${other.slug}`}
                >
                  {other.name} <ChevronRight size={16} aria-hidden="true" />
                </Link>
              ))}
          </div>
        </section>
      </main>
      <BottomCta action={tool} />
    </>
  )
}
