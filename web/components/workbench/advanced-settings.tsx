'use client'

import {
  Check,
  Eraser,
  Focus,
  ImageMinus,
  Palette,
  Plus,
  Scan,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/select'
import type { CommerceTaskType } from '@/lib/contracts'
import { detailModules, productMainModules, retouchOptions, type ModuleMode } from './shared'

const retouchIcons: Record<(typeof retouchOptions)[number][0], LucideIcon> = {
  gloss: Sparkles,
  repair: Eraser,
  clarity: Focus,
  color: Palette,
  perspective: Scan,
  background: ImageMinus,
}

interface AdvancedSettingsProps {
  task: CommerceTaskType
  moduleMode: ModuleMode
  moduleCounts: Record<string, number>
  recreateStrength: 'style' | 'high'
  enhancements: string[]
  onSetModuleMode: (mode: ModuleMode) => void
  onSetModuleCounts: (counts: Record<string, number>) => void
  onSetRecreateStrength: (strength: 'style' | 'high') => void
  onSetEnhancements: (enhancements: string[]) => void
}

export function AdvancedSettings({
  task,
  moduleMode,
  moduleCounts,
  recreateStrength,
  enhancements,
  onSetModuleMode,
  onSetModuleCounts,
  onSetRecreateStrength,
  onSetEnhancements,
}: AdvancedSettingsProps) {
  if (task === 'viral-recreate') {
    return (
      <section className="choice-group" aria-label="复刻程度">
        <span className="choice-label">复刻程度</span>
        <div className="recreate-options">
          <label className={recreateStrength === 'style' ? 'selected' : ''}>
            <input
              type="radio"
              name="recreate-strength"
              checked={recreateStrength === 'style'}
              onChange={() => onSetRecreateStrength('style')}
            />
            <span>
              <strong>参考风格</strong>
              <small>参考整体风格和结构，自动调整色彩和重构场景</small>
            </span>
          </label>
          <label className={recreateStrength === 'high' ? 'selected' : ''}>
            <input
              type="radio"
              name="recreate-strength"
              checked={recreateStrength === 'high'}
              onChange={() => onSetRecreateStrength('high')}
            />
            <span>
              <strong>高度复刻</strong>
              <small>贴近构图、视角和光影，保留商品原图的外观与品牌</small>
            </span>
          </label>
        </div>
      </section>
    )
  }

  if (task === 'product-retouch') {
    return (
      <section className="choice-group retouch-options" aria-labelledby="retouch-options-label">
        <div className="retouch-options-heading">
          <span className="choice-label" id="retouch-options-label">
            快捷优化项
          </span>
          <span className="retouch-options-count" aria-live="polite" aria-atomic="true">
            {enhancements.length ? `已选 ${enhancements.length} 项` : '可多选'}
          </span>
        </div>
        <div className="retouch-options-grid">
          {retouchOptions.map(([value, label]) => {
            const Icon = retouchIcons[value]
            const selected = enhancements.includes(value)
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                className="retouch-option"
                onClick={() =>
                  onSetEnhancements(
                    selected
                      ? enhancements.filter((item) => item !== value)
                      : [...enhancements, value],
                  )
                }
              >
                <span className="retouch-option-icons" aria-hidden="true">
                  <Icon size={18} strokeWidth={1.6} />
                  <span className="retouch-option-check">
                    <Check size={11} strokeWidth={2.5} />
                  </span>
                </span>
                <span className="retouch-option-label">{label}</span>
              </button>
            )
          })}
        </div>
      </section>
    )
  }

  if (task !== 'product-main' && task !== 'detail-page') return null

  const moduleOptions = task === 'product-main' ? productMainModules : detailModules
  const modules = moduleOptions.map(([key, label]) => ({
    key,
    label,
    count: moduleCounts[key] ?? 0,
  }))
  const selected = modules.filter(({ count }) => count > 0)
  const available = modules.filter(({ count }) => count === 0)
  const total = Object.values(moduleCounts).reduce((sum, count) => sum + count, 0)

  return (
    <section className="commerce-modules" aria-label="图种与张数">
      <div className="commerce-modules-head">
        <strong>图种与张数</strong>
        <div className="commerce-module-mode" role="group" aria-label="图片模块模式">
          <button
            type="button"
            aria-pressed={moduleMode === 'smart'}
            onClick={() => onSetModuleMode('smart')}
          >
            智能选择
          </button>
          <button
            type="button"
            aria-pressed={moduleMode === 'custom'}
            onClick={() => onSetModuleMode('custom')}
          >
            自定义
          </button>
        </div>
      </div>
      {moduleMode === 'custom' && (
        <>
          {selected.map(({ key, label, count }) => {
            return (
              <div className="commerce-module-row" key={key}>
                <span>{label}</span>
                <div className="commerce-module-stepper">
                  <button
                    type="button"
                    aria-label={`减少${label}数量`}
                    disabled={count <= 1}
                    onClick={() => onSetModuleCounts({ ...moduleCounts, [key]: count - 1 })}
                  >
                    −
                  </button>
                  <span>{count}</span>
                  <button
                    type="button"
                    aria-label={`增加${label}数量`}
                    disabled={count >= 4 || total >= 16}
                    onClick={() => onSetModuleCounts({ ...moduleCounts, [key]: count + 1 })}
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  className="commerce-module-remove"
                  aria-label={`移除${label}`}
                  onClick={() => {
                    const next = { ...moduleCounts }
                    delete next[key]
                    onSetModuleCounts(next)
                  }}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            )
          })}
          <div className="commerce-module-row">
            <Select
              value=""
              disabled={!available.length || total >= 16}
              onValueChange={(key) => onSetModuleCounts({ ...moduleCounts, [key]: 1 })}
            >
              <SelectTrigger className="commerce-module-add" aria-label="添加图种">
                <Plus size={15} aria-hidden="true" />
                <SelectValue placeholder="添加图种" />
              </SelectTrigger>
              <SelectContent>
                {available.map(({ key, label }) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="commerce-module-total" aria-live="polite">
              {total ? `共 ${total} / 16 张` : '请至少选一种'}
            </span>
          </div>
        </>
      )}
    </section>
  )
}
