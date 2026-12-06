// 和笼传播引擎（本项目对杀手数独采用的唯一一种笼内引擎）：
// 按「格位置 → 已用数字位集 + 累计和」做动态规划，合并被不同前缀反复到达的同一用数状态，
// 再用前向可达层与后向可达层求每个 (位置, 数字) 的真实支持。
//
// 关键纪律：
// - 每个位置的候选域可以不同（来自当前行/列/区域约束 + 该格已落定值），DP 逐位置取各自域，
//   绝不是只枚举无序数字子集；已落定格的域退化为单值 [v]，给定与玩家填写（含临时试算）都参与。
// - “某值在某位置有支持”仅当存在一份覆盖笼内全部位置、各格取当前域、互不重复且和恰为目标的
//   有序赋值；局部有支持只称该笼未被排除，不据此宣布全盘可解（全盘判定走 solver 的 DLX 全约束）。
// - 本模块是纯函数、无副作用，不持久化任何状态；填入/撤回后重算，被筛掉的状态自然恢复。
import type { CageBoardReport, CagePropagation, KillerCage } from './types';
import { computeCellDomains } from './constraints';
import { cageSumRange } from './cages';

/** 计数饱和上限：防止极端宽松笼的元组数超出安全整数后失真 */
export const TUPLE_COUNT_CAP = 1_000_000_000;

interface DPStep {
  /** 该层（已赋值位置数 = p）的状态键 → 到达路径数；键 = mask*(T+1)+sum */
  layer: Map<number, number>;
  stateCount: number;
}

export interface CageDPResult {
  /** 各位置使用的候选域（与 positions 同序） */
  domains: number[][];
  /** 前向各层（含第 0 层初始状态） */
  forward: DPStep[];
  /** 后向可达：back[p] = 第 p 层中能延伸到合法终点的状态键集合 */
  back: Set<number>[];
  /** 每位置有支持的数字（与 positions 同序） */
  support: number[][];
  /** 各位置层存活状态数（forward[p+1] 的规模；长度 = 位置数） */
  layerStateCounts: number[];
  peakStates: number;
  totalStates: number;
  /** 合法有序赋值（元组）总数（饱和到 TUPLE_COUNT_CAP） */
  tupleCount: number;
  feasible: boolean;
}

function encodeKey(mask: number, sum: number, base: number): number {
  return mask * base + sum;
}
function decodeKey(key: number, base: number): { mask: number; sum: number } {
  return { mask: Math.floor(key / base), sum: key % base };
}

function bit(d: number): number {
  return 1 << (d - 1);
}

/**
 * 在已用 mask 之外，选 rem 个互不相同数字可达的最小/最大和（数字域 1..n）。
 * 用于在状态扩张时剪掉“剩余位置怎么选都凑不到目标和”的分支。
 */
