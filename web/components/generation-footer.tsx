'use client'

import { ArrowUp, Loader2, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAccount } from './account-provider'
import {
  GenerationCost,
  type CreditHelpNavigation,
  type useGenerationCost,
} from './generation-cost'
import { LoginLink } from './login-link'

interface GenerationFooterProps {
  cost: ReturnType<typeof useGenerationCost>
  label: string
  onSubmit: () => void
  disabled?: boolean
  busy?: boolean
  title?: string
  describedBy?: string
  creditHelp?: CreditHelpNavigation
  popoverContainer?: HTMLElement | null
  hideCost?: boolean
  iconOnlySubmit?: boolean
  children?: ReactNode
}

export function GenerationFooter({
  cost,
  label,
  onSubmit,
  disabled = false,
  busy = false,
  title,
  describedBy,
  creditHelp,
  popoverContainer,
  hideCost = false,
  iconOnlySubmit = false,
  children,
}: GenerationFooterProps) {
  const { account } = useAccount()

  return (
    <div className="generation-footer">
      {!hideCost && (
        <GenerationCost
          {...cost}
          fallbackBalance={{ availableMinor: account.available, creditName: account.creditName }}
          creditHelp={creditHelp}
          popoverContainer={popoverContainer}
        />
      )}
      {children}
      {!cost.authenticated && !cost.loading ? (
        <LoginLink
          className={iconOnlySubmit ? 'generate-button is-icon-only' : 'generate-button'}
          aria-label={iconOnlySubmit ? '登录后开始创作' : undefined}
          title={iconOnlySubmit ? '登录后开始创作' : undefined}
        >
          {iconOnlySubmit ? (
            <>
              <ArrowUp size={16} aria-hidden="true" />
              <span className="sr-only">登录后开始创作</span>
            </>
          ) : (
            <>
              <Sparkles size={17} aria-hidden="true" />
              登录后开始创作
            </>
          )}
        </LoginLink>
      ) : (
        <button
          className={iconOnlySubmit ? 'generate-button is-icon-only' : 'generate-button'}
          type="button"
          disabled={disabled || busy || cost.loading || !cost.quote?.canAfford}
          title={title || (iconOnlySubmit ? label : undefined)}
          aria-label={iconOnlySubmit ? label : undefined}
          aria-busy={busy || undefined}
          aria-describedby={describedBy}
          onClick={onSubmit}
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : iconOnlySubmit ? (
            <ArrowUp size={16} aria-hidden="true" />
          ) : (
            <Sparkles size={17} aria-hidden="true" />
          )}
          {iconOnlySubmit ? (
            <span className="sr-only">{cost.loading ? '正在确认登录状态…' : label}</span>
          ) : cost.loading ? (
            '正在确认登录状态…'
          ) : (
            label
          )}
        </button>
      )}
    </div>
  )
}
