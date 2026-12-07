import { Suspense } from 'react'
import { LoginForm } from '@/components/login-form'
import { FeatureImage } from '@/components/marketing/feature-image'
import { MarketingNavigation } from '@/components/marketing/navigation'
import { marketingAssets } from '@/lib/marketing-assets'
import './login.css'

export default function LoginPage() {
  return (
    <div className="marketing-site marketing-auth">
      <a className="skip-link" href="#login-main">
        跳至主要内容
      </a>
      <MarketingNavigation />
      <main id="login-main" className="marketing-container marketing-auth-board" tabIndex={-1}>
        <Suspense
          fallback={
            <div className="marketing-card marketing-auth-panel" aria-label="登录页加载中" />
          }
        >
          <LoginForm />
        </Suspense>
        <FeatureImage
          image={marketingAssets.future}
          caption="玻璃温室"
          sizes="(max-width: 760px) 94vw, (max-width: 980px) 50vw, 480px"
          priority
        />
      </main>
    </div>
  )
}
