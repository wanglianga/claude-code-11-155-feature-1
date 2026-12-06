// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { solvePuzzle } from './solver';
import { rectangleRegionOf } from './geometry';
import {
  addCellToCage,
  cageBoundaryAt,
  cageIndexOfCell,
  createCage,
  dropEmptyCages,
  normalizeCageCells,
  removeCellFromCages,
  validateCages,
} from './cages';
import { enumerateCageTuples, propagateCages, runCageDP } from './cagePropagation';
import {
  CANONICAL_4_SOLUTION,
  CLASSIC_9_GIVENS,
  CLASSIC_9_SOLUTION,
  KILLER_4_CAGES,
  KILLER_4_IMPOSSIBLE_SUM2_CAGE,
  KILLER_4_LOCAL_ONLY_CAGES,
  KILLER_4_SUM3_CAGE,
  KILLER_9_CAGES,
  KILLER_9_LONG_CAGE,
  KILLER_9_SHORT_CAGE,
  UNSAT_4_GIVENS,
} from './fixtures';
import type { KillerCage } from './types';

const R4 = rectangleRegionOf(4);
const R9 = rectangleRegionOf(9);

describe('和笼结构校验与编辑纯操作', () => {
  it('内置 4/9 笼编排全部四邻连通、不重叠、规模≤N、目标和为正整数', () => {
    expect(validateCages(4, KILLER_4_CAGES).ok).toBe(true);
    const v9 = validateCages(9, KILLER_9_CAGES);
    expect(v9.ok, v9.errors.join(';')).toBe(true);
    expect(v9.connected.every(Boolean)).toBe(true);
  });

  it('识别重叠、不连通、超规模与非法目标和', () => {
    const overlap: KillerCage[] = [
      { id: 'a', cells: [0, 1], sum: 3 },
      { id: 'b', cells: [1, 2], sum: 5 }, // 格 1 重叠
    ];
    const vo = validateCages(4, overlap);
    expect(vo.ok).toBe(false);
    expect(vo.overlapCells).toContain(1);

    const disconnected: KillerCage[] = [{ id: 'a', cells: [0, 3], sum: 4 }]; // 对角不相邻
    expect(validateCages(4, disconnected).connected[0]).toBe(false);

    const oversized: KillerCage[] = [{ id: 'a', cells: [0, 1, 2, 3, 4], sum: 10 }];
    const vz = validateCages(4, oversized);
    expect(vz.oversized).toEqual([0]);

    const badSum: KillerCage[] = [{ id: 'a', cells: [0], sum: 0 }];
    expect(validateCages(4, badSum).badSum).toEqual([0]);
  });

  it('加格自动从旧笼移除并按行优先重建格序（不套用旧元组）', () => {
    let cages: KillerCage[] = [
      { id: 'a', cells: [0, 1], sum: 3 },
      { id: 'b', cells: [5, 9], sum: 4 },
    ];
    cages = addCellToCage(cages, 'b', 1); // 1 从 a 移到 b
    const a = cages.find((c) => c.id === 'a')!;
    const b = cages.find((c) => c.id === 'b')!;
    expect(a.cells).toEqual([0]);
    expect(b.cells).toEqual([1, 5, 9]); // 行优先重排
    expect(normalizeCageCells([9, 1, 5, 1])).toEqual([1, 5, 9]);

    const removed = removeCellFromCages(cages, 5);
    expect(removed.find((c) => c.id === 'b')!.cells).toEqual([1, 9]);
    const { cages: created, id } = createCage(removed, 7);
    expect(id).toBe('cage-1');
    expect(dropEmptyCages([...created, { id: 'empty', cells: [], sum: 1 }]).some((c) => c.id === 'empty')).toBe(false);
  });

  it('笼边界只在入笼格与邻格归属不同处画出，无笼格不画', () => {
    const idx = cageIndexOfCell(4, KILLER_4_CAGES);
    // cell 0 属于笼1，右邻 cell 1 同笼 → 不画；下邻 cell 4 属于另一笼 → 画
    expect(cageBoundaryAt(4, idx, 0, 'right')).toBe(false);
    expect(cageBoundaryAt(4, idx, 0, 'bottom')).toBe(true);
    // cell 2 无笼 → 不画
    expect(cageBoundaryAt(4, idx, 2, 'right')).toBe(false);
  });
});

