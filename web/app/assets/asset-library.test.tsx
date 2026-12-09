// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HistoryTask } from '@/components/workbench/use-task-history'
import type { LibraryAsset } from '@/lib/library'
import { downloadProtectedAsset } from '@/components/authenticated-image'
import { AssetLibraryWorkspace } from './asset-library-workspace'

const navigation = vi.hoisted(() => ({ router: { replace: vi.fn() }, query: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(navigation.query),
}))
vi.mock('@/components/account-provider', () => ({
  useAccount: () => ({ account: { authenticated: true, user: { id: 'asset-test' } } }),
}))
vi.mock('@/components/studio-shell', () => ({
  StudioShell: ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
    <div>
      <header>{actions ?? <a href="/studio?mode=general">开始创作</a>}</header>
      {children}
    </div>
  ),
}))
vi.mock('@/components/prompt-reverse-provider', () => ({
  usePromptReverse: () => ({ openReverse: vi.fn() }),
}))
vi.mock('@/components/image-comparison-button', async () => ({
  LazyImageComparison: (await import('@/components/image-comparison-dialog')).ImageComparisonDialog,
}))
vi.mock('@/components/authenticated-image', () => ({
  AuthenticatedImage: ({ alt }: { alt: string }) => <img alt={alt} />,
  useProtectedImageUrl: (path: string) => ({
    source: path,
    resolvedPath: path,
    state: 'loaded',
    retry: vi.fn(),
  }),
  downloadProtectedAsset: vi.fn().mockResolvedValue(undefined),
}))
let root: Root
let container: HTMLDivElement
let assets: LibraryAsset[]
let requests: Array<{ path: string; method: string; body?: Record<string, unknown> }>
const asset = (index: number): LibraryAsset => ({
  id: `asset-${index}`,
  title: `作品 ${index}`,
  filename: `${index}.png`,
  mime: 'image/png',
  width: 800,
  height: 600,
  sizeBytes: 100,
  favorite: index === 1,
  tags: [],
  projectId: '',
  projectName: '',
  createdAt: '2026-10-18T00:00:00Z',
  contentPath: `/v1/assets/asset-${index}/content`,
  thumbnailPath: `/v1/assets/asset-${index}/thumbnail`,
})
const button = (label: string, host: ParentNode = container) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label,
  )!
