'use client'

import { useRef, useState } from 'react'
import { AssetImageCover } from '@/components/asset-image-cover'
import { AuthenticatedImage } from '@/components/authenticated-image'
import { AssetPicker } from '@/components/workbench/asset-picker'
import { isStoredImage } from '@/lib/creation-images'
import { comparisonCandidates, type ComparisonImage } from '@/lib/image-comparison'

const relatedPageSize = 8

function assetId(path?: string) {
  return path?.match(/^\/v1\/assets\/([A-Za-z0-9_-]+)\/content$/)?.[1]
}

function thumbnail(path: string) {
  const id = assetId(path)
  return id ? `/v1/assets/${id}/thumbnail` : path
}

export function ComparisonAssetBrowser({
  anchor,
  side,
  projectId,
  suggestions,
  onSelect,
  onClose,
}: {
  anchor?: ComparisonImage
  side: 'A' | 'B'
  projectId?: string
  suggestions: ComparisonImage[]
  onSelect: (image: ComparisonImage | File) => boolean
  onClose: () => void
}) {
  const [visibleCount, setVisibleCount] = useState(relatedPageSize)
  const applied = useRef(false)
  const opposite = side === 'B' ? 'A' : 'B'
  const oppositeId = assetId(anchor?.path)
  const candidates = comparisonCandidates(suggestions).filter(
    (image) => image.path !== anchor?.path,
  )
  const related = candidates.slice(0, visibleCount)
  const hiddenIds = related.map((image) => assetId(image.path)).filter((id) => id !== undefined)

  return (
    <AssetPicker
      title={`选择对比图片 ${side}`}
      limit={1}
      initialKind="generated"
      initialProjectId={projectId}
      allowAllLibraryImages
      excludedIds={oppositeId ? [oppositeId] : []}
      hiddenIds={hiddenIds}
      onSelect={([image]) => {
        if (!image) return
        if (!isStoredImage(image)) {
          applied.current = onSelect(image)
          return
        }
        const [stored] = comparisonCandidates([
          { path: image.contentPath, label: image.name, width: image.width, height: image.height },
        ])
        if (stored && stored.path !== anchor?.path) {
          applied.current = onSelect(candidates.find((item) => item.path === stored.path) ?? stored)
        }
      }}
      onClose={() => {
        // The picker calls onClose after confirming. Only dismiss the comparison on cancellation.
        if (!applied.current) onClose()
      }}
      suggestions={
        <div className="comparison-choose-layout">
          {anchor && (
            <section className="comparison-anchor" aria-label={`固定图片 ${opposite}`}>
              <div className="comparison-anchor-image">
                <AuthenticatedImage path={anchor.path} alt="" />
              </div>
              <div className="comparison-anchor-copy">
                <span>固定图片 {opposite}</span>
                <strong title={anchor.label}>{anchor.label}</strong>
              </div>
            </section>
          )}
          {related.length > 0 && (
            <section className="comparison-related" aria-label="相关图片">
              <span className="comparison-related-title">相关图片</span>
              <div className="comparison-related-list">
                {related.map((image) => (
                  <div className="comparison-related-card" key={image.path}>
                    <AssetImageCover
                      path={thumbnail(image.path)}
                      alt=""
                      openLabel={`选择对比图片 ${image.label}`}
                      onOpen={() => onSelect(image)}
                    />
                    <strong title={image.label}>{image.label}</strong>
                  </div>
                ))}
                {related.length < candidates.length && (
                  <button
                    type="button"
                    className="library-command"
                    onClick={() => setVisibleCount((count) => count + relatedPageSize)}
                  >
                    更多相关图片
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      }
    />
  )
}
