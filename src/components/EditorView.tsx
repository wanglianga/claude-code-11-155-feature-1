// 编辑视图：画区域（点击/拖拽归属、N 区 × N 格 × 四邻连通实时校验、矩形模板）、
// 填给定线索、编和笼（四邻连通/不重叠/≤N 格/正整数目标和、改边界即重建格序与约束）、切换 N、撤销；
// 可直接跑求解判定（基础全异 + 所有笼同时成立）并把首解写回线索辅助出题。
import { useMemo, useRef, useState } from 'react';
import type { KillerCage, PuzzleData } from '../engine/types';
import {
  REGION_COLORS,
  assignCellToRegion,
  rectangleRegionOf,
  validateRegions,
} from '../engine/geometry';
import {
  addCellToCage,
  createCage,
  deleteCage,
  dropEmptyCages,
  removeCellFromCages,
  setCageSum,
  validateCages,
} from '../engine/cages';
import { propagateCages } from '../engine/cagePropagation';
import { Board, type BoardTool } from './Board';
import { NumberPad } from './NumberPad';
import { SolvePanel } from './SolvePanel';
import { CagePanel } from './CagePanel';
import { useSolveController } from '../state/useSolveController';

interface EditorViewProps {
  puzzle: PuzzleData;
  dirty: boolean;
  onChange: (next: PuzzleData) => void;
  onSave: () => void;
  onSaveAndPlay: () => void;
  onPrint: () => void;
}

