// 唯一完整求解引擎：精确覆盖（Exact Cover）+ Dancing Links（DLX）+ MRV 最少候选约束分支。
//
// 建模（N 阶，任意编辑区域）：
//   基础约束节点 4*N^2 个：
//     C_cell(r,c)      ：格 (r,c) 必须放一个数字            —— N^2
//     C_rowDigit(r,d)  ：行 r 中数字 d 恰好出现一次          —— N^2
//     C_colDigit(c,d)  ：列 c 中数字 d 恰好出现一次          —— N^2
//     C_regDigit(k,d)  ：区域 k 中数字 d 恰好出现一次        —— N^2（区域来自编辑者）
//   选项节点 N^3 个：每个 (r,c,d) 是一行，恰好连接上述 4 个约束；
//   每个选项-约束关联对应双向链接边，共 4*N^3 条。
// 杀手和笼（可选）不进精确覆盖：笼内全异是“至多一次”（k 格笼 k<N 时并非每个数字都出现），
//   无法表达为必须被恰好覆盖一次的列；目标和更是算术关系而非全异。笼约束统一在每个搜索
//   状态用笼 DP（runCageDP）复查：各格取当前行/列/区域域、笼内不重复、和恰为目标。
//   任一笼局部无解即剪枝；到达全分配时 DP 以单值域复查，等价于校验该盘满足全部笼。
//   一份完成盘必须同时满足基础全异与所有笼；某笼的合法元组不能越过另一行/列冲突。
// 求解只收集至多两份完成盘：排除其他所有完成盘才判 unique；找到两份不同盘即 multi。
import type { EngineStats, KillerCage, SolveOutcome, SolveStatus } from './types';
import { validateRegions } from './geometry';
import { computeCellDomains, findDirectConflicts } from './constraints';
import { validateCages } from './cages';
import { runCageDP } from './cagePropagation';

interface DNode {
  L: DNode;
  R: DNode;
  U: DNode;
  D: DNode;
  /** 所属列头（约束节点）；列头的 C 指向自身 */
  C: DNode;
  /** 该节点所属选项 id = (r*N+c)*N + (d-1)；列头为 -1 */
  rowOption: number;
  /** 列规模（仅列头使用） */
  sz: number;
  /** 约束 id（仅列头使用） */
  colId: number;
}

function makeNode(): DNode {
  const n: DNode = {
    L: null as unknown as DNode,
    R: null as unknown as DNode,
    U: null as unknown as DNode,
    D: null as unknown as DNode,
    C: null as unknown as DNode,
    rowOption: -1,
    sz: 0,
    colId: -1,
  };
  n.L = n;
  n.R = n;
  n.U = n;
  n.D = n;
  n.C = n;
  return n;
}

export interface SolveOptions {
  /** 最多收集几份完成盘（判定唯一/多解只需 2） */
  limit?: number;
  /** 分支尝试上限（UI 防卡死；基准不设置） */
  maxBranches?: number;
  /** 杀手和笼（可选；缺省/空数组 = 纯基础数独，引擎统计与无笼时完全一致） */
  cages?: readonly KillerCage[];
}

function nowMs(t0?: number): number {
  const t = globalThis.performance?.now?.() ?? Date.now();
  return t0 === undefined ? t : t - t0;
}

/**
 * 求解一个题目。givens 为长度 N*N、0/1..N 的数组；regionOf 为每格区域编号。
 * 纯同步、无副作用（不修改入参）。
 */
