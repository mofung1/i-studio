'use client'

import { ChevronDown } from 'lucide-react'
import Image from 'next/image'
import { DropdownMenu } from 'radix-ui'
import { useRef } from 'react'

import type { CreationExample } from '@/lib/creation-examples'

export function DescriptionExamplesMenu({
  examples,
  disabled,
  compact = false,
  onApply,
}: {
  examples: CreationExample[]
  disabled?: boolean
  compact?: boolean
  onApply: (example: CreationExample) => void
}) {
  const applied = useRef(false)

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className={
            compact
              ? 'prompt-mobile-examples-trigger'
              : 'studio-secondary commerce-description-trigger'
          }
          aria-label="填入描述示例"
          disabled={disabled}
        >
          {compact ? '描述示例' : '填入描述示例'}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="creation-description-menu"
          align={compact ? 'start' : 'end'}
          sideOffset={8}
          collisionPadding={12}
          onCloseAutoFocus={(event) => {
            // The workbench moves focus to the editor after an example is applied.
            if (applied.current) event.preventDefault()
            applied.current = false
          }}
        >
          {examples.map((example) => (
            <DropdownMenu.Item
              key={example.title}
              className="creation-description-option"
              disabled={disabled}
              onSelect={() => {
                applied.current = true
                onApply(example)
              }}
            >
              {example.preview && (
                <span className="creation-description-thumbnail">
                  <Image
                    src={example.preview.src}
                    alt=""
                    fill
                    sizes="48px"
                    style={{ objectPosition: example.preview.position }}
                  />
                </span>
              )}
              {example.title}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