export function EditorView({ puzzle, dirty, onChange, onSave, onSaveAndPlay, onPrint }: EditorViewProps) {
  const { size: n, regionOf, givens } = puzzle;
  const cages: KillerCage[] = puzzle.cages ?? [];
  const [tool, setTool] = useState<BoardTool>('region');
  const [activeRegion, setActiveRegion] = useState(0);
  const [activeCageId, setActiveCageId] = useState<string | null>(cages[0]?.id ?? null);
  const [selected, setSelected] = useState<number | null>(0);
  const [past, setPast] = useState<PuzzleData[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const gestureSnapshot = useRef<PuzzleData | null>(null);

  const solve = useSolveController(n, regionOf, givens, cages);
  const regionCheck = useMemo(() => validateRegions(n, regionOf), [n, regionOf]);
  const cageCheck = useMemo(() => validateCages(n, cages), [n, cages]);

  // 编辑态传播：结构合法才跑 DP；改笼边界后 cages 引用变化即整体重算（不沿用旧元组/状态）
  const cageReport = useMemo(() => {
    if (cages.length === 0 || !cageCheck.ok) return null;
    return propagateCages(n, regionOf, cages, givens);
  }, [n, regionOf, cages, givens, cageCheck.ok]);

  const infeasibleCageCells = useMemo(() => {
    const s = new Set<number>();
    if (!cageReport) return s;
    for (const id of cageReport.infeasibleCageIds) {
      const cage = cages.find((c) => c.id === id);
      if (cage) for (const cell of cage.cells) s.add(cell);
    }
    return s;
  }, [cageReport, cages]);

  const commit = (next: PuzzleData) => {
    setPast((h) => [...h.slice(-59), puzzle]);
    onChange({ ...next, updatedAt: Date.now() });
  };

  const undo = () => {
    setPast((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      onChange({ ...prev, updatedAt: Date.now() });
      return h.slice(0, -1);
    });
  };

  // 画区手势：按下时存一次历史快照，拖拽过程只更新归属
  const handlePaintStart = () => {
    gestureSnapshot.current = puzzle;
    setPast((h) => [...h.slice(-59), puzzle]);
  };
  const handlePaintRegionCell = (cell: number) => {
    if (regionOf[cell] === activeRegion) return;
    onChange({
      ...puzzle,
      regionOf: assignCellToRegion(regionOf, cell, activeRegion),
      updatedAt: Date.now(),
    });
  };

  // 画笼手势：按下记一次历史，拖拽把格加入当前笼（自动从其他笼移出并重建格序）
  const handlePaintCageCell = (cell: number) => {
    if (!activeCageId) return;
    const cage = cages.find((c) => c.id === activeCageId);
    if (!cage || cage.cells.length >= n) {
      if (cage && cage.cells.length >= n && !cage.cells.includes(cell)) {
        setFlash(`每个笼最多 ${n} 格`);
        window.setTimeout(() => setFlash(null), 1800);
      }
      return;
    }
    if (cage.cells.includes(cell)) return;
    onChange({ ...puzzle, cages: addCellToCage(cages, activeCageId, cell), updatedAt: Date.now() });
  };

  const handlePaintCell = (cell: number) =>
    tool === 'cage' ? handlePaintCageCell(cell) : handlePaintRegionCell(cell);

  const handleClueDigit = (d: number) => {
    if (selected === null) return;
    const nextGivens = givens.slice();
    nextGivens[selected] = givens[selected] === d ? 0 : d;
    commit({ ...puzzle, givens: nextGivens });
  };

  const applyRectangleTemplate = () => {
    commit({ ...puzzle, regionOf: rectangleRegionOf(n) });
    setFlash('已套用矩形宫模板（2×2 / 3×3 / 4×4）；仍可继续手动改画。');
    window.setTimeout(() => setFlash(null), 2400);
  };

  const changeSize = (size: 4 | 9 | 16) => {
    if (size === n) return;
    if ((givens.some((v) => v !== 0) || !regionCheck.ok || cages.length > 0) &&
      !window.confirm(`切换到 ${size}×${size} 会重置当前线索、区域划分与和笼，确定继续？`)) {
      return;
    }
    commit({
      ...puzzle,
      size,
      regionOf: rectangleRegionOf(size),
      givens: new Array(size * size).fill(0),
      cages: [],
    });
    setSelected(0);
    setActiveRegion(0);
    setActiveCageId(null);
    solve.reset();
  };

  const clearGivens = () => {
    if (!givens.some((v) => v !== 0)) return;
    if (window.confirm('清空全部给定线索？（区域形状与和笼保留）')) {
      commit({ ...puzzle, givens: new Array(n * n).fill(0) });
    }
  };

  // ---------------- 和笼编辑动作 ----------------
  const activeCage = cages.find((c) => c.id === activeCageId) ?? null;

  const handleNewCage = () => {
    const { cages: next, id } = createCage(cages, 1);
    commit({ ...puzzle, cages: next });
    setActiveCageId(id);
    setTool('cage');
  };
  const handleDeleteCage = (id: string) => {
    commit({ ...puzzle, cages: deleteCage(cages, id) });
    if (activeCageId === id) setActiveCageId(null);
  };
  const handleRemoveSelectedFromCage = () => {
    if (selected === null || !activeCageId) return;
    commit({ ...puzzle, cages: removeCellFromCages(cages, selected) });
  };
  const handleDropEmpty = () => {
    commit({ ...puzzle, cages: dropEmptyCages(cages) });
  };
  const handleSumChange = (raw: string) => {
    if (!activeCageId) return;
    const v = Number(raw);
    if (raw === '' || !Number.isFinite(v)) return;
    commit({ ...puzzle, cages: setCageSum(cages, activeCageId, Math.max(1, Math.trunc(v))) });
  };
  const selectCage = (id: string) => {
    setActiveCageId(id);
    setTool('cage');
  };

  return (
    <div className="work-grid">
      <section className="board-column">
        <div className="board-card">
          <div className="editor-toolbar">
            <div className="mode-segment">
              <button
                type="button"
                className={tool === 'region' ? 'active mode-trial' : ''}
                onClick={() => setTool('region')}
              >
                ① 画区域
              </button>
              <button
                type="button"
                className={tool === 'clue' ? 'active mode-fill' : ''}
                onClick={() => setTool('clue')}
              >
                ② 填给定线索
              </button>
              <button
                type="button"
                className={tool === 'cage' ? 'active mode-cage' : ''}
                onClick={() => setTool('cage')}
              >
                ③ 编和笼
              </button>
            </div>
            <button type="button" className="btn btn-sm" onClick={undo} disabled={past.length === 0}>
              ↶ 撤销编辑
            </button>
          </div>

          {!regionCheck.ok && (
            <div className="banner banner-conflict" role="alert">
              <b>区域形状尚未合法：</b>
              <span>{regionCheck.errors.join('；')}</span>
              <span className="banner-hint">区域合法后才能求解判定与发布为合法题。</span>
            </div>
          )}
          {regionCheck.ok && (
            <div className="banner banner-info">
              区域结构合法：恰 {n} 区、每区 {n} 格、全部四邻连通、无漏归/多归。
            </div>
          )}
          {!cageCheck.ok && (
            <div className="cage-error-banner" role="alert">
              <b>和笼结构尚未合法：</b>
              <span>{cageCheck.errors.join('；')}</span>
              <div className="banner-hint">笼必须四邻连通、互不重叠、每笼 1–{n} 格且目标和为正整数；允许部分格不入笼。</div>
            </div>
          )}
          {cageReport && cageReport.infeasibleCageIds.length > 0 && (
            <div className="cage-error-banner" role="alert">
              <b>{cageReport.infeasibleCageIds.length} 个和笼在当前线索下无合法赋值</b>
              （笼内不重复且和正确的有序赋值不存在；结构合法但约束无解，完整求解会判无解）。
            </div>
          )}
          {flash && <div className="banner banner-info">{flash}</div>}

          <Board
            n={n}
            regionOf={regionOf}
            givens={givens}
            entries={new Array(n * n).fill(0)}
            notes={Array.from({ length: n * n }, () => [])}
            cages={cages}
            selected={selected}
            tool={tool}
            paintRegion={tool === 'region' ? activeRegion : null}
            selectedCageId={activeCageId}
            unsupportedByCell={cageReport?.unsupportedByCell}
            infeasibleCageCells={infeasibleCageCells}
            overlay={solve.overlay}
            onSelectCell={setSelected}
            onSelectCage={selectCage}
            onPaintStart={handlePaintStart}
            onPaintCell={handlePaintCell}
          />

          <div className="board-legend">
            <span>编辑模式：线索以粗体深色显示；区域底色即归属，粗线为区域边界；橙色虚线为和笼边界，左上角数字为目标和。</span>
          </div>
        </div>
      </section>

      <aside className="side-column">
        <div className="card editor-meta-card">
          <h3>题目设置</h3>
          <label className="field-label">
            题面名称
            <input
              className="text-input"
              value={puzzle.name}
              onChange={(e) => onChange({ ...puzzle, name: e.target.value, updatedAt: Date.now() })}
              maxLength={60}
            />
          </label>
          <div className="field-label">
            阶数 N（数字 1–N）
            <div className="new-size-row">
              {([4, 9, 16] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  className={'btn btn-sm' + (n === size ? ' btn-primary' : '')}
                  onClick={() => changeSize(size)}
                >
                  {size}×{size}
                </button>
              ))}
            </div>
          </div>
          <div className="save-row">
            <button type="button" className="btn btn-primary" onClick={onSave}>
              保存到题册{dirty ? '（有未保存修改）' : '（已保存）'}
            </button>
            <button type="button" className="btn btn-soft" onClick={onSaveAndPlay}>
              保存并进入试玩
            </button>
          </div>
          <div className="save-row">
            <button type="button" className="btn btn-sm" onClick={onPrint}>导出可打印题面</button>
          </div>
        </div>

        <div className="card region-card">
          <h3>区域编辑（{n} 区 × 每区 {n} 格）</h3>
          <button type="button" className="btn btn-sm btn-block" onClick={applyRectangleTemplate}>
            套用矩形宫模板（自带模板）
          </button>
          <ul className="region-list">
            {Array.from({ length: n }, (_, reg) => {
              const size = regionCheck.sizes[reg] ?? 0;
              const connected = regionCheck.connected[reg];
              const active = activeRegion === reg;
              return (
                <li key={reg}>
                  <button
                    type="button"
                    className={'region-item' + (active ? ' is-active' : '')}
                    onClick={() => {
                      setActiveRegion(reg);
                      setTool('region');
                    }}
                  >
                    <span className="region-swatch" style={{ background: REGION_COLORS[reg % REGION_COLORS.length] }} />
                    <span className="region-item-label">第 {reg + 1} 区</span>
                    <span className={'region-size' + (size === n ? ' ok' : ' bad')}>{size} 格</span>
                    <span className={'region-conn' + (connected ? ' ok' : ' bad')}>
                      {connected ? '连通 ✓' : '不连通 ✗'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="muted">
            选中一个区域后，在棋盘上点击或按住拖动即可把格子改派给它；每格只有一个归属，改派会自动从旧区移除。
          </p>
        </div>

        <div className="card cage-editor-card">
          <h3>和笼编排（笼内不重复 · 目标和）</h3>
          <div className="cage-editor-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={handleNewCage}>＋ 新建笼</button>
            <button type="button" className="btn btn-sm" onClick={handleDropEmpty}>清理空笼</button>
            <button type="button" className="btn btn-sm" onClick={handleRemoveSelectedFromCage} disabled={!activeCageId || selected === null}>
              把选中格移出笼
            </button>
          </div>
          {activeCage ? (
            <div className="field-label">
              当前笼（{activeCage.cells.length} 格）目标和
              <input
                className="cage-sum-input"
                type="number"
                min={1}
                value={activeCage.sum}
                onChange={(e) => handleSumChange(e.target.value)}
              />
            </div>
          ) : (
            <p className="muted">尚未选择笼：点「＋ 新建笼」，或点棋盘上的橙色目标和标签选择已有笼。</p>
          )}
          <ul className="cage-list">
            {cages.map((cage) => {
              const active = cage.id === activeCageId;
              const localErr = cageCheck.cageErrors[cages.indexOf(cage)];
              const prop = cageReport?.perCage.find((p) => p.cageId === cage.id);
              return (
                <li key={cage.id}>
                  <div className={'cage-item' + (active ? ' is-active' : '') + (prop && !prop.locallyFeasible ? ' is-infeasible' : '')}>
                    <button type="button" className="cage-item-pick" onClick={() => selectCage(cage.id)}>
                      <span className="cage-item-sum">{cage.sum}</span>
                      <span className="cage-item-label">{cage.cells.length} 格{localErr && localErr.length ? ' · 结构错' : ''}</span>
                      <span className={'cage-item-state ' + (prop ? (prop.locallyFeasible ? 'ok' : 'bad') : 'muted')}>
                        {prop ? (prop.locallyFeasible ? '未排除' : '无解') : '—'}
                      </span>
                    </button>
                    <button type="button" className="btn btn-xs btn-danger-ghost" onClick={() => handleDeleteCage(cage.id)}>删</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted">
            选中笼后在棋盘点/拖格子即加入（自动从其他笼移出，格序按行优先重建，旧合法元组不会被套用）；
            改边界或目标和后，笼传播与求解都按新约束重新计算。
          </p>
          {cageReport && (
            <CagePanel
              n={n}
              cages={cages}
              report={cageReport}
              selectedCageId={activeCageId}
              onSelectCage={selectCage}
              showList={false}
            />
          )}
        </div>

        <div className="card pad-card">
          <h3>给定线索</h3>
          <p className="muted">切到「② 填给定线索」后，选中格并点数字；再点同一数字清除。给定在试玩中锁定。</p>
          <NumberPad n={n} mode="fill" selectedCell={selected} onDigit={handleClueDigit} />
          <div className="tool-buttons">
            <button type="button" className="btn btn-sm" onClick={clearGivens}>清空全部线索</button>
          </div>
        </div>

        <SolvePanel controller={solve} onApplyGivens={(sol) => commit({ ...puzzle, givens: sol.slice() })} hasCages={cages.length > 0} />
      </aside>
    </div>
  );
}
