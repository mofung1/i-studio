import { Box, Check, Copy, Images, Shirt, WandSparkles } from 'lucide-react'
import type { CommerceTaskType } from '@/lib/contracts'
import { commerceTasks } from './shared'

const commerceTaskIcons = {
  'product-main': Box,
  'detail-page': Images,
  'viral-recreate': Copy,
  'product-retouch': WandSparkles,
  'clothing-set': Shirt,
}

const taskDescriptions: Record<CommerceTaskType, string> = {
  'product-main': '白底、场景与细节',
  'detail-page': '卖点、材质与场景',
  'viral-recreate': '参考构图重做',
  'product-retouch': '优化质感与光影',
  'clothing-set': '商品组图与模特图',
}

export function CommerceToolStrip({
  task,
  onChangeTask,
}: {
  task: CommerceTaskType
  onChangeTask?: (task: CommerceTaskType) => void
}) {
  return (
    <nav className="commerce-tool-strip" aria-label="选择电商工具">
      {commerceTasks.map(([id, { title }]) => {
        const Icon = commerceTaskIcons[id]
        return (
          <button
            key={id}
            type="button"
            aria-pressed={task === id}
            disabled={!onChangeTask}
            onClick={() => onChangeTask?.(id)}
          >
            <span className="commerce-tool-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <span>
              <strong>{title}</strong>
              <small>{taskDescriptions[id]}</small>
            </span>
            {task === id && <Check className="commerce-tool-check" size={16} aria-hidden="true" />}
          </button>
        )
      })}
    </nav>
  )
}
