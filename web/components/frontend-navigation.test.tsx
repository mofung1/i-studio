// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkbenchRail } from './workbench/workbench-rail'
import { AccountMenu } from './account-menu'
import { WorkbenchHeader } from './workbench/workbench-header'
import { CreatorPanel } from './workbench/creator-panel'
import { CreationDraftStatus } from './workbench/creation-draft-status'
import { CreationStarter } from './workbench/creation-starter'
import CommercePage from '@/app/commerce/page'
import LegacyHomePage from '@/app/home/page'
import { getCommerceRecipeForTask } from '@/lib/commerce-recipe'

const { redirect } = vi.hoisted(() => ({
  redirect: vi.fn((location: string) => {
    throw new Error(location)
  }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect,
}))
vi.mock('./theme-toggle', () => ({ ThemeToggle: () => <button>主题</button> }))
vi.mock('./account-provider', () => ({
  useAccount: () => ({
    account: {
      authenticated: true,
      user: { id: 'creator', username: 'creator' },
      available: 125,
      creditName: '积分',
    },
    loading: false,
  }),
}))
let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('confirms draft clearing from the overflow menu and returns focus on cancellation', async () => {
  vi.useFakeTimers()
  const clear = vi.fn(async () => {})
  try {
    await act(async () =>
      root.render(
        <CreationDraftStatus status="saved" error="" onClear={clear} onRetry={async () => {}} />,
      ),
    )
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="更多草稿操作"]')!

    async function openConfirmation() {
      await act(async () =>
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
      )
      const action = document.querySelector<HTMLElement>('[role="menuitem"]')!
      expect(action.textContent).toBe('清空草稿')
      await act(async () => action.click())
      await act(async () => vi.runOnlyPendingTimersAsync())
      return document.querySelector<HTMLElement>('.confirm-dialog')!
    }

    const dialog = await openConfirmation()
    expect(clear).not.toHaveBeenCalled()
    const cancel = dialog.querySelector<HTMLButtonElement>('.confirm-dialog-cancel')!
    expect(document.activeElement).toBe(cancel)
    await act(async () => cancel.click())
    await act(async () => vi.runOnlyPendingTimersAsync())
    expect(document.activeElement).toBe(trigger)
    expect(clear).not.toHaveBeenCalled()

    const reopened = await openConfirmation()
    await act(async () =>
      reopened.querySelector<HTMLButtonElement>('.confirm-dialog-primary')!.click(),
    )
    expect(clear).toHaveBeenCalledOnce()
    await act(async () => vi.runOnlyPendingTimersAsync())
  } finally {
    vi.useRealTimers()
  }
})

it('retains the project in the default product tool, other tools and workbench header', async () => {
  const projectId = '商品项目 & 01'
  await act(async () => root.render(<WorkbenchRail section="general" projectId={projectId} />))
  const entry = new URL(host.querySelector<HTMLAnchorElement>('[aria-label="电商工具"]')!.href)
  expect(entry.pathname).toBe('/studio')
  expect(Object.fromEntries(entry.searchParams)).toEqual({
    mode: 'commerce',
    task: 'product-main',
    projectId,
  })

  await act(async () =>
    root.render(<WorkbenchRail section="commerce" task="product-main" projectId={projectId} />),
  )
  const subnav = host.querySelector('[aria-label="电商任务"]')!
  const tools = [...subnav.querySelectorAll<HTMLAnchorElement>('a')]
  expect(tools).toHaveLength(5)
  const currentTool = subnav.querySelector('[aria-current="page"]')
  expect(currentTool?.getAttribute('aria-label')).toBe('商品主图')
  expect(subnav.querySelectorAll('.studio-task-current-icon')).toHaveLength(1)
  expect(currentTool?.querySelector('.studio-task-current-icon')?.getAttribute('aria-hidden')).toBe(
    'true',
  )
  for (const tool of tools) expect(new URL(tool.href).searchParams.get('projectId')).toBe(projectId)
  const clothing = new URL(
    subnav.querySelector<HTMLAnchorElement>('a[aria-label="服装组图"]')!.href,
  )
  expect(clothing.searchParams.get('task')).toBe('clothing-set')

  await act(async () =>
    root.render(
      <WorkbenchHeader
        mode="commerce"
        task="clothing-set"
        projectId={clothing.searchParams.get('projectId')}
        panelOpen={false}
        historyOpen={false}
        onShowDetails={() => {}}
        onToggleHistory={() => {}}
        onTogglePanel={() => {}}
      />,
    ),
  )
  const breadcrumb = host.querySelector('.studio-breadcrumb')!
  expect(breadcrumb.textContent).toBe('当前项目/电商工具/服装组图')
  expect(breadcrumb.querySelector('a[href^="/commerce"]')).toBeNull()
  const projectLink = host.querySelector<HTMLAnchorElement>(
    '[aria-label="查看当前项目的素材与作品"]',
  )!
  expect(new URL(projectLink.href).searchParams.get('project')).toBe(projectId)
  expect(projectLink.textContent).toBe('当前项目')
})

