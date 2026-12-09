// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AdminTask } from '@/lib/admin'
import type { GenerationTrace, GenerationTraceStep } from '@/lib/generation-traces'
import { AdminTaskTable } from './task-table'

const createdAt = '2026-12-08T04:00:00Z'
const legacyImage: AdminTask = {
  id: 'legacy-image', username: 'fixture', modelName: 'fixture-image', status: 'succeeded',
  reserved: 250, charged: 125, refunded: 125, settled: true, errorMessage: '', createdAt,
}
const textRecord: AdminTask = {
  ...legacyImage,
  id: '文本 record',
  kind: 'text',
  feature: 'text.fixture',
  status: 'failed',
  reserved: 0,
  charged: 0,
  refunded: 0,
  settled: false,
  errorMessage: '业务处理失败',
}

const fetcher = vi.fn<typeof fetch>()
const createUrl = vi.fn(() => 'blob:fixture-image')
const revokeUrl = vi.fn()
const RealUrl = URL
let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', fetcher.mockReset())
  vi.stubGlobal('URL', class extends RealUrl {
    static createObjectURL = createUrl.mockClear()
    static revokeObjectURL = revokeUrl.mockClear()
  })
  localStorage.setItem('istudio-admin-token', 'fixture-admin-token')
  localStorage.setItem('istudio-access-token', 'fixture-user-token')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function trace(record: AdminTask, extra: Partial<GenerationTrace> = {}): GenerationTrace {
  return { record, availability: 'available', steps: [], images: [], ...extra }
}

