import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { ProjectLayout, ProjectLayoutSnapshot, ProjectRelation, RelationBend } from './projectCanvas/layout';
import type { CoverStore, CoverTarget } from './projectCanvas/covers';
import type { TagDefinition, TagTarget } from './projectCanvas/tags';
import type { MarkdownDocument, MarkdownPatch } from './documents/structure';

/* ── 与 src-tauri/src/storage.rs 的数据模型一一对应 ── */

export type AppConfig = { storage_root: string | null };

export type ProjectMeta = {
  id: string;
  name: string;
  created_at: string;
};

export type BoardMeta = {
  id: string;
  name: string;
  updated_at: string;
  kind?: 'markdown';
};

export type Viewport = { x: number; y: number; zoom: number };

export type DocRef = {
  path: string; // 相对白板文件夹
  title: string;
  bytes?: number | null;
  imageDisplay?: import('./canvas/imageSizing').ImageDisplay;
};

export type BoardNode = {
  id: string;
  title: string;
  summary?: string | null;
  x: number;
  y: number;
  w: number;
  h?: number;
  sticker?: boolean;
  imageAspect?: number;
  flowOwnerId?: string;
  flow?: { nodeIds: string[] };
  check?: boolean;
  done?: boolean;
  deviceDocs?:Record<string,string>;
  reminder?:Record<string,unknown>;
  pocketLook?:Record<string,unknown>; pocketLookRev?:number;
  pocketState?: { check:boolean; done:boolean; checklist:import('./components/Checklist').ListData | null };
  pocketId?:string; pocketText?:string; pocketRev?:number;
  pocketPhoto?:string; pocketSticker?:boolean;
  marks?: import('./components/Ink').Mark[];
  checklist?: import('./components/Checklist').ListData;
  heatLabel?: import('./canvas/presentation').HeatLabel;
  appearance?: import('./canvas/nodeAppearance').NodeAppearance;
  color?: string | null;
  docs: DocRef[];
  created_at: string;
  updated_at: string;
};

export type BoardEdge = {
  id: string;
  from: string;
  to: string;
  origin?: {key:string;y:number};
  directed: boolean;
  label?: string | null;
  route?: { kind: 'straight' | 'bent'; control?: { x: number; y: number } };
  created_at: string;
};

export type BoardFile = {
  pocketId?:string; pocketName?:string; pocketRev?:number;
  _disk_revision?: string;
  _sync_content_policy?: { mode: string; allowOutsideKnowledge: boolean };
  version: number;
  id: string;
  name: string;
  projectId: string;
  created_at: string;
  updated_at: string;
  viewport: Viewport;
  nodes: BoardNode[];
  edges: BoardEdge[];
  appearance?: import('./canvas/presentation').BoardAppearance;
  markdownDocument?: MarkdownDocument;
  markdownBridgeTransferId?: string;
};

export type MarkdownBridgeTarget = { projectId: string; boardId: string; scope: string };
export type MarkdownBridgeIncoming = { target: MarkdownBridgeTarget; name: string; reviewId?: string };
export type MarkdownBridgeReview = { id: string; current: string; text: string; conflict: boolean };
export type MarkdownBridgeComparison = { transferId: string; returnId: string; comparisonUrl: string; openedInDesktop: boolean };
export type MarkdownBridgeStatus = { linked: boolean; pending: boolean; comparison: MarkdownBridgeComparison | null };
type MarkdownBridgeCheck = { online: boolean; message: string; listenerPort: number | null; listenerProblem: string | null };

const boardRevisions = new Map<string, string>();
const boardLabels = new Map<string, string>();
export const BOARD_LABELS_CHANGED = 'lumen://board-labels-changed';
const labelSignature = (board: BoardFile) => JSON.stringify(board.nodes.map(node => [node.id, node.title]));
/** Only adopt a revision returned atomically with that exact board snapshot. */
export function rememberBoardRevision(board:BoardFile):void { if(board._disk_revision)boardRevisions.set(board.id,board._disk_revision); }
const chatRevisions = new Map<string,string>();
let chatQueue:Promise<unknown>=Promise.resolve();
let saveQueue: Promise<unknown> = Promise.resolve();
const boardSnapshot = (projectId: string, boardId: string, expectedScope?: string) =>
  invoke<BoardFile>('board_load', { projectId, boardId, expectedScope });
