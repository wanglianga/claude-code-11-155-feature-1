// 规定样例与基准盘的固定夹具（全部可被测试与基准脚本复现）
import type { KillerCage, NSize, PuzzleData } from './types';
import { rectangleRegionOf } from './geometry';

/** 题目指定的自带 4 盘完整解：1234 / 3412 / 2143 / 4321（2×2 矩形宫） */
export const CANONICAL_4_SOLUTION: number[] = [
  1, 2, 3, 4,
  3, 4, 1, 2,
  2, 1, 4, 3,
  4, 3, 2, 1,
];

/** 自带 4 盘：完整解删去 (0,0)=1，应被唯一补回 */
export const BUILTIN_4_GIVENS: number[] = CANONICAL_4_SOLUTION.slice();
BUILTIN_4_GIVENS[0] = 0;

/** 空 4 盘：应多解 */
export const EMPTY_4_GIVENS: number[] = new Array(16).fill(0);

/** 直接冲突样例：同一行 (0,0) 与 (0,1) 都置 1 */
export const CONFLICT_4_GIVENS: number[] = new Array(16).fill(0);
CONFLICT_4_GIVENS[0] = 1;
CONFLICT_4_GIVENS[1] = 1;

/**
 * 无直接重复但无解的 4 盘（由 DLX 引擎穷举验证：行/列/2×2 区域内给定互不重复，
 * 但精确覆盖预处理后某区域数字约束候选被全部删空 → 0 个完成盘）。
 * 人工矛盾：右下宫已有 4、2、3，唯一缺 1 只能落在 (3,2)；
 * 但第 4 行 (3,1) 已是 1，该行数字 1 约束已被占用。
 */
export const UNSAT_4_GIVENS: number[] = [
  0, 0, 3, 0,
  0, 3, 0, 0,
  0, 0, 4, 2,
  0, 1, 0, 3,
];

/**
 * 另一个无直接重复的无解 4 盘：需要 MRV 分支 5 次、回溯穷尽后才判定无解
 * （用于验证失败分支的 uncover 回滚与完整穷尽，而不是只靠预处理空域）。
 */
export const UNSAT_4_BRANCHY_GIVENS: number[] = [
  0, 0, 0, 4,
  0, 4, 0, 3,
  0, 1, 0, 0,
  4, 3, 0, 1,
];

/**
 * 少线索 9 盘：经典 30 线索题（标准 3×3 宫），其唯一解为
 * 534678912 / 672195348 / 198342567 / 859761423 / 426853791 /
 * 713924856 / 961537284 / 287419635 / 345286179
 */
export const CLASSIC_9_GIVENS: number[] = [
  5, 3, 0, 0, 7, 0, 0, 0, 0,
  6, 0, 0, 1, 9, 5, 0, 0, 0,
  0, 9, 8, 0, 0, 0, 0, 6, 0,
  8, 0, 0, 0, 6, 0, 0, 0, 3,
  4, 0, 0, 8, 0, 3, 0, 0, 1,
  7, 0, 0, 0, 2, 0, 0, 0, 6,
  0, 6, 0, 0, 0, 0, 2, 8, 0,
  0, 0, 0, 4, 1, 9, 0, 0, 5,
  0, 0, 0, 0, 8, 0, 0, 7, 9,
];

export const CLASSIC_9_SOLUTION: number[] = [
  5, 3, 4, 6, 7, 8, 9, 1, 2,
  6, 7, 2, 1, 9, 5, 3, 4, 8,
  1, 9, 8, 3, 4, 2, 5, 6, 7,
  8, 5, 9, 7, 6, 1, 4, 2, 3,
  4, 2, 6, 8, 5, 3, 7, 9, 1,
  7, 1, 3, 9, 2, 4, 8, 5, 6,
  9, 6, 1, 5, 3, 7, 2, 8, 4,
  2, 8, 7, 4, 1, 9, 6, 3, 5,
  3, 4, 5, 2, 8, 6, 1, 7, 9,
];

/**
 * 近满 16 盘的完整解：用块公式确定性生成 16×16（4×4 矩形宫）：
 *   v(r,c) = ((r mod 4)*4 + floor(r/4) + c) mod 16 + 1
 * 行/列/4×4 宫均为 1..16 的排列。
 */
export function generateFull16(): number[] {
  const n = 16;
  const b = 4;
  const out = new Array<number>(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const v = ((r % b) * b + Math.floor(r / b) + c) % n;
      out[r * n + c] = v + 1;
    }
  }
  return out;
}

export const FULL_16_SOLUTION: number[] = generateFull16();

/** 只缺 10 格的 16 盘：在固定位置挖去 10 个格（位置确定，可复现） */
export const MISSING_10_POSITIONS: number[] = [0, 1, 2, 3, 20, 47, 83, 120, 165, 250];

