// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CanvasEditor } from './canvas-editor'

const mockGetCanvas = vi.fn()
const mockSaveCanvas = vi.fn()
const mockRenameCanvas = vi.fn()

vi.mock('@/components/account-access', () => ({
  AccountBoundary: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@/components/studio-shell', () => ({
  StudioShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@/components/workbench/image-lightbox', () => ({
  ImageLightbox: () => <div data-testid="mock-lightbox" />,
}))
vi.mock('@/components/workbench/asset-picker', () => ({
  AssetPicker: () => null,
}))
vi.mock('./use-canvas-capabilities', () => ({
  useCanvasCapabilities: () => ({
    imageEndpoints: [
      {
        id: 'ep-gpt',
        name: 'GPT Image 2',
        model: 'gpt-image-2',
        capabilities: {
          referenceImages: true,
          aspectRatios: ['1:1', '3:4', '16:9'],
          resolutions: ['1K', '2K', '4K'],
        },
      },
    ],
    promptEnhanceEnabled: true,
    promptVision: true,
    loading: false,
    error: '',
  }),
}))
vi.mock('@/lib/canvas', async () => {
  const actual = await vi.importActual<typeof import('@/lib/canvas')>('@/lib/canvas')
  return {
    ...actual,
    getCanvas: (...args: unknown[]) => mockGetCanvas(...args),
    saveCanvas: (...args: unknown[]) => mockSaveCanvas(...args),
    renameCanvas: (...args: unknown[]) => mockRenameCanvas(...args),
  }
})

describe('CanvasEditor', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
      },
    )
    mockGetCanvas.mockResolvedValue({
      id: 'c-1',
      name: '测试画布',
      viewport: { x: 0, y: 0, zoom: 1 },
      graph: { nodes: [], edges: [] },
      createdAt: '2026-12-25T00:00:00Z',
      updatedAt: '2026-12-25T00:00:00Z',
    })
    mockSaveCanvas.mockResolvedValue(undefined)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('renders starter workflow templates on empty canvas and drops horizontal pipeline on click', async () => {
    await act(async () => root.render(<CanvasEditor id="c-1" />))

    // Empty onboarding templates should be visible
    const templates = container.querySelectorAll('.canvas-template-card')
    expect(templates).toHaveLength(3)

    // Top toolbar has 参考图, 文本, 生图, 整理排版, 撤销, 重做 and NO 视频
    const toolbarText = container.querySelector('.canvas-toolbar')?.textContent ?? ''
    expect(toolbarText).toContain('参考图')
    expect(toolbarText).toContain('文本')
    expect(toolbarText).toContain('生图')
    expect(toolbarText).toContain('整理排版')
    expect(toolbarText).not.toContain('视频')

    // Click "参考反推 → 复刻重绘" template (3rd card)
    await act(async () => {
      ;(templates[2] as HTMLButtonElement).click()
    })

    // Template populated 1 reference node, 1 text node, 1 image node, and 3 edges
    expect(container.querySelectorAll('.canvas-node')).toHaveLength(3)
    expect(container.querySelectorAll('.canvas-node.is-reference')).toHaveLength(1)
    expect(container.querySelectorAll('.canvas-node.is-text')).toHaveLength(1)
    expect(container.querySelectorAll('.canvas-edge')).toHaveLength(3)

    // Image node exposes model, aspect ratio, resolution, style, and count controls
    const imgNode = container.querySelector('.canvas-node.is-image:not(.is-reference)')!
    expect(imgNode.querySelector('[aria-label="生图模型"]')).not.toBeNull()
    expect(imgNode.querySelector('[aria-label="图片比例"]')).not.toBeNull()
    expect(imgNode.querySelector('[aria-label="清晰度"]')).not.toBeNull()
    expect(imgNode.querySelector('[aria-label="画面风格"]')).not.toBeNull()
    expect(imgNode.querySelector('[aria-label="生成张数"]')).not.toBeNull()

    // Top header renders 运行全链路 button and edge labels include 图1/图2
    expect(container.querySelector('.canvas-run-all-btn')?.textContent).toContain('运行全链路')
    const edgeLabels = Array.from(container.querySelectorAll('.canvas-edge-label text')).map(
      (el) => el.textContent,
    )
    expect(edgeLabels).toContain('文')
    expect(edgeLabels).toContain('图')
  })

  it('supports switching select/hand tools and wheel behavior mode', async () => {
    await act(async () => root.render(<CanvasEditor id="c-1" />))

    const editor = container.querySelector('.canvas-editor')!
    expect(editor.classList.contains('is-hand-mode')).toBe(false)

    const handBtn = container.querySelector<HTMLButtonElement>('[aria-label="抓手工具"]')!
    await act(async () => handBtn.click())
    expect(editor.classList.contains('is-hand-mode')).toBe(true)

    const wheelBtn = container.querySelector<HTMLButtonElement>('.canvas-wheel-mode-btn')!
    expect(wheelBtn.textContent).toContain('触控板模式')
    await act(async () => wheelBtn.click())
    expect(wheelBtn.textContent).toContain('鼠标滚轮缩放')
  })
})
