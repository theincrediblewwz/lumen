/**
 * 树状自动布局（M6-4）：只重排节点坐标，**不改任何结构**（节点/连线本身不变）。
 *
 * 思路（分层 tidy-tree，稳健处理森林 / 环 / 多父 / 孤立节点）：
 *  1) 由连线构建父子关系：有向边 from→to 视为父→子；无向边两向都可作为树边，
 *     以 BFS 首次访问确定归属，避免歧义。
 *  2) 根 = 没有入边的节点（森林可有多个根）；再补上环/孤立里未被访问到的节点作根。
 *  3) BFS 定层：根在第 0 层，子节点逐层加深 → 决定“行”（y）。
 *  4) x 用子树排布：叶子按顺序占位，父节点居中于其子节点之上 → 显著减少连线交叉。
 *  5) 层与层之间按各行最大节点高度留白；同层节点按宽度 + 间距排开，绝不重叠。
 *
 * 返回新的 {id -> {x,y}}，调用方据此更新节点位置（会进历史，可撤销）。
 */

import { edgeCaptionWidth, edgeLabelLines } from './edgeRouting';

export interface LayoutNode {
  id: string;
  w: number;
  /** 估算高度（节点是 DOM 自适应高度，这里给个名义值用于分层留白） */
  h?: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  directed: boolean;
  label?:string|null;
}

export interface LayoutOptions {
  /** 同层相邻节点的水平间距 */
  hGap?: number;
  /** 相邻层的垂直间距 */
  vGap?: number;
  treeGap?:number;
  /** 名义节点高度（无法测量 DOM 时的兜底） */
  nodeH?: number;
  /** 布局原点（通常是当前视图左上或原坐标包围盒左上） */
  originX?: number;
  originY?: number;
}

export type LayoutDirection = 'auto' | 'down' | 'right';
export type LayoutSpacing = 'compact' | 'balanced' | 'airy';
export const MAX_ARRANGEMENT_NODES = 512;
export const LAYOUT_SPACING: Record<LayoutSpacing, { hGap: number; vGap: number; treeGap: number }> = {
  compact: { hGap: 44, vGap: 76, treeGap: 128 },
  balanced: { hGap: 72, vGap: 110, treeGap: 240 },
  airy: { hGap: 128, vGap: 176, treeGap: 320 },
};

export interface Pos {
  x: number;
  y: number;
}

const DEFAULTS = {
  hGap: 72,
  vGap: 110,
  treeGap:240,
  nodeH: 72,
  originX: 120,
  originY: 120,
};