export const NEARFULL_16_GIVENS: number[] = FULL_16_SOLUTION.slice();
for (const pos of MISSING_10_POSITIONS) NEARFULL_16_GIVENS[pos] = 0;

// ===================== 杀手数独「和笼」固定夹具 =====================
//
// 设计原则：所有笼的格集都在已知合法完成盘上验证过“连通、互异、和正确”，
// 因此在“完整解作线索”时整盘必然可解；再按需挖空线索用于演示传播/撤回。
// 笼只持久化有序 cells 与 sum；任何元组/DP 状态都不进夹具。

/**
 * 9 盘杀手夹具（建立在经典 30 线索题的唯一解 CLASSIC_9_SOLUTION 上）。
 * - 长笼：6 格和 30，跨第 1、2 两个 3×3 宫（cells 5,6,7 / 14,15,16，解值 8,9,1,5,3,4）。
 * - 短笼：2 格和 10（cells 1,10，解值 3,7），同宫演示。
 * - 单格笼：cell 40（解值 5），目标和 5。
 * - 另一跨宫短笼：cells 21,30（解值 3,7），跨第 1、4 宫。
 * 其余格不入笼（允许部分格没有笼）。
 */
export const KILLER_9_LONG_CAGE: KillerCage = {
  id: 'cage-1',
  cells: [5, 6, 7, 14, 15, 16],
  sum: 30,
};
export const KILLER_9_SHORT_CAGE: KillerCage = {
  id: 'cage-2',
  cells: [1, 10],
  sum: 10,
};
export const KILLER_9_SINGLE_CAGE: KillerCage = {
  id: 'cage-3',
  cells: [40],
  sum: 5,
};
export const KILLER_9_CROSS_SHORT_CAGE: KillerCage = {
  id: 'cage-4',
  cells: [21, 30],
  sum: 10,
};

export const KILLER_9_CAGES: KillerCage[] = [
  KILLER_9_LONG_CAGE,
  KILLER_9_SHORT_CAGE,
  KILLER_9_SINGLE_CAGE,
  KILLER_9_CROSS_SHORT_CAGE,
];

/**
 * 4 盘杀手夹具（建立在 CANONICAL_4_SOLUTION 上，2×2 矩形宫）。
 * - 和 3 的相邻两格笼（cells 0,1；解值 1,2）：只允许 (1,2) 或 (2,1)，
 *   第一格填 2 即强制第二格为 1。
 * - 跨宫长笼：cells 4,8（第 1 行首格→第 3 行首格，跨第 0、2 宫），解值 3,2，和 5。
 * - 单格笼：cell 15（解值 1），目标和 1。
 * 三个笼互不重叠。
 */
export const KILLER_4_SUM3_CAGE: KillerCage = { id: 'cage-1', cells: [0, 1], sum: 3 };
export const KILLER_4_CROSS_CAGE: KillerCage = { id: 'cage-2', cells: [4, 8], sum: 5 };
export const KILLER_4_SINGLE_CAGE: KillerCage = { id: 'cage-3', cells: [15], sum: 1 };

export const KILLER_4_CAGES: KillerCage[] = [
  KILLER_4_SUM3_CAGE,
  KILLER_4_CROSS_CAGE,
  KILLER_4_SINGLE_CAGE,
];

/**
 * 4 盘“形状合法但无解”的笼：两格和 2。
 * 两个正整数且笼内不得重复，最小不重复组合 1+2=3，故和 2 只能靠禁用的 (1,1)，
 * 引擎必须判无解，不能放行 (1,1)。放在 cells 0,1（相邻、连通、结构校验通过）。
 */
export const KILLER_4_IMPOSSIBLE_SUM2_CAGE: KillerCage = { id: 'cage-bad', cells: [0, 1], sum: 2 };

/**
 * 4 盘“局部有解而全盘无解”样例的笼编排：
 * 每个笼单独看在 UNSAT_4_GIVENS 的当前各格域下都存在合法赋值（传播阶段各笼都“未被排除”），
 * 但基础行/列/宫全异联合后整盘本身无解，完整求解仍判 unsat —— 证明“局部有支持 ≠ 全盘可解”。
 * 已核对各笼格在该题面下的候选域：
 *   cell0/cell4 域 {1,2,4}，笼 [0,4] 和 5 可取 (1,4)/(4,1)；
 *   cell6 域 {1,2}、cell7 域 {1,4}，笼 [6,7] 和 5 可取 (1,4)；
 *   cell3 域 {1,4}，单格笼和 1 合法。三笼互不重叠且四邻连通。
 */
