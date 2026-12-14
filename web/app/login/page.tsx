import Image from 'next/image'
import Link from 'next/link'
import { Suspense } from 'react'
import { Brand } from '@/components/brand'
import { LoginForm } from '@/components/login-form'
import { ThemeToggle } from '@/components/theme-toggle'
import { marketingAssets } from '@/lib/marketing-assets'
import './login.css'

export default function LoginPage() {
  return (
    <div className="auth-split-page">
      <a className="skip-link" href="#login-main">
        跳至主要内容
      </a>

      <aside className="auth-visual-panel" aria-label="品牌视觉展示">
        <Image
          src={marketingAssets.future.src}
          alt={marketingAssets.future.alt}
          fill
          priority
          sizes="(max-width: 860px) 100vw, 55vw"
          className="auth-visual-image"
        />
        <div className="auth-visual-scrim" aria-hidden="true" />

        <div className="auth-visual-content">
          <div className="auth-brand-badge">
            <Brand href="/" />
          </div>

          <div className="auth-hero-copy">
            <p className="auth-hero-eyebrow">AI IMAGE PLATFORM</p>
            <p className="auth-hero-headline" aria-hidden="true">
              <span>意象</span>
              <span>由此</span>
              <span>显形</span>
            </p>
            <p className="auth-hero-tagline">与 AI 协同——激发你的无限创作力</p>
          </div>
        </div>
      </aside>

      <main id="login-main" className="auth-form-panel" tabIndex={-1}>
        <div className="auth-top-utilities">
          <ThemeToggle />
          <Link className="auth-home-link" href="/">
            首页
          </Link>
        </div>

        <div className="auth-form-container">
          <Suspense
            fallback={
              <div className="auth-form-skeleton" aria-label="登录页加载中">
                <div className="auth-skeleton-title" />
                <div className="auth-skeleton-field" />
                <div className="auth-skeleton-field" />
                <div className="auth-skeleton-button" />
              </div>
            }
          >
            <LoginForm />
          </Suspense>

          <footer className="auth-form-footer">
            <Link href="/inspiration">灵感广场</Link>
            <Link href="/tools/ai-image-generator">创作工具</Link>
          </footer>
        </div>
      </main>
    </div>
  )
}
