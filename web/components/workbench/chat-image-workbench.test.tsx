// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatImageWorkbench } from './chat-image-workbench'

const pushMock = vi.fn()
let queryStr = ''

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => '/studio',
  useSearchParams: () => new URLSearchParams(queryStr),
}))

vi.mock('@/components/account-provider', () => ({
  useAccount: () => ({
    account: { authenticated: true, user: { id: 'user-1', username: 'alice' } },
    loading: false,
    error: '',
  }),
}))

vi.mock('@/components/studio-frame', () => ({
  WorkbenchFrame: ({
    children,
    onToggleHistory,
    onNewCreation,
  }: {
    children: ReactNode
    onToggleHistory?: () => void
    onNewCreation?: () => void
  }) => (
    <div className="workbench-shell mode-general">
      <header>
        <button type="button" onClick={onNewCreation}>
          新建创作
        </button>
        <button type="button" onClick={onToggleHistory}>
          历史记录
        </button>
      </header>
      {children}
    </div>
  ),
}))

vi.mock('@/components/authenticated-image', () => ({
  AuthenticatedImage: ({ path, alt }: { path: string; alt: string }) => (
    <img src={path} alt={alt} />
  ),
  useProtectedImageUrl: (path: string) => ({
    source: path,
    resolvedPath: path,
    state: 'loaded',
    retry: vi.fn(),
  }),
  downloadProtectedAsset: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/components/generation-cost', () => ({
  useGenerationCost: () => ({
    authenticated: true,
    quote: { unitPriceMinor: 100, totalMinor: 100, canAfford: true },
    loading: false,
    error: '',
  }),
}))

let container: HTMLDivElement
let root: Root
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>

function sseResponse(events: Array<{ event: string; data: unknown }>) {
  const body = events
    .map((ev) => `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`)
    .join('')
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

beforeEach(() => {
  queryStr = ''
  pushMock.mockReset()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.setItem('istudio-access-token', 'token-123')
  fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)

  fetcher.mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://127.0.0.1')
    if (url.pathname.endsWith('/v1/generation/capabilities')) {
      return Response.json({
        aiEnabled: true,
        agentEnabled: true,
        agentVision: true,
        promptEnhanceEnabled: true,
        promptVision: true,
        imageEndpoints: [
          {
            id: 'ep-1',
            name: 'Nano Banana 3',
            model: 'gemini-nano-banana-3',
            isDefault: true,
            priceMinor: 100,
            capabilities: {
              aspectRatios: ['3:4', '16:9', '1:1'],
              resolutions: ['1K', '2K'],
              referenceImages: true,
            },
          },
        ],
      })
    }
    if (url.pathname.endsWith('/v1/chat/sessions')) {
      return Response.json({ sessions: [] })
    }
    return Response.json({})
  })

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