function step(id: string, stage: string, startedAt: string, extra: Partial<GenerationTraceStep> = {}): GenerationTraceStep {
  return { id, stage, startedAt, state: 'succeeded', ...extra }
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const panel = () => dialog().querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!
const trigger = (index = 0) => host.querySelectorAll<HTMLButtonElement>('[data-generation-trace-trigger]')[index]!
const render = (records: AdminTask[]) => act(async () => root.render(<AdminTaskTable tasks={records} />))

function button(name: string) {
  const match = [...dialog().querySelectorAll('button')].find((item) => item.textContent?.trim() === name)
  if (!match) throw new Error(`未找到按钮 ${name}`)
  return match
}

async function click(name: string) {
  await act(async () => button(name).click())
}

async function tab(name: string) {
  await act(async () => {
    button(name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

it('opens text detail lazily, selects the failed step and draws only recorded dependencies', async () => {
  let finish!: (value: Response) => void
  fetcher.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  await render([textRecord, legacyImage])
  const rows = host.querySelectorAll<HTMLTableRowElement>('tbody tr')
  expect(rows[0]?.textContent).toContain('文本')
  expect(rows[0]?.textContent).toContain('text.fixture')
  expect(rows[0]?.textContent).not.toContain('等待结算')
  expect([...rows[0]!.querySelectorAll('.admin-cell-number')].map((cell) => cell.textContent)).toEqual(['—', '—', '—'])
  expect(rows[1]?.textContent).toContain('生图')
  expect(fetcher).not.toHaveBeenCalled()

  await act(async () => rows[0]!.cells[1]!.click())
  expect(dialog().textContent).toContain('正在读取生成链路')
  const [path, init] = fetcher.mock.calls[0]!
  expect(path).toBe(`/v1/admin/generation-traces/text/${encodeURIComponent(textRecord.id)}`)
  expect(init?.method).toBe('GET')
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-admin-token')

  const startedAt = (seconds: string) => `2026-12-08T04:00:${seconds}Z`
  await act(async () => finish(Response.json(trace(textRecord, {
    traceId: 'text-trace',
    input: { prompt: '供测试的请求' },
    result: { text: '第一行\n<img src="https://example.invalid/">', fields: [{ visible: true }] },
    steps: [
      step('provider', 'provider', startedAt('02'), {
        state: 'failed', dependsOn: 'received', errorCode: 'timeout', errorMessage: '等待响应超时',
        elapsedMs: 0, httpStatus: 0, method: 'POST', request: { model: 'fixture' },
      }),
      step('recorded-response', 'validate', startedAt('03'), {
        dependsOn: 'received', httpStatus: 200, response: { captured: true },
      }),
      step('unknown', 'constructor', startedAt('01'), {
        state: 'future_state' as GenerationTraceStep['state'], dependsOn: 'unavailable-step',
      }),
      step('received', 'received', startedAt('00')),
    ],
  }))))

  expect(dialog().textContent).toContain('失败节点 · 请求上游')
  expect(dialog().textContent).toContain('业务处理失败')
  expect(panel().querySelector('[aria-pressed="true"]')?.textContent).toContain('请求上游')
  expect(panel().textContent).toContain('0 毫秒')
  expect(panel().textContent).toContain('等待响应超时')
  expect(panel().textContent).toContain('请求快照')
  expect(panel().textContent).not.toContain('HTTP 状态')
  expect(panel().textContent).not.toContain('响应快照')
  expect([...panel().querySelectorAll<HTMLButtonElement>('ol button')].map((item) => item.title)).toEqual([
    '接收请求', 'constructor', '请求上游', '校验结果',
  ])
  expect(panel().textContent).toContain('future_state')
  expect([...panel().querySelectorAll<HTMLElement>('[data-dependency-from]')].map((edge) => [
    edge.dataset.dependencyFrom, edge.dataset.dependencyTo,
  ])).toEqual([['received', 'provider'], ['received', 'recorded-response']])

  await act(async () => panel().querySelector<HTMLButtonElement>('[title="校验结果"]')!.click())
  expect(panel().textContent).toContain('HTTP 状态200')
  expect(panel().textContent).toContain('"captured": true')
  await tab('请求参数')
  expect(panel().textContent).toContain('供测试的请求')
  expect(panel().textContent).toContain('实际发送给上游的参数')
  expect(panel().textContent).toContain('"model": "fixture"')
  await tab('生成结果')
  expect(panel().querySelector('pre')?.textContent).toContain('第一行\n<img src=')
  expect(panel().querySelector('img')).toBeNull()
  expect(panel().textContent).toContain('结构化结果')
  expect(panel().textContent).toContain('"visible": true')
  await tab('执行链路图')
  expect(panel().querySelector('[aria-pressed="true"]')?.textContent).toContain('校验结果')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('retries a read error and keeps a legacy record usable without synthesizing steps', async () => {
  const row = { ...legacyImage, resultDetails: [{ width: 800, height: 600, elapsedMs: null, contentPath: 'https://example.invalid/unsafe' }] }
  fetcher
    .mockResolvedValueOnce(Response.json({ message: '读取暂不可用' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(trace(row, { availability: 'unrecorded' })))
  await render([row])
  await act(async () => trigger().click())
  expect(fetcher.mock.calls[0]?.[0]).toBe('/v1/admin/generation-traces/image/legacy-image')
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('读取暂不可用')
  await click('重试')
  expect(dialog().textContent).toContain('此生成记录尚无执行链路')
  expect(panel().querySelector('ol')).toBeNull()
  await tab('生成结果')
  expect(panel().textContent).toContain('800 × 600 px')
  expect(panel().querySelector('button, img')).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('aborts a closed detail request and shows surviving node metadata after payload expiry', async () => {
  let finishFirst!: (value: Response) => void
  fetcher
    .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))
    .mockResolvedValueOnce(Response.json(trace(legacyImage, {
      availability: 'expired',
      payloadExpired: true,
      steps: [step('resume', 'recovery', createdAt, { state: 'interrupted' })],
    })))
  await render([textRecord, legacyImage])
  await act(async () => trigger().click())
  await click('关闭')
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  await act(async () => trigger(1).click())
  await act(async () => finishFirst(Response.json(trace(textRecord, { traceId: 'stale-trace' }))))
  expect(dialog().textContent).not.toContain('stale-trace')
  expect(dialog().textContent).toContain('执行链路已过期')
  expect(panel().querySelector('[aria-pressed="true"]')?.textContent).toContain('恢复处理')
  expect(panel().textContent).not.toContain('HTTP 状态')
  await tab('请求参数')
  expect(panel().textContent).toContain('请求参数快照已过期')
})

it('shows partial delivery and fetches only a scoped raster preview on demand', async () => {
  const row: AdminTask = {
    ...legacyImage, kind: 'image', requestedCount: 3, status: 'failed',
    resultDetails: [{ width: 1024, height: 768, elapsedMs: 100 }, { width: 640, height: 480, elapsedMs: null }],
  }
  const safePath = '/v1/admin/generation-traces/image/legacy-image/images/good'
  fetcher
    .mockResolvedValueOnce(Response.json(trace(row, {
      images: [
        { id: 'other', position: 2, width: 640, contentPath: '/v1/admin/generation-traces/image/other-task/images/other' },
        { id: 'good', position: 1, width: 1024, height: 768, contentPath: safePath },
      ],
    })))
    .mockResolvedValueOnce(new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }))
    .mockResolvedValueOnce(new Response('fixture-image', { headers: { 'Content-Type': 'image/png' } }))
  await render([row])
  expect(host.textContent).toContain('已交付 2 / 3 张 · 部分交付')
  await act(async () => trigger().click())
  await tab('生成结果')
  expect(panel().textContent).toContain('已交付 2 / 3 张 · 部分交付')
  expect(panel().textContent).toContain('位置 1宽 1024 px · 高 768 pxgood')
  expect(panel().textContent).toContain('位置 2宽 640 pxother')
  expect(panel().querySelectorAll('button')).toHaveLength(1)
  expect(fetcher).toHaveBeenCalledTimes(1)
  await click('预览图片')
  expect(createUrl).not.toHaveBeenCalled()
  expect(panel().textContent).toContain('图片预览加载失败')
  await click('重试预览')
  const [path, init] = fetcher.mock.calls[2]!
  expect(path).toBe(safePath)
  expect(init).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store' })
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-admin-token')
  expect(panel().querySelector('img')?.getAttribute('src')).toBe('blob:fixture-image')
  await tab('执行链路图')
  expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:fixture-image')
})
