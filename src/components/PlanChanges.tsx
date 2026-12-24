import type { WorkspacePlan } from '../ai/workspaceTools';
import { WorkspaceLayoutPreview } from './WorkspaceLayoutPreview';
import './workspaceAssistant.css';

export function PlanChanges({ plan }: { plan: WorkspacePlan }) {
  return (
    <ol className="workspace-ai-changes">
      {plan.layouts?.map((layout) => (
        <li key={layout.boardId}>
          <WorkspaceLayoutPreview layout={layout} />
        </li>
      ))}
      {plan.changes.map((change, i) => (
        <li key={i} className={change.removes ? 'is-removal' : undefined}>
          {change.before !== null || change.after !== null ? (
            <details open={plan.changes.length === 1}>
              <summary>
                <strong>{change.action}</strong>
                <span>{change.location}</span>
              </summary>
              {change.before !== null && (
                <div className="workspace-ai-diff">
                  <small>原内容</small>
                  <pre>{change.before}</pre>
                </div>
              )}
              {change.after !== null && (
                <div className="workspace-ai-diff">
                  <small>变更后</small>
                  <pre>{change.after}</pre>
                </div>
              )}
            </details>
          ) : (
            <div className="workspace-ai-static">
              <strong>{change.action}</strong>
              <span>{change.location}</span>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
