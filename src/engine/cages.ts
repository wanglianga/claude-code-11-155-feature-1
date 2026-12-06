// 杀手数独「和笼」的纯领域逻辑：结构校验（四邻连通 / 不重叠 / 规模 ≤ N / 正整数目标和）、
// 格→笼映射、笼边界判定、编辑器改派操作。不依赖 React / DOM。
//
// 设计纪律：
// - 笼只持久化有序格集 cells 与目标和 sum；任何合法排列/DP 状态都不持久化，
//   编辑者改笼边界后一律按新格序（行优先）重算，绝不把旧元组按相同数组长度套用。
// - 允许部分格没有笼（cageOf 记 -1）。
import type { CageValidation, KillerCage } from './types';
import { colOf, rowOf } from './geometry';

/** 格 → 笼下标的映射；未入笼的格记 -1（同时用于检测重叠） */
export function cageIndexOfCell(n: number, cages: readonly KillerCage[]): number[] {
  const out = new Array<number>(n * n).fill(-1);
  cages.forEach((cage, ci) => {
    for (const cell of cage.cells) {
      if (cell >= 0 && cell < n * n) out[cell] = ci; // 结构校验负责报告重复占用
    }
  });
  return out;
}

/** 判断一组格在四邻意义下连通（单格笼视为连通） */
export function isCageConnected4(n: number, cells: readonly number[]): boolean {
  if (cells.length <= 1) return cells.length === 1;
  const member = new Set(cells);
  const seen = new Set<number>([cells[0]]);
  const queue = [cells[0]];
  while (queue.length) {
    const cur = queue.shift()!;
    const r = rowOf(cur, n);
    const c = colOf(cur, n);
    const neighbors = [
      r > 0 ? cur - n : -1,
      r < n - 1 ? cur + n : -1,
      c > 0 ? cur - 1 : -1,
      c < n - 1 ? cur + 1 : -1,
    ];
    for (const nb of neighbors) {
      if (nb < 0 || seen.has(nb) || !member.has(nb)) continue;
      seen.add(nb);
      queue.push(nb);
    }
  }
  return seen.size === cells.length;
}

/** k 个互不相同数字（取自 1..n）能凑出的最小/最大和 */
export function cageSumRange(n: number, k: number): { min: number; max: number } {
  let min = 0;
  let max = 0;
  for (let i = 0; i < k; i++) {
    min += i + 1;
    max += n - i;
  }
  return { min, max };
}

/**
 * 结构校验：只检查几何与目标和的“硬形状”，不检查当前填写下是否可满足
 * （可满足性由 cagePropagation 的 DP 复查给出，例如两格和 2 形状合法但无解）。
 */
