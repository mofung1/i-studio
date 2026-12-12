'use client'

import { Moon, Sun } from 'lucide-react'
import { useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'

const storageKey = 'istudio-theme'
const changeEvent = 'istudio-theme-change'

type ViewTransitionLike = {
  ready: Promise<void>
  finished: Promise<void>
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike
}

function getTheme() {
  return document.documentElement.dataset.theme === 'dark'
}

function getServerTheme() {
  return false
}

function savedTheme() {
  try {
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

function applyTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  window.dispatchEvent(new Event(changeEvent))
}

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function addFallbackFade(dark: boolean) {
  const fade = document.createElement('div')
  fade.className = 'theme-transition-fallback'
  fade.style.backgroundColor = dark ? '#151618' : '#ffffff'
  document.body.appendChild(fade)
  return fade
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const onSystemChange = () => {
    if (!savedTheme()) applyTheme(media.matches)
  }
  const onStorageChange = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return
    const saved = savedTheme()
    applyTheme(saved === 'dark' || (saved !== 'light' && media.matches))
  }
  window.addEventListener(changeEvent, onChange)
  window.addEventListener('storage', onStorageChange)
  media.addEventListener('change', onSystemChange)
  return () => {
    window.removeEventListener(changeEvent, onChange)
    window.removeEventListener('storage', onStorageChange)
    media.removeEventListener('change', onSystemChange)
  }
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, getTheme, getServerTheme)
  const [transitioning, setTransitioning] = useState(false)
  const transitioningRef = useRef(false)
  const label = dark ? '切换至日间模式' : '切换至夜间模式'

  function finishTransition() {
    transitioningRef.current = false
    setTransitioning(false)
  }

  function handleToggle(event: MouseEvent<HTMLButtonElement>) {
    if (transitioningRef.current) return
    const next = !getTheme()
    try {
      localStorage.setItem(storageKey, next ? 'dark' : 'light')
    } catch {
      /* Keep the toggle usable when storage is unavailable. */
    }

    transitioningRef.current = true
    setTransitioning(true)

    if (prefersReducedMotion()) {
      applyTheme(next)
      finishTransition()
      return
    }

    const doc = document as ViewTransitionDocument
    if (typeof doc.startViewTransition === 'function') {
      const rect = event.currentTarget.getBoundingClientRect()
      const hasPointer = event.clientX !== 0 || event.clientY !== 0
      const x = hasPointer ? event.clientX : rect.left + rect.width / 2
      const y = hasPointer ? event.clientY : rect.top + rect.height / 2
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      )

      const transition = doc.startViewTransition(() => {
        applyTheme(next)
      })

      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
            },
            {
              duration: 460,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            },
          )
        })
        .catch(() => {
          /* Ignore aborted transitions; theme state is already applied. */
        })

      transition.finished.finally(finishTransition)
      return
    }

    const fade = addFallbackFade(next)
    applyTheme(next)
    requestAnimationFrame(() => {
      fade.classList.add('is-dismissing')
    })
    window.setTimeout(() => {
      fade.remove()
      finishTransition()
    }, 240)
  }

  return (
    <button
      type="button"
      className="studio-theme-toggle"
      aria-label={label}
      title={label}
      aria-pressed={dark}
      aria-busy={transitioning}
      disabled={transitioning}
      onClick={handleToggle}
    >
      {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    </button>
  )
}
