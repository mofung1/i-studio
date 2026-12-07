'use client'

import { useSyncExternalStore } from 'react'

// Keep in sync with the split layout in library-layout.module.css.
const wideLibrary = '(min-width: 1160px)'

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(wideLibrary)
  media?.addEventListener?.('change', onChange)
  return () => media?.removeEventListener?.('change', onChange)
}

function getSnapshot() {
  return window.matchMedia?.(wideLibrary).matches ?? false
}

export function useLibraryPreview() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
