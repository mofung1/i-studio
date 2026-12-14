'use client'

import {
  Box,
  ChevronDown,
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
  task?: CommerceTaskType
  projectId?: string | null
  onChangeMode?: (mode: WorkbenchMode) => void
  onChangeTask?: (task: CommerceTaskType) => void
  onNewCreation?: (href: string) => void
}

const commerceSubmenuItems: readonly { id: CommerceTaskType; label: string }[] = [
  { id: 'product-main', label: '商品主图' },
  { id: 'product-retouch', label: '产品精修' },
  { id: 'viral-recreate', label: '爆款复刻' },
  { id: 'clothing-set', label: '服装组图' },
  { id: 'detail-page', label: '商品详情' },
]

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
  task = 'product-main',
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
  const [commerceExpanded, setCommerceExpanded] = useState(inCommerce)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const subnavRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)

  const showCommerceSubmenu = commerceExpanded && !collapsed

  useEffect(() => {
    if (inCommerce) setCommerceExpanded(true)
  }, [inCommerce])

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
      const active = nav.querySelector<HTMLElement>('.active')
      if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
        pill.style.opacity = '0'
        delete nav.dataset.indicatorReady
        return
      }

      const navRect = nav.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()
      if (activeRect.width === 0 || activeRect.height === 0) {
        pill.style.opacity = '0'
        delete nav.dataset.indicatorReady
        return
      }

      const next: RailIndicatorRect = {
        top: activeRect.top - navRect.top + nav.scrollTop,
        left: activeRect.left - navRect.left + nav.scrollLeft,
        width: activeRect.width,
        height: activeRect.height,
      }
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const prev = lastRailIndicatorRect
      const moved =
        prev !== null &&
        (Math.abs(prev.top - next.top) > 0.5 ||
          Math.abs(prev.left - next.left) > 0.5 ||
          Math.abs(prev.width - next.width) > 0.5 ||
          Math.abs(prev.height - next.height) > 0.5)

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

    const frame = requestAnimationFrame(() => syncIndicator(true))

    const subnav = subnavRef.current
    const onSubnavEnd = () => syncIndicator(false)
    subnav?.addEventListener('transitionend', onSubnavEnd)

    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => syncIndicator(false))
      observer.observe(nav)
    }

    return () => {
      cancelAnimationFrame(frame)
      subnav?.removeEventListener('transitionend', onSubnavEnd)
      observer?.disconnect()
    }
  }, [section, task, collapsed, navigationOpen, commerceExpanded])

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

  function handleCommerceParentClick() {
    if (collapsed) {
      if (!inCommerce) onChangeTask?.('product-main')
      return
    }
    if (!inCommerce) {
      setCommerceExpanded(true)
      onChangeTask?.('product-main')
    } else {
      setCommerceExpanded((open) => !open)
    }
  }

  function enterCommerceFromMobile() {
    setNavigationOpen(false)
    if (!inCommerce) onChangeTask?.('product-main')
  }

  const commerceParentClass =
    inCommerce && !showCommerceSubmenu
      ? 'workbench-rail-group-trigger active'
      : inCommerce
        ? 'workbench-rail-group-trigger is-parent-active'
        : 'workbench-rail-group-trigger'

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
        <Plus size={18} aria-hidden="true" />
        <span>新建创作</span>
      </StudioNavigationLink>
      <nav
        ref={navRef}
        id="studio-navigation"
        className="workbench-rail-nav"
        aria-label="主导航"
        onClick={(event) => {
          const action = (event.target as Element).closest('a, button')
          if (
            navigationOpen &&
            action &&
            !action.classList.contains('workbench-rail-group-trigger')
          ) {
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
            <ImageIcon size={18} aria-hidden="true" />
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
            <ImageIcon size={18} aria-hidden="true" />
            <span>AI 生图</span>
          </StudioNavigationLink>
        )}

        {onChangeTask ? (
          <button
            type="button"
            className={commerceParentClass}
            aria-label="电商工具"
            title="电商工具"
            aria-expanded={showCommerceSubmenu}
            aria-controls="studio-commerce-submenu"
            onClick={handleCommerceParentClick}
          >
            <LayoutGrid size={18} aria-hidden="true" />
            <span>电商工具</span>
            <ChevronDown
              size={15}
              className={`workbench-rail-chevron${showCommerceSubmenu ? ' is-open' : ''}`}
              aria-hidden="true"
            />
          </button>
        ) : (
          <button
            type="button"
            className={commerceParentClass}
            aria-label="电商工具"
            title="电商工具"
            aria-expanded={showCommerceSubmenu}
            aria-controls="studio-commerce-submenu"
            onClick={() => setCommerceExpanded((open) => !open)}
          >
            <LayoutGrid size={18} aria-hidden="true" />
            <span>电商工具</span>
            <ChevronDown
              size={15}
              className={`workbench-rail-chevron${showCommerceSubmenu ? ' is-open' : ''}`}
              aria-hidden="true"
            />
          </button>
        )}

        <div
          ref={subnavRef}
          id="studio-commerce-submenu"
          className="workbench-rail-subnav"
          data-open={showCommerceSubmenu}
          aria-hidden={!showCommerceSubmenu}
        >
          <div className="workbench-rail-subnav-inner">
            {commerceSubmenuItems.map((item) => {
              const isActive = inCommerce && task === item.id && showCommerceSubmenu
              return onChangeTask ? (
                <button
                  key={item.id}
                  type="button"
                  tabIndex={showCommerceSubmenu ? 0 : -1}
                  className={`workbench-rail-subitem${isActive ? ' active' : ''}`}
                  aria-pressed={inCommerce && task === item.id}
                  onClick={() => onChangeTask(item.id)}
                >
                  <span>{item.label}</span>
                </button>
              ) : (
                <StudioNavigationLink
                  key={item.id}
                  href={studioToolUrl('commerce', item.id, project)}
                  tabIndex={showCommerceSubmenu ? 0 : -1}
                  className={`workbench-rail-subitem${isActive ? ' active' : ''}`}
                  aria-current={inCommerce && task === item.id ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                </StudioNavigationLink>
              )
            })}
          </div>
        </div>

        <StudioNavigationLink
          href="/canvas"
          className={section === 'canvas' ? 'active' : ''}
          aria-label="智能画布"
          title="智能画布"
          aria-current={section === 'canvas' ? 'page' : undefined}
        >
          <Frame size={18} aria-hidden="true" />
          <span>智能画布</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href="/inspire"
          className={section === 'inspire' ? 'active' : ''}
          aria-label="灵感库"
          title="灵感库"
          aria-current={section === 'inspire' ? 'page' : undefined}
        >
          <Sparkles size={18} aria-hidden="true" />
          <span>灵感库</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href="/assets"
          className={section === 'assets' || section === 'history' ? 'active' : ''}
          aria-label="我的资产"
          title="我的资产"
          aria-current={section === 'assets' || section === 'history' ? 'page' : undefined}
        >
          <Folder size={18} aria-hidden="true" />
          <span>我的资产</span>
        </StudioNavigationLink>
        <StudioNavigationLink
          href={preserveStudioProject('/products', project)}
          className={section === 'products' ? 'active' : ''}
          aria-label="商品档案"
          title="商品档案"
          aria-current={section === 'products' ? 'page' : undefined}
        >
          <Box size={18} aria-hidden="true" />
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
          <Settings size={18} aria-hidden="true" />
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
            onClick={enterCommerceFromMobile}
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