describe('ChatImageWorkbench', () => {
  it('streams SSE agent reply, shows multi-image switcher, populates suggestion chips, and references generated image', async () => {
    let messageBody: Record<string, unknown> | null = null
    fetcher.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1')
      if (url.pathname.endsWith('/v1/generation/capabilities')) {
        return Response.json({
          aiEnabled: true,
          agentEnabled: true,
          agentVision: true,
          imageEndpoints: [
            {
              id: 'ep-1',
              name: 'Nano Banana 3',
              model: 'gemini-nano-banana-3',
              isDefault: true,
              priceMinor: 100,
              capabilities: { aspectRatios: ['3:4', '16:9'], resolutions: ['1K', '2K'], referenceImages: true },
            },
          ],
        })
      }
      if (url.pathname === '/v1/chat/sessions' && (init?.method ?? 'GET') === 'GET') {
        return Response.json({ sessions: [] })
      }
      if (url.pathname === '/v1/chat/sessions' && init?.method === 'POST') {
        return Response.json(
          { session: { id: 'sess-1', title: '', settings: {}, messageCount: 0, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' } },
          { status: 201 },
        )
      }
      if (url.pathname === '/v1/chat/sessions/sess-1/messages' && init?.method === 'POST') {
        messageBody = JSON.parse(String(init.body))
        return sseResponse([
          {
            event: 'session',
            data: { session: { id: 'sess-1', title: '海边日落小猫', settings: {}, messageCount: 1, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' } },
          },
          {
            event: 'user_message',
            data: { message: { id: 'u1', sessionId: 'sess-1', role: 'user', content: '海边日落小猫', referenceAssets: [], agentUsed: true, suggestions: [], status: 'completed', createdAt: '2026-12-24T00:00:00Z' } },
          },
          { event: 'assistant_start', data: { messageId: 'a1' } },
          { event: 'delta', data: { messageId: 'a1', text: '已按海边暖光规划构图。' } },
          {
            event: 'task',
            data: {
              messageId: 'a1',
              task: {
                id: 'task-1',
                status: 'succeeded',
                input: { model: 'Nano Banana 3', aspectRatio: '3:4', resolution: '1K' },
                resultImages: ['/v1/assets/asset-out-1/content', '/v1/assets/asset-out-2/content'],
              },
            },
          },
          { event: 'suggestions', data: { messageId: 'a1', suggestions: ['升至 2K 超清重绘', '换成 16:9 横版'] } },
          {
            event: 'done',
            data: {
              messageId: 'a1',
              session: { id: 'sess-1', title: '海边日落小猫', settings: {}, messageCount: 2, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' },
              message: {
                id: 'a1',
                sessionId: 'sess-1',
                role: 'assistant',
                content: '已按海边暖光规划构图。',
                referenceAssets: [],
                agentUsed: true,
                taskId: 'task-1',
                task: {
                  id: 'task-1',
                  status: 'succeeded',
                  input: { model: 'Nano Banana 3', aspectRatio: '3:4', resolution: '1K' },
                  resultImages: ['/v1/assets/asset-out-1/content', '/v1/assets/asset-out-2/content'],
                },
                suggestions: ['升至 2K 超清重绘', '换成 16:9 横版'],
                status: 'completed',
                createdAt: '2026-12-24T00:00:00Z',
              },
            },
          },
        ])
      }
      return Response.json({})
    })

    await act(async () => root.render(<ChatImageWorkbench initialPrompt="海边日落小猫" />))
    const submitBtn = container.querySelector<HTMLButtonElement>('.generate-button')!
    await act(async () => {
      submitBtn.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(messageBody).toMatchObject({ content: '海边日落小猫', agentEnabled: true })
    expect(container.querySelector('.chat-turn.is-user .chat-avatar.is-user')?.textContent).toBe('A')
    expect(
      container
        .querySelector<HTMLImageElement>('.chat-turn.is-assistant .chat-avatar.is-assistant img')
        ?.getAttribute('src'),
    ).toBe('/images/studio-mascot.png')
    expect(container.textContent).toContain('已按海边暖光规划构图。')
    const mainImg = container.querySelector<HTMLImageElement>('.chat-result-main img')!
    expect(mainImg.getAttribute('src')).toBe('/v1/assets/asset-out-1/content')

    // Switch to second generated image via right-side strip
    const secondThumbBtn = container.querySelector<HTMLButtonElement>('button[aria-label="查看第 2 张结果"]')!
    await act(async () => secondThumbBtn.click())
    expect(container.querySelector<HTMLImageElement>('.chat-result-main img')!.getAttribute('src')).toBe(
      '/v1/assets/asset-out-2/content',
    )

    // Follow-up suggestion chips are no longer shown beneath generated results
    expect(container.querySelector('.chat-suggestions')).toBeNull()
    expect(container.querySelector('.chat-suggestion-chip')).toBeNull()

    // Click "参考此图继续改" -> adds generated image asset-out-2 to reference thumbnails
    const refBtn = [...container.querySelectorAll<HTMLButtonElement>('.chat-result-actions button')].find(
      (b) => b.textContent?.includes('参考此图继续改'),
    )!
    await act(async () => refBtn.click())
    expect(container.textContent).toContain('参考 1')
  })

  it('toggles agent switch off and opens history drawer', async () => {
    await act(async () => root.render(<ChatImageWorkbench />))
    const agentSwitch = container.querySelector<HTMLButtonElement>('.chat-agent-switch')!
    expect(agentSwitch.getAttribute('aria-pressed')).toBe('true')
    await act(async () => agentSwitch.click())
    expect(agentSwitch.getAttribute('aria-pressed')).toBe('false')

    const historyBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === '历史记录',
    )!
    await act(async () => historyBtn.click())
    expect(container.querySelector('.chat-history-drawer')).not.toBeNull()
  })

  it('shows errors only in the chat thread and not inside the composer', async () => {
    fetcher.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1')
      if (url.pathname.endsWith('/v1/generation/capabilities')) {
        return Response.json({
          aiEnabled: true,
          agentEnabled: true,
          imageEndpoints: [{ id: 'ep-1', name: 'Nano Banana 3', model: 'gemini-nano-banana-3', isDefault: true, priceMinor: 100 }],
        })
      }
      if (url.pathname === '/v1/chat/sessions' && init?.method === 'POST') {
        return Response.json({ session: { id: 'sess-err', title: '', settings: {}, messageCount: 0, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' } }, { status: 201 })
      }
      if (url.pathname === '/v1/chat/sessions/sess-err/messages' && init?.method === 'POST') {
        return sseResponse([
          { event: 'assistant_start', data: { messageId: 'a-err' } },
          { event: 'error', data: { messageId: 'a-err', message: '上游服务异常' } },
        ])
      }
      return Response.json({ sessions: [] })
    })

    await act(async () => root.render(<ChatImageWorkbench initialPrompt="测试报错位置" />))
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.generate-button')!.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(container.querySelector('.chat-canvas-stage [role="alert"]')?.textContent).toContain('上游服务异常')
    expect(container.querySelector('.general-composer [role="alert"]')).toBeNull()
  })

  it('shows enhance credit cost in tooltip and surfaces insufficient credit notice in chat thread', async () => {
    fetcher.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1')
      if (url.pathname.endsWith('/v1/generation/capabilities')) {
        return Response.json({
          aiEnabled: true,
          agentEnabled: true,
          promptEnhanceEnabled: true,
          promptEnhanceCostMinor: 100,
          creditName: '积分',
          imageEndpoints: [{ id: 'ep-1', name: 'Nano Banana 3', model: 'gemini-nano-banana-3', isDefault: true, priceMinor: 100 }],
        })
      }
      if (url.pathname.endsWith('/v1/prompts/enhance') && init?.method === 'POST') {
        return Response.json(
          { code: 'INSUFFICIENT_CREDITS', message: '积分不足，本次需要 1 积分' },
          { status: 402 },
        )
      }
      return Response.json({ sessions: [] })
    })

    await act(async () => root.render(<ChatImageWorkbench initialPrompt="一只小猫" />))
    const enhanceBtn = container.querySelector<HTMLButtonElement>('button.prompt-enhance')!
    expect(enhanceBtn.getAttribute('aria-label')).toContain('消耗 1 积分')

    await act(async () => {
      enhanceBtn.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(container.querySelector('.chat-canvas-stage [role="alert"]')?.textContent).toContain(
      '积分不足，本次需要 1 积分',
    )
    expect(container.querySelector('.general-composer [role="alert"]')).toBeNull()
  })

  it('auto-scrolls chat thread to latest message and loaded image', async () => {
    fetcher.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://127.0.0.1')
      if (url.pathname.endsWith('/v1/generation/capabilities')) {
        return Response.json({
          aiEnabled: true,
          agentEnabled: true,
          imageEndpoints: [{ id: 'ep-1', name: 'Nano Banana 3', model: 'gemini-nano-banana-3', isDefault: true, priceMinor: 100 }],
        })
      }
      if (url.pathname === '/v1/chat/sessions' && init?.method === 'POST') {
        return Response.json({
          session: { id: 'sess-scroll', title: '滚动测试', settings: {}, messageCount: 0, createdAt: '2026-12-25T00:00:00Z', updatedAt: '2026-12-25T00:00:00Z' },
        }, { status: 201 })
      }
      if (url.pathname === '/v1/chat/sessions/sess-scroll/messages' && init?.method === 'POST') {
        return sseResponse([
          { event: 'assistant_start', data: { messageId: 'a-scroll' } },
          {
            event: 'task',
            data: {
              messageId: 'a-scroll',
              task: {
                id: 'task-scroll',
                status: 'succeeded',
                input: { model: 'Nano Banana 3', aspectRatio: '3:4', resolution: '1K' },
                resultImages: ['/v1/assets/asset-scroll-1/content'],
              },
            },
          },
          {
            event: 'done',
            data: {
              messageId: 'a-scroll',
              session: { id: 'sess-scroll', title: '滚动测试', settings: {}, messageCount: 2, createdAt: '2026-12-25T00:00:00Z', updatedAt: '2026-12-25T00:00:00Z' },
              message: {
                id: 'a-scroll',
                sessionId: 'sess-scroll',
                role: 'assistant',
                content: '已为您生成成图。',
                referenceAssets: [],
                agentUsed: true,
                taskId: 'task-scroll',
                task: {
                  id: 'task-scroll',
                  status: 'succeeded',
                  input: { model: 'Nano Banana 3', aspectRatio: '3:4', resolution: '1K' },
                  resultImages: ['/v1/assets/asset-scroll-1/content'],
                },
                suggestions: [],
                status: 'completed',
                createdAt: '2026-12-25T00:00:00Z',
              },
            },
          },
        ])
      }
      return Response.json({ sessions: [] })
    })

    await act(async () => root.render(<ChatImageWorkbench initialPrompt="测试自动滚到底部" />))
    const threadScroll = container.querySelector<HTMLDivElement>('.chat-thread-scroll')!
    let mockScrollHeight = 400
    Object.defineProperty(threadScroll, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(threadScroll, 'scrollHeight', { get: () => mockScrollHeight, configurable: true })
    const scrollCalls: { top: number; behavior?: ScrollBehavior }[] = []
    threadScroll.scrollTo = ((opts: ScrollToOptions) => {
      scrollCalls.push({ top: Number(opts?.top ?? 0), behavior: opts?.behavior })
      threadScroll.scrollTop = Number(opts?.top ?? 0)
    }) as typeof threadScroll.scrollTo

    await act(async () => {
      mockScrollHeight = 960
      container.querySelector<HTMLButtonElement>('.generate-button')!.click()
      await new Promise((resolve) => setTimeout(resolve, 40))
    })

    expect(scrollCalls.some((c) => c.top === 560)).toBe(true)

    // Simulate image decode expanding scrollHeight further -> onLoadCapture triggers scroll to new bottom
    mockScrollHeight = 1320
    const img = container.querySelector<HTMLImageElement>('.chat-result-main img')!
    await act(async () => {
      img.dispatchEvent(new Event('load', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(threadScroll.scrollTop).toBe(920)
  })

  it('renders picture-frame empty card and toggles composer collapse when clicking mascot', async () => {
    await act(async () => root.render(<ChatImageWorkbench />))
    expect(container.textContent).not.toContain('灵感工作台')
    expect(container.textContent).not.toContain('从一句话，开启视觉创作')
    expect(container.textContent).not.toContain('输入画面描述，或点击下方精选灵感一键填入同款参数')
    expect(container.textContent).not.toContain('精选灵感推荐')
    expect(container.querySelector('.creation-example-list')).toBeNull()

    expect(container.querySelector('.chat-empty-frame-card')).not.toBeNull()
    expect(container.textContent).toContain('上传或拖入参考图')

    const mascot = container.querySelector<HTMLButtonElement>('.chat-mascot-toggle')!
    const composer = container.querySelector<HTMLElement>('.general-composer')!
    expect(mascot.classList.contains('is-idle-home')).toBe(true)
    expect(composer.classList.contains('is-collapsed')).toBe(false)

    await act(async () => mascot.click())
    expect(composer.classList.contains('is-collapsed')).toBe(true)
    expect(mascot.classList.contains('is-collapsing-to-run')).toBe(true)

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(mascot.classList.contains('is-running-aside')).toBe(true)

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 850))
    })
    expect(mascot.classList.contains('is-idle-docked')).toBe(true)

    await act(async () => mascot.click())
    expect(composer.classList.contains('is-collapsed')).toBe(false)
    expect(mascot.classList.contains('is-running-home')).toBe(true)

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 820))
    })
    expect(mascot.classList.contains('is-idle-home')).toBe(true)

    // Wide screens adapt rest-right and delay the upward leap until near the composer
    const column = container.querySelector<HTMLElement>('.chat-canvas-column')!
    Object.defineProperty(column, 'clientWidth', { configurable: true, value: 2200 })
    Object.defineProperty(column, 'clientHeight', { configurable: true, value: 1000 })
    Object.defineProperty(composer, 'offsetWidth', { configurable: true, value: 760 })
    Object.defineProperty(composer, 'offsetHeight', { configurable: true, value: 142 })
    Object.defineProperty(composer, 'offsetTop', { configurable: true, value: 844 })
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(column.style.getPropertyValue('--chat-mascot-rest-right')).toBe('744px')
    expect(column.style.getPropertyValue('--chat-mascot-home-duration')).toBe('1150ms')
    expect(column.style.getPropertyValue('--chat-mascot-leap-delay')).toBe('830ms')
  })
})
