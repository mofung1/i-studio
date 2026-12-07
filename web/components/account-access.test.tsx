// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AssetLibraryWorkspace } from '@/app/assets/asset-library-workspace'
import AssetsPage from '@/app/assets/page'
const session = vi.hoisted(() => ({ loading: false }))
vi.mock('./account-provider', () => ({
  useAccount: () => ({
    account: { authenticated: false },
    loading: session.loading,
    error: '',
    refresh: vi.fn(),
  }),
}))
vi.mock('./studio-shell', () => ({
  StudioShell: ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
    <>
      {actions}
      {children}
    </>
  ),
}))
let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn())
  session.loading = false
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
it.each(['images', 'uploads', 'tasks'] as const)(
  'shows an account gate instead of private asset controls (%s)',
  async (view) => {
    await act(async () => root.render(<AssetLibraryWorkspace view={view} />))
    expect(container.textContent).toContain('登录后查看我的资产')
    expect(container.querySelector('input')).toBeNull()
    expect(container.querySelector('a[href^="/login?"]')?.getAttribute('href')).toBe(
      `/login?next=${encodeURIComponent(`/assets?view=${view}`)}`,
    )
    expect(
      container.querySelector('[aria-label="资产库视图"] a[href="/assets?view=prompts"]'),
    ).not.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  },
)
it.each([
  [undefined, '/assets?view=prompts'],
  ['preset', '/assets?view=prompts&kind=preset'],
] as const)(
  'keeps prompt assets private and returns guests to the selected view (%s)',
  async (kind, returnTo) => {
    const page = await AssetsPage({ searchParams: Promise.resolve({ view: 'prompts', kind }) })
    await act(async () => root.render(page))
    expect(container.textContent).toContain('登录后查看我的资产')
    expect(container.textContent).not.toContain('新增提示词')
    expect(
      container.querySelector('[aria-label="资产库视图"] [aria-current="page"]')?.textContent,
    ).toBe('我的提示词')
    expect(container.querySelector('a[href^="/login?"]')?.getAttribute('href')).toBe(
      `/login?next=${encodeURIComponent(returnTo)}`,
    )
    expect(container.querySelector('input')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  },
)
it('keeps a loading state while the account is being checked', async () => {
  session.loading = true
  await act(async () => root.render(<AssetLibraryWorkspace view="uploads" />))
  expect(container.querySelector('[role="status"]')).not.toBeNull()
  expect(container.querySelector('a[href^="/login?"]')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})
