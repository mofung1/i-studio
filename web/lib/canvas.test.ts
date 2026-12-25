import { describe, expect, it } from 'vitest'

import {
  buildTemplateGraph,
  edgeAllowed,
  exportedImageAssets,
  isReferenceImageNode,
  layoutCanvasGraph,
  newCanvasNode,
  topologicalOrderFrom,
} from './canvas'

describe('canvas workflow helpers', () => {
  it('distinguishes reference image nodes and rejects incoming edges to them', () => {
    const ref = newCanvasNode('image', 0, 0, 'reference')
    const gen = newCanvasNode('image', 400, 0, 'default')
    const text = newCanvasNode('text', 200, 0)

    expect(isReferenceImageNode(ref)).toBe(true)
    expect(isReferenceImageNode(gen)).toBe(false)
    expect(edgeAllowed('image', 'image', false)).toBe(true)
    expect(edgeAllowed('image', 'image', true)).toBe(false)
    expect(edgeAllowed('text', 'image', true)).toBe(false)
    expect(edgeAllowed('image', 'text', false)).toBe(true)
    expect(text.type).toBe('text')
  })

  it('exports input assets from reference nodes and respects pinned subset', () => {
    const ref = newCanvasNode('image', 0, 0, 'reference')
    ref.data = { kind: 'reference', inputAssetIds: ['a1', 'a2'], referenceAssetIds: [] }
    expect(exportedImageAssets(ref)).toEqual(['a1', 'a2'])

    ref.data = { kind: 'reference', inputAssetIds: ['a1', 'a2'], referenceAssetIds: ['a2'] }
    expect(exportedImageAssets(ref)).toEqual(['a2'])
  })

  it('computes topological execution order skipping reference nodes', () => {
    const ref = newCanvasNode('image', 0, 0, 'reference')
    const text = newCanvasNode('text', 300, 0)
    const genA = newCanvasNode('image', 600, 0)
    const genB = newCanvasNode('image', 600, 300)
    const edges = [
      { id: 'e1', source: ref.id, target: text.id },
      { id: 'e2', source: text.id, target: genA.id },
      { id: 'e3', source: text.id, target: genB.id },
    ]
    const order = topologicalOrderFrom([ref, text, genA, genB], edges, [ref.id])
    expect(order).toEqual([text.id, genA.id, genB.id])
  })

  it('arranges connected nodes left-to-right via layoutCanvasGraph', () => {
    const ref = newCanvasNode('image', 900, 500, 'reference')
    const text = newCanvasNode('text', 100, 200)
    const gen = newCanvasNode('image', 50, 50)
    const arranged = layoutCanvasGraph(
      [ref, text, gen],
      [
        { id: 'e1', source: ref.id, target: text.id },
        { id: 'e2', source: text.id, target: gen.id },
      ],
    )
    const byId = new Map(arranged.map((n) => [n.id, n]))
    expect(byId.get(ref.id)!.x).toBeLessThan(byId.get(text.id)!.x)
    expect(byId.get(text.id)!.x).toBeLessThan(byId.get(gen.id)!.x)
  })

  it('builds all workflow starter templates with valid edges and endpoints', () => {
    const endpoints = [{ id: 'ep-1', name: 'Test Model', model: 'gpt-image-2' }]
    for (const id of ['product-fission', 'prompt-batch', 'reverse-recreate'] as const) {
      const graph = buildTemplateGraph(id, endpoints)
      expect(graph.nodes.length).toBeGreaterThanOrEqual(3)
      expect(graph.edges.length).toBeGreaterThanOrEqual(2)
    }
  })
})
