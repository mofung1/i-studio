'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import { platformOptions } from './shared'

export function ProductPlatformSelector({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="settings-field">
      <span>目标平台</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label="目标平台">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {platformOptions.map(([id, label]) => (
            <SelectItem key={id} value={id}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}