export function validateCages(n: number, cages: readonly KillerCage[]): CageValidation {
  const errors: string[] = [];
  const cageErrors: string[][] = cages.map(() => []);
  const connected: boolean[] = [];
  const overlapCells: number[] = [];
  const badMembership: number[] = [];
  const oversized: number[] = [];
  const badSum: number[] = [];

  const ownerCount = new Map<number, number>();
  const seenPerCage: Set<number>[] = [];

  cages.forEach((cage, ci) => {
    const local = cageErrors[ci];
    const seen = new Set<number>();
    seenPerCage.push(seen);
    let membershipBad = false;

    if (!Array.isArray(cage.cells) || cage.cells.length === 0) {
      local.push('笼不能为空');
      membershipBad = true;
    }
    for (const cell of cage.cells) {
      if (!Number.isInteger(cell) || cell < 0 || cell >= n * n) {
        local.push(`含越界格 ${cell}`);
        membershipBad = true;
        continue;
      }
      if (seen.has(cell)) {
        local.push(`格 ${cell} 在同一笼内重复`);
        membershipBad = true;
        continue;
      }
      seen.add(cell);
      ownerCount.set(cell, (ownerCount.get(cell) ?? 0) + 1);
    }
    if (membershipBad && !badMembership.includes(ci)) badMembership.push(ci);

    if (cage.cells.length > n) {
      oversized.push(ci);
      local.push(`笼有 ${cage.cells.length} 格，最多 ${n} 格`);
    }

    if (!Number.isInteger(cage.sum) || cage.sum <= 0) {
      badSum.push(ci);
      local.push(`目标和 ${cage.sum} 不是正整数`);
    }

    const okCells = cage.cells.filter((c) => Number.isInteger(c) && c >= 0 && c < n * n);
    const uniqueCells = [...new Set(okCells)];
    const conn = uniqueCells.length > 0 ? isCageConnected4(n, uniqueCells) : false;
    connected.push(conn);
    if (uniqueCells.length > 1 && !conn) {
      local.push('笼内格集不满足四邻连通（上下左右必须相连）');
    }
  });

  for (const [cell, count] of ownerCount) {
    if (count > 1) overlapCells.push(cell);
  }
  if (overlapCells.length > 0) {
    errors.push(`有 ${overlapCells.length} 个格被多个笼同时占用（笼不得重叠）：${overlapCells.join('、')}`);
    cages.forEach((cage, ci) => {
      if (cage.cells.some((c) => overlapCells.includes(c))) {
        cageErrors[ci].push('与其他笼重叠');
      }
    });
  }
  for (const [ci, local] of cageErrors.entries()) {
    if (local.length > 0) errors.push(`笼 ${ci + 1}（目标和 ${cages[ci].sum}）：${local.join('；')}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    cageErrors,
    connected,
    overlapCells,
    badMembership,
    oversized,
    badSum,
  };
}

/** 笼标签锚点：行优先最小格（左上角），目标和文字画在这里 */
export function cageAnchor(cells: readonly number[]): number {
  return cells.reduce((a, b) => (b < a ? b : a), cells[0]);
}

/**
 * 笼边界判定：某格的某条边是否要画笼虚线。
 * 棋盘外缘不画（外缘由区域粗线表达）；相邻格笼归属不同、或本格/邻格未入笼，则画。
 * cageIndex 为 cageIndexOfCell 的结果（-1 = 无笼）。
 */
export function cageBoundaryAt(
  n: number,
  cageIndex: readonly number[],
  cell: number,
  side: 'top' | 'bottom' | 'left' | 'right',
): boolean {
  const r = rowOf(cell, n);
  const c = colOf(cell, n);
  let nb = -1;
  if (side === 'top' && r > 0) nb = cell - n;
  if (side === 'bottom' && r < n - 1) nb = cell + n;
  if (side === 'left' && c > 0) nb = cell - 1;
  if (side === 'right' && c < n - 1) nb = cell + 1;
  if (nb < 0) return false;
  const a = cageIndex[cell];
  const b = cageIndex[nb];
  if (a < 0) return false; // 本格无笼：不画笼边
  return a !== b; // 邻格无笼（b=-1）或属于别的笼都画
}

/** 行优先规范化笼格序（去重 + 排序）；改笼边界后用它重建“位置”语义 */
export function normalizeCageCells(cells: readonly number[]): number[] {
  return [...new Set(cells)].filter((c) => Number.isInteger(c) && c >= 0).sort((a, b) => a - b);
}

// ---------------- 编辑器纯操作（不可变更新；自动解除旧笼占用） ----------------

function nextCageId(cages: readonly KillerCage[]): string {
  let max = 0;
  for (const c of cages) {
    const m = /^cage-(\d+)$/.exec(c.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `cage-${max + 1}`;
}

/** 新建空笼（目标和默认 1，编辑者再改） */
export function createCage(cages: readonly KillerCage[], sum = 1): { cages: KillerCage[]; id: string } {
  const id = nextCageId(cages);
  return { cages: [...cages, { id, cells: [], sum }], id };
}

/** 把格加入指定笼：自动从其他笼移除（笼不重叠），并按行优先重建该笼格序 */
export function addCellToCage(
  cages: readonly KillerCage[],
  cageId: string,
  cell: number,
): KillerCage[] {
  return cages.map((cage) => {
    if (cage.id === cageId) {
      if (cage.cells.includes(cell)) return cage;
      return { ...cage, cells: normalizeCageCells([...cage.cells, cell]) };
    }
    if (cage.cells.includes(cell)) {
      return { ...cage, cells: cage.cells.filter((c) => c !== cell) };
    }
    return cage;
  });
}

/** 把格从所在笼移除（可能留下空笼，由编辑器决定是否删除） */
export function removeCellFromCages(cages: readonly KillerCage[], cell: number): KillerCage[] {
  return cages.map((cage) =>
    cage.cells.includes(cell) ? { ...cage, cells: cage.cells.filter((c) => c !== cell) } : cage,
  );
}

/** 删除整笼 */
export function deleteCage(cages: readonly KillerCage[], cageId: string): KillerCage[] {
  return cages.filter((c) => c.id !== cageId);
}

/** 修改目标和（正整数） */
export function setCageSum(cages: readonly KillerCage[], cageId: string, sum: number): KillerCage[] {
  return cages.map((c) => (c.id === cageId ? { ...c, sum } : c));
}

/** 清理空笼（编辑器保存前可调用） */
export function dropEmptyCages(cages: readonly KillerCage[]): KillerCage[] {
  return cages.filter((c) => c.cells.length > 0);
}
