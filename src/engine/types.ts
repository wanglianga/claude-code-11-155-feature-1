// 数独工作台核心领域类型（引擎与 UI 共用，不依赖 React / DOM）

/** 支持的阶数：4 / 9 / 16，数字范围 1..N */
export type NSize = 4 | 9 | 16;

export const SIZES: readonly NSize[] = [4, 9, 16];

export function isNSize(n: number): n is NSize {
  return n === 4 || n === 9 || n === 16;
}

/**
 * 题目（题册中的真实数据）。
 * - regionOf[i]：第 i 个格（行优先，i = r*N+c）所属区域编号 0..N-1。
 *   区域由编辑者画出；矩形宫只是可以一键套用的模板。
 * - givens[i]：给定线索，0 表示空格，否则 1..N。给定在试玩中锁定。
 * 题册只持久化这两类真实数据（外加名称/时间戳），不存任何搜索试值。
 */
export interface PuzzleData {
  id: string;
  name: string;
  size: NSize;
  regionOf: number[];
  givens: number[];
  /**
   * 杀手数独「和笼」编排（可选；旧题册数据无此字段即视为无笼）。
   * 每笼为四邻连通、互不重叠的格集 + 正整数目标和，笼内数字不得重复；
   * 允许部分格不属于任何笼。cells 为有序格索引（编辑改边界后按行优先重排，
   * 引擎不持久化任何排列/状态，全部随当前格序与候选域重算）。
   */
  cages?: KillerCage[];
  /** 内置样例（随代码发布并首次种子进 IndexedDB） */
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * 和笼：一组四邻连通且不与其他笼重叠的格，目标和为正整数。
 * 笼内必须放互不相同的数字且和恰为 sum；格数 1..N。
 */
export interface KillerCage {
  id: string;
  /** 笼内格索引（有序；默认行优先，DP 的“位置”即此数组下标） */
  cells: number[];
  /** 正整数目标和 */
  sum: number;
}

/** 和笼结构校验结果（连通 / 不重叠 / 规模 / 目标和合法性） */
export interface CageValidation {
  ok: boolean;
  errors: string[];
  /** 与 cages 同序的每笼错误信息（空数组表示该笼结构合法） */
  cageErrors: string[][];
  /** 与 cages 同序：每笼是否四邻连通（单格笼视为连通） */
  connected: boolean[];
  /** 被两个及以上笼同时占用的格 */
  overlapCells: number[];
  /** 含越界格或重复格的笼下标 */
  badMembership: number[];
  /** 格数超过 N 的笼下标 */
  oversized: number[];
  /** 目标和不是正整数的笼下标 */
  badSum: number[];
}

/** 玩家进度：与题目分开存储，只含玩家填写与候选笔记 */
export interface PlayerProgress {
  puzzleId: string;
  /** 玩家填写值（不含给定），0 = 未填 */
  entries: number[];
  /** 每格的候选笔记数字（升序）；笔记不参与求解约束 */
  notes: number[][];
  updatedAt: number;
}

export type SolveStatus = 'unsat' | 'unique' | 'multi' | 'unknown';

export interface ConflictItem {
  /** 冲突涉及的格索引 */
  cells: number[];
  digit: number;
  unit: 'row' | 'col' | 'region';
  /** row/col 为行/列号；region 为区域编号 */
  index: number;
}

export interface Excluder {
  cell: number;
  digit: number;
  unit: 'row' | 'col' | 'region';
  index: number;
  /** 该排除值来自哪一层：给定 / 玩家填写 / 临时试算 */
  source: 'given' | 'entry' | 'trial';
}

/** DLX 精确覆盖引擎的真实运行统计（基准报告直接取自这里） */
export interface EngineStats {
  n: number;
  /** 四类约束节点总数 = 4*N^2 */
  constraintNodes: number;
  constraintBreakdown: { cell: number; rowDigit: number; colDigit: number; regionDigit: number };
  /** 可选放置 (r,c,d) 总数 = N^3 */
  optionNodes: number;
  /** 选项-约束关联边总数 = 4*N^3（每个放置挂 4 个约束） */
  associationLinks: number;
  /** 给定预处理阶段因覆盖线索而解除的关联边数 */
  clueSetupLinkDeletions: number;
  /** 预处理后仍存活的关联边数 */
  activeLinksAfterClues: number;
  /** 预处理后各约束列规模（最小/最大），反映“局部域” */
  columnSizeMinAfterClues: number;
  columnSizeMaxAfterClues: number;
  /** 按当前给定计算的每格位域大小（空格；已填格记 0） */
  cellDomainSizes: number[];
  cellDomainSum: number;
  cellDomainMin: number;
  /** 搜索阶段 cover 约束次数 */
  coverCalls: number;
  /** 搜索阶段解除的关联边（删候选/删关联）次数 */
  searchLinkDeletions: number;
  /** 递归进入的搜索状态数 */
  searchNodes: number;
  /** 做过 MRV 分支选择的状态数 */
  branchPoints: number;
  /** 实际尝试的分支（候选行）总数 */
  branches: number;
  /** 最大递归深度 = 同时存活的试值层数 / 最大搜索状态深度 */
  maxDepth: number;
  elapsedMs: number;
  /** 触及分支预算上限（UI 保护，基准不设限） */
  budgetExceeded: boolean;
  /** 实际找到的完成盘数（上限 2） */
  solutionsFound: number;
  /** 笼不建精确覆盖列（全异是至多一次、和是算术关系），此口径恒为 0，仅保留字段位置 */
  cageConstraintNodes?: number;
  /** 笼不挂精确覆盖关联边，此口径恒为 0，仅保留字段位置 */
  cageAssociationLinks?: number;
  /** 搜索中触发笼 DP 可行性复查的次数（含根状态与完整盘终检） */
  cagePruneChecks?: number;
  /** 因笼局部无解而被剪掉的搜索状态数 */
  cagePrunes?: number;
}

export interface SolveOutcome {
  status: SolveStatus;
  /** 至多两份不同完成盘；status=unique 时长度 1，multi 时长度 2 */
  solutions: number[][];
  stats: EngineStats;
  /** unsat / unknown 的人类可读原因码 */
  reason?:
    | 'invalid-regions'
    | 'invalid-cages'
    | 'cage-unsat'
    | 'direct-conflict'
    | 'exhausted'
    | 'branch-budget'
    | 'empty-domain';
  message?: string;
}

/** 试算栈中的一层临时假设（仅内存，绝不持久化） */
export interface TrialLayer {
  id: number;
  cell: number;
  digit: number;
}

/** 单个笼在当前各格域下的传播复查结果 */
export interface CagePropagation {
  /** 笼 id */
  cageId: string;
  /** 笼目标和 */
  targetSum: number;
  /** 笼内格（有序位置） */
  cells: number[];
  /** 已落定数字之和（给定 + 玩家填写 + 试算的当前值） */
  settledSum: number;
  /** 尚未落定的位置还需凑出的余量 = 目标和 - 已定和 */
  remainingSum: number;
  /** 每个位置（对应 cells 下标）当前有支持的数字升序列表；已落定格为空数组 */
  positionSupport: number[][];
  /**
   * 无支持的 (位置, 数字)：该数字属于该格当前行列区域，但不存在任何一份
   * 满足“各格域、笼内不重复、和正确”的有序赋值能把它放在该位置。
   */
  unsupported: Array<{ cell: number; position: number; digit: number }>;
  /** 该笼是否至少存在一份完整有序赋值（局部可满足；不代表全盘可解） */
  locallyFeasible: boolean;
  /** 无解原因（locallyFeasible=false 时给出人类可读说明） */
  infeasibleReason?: string;
  /** 已落定数字彼此重复或不在域内（硬性违法，即便和凑对也不行） */
  settledConflict: boolean;
  /** DP 驻留统计：各位置层上存活的（已用数字位集, 累计和）状态数 */
  layerStateCounts: number[];
  /** 整个 DP 过程中同时存活过的最大状态数（驻留峰值） */
  peakStates: number;
  /** DP 状态总数（各层存活状态数之和） */
  totalStates: number;
  /** 合法有序赋值（元组）总数；规模大时只做计数，不物化 */
  tupleCount: number;
}

/** 全盘笼传播汇总（只表达笼内局部约束，不宣布全盘可解） */
export interface CageBoardReport {
  /** 与 cages 同序的逐笼复查 */
  perCage: CagePropagation[];
  /** 所有笼中无支持的 (格, 数字) 扁平化列表，供棋盘/键盘直接标灰 */
  unsupportedByCell: Map<number, Set<number>>;
  /** 出现局部无解（含已落定重复）的笼 id */
  infeasibleCageIds: string[];
  /** 无支持值涉及的格集合（高亮用） */
  unsupportedCells: Set<number>;
  /** 累计 DP 驻留峰值（所有笼的 peakStates 之和） */
  totalPeakStates: number;
}