function layoutForest(nodes: LayoutNode[], edges: LayoutEdge[], explicitRoots: readonly string[] = []) {
  // 1) 邻接：children[parent] = [child...]；记录入度（仅统计能连到已知节点的边）
  const children = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    children.set(n.id, []);
    inDeg.set(n.id, 0);
  }
  // 有向边优先建立父子；无向边先存起来，BFS 时按需使用
  const undirected: Array<[string, string]> = [];
  for (const e of edges) {
    if (!children.has(e.from) || !children.has(e.to) || e.from === e.to) continue;
    if (e.directed) {
      children.get(e.from)!.push(e.to);
      inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    } else {
      undirected.push([e.from, e.to]);
    }
  }

  // 无向邻接表（供 BFS 补充树边）
  const uAdj = new Map<string, string[]>();
  for (const n of nodes) uAdj.set(n.id, []);
  for (const [a, b] of undirected) {
    uAdj.get(a)!.push(b);
    uAdj.get(b)!.push(a);
  }

  // 2) 选根：入度为 0 的优先；保持输入顺序稳定
  const roots: string[] = [];
  for (const n of nodes) {
    if ((inDeg.get(n.id) ?? 0) === 0) roots.push(n.id);
  }
  // 若全是环导致无入度 0 节点，用第一个节点兜底

  // 3) BFS 定层 + 补无向树边；visited 防环与多父重复
  const depth = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const visited = new Set<string>();
  const orderedChildren = new Map<string, string[]>(); // 实际用于布局的子树
  for (const n of nodes) orderedChildren.set(n.id, []);

  const claimRoots = (candidates: readonly string[]) => {
    const queue: string[] = [];
    for (const id of candidates) {
      if (visited.has(id) || !children.has(id)) continue;
      visited.add(id);
      depth.set(id, 0);
      parent.set(id, null);
      queue.push(id);
    }
    for(let head=0;head<queue.length;head++) {
      const cur = queue[head];
      const d = depth.get(cur)!;
      // 先走有向子节点，再走无向邻居（首次访问才纳入树）
      const next = [...children.get(cur)!, ...uAdj.get(cur)!];
      for (const nxt of next) {
        if (visited.has(nxt)) continue;
        visited.add(nxt);
        depth.set(nxt, d + 1);
        parent.set(nxt, cur);
        orderedChildren.get(cur)!.push(nxt);
        queue.push(nxt);
      }
    }
  };

  // Explicitly selected branches keep their own roots even when cross-links join them.
  claimRoots(explicitRoots);
  // 先从有向根（入度 0）出发，无向邻居会在各自 BFS 中被认领，不会重复成根
  for (const r of roots) claimRoots([r]);
  // 补齐仍未访问的节点（纯环 / 独立子图 / 孤立点），按输入顺序各自成根
  for (const nd of nodes) claimRoots([nd.id]);
  const rootsInOrder = [...new Set([...explicitRoots, ...nodes.map(n => n.id)])].filter(id => parent.get(id) === null);
  return { depth, orderedChildren, rootsInOrder };
}

// Leave breathing room on both sides of a caption, including the arrowhead.
function captionGap(label: string, horizontal: boolean) {
  return horizontal ? edgeCaptionWidth(label) + 40 : edgeLabelLines(label).length * 16 + 44;
}

/** 计算固定方向的分层树布局。 */
export function computeTreeLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options: LayoutOptions & { transposed?: boolean } = {},
): Map<string, Pos> {
  const opt = { ...DEFAULTS, ...options };
  const result = new Map<string, Pos>();
  if (!nodes.length) return result;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const { depth, orderedChildren, rootsInOrder } = layoutForest(nodes, edges);

  // 4) x 用子树排布：后序遍历，叶子顺序占位，父节点居中于子节点
  //    先按层最大高度算各层 y。
  let maxDepth=0;for(const value of depth.values())maxDepth=Math.max(maxDepth,value);
  const layerH: number[] = new Array(maxDepth + 1).fill(0);
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    const h = n.h ?? opt.nodeH;
    if (h > layerH[d]) layerH[d] = h;
  }
  const layerGap: number[] = new Array(maxDepth + 1).fill(opt.vGap);
  for (const edge of edges) {
    if (!edge.label) continue;
    const a = depth.get(edge.from), b = depth.get(edge.to);
    if (a === undefined || b === undefined || Math.abs(a - b) !== 1) continue;
    const d = Math.min(a, b);
    layerGap[d] = Math.max(layerGap[d], captionGap(edge.label, !!options.transposed));
  }
  const layerY: number[] = [];
  const channels=new Array(maxDepth+1).fill(0);
  for(const edge of edges)if(edge.from!==edge.to&&depth.has(edge.from)&&depth.get(edge.from)===depth.get(edge.to)){const d=depth.get(edge.from)!;channels[d]+=Math.max(28,(Math.ceil(Array.from(edge.label??'').length/22)||1)*16+12);}
  let accY = opt.originY;
  for (let d = 0; d <= maxDepth; d++) {
    accY+=channels[d]?channels[d]+36:0;layerY[d] = accY;
    accY += (layerH[d] || opt.nodeH) + layerGap[d];
  }

  // 后序分配 x：用一个游标记录当前叶子推进到的 x
  let cursorX = opt.originX;
  const xById = new Map<string, number>();

  // xById 统一存“节点中心 x”，避免叶子(左边缘)与父(中心)语义混用导致错位。
  const widths=new Map<string,number>();const order:string[]=[];const stack=rootsInOrder.slice();
  while(stack.length){const id=stack.pop()!;order.push(id);for(const child of orderedChildren.get(id)!)stack.push(child);}
  for(let i=order.length-1;i>=0;i--){const id=order[i],kids=orderedChildren.get(id)!;let childrenWidth=0;for(const child of kids)childrenWidth+=widths.get(child)!;widths.set(id,Math.max(byId.get(id)!.w,childrenWidth+Math.max(0,kids.length-1)*opt.hGap));}
  const assignX=(root:string)=>{const pending=[{id:root,left:cursorX}];while(pending.length){const {id,left}=pending.pop()!,width=widths.get(id)!,kids=orderedChildren.get(id)!;xById.set(id,left+width/2);let total=0;for(const child of kids)total+=widths.get(child)!;total+=Math.max(0,kids.length-1)*opt.hGap;let next=left+(width-total)/2;for(const child of kids){pending.push({id:child,left:next});next+=widths.get(child)!+opt.hGap;}}cursorX+=widths.get(root)!+opt.treeGap;};

  // 按根的发现顺序布局各棵树，森林横向依次排开（cursorX 天然递增）
  for (const r of rootsInOrder) assignX(r);

  // 5) 汇总坐标：xById 为中心，转成左上角坐标（与 BoardNode.x 语义一致：左上）
  for (const n of nodes) {
    const cx = xById.get(n.id) ?? opt.originX + n.w / 2;
    const d = depth.get(n.id) ?? 0;
    result.set(n.id, {
      x: Math.round(cx - n.w / 2),
      y: Math.round(layerY[d] ?? opt.originY),
    });
  }
  return result;
}

