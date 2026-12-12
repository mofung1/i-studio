'use client'

import {
  Box,
  Folder,
  Image as ImageIcon,
  LayoutGrid,
  Frame,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import { StudioNavigationLink } from '@/components/studio-navigation-link'
import { useEffect, useRef, useState } from 'react'

import { Brand } from '@/components/brand'
import { FeedbackButton } from '@/components/feedback-provider'
import type { CommerceTaskType } from '@/lib/contracts'
import { preserveStudioProject, studioToolUrl } from '@/lib/studio-navigation'
import type { WorkbenchMode } from './shared'

export type StudioSection =
  | 'general'
  | 'commerce'
  | 'inspire'
  | 'history'
  | 'assets'
  | 'settings'
  | 'products'
  | 'canvas'

export interface WorkbenchRailProps {
  mode?: WorkbenchMode
  section?: StudioSection
  projectId?: string | null
  onChangeMode?: (mode: WorkbenchMode) => void
  onChangeTask?: (task: CommerceTaskType) => void
  onNewCreation?: (href: string) => void
}

type RailIndicatorRect = {
  top: number
  left: number
  width: number
  height: number
}

let lastRailIndicatorRect: RailIndicatorRect | null = null

export function WorkbenchRail({
  mode,
  section = mode ?? 'general',
  projectId,
  onChangeMode,
  onChangeTask,
  onNewCreation,
}: WorkbenchRailProps) {
  const project = projectId ? new URLSearchParams({ projectId }) : undefined
  const generalUrl = studioToolUrl('general', undefined, project)
  const commerceUrl = studioToolUrl('commerce', 'product-main', project)
  const inCommerce = section === 'commerce'
  const [collapsed, setCollapsed] = useState(false)
  const [navigationOpen, setNavigationOpen] = useState(false)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!navigationOpen) return
    rail.current?.querySelector<HTMLElement>('.workbench-rail-nav > :is(a, button)')?.focus()
    const closeOutside = (event: PointerEvent) => {
      if (!rail.current?.contains(event.target as Node)) setNavigationOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [navigationOpen])
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem('istudio-rail-collapsed') === 'true')
    } catch {
      /* Storage may be unavailable. */
    }
  }, [])

  useEffect(() => {
    const nav = navRef.current
    const pill = indicatorRef.current
    if (!nav || !pill) return

    const applyRect = (rect: RailIndicatorRect) => {
      pill.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`
      pill.style.width = `${rect.width}px`
      pill.style.height = `${rect.height}px`
    }

    const syncIndicator = (allowAnimate: boolean) => {
      const active = nav.querySelector<HTMLElement>(':scope > .active')
      if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
        pill.style.opacity = '0'
        delete nav.dataset.indicatorReady
        return
      }

      const next: RailIndicatorRect = {
        top: active.offsetTop,
        left: active.offsetLeft,
        width: active.offsetWidth,
        height: active.offsetHeight,
      }
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const prev = lastRailIndicatorRect
      const moved =
        prev !== null &&
        (prev.top !== next.top ||
          prev.left !== next.left ||
          prev.width !== next.width ||
          prev.height !== next.height)

      if (allowAnimate && !reducedMotion && moved && prev) {
        if (!nav.dataset.indicatorReady) {
          pill.style.transition = 'none'
          applyRect(prev)
          pill.style.opacity = '1'
          nav.dataset.indicatorReady = 'true'
          void pill.getBoundingClientRect()
          pill.style.transition = ''
        } else {
          pill.style.transition = ''
          pill.style.opacity = '1'
        }
        applyRect(next)
      } else {
        pill.style.transition = 'none'
        applyRect(next)
        pill.style.opacity = '1'
        nav.dataset.indicatorReady = 'true'
        requestAnimationFrame(() => {
          if (indicatorRef.current) indicatorRef.current.style.transition = ''
        })
      }

      lastRailIndicatorRect = next
    }

    syncIndicator(true)

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => syncIndicator(false))
    observer.observe(nav)
    return () => observer.disconnect()
  }, [section, collapsed, navigationOpen])

  function toggleRail() {
    const next = !collapsed
    setCollapsed(next)
    document.documentElement.setAttribute('data-studio-rail', next ? 'collapsed' : 'expanded')
    try {
      window.localStorage.setItem('istudio-rail-collapsed', String(next))
    } catch {
      /* Collapse still works without persistence. */
    }
  }

  function enterCommerce() {
    if (!inCommerce) onChangeTask?.('product-main')
  }

  return (
    <aside
      className={`workbench-rail${navigationOpen ? ' is-navigation-open' : ''}`}
      aria-label="工作台导航"
      ref={rail}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setNavigationOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && navigationOpen) {
          event.preventDefault()
          setNavigationOpen(false)
          navigationToggle.current?.focus()
        }
      }}
    >
      <div className="studio-rail-heading">
        <div className="workbench-rail-brand">
          <Brand href={generalUrl} />
        </div>
      </div>
      <button
        type="button"
        className="studio-rail-toggle"
        aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
        aria-expanded={!collapsed}
        aria-controls="studio-navigation"
        onClick={toggleRail}
      >
        {collapsed ? (
          <PanelLeftOpen size={17} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <PanelLeftClose size={17} strokeWidth={1.75} aria-hidden="true" />
        )}
        <span className="studio-rail-toggle-label" aria-hidden="true">
          {collapsed ? '展开侧边栏' : '收起侧边栏'}
        </span>
      </button>
      <StudioNavigationLink
        className="studio-new"
        href={generalUrl}
        scroll={false}
        aria-label="新建创作"
        title="新建创作"
        onNavigate={(event) => {
          if (!onNewCreation) return
          event.preventDefault()
          onNewCreation(generalUrl)
        }}
      >
        <Plus size={18} />
        <span>新建创作</span>
      </StudioNavigationLink>
      <nav
        ref={navRef}
        id="studio-navigation"
        className="workbench-rail-nav"
        aria-label="主导航"
        onClick={(event) => {
          const action = (event.target as Element).closest('a, button')
          if (navigationOpen && action) {
            setNavigationOpen(false)
            navigationToggle.current?.focus()
          }
        }}
      >
        <span ref={indicatorRef} className="workbench-rail-indicator" aria-hidden="true" />
        {onChangeMode ? (
          <button
            type="button"
            className={section === 'general' ? 'active' : ''}
            aria-label="AI 生图"
            title="AI 生图"
            aria-pressed={section === 'general'}
            onClick={() => onChangeMode('general')}
          >
            <ImageIcon size={18} />
            <span>AI 生图</span>
          </button>
        ) : (
          <StudioNavigationLink
            href={generalUrl}
            className={section === 'general' ? 'active' : ''}
            aria-label="AI 生图"
            title="AI 生图"
            aria-current={section === 'general' ? 'page' : undefined}
          >
            <ImageIcon size={18} />
            <span>AI 生图</span>
          </StudioNavigationLink>
        )}
        {onChangeTask ? (
          <button
            type="button"
            className={inCommerce ? 'active' : ''}
            aria-label="电商工具"
            title="电商工具"
            aria-pressed={inCommerce}
            onClick={enterCommerce}
          >
            <LayoutGrid size={18} aria-hidden="true" />
            <span>电商工具</span>
          </button>
        ) : (
          <StudioNavigationLink
            href={commerceUrl}
            className={inCommerce ? 'active' : ''}
            aria-label="电商工具"
            title="电商工具"
            aria-current={inCommerce ? 'page' : undefined}
          >
            <LayoutGrid size={18} aria-hidden="true" />
            <span>电商工具</span>
          </StudioNavigationLink>
        )}
        <StudioNavigationLink
          href="/canvas"
          className={section === 'canvas' ? 'active' : ''}
          aria-label="智能画布"
          title="智能画布"
          aria-current={section === 'canvas' ? 'page' : undefined}
        >
          <Frame size={18} />
          <span>智能画布</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href="/inspire"
          className={section === 'inspire' ? 'active' : ''}
          aria-label="灵感库"
          title="灵感库"
          aria-current={section === 'inspire' ? 'page' : undefined}
        >
          <Sparkles size={18} />
          <span>灵感库</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href="/assets"
          className={section === 'assets' || section === 'history' ? 'active' : ''}
          aria-label="我的资产"
          title="我的资产"
          aria-current={section === 'assets' || section === 'history' ? 'page' : undefined}
        >
          <Folder size={18} />
          <span>我的资产</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href={preserveStudioProject('/products', project)}
          className={section === 'products' ? 'active' : ''}
          aria-label="商品档案"
          title="商品档案"
          aria-current={section === 'products' ? 'page' : undefined}
        >
          <Box size={18} />
          <span>商品档案</span>
        </StudioNavigationLink>
      </nav>
      <div
        id="studio-rail-footer"
        className="studio-rail-footer"
        onClick={() => setNavigationOpen(false)}
      >
        <FeedbackButton />
        <StudioNavigationLink
          href="/account"
          aria-label="个人中心"
          title="个人中心"
          aria-current={section === 'settings' ? 'page' : undefined}
        >
          <Settings size={18} />
          <span>个人中心</span>
        </StudioNavigationLink>
      </div>
      <nav className="studio-mobile-bar" aria-label="常用入口">
        {onChangeMode ? (
          <button
            type="button"
            aria-pressed={section === 'general'}
            onClick={() => {
              setNavigationOpen(false)
              onChangeMode('general')
            }}
          >
            <ImageIcon size={19} aria-hidden="true" />
            <span>AI 生图</span>
          </button>
        ) : (
          <StudioNavigationLink
            href={generalUrl}
            aria-current={section === 'general' ? 'page' : undefined}
          >
            <ImageIcon size={19} aria-hidden="true" />
            <span>AI 生图</span>
          </StudioNavigationLink>
        )}
        {onChangeTask ? (
          <button
            type="button"
            aria-pressed={inCommerce}
            onClick={() => {
              setNavigationOpen(false)
              enterCommerce()
            }}
          >
            <LayoutGrid size={19} aria-hidden="true" />
            <span>电商工具</span>
          </button>
        ) : (
          <StudioNavigationLink
            href={commerceUrl}
            aria-current={inCommerce ? 'page' : undefined}
            onClick={() => setNavigationOpen(false)}
          >
            <LayoutGrid size={19} aria-hidden="true" />
            <span>电商工具</span>
          </StudioNavigationLink>
        )}
        <StudioNavigationLink
          href="/assets"
          aria-current={section === 'assets' || section === 'history' ? 'page' : undefined}
          onClick={() => setNavigationOpen(false)}
        >
          <Folder size={19} aria-hidden="true" />
          <span>我的资产</span>
        </StudioNavigationLink>
        <button
          ref={navigationToggle}
          type="button"
          className="studio-mobile-navigation-toggle"
          aria-label={navigationOpen ? '收起导航' : '展开导航'}
          aria-expanded={navigationOpen}
          aria-controls="studio-navigation studio-rail-footer"
          onClick={() => setNavigationOpen((open) => !open)}
        >
          {navigationOpen ? (
            <X size={19} aria-hidden="true" />
          ) : (
            <Menu size={19} aria-hidden="true" />
          )}
          <span>更多</span>
        </button>
      </nav>
    </aside>
  )
}
