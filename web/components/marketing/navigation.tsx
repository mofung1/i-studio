'use client'

import Link from 'next/link'
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { usePathname } from 'next/navigation'
import { BookOpen, ChevronRight, Grid2X2, Menu, UserRound, X } from 'lucide-react'
import { Brand } from '@/components/brand'
import { ThemeToggle } from '@/components/theme-toggle'
import { useAccount } from '@/components/account-provider'
import { defaultReturnPath as workbenchUrl } from '@/lib/navigation'

const loginUrl = `/login?next=${encodeURIComponent(workbenchUrl)}`

export function MarketingNavigation() {
  const [open, setOpen] = useState(false)
  const navigation = useRef<HTMLElement>(null)
  const menu = useRef<HTMLButtonElement>(null)
  const pathname = usePathname()
  const onHomePage = pathname === '/'
  const onLoginPage = pathname === '/login'
  const { account } = useAccount()
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    if (open) navigation.current?.querySelector<HTMLAnchorElement>('a')?.focus()
  }, [open])

  function selectTool(event: MouseEvent<HTMLAnchorElement>, target: string) {
    setOpen(false)
    if (
      onHomePage &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0
    ) {
      requestAnimationFrame(() => document.getElementById(target)?.focus({ preventScroll: true }))
    }
  }

  function closeOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      menu.current?.focus()
    }
  }

  function closeOnBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }

  const toolLinks = (
    <>
      <Link href="/#ai-tools" onClick={(event) => selectTool(event, 'showcase-image-generator')}>
        AI 工具
      </Link>
      <Link
        href="/#commerce-tools"
        onClick={(event) => selectTool(event, 'showcase-product-photo')}
      >
        电商工具
      </Link>
    </>
  )

  if (onHomePage) {
    return (
      <header className="marketing-header" onKeyDown={closeOnEscape} onBlur={closeOnBlur}>
        <div className="marketing-container marketing-header-inner">
          <Brand />
          <nav
            ref={navigation}
            id="marketing-navigation"
            className="marketing-home-nav"
            data-open={open}
            aria-label="官网导航"
          >
            {toolLinks}
            <Link href="/inspiration">灵感广场</Link>
            <Link
              className="marketing-mobile-login"
              href={account.authenticated ? workbenchUrl : loginUrl}
            >
              {account.authenticated ? '我的工作台' : '登录 / 注册'}
            </Link>
          </nav>
          <div className="marketing-header-actions">
            <ThemeToggle />
            {!account.authenticated && (
              <Link className="marketing-login" href={loginUrl}>
                登录 / 注册
              </Link>
            )}
            <Link href={workbenchUrl} className="marketing-button marketing-button-small">
              {account.authenticated ? '进入工作台' : '开始创作'}
            </Link>
            <button
              ref={menu}
              className="marketing-menu"
              type="button"
              aria-label={open ? '关闭导航' : '打开导航'}
              aria-controls="marketing-navigation"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>
    )
  }

  return (
    <header className="marketing-header">
      <div className="marketing-header-inner">
        <Brand />
        <nav className="marketing-header-actions" aria-label="官网导航">
          <div className="marketing-menu-group" onKeyDown={closeOnEscape} onBlur={closeOnBlur}>
            <button
              ref={menu}
              className="marketing-menu marketing-header-link"
              type="button"
              aria-label={open ? '关闭工具与导航菜单' : '打开工具与导航菜单'}
              aria-controls="marketing-navigation"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <span className="marketing-menu-text">
                <Grid2X2 size={16} aria-hidden="true" /> 工具
              </span>
              <span className="marketing-menu-icon" aria-hidden="true">
                {open ? <X size={20} /> : <Menu size={20} />}
              </span>
            </button>
            <div
              ref={(element) => {
                navigation.current = element
              }}
              id="marketing-navigation"
              className="marketing-nav"
              hidden={!open}
            >
              {toolLinks}
              <Link className="marketing-nav-mobile" href="/inspiration">
                灵感库
              </Link>
              {!account.authenticated && !onLoginPage && (
                <Link className="marketing-nav-mobile" href={loginUrl}>
                  登录 / 注册
                </Link>
              )}
              <Link className="marketing-nav-mobile-workbench" href={workbenchUrl}>
                进入工作台
              </Link>
            </div>
          </div>
          <Link className="marketing-header-link marketing-header-inspiration" href="/inspiration">
            <BookOpen size={16} aria-hidden="true" /> 灵感库
          </Link>
          <ThemeToggle />
          {!account.authenticated &&
            (onLoginPage ? (
              <span
                className="marketing-button marketing-button-secondary marketing-login"
                aria-current="page"
              >
                <UserRound size={16} aria-hidden="true" /> 登录
              </span>
            ) : (
              <Link
                className="marketing-button marketing-button-secondary marketing-login"
                href={loginUrl}
              >
                <UserRound size={16} aria-hidden="true" /> 登录
              </Link>
            ))}
          <Link href={workbenchUrl} className="marketing-button marketing-header-workbench">
            进入工作台 <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </nav>
      </div>
    </header>
  )
}