export function solvePuzzle(
  n: number,
  regionOf: number[],
  givens: number[],
  opts: SolveOptions = {},
): SolveOutcome {
  const t0 = nowMs();
  const limit = opts.limit ?? 2;
  const maxBranches = opts.maxBranches ?? Number.POSITIVE_INFINITY;
  const cages = opts.cages ?? [];

  const stats: EngineStats = {
    n,
    constraintNodes: 4 * n * n,
    constraintBreakdown: { cell: n * n, rowDigit: n * n, colDigit: n * n, regionDigit: n * n },
    optionNodes: n * n * n,
    associationLinks: 4 * n * n * n,
    clueSetupLinkDeletions: 0,
    activeLinksAfterClues: 0,
    columnSizeMinAfterClues: 0,
    columnSizeMaxAfterClues: 0,
    cellDomainSizes: new Array(n * n).fill(0),
    cellDomainSum: 0,
    cellDomainMin: 0,
    coverCalls: 0,
    searchLinkDeletions: 0,
    searchNodes: 0,
    branchPoints: 0,
    branches: 0,
    maxDepth: 0,
    elapsedMs: 0,
    budgetExceeded: false,
    solutionsFound: 0,
    // 笼口径：不建精确覆盖列，统计 DP 复查次数与实际剪枝数
    cageConstraintNodes: 0,
    cageAssociationLinks: 0,
    cagePruneChecks: 0,
    cagePrunes: 0,
  };

  // 1) 区域结构必须合法，否则引擎无法建立区域数字约束
  const regionCheck = validateRegions(n, regionOf);
  if (!regionCheck.ok) {
    stats.elapsedMs = nowMs(t0);
    return {
      status: 'unknown',
      solutions: [],
      stats,
      reason: 'invalid-regions',
      message: regionCheck.errors.join('；'),
    };
  }

  // 1b) 和笼结构必须合法（四邻连通 / 不重叠 / ≤N 格 / 正整数目标和）
  const cageCheck = validateCages(n, cages);
  if (!cageCheck.ok) {
    stats.elapsedMs = nowMs(t0);
    return {
      status: 'unknown',
      solutions: [],
      stats,
      reason: 'invalid-cages',
      message: cageCheck.errors.join('；'),
    };
  }

  // 2) 给定之间的直接重复 → 必然无解（UI 同时会标红这些显性冲突）
  const direct = findDirectConflicts(givens, n, regionOf);
  if (direct.conflicts.length > 0) {
    stats.elapsedMs = nowMs(t0);
    return {
      status: 'unsat',
      solutions: [],
      stats,
      reason: 'direct-conflict',
      message: `给定存在 ${direct.conflicts.length} 处行/列/区域重复`,
    };
  }

  // 2b) 笼 DP 可行性复查：当前盘面下每笼是否仍存在“各格域 + 不重复 + 和正确”的有序赋值。
  // 局部可满足性检查：给定阶段就无解（含两格和 2 这类只能靠禁用的 (1,1) 凑出的情形）直接判无解。
  const cagesLocallyFeasible = (boardVals: ArrayLike<number>): boolean => {
    if (cages.length === 0) return true;
    const doms = computeCellDomains(boardVals, n, regionOf);
    for (const cage of cages) {
      const perPos = cage.cells.map((cell) =>
        boardVals[cell] !== 0 ? [boardVals[cell]] : (doms[cell] ?? []).slice(),
      );
      if (!runCageDP(n, perPos, cage.sum).feasible) return false;
    }
    return true;
  };

  if (!cagesLocallyFeasible(givens)) {
    stats.elapsedMs = nowMs(t0);
    return {
      status: 'unsat',
      solutions: [],
      stats,
      reason: 'cage-unsat',
      message: '给定线索下至少一个和笼不存在“不重复且和正确”的合法赋值（笼约束无解）',
    };
  }

  // 3) 建立 DLX：root + 4N^2 个基础约束列头（笼约束不建列，见文件头说明）
  const C = 4 * n * n;
  const root = makeNode();
  const headers: DNode[] = [];
  for (let id = 0; id < C; id++) {
    const h = makeNode();
    h.colId = id;
    h.C = h;
    headers.push(h);
    h.L = root.L;
    h.R = root;
    root.L.R = h;
    root.L = h;
  }

  const colCell = (r: number, c: number): number => r * n + c;
  const colRowDigit = (r: number, d: number): number => n * n + r * n + (d - 1);
  const colColDigit = (c: number, d: number): number => 2 * n * n + c * n + (d - 1);
  const colRegDigit = (reg: number, d: number): number => 3 * n * n + reg * n + (d - 1);

  // optionRep[oi] 保存该选项的“格约束节点”，供给定强制选择时定位
  const optionRep: DNode[] = new Array(n * n * n);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cell = r * n + c;
      const reg = regionOf[cell];
      for (let d = 1; d <= n; d++) {
        const oi = cell * n + (d - 1);
        const cols = [
          headers[colCell(r, c)],
          headers[colRowDigit(r, d)],
          headers[colColDigit(c, d)],
          headers[colRegDigit(reg, d)],
        ];
        const nodes: DNode[] = cols.map((h) => {
          const node = makeNode();
          node.C = h;
          node.rowOption = oi;
          // 垂直插入列尾（列头之前）
          node.U = h.U;
          node.D = h;
          h.U.D = node;
          h.U = node;
          h.sz++;
          return node;
        });
        // 水平连成选项环（固定 4 条基础边；笼约束由 DP 复查，不挂列）
        for (let k = 0; k < 4; k++) {
          nodes[k].R = nodes[(k + 1) % 4];
          nodes[k].L = nodes[(k + 3) % 4];
        }
        optionRep[oi] = nodes[0];
      }
    }
  }

  const countActiveLinks = (): number => {
    let total = 0;
    for (const h of headers) for (let x = h.D; x !== h; x = x.D) total++;
    return total;
  };
  stats.activeLinksAfterClues = countActiveLinks();

  // cover/uncover：cover 累计删除的关联边；uncover 仅用于回溯恢复（不冲减累计工作量）
  const cover = (col: DNode, phase: 'setup' | 'search'): void => {
    stats.coverCalls++;
    col.R.L = col.L;
    col.L.R = col.R;
    for (let i = col.D; i !== col; i = i.D) {
      for (let j = i.R; j !== i; j = j.R) {
        j.D.U = j.U;
        j.U.D = j.D;
        j.C.sz--;
        if (phase === 'setup') stats.clueSetupLinkDeletions++;
        else stats.searchLinkDeletions++;
      }
    }
  };

  const uncover = (col: DNode): void => {
    for (let i = col.U; i !== col; i = i.U) {
      for (let j = i.L; j !== i; j = j.L) {
        j.C.sz++;
        j.D.U = j;
        j.U.D = j;
      }
    }
    col.R.L = col;
    col.L.R = col;
  };

  // 4) 把给定作为“已强制选择的选项”覆盖其四条约束（不记分支）
  for (let cell = 0; cell < n * n; cell++) {
    const d = givens[cell];
    if (!d) continue;
    const rep = optionRep[cell * n + (d - 1)];
    cover(rep.C, 'setup');
    for (let j = rep.R; j !== rep; j = j.R) cover(j.C, 'setup');
  }
  stats.activeLinksAfterClues = countActiveLinks();
  // 只统计仍挂在 root 链上（未被给定覆盖）的活跃约束列规模
  const activeSizes: number[] = [];
  for (let h = root.R; h !== root; h = h.R) activeSizes.push(h.sz);
  stats.columnSizeMinAfterClues = activeSizes.length ? Math.min(...activeSizes) : 0;
  stats.columnSizeMaxAfterClues = activeSizes.length ? Math.max(...activeSizes) : 0;

  // 格位域初始化统计（真实候选域，与 DLX 列规模互为印证）
  const domains = computeCellDomains(givens, n, regionOf);
  stats.cellDomainSizes = domains.map((d) => d.length);
  const emptyDomainSizes = domains.filter((_, i) => givens[i] === 0).map((d) => d.length);
  stats.cellDomainSum = emptyDomainSizes.reduce((a, b) => a + b, 0);
  stats.cellDomainMin = emptyDomainSizes.length ? Math.min(...emptyDomainSizes) : 0;

  // 5) 搜索（收集至多 limit 份）
  const solutions: number[][] = [];
  const selectedOptions: number[] = [];
  // 当前搜索状态的实际盘面（给定 + 已选选项），供笼 DP 剪枝复查
  const boardVals = givens.slice();
  let budgetExceeded = false;

  const emitSolution = (): void => {
    const board = givens.slice();
    for (const oi of selectedOptions) {
      const cell = Math.floor(oi / n);
      const d = (oi % n) + 1;
      board[cell] = d;
    }
    solutions.push(board);
    stats.solutionsFound = solutions.length;
  };

  function search(depth: number): boolean {
    stats.searchNodes++;
    if (depth > stats.maxDepth) stats.maxDepth = depth;

    // 所有基础约束列都已摘除 → 得到一个满足行/列/区域全异的完整盘
    if (root.R === root) {
      // 笼 DP 终检：全分配下每笼各格域为单值，feasible 等价于“笼内不重复且和正确”
      if (cages.length > 0) {
        stats.cagePruneChecks!++;
        if (!cagesLocallyFeasible(boardVals)) {
          stats.cagePrunes!++;
          return false;
        }
      }
      emitSolution();
      return solutions.length >= limit; // 凑够目标份数即通知上层停止
    }

    // 笼 DP 复查：当前盘面下每个笼是否仍存在“各格域 + 不重复 + 和正确”的有序赋值。
    // 这是局部可满足性剪枝：剪掉的状态一定无解；保留只代表笼未被排除，不代表全盘可解。
    if (cages.length > 0) {
      stats.cagePruneChecks!++;
      if (!cagesLocallyFeasible(boardVals)) {
        stats.cagePrunes!++;
        return false;
      }
    }

    // MRV：在仍活跃的约束列中选规模最小者（最少候选约束优先分支）
    let best = root.R;
    for (let h = root.R; h !== root; h = h.R) {
      if (h.sz < best.sz) best = h;
    }
    if (best.sz === 0) return false; // 某约束无候选 → 此路不通（空域）

    stats.branchPoints++;
    cover(best, 'search');

    for (let row = best.D; row !== best; row = row.D) {
      stats.branches++;
      if (stats.branches > maxBranches) {
        budgetExceeded = true;
        break;
      }
      selectedOptions.push(row.rowOption);
      const branchCell = Math.floor(row.rowOption / n);
      const branchDigit = (row.rowOption % n) + 1;
      boardVals[branchCell] = branchDigit;
      // 选择该选项：覆盖其连接的其余约束
      for (let j = row.R; j !== row; j = j.R) cover(j.C, 'search');

      const stop = search(depth + 1);

      // 回溯：逆序 uncover，完整撤回本次试值造成的全部临时排除与笼状态
      for (let j = row.L; j !== row; j = j.L) uncover(j.C);
      boardVals[branchCell] = 0;
      selectedOptions.pop();

      if (stop) {
        uncover(best);
        return true;
      }
    }

    uncover(best);
    return false;
  }

  search(0);

  stats.elapsedMs = nowMs(t0);
  stats.budgetExceeded = budgetExceeded;

  let status: SolveStatus;
  let reason: SolveOutcome['reason'];
  let message: string | undefined;
  if (budgetExceeded) {
    status = 'unknown';
    reason = 'branch-budget';
    message = `搜索分支超过上限 ${maxBranches}，未能完成判定`;
  } else if (solutions.length >= 2) {
    status = 'multi';
  } else if (solutions.length === 1) {
    status = 'unique';
  } else {
    status = 'unsat';
    reason = 'exhausted';
    message = '精确覆盖搜索穷尽，不存在任何同时满足基础全异与所有和笼的完成盘';
  }

  return { status, solutions, stats, reason, message };
}
