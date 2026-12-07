'use client'

import { Ellipsis, Trash2 } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import type { DraftStatus } from './use-creation-draft'
import styles from './creation-draft-status.module.css'

export function CreationDraftStatus({
  status,
  error,
  onRetry,
  onClear,
  disabled = false,
}: {
  status: DraftStatus
  error: string
  onRetry: () => Promise<void>
  onClear: () => Promise<void>
  disabled?: boolean
}) {
  const [confirming, setConfirming] = useState(false)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const confirmAfterClose = useRef(false)

  return (
    <>
      <span
        className={`library-count ${status === 'error' ? styles.error : styles.status}`}
        data-draft-status={status}
        role="status"
        title={error || '文字、参数和素材仅保存在当前浏览器'}
      >
        {status === 'loading'
          ? '恢复草稿中…'
          : status === 'saving'
            ? '保存草稿中…'
            : status === 'error'
              ? error
              : '草稿已保存到本机'}
      </span>
      {status === 'error' && (
        <button
          type="button"
          className="studio-secondary"
          onClick={() => void onRetry().catch(() => {})}
        >
          重试保存
        </button>
      )}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button
            ref={menuTrigger}
            type="button"
            className={`studio-secondary ${styles.trigger}`}
            aria-label="更多草稿操作"
            title="更多草稿操作"
            disabled={disabled || status === 'loading'}
          >
            <Ellipsis size={17} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className={styles.menu}
            align="end"
            sideOffset={6}
            collisionPadding={12}
            onCloseAutoFocus={(event) => {
              if (!confirmAfterClose.current) return
              event.preventDefault()
              confirmAfterClose.current = false
              // Let the confirmation dialog capture the menu trigger as its return target.
              menuTrigger.current?.focus({ preventScroll: true })
              setConfirming(true)
            }}
          >
            <DropdownMenu.Item
              className={styles.clear}
              onSelect={() => {
                confirmAfterClose.current = true
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              清空草稿
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {confirming && (
        <ConfirmDialog
          title="清空当前草稿？"
          description="当前工具的描述、参数与素材选择将重置，已生成的作品不会删除。"
          confirmLabel="清空草稿"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void onClear().catch(() => {})
          }}
        />
      )}
    </>
  )
}
