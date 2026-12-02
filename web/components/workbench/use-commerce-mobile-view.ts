'use client'

import { useEffect, useRef, useState } from 'react'

export type CommerceMobileView = 'create' | 'results'

export const commercePanelIds = {
  create: 'creation-settings',
  results: 'creation-results',
} as const satisfies Record<CommerceMobileView, string>

export function useCommerceMobileView(mobile: boolean, hasResult: boolean) {
  const [selected, setSelected] = useState<CommerceMobileView>()
  const frame = useRef(0)
  const view = selected ?? (hasResult ? 'results' : 'create')

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  function showView(next: CommerceMobileView, focusPanel = false) {
    if (!mobile || (next === view && !focusPanel)) return
    setSelected(next)
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const panel = document.getElementById(commercePanelIds[next])
      const header = panel?.closest('.workbench-shell')?.querySelector('.workbench-nav')
      if (!panel || !header) return
      if (focusPanel) panel.focus({ preventScroll: true })
      const gap = 12
      const top =
        window.scrollY +
        panel.getBoundingClientRect().top -
        header.getBoundingClientRect().height -
        gap
      window.scrollTo({ top: Math.max(0, top), behavior: 'instant' })
    })
  }

  return { view, showView }
}