it('opens product main and toggles the children without changing the current tool or closing mobile navigation', async () => {
  const changeTask = vi.fn()
  const parentButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="电商工具"]')!
  await act(async () => root.render(<WorkbenchRail section="general" onChangeTask={changeTask} />))
  await act(async () => parentButton().click())
  expect(changeTask).toHaveBeenCalledExactlyOnceWith('product-main')

  await act(async () =>
    root.render(<WorkbenchRail section="commerce" task="detail-page" onChangeTask={changeTask} />),
  )
  const toggle = host.querySelector<HTMLButtonElement>('.studio-mobile-navigation-toggle')!
  const parent = parentButton()
  const subnav = document.getElementById(parent.getAttribute('aria-controls')!)!
  expect(parent.getAttribute('aria-expanded')).toBe('true')
  expect(subnav.hidden).toBe(false)
  await act(async () => toggle.click())
  await act(async () => {
    parent.focus()
    parent.click()
  })
  expect(changeTask).toHaveBeenCalledTimes(1)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(parent.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(parent)
  expect(subnav.hidden).toBe(true)
  await act(async () => parent.click())
  expect(parent.getAttribute('aria-expanded')).toBe('true')
  expect(subnav.hidden).toBe(false)
  expect(subnav.querySelectorAll('button')).toHaveLength(5)
  expect(subnav.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('商品详情')

  const retouch = subnav.querySelector<HTMLButtonElement>('button[aria-label="产品精修"]')!
  await act(async () => retouch.click())
  expect(changeTask).toHaveBeenLastCalledWith('product-retouch')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
})

it('redirects the retired commerce page to product main with its existing project context', async () => {
  const destination = '/studio?mode=commerce&task=product-main'
  await expect(CommercePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(destination)
  expect(redirect).toHaveBeenLastCalledWith(destination)
  await expect(
    CommercePage({ searchParams: Promise.resolve({ projectId: ' Demo & 01 ' }) }),
  ).rejects.toThrow(destination)
  expect(redirect).toHaveBeenLastCalledWith(`${destination}&projectId=Demo+%26+01`)
})
it('redirects the retired homepage to the AI image workbench and exposes it first in the rail', async () => {
  const destination = '/studio?mode=general'
  expect(LegacyHomePage).toThrow(destination)
  expect(redirect).toHaveBeenLastCalledWith(destination)

  await act(async () => root.render(<WorkbenchRail section="general" />))
  const navigation = host.querySelector<HTMLElement>('#studio-navigation')!
  expect(navigation.querySelector('a')?.getAttribute('href')).toBe(destination)
  expect(navigation.querySelector('[aria-current="page"]')?.getAttribute('aria-label')).toBe(
    'AI 生图',
  )
  expect(navigation.querySelector('[aria-label="首页"]')).toBeNull()
  expect(host.querySelector('.workbench-rail-brand a')?.getAttribute('href')).toBe(destination)
})

it.each(['assets', 'history'] as const)(
  'offers a new creation from the %s sidebar',
  async (section) => {
    await act(async () => root.render(<WorkbenchRail section={section} />))
    const create = host.querySelector('a[aria-label="新建创作"]')
    expect(create?.getAttribute('href')).toBe('/studio?mode=general')
    expect(host.querySelector('a[aria-current="page"]')?.getAttribute('aria-label')).toBe(
      '我的资产',
    )
  },
)
it('links to the focusable settings region on mobile and keeps the desktop disclosure', async () => {
  const toggle = vi.fn()
  const changeView = vi.fn()
  const render = (jumpToSettings: boolean) => (
    <>
      <WorkbenchHeader
        mode="commerce"
        task="product-main"
        panelOpen
        jumpToSettings={jumpToSettings}
        commerceView={
          jumpToSettings
            ? { view: 'results', resultLabel: '效果示例', onChange: changeView }
            : undefined
        }
        historyOpen={false}
        onShowDetails={() => {}}
        onToggleHistory={() => {}}
        onTogglePanel={toggle}
      />
      <CreatorPanel
        className="commerce-settings"
        side="left"
        collapsed={false}
        notice={null}
        isSubmitting={false}
        isGenerating={false}
      >
        <button>上传商品原图</button>
      </CreatorPanel>
    </>
  )
  await act(async () => root.render(render(true)))
  const jump = host.querySelector<HTMLAnchorElement>('a[href="#creation-settings"]')!
  expect(jump.textContent).toBe('跳到创作设置')
  expect(jump.hasAttribute('aria-expanded')).toBe(false)
  const settings = host.querySelector<HTMLElement>(jump.hash)!
  expect(settings.getAttribute('aria-label')).toBe('创作设置')
  expect(settings.getAttribute('tabindex')).toBe('-1')
  await act(async () => jump.click())
  expect(changeView).toHaveBeenCalledWith('create', true)

  const views = host.querySelector('[aria-label="电商工作区视图"]')!
  const showCreate = views.querySelector<HTMLButtonElement>(
    'button[aria-controls="creation-settings"]',
  )!
  expect(showCreate.getAttribute('aria-pressed')).toBe('false')
  expect(views.querySelector('button[aria-pressed="true"]')?.textContent).toBe('效果示例')
  await act(async () => showCreate.click())
  expect(changeView).toHaveBeenLastCalledWith('create')

  await act(async () => root.render(render(false)))
  expect(host.querySelector('a[href="#creation-settings"]')).toBeNull()
  const disclosure = host.querySelector<HTMLButtonElement>(
    'button[aria-controls="creation-settings"]',
  )!
  expect(disclosure.getAttribute('aria-expanded')).toBe('true')
  await act(async () => disclosure.click())
  expect(toggle).toHaveBeenCalledTimes(1)
})
it.each([
  {
    tool: '商品主图',
    title: '商品上架套图',
    task: 'product-main',
    id: 'product-main-trio',
    outputs: ['白底主图', '场景主图', '细节主图'],
  },
  {
    tool: '商品详情',
    title: '商品详情套图',
    task: 'detail-page',
    id: 'detail-page-trio',
    outputs: ['首屏主视觉', '材质纹理图', '场景应用图'],
  },
  {
    tool: '服装组图',
    title: '模特上身套图',
    task: 'clothing-set',
    id: 'clothing-model-duo',
    outputs: ['正面上身图', '侧面上身图'],
  },
] as const)(
  'keeps the $tool case photos and same-project recipe available in the tool',
  async (example) => {
    const projectId = '项目 A'
    const recipe = getCommerceRecipeForTask(example.task)!
    const render = (showRecipe: boolean) => (
      <CreationStarter
        mode="commerce"
        task={example.task}
        projectId={projectId}
        recipePreview={showRecipe ? recipe : undefined}
        canApply
        onApply={() => {}}
        onOpenRecipe={() => {}}
      />
    )
    await act(async () => root.render(render(false)))
    const sample = host.querySelector(`[aria-label="${example.tool}效果示例"]`)!
    const action = sample.querySelector<HTMLAnchorElement>('a')!
    expect(action.textContent).toBe('用我的商品做同款')
    expect(Object.fromEntries(new URL(action.href).searchParams)).toEqual({
      mode: 'commerce',
      task: example.task,
      recipe: example.id,
      projectId,
    })
    await act(async () => root.render(render(true)))
    expect(host.querySelector('h2')?.textContent).toBe(`${example.title}案例效果`)
    const gallery = host.querySelector('[aria-label="案例原图与生成效果"]')!
    const captions = [...gallery.querySelectorAll('figcaption')]
    expect(captions.map((caption) => caption.textContent)).toEqual([
      example.task === 'clothing-set' ? '服装原图' : '商品原图',
      ...example.outputs,
    ])
    const images = [...gallery.querySelectorAll('img')]
    expect(images).toHaveLength(captions.length)
    for (const image of images) {
      const url = new URL(image.src)
      expect(url.searchParams.get('url') ?? url.pathname).toMatch(
        `/images/commerce/recipes/${example.task}-`,
      )
    }
  },
)
it('closes mobile navigation after switching a task or pressing Escape and returns focus to the toggle', async () => {
  const changeTask = vi.fn()
  await act(async () =>
    root.render(<WorkbenchRail section="commerce" task="product-main" onChangeTask={changeTask} />),
  )
  const toggle = host.querySelector<HTMLButtonElement>('.studio-mobile-navigation-toggle')!
  await act(async () => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="商品详情"]')!.click())
  expect(changeTask).toHaveBeenCalledExactlyOnceWith('detail-page')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
  await act(async () => toggle.click())
  await act(async () =>
    host
      .querySelector('nav')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
})
it('closes mobile navigation when focus or a pointer moves outside and preserves the desktop rail preference', async () => {
  await act(async () => root.render(<WorkbenchRail section="general" />))
  const toggle = host.querySelector<HTMLButtonElement>('.studio-mobile-navigation-toggle')!
  await act(async () => {
    toggle.focus()
    toggle.click()
  })
  await act(async () => host.dispatchEvent(new Event('pointerdown', { bubbles: true })))
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  await act(async () => toggle.click())
  const outside = document.createElement('button')
  document.body.append(outside)
  await act(async () => outside.focus())
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  outside.remove()
  await act(async () => host.querySelector<HTMLButtonElement>('.studio-rail-toggle')!.click())
  expect(localStorage.getItem('istudio-rail-collapsed')).toBe('true')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  document.documentElement.removeAttribute('data-studio-rail')
})
it('supports arrow, Home, End and Escape keys in the account menu', async () => {
  await act(async () => root.render(<AccountMenu />))
  const toggle = host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!
  await act(async () => toggle.click())
  const menu = host.querySelector<HTMLElement>('[role="menu"]')!
  const items = menu.querySelectorAll<HTMLElement>('[role="menuitem"]')
  expect(document.activeElement).toBe(items[0])
  async function key(value: string) {
    await act(async () =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true }),
      ),
    )
  }
  await key('ArrowDown')
  expect(document.activeElement).toBe(items[1])
  await key('ArrowDown')
  expect(document.activeElement).toBe(items[2])
  await key('ArrowDown')
  expect(document.activeElement).toBe(items[0])
  await key('End')
  expect(document.activeElement).toBe(items[2])
  await key('Home')
  expect(document.activeElement).toBe(items[0])
  await key('Escape')
  expect(host.querySelector('[role="menu"]')).toBeNull()
  expect(document.activeElement).toBe(toggle)
})