type Shape = { id: string; w: number; h: number; root: Pos; children: Placement[] };
type Placement = Pos & { shape: Shape };

/** Pack measured subtrees as blocks and choose the layout that fits at the largest zoom. */
export function computeAdaptiveTreeLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options: LayoutOptions & { aspectRatio?: number; rootIds?: readonly string[]; direction?: LayoutDirection; stackRoots?: boolean } = {},
): Map<string, Pos> {
  const { hGap, vGap, treeGap, nodeH, originX, originY } = { ...DEFAULTS, ...options };
  const aspect = Math.max(.8, Math.min(2.4, options.aspectRatio || 1.6));
  const extent = (w: number, h: number) => Math.max(w / aspect, h);
  const { orderedChildren, rootsInOrder } = layoutForest(nodes, edges, options.rootIds);
  const sizes = new Map(nodes.map(node => [node.id, node]));
  const order = rootsInOrder.slice();
  for (let i = 0; i < order.length; i++) {
    for (const id of orderedChildren.get(order[i])!) order.push(id);
  }
  const parent = new Map<string, string>();
  for (const [from, children] of orderedChildren) for (const child of children) parent.set(child, from);
  const branchGaps = new Map<string, { x: number; y: number }>();
  for (const { from, to, label } of edges) {
    if (!label) continue;
    const id = parent.get(to) === from ? from : parent.get(from) === to ? to : undefined;
    if (!id) continue;
    const gap = branchGaps.get(id) ?? { x: hGap, y: vGap };
    gap.x = Math.max(gap.x, captionGap(label, true));
    gap.y = Math.max(gap.y, captionGap(label, false));
    branchGaps.set(id, gap);
  }
  const shapes = new Map<string, Shape>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i], node = sizes.get(id)!;
    const kids = orderedChildren.get(id)!.map(child => shapes.get(child)!);
    const w = node.w, h = node.h ?? nodeH;
    if (!kids.length) {
      shapes.set(id, { id, w, h, root: { x: 0, y: 0 }, children: [] });
      continue;
    }
    const { x: gapX, y: gapY } = branchGaps.get(id) ?? { x: hGap, y: vGap };
    const rowWidth = kids.reduce((sum, child) => sum + child.w + hGap, -hGap);
    const stackHeight = kids.reduce((sum, child) => sum + child.h + vGap, -vGap);
    const row = { w: Math.max(w, rowWidth), h: h + gapY + Math.max(...kids.map(child => child.h)) };
    const stack = { w: w + gapX + Math.max(...kids.map(child => child.w)), h: Math.max(h, stackHeight) };
    let shape: Shape;
    const useRow = options.direction === 'down'
      || (options.direction !== 'right' && extent(row.w, row.h) <= extent(stack.w, stack.h) * 1.12);
    if (useRow) {
      let x = (row.w - rowWidth) / 2;
      // A wide row reads from its leading edge when stacked alongside other branches.
      const rootX = rowWidth > 3 * w ? x : (row.w - w) / 2;
      const children = kids.map(child => {
        const placement = { x, y: h + gapY, shape: child };
        x += child.w + hGap;
        return placement;
      });
      shape = { id, ...row, root: { x: rootX, y: 0 }, children };
    } else {
      let y = (stack.h - stackHeight) / 2;
      const children = kids.map(child => {
        const placement = { x: w + gapX, y, shape: child };
        y += child.h + vGap;
        return placement;
      });
      shape = { id, ...stack, root: { x: 0, y: (stack.h - h) / 2 }, children };
    }
    shapes.set(id, shape);
  }

  const roots = rootsInOrder.map(id => shapes.get(id)!);
  if (!roots.length) return new Map();
  const widest = Math.max(...roots.map(root => root.w));
  const singleRow = roots.reduce((width, root) => width + root.w + treeGap, -treeGap);
  const area = roots.reduce((sum, root) => sum + (root.w + treeGap) * (root.h + treeGap), 0);
  const candidates = options.stackRoots ? [widest] : [widest, Math.max(widest, Math.sqrt(area * aspect)), singleRow];
  let best = Infinity;
  let placed: Placement[] = [];
  for (const limit of candidates) {
    const row: Placement[] = [];
    let x = 0, y = 0, height = 0, width = 0;
    for (const shape of roots) {
      if (x && x + shape.w > limit) {
        y += height + treeGap;
        x = 0;
        height = 0;
      }
      row.push({ x, y, shape });
      height = Math.max(height, shape.h);
      width = Math.max(width, x + shape.w);
      x += shape.w + treeGap;
    }
    const score = extent(width, y + height);
    if (score < best) { best = score; placed = row; }
  }
  const result = new Map<string, Pos>();
  for (let i = 0; i < placed.length; i++) {
    const { x, y, shape } = placed[i];
    result.set(shape.id, { x: Math.round(originX + x + shape.root.x), y: Math.round(originY + y + shape.root.y) });
    for (const child of shape.children) placed.push({ x: x + child.x, y: y + child.y, shape: child.shape });
  }
  return result;
}

export function computeBoardLayout(
  nodes: LayoutNode[], edges: LayoutEdge[], direction: LayoutDirection, spacing: LayoutSpacing,
  options: { aspectRatio?: number; rootIds?: readonly string[]; stackRoots?: boolean } = {},
): Map<string, Pos> {
  const gaps = { ...LAYOUT_SPACING[spacing], originX: 0, originY: 0 };
  if (options.stackRoots && spacing === 'compact') gaps.treeGap = 56;
  if (direction === 'auto' || options.stackRoots || options.rootIds?.length) return computeAdaptiveTreeLayout(nodes, edges, { ...gaps, ...options, direction });
  if (direction === 'down') return computeTreeLayout(nodes, edges, gaps);
  const transposed = nodes.map(({ id, w, h }) => ({ id, w: h ?? DEFAULTS.nodeH, h: w }));
  return new Map([...computeTreeLayout(transposed, edges, { ...gaps, transposed: true })].map(([id, { x, y }]) => [id, { x: y, y: x }]));
}
