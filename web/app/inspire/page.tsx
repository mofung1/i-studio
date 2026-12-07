import { InspirationGallery } from '@/components/inspiration-gallery'
import { StudioShell } from '@/components/studio-shell'
import { PromptReverseButton } from '@/components/prompt-reverse-provider'
import { getSiteBranding } from '@/lib/site-settings-server'
import Link from 'next/link'
import { History, Plus } from 'lucide-react'
import layout from '@/components/assets/library-layout.module.css'

export async function generateMetadata() {
  const { name } = await getSiteBranding()
  return {
    title: `灵感广场 | ${name}`,
    description: '公开浏览创作灵感，搜索与复制提示词，带入 AI 图片创作工作台。',
  }
}

export default function InspirePage() {
  return (
    <StudioShell section="inspire" title="灵感库" backToTop="inspiration-records" actions={false}>
      <InspirationGallery
        pageActions={
          <div className={layout.controls}>
            <Link className="studio-secondary" href="/inspire/submissions">
              <History size={15} aria-hidden="true" />
              我的投稿
            </Link>
            <PromptReverseButton />
            <Link className="studio-secondary" href="/inspire/submissions?new=1">
              <Plus size={15} aria-hidden="true" />
              分享提示词
            </Link>
          </div>
        }
      />
    </StudioShell>
  )
}
