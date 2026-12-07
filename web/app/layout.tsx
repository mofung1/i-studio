import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { SiteBrandingProvider } from '@/components/site-branding-provider'
import { PromptReverseProvider } from '@/components/prompt-reverse-provider'
import { getSiteBranding } from '@/lib/site-settings-server'
import { siteLogoUrl, siteTitle } from '@/lib/site-settings'
import { getSeoEnvironment, privateRobots } from '@/lib/seo'

import { AccountProvider } from '@/components/account-provider'
import { SiteAnnouncement } from '@/components/site-announcement'
import { FeedbackProvider } from '@/components/feedback-provider'
import { StudioRouteFrame } from '@/components/studio-frame'
import './operations.css'
import './globals.css'
import './studio.css'
import './prompt-reverse.css'
import './library.css'
import './canvas.css'
import '../styles/marketing.css'
import '../styles/feedback.css'

const themeScript = `(function(){var theme;try{theme=localStorage.getItem('istudio-theme')}catch(e){}document.documentElement.setAttribute('data-theme',theme==='dark'||(theme!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light')})();`

const railPreferenceScript = `(function(){try{document.documentElement.setAttribute('data-studio-rail',localStorage.getItem('istudio-rail-collapsed')==='true'?'collapsed':'expanded')}catch(e){}})();`

export async function generateMetadata(): Promise<Metadata> {
  const branding = await getSiteBranding()
  const { origin } = getSeoEnvironment()
  return {
    metadataBase: origin ? new URL(origin) : undefined,
    title: siteTitle(branding.name),
    description: '个人 AI 生图、灵感探索与电商视觉创作工作台',
    icons: { icon: siteLogoUrl(branding.logoPath) || '/icon.svg' },
    robots: privateRobots,
  }
}

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const branding = await getSiteBranding()
  return (
    <html lang="zh-CN" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: railPreferenceScript }} />
      </head>
      <body>
        <SiteBrandingProvider initialBranding={branding}>
          <AccountProvider>
            <FeedbackProvider>
              <PromptReverseProvider>
                <StudioRouteFrame>{children}</StudioRouteFrame>
              </PromptReverseProvider>
              <SiteAnnouncement />
            </FeedbackProvider>
          </AccountProvider>
        </SiteBrandingProvider>
      </body>
    </html>
  )
}
