// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { createTestRoot as createRoot } from '@/test/router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminModelEditor } from './model-editor'
import { adminRequest, defaultModelCapabilities, type AdminModel } from '@/lib/admin'
import { publicModelPresets, type AIEndpoint } from '@/lib/ai-settings'

vi.mock('@/lib/admin', async (original) => ({
  ...(await original<object>()),
  adminRequest: vi.fn(),
}))
vi.mock('@/components/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string
    onValueChange: (value: string) => void
    children: ReactNode
  }) => (
    <select
      aria-label="添加渠道"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">选择渠道</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectGroup: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}))

let root: Root
let container: HTMLDivElement
let saved: AdminModel | undefined
const endpoints = ['official', 'relay'].map((id) => ({
  id,
  name: id,
  purpose: 'image',
  protocol: 'openai_images',
  enabled: true,
})) as AIEndpoint[]
const model: AdminModel = {
  id: 'public',
  name: '公开模型',
  version: 1,
  priceMinor: 125,
  enabled: true,
  isDefault: true,
  capabilities: defaultModelCapabilities,
  channels: [
    { endpointId: 'official', upstreamModelId: 'official-model', enabled: true, isActive: true },
  ],
}
function Editor() {
  const [editing, setEditing] = useState(model)
  return (
    <AdminModelEditor
      editing={editing}
      endpoints={endpoints}
      unit="积分"
      price="1.25"
      busy={false}
      onChange={setEditing}
      onPriceChange={() => {}}
      onClose={() => {}}
      onSubmit={(event) => {
        event.preventDefault()
        saved = editing
      }}
    />
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  saved = undefined
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})
function buttons(text: string) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter((button) =>
    button.textContent?.includes(text),
  )
}
async function save() {
  await act(async () =>
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  )
}
it('requires re-enabling verified capabilities after changing the active upstream model', async () => {
  function ExtendedEditor() {
    const [editing, setEditing] = useState<AdminModel>({
      ...model,
      enabled: false,
      isDefault: false,
      capabilities: {
        ...defaultModelCapabilities,
        maskEditing: true,
        transparentBackground: true,
        upscale: true,
        quality: 'high',
      },
    })
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price="1.25"
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  await act(async () => root.render(<ExtendedEditor />))
  const upstream = container.querySelector<HTMLInputElement>('input[maxlength="200"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      upstream,
      'another-model',
    )
    upstream.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await save()
  expect(saved?.capabilities).toMatchObject({
    referenceImages: true,
    maskEditing: false,
    transparentBackground: false,
    upscale: false,
    quality: undefined,
  })
  expect(saved?.capabilities.aspectRatios).toEqual(defaultModelCapabilities.aspectRatios)
})
it('clears verified capabilities when switching the primary binding', async () => {
  function SwitchEditor() {
    const [editing, setEditing] = useState<AdminModel>({
      ...model,
      capabilities: {
        ...defaultModelCapabilities,
        maskEditing: true,
        transparentBackground: true,
        upscale: true,
        quality: 'high',
      },
      channels: [
        { endpointId: 'official', upstreamModelId: 'official-model', enabled: true, isActive: true },
        { endpointId: 'relay', upstreamModelId: 'relay-model', enabled: true, isActive: false },
      ],
    })
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price="1.25"
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  await act(async () => root.render(<SwitchEditor />))
  await act(async () =>
    container.querySelectorAll<HTMLButtonElement>('[data-slot="radio-group-item"]')[1]!.click(),
  )
  await save()
  expect(saved?.channels[1]).toMatchObject({ endpointId: 'relay', isActive: true })
  expect(saved?.capabilities).toMatchObject({
    referenceImages: true,
    maskEditing: false,
    transparentBackground: false,
    upscale: false,
    quality: undefined,
  })
  expect(saved?.capabilities.aspectRatios).toEqual(defaultModelCapabilities.aspectRatios)
})
it('saves and clears the optional public usage suggestion with the model', async () => {
  await act(async () => root.render(<Editor />))
  const input = container.querySelector<HTMLTextAreaElement>('textarea[maxlength="200"]')!
  expect(input.value).toBe('')
  async function edit(value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        input,
        value,
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await edit('适用场景由管理员根据实测填写')
  await save()
  expect(saved?.usageHint).toBe('适用场景由管理员根据实测填写')
  await edit('')
  await save()
  expect(saved?.usageHint).toBe('')
})
it('adds a second binding, switches the primary and keeps the public price', async () => {
  await act(async () => root.render(<Editor />))
  await act(async () => {
    const select = Array.from(container.querySelectorAll('select')).find((select) =>
      select.querySelector('option[value="relay"]'),
    )!
    select.value = 'relay'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const fields = container.querySelectorAll<HTMLInputElement>('input[maxlength="200"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      fields[1],
      'relay-model',
    )
    fields[1]!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () =>
    container.querySelectorAll<HTMLButtonElement>('[data-slot="radio-group-item"]')[1]!.click(),
  )
  await save()
  expect(saved?.channels).toEqual([
    { endpointId: 'official', upstreamModelId: 'official-model', enabled: true, isActive: false },
    { endpointId: 'relay', upstreamModelId: 'relay-model', enabled: true, isActive: true },
  ])
  expect(saved?.priceMinor).toBe(125)
  expect(container.textContent).toContain('仅影响新任务')
})
it('clears an active binding when disabled and can remove it explicitly', async () => {
  await act(async () => root.render(<Editor />))
  const label = Array.from(container.querySelectorAll('label')).find(
    (label) => label.textContent === '启用绑定',
  )!
  await act(async () =>
    label.querySelector<HTMLButtonElement>('[data-slot="checkbox"]')!.click(),
  )
  await save()
  expect(saved).toBeUndefined()
  expect(container.textContent).toContain('上架前请选择已启用的主渠道')
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-slot="checkbox"]')!.click(),
  )
  await save()
  expect(saved?.channels[0]).toMatchObject({ enabled: false, isActive: false })
  await act(async () => buttons('删除绑定')[0]!.click())
  await save()
  expect(saved?.channels).toEqual([])
})
it('requires explicit cost confirmation and tests the selected upstream model only', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  vi.mocked(adminRequest).mockResolvedValue({ success: true, message: '生图成功' })
  await act(async () => root.render(<Editor />))
  await act(async () => buttons('真实生图测试')[0]!.click())
  expect(adminRequest).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('确认真实生图测试')
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((b) => b.textContent === '生成 1 张测试图')!
      .click(),
  )
  expect(adminRequest).toHaveBeenCalledWith('ai-endpoints/official/test', 'POST', {
    mode: 'generate',
    confirmCost: true,
    upstreamModelId: 'official-model',
    aspectRatio: '1:1',
    resolution: '1K',
  })
  expect(container.textContent).toContain('生图成功')
})

