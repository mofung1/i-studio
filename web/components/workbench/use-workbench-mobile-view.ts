'use client'

import { useEffect, useRef, useState } from 'react'

export type WorkbenchMobileView = 'create' | 'results'

export const workbenchPanelIds = {
  create: 'creation-settings',
  results: 'creation-results',
} as const satisfies Record<WorkbenchMobileView, string>

export function useWorkbenchMobileView(mobile: boolean, hasResult: boolean) {
  const [selected, setSelected] = useState<WorkbenchMobileView>()
  const frame = useRef(0)
  const view = selected ?? (hasResult ? 'results' : 'create')

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  function showView(next: WorkbenchMobileView, focusPanel = false) {
    if (!mobile || (next === view && !focusPanel)) return
    setSelected(next)
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      if (focusPanel) {
        document.getElementById(workbenchPanelIds[next])?.focus({ preventScroll: true })
      }
      window.scrollTo({ top: 0, behavior: 'instant' })
    })
  }

  return { view, showView }
}
