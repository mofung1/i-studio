// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { homeComposerStorageKey, readLegacyHomeDraft } from './home-composer'

const draft = {
  prompt: '窗边的玻璃花瓶与雏菊',
  mode: 'img2img' as const,
  endpointId: 'endpoint-1',
  aspectRatio: '3:4',
  resolution: '4K',
}

beforeEach(() => window.sessionStorage.clear())
afterEach(() => {
  window.sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('legacy home composer draft', () => {
  it('retains the saved draft until migration completes', () => {
    window.sessionStorage.setItem(homeComposerStorageKey, JSON.stringify(draft))
    const legacy = readLegacyHomeDraft()
    expect(legacy?.value).toEqual(draft)
    expect(readLegacyHomeDraft()?.value).toEqual(draft)

    legacy?.complete()
    expect(readLegacyHomeDraft()).toBeNull()
  })

  it('ignores malformed or incomplete values', () => {
    window.sessionStorage.setItem(homeComposerStorageKey, '{broken')
    expect(readLegacyHomeDraft()).toBeNull()

    window.sessionStorage.setItem(
      homeComposerStorageKey,
      JSON.stringify({ ...draft, mode: 'video' }),
    )
    expect(readLegacyHomeDraft()).toBeNull()

    window.sessionStorage.setItem(homeComposerStorageKey, JSON.stringify({ prompt: '缺少参数' }))
    expect(readLegacyHomeDraft()).toBeNull()

    window.sessionStorage.setItem(homeComposerStorageKey, JSON.stringify({ ...draft, prompt: '' }))
    expect(readLegacyHomeDraft()).toBeNull()
  })

  it('degrades gracefully when sessionStorage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLegacyHomeDraft()).toBeNull()
  })
})