describe('短笼：合法排列直接列尽 + 位置域不同', () => {
  it('4盘两格和3只许 (1,2)/(2,1)；和2无解，绝不用 (1,1) 放行', () => {
    const dom3 = [[1, 2, 3, 4], [1, 2, 3, 4]];
    const tuples3 = enumerateCageTuples(4, dom3, 3);
    expect(tuples3).toEqual([[1, 2], [2, 1]]);

    const dp3 = runCageDP(4, dom3, 3);
    expect(dp3.tupleCount).toBe(2);
    expect(dp3.feasible).toBe(true);
    expect(dp3.support[0].sort()).toEqual([1, 2]);
    expect(dp3.support[1].sort()).toEqual([1, 2]);

    const dom2 = [[1, 2, 3, 4], [1, 2, 3, 4]];
    const tuples2 = enumerateCageTuples(4, dom2, 2);
    expect(tuples2).toEqual([]); // (1,1) 因笼内不重复被禁止
    const dp2 = runCageDP(4, dom2, 2);
    expect(dp2.feasible).toBe(false);
    expect(dp2.tupleCount).toBe(0);
    expect(dp2.support[0]).toEqual([]);
    expect(dp2.support[1]).toEqual([]);
  });

  it('第一格填 2 强制第二格为 1（逐位置域，而非无序子集）', () => {
    // 位置0 已落定 2 → 域退化为单值；位置1 仍为 1..4
    const dp = runCageDP(4, [[2], [1, 2, 3, 4]], 3);
    expect(dp.support[0]).toEqual([2]);
    expect(dp.support[1]).toEqual([1]);
    // 位置1 取 2/3/4 都无支持
    expect(propagateCages(
      4,
      R4,
      [KILLER_4_SUM3_CAGE],
      [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ).perCage[0].positionSupport[1]).toEqual([1]);
  });
});

describe('9盘长笼 DP：状态驻留、支持复查与逐步填入/撤回', () => {
  const empty9 = new Array(81).fill(0);

  it('6格和30长笼在空盘上有多个合法有序赋值，DP 合并前缀状态并报告驻留', () => {
    const report = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9);
    const cage = report.perCage[0];
    expect(cage.locallyFeasible).toBe(true);
    expect(cage.tupleCount).toBeGreaterThan(1);
    expect(cage.layerStateCounts).toHaveLength(6);
    expect(cage.peakStates).toBeGreaterThanOrEqual(1);
    expect(cage.totalStates).toBeGreaterThanOrEqual(cage.peakStates);
    // 每个位置的支持都是 1..9 的子集且非空
    for (const sup of cage.positionSupport) {
      expect(sup.length).toBeGreaterThan(0);
      expect(sup.length).toBeLessThanOrEqual(9);
    }
  });

  it('2格和10短笼：元组恰为 8 个有序对（排除 (5,5)），填一格后强制搭档，撤回恢复', () => {
    const before = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], empty9).perCage[0];
    expect(before.tupleCount).toBe(8); // (1,9)(2,8)(3,7)(4,6)(6,4)(7,3)(8,2)(9,1)
    expect(before.positionSupport[0].sort()).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);

    // 逐步填入：cell 1（笼内位置0）填 3 → 搭档 cell 10 必须是 7
    const filled = empty9.slice();
    filled[1] = 3;
    const after = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], filled).perCage[0];
    expect(after.tupleCount).toBe(1);
    expect(after.positionSupport[1]).toEqual([7]);
    expect(after.settledSum).toBe(3);
    expect(after.remainingSum).toBe(7);

    // 撤回一格 → 与填入前完全一致（旧排除不残留）
    const restored = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], empty9).perCage[0];
    expect(restored.positionSupport).toEqual(before.positionSupport);
    expect(restored.tupleCount).toBe(before.tupleCount);
    expect(restored.layerStateCounts).toEqual(before.layerStateCounts);
  });

  it('长笼逐步填入/撤回：支持随候选缩减而收窄，撤回后逐位置支持与驻留复原', () => {
    const before = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9).perCage[0];

    // 在长笼首格 cell5 填入其解值 8
    const step1 = empty9.slice();
    step1[5] = 8;
    const r1 = propagateCages(9, R9, [KILLER_9_LONG_CAGE], step1).perCage[0];
    expect(r1.positionSupport[0]).toEqual([8]);
    expect(r1.tupleCount).toBeLessThan(before.tupleCount);
    // 驻留状态数应随前缀固定而变化（层0之后状态更少或相等）
    expect(r1.layerStateCounts[0]).toBeLessThanOrEqual(before.layerStateCounts[0]);

    // 再填一个错误数字 9 到 cell6（与 cell5 不同但最终凑不出和/或重复）→ 出现无支持值或局部无解
    const step2 = step1.slice();
    step2[6] = 9;
    const r2 = propagateCages(9, R9, [KILLER_9_LONG_CAGE], step2).perCage[0];
    // cell6=9 在该笼完整解中也是 9，但剩余四格需凑 30-8-9=13；仍可能局部可行
    // 关键不变量：报告的每个无支持值确实不在支持集中
    for (const u of r2.unsupported) {
      expect(r2.positionSupport[u.position]).not.toContain(u.digit);
    }

    // 撤回全部填写 → 与最初报告逐字段一致
    const restored = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9).perCage[0];
    expect(restored.positionSupport).toEqual(before.positionSupport);
    expect(restored.layerStateCounts).toEqual(before.layerStateCounts);
    expect(restored.peakStates).toBe(before.peakStates);
    expect(restored.tupleCount).toBe(before.tupleCount);
  });

  it('完整解线索下长笼只剩唯一元组（即解本身），错误定值被报为无支持', () => {
    const full = propagateCages(9, R9, [KILLER_9_LONG_CAGE], CLASSIC_9_SOLUTION).perCage[0];
    expect(full.tupleCount).toBe(1);
    expect(full.locallyFeasible).toBe(true);
    expect(full.positionSupport.map((sup, p) => sup[0])).toEqual(
      KILLER_9_LONG_CAGE.cells.map((cell) => CLASSIC_9_SOLUTION[cell]),
    );

    // 把首格改成错误值 9：该值无支持（笼内重复/和被破坏）
    const wrong = CLASSIC_9_SOLUTION.slice();
    wrong[5] = 9;
    const bad = propagateCages(9, R9, [KILLER_9_LONG_CAGE], wrong).perCage[0];
    expect(bad.unsupported.some((u) => u.cell === 5 && u.digit === 9)).toBe(true);
  });

  it('全盘无支持值被扁平化到 unsupportedByCell，且局部有解不等于全盘可解', () => {
    // UNSAT_4_GIVENS 基础约束本身无解；叠加的两个笼单独看都可满足
    const report = propagateCages(4, R4, KILLER_4_LOCAL_ONLY_CAGES, UNSAT_4_GIVENS);
    expect(report.perCage.every((c) => c.locallyFeasible)).toBe(true);
    const global = solvePuzzle(4, R4, UNSAT_4_GIVENS, { cages: KILLER_4_LOCAL_ONLY_CAGES });
    expect(global.status).toBe('unsat'); // 笼没排除，但行/列/宫联合后全盘无解
  });

  it('逐步填入/撤回演示：打印 9盘长笼与短笼的元组、DP 驻留与每位置支持复查', () => {
    const empty9 = new Array(81).fill(0);
    const log: string[] = [];

    // 短笼 2格和10：空 → 填 cell1=3 → 撤回
    let r = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], empty9).perCage[0];
    log.push(`短笼[1,10]和10 空盘: 元组=${r.tupleCount} 驻留峰值=${r.peakStates} 各层=${r.layerStateCounts.join(',')} 位置0支持=[${r.positionSupport[0].join(',')}]`);
    const v1 = empty9.slice(); v1[1] = 3;
    r = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], v1).perCage[0];
    log.push(`短笼 填入R1C2=3: 元组=${r.tupleCount} 已定和=${r.settledSum} 余量=${r.remainingSum} 位置1支持=[${r.positionSupport[1].join(',')}]`);
    r = propagateCages(9, R9, [KILLER_9_SHORT_CAGE], empty9).perCage[0];
    log.push(`短笼 撤回后: 元组=${r.tupleCount} 各层=${r.layerStateCounts.join(',')}（与空盘一致即恢复）`);

    // 长笼 6格和30：空 → 填首格 cell5=8 → 撤回
    let g = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9).perCage[0];
    log.push(`长笼6格和30 空盘: 元组=${g.tupleCount} 驻留峰值=${g.peakStates} 状态总数=${g.totalStates} 各层状态=${g.layerStateCounts.join(',')}`);
    const v2 = empty9.slice(); v2[5] = 8;
    g = propagateCages(9, R9, [KILLER_9_LONG_CAGE], v2).perCage[0];
    log.push(`长笼 填入R1C6=8: 元组=${g.tupleCount} 驻留峰值=${g.peakStates} 各层状态=${g.layerStateCounts.join(',')} 位置0支持=[${g.positionSupport[0].join(',')}] 无支持项=${g.unsupported.length}`);
    g = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9).perCage[0];
    log.push(`长笼 撤回后: 元组=${g.tupleCount} 驻留峰值=${g.peakStates} 各层状态=${g.layerStateCounts.join(',')}（恢复）`);

    // eslint-disable-next-line no-console
    console.log('\n===== 和笼逐步填入/撤回 DP 复查 =====\n' + log.join('\n') + '\n');

    // 关键可断言不变量
    expect(r.tupleCount).toBe(8);
    const restored = propagateCages(9, R9, [KILLER_9_LONG_CAGE], empty9).perCage[0];
    const afterFill = propagateCages(9, R9, [KILLER_9_LONG_CAGE], v2).perCage[0];
    expect(afterFill.tupleCount).toBeLessThan(restored.tupleCount);
    expect(afterFill.positionSupport[0]).toEqual([8]);
  });
});

