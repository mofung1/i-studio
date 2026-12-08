// @vitest-environment jsdom
import { act, useState, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ImageComparisonDialog } from './image-comparison-dialog'

let container: HTMLDivElement
let root: Root
let tokenNumber = 0
let blobNumber = 0
const originals = [1, 2, 3, 4].map((index) => ({
  path: `/v1/assets/original-${index}/content`,
  label: `商品原图 ${index}`,
  isProductOriginal: true,
}))
const result = { path: '/v1/assets/result/content', label: '当前成片' }
const manual = { path: '/v1/assets/reference/content', label: '参考原图' }
const imageResponse = () => new Response('image', { headers: { 'Content-Type': 'image/png' } })
const missingResponse = () => new Response(null, { status: 404 })
const image = (side: 'A' | 'B') =>
  document.querySelector<HTMLImageElement>(`img[alt^="图片 ${side}："]`)!
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label,
  )!
const choice = (side: 'A' | 'B') => button(`更换图片 ${side}`)
const picker = () => document.querySelector('.asset-picker')
const click = (label: string) => act(async () => button(label).click())
const escape = () =>
  act(async () =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    ),
  )
const defaultOptions = {
  candidates: [...originals, result, manual],
  initialLeft: originals[0]!.path,
  initialRight: result.path,
  originalFallbackPaths: originals.slice(1).map(({ path }) => path),
}
type ComparisonOptions = Partial<ComponentProps<typeof ImageComparisonDialog>>

function trackRequests(reply: (path: string) => Response | Promise<Response>) {
  const paths: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname
      paths.push(path)
      return reply(path)
    }),
  )
  return paths
}

async function openDialog(options: ComparisonOptions = {}) {
  await act(async () =>
    root.render(<ImageComparisonDialog {...defaultOptions} onClose={vi.fn()} {...options} />),
  )
}

async function openFromTrigger(options: ComparisonOptions) {
  const onClose = vi.fn()
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          打开对比
        </button>
        {open && (
          <ImageComparisonDialog
            {...defaultOptions}
            {...options}
            onClose={() => {
              onClose()
              setOpen(false)
            }}
          />
        )}
      </>
    )
  }
  await act(async () => root.render(<Harness />))
  const trigger = button('打开对比')
  trigger.focus()
  await click('打开对比')
  return { trigger, onClose }
}

async function chooseLocal(file: File) {
  const input = picker()!.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  const preview = picker()!.querySelector('.asset-picker-selected-cover img')!.getAttribute('src')
  await click('使用所选素材')
  return preview
}

async function finishImageLoad(side: 'A' | 'B') {
  const element = image(side)
  Object.defineProperties(element, {
    naturalWidth: { configurable: true, value: 640 },
    naturalHeight: { configurable: true, value: 480 },
  })
  await act(async () => element.dispatchEvent(new Event('load')))
}

beforeEach(() => {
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
      static createObjectURL = () => `blob:comparison-${++blobNumber}`
      static revokeObjectURL = vi.fn()
    },
  )
  localStorage.setItem('istudio-access-token', `comparison-test-${++tokenNumber}`)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  localStorage.removeItem('istudio-access-token')
  vi.unstubAllGlobals()
})

it('advances past an unavailable default original and an undecodable backup while keeping the result', async () => {
  const [first, second, third, fourth] = originals
  const requests = trackRequests((path) =>
    path === first!.path ? missingResponse() : imageResponse(),
  )

  await openDialog()
  expect(choice('A').title).toBe(second!.label)
  expect(image('A').src).toMatch(/^blob:/)
  expect(choice('B').title).toBe(result.label)
  await act(async () => image('A').dispatchEvent(new Event('error')))

  expect(choice('A').title).toBe(third!.label)
  expect(choice('B').title).toBe(result.label)
  expect(image('A').alt).toContain(third!.label)
  expect(image('B').alt).toContain(result.label)
  await finishImageLoad('A')
  await finishImageLoad('B')
  expect(document.querySelector('.comparison-feedback')).toBeNull()
  expect(requests.filter((path) => path !== result.path)).toEqual([
    first!.path,
    second!.path,
    third!.path,
  ])
  expect(requests).not.toContain(fourth!.path)
  expect(requests.filter((path) => path === result.path)).toHaveLength(1)
})