async function loadBoard(projectId: string, boardId: string): Promise<BoardFile> {
  const board = await boardSnapshot(projectId, boardId);
  if (board._disk_revision) boardRevisions.set(boardId, board._disk_revision);
  boardLabels.set(boardId, labelSignature(board));
  return board;
}
function saveBoard(board: BoardFile): Promise<void> {
  const save = saveQueue.then(async () => {
    const expectedRevision = boardRevisions.get(board.id) ?? board._disk_revision ?? '';
    const revision = await invoke<string>('board_save', { board, expectedRevision });
    boardRevisions.set(board.id, revision);
    const labels = labelSignature(board);
    if (boardLabels.get(board.id) !== labels) {
      boardLabels.set(board.id, labels);
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        void import('@tauri-apps/api/event').then(({ emit }) => emit(BOARD_LABELS_CHANGED, { projectId: board.projectId, boardId: board.id })).catch(() => {});
      }
    }
  });
  saveQueue = save.catch(() => {});
  return save;
}

export type AppInfo = {
  name: string;
  version: string;
  platform: string;
  preview_data_dir?: string | null;
  mac_titlebar_height?: number | null;
};

/** 打开系统目录选择框（tauri-plugin-dialog） */
export async function pickStorageDir(): Promise<string | null> {
  const picked = await open({ directory: true, multiple: false, title: '选择白板存储目录' });
  return typeof picked === 'string' ? picked : null;
}

