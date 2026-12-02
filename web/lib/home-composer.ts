interface HomeComposerDraft {
  prompt: string
  mode: 'text' | 'img2img'
  endpointId: string
  aspectRatio: string
  resolution: string
}

export const homeComposerStorageKey = 'istudio-home-composer-draft'

function isDraft(value: unknown): value is HomeComposerDraft {
  if (typeof value !== 'object' || value === null) return false
  const draft = value as Record<string, unknown>
  return (
    typeof draft.prompt === 'string' &&
    (draft.mode === 'text' || draft.mode === 'img2img') &&
    typeof draft.endpointId === 'string' &&
    typeof draft.aspectRatio === 'string' &&
    typeof draft.resolution === 'string'
  )
}

/** Load a draft from the retired home page. Keep it until the workbench has saved it. */
export function readLegacyHomeDraft() {
  try {
    const raw = window.sessionStorage.getItem(homeComposerStorageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isDraft(parsed) || !parsed.prompt.trim()) return null
    return {
      value: parsed,
      complete: () => {
        try {
          if (window.sessionStorage.getItem(homeComposerStorageKey) === raw)
            window.sessionStorage.removeItem(homeComposerStorageKey)
        } catch {
          /* Optional browser storage. */
        }
      },
    }
  } catch {
    return null
  }
}