const select = (index: number) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="选择 作品 ${index}"]`)!
const group = () => container.querySelector('[aria-label="图片批量操作"]')!
const preview = () => document.querySelector('[role="dialog"][aria-label="作品预览"]')
const escape = async (target: EventTarget = document) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
  })
const render = () => act(async () => root.render(<AssetLibraryWorkspace view="images" />))
const enterBatch = () => act(async () => button('批量管理').click())
function deferResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((finish) => {
    resolve = finish
  })
  return { promise, resolve }
}
beforeEach(() => {
  navigation.query = ''
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:zip')
      static revokeObjectURL = vi.fn()
    },
  )
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  localStorage.setItem('istudio-access-token', 'selection-test')
  assets = [asset(1), asset(2), asset(3)]
  requests = []
  vi.mocked(downloadProtectedAsset).mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      requests.push({ path: url.pathname, method, body })
      if (url.pathname === '/v1/projects')
        return Response.json({
          projects: [
            { id: 'launch', name: '新品上架' },
            { id: 'summer', name: '夏季活动' },
            { id: 'archived', name: '往期项目', archived: true },
          ],
        })
      if (method === 'PATCH') {
        assets = assets.map((item) =>
          body.ids.includes(item.id) ? { ...item, favorite: body.favorite ?? item.favorite } : item,
        )
        return Response.json({ updated: body.ids.length })
      }
      if (url.pathname === '/v1/library/download') return new Response('zip')
      const filtered = assets.filter(
        (item) =>
          (url.searchParams.get('favorite') !== 'true' || item.favorite) &&
          (!url.searchParams.get('q') || item.title.includes(url.searchParams.get('q')!)) &&
          (!url.searchParams.get('projectId') ||
            item.projectId === url.searchParams.get('projectId')) &&
          (!url.searchParams.get('from') || item.createdAt >= url.searchParams.get('from')!) &&
          (!url.searchParams.get('to') ||
            item.createdAt.slice(0, 10) <= url.searchParams.get('to')!),
      )
      return Response.json({ assets: filtered, total: filtered.length, nextCursor: '' })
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the empty-state creation link and shows a header link only for an active project', async () => {
  assets = []
  await render()
  const header = container.querySelector('header')!
  expect(header.querySelector('a')).toBeNull()
  const emptyLink = container.querySelector('.library-empty-state a')
  expect(emptyLink?.textContent).toBe('开始创作')
  expect(emptyLink?.getAttribute('href')).toBe('/studio?mode=general')

  const projectButton = (name: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('.asset-projects button')].find(
      (item) => item.querySelector('span')?.textContent === name,
    )!
  await act(async () => projectButton('新品上架').click())
  expect(header.querySelector('a')?.textContent).toBe('在项目中创作')
  expect(header.querySelector('a')?.getAttribute('href')).toBe(
    '/studio?mode=general&projectId=launch',
  )
  expect(container.querySelector('.library-empty-state a')).toBeNull()
  await act(async () => button('未分类').click())
  expect(header.querySelector('a')).toBeNull()
  await act(async () => projectButton('往期项目').click())
  expect(header.querySelector('a')).toBeNull()
})

it('returns focus and scroll to the asset list from the header action', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' })),
  )
  await render()
  const records = container.querySelector<HTMLDivElement>('#asset-records')!
  const scrollTo = vi.fn()
  records.scrollTo = scrollTo
  expect(button('回到顶部')).toBeUndefined()

  await act(async () => {
    records.scrollTop = 600
    records.dispatchEvent(new Event('scroll'))
  })
  const headerAction = button('回到顶部', container.querySelector('header')!)
  expect(headerAction).toBeDefined()
  await act(async () => headerAction.click())
  expect(document.activeElement).toBe(records)
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'instant' })
})

it('omits the project creation link for an unknown deep-linked project', async () => {
  navigation.query = 'project=missing'
  await render()
  expect(container.querySelector('header a')).toBeNull()
})

it('shows cached rows on return and waits for a fresh pagination cursor', async () => {
  const originalFetch = fetch
  const refresh = deferResponse()
  const firstPage = vi.fn<() => Promise<Response>>()
  firstPage
    .mockResolvedValueOnce(Response.json({ assets: [asset(1)], total: 2, nextCursor: 'cached' }))
    .mockReturnValueOnce(refresh.promise)
  const nextPage = vi.fn(async (_cursor: string) =>
    Response.json({ assets: [asset(10)], total: 2, nextCursor: '' }),
  )
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.pathname !== '/v1/library/assets') return originalFetch(input, init)
    if (url.searchParams.get('kind') === 'uploads') {
      return Response.json({ assets: [asset(8)], total: 1, nextCursor: '' })
    }
    const cursor = url.searchParams.get('cursor')
    return cursor ? nextPage(cursor) : firstPage()
  })
  await render()
  const tabs = container.querySelector('[aria-label="资产库视图"]')
  expect(button('加载更多').disabled).toBe(false)
  await act(async () => root.render(<AssetLibraryWorkspace view="uploads" />))
  expect(container.querySelector('.asset-records')?.textContent).toContain('作品 8')

  await render()
  const list = container.querySelector('.asset-records')
  expect(container.querySelector('[aria-label="资产库视图"]')).toBe(tabs)
  expect(list?.getAttribute('aria-busy')).toBe('false')
  expect(list?.textContent).toContain('作品 1')
  expect(list?.textContent).not.toContain('作品 8')
  expect(firstPage).toHaveBeenCalledTimes(2)
  expect(button('加载更多')).toBeUndefined()

  await act(async () =>
    refresh.resolve(Response.json({ assets: [asset(9)], total: 2, nextCursor: 'fresh' })),
  )
  expect(list?.textContent).toContain('作品 9')
  expect(list?.textContent).not.toContain('作品 1')
  await act(async () => button('加载更多').click())
  expect(nextPage).toHaveBeenCalledExactlyOnceWith('fresh')
  expect(list?.textContent).toContain('作品 10')
})

it('automatically appends each page once and retries a failed page without clearing records', async () => {
  const observers: Observer[] = []
  class Observer {
    observe() {}
    disconnect() {}

    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {
      observers.push(this)
    }

    notify(isIntersecting: boolean) {
      this.callback([{ isIntersecting }])
    }
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  const originalFetch = fetch
  const failedPage = deferResponse()
  const nextPage = vi.fn<(_cursor: string) => Promise<Response>>()
  nextPage
    .mockReturnValueOnce(failedPage.promise)
    .mockResolvedValueOnce(Response.json({ assets: [asset(4)], total: 5, nextCursor: 'last' }))
    .mockResolvedValueOnce(Response.json({ assets: [asset(5)], total: 5, nextCursor: '' }))
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.pathname !== '/v1/library/assets') return originalFetch(input, init)
    const cursor = url.searchParams.get('cursor')
    return cursor ? nextPage(cursor) : Response.json({ assets, total: 5, nextCursor: 'next' })
  })

  await render()
  const list = container.querySelector('.asset-records')!
  const observer = observers.at(-1)!
  expect(button('加载更多')).toBeUndefined()
  await act(async () => observer.notify(false))
  expect(nextPage).not.toHaveBeenCalled()
  await act(async () => {
    observer.notify(true)
    observer.notify(true)
  })
  expect(nextPage).toHaveBeenCalledExactlyOnceWith('next')
  expect(list.textContent).toContain('正在加载更多…')

  await act(async () => failedPage.resolve(new Response('{}', { status: 503 })))
  expect(list.querySelectorAll('article')).toHaveLength(3)
  await act(async () => observer.notify(true))
  expect(nextPage).toHaveBeenCalledTimes(1)
  await act(async () => button('重试加载').click())
  expect(list.textContent).toContain('作品 4')

  await act(async () => observers.at(-1)!.notify(true))
  expect(nextPage.mock.calls.map(([cursor]) => cursor)).toEqual(['next', 'next', 'last'])
  expect(list.querySelectorAll('article')).toHaveLength(5)
  expect(list.textContent).toContain('已加载 5 / 5 张图片')
  expect(button('重试加载')).toBeUndefined()
})

it('finishes loading when a favorite changes during a return to the asset list', async () => {
  await render()
  await act(async () => button('收藏 作品 2').click())
  const originalFetch = fetch
  const patch = deferResponse()
  const stalePage = deferResponse()
  const list = container.querySelector('.asset-records')
  let waitingForReturn = true
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return patch.promise
    const url = new URL(input)
    if (
      url.pathname === '/v1/library/assets' &&
      !url.searchParams.has('kind') &&
      waitingForReturn
    ) {
      waitingForReturn = false
      return stalePage.promise
    }
    return originalFetch(input, init)
  })

  await act(async () => button('取消收藏 作品 2').click())
  await act(async () => root.render(<AssetLibraryWorkspace view="uploads" />))
  await render()
  expect(list?.getAttribute('aria-busy')).toBe('true')
  const staleAssets = assets
  assets = assets.map((item) => (item.id === 'asset-2' ? { ...item, favorite: false } : item))
  await act(async () => patch.resolve(Response.json({ updated: 1 })))
  await act(async () =>
    stalePage.resolve(Response.json({ assets: staleAssets, total: 3, nextCursor: '' })),
  )

  expect(list?.getAttribute('aria-busy')).toBe('false')
  expect(button('刷新作品').disabled).toBe(false)
  expect(button('收藏 作品 2').getAttribute('aria-pressed')).toBe('false')
})

describe('task progress in the asset library', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const task = (id: string, status: string): HistoryTask => ({
    id,
    status,
    createdAt: '2026-10-18T00:00:00Z',
    input: { prompt: id },
  })
  const showTasks = () => act(async () => root.render(<AssetLibraryWorkspace view="tasks" />))
  const advance = (ms = 5000) => act(async () => vi.advanceTimersByTimeAsync(ms))

  function mockVisibility(initial: DocumentVisibilityState = 'visible') {
    let state = initial
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => state === 'hidden')
    return (next: DocumentVisibilityState) =>
      act(async () => {
        state = next
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(0)
      })
  }

  function serveTasks(tasks: HistoryTask[]) {
    const originalFetch = fetch
    const batch =
      vi.fn<
        (ids: string[], signal: AbortSignal | null | undefined) => Response | Promise<Response>
      >()
    const unexpected: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/generation/tasks' && (init?.method ?? 'GET') === 'GET') {
        const offset = Number(url.searchParams.get('cursor') ?? 0)
        const end = offset + Number(url.searchParams.get('limit'))
        return Response.json({
          tasks: tasks.slice(offset, end),
          total: tasks.length,
          nextCursor: end < tasks.length ? String(end) : '',
        })
      }
      if (url.pathname === '/v1/generation/tasks/batch' && init?.method === 'POST') {
        return batch(JSON.parse(String(init.body)).ids, init.signal)
      }
      if (url.pathname.startsWith('/v1/generation/tasks/')) unexpected.push(url.pathname)
      return originalFetch(input, init)
    })
    return { batch, unexpected }
  }

  it('shows a selected task and its delivered images in the wide preview', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    serveTasks([
      {
        ...task('玻璃温室', 'succeeded'),
        resultImages: ['/v1/assets/first/content', '/v1/assets/second/content'],
      },
    ])
    await showTasks()
    await act(async () => container.querySelector<HTMLButtonElement>('.asset-task-select')!.click())
    const panel = container.querySelector('aside[aria-labelledby="asset-task-preview-title"]')!
    expect(panel.textContent).toContain('玻璃温室')
    const delivered = panel.querySelector('[aria-label="交付图片"]')!
    expect(delivered.querySelectorAll('button')).toHaveLength(2)
    await act(async () => button('查看 生成结果 2', delivered).click())
    const viewer = document.querySelector(
      '[role="dialog"][aria-label="玻璃温室 · 生成结果 2查看器"]',
    )!
    expect(viewer.querySelector('img')?.getAttribute('src')).toBe('/v1/assets/second/content')
    await escape()
    await act(async () => button('查看配置', panel).click())
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('载入配置继续创作')
  })

  it('refreshes only active tasks in one request, merges by ID and stops at terminal states', async () => {
    const { batch, unexpected } = serveTasks([
      task('first', 'queued'),
      task('second', 'waiting_provider'),
      task('removed', 'processing'),
      task('finished', 'succeeded'),
    ])
    batch
      .mockReturnValueOnce(
        Response.json({
          tasks: [
            task('second', 'processing'),
            { ...task('first', 'succeeded'), resultImages: ['/v1/assets/a/content'] },
          ],
        }),
      )
      .mockReturnValueOnce(
        Response.json({ tasks: [{ ...task('second', 'failed'), errorMessage: '服务超时' }] }),
      )
    await showTasks()
    await advance()
    expect(batch.mock.calls.map(([ids]) => ids)).toEqual([['first', 'second', 'removed']])
    const cards = Array.from(container.querySelectorAll('.asset-card'))
    expect(cards.map((card) => card.querySelector('strong')?.textContent)).toEqual([
      'first',
      'second',
      'finished',
    ])
    expect(cards[0]?.textContent).toContain('1 张 · 生成完成')
    expect(cards[1]?.textContent).toContain('正在生成')
    expect(container.querySelector('.library-count')?.textContent).toBe('3 条记录')
    await act(async () => button('查看任务参数', cards[1]!).click())
    await advance()
    expect(container.textContent).toContain('生成失败')
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      '服务超时',
    )
    await advance(20000)
    expect(batch.mock.calls.map(([ids]) => ids)).toEqual([
      ['first', 'second', 'removed'],
      ['second'],
    ])
    expect(unexpected).toEqual([])
  })

  it('waits for a slow batch and retries a failed refresh without dropping the card', async () => {
    const { batch } = serveTasks([task('slow', 'queued')])
    let finish!: (response: Response) => void
    batch
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          }),
      )
      .mockReturnValueOnce(Response.json({ tasks: [task('slow', 'succeeded')] }))
    await showTasks()
    await advance()
    await advance(15000)
    expect(batch).toHaveBeenCalledTimes(1)
    await act(async () => finish(Response.json({ error: 'temporary' }, { status: 503 })))
    expect(container.querySelector('.asset-card')?.textContent).toContain('排队中')
    await advance()
    expect(batch).toHaveBeenCalledTimes(2)
    expect(container.querySelector('.asset-card')?.textContent).toContain('生成完成')
  })

  it('pauses polling in a hidden tab and immediately checks active tasks on each return', async () => {
    const changeVisibility = mockVisibility('hidden')
    const { batch } = serveTasks([task('pending', 'queued'), task('old', 'succeeded')])
    batch
      .mockReturnValueOnce(Response.json({ tasks: [task('pending', 'processing')] }))
      .mockReturnValueOnce(Response.json({ tasks: [task('pending', 'succeeded')] }))
    await showTasks()
    await advance(20000)
    expect(batch).not.toHaveBeenCalled()

    await changeVisibility('visible')
    expect(batch.mock.calls.map(([ids]) => ids)).toEqual([['pending']])
    expect(container.textContent).toContain('正在生成')
    await advance(4000)
    await changeVisibility('hidden')
    await advance(20000)
    expect(batch).toHaveBeenCalledTimes(1)

    await changeVisibility('visible')
    expect(batch.mock.calls.map(([ids]) => ids)).toEqual([['pending'], ['pending']])
    expect(container.textContent).not.toContain('正在生成')
    await changeVisibility('hidden')
    await changeVisibility('visible')
    await advance(10000)
    expect(batch).toHaveBeenCalledTimes(2)
  })

  it('cancels a pending poll on hide and ignores its late result after resuming', async () => {
    const changeVisibility = mockVisibility()
    const { batch } = serveTasks([task('slow', 'processing')])
    let finishOld!: (response: Response) => void
    let finishNew!: (response: Response) => void
    batch
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishOld = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishNew = resolve
          }),
      )
      .mockReturnValueOnce(Response.json({ tasks: [task('slow', 'succeeded')] }))
    await showTasks()
    await advance()
    const firstSignal = batch.mock.calls[0]?.[1]
    await changeVisibility('hidden')
    expect(firstSignal?.aborted).toBe(true)
    await changeVisibility('visible')
    expect(batch).toHaveBeenCalledTimes(2)
    await act(async () => finishOld(Response.json({ tasks: [] })))
    expect(container.textContent).toContain('正在生成')
    await advance(10000)
    expect(batch).toHaveBeenCalledTimes(2)
    await act(async () => finishNew(Response.json({ tasks: [task('slow', 'waiting_provider')] })))
    expect(container.textContent).toContain('等待 AI 服务')

    await advance(4999)
    expect(batch).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(batch).toHaveBeenCalledTimes(3)
    expect(container.textContent).toContain('生成完成')
  })

  it('discards late responses after leaving and returning to task history', async () => {
    const history = [task('same-id', 'processing')]
    const { batch } = serveTasks(history)
    let finish!: (response: Response) => void
    batch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    await showTasks()
    await advance()
    const signal = batch.mock.calls[0]?.[1]
    await render()
    expect(signal?.aborted).toBe(true)
    history[0] = task('same-id', 'succeeded')
    await showTasks()
    await act(async () => finish(Response.json({ tasks: [task('same-id', 'queued')] })))
    await advance()
    expect(container.querySelector('.asset-card')?.textContent).toContain('生成完成')
    expect(batch).toHaveBeenCalledTimes(1)
  })

  it('waits for the first page before polling cached task history', async () => {
    const processing = task('pending', 'processing')
    const { batch } = serveTasks([processing])
    batch.mockImplementation(() => Response.json({ tasks: [task('pending', 'succeeded')] }))
    await showTasks()
    await render()

    const originalFetch = fetch
    const refresh = deferResponse()
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (new URL(input).pathname === '/v1/generation/tasks') return refresh.promise
      return originalFetch(input, init)
    })
    await showTasks()
    expect(container.querySelector('.asset-card')?.textContent).toContain('正在生成')
    expect(container.querySelector('.asset-records')?.getAttribute('aria-busy')).toBe('false')
    await advance()
    expect(batch).not.toHaveBeenCalled()

    await act(async () =>
      refresh.resolve(Response.json({ tasks: [processing], total: 1, nextCursor: '' })),
    )
    await advance()
    expect(batch.mock.calls.map(([ids]) => ids)).toEqual([['pending']])
    expect(container.querySelector('.asset-card')?.textContent).toContain('生成完成')
  })

  it('includes all loaded pages within the batch limit and retries only the failed group', async () => {
    const history = Array.from({ length: 105 }, (_, index) => task(`task-${index}`, 'processing'))
    const { batch } = serveTasks(history)
    batch
      .mockReturnValueOnce(Response.json({}, { status: 503 }))
      .mockImplementation((ids) => Response.json({ tasks: ids.map((id) => task(id, 'succeeded')) }))
    await showTasks()
    await act(async () => button('加载更多').click())
    await act(async () => button('加载更多').click())
    await advance()
    const batches = batch.mock.calls.map(([ids]) => ids)
    expect(batches).toHaveLength(2)
    expect(batches.every((ids) => ids.length <= 100)).toBe(true)
    expect(batches.flat().sort()).toEqual(history.map((record) => record.id).sort())
    await advance()
    expect(batch.mock.calls.slice(2).map(([ids]) => ids)).toEqual([batches[0]])
  })
})

it('keeps normal browsing free of checkboxes and only enters selection on request', async () => {
  await render()
  expect(select(1)).toBeNull()
  expect(group()).toBeNull()
  await act(async () => button('查看 作品 1').click())
  expect(preview()?.querySelector('header strong')?.textContent).toBe('作品 1')
})

it('enters an empty batch mode, closes its menu before exiting, and clears without leaving', async () => {
  await render()
  await enterBatch()
  expect(button('打包下载', group()).disabled).toBe(true)
  await act(async () => select(1).click())
  await act(async () => button('已选 1 张，选择范围').click())
  await escape(button('已选 1 张，选择范围'))
  expect(container.querySelector('[role="menu"]')).toBeNull()
  expect(select(1).checked).toBe(true)
  await act(async () => button('已选 1 张，选择范围').click())
  await act(async () => button('清空选择').click())
  expect(group().textContent).toContain('已选 0 张')
  await escape()
  expect(group()).toBeNull()
  expect(select(1)).toBeNull()
})

it('starts comparison from one image, chooses B visually, and supports comparison controls', async () => {
  await render()
  await act(async () => button('查看 作品 2').click())
  await act(async () => button('对比', preview()!).click())
  expect(document.querySelector('.comparison-choose-layout')).not.toBeNull()
  expect(preview()).toBeNull()
  expect(button('已添加：作品 2', document).disabled).toBe(true)
  await act(async () => button('作品 1', document).click())
  await act(async () => button('使用所选素材', document).click())
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('.comparison-image'))
  expect(images.map((image) => image.getAttribute('src'))).toEqual([
    '/v1/assets/asset-2/content',
    '/v1/assets/asset-1/content',
  ])
  await act(async () => button('放大对比图片', document).click())
  expect(document.querySelector('[aria-label="对比缩放倍率"]')?.textContent).toContain('1.25')
  await act(async () => button('滑杆对比', document).click())
  expect(document.querySelector('.comparison-overlay')).not.toBeNull()
  await act(async () => button('更换图片 B', document).click())
  expect(document.querySelector('.comparison-choose-layout')).not.toBeNull()
  await escape()
  expect(document.querySelector('.comparison-choose-layout')).toBeNull()
  expect(document.querySelector('.comparison-dialog')).not.toBeNull()
  await escape()
  expect(document.querySelector('.comparison-dialog')).toBeNull()
  expect(select(1)).toBeNull()
})

it('downloads one original and uses the archive endpoint for multiple images', async () => {
  await render()
  await enterBatch()
  await act(async () => select(2).click())
  await act(async () => button('下载原图', group()).click())
  expect(downloadProtectedAsset).toHaveBeenCalledWith('/v1/assets/asset-2/content', '作品 2.png')
  await act(async () => select(1).click())
  await act(async () => button('打包下载', group()).click())
  expect(requests.find((item) => item.path === '/v1/library/download')?.body).toEqual({
    ids: ['asset-2', 'asset-1'],
  })
})

it('toggles favorite for mixed selections without clearing them or reloading the gallery', async () => {
  await render()
  await enterBatch()
  await act(async () => {
    select(1).click()
    select(2).click()
  })
  await act(async () => button('收藏', group()).click())
  expect(select(1).checked && select(2).checked).toBe(true)
  expect(button('取消收藏', group())).toBeDefined()
  await act(async () => button('取消收藏', group()).click())
  expect(select(1).checked && select(2).checked).toBe(true)
  expect(
    requests.filter((item) => item.method === 'PATCH').map((item) => item.body?.favorite),
  ).toEqual([true, false])
  expect(
    requests.filter((item) => item.path === '/v1/library/assets' && item.method === 'GET'),
  ).toHaveLength(1)
})

it('removes unfavorited images and clears their selection in the favorites view', async () => {
  await render()
  await enterBatch()
  await act(async () => button('我的收藏').click())
  await enterBatch()
  await act(async () => select(1).click())
  await act(async () => button('取消收藏', group()).click())
  expect(group().textContent).toContain('已选 0 张')
  expect(select(1)).toBeNull()
  expect(container.querySelector('.library-count')?.textContent).toBe('0 张图片')
})

it('uses cover clicks to continue selecting and keeps a separate preview control', async () => {
  await render()
  await enterBatch()
  await act(async () => select(1).click())
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('.asset-card:nth-child(2) .asset-cover-open')!
      .click(),
  )
  expect(select(2).checked).toBe(true)
  expect(preview()).toBeNull()
  await act(async () => button('查看 作品 2').click())
  expect(preview()?.querySelector('header strong')?.textContent).toBe('作品 2')
  expect(select(2).checked).toBe(true)
})

it('limits select-loaded to 100 and supports keyboard navigation in its menu', async () => {
  assets = Array.from({ length: 120 }, (_, index) => asset(index + 1))
  await render()
  await enterBatch()
  await act(async () => select(1).click())
  await act(async () => button('已选 1 张，选择范围').click())
  expect(document.activeElement?.textContent).toBe('选择已加载图片')
  await act(async () =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    ),
  )
  expect(document.activeElement?.textContent).toBe('清空选择')
  await act(async () => button('选择已加载图片').click())
  expect(container.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(100)
  expect(group().textContent).toContain('已选 100 张')
})

it('pairs the preview with the original from its single comparison button and can try another original', async () => {
  assets[0]!.task = {
    id: 'task',
    status: 'succeeded',
    createdAt: assets[0]!.createdAt,
    input: { productAssetIds: ['original', 'second-original'] },
  }
  await render()
  await act(async () => button('查看 作品 1').click())
  const compare = button('对比', preview()!)
  expect(preview()?.querySelector('header .asset-preview-compare')).toBe(compare)
  expect(button('与原图对比', preview()!)).toBeUndefined()
  await act(async () => compare.click())
  expect(document.querySelector('.comparison-choose-layout')).toBeNull()
  const imagePaths = () =>
    Array.from(document.querySelectorAll<HTMLImageElement>('.comparison-image'), (image) =>
      image.getAttribute('src'),
    )
  expect(imagePaths()).toEqual(['/v1/assets/original/content', '/v1/assets/asset-1/content'])
  await act(async () =>
    document.querySelector('.comparison-image')!.dispatchEvent(new Event('error')),
  )
  expect(imagePaths()).toEqual(['/v1/assets/second-original/content', '/v1/assets/asset-1/content'])
})

it('moves one image from its card and prevents submitting its current project', async () => {
  await render()
  await act(async () => button('移动 作品 2 至项目').click())
  expect(button('已在此项目', document).disabled).toBe(true)
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type="radio"][value="launch"]')!.click(),
  )
  await act(async () => button('确认移动', document).click())
  expect(requests.find((item) => item.method === 'PATCH')?.body).toEqual({
    ids: ['asset-2'],
    projectId: 'launch',
  })
  expect(container.querySelector('.asset-card:nth-child(2)')?.textContent).toContain('新品上架')
  expect(select(1)).toBeNull()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('locks the selection while a batch action is pending and restores controls afterward', async () => {
  const originalFetch = fetch
  let finish: (response: Response) => void = () => {}
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? new Promise<Response>((resolve) => {
            finish = resolve
          })
        : originalFetch(input, init),
    ),
  )
  await render()
  await enterBatch()
  await act(async () => select(2).click())
  await act(async () => button('收藏', group()).click())
  expect(group().getAttribute('aria-busy')).toBe('true')
  expect(select(2).disabled).toBe(true)
  expect(container.querySelector<HTMLButtonElement>('.asset-cover-open')?.disabled).toBe(true)
  expect(button('退出批量管理').disabled).toBe(true)
  await act(async () => finish(Response.json({ updated: 1 })))
  expect(group().getAttribute('aria-busy')).toBe('false')
  expect(select(2).checked).toBe(true)
  expect(select(2).disabled).toBe(false)
})

it('fills an emptied favorites page when more favorite images remain', async () => {
  assets[1]!.favorite = true
  const originalFetch = fetch
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.searchParams.get('favorite') === 'true' && !init?.method) {
        const favorites = assets.filter((item) => item.favorite)
        return Promise.resolve(
          Response.json({
            assets: favorites.slice(0, 1),
            total: favorites.length,
            nextCursor: favorites.length > 1 ? 'more' : '',
          }),
        )
      }
      return originalFetch(input, init)
    }),
  )
  await render()
  await enterBatch()
  await act(async () => button('我的收藏').click())
  await enterBatch()
  expect(container.querySelector('.library-count')?.textContent).toBe('2 张图片')
  await act(async () => select(1).click())
  await act(async () => button('取消收藏', group()).click())
  expect(group().textContent).toContain('已选 0 张')
  expect(select(1)).toBeNull()
  expect(select(2)).not.toBeNull()
  expect(container.querySelector('.library-count')?.textContent).toBe('1 张图片')
  expect(container.querySelector('.library-empty-state')).toBeNull()
})

it.each(['搜索', '分类', '收藏', '开始日期', '结束日期'])(
  'restores the library from an empty %s filter without changing stored content',
  async (filter) => {
    if (filter === '收藏') assets.forEach((item) => (item.favorite = false))
    await render()
    if (filter === '分类' || filter === '收藏') {
      await act(async () => {
        const target =
          filter === '分类'
            ? Array.from(
                container.querySelectorAll<HTMLButtonElement>('.asset-projects button'),
              ).find((item) => item.querySelector('span')?.textContent === '新品上架')!
            : button('我的收藏')
        target.click()
      })
    } else {
      const label = filter === '搜索' ? '搜索作品' : filter
      const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          filter === '搜索' ? '不存在的作品' : filter === '开始日期' ? '2026-10-19' : '2026-10-17',
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      if (filter === '搜索')
        await act(async () => {
          await new Promise((resolve) => window.setTimeout(resolve, 280))
        })
    }
    expect(container.querySelector('.library-empty-state strong')?.textContent).toBe(
      '没有匹配的作品',
    )
    await act(async () => button('清除筛选').click())
    expect(container.querySelector('.library-empty-state')).toBeNull()
    expect(container.querySelectorAll('.asset-card')).toHaveLength(3)
    expect(requests.every((request) => request.method === 'GET')).toBe(true)
    expect(localStorage.getItem('istudio-access-token')).toBe('selection-test')
  },
)
