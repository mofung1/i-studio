import { WorkbenchFrame } from '@/components/studio-frame'
import type { CommerceTaskType } from '@/lib/contracts'
import type { WorkbenchMode } from './shared'

export function WorkbenchSkeleton({
  mode = 'general',
  task = 'product-main',
}: {
  mode?: WorkbenchMode
  task?: CommerceTaskType
}) {
  return (
    <WorkbenchFrame
      mode={mode}
      task={task}
      panelOpen
      mobileView={{ view: 'create', resultLabel: mode === 'commerce' ? '效果示例' : '生成结果' }}
    >
      <WorkbenchLoadingPanels />
    </WorkbenchFrame>
  )
}

export function WorkbenchLoadingPanels() {
  return (
    <>
      <aside
        id="creation-settings"
        className="configuration-panel creator-sidebar workbench-panel-loading"
        aria-label="创作设置"
        aria-busy="true"
        tabIndex={-1}
      >
        <div className="configuration-scroll" aria-hidden="true">
          <div className="form-section config-card ws-card">
            <span className="skeleton-line skeleton-line-narrow" />
            <span className="ws-block ws-upload" />
          </div>
          <div className="form-section config-card ws-card">
            <span className="skeleton-line skeleton-line-narrow" />
            <span className="ws-block ws-block-lg" />
          </div>
          <div className="form-section config-card ws-card">
            <span className="skeleton-line skeleton-line-narrow" />
            <span className="ws-block ws-block-sm" />
          </div>
        </div>
        <div className="configuration-footer" aria-hidden="true">
          <span className="skeleton-line skeleton-line-wide" />
          <span className="ws-block ws-button" />
        </div>
      </aside>
      <section
        id="creation-results"
        className="creation-canvas workbench-panel-loading"
        aria-label="生成结果"
        aria-busy="true"
        tabIndex={-1}
      >
        <div className="ws-canvas" aria-hidden="true">
          <span className="ws-block ws-canvas-icon" />
          <span className="skeleton-line ws-canvas-title" />
          <span className="skeleton-line skeleton-line-wide" />
          <span className="ws-block ws-reference" />
        </div>
      </section>
    </>
  )
}
