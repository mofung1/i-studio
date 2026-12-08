// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ComparisonAssetBrowser } from './comparison-asset-browser'

vi.mock('@/components/account-provider', () => ({
  useAccount: () => ({ account: { authenticated: true, user: { id: 'comparison-test' } } }),
}))
vi.mock('@/components/authenticated-image', () => ({
  AuthenticatedImage: ({ alt }: { alt: string }) => <img alt={alt} />,
}))
let root: Root
let container: HTMLDivElement
let urls: URL[]
let fail: boolean
const onSelect = vi.fn(() => true)
const onClose = vi.fn()
const asset = (id: string) => ({
  id,
  title: id,
  mime: 'image/png',
  sizeBytes: id === 'c' ? 12 * 1024 * 1024 : 100,
  contentPath: `/v1/assets/${id}/content`,
  thumbnailPath: `/v1/assets/${id}/thumbnail`,
  width: 800,
  height: 600,
})
const related = { path: '/v1/assets/b/content', label: '版本 2 · 第 1 张' }
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label,
  )!
const render = (suggestions = [related]) =>
  act(async () =>
    root.render(
      <ComparisonAssetBrowser
        anchor={{ path: '/v1/assets/a/content', label: 'a' }}
        side="B"
        projectId="launch"
        suggestions={suggestions}
        onSelect={onSelect}
        onClose={onClose}
      />,
    ),
  )
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  localStorage.setItem('istudio-access-token', 'browser-test')
  urls = []
  fail = false
  onSelect.mockClear()
  onClose.mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(String(input))
      urls.push(url)
      if (url.pathname === '/v1/projects')
        return Response.json({ projects: [{ id: 'launch', name: '新品上架' }] })
      if (fail) {
        fail = false
        return Response.json({ message: '图片库暂时无法读取' }, { status: 503 })
      }
      return Response.json(
        url.searchParams.get('cursor')
          ? { assets: [asset('b'), asset('c')], nextCursor: '' }
          : { assets: [asset('a'), asset('b')], nextCursor: 'next' },
      )
    }),
  )
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('starts from generated assets in the project, excludes the opposite image and deduplicates paged results', async () => {
  await render([related, { path: '/v1/assets/a/content', label: 'Opposite' }])
  expect(button('选择对比图片 Opposite')).toBeUndefined()
  expect(button('已添加：a').disabled).toBe(true)
  expect(button(`选择对比图片 ${related.label}`)).toBeDefined()
  expect(button('b')).toBeUndefined()
  await act(async () => button('加载更多').click())
  expect(button('b')).toBeUndefined()
  expect(urls.find((url) => url.pathname === '/v1/library/assets')?.searchParams.get('kind')).toBe(
    'generated',
  )
  expect(
    urls.some(
      (url) =>
        url.searchParams.get('projectId') === 'launch' && url.searchParams.get('cursor') === 'next',
    ),
  ).toBe(true)

  await act(async () => button('c').click())
  expect(onSelect).not.toHaveBeenCalled()
  await act(async () => button('使用所选素材').click())
  expect(onSelect).toHaveBeenCalledWith({
    path: '/v1/assets/c/content',
    label: 'c',
    width: 800,
    height: 600,
  })
  expect(onClose).not.toHaveBeenCalled()
})

it('preserves related version labels and offers candidates beyond the first row', async () => {
  const versions = Array.from({ length: 8 }, (_, index) => ({
    path: `/v1/assets/version-${index}/content`,
    label: `版本 ${index + 3}`,
  }))
  await render([...versions, related])
  expect(button(`选择对比图片 ${related.label}`)).toBeUndefined()
  await act(async () => button('更多相关图片').click())
  await act(async () => button(`选择对比图片 ${related.label}`).click())
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(related)
})

it('keeps the current image in place while a failed request can be retried', async () => {
  fail = true
  await render()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('图片库暂时无法读取')
  expect(document.querySelector('.comparison-anchor strong')?.textContent).toBe('a')
  await act(async () => button('重试').click())
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(button('加载更多')).toBeDefined()
})

it('ignores a late response from an abandoned source filter', async () => {
  const originalFetch = fetch
  let finish: (response: Response) => void = () => {}
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) =>
      new URL(String(input)).searchParams.get('kind') === 'uploads'
        ? new Promise<Response>((resolve) => {
            finish = resolve
          })
        : originalFetch(input, init),
    ),
  )
  await render()
  const source = (kind: string) =>
    document.querySelector<HTMLInputElement>(`.asset-picker-source input[value="${kind}"]`)!
  await act(async () => source('uploads').click())
  await act(async () => source('generated').click())
  await act(async () => finish(Response.json({ assets: [asset('stale')], nextCursor: '' })))
  expect(button('stale')).toBeUndefined()
  expect(button(`选择对比图片 ${related.label}`)).toBeDefined()
})