describe('DLX 求解器接入笼约束', () => {
  it('无笼时引擎统计与行为完全保持向后兼容', () => {
    const out = solvePuzzle(4, R4, new Array(16).fill(0));
    expect(out.stats.cageConstraintNodes).toBe(0);
    expect(out.stats.cageAssociationLinks).toBe(0);
    expect(out.stats.constraintNodes).toBe(64);
    expect(out.stats.associationLinks).toBe(256);
    expect(out.status).toBe('multi');
  });

  it('杀手9盘（经典30线索+和笼）仍唯一，且解同时满足全部笼', () => {
    const out = solvePuzzle(9, R9, CLASSIC_9_GIVENS, { cages: KILLER_9_CAGES });
    expect(out.status).toBe('unique');
    expect(out.solutions[0]).toEqual(CLASSIC_9_SOLUTION);
    // 笼不建精确覆盖列；通过搜索状态上的 DP 复查/剪枝计数体现笼参与
    expect(out.stats.cageConstraintNodes).toBe(0);
    expect(out.stats.cagePruneChecks).toBeGreaterThan(0);
    for (const cage of KILLER_9_CAGES) {
      const vals = cage.cells.map((cell) => out.solutions[0][cell]);
      expect(new Set(vals).size).toBe(vals.length); // 笼内不重复
      expect(vals.reduce((a, b) => a + b, 0)).toBe(cage.sum); // 和正确
    }
  });

  it('杀手4盘：和3笼 + 跨宫笼 + 单格笼联合求解，每笼约束都成立', () => {
    const out = solvePuzzle(4, R4, new Array(16).fill(0), { cages: KILLER_4_CAGES });
    expect(out.status === 'unique' || out.status === 'multi').toBe(true);
    const board = out.solutions[0];
    for (const cage of KILLER_4_CAGES) {
      const vals = cage.cells.map((cell) => board[cell]);
      expect(new Set(vals).size).toBe(vals.length);
      expect(vals.reduce((a, b) => a + b, 0)).toBe(cage.sum);
    }
    // 单格笼 cell15 强制为 1
    expect(board[15]).toBe(1);
  });

  it('两格和2笼在预处理阶段即判 cage-unsat（(1,1) 不放行）', () => {
    const out = solvePuzzle(4, R4, new Array(16).fill(0), { cages: [KILLER_4_IMPOSSIBLE_SUM2_CAGE] });
    expect(out.status).toBe('unsat');
    expect(out.reason).toBe('cage-unsat');
  });

  it('笼结构非法时返回 invalid-cages 而不是崩溃', () => {
    const bad: KillerCage[] = [{ id: 'x', cells: [0, 3], sum: 4 }]; // 不连通
    const out = solvePuzzle(4, R4, new Array(16).fill(0), { cages: bad });
    expect(out.status).toBe('unknown');
    expect(out.reason).toBe('invalid-cages');
  });

  it('已落定笼内重复数字传播为 settledConflict 且无支持', () => {
    const values = CANONICAL_4_SOLUTION.slice();
    values[0] = 2;
    values[1] = 2; // 笼 [0,1] 和3 内出现两个 2（和=4≠3 且重复）
    const report = propagateCages(4, R4, [KILLER_4_SUM3_CAGE], values).perCage[0];
    expect(report.settledConflict).toBe(true);
    expect(report.locallyFeasible).toBe(false);
  });
});