it('keeps an upstream failure on its own binding and locks saving during a test', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  let finish!: (value: { success: boolean; message: string }) => void
  vi.mocked(adminRequest).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  await act(async () => root.render(<Editor />))
  await act(async () => buttons('真实生图测试')[0]!.click())
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((b) => b.textContent === '生成 1 张测试图')!
      .click(),
  )
  expect(buttons('保存模型')[0]!.disabled).toBe(true)
  expect(container.textContent).toContain('正在生成测试图')
  await act(async () => finish({ success: false, message: 'Mock API Key 无效' }))
  expect(container.querySelector('.model-channel-card [role="alert"]')?.textContent).toContain(
    'Mock API Key 无效',
  )
  expect(buttons('保存模型')[0]!.disabled).toBe(false)
})

it('uses only supported aspect ratios and resolutions in public model presets', () => {
  expect(defaultModelCapabilities.aspectRatios).toContain('2:3')
  for (const preset of publicModelPresets) {
    expect(preset.capabilities.aspectRatios.length).toBeGreaterThan(0)
    expect(preset.capabilities.resolutions.length).toBeGreaterThan(0)
    expect(preset.capabilities.aspectRatios).toContain('2:3')
    for (const ratio of preset.capabilities.aspectRatios) {
      expect(defaultModelCapabilities.aspectRatios).toContain(ratio)
    }
    for (const resolution of preset.capabilities.resolutions) {
      expect(defaultModelCapabilities.resolutions).toContain(resolution)
    }
  }
})

it('clears protocol-dependent capabilities when the active binding is disabled or removed', async () => {
  function ExtendedEditor() {
    const [editing, setEditing] = useState<AdminModel>({
      ...model,
      enabled: false,
      isDefault: false,
      capabilities: {
        ...defaultModelCapabilities,
        maskEditing: true,
        transparentBackground: true,
        upscale: true,
        quality: 'high',
      },
    })
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price="1.25"
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  await act(async () => root.render(<ExtendedEditor />))
  await act(async () => buttons('删除绑定')[0]!.click())
  await save()
  expect(saved?.capabilities).toMatchObject({
    maskEditing: false,
    transparentBackground: false,
    upscale: false,
    quality: undefined,
  })
})

it('blocks saving when price is negative, non-numeric, or exceeds two decimals', async () => {
  function PricedEditor({ initialPrice }: { initialPrice: string }) {
    const [editing, setEditing] = useState(model)
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price={initialPrice}
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  for (const bad of ['-1', 'abc', '1.234', '1000000.01']) {
    saved = undefined
    await act(async () => root.render(<PricedEditor initialPrice={bad} />))
    await save()
    expect(saved).toBeUndefined()
    expect(container.textContent).toContain('每张消耗积分需为 0 到 100 万之间的数字')
  }
})

it('shows a helpful notice when preset protocol has no enabled endpoint and supports refreshing endpoints', async () => {
  const onRefreshEndpoints = vi.fn().mockResolvedValue(undefined)
  function NewModelEditor() {
    const [editing, setEditing] = useState<AdminModel>({
      ...model,
      id: '',
      channels: [],
    })
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price="1.25"
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onRefreshEndpoints={onRefreshEndpoints}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  await act(async () => root.render(<NewModelEditor />))
  await act(async () => buttons('Nano Banana 3')[0]!.click())
  expect(container.textContent).toContain('未检测到已启用的Gemini 原生接口渠道')
  await act(async () => buttons('刷新渠道')[0]!.click())
  expect(onRefreshEndpoints).toHaveBeenCalledTimes(1)
})

it('shows an error when refreshing channels fails and stops the spinner', async () => {
  const onRefreshEndpoints = vi.fn().mockRejectedValue(new Error('渠道列表读取失败'))
  function NewModelEditor() {
    const [editing, setEditing] = useState<AdminModel>({
      ...model,
      id: '',
      channels: [],
    })
    return (
      <AdminModelEditor
        editing={editing}
        endpoints={endpoints}
        unit="积分"
        price="1.25"
        busy={false}
        onChange={setEditing}
        onPriceChange={() => {}}
        onRefreshEndpoints={onRefreshEndpoints}
        onClose={() => {}}
        onSubmit={(event) => {
          event.preventDefault()
          saved = editing
        }}
      />
    )
  }
  await act(async () => root.render(<NewModelEditor />))
  await act(async () => buttons('刷新渠道')[0]!.click())
  expect(onRefreshEndpoints).toHaveBeenCalledTimes(1)
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('渠道列表读取失败')
  expect(buttons('刷新渠道')[0]!.disabled).toBe(false)
})