export const api = {
  appInfo: () => invoke<AppInfo>('get_app_info'),

  /** macOS：给当前窗口应用原生材质 + 圆角（无边框窗口自绘圆角用）。非 macOS 空操作。 */
  applyWindowCorners: () => invoke<void>('apply_window_corners'),

  configGet: () => invoke<AppConfig>('config_get'),
  configSetRoot: (root: string) => invoke<AppConfig>('config_set_storage_root', { root }),

  projectsList: () => invoke<ProjectMeta[]>('projects_list'),
  projectCreate: (name: string, parentId: string | null = null, expectedScope?: string) =>
    invoke<ProjectMeta>('project_create', { name, parentId, expectedScope }),
  projectDelete: (id: string) => invoke<void>('project_delete', { id }),
  projectRename: (id: string, name: string) =>
    invoke<ProjectMeta>('project_rename', { id, name }),
  projectCanvasRead: (includeBoardIds = false) => invoke<ProjectLayoutSnapshot>('project_canvas_read', { includeBoardIds }),
  projectCanvasPlace: (kind: 'project' | 'board', id: string, projectId: string | null, position: { x: number; y: number }, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_place', { kind, id, projectId, position, expectedScope }),
  projectCanvasPin: (kind: 'project' | 'board', id: string, projectId: string | null, pinned: boolean, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_pin', { kind, id, projectId, pinned, expectedScope }),
  projectCanvasMove: (id: string, expectedParentId: string | null, parentId: string | null, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_move', { id, expectedParentId, parentId, expectedScope }),
  projectCanvasRelate: (projectId: string | null, relation: ProjectRelation, present: boolean, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_relate', { projectId, from: relation.from, to: relation.to, present, expectedScope }),
  projectCanvasLabel: (projectId: string | null, relation: ProjectRelation, label: string, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_label', { projectId, from: relation.from, to: relation.to, label, expectedScope }),
  projectCanvasBend: (projectId: string | null, relation: ProjectRelation, bend: RelationBend | null, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_bend', { projectId, from: relation.from, to: relation.to, bend, expectedScope }),
  projectCanvasTags: (target: TagTarget, assigned: string[], newTags: Record<string, TagDefinition>, expectedScope: string) =>
    invoke<ProjectLayout>('project_canvas_tags', { target, assigned, newTags, expectedScope }),
  projectCanvasCover: (target: CoverTarget, coverId: string | null, expectedCoverId: string | null, expectedScope: string) =>
    invoke<CoverStore>('project_canvas_cover', { target, coverId, expectedCoverId, expectedScope }),

  boardsList: (projectId: string) => invoke<BoardMeta[]>('boards_list', { projectId }),
  boardCreate: (projectId: string, name: string) =>
    invoke<BoardMeta>('board_create', { projectId, name }),
  boardLoad: loadBoard,
  boardSnapshot,
  boardSave: saveBoard,
  boardDelete: (projectId: string, boardId: string) =>
    invoke<void>('board_delete', { projectId, boardId }),
  boardRename: (projectId: string, boardId: string, name: string) =>
    invoke<BoardFile>('board_rename', { projectId, boardId, name }).then(board => { rememberBoardRevision(board); return board; }),
  markdownBoardImport: (projectId: string | null, srcPath: string, expectedScope: string) =>
    invoke<BoardFile>('markdown_board_import', { projectId, srcPath, expectedScope }).then(board => { rememberBoardRevision(board); return board; }),
  markdownBoardEdit: (projectId: string, boardId: string, expectedScope: string, expectedRevision: string, edit: MarkdownPatch) =>
    invoke<string>('markdown_board_edit', { projectId, boardId, expectedScope, expectedRevision, edit }),
  markdownBoardExport: (projectId: string, boardId: string, destination: string, expectedScope: string) =>
    invoke<void>('markdown_board_export', { projectId, boardId, destination, expectedScope }),
  markdownBridgeCheck: (target?: MarkdownBridgeTarget) =>
    invoke<MarkdownBridgeCheck>('markdown_bridge_check', { target: target ?? null }),
  markdownBridgeInbox: (expectedScope: string) =>
    invoke<MarkdownBridgeIncoming[]>('markdown_bridge_inbox', { expectedScope }),
  markdownBridgeStatus: (target: MarkdownBridgeTarget) =>
    invoke<MarkdownBridgeStatus>('markdown_bridge_status', { target }),
  markdownBridgeSend: (target: MarkdownBridgeTarget) =>
    invoke<void>('markdown_bridge_send', { target }),
  markdownBridgeReview: (target: MarkdownBridgeTarget, reviewId?: string) =>
    invoke<MarkdownBridgeReview | null>('markdown_bridge_review', { target, reviewId: reviewId ?? null }),
  markdownBridgeApplyReview: (target: MarkdownBridgeTarget, reviewId: string, expectedRevision: string) =>
    invoke<string>('markdown_bridge_apply_review', { target, reviewId, expectedRevision }),
  markdownBridgeIgnoreReview: (target: MarkdownBridgeTarget, reviewId: string) =>
    invoke<void>('markdown_bridge_ignore_review', { target, reviewId }),
  markdownBridgeReturn: (target: MarkdownBridgeTarget, retry: boolean) =>
    invoke<MarkdownBridgeComparison>('markdown_bridge_return', { target, retry }),
  markdownBridgeOpenComparison: (target: MarkdownBridgeTarget) =>
    invoke<void>('markdown_bridge_open_comparison', { target }),

  /* ── 文档（M4） ── */
  docsList: (projectId: string, boardId: string) =>
    invoke<DocRef[]>('docs_list', { projectId, boardId }),
  docImport: (projectId: string, boardId: string, srcPath: string) =>
    invoke<DocRef>('doc_import', { projectId, boardId, srcPath }),
  docWrite: (projectId: string, boardId: string, title: string, content: string) =>
    invoke<DocRef>('doc_write', { projectId, boardId, title, content }),
  docRead: (projectId: string, boardId: string, path: string, expectedScope?:string) =>
    invoke<string>('doc_read', { projectId, boardId, path, expectedScope }),
  docDelete: (projectId: string, boardId: string, path: string) =>
    invoke<void>('doc_delete', { projectId, boardId, path }),

  /** 用系统默认程序打开文档（如 PDF）——O-4：点击 PDF = 交系统程序打开 */
  docOpenExternal: (projectId: string, boardId: string, path: string,expectedScope?:string) =>
    invoke<void>('open_doc_external', { projectId, boardId, path,expectedScope }),

  /* ── AI 对话历史持久化（M5，存白板 chats.json） ── */
  chatsReadSnapshot:(projectId:string,boardId:string,expectedScope?:string)=>invoke<{content:string;revision:string;scope:string}>('chats_read',{projectId,boardId,expectedScope}).then(result=>{chatRevisions.set(boardId,result.revision);return result;}),
  chatsRead: (projectId: string, boardId: string,expectedScope?:string) =>
    invoke<{content:string;revision:string}>('chats_read', { projectId, boardId,expectedScope }).then(result=>{chatRevisions.set(boardId,result.revision);return result.content;}),
  chatsWrite: (projectId: string, boardId: string, content: string):Promise<void> => {
    const save=chatQueue.then(async()=>{const revision=await invoke<string>('chats_write',{projectId,boardId,content,expectedRevision:chatRevisions.get(boardId)??''});chatRevisions.set(boardId,revision);});
    chatQueue=save.catch(()=>{});return save;
  },

  /* ── Native credential storage: explicit backend, no plaintext disk writes ── */
  secretSet: (account: string, secret: string, storage: 'system' | 'local' = 'system') =>
    invoke<void>('secret_set', { account, secret, storage }),
  secretGet: (account: string, storage: 'system' | 'local' = 'system') => invoke<string | null>('secret_get', { account, storage }),
  secretDelete: (account: string, storage: 'system' | 'local' = 'system') => invoke<void>('secret_delete', { account, storage }),
  secretHas: (account: string, storage: 'system' | 'local' = 'system') => invoke<boolean>('secret_has', { account, storage }),

  /* ── 全局搜索（M6-6，跨白板全文检索） ── */
  searchAll: (query: string) => invoke<SearchHit[]>('search_all', { query }),

  /* ── 导出（M6-7，写入白板 exports/ 目录，返回绝对路径） ── */
  exportText: (projectId: string, boardId: string, filename: string, content: string) =>
    invoke<string>('export_text', { projectId, boardId, filename, content }),
  exportBinary: (projectId: string, boardId: string, filename: string, b64: string) =>
    invoke<string>('export_binary', { projectId, boardId, filename, b64 }),

  /* ── 快照与恢复（M6-8，白板 .snapshots/，保留最近 20 份） ── */
  snapshotList: (projectId: string, boardId: string) =>
    invoke<SnapshotMeta[]>('snapshot_list', { projectId, boardId }),
  snapshotCreate: (projectId: string, boardId: string, backup = false) =>
    invoke<string | null>('snapshot_create', { projectId, boardId, backup }),
  snapshotRestore: (projectId: string, boardId: string, file: string) =>
    invoke<BoardFile>('snapshot_restore', { projectId, boardId, file }).then(()=>loadBoard(projectId,boardId)),
  snapshotDelete: (projectId: string, boardId: string, file: string) =>
    invoke<void>('snapshot_delete', { projectId, boardId, file }),
};

/** 白板快照元信息（与 Rust storage::SnapshotMeta 对应） */
export type SnapshotMeta = {
  file: string;
  created_at: string;
  nodes: number;
  edges: number;
  bytes: number;
  auto_backup: boolean;
};

/** 全局搜索命中项（与 Rust storage::SearchHit 对应） */
export type SearchHit = {
  projectId: string;
  projectName: string;
  boardId: string;
  boardName: string;
  kind: 'node_title' | 'node_summary' | 'doc_title' | 'doc_content';
  nodeId: string | null;
  docPath: string | null;
  title: string;
  snippet: string;
};

/** 打开系统文件选择框，返回选中的 .md 文件绝对路径（可多选）。 */
export async function pickMarkdownFiles(): Promise<string[]> {
  const picked = await open({
    multiple: true,
    title: '选择节点文档',
    filters: [{ name: 'Markdown、PDF、图片与图文 ZIP', extensions: ['md','markdown','pdf','zip','png','jpg','jpeg','gif','webp'] }],
  });
  if (picked == null) return [];
  return Array.isArray(picked) ? picked : [picked];
}