export const KILLER_4_LOCAL_ONLY_CAGES: KillerCage[] = [
  { id: 'cage-l1', cells: [0, 4], sum: 5 },
  { id: 'cage-l2', cells: [6, 7], sum: 5 },
  { id: 'cage-l3', cells: [3], sum: 1 },
];

/** 构造一个带标准矩形区域与和笼的题目对象（内置题册种子用） */
export function makeKillerPuzzle(
  id: string,
  name: string,
  size: NSize,
  givens: number[],
  cages: KillerCage[],
  extra: Partial<PuzzleData> = {},
): PuzzleData {
  const ts = 1_764_000_000_000;
  return {
    id,
    name,
    size,
    regionOf: rectangleRegionOf(size),
    givens: givens.slice(),
    cages: cages.map((c) => ({ ...c, cells: c.cells.slice() })),
    builtin: true,
    createdAt: ts,
    updatedAt: ts,
    ...extra,
  };
}

/** 随应用发布的内置杀手样例（首次启动种子进 IndexedDB） */
export function builtinKillerPuzzles(): PuzzleData[] {
  return [
    // 9 盘：以完整解为线索，保证可解，用于查看笼边/目标和与每位置支持
    makeKillerPuzzle(
      'builtin-killer-9',
      '杀手 9 盘 · 6格和30长笼 + 2格和10短笼',
      9,
      CLASSIC_9_SOLUTION,
      KILLER_9_CAGES,
    ),
    // 9 盘：同一笼编排但用经典 30 线索（更空，适合试玩传播/撤回）
    makeKillerPuzzle(
      'builtin-killer-9-sparse',
      '杀手 9 盘 · 经典30线索加和笼（试玩传播）',
      9,
      CLASSIC_9_GIVENS,
      KILLER_9_CAGES,
    ),
    // 4 盘：和3两格笼（强制 1,2/2,1）+ 跨宫笼 + 单格笼，完整解线索
    makeKillerPuzzle(
      'builtin-killer-4',
      '杀手 4 盘 · 两格和3（只许1,2/2,1）',
      4,
      CANONICAL_4_SOLUTION,
      KILLER_4_CAGES,
    ),
    // 4 盘：空盘只放一个两格和3笼，适合试玩中逐格填入/撤回，观察位置支持收窄与恢复
    makeKillerPuzzle(
      'builtin-killer-4-sum3-play',
      '杀手 4 盘 · 空盘两格和3笼（填2强制1）',
      4,
      new Array(16).fill(0),
      [KILLER_4_SUM3_CAGE],
    ),
    // 4 盘：两格和 2 无解笼（禁止 (1,1) 放行）
    makeKillerPuzzle(
      'builtin-killer-4-impossible',
      '样例 · 两格笼和2无解（不能用1,1放行）',
      4,
      new Array(16).fill(0),
      [KILLER_4_IMPOSSIBLE_SUM2_CAGE],
    ),
    // 4 盘：局部笼有解、全盘无解
    makeKillerPuzzle(
      'builtin-killer-4-local-only',
      '样例 · 笼局部有解而全盘无解',
      4,
      UNSAT_4_GIVENS,
      KILLER_4_LOCAL_ONLY_CAGES,
    ),
  ];
}

/** 构造一个带标准矩形区域的题目对象（内置题册种子用） */
export function makePuzzle(
  id: string,
  name: string,
  size: NSize,
  givens: number[],
  extra: Partial<PuzzleData> = {},
): PuzzleData {
  const ts = 1_764_000_000_000; // 固定种子时间戳，保证内置题稳定
  return {
    id,
    name,
    size,
    regionOf: rectangleRegionOf(size),
    givens: givens.slice(),
    builtin: true,
    createdAt: ts,
    updatedAt: ts,
    ...extra,
  };
}

/** 随应用发布的内置题册（首次启动种子进 IndexedDB） */
export function builtinPuzzles(): PuzzleData[] {
  return [
    makePuzzle('builtin-4-canonical', '入门 4 盘 · 规范解删一格', 4, BUILTIN_4_GIVENS),
    makePuzzle('builtin-4-empty', '空白 4 盘 · 多解演示', 4, EMPTY_4_GIVENS),
    makePuzzle('builtin-4-conflict', '样例 · 同行两个 1（直接冲突）', 4, CONFLICT_4_GIVENS),
    makePuzzle('builtin-4-unsat', '样例 · 无直接重复但无解', 4, UNSAT_4_GIVENS),
    makePuzzle('builtin-9-classic', '少线索 9 盘 · 经典 30 线索', 9, CLASSIC_9_GIVENS),
    makePuzzle('builtin-16-nearfull', '近满 16 盘 · 只缺 10 格', 16, NEARFULL_16_GIVENS),
  ];
}
