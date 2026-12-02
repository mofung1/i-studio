// @vitest-environment jsdom
import { act, type AnchorHTMLAttributes, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import { listCanvases, type CanvasSummary } from '@/lib/canvas'
import { CanvasList } from './canvas-list'

vi.mock('@/components/account-access', () => ({
  AccountBoundary: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@/components/studio-shell', () => ({
  StudioShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@/lib/canvas', () => ({ listCanvases: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}))

it('lazy-loads protected thumbnails and keeps the graph when an image is unavailable', async () => {
  const thumbnailPath = '/v1/assets/canvas-cover/thumbnail'
  const graph = {
    nodes: [{ id: 'image', type: 'image' as const, x: -200, y: 90, w: 400, h: 280 }],
    edges: [],
  }
  const summary: CanvasSummary = {
    id: 'canvas-with-result',
    name: '商品图画布',
    nodeCount: 1,
    edgeCount: 0,
    updatedAt: '2026-11-23T02:00:00Z',
    preview: { ...graph, thumbnailPath },
  }
  vi.mocked(listCanvases).mockResolvedValue([
    summary,
    {
      ...summary,
      id: 'untrusted-thumbnail',
      preview: { ...graph, thumbnailPath: 'https://example.com/thumbnail' },
    },
    { ...summary, id: 'older-canvas', nodeCount: 0, preview: undefined },
  ])

  const observe = vi.fn()
  let onIntersection: (entries: { isIntersecting: boolean }[]) => void = () => {}
  class Observer {
    constructor(callback: typeof onIntersection) {
      onIntersection = callback
    }
    observe = observe
    disconnect = vi.fn()
  }
  const fetchImage = vi.fn().mockResolvedValue(new Response('', { status: 404 }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('fetch', fetchImage)
  localStorage.setItem('istudio-access-token', 'canvas-test-token')
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  try {
    await act(async () => root.render(<CanvasList />))
    expect(container.querySelectorAll('.canvas-card-preview')).toHaveLength(3)
    expect(container.querySelectorAll('.canvas-card-graph rect')).toHaveLength(2)
    expect(container.querySelectorAll('.canvas-card-preview .lucide-layers')).toHaveLength(1)
    expect(observe).toHaveBeenCalledOnce()
    expect(fetchImage).not.toHaveBeenCalled()

    await act(async () => onIntersection([{ isIntersecting: true }]))
    expect(fetchImage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(thumbnailPath), {
      headers: { Authorization: 'Bearer canvas-test-token' },
    })
    expect(container.querySelectorAll('.canvas-card-graph rect')).toHaveLength(2)
    expect(container.querySelector('.canvas-card-thumbnail')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})
