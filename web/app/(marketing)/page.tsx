import { redirect } from 'next/navigation'
import { HomeCinemaHero } from '@/components/marketing/home-cinema-hero'
import {
  HomeCapabilitiesSection,
  HomeCuratedGallery,
  HomeFaqAndClosingSection,
  HomePromptGuideSection,
} from '@/components/marketing/home-editorial-sections'
import { homeDescription } from '@/lib/marketing-content'
import { marketingMetadata, serializeJsonLd, siteStructuredData } from '@/lib/seo'
import { getSiteBranding } from '@/lib/site-settings-server'
import { legacyStudioQuery } from '@/lib/studio-navigation'

export async function generateMetadata() {
  const { name } = await getSiteBranding()
  return marketingMetadata({
    title: 'AI 图片生成器与电商商品图制作工具',
    description: homeDescription.replaceAll('iStudio', name),
    path: '/',
    name,
  })
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const legacy = legacyStudioQuery(await searchParams)
  if (legacy) redirect(legacy)
  const { name } = await getSiteBranding()
  const structuredData = siteStructuredData(name)
  return (
    <>
      {structuredData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
        />
      )}
      <main id="marketing-main" className="marketing-home" tabIndex={-1}>
        <HomeCinemaHero brandName={name} />
        <HomeCapabilitiesSection brandName={name} />
        <HomeCuratedGallery />
        <HomePromptGuideSection />
        <HomeFaqAndClosingSection brandName={name} />
        <p className="marketing-visual-disclosure marketing-container">
          {name} 面向个人创作者与电商团队，支持 AI
          文生图、参考图控图、商品主图与模特上身、图片反推及公开提示词灵感库。首页概念展示图为 AI
          视觉示例，灵感画廊作品保留各自来源署名。
        </p>
      </main>
    </>
  )
}
