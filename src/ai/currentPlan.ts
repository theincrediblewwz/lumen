import { api, type BoardFile } from '../api';
import { requestEditorFlush, releaseEditorLock, notifyLibraryChanged } from '../sync/events';
import { measureWorkspaceLayout } from './workspaceLayout';
import {
  bindCurrent,
  workspaceApi,
  type BoardRef,
  type Revisions,
  type WorkspacePlan,
  type WorkspaceReceipt,
} from './workspaceTools';

export async function withSavedEditor<T>(run: () => Promise<T>): Promise<T> {
  await requestEditorFlush();
  try {
    return await run();
  } finally {
    await releaseEditorLock().catch(() => {});
  }
}

export async function refreshCurrent(board: BoardRef, scope: string) {
  const refreshed = await notifyLibraryChanged().then(
    () => true,
    () => false,
  );
  const snapshot = await api.boardSnapshot(board.projectId, board.boardId, scope).catch(() => undefined);
  return { snapshot, refreshed: refreshed && !!snapshot };
}

/** A conversation turn owns its observations. Reads and confirmation do not hold the editor lock. */
export class CurrentPlan {
  private revisions: Revisions = {};
  private receipts = new Map<string, string>();
  private invalid = false;
  constructor(
    private target: BoardRef,
    private scope: string,
    private grantRevision: number,
  ) {}
  reset() {
    this.revisions = {};
  }
  async read(board: BoardFile, args: Record<string, unknown>, limit?: number) {
    const query = bindCurrent(args, this.target, !!board.markdownDocument, false);
    const result = await workspaceApi.read(query, this.scope, true, this.target, limit);
    for (const [key, value] of Object.entries(result.revisions)) {
      if (Object.prototype.hasOwnProperty.call(this.revisions, key) && this.revisions[key] !== value) {
        this.invalid = true;
        throw Error('读取期间资料发生变化，请重新发送问题');
      }
      this.revisions[key] = value;
    }
    return JSON.stringify(result.data);
  }

  async propose(options: {
    board: BoardFile;
    args: Record<string, unknown>;
    callId: string;
    signal: AbortSignal;
    active: () => boolean;
    confirm: (plan: WorkspacePlan) => Promise<boolean>;
    applied: (receipt: WorkspaceReceipt, board?: BoardFile) => void;
  }) {
    const { board, args, callId, signal, active, confirm, applied } = options;
    const cached = callId && this.receipts.get(callId);
    if (cached) return cached;
    if (this.invalid || !board._disk_revision) throw Error('请刷新当前白板后重新请求');
    const guard = () => {
      if (signal.aborted || !active()) throw Error('请求已取消或共享已关闭');
    };
    guard();
    const batch = bindCurrent(args, this.target, !!board.markdownDocument, true);
    const grant = { board: this.target, grantRevision: this.grantRevision, expectedRevision: board._disk_revision };
    let draft = await workspaceApi.prepare(batch, this.scope, this.revisions, true, grant);
    try {
      guard();
      if (draft.layoutJobs?.length) {
        const layouts = [];
        for (const job of draft.layoutJobs)
          layouts.push(await measureWorkspaceLayout(job, document.body, this.scope, signal, () => {}));
        guard();
        draft = await workspaceApi.placeLayout(draft.id, this.scope, layouts);
      }
      guard();
      if (!(await confirm(draft))) throw Error('用户取消方案，本轮停止写入');
      guard();
      return await withSavedEditor(async () => {
        guard();
        const receipt = await workspaceApi.apply(draft.id, this.scope, this.target);
        this.reset();
        const { snapshot, refreshed } = await refreshCurrent(this.target, this.scope);
        if (!snapshot) this.invalid = true;
        const output = JSON.stringify({
          applied: true,
          changeCount: receipt.changeCount,
          refreshed,
          ...(snapshot && refreshed ? { nodeCount: snapshot.nodes.length, edgeCount: snapshot.edges.length } : {}),
          message: '本批操作已保存。若还有后续操作，先查询新 ID 和版本。',
        });
        if (callId) this.receipts.set(callId, output);
        applied(receipt, snapshot);
        return output;
      });
    } finally {
      await workspaceApi.discard(draft.id).catch(() => {});
    }
  }
}