function residualRange(n: number, mask: number, rem: number): { min: number; max: number } {
  let min = 0;
  let max = 0;
  let gotMin = 0;
  let gotMax = 0;
  for (let d = 1; d <= n && gotMin < rem; d++) {
    if ((mask & bit(d)) === 0) {
      min += d;
      gotMin++;
    }
  }
  for (let d = n; d >= 1 && gotMax < rem; d--) {
    if ((mask & bit(d)) === 0) {
      max += d;
      gotMax++;
    }
  }
  if (gotMin < rem || gotMax < rem) return { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
  return { min, max };
}

/**
 * 单笼 DP：positions 仅用于对齐输出，真正逐位置域取 domains[p]。
 * domains 必须按笼的有序位置给出（已落定格域为单元素数组）。
 */
export function runCageDP(n: number, domains: number[][], targetSum: number): CageDPResult {
  const L = domains.length;
  const base = targetSum + 1;
  const forward: DPStep[] = [{ layer: new Map([[encodeKey(0, 0, base), 1]]), stateCount: 1 }];
  const layerStateCounts: number[] = [];
  let peakStates = 1;
  let totalStates = 1;

  for (let p = 0; p < L; p++) {
    const prev = forward[p].layer;
    const next = new Map<number, number>();
    const remAfter = L - p - 1;
    for (const [key, count] of prev) {
      const { mask, sum } = decodeKey(key, base);
      for (const d of domains[p]) {
        const b = bit(d);
        if (mask & b) continue; // 笼内不得重复
        const newSum = sum + d;
        if (newSum > targetSum) continue;
        if (remAfter > 0) {
          const need = targetSum - newSum;
          const rr = residualRange(n, mask | b, remAfter);
          if (need < rr.min || need > rr.max) continue;
        } else if (newSum !== targetSum) {
          continue; // 最后一个位置：和必须恰好达标
        }
        const nk = encodeKey(mask | b, newSum, base);
        const merged = (next.get(nk) ?? 0) + count;
        next.set(nk, merged > TUPLE_COUNT_CAP ? TUPLE_COUNT_CAP : merged);
      }
    }
    layerStateCounts.push(next.size);
    peakStates = Math.max(peakStates, next.size);
    totalStates += next.size;
    forward.push({ layer: next, stateCount: next.size });
    if (next.size === 0) break; // 提前穷尽：后续层留空
  }

  // 补齐提前穷尽时缺失的层，保证下标语义稳定
  while (forward.length <= L) {
    forward.push({ layer: new Map(), stateCount: 0 });
    layerStateCounts.push(0);
  }

  // 后向可达：终点层只认累计和恰为目标和的状态
  const back: Set<number>[] = Array.from({ length: L + 1 }, () => new Set<number>());
  for (const key of forward[L].layer.keys()) {
    if (decodeKey(key, base).sum === targetSum) back[L].add(key);
  }
  for (let p = L - 1; p >= 0; p--) {
    for (const key of back[p + 1]) {
      const { mask, sum } = decodeKey(key, base);
      for (const d of domains[p]) {
        const b = bit(d);
        if ((mask & b) === 0) continue;
        const predSum = sum - d;
        if (predSum < 0) continue;
        const predKey = encodeKey(mask ^ b, predSum, base);
        if (forward[p].layer.has(predKey)) back[p].add(predKey);
      }
    }
  }

  // 位置支持：位置 p 取 d 有支持 ⇔ 后向层 p+1 中存在含 d 且其前驱落在后向层 p 的状态
  const support: number[][] = domains.map((dom, p) => {
    const ok: number[] = [];
    for (const d of dom) {
      const b = bit(d);
      let hit = false;
      for (const key of back[p + 1]) {
        const { mask, sum } = decodeKey(key, base);
        if ((mask & b) === 0) continue;
        const predKey = encodeKey(mask ^ b, sum - d, base);
        if (back[p].has(predKey)) {
          hit = true;
          break;
        }
      }
      if (hit) ok.push(d);
    }
    return ok;
  });

  let tupleCount = 0;
  for (const [key, count] of forward[L].layer) {
    if (decodeKey(key, base).sum === targetSum) {
      tupleCount += count;
      if (tupleCount >= TUPLE_COUNT_CAP) {
        tupleCount = TUPLE_COUNT_CAP;
        break;
      }
    }
  }

  return {
    domains,
    forward,
    back,
    support,
    layerStateCounts,
    peakStates,
    totalStates,
    tupleCount,
    feasible: back[0].size > 0,
  };
}

/** 短笼合法排列直接列尽（测试/面板展示用；长笼请用 DP 状态，不要物化全部元组） */
export function enumerateCageTuples(n: number, domains: number[][], targetSum: number): number[][] {
  const out: number[][] = [];
  const walk = (p: number, mask: number, sum: number, acc: number[]): void => {
    if (p === domains.length) {
      if (sum === targetSum) out.push(acc.slice());
      return;
    }
    for (const d of domains[p]) {
      const b = bit(d);
      if (mask & b) continue;
      if (sum + d > targetSum) continue;
      acc.push(d);
      walk(p + 1, mask | b, sum + d, acc);
      acc.pop();
    }
  };
  walk(0, 0, 0, []);
  return out;
}

/**
 * 全盘笼传播复查。
 * @param values 当前每格值（0=空；通常是 给定+玩家填写，试玩视图可再叠加试算层）
 * @param domains 可选外部域（如试算叠加后的域）；不传则按 values 实时计算行/列/区域域
 */
export function propagateCages(
  n: number,
  regionOf: number[],
  cages: readonly KillerCage[],
  values: ArrayLike<number>,
  externalDomains?: number[][],
): CageBoardReport {
  const baseDomains = externalDomains ?? computeCellDomains(values, n, regionOf);
  const perCage: CagePropagation[] = [];
  const unsupportedByCell = new Map<number, Set<number>>();
  const unsupportedCells = new Set<number>();
  const infeasibleCageIds: string[] = [];
  let totalPeakStates = 0;

  for (const cage of cages) {
    const positions = cage.cells;
    const domains: number[][] = positions.map((cell) => {
      const v = values[cell];
      return v !== 0 ? [v] : (baseDomains[cell] ?? []).slice();
    });

    // 已落定值的笼内重复：和凑对也仍然违法
    const settledDigits: number[] = [];
    const settledSet = new Set<number>();
    let settledConflict = false;
    for (const cell of positions) {
      const v = values[cell];
      if (v === 0) continue;
      settledDigits.push(v);
      if (settledSet.has(v)) settledConflict = true;
      settledSet.add(v);
    }
    const settledSum = settledDigits.reduce((a, b) => a + b, 0);
    const remainingSum = cage.sum - settledSum;

    // 目标和的静态可达范围（k 个互异数字本身的上下界）
    const range = cageSumRange(n, positions.length);
    let infeasibleReason: string | undefined;
    if (settledConflict) {
      infeasibleReason = '笼内已落定数字出现重复（笼内数字不得重复）';
    } else if (cage.sum < range.min || cage.sum > range.max) {
      infeasibleReason = `目标和 ${cage.sum} 超出 ${positions.length} 个互异数字的可达范围 [${range.min}, ${range.max}]`;
    } else if (remainingSum < 0) {
      infeasibleReason = `已定和 ${settledSum} 已超过目标和 ${cage.sum}`;
    }

    const dp = runCageDP(n, domains, cage.sum);
    const feasible = !settledConflict && dp.feasible && infeasibleReason === undefined;
    if (!feasible && !infeasibleReason) {
      infeasibleReason = dp.tupleCount === 0
        ? '不存在满足各格当前候选域、笼内不重复且和正确的有序赋值'
        : undefined;
    }

    const positionSupport: number[][] = [];
    const unsupported: CagePropagation['unsupported'] = [];
    positions.forEach((cell, p) => {
      const v = values[cell];
      const supported = new Set(dp.support[p]);
      positionSupport.push([...supported].sort((a, b) => a - b));
      // 无支持候选：空格查其行列区域域；已落定格查该定值本身
      const candidates = v !== 0 ? [v] : (baseDomains[cell] ?? []);
      for (const d of candidates) {
        if (!supported.has(d)) {
          unsupported.push({ cell, position: p, digit: d });
          if (!unsupportedByCell.has(cell)) unsupportedByCell.set(cell, new Set());
          unsupportedByCell.get(cell)!.add(d);
          unsupportedCells.add(cell);
        }
      }
    });

    if (!feasible) infeasibleCageIds.push(cage.id);
    totalPeakStates += dp.peakStates;

    perCage.push({
      cageId: cage.id,
      targetSum: cage.sum,
      cells: positions.slice(),
      settledSum,
      remainingSum,
      positionSupport,
      unsupported,
      locallyFeasible: feasible,
      infeasibleReason: feasible ? undefined : infeasibleReason,
      settledConflict,
      layerStateCounts: dp.layerStateCounts,
      peakStates: dp.peakStates,
      totalStates: dp.totalStates,
      tupleCount: dp.tupleCount,
    });
  }

  return {
    perCage,
    unsupportedByCell,
    infeasibleCageIds,
    unsupportedCells,
    totalPeakStates,
  };
}