it('offers a manual retry after exhausting the default originals', async () => {
  const [first, second] = originals
  let recovered = false
  const requests = trackRequests((path) =>
    path === result.path || recovered ? imageResponse() : missingResponse(),
  )

  await openDialog({ originalFallbackPaths: [second!.path] })
  expect(choice('B').title).toBe(result.label)
  const retry = [
    ...document.querySelectorAll<HTMLButtonElement>('.comparison-feedback button'),
  ].find((button) => button.textContent?.includes('重试图片 A'))
  expect(retry).toBeDefined()
  expect(requests.filter((path) => path !== result.path)).toEqual([first!.path, second!.path])

  recovered = true
  await act(async () => retry!.click())
  await finishImageLoad('A')
  await finishImageLoad('B')
  expect(document.querySelector('.comparison-feedback')).toBeNull()
  expect(requests).toHaveLength(4)
  expect([first!.path, second!.path]).toContain(requests.at(-1))
})

it('respects a manual choice when the pending default original fails', async () => {
  const [first] = originals
  let failDefault!: (response: Response) => void
  const pendingDefault = new Promise<Response>((resolve) => {
    failDefault = resolve
  })
  const requests = trackRequests((path) =>
    path === first!.path ? pendingDefault : imageResponse(),
  )

  await openDialog()
  await click('更换图片 A')
  await click(`选择对比图片 ${manual.label}`)
  await act(async () => failDefault(missingResponse()))
  await finishImageLoad('A')
  await finishImageLoad('B')
  expect(choice('A').title).toBe(manual.label)
  expect(choice('B').title).toBe(result.label)
  expect(document.querySelector('.comparison-feedback')).toBeNull()
  expect(requests.filter((path) => path.endsWith('/content') && path !== result.path)).toEqual([
    first!.path,
    manual.path,
  ])
})

it('skips the new B image if the default A needs a different original', async () => {
  const [first, second, third] = originals
  let failDefault!: (response: Response) => void
  const pendingDefault = new Promise<Response>((resolve) => {
    failDefault = resolve
  })
  trackRequests((path) => (path === first!.path ? pendingDefault : imageResponse()))
  await openDialog()
  await click('更换图片 B')
  await click(`选择对比图片 ${second!.label}`)
  await act(async () => failDefault(missingResponse()))
  expect(choice('A').title).toBe(third!.label)
  expect(choice('B').title).toBe(second!.label)
})

it('applies a local B from the initial picker, then replaces A and releases both local URLs on close', async () => {
  trackRequests(() => imageResponse())
  const { trigger, onClose } = await openFromTrigger({
    initialRight: undefined,
    browseLibrary: {},
  })
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(document.activeElement).toBe(button('关闭'))
  const previewB = await chooseLocal(new File(['local B'], 'local-b.png', { type: 'image/png' }))
  const urlB = image('B').src
  expect(urlB).toMatch(/^blob:/)
  expect(choice('B').title).toBe('local-b.png')
  expect(document.activeElement).toBe(choice('B'))
  expect(onClose).not.toHaveBeenCalled()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(previewB)
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(urlB)

  await click('更换图片 A')
  const previewA = await chooseLocal(new File(['local A'], 'local-a.png', { type: 'image/png' }))
  const urlA = image('A').src
  expect(urlA).toMatch(/^blob:/)
  expect(choice('A').title).toBe('local-a.png')
  expect(document.activeElement).toBe(choice('A'))
  expect(image('B').src).toBe(urlB)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(previewA)
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(urlA)

  await click('更换图片 B')
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  await escape()
  expect(picker()).toBeNull()
  expect(document.activeElement).toBe(choice('B'))
  expect(image('B').src).toBe(urlB)
  expect(onClose).not.toHaveBeenCalled()
  await escape()
  expect(onClose).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(trigger)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(urlA)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(urlB)
})

it('closes the comparison with one Escape when canceling the initial B picker', async () => {
  trackRequests(() => imageResponse())
  const { trigger, onClose } = await openFromTrigger({
    initialRight: undefined,
    browseLibrary: {},
  })
  expect(document.activeElement).toBe(button('关闭'))
  await escape()
  expect(onClose).toHaveBeenCalledOnce()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('does not use blob URLs supplied as initial or related candidates', async () => {
  trackRequests(() => imageResponse())
  const url = 'blob:untrusted'
  await openDialog({
    candidates: [...defaultOptions.candidates, { path: url, label: '无效图片' }],
    initialLeft: url,
  })
  expect(choice('A').title).toBe(originals[0]!.label)
  await click('更换图片 B')
  expect(button('选择对比图片 无效图片')).toBeUndefined()
  expect(document.querySelector(`img[src="${url}"]`)).toBeNull()
})
