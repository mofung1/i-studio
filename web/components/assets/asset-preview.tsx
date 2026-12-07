'use client'

import { DialogActions } from '@/components/dialog-actions'

import {
  Columns2,
  Download,
  FolderInput,
  Image as ImageIcon,
  Link2,
  Maximize2,
  Pencil,
  ScanText,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { AssetImageCover } from '@/components/asset-image-cover'
import { AuthenticatedImage } from '@/components/authenticated-image'
import { FavoriteStar } from '@/components/favorite-star'
import { SavePersonalPrompt } from '@/components/save-personal-prompt'
import { useDialogFocus } from '@/components/use-dialog-focus'
import {
  historyWorkbenchUrl,
  referenceWorkbenchUrl,
} from '@/components/workbench/use-workbench-handoff'
import { taskModeLabel } from '@/components/workbench/use-task-history'
import { assetTitle, formatLibraryDate, type LibraryAsset } from '@/lib/library'
import layout from './library-layout.module.css'
import styles from './asset-preview.module.css'

export function AssetPreview({
  asset,
  onClose,
  onEdit,
  onZoom,
  onReverse,
  onCompare,
}: {
  asset: LibraryAsset
  onClose: () => void
  onEdit: () => void
  onZoom: () => void
  onReverse: () => void
  onCompare: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useDialogFocus(panel, onClose)
  const reference = referenceWorkbenchUrl(asset.contentPath, 'general', 'product-main')
  return createPortal(
    <div
      className="dialog-backdrop asset-preview-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="asset-preview"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="作品预览"
      >
        <header>
          <strong>{assetTitle(asset)}</strong>
          <div className="asset-preview-header-actions">
            <button type="button" className="asset-preview-compare" onClick={onCompare}>
              <Columns2 size={15} aria-hidden="true" />
              对比
            </button>
            <button aria-label="关闭作品预览" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
        </header>
        <div className="asset-preview-body">
          <div className="asset-preview-image">
            <AuthenticatedImage path={asset.contentPath} alt={assetTitle(asset)} />
            <button className="asset-preview-zoom" onClick={onZoom}>
              <Maximize2 size={16} />
              放大 / 裁剪
            </button>
          </div>
          <aside>
            <p className="library-count">
              {asset.projectName || '未分类'} · {formatLibraryDate(asset.createdAt)}
            </p>
            <dl className="library-parameters">
              <div>
                <dt>尺寸</dt>
                <dd>
                  {asset.width} × {asset.height}
                </dd>
              </div>
              <div>
                <dt>文件</dt>
                <dd>{(asset.sizeBytes / 1024 / 1024).toFixed(2)} MB</dd>
              </div>
              {asset.task && (
                <div>
                  <dt>模型</dt>
                  <dd>{asset.task.input.model}</dd>
                </div>
              )}
            </dl>
            {asset.task && (
              <p className="asset-preview-prompt">
                {asset.task.input.prompt || asset.task.input.requirements || '未填写补充描述'}
              </p>
            )}
            <div className="asset-tags">
              {asset.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
            <DialogActions className="asset-preview-actions">
              {asset.task && (
                <SavePersonalPrompt
                  seed={{
                    title: assetTitle(asset),
                    prompt: asset.task.input.prompt || asset.task.input.requirements || '',
                    source: '生成作品',
                  }}
                />
              )}
              <button className="studio-secondary" onClick={onEdit}>
                <Pencil size={15} />
                编辑名称与标签
              </button>
              <button className="studio-secondary" onClick={onReverse}>
                <ScanText size={15} />
                图片反推
              </button>
              {reference && (
                <Link className="studio-secondary" href={reference}>
                  用作参考图
                </Link>
              )}
              {asset.task && (
                <Link className="studio-primary" href={historyWorkbenchUrl(asset.task)}>
                  继续创作
                </Link>
              )}
            </DialogActions>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function AssetPreviewPanel({
  asset,
  title,
  loading,
  busy,
  onPreview,
  onEdit,
  onCompare,
  onZoom,
  onMove,
  onFavorite,
  onDownload,
  onTag,
}: {
  asset?: LibraryAsset
  title: string
  loading: boolean
  busy: boolean
  onPreview: (asset: LibraryAsset) => void
  onEdit: (asset: LibraryAsset) => void
  onCompare: (asset: LibraryAsset) => void
  onZoom: (asset: LibraryAsset) => void
  onMove: (asset: LibraryAsset) => void
  onFavorite: (asset: LibraryAsset) => void
  onDownload: (asset: LibraryAsset) => void
  onTag: (tag: string) => void
}) {
  const reference = asset && referenceWorkbenchUrl(asset.contentPath, 'general', 'product-main')
  return (
    <aside className={layout.panel} aria-labelledby="asset-preview-heading" aria-busy={loading}>
      <div className={layout.panelHead}>
        <h2 className={layout.heading} id="asset-preview-heading">
          <span className={layout.headingIcon}>
            <ImageIcon size={15} aria-hidden="true" />
          </span>
          {title}
        </h2>
        {asset && !loading && (
          <button
            type="button"
            className="studio-secondary"
            aria-pressed={asset.favorite}
            disabled={busy}
            onClick={() => onFavorite(asset)}
          >
            <FavoriteStar active={asset.favorite} />
            {asset.favorite ? '已收藏' : '收藏'}
          </button>
        )}
      </div>
      {asset && !loading ? (
        <>
          <div
            key={asset.id}
            className={`${layout.scroll} ${layout.detail} ${styles.libraryDetails}`}
            role="region"
            aria-label="图片和信息"
            tabIndex={0}
          >
            <div className={styles.artwork}>
              <AuthenticatedImage path={asset.contentPath} alt={assetTitle(asset)} />
              <button type="button" className={styles.zoomButton} onClick={() => onZoom(asset)}>
                <Maximize2 size={14} aria-hidden="true" />
                放大 / 裁剪
              </button>
            </div>
            <h3 className={styles.title}>{assetTitle(asset)}</h3>
            <dl className="library-parameters">
              <div>
                <dt>生成工具</dt>
                <dd>{asset.task ? taskModeLabel(asset.task.input) : '上传素材'}</dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatLibraryDate(asset.createdAt)}</dd>
              </div>
              <div>
                <dt>项目</dt>
                <dd>{asset.projectName || '未分类'}</dd>
              </div>
              <div>
                <dt>标签</dt>
                <dd className="asset-tags">
                  {asset.tags.length
                    ? asset.tags.map((tag) => (
                        <button type="button" key={tag} onClick={() => onTag(tag)}>
                          {tag}
                        </button>
                      ))
                    : '—'}
                </dd>
              </div>
            </dl>
            <div className={layout.actions}>
              <button
                type="button"
                className="studio-secondary"
                disabled={busy}
                onClick={() => onMove(asset)}
              >
                <FolderInput size={15} aria-hidden="true" />
                移至项目
              </button>
              {reference && (
                <Link className="studio-secondary" href={reference}>
                  <Link2 size={15} aria-hidden="true" />
                  用作参考图
                </Link>
              )}
              <button
                type="button"
                className="studio-secondary"
                disabled={busy}
                onClick={() => onEdit(asset)}
              >
                <Pencil size={15} aria-hidden="true" />
                编辑名称与标签
              </button>
              <button type="button" className="studio-secondary" onClick={() => onCompare(asset)}>
                <Columns2 size={15} aria-hidden="true" />
                对比
              </button>
              <button
                type="button"
                className="studio-secondary"
                aria-haspopup="dialog"
                onClick={() => onPreview(asset)}
              >
                查看完整预览
              </button>
            </div>
          </div>
          <div className={layout.actions}>
            {asset.task && (
              <Link className="studio-secondary" href={historyWorkbenchUrl(asset.task)}>
                继续创作
              </Link>
            )}
            <button
              type="button"
              className={`studio-primary ${layout.primaryAction}`}
              disabled={busy}
              onClick={() => onDownload(asset)}
            >
              <Download size={15} aria-hidden="true" />
              下载原图
            </button>
          </div>
        </>
      ) : (
        <div className={layout.empty}>
          <ImageIcon size={24} aria-hidden="true" />
          <p>{loading ? '正在读取图片…' : '暂无可预览的图片'}</p>
        </div>
      )}
    </aside>
  )
}

export function BatchAssetPreview({
  assets,
  onPreview,
}: {
  assets: LibraryAsset[]
  onPreview: (asset: LibraryAsset) => void
}) {
  const [first, ...otherAssets] = assets
  return (
    <aside className={layout.panel} aria-labelledby="batch-preview-heading">
      <div className={layout.panelHead}>
        <h2 className={layout.heading} id="batch-preview-heading">
          <span className={layout.headingIcon}>
            <ImageIcon size={15} aria-hidden="true" />
          </span>
          已选作品
        </h2>
        <span className="library-count">{assets.length} 张</span>
      </div>
      {first ? (
        <div
          className={`${layout.scroll} ${layout.detail}`}
          role="region"
          aria-label="已选作品预览"
          tabIndex={0}
        >
          <div className={styles.artwork}>
            <AuthenticatedImage key={first.id} path={first.contentPath} alt={assetTitle(first)} />
            <button
              type="button"
              className={styles.zoomButton}
              aria-haspopup="dialog"
              onClick={() => onPreview(first)}
            >
              <Maximize2 size={14} aria-hidden="true" />
              查看完整预览
            </button>
          </div>
          <strong className={styles.title}>{assetTitle(first)}</strong>
          {otherAssets.length > 0 && (
            <div className={styles.batchThumbnails}>
              {otherAssets.slice(0, 3).map((asset) => (
                <AssetImageCover
                  key={asset.id}
                  path={asset.thumbnailPath}
                  alt={assetTitle(asset)}
                  openLabel={`预览 ${assetTitle(asset)}`}
                  onOpen={() => onPreview(asset)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className={layout.empty}>
          <ImageIcon size={24} aria-hidden="true" />
          <p>选择要整理或下载的图片。</p>
        </div>
      )}
    </aside>
  )
}
