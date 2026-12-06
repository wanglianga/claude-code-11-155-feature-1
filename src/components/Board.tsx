// React 棋盘：给定 / 玩家填写 / 候选笔记 / 临时试值 / 求解覆盖层严格分层；
// 区域形状只来自 regionOf，粗边界由相邻归属实时计算；
// 杀手和笼以 SVG 虚线覆盖层 + 锚点目标和标签表达，笼边同样按当前 cages 实时计算。
import { useEffect, useMemo, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { KillerCage, TrialLayer } from '../engine/types';
import { REGION_COLORS, regionBoundaryAt, rowOf, colOf } from '../engine/geometry';
import { cageAnchor, cageBoundaryAt, cageIndexOfCell } from '../engine/cages';
import type { BoardOverlay } from '../state/useSolveController';

export type BoardTool = 'play' | 'clue' | 'region' | 'cage';

export interface BoardProps {
  n: number;
  regionOf: number[];
  givens: number[];
  entries: number[];
  notes: number[][];
  trialStack?: readonly TrialLayer[];
  /** 杀手和笼编排（可选；无笼即不画笼边/标签） */
  cages?: readonly KillerCage[];
  selected: number | null;
  tool?: BoardTool;
  /** 画区工具下当前选中的区域编号 */
  paintRegion?: number | null;
  /** 当前选中的和笼 id（高亮其格集） */
  selectedCageId?: string | null;
  /** 笼传播：每格被笼 DP 判为无支持的数字 */
  unsupportedByCell?: ReadonlyMap<number, ReadonlySet<number>>;
  /** 笼传播：处于“局部无解”笼内的格 */
  infeasibleCageCells?: ReadonlySet<number>;
  conflictCells?: ReadonlySet<number>;
  trialConflictCells?: ReadonlySet<number>;
  traceCells?: ReadonlySet<number>;
  /** 因试算而临时置灰的笔记：cell -> digits */
  tempExcluded?: ReadonlyMap<number, ReadonlySet<number>>;
  overlay?: BoardOverlay | null;
  onSelectCell?: (cell: number) => void;
  /** 点击笼目标和标签时选中该笼 */
  onSelectCage?: (cageId: string) => void;
  /** 画区/画笼：指针在某格按下（手势开始，可用于历史快照） */
  onPaintStart?: (cell: number) => void;
  /** 画区/画笼：指针在某格按下或拖入 */
  onPaintCell?: (cell: number) => void;
  /** 点击格内某个候选笔记（用于候选追溯） */
  onNoteClick?: (cell: number, digit: number) => void;
}

function trialMap(stack?: readonly TrialLayer[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const t of stack ?? []) m.set(t.cell, t.digit);
  return m;
}

export function Board(props: BoardProps) {
  const {
    n,
    regionOf,
    givens,
    entries,
    notes,
    trialStack,
    cages,
    selected,
    tool = 'play',
    paintRegion = null,
    selectedCageId = null,
    unsupportedByCell,
    infeasibleCageCells,
    conflictCells,
    trialConflictCells,
    traceCells,
    tempExcluded,
    overlay,
    onSelectCell,
    onSelectCage,
    onPaintStart,
    onPaintCell,
    onNoteClick,
  } = props;

  const paintingRef = useRef(false);
  const trial = trialMap(trialStack);
  const noteCols = Math.round(Math.sqrt(n)); // 4→2，9→3，16→4

  // 笼归属与笼边覆盖层（无笼时为空）；格序/边界全部按当前 cages 实时计算，不缓存旧元组
  const cageIndex = useMemo(
    () => (cages && cages.length ? cageIndexOfCell(n, cages) : new Array<number>(n * n).fill(-1)),
    [n, cages],
  );
  const selectedCageCells = useMemo(() => {
    const s = new Set<number>();
    const cage = cages?.find((c) => c.id === selectedCageId);
    if (cage) for (const cell of cage.cells) s.add(cell);
    return s;
  }, [cages, selectedCageId]);
  const cageEdges = useMemo(() => buildCageEdges(n, cageIndex), [n, cageIndex]);
  const anchorOfCage = useMemo(() => {
    const m = new Map<string, number>();
    for (const cage of cages ?? []) m.set(cage.id, cageAnchor(cage.cells));
    return m;
  }, [cages]);

  useEffect(() => {
    const stop = () => {
      paintingRef.current = false;
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);

  const handlePointerDown = (cell: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool === 'region' || tool === 'cage') {
      e.preventDefault();
      paintingRef.current = true;
      onPaintStart?.(cell);
      onPaintCell?.(cell);
    }
  };

  const handlePointerEnter = (cell: number) => {
    if ((tool === 'region' || tool === 'cage') && paintingRef.current) onPaintCell?.(cell);
  };

  const handleClick = (cell: number) => {
    // 画区模式仅涂色；画笼模式在加入笼的同时也更新选中格，便于“把选中格移出笼”
    if (tool !== 'region') onSelectCell?.(cell);
  };

  const gridStyle = {
    '--n': n,
    gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
  } as CSSProperties;

  return (
    <div
      className={
        'board-wrap' + (tool === 'region' || tool === 'cage' ? ' is-painting' : '') + (n === 16 ? ' board-16' : n === 9 ? ' board-9' : ' board-4')
      }
    >
      <div className="board" style={gridStyle} role="grid" aria-label={`${n} 阶数独棋盘`}>
        {Array.from({ length: n * n }, (_, cell) => {
          const reg = regionOf[cell] ?? 0;
          const isGiven = givens[cell] !== 0;
          const entry = entries[cell] ?? 0;
          const trialDigit = trial.get(cell);
          const isSelected = selected === cell;
          const inConflict = conflictCells?.has(cell);
          const inTrialConflict = trialConflictCells?.has(cell);
          const inTrace = traceCells?.has(cell);
          const inSelectedCage = selectedCageCells.has(cell);
          const inInfeasibleCage = infeasibleCageCells?.has(cell);
          const inDiff = overlay?.kind === 'diff' && overlay.a[cell] !== overlay.b[cell];
          const overlayValue =
            overlay?.kind === 'solution'
              ? overlay.values[cell]
              : overlay?.kind === 'diff'
                ? overlay.a[cell]
                : 0;

          const classes = ['cell'];
          if (isGiven) classes.push('is-given');
          if (entry && !isGiven) classes.push('is-player');
          if (trialDigit && !isGiven) classes.push('is-trial');
          if (isSelected) classes.push('is-selected');
          if (inConflict) classes.push('is-conflict');
          if (inTrialConflict) classes.push('is-trial-conflict');
          if (inTrace) classes.push('is-trace');
          if (inDiff) classes.push('is-diff');
          if (inSelectedCage) classes.push('is-cage-selected');
          if (inInfeasibleCage) classes.push('is-cage-infeasible');
          if (overlay) classes.push('has-overlay');

          const side = (s: 'top' | 'bottom' | 'left' | 'right') => {
            const thick = regionBoundaryAt(n, regionOf, cell, s);
            return { width: thick ? 2.5 : 1, color: thick ? REGION_BORDER : '#cbd5e1' };
          };
          const top = side('top');
          const bottom = side('bottom');
          const left = side('left');
          const right = side('right');
          const borderStyle: CSSProperties = {
            borderTopWidth: top.width,
            borderTopColor: top.color,
            borderBottomWidth: bottom.width,
            borderBottomColor: bottom.color,
            borderLeftWidth: left.width,
            borderLeftColor: left.color,
            borderRightWidth: right.width,
            borderRightColor: right.color,
            ['--region-bg' as string]: REGION_COLORS[reg % REGION_COLORS.length],
          };

          const cellNotes = notes[cell] ?? [];
          const tempSet = tempExcluded?.get(cell);
          const cageUnsupported = unsupportedByCell?.get(cell);
          const effectiveDigit = trialDigit ?? (isGiven ? givens[cell] : entry || 0);
          const digitCageUnsupported =
            effectiveDigit !== 0 && cageUnsupported?.has(effectiveDigit) === true;

          return (
            <div
              key={cell}
              className={classes.join(' ')}
              style={borderStyle}
              role="gridcell"
              data-cell={cell}
              data-region={reg}
              onPointerDown={(e) => handlePointerDown(cell, e)}
              onPointerEnter={() => handlePointerEnter(cell)}
              onClick={() => handleClick(cell)}
            >
              {/* 解覆盖层：差异格双值，其余格显示解数字（给定仍以给定样式优先） */}
              {overlay?.kind === 'diff' && inDiff ? (
                <div className="diff-pair">
                  <span className="diff-digit diff-a">{overlay.a[cell]}</span>
                  <span className="diff-digit diff-b">{overlay.b[cell]}</span>
                </div>
              ) : overlay && !isGiven && overlayValue ? (
                <span className="digit digit-solution">{overlayValue}</span>
              ) : isGiven ? (
                <span className={'digit digit-given' + (digitCageUnsupported ? ' digit-cage-unsupported' : '')}>{givens[cell]}</span>
              ) : trialDigit ? (
                <span className={'digit digit-trial' + (digitCageUnsupported ? ' digit-cage-unsupported' : '')}>{trialDigit}</span>
              ) : entry ? (
                <span className={'digit digit-player' + (digitCageUnsupported ? ' digit-cage-unsupported' : '')}>{entry}</span>
              ) : cellNotes.length > 0 ? (
                <span
                  className="notes-grid"
                  style={{ gridTemplateColumns: `repeat(${noteCols}, minmax(0,1fr))` }}
                >
                  {Array.from({ length: n }, (_, k) => {
                    const d = k + 1;
                    const has = cellNotes.includes(d);
                    if (!has) return <span key={d} className="note-slot" />;
                    const temp = tempSet?.has(d);
                    const cageExcl = cageUnsupported?.has(d) === true;
                    return (
                      <span
                        key={d}
                        className={
                          'note-chip' +
                          (temp ? ' note-temp-excluded' : '') +
                          (cageExcl ? ' note-cage-excluded' : '')
                        }
                        role="button"
                        tabIndex={0}
                        title={
                          cageExcl
                            ? `候选 ${d}：笼传播无支持（不存在满足该笼和与不重复的赋值放它在此格）`
                            : `候选 ${d}：点击追溯排除来源`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          onNoteClick?.(cell, d);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.stopPropagation();
                            onNoteClick?.(cell, d);
                          }
                        }}
                      >
                        {d}
                      </span>
                    );
                  })}
                </span>
              ) : null}

              {inTrace && <span className="trace-pin" aria-hidden />}
            </div>
          );
        })}
      </div>

      {/* 杀手和笼：SVG 虚线边界（viewBox 按格数归一化，随棋盘等比缩放）+ 锚点目标和标签 */}
      {cages && cages.length > 0 && (
        <>
          <svg
            className="cage-edge-layer"
            viewBox={`0 0 ${n} ${n}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            {cageEdges.map((e, i) => (
              <line
                key={i}
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                className="cage-edge-line"
              />
            ))}
          </svg>
          <div className="cage-label-layer" aria-hidden>
            {cages.map((cage) => {
              const anchor = anchorOfCage.get(cage.id)!;
              const r = rowOf(anchor, n);
              const c = colOf(anchor, n);
              const pct = 100 / n;
              return (
                <button
                  key={cage.id}
                  type="button"
                  className={'cage-sum-label' + (selectedCageId === cage.id ? ' is-active' : '')}
                  style={{
                    left: `calc(${c * pct}% + 4px)`,
                    top: `calc(${r * pct}% + 2px)`,
                    maxWidth: `calc(${pct}% - 6px)`,
                  }}
                  title={`和笼目标和 ${cage.sum}（点击查看每位置支持）`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectCage?.(cage.id);
                  }}
                >
                  {cage.sum}
                </button>
              );
            })}
          </div>
        </>
      )}

      {tool === 'region' && paintRegion !== null && (
        <div className="paint-hint">
          正在画第 {paintRegion + 1} 区（颜色 {paintRegion + 1}）：点击或按住拖动格子进行归属
        </div>
      )}
      {tool === 'cage' && (
        <div className="paint-hint">
          正在编和笼：点击或按住拖动把格子加入当前笼（自动从其他笼移出，格序按行优先重建）
        </div>
      )}
    </div>
  );
}

const REGION_BORDER = '#1e293b';

/** 一条笼边的归一化坐标（viewBox 0..N） */
interface CageEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 逐格逐边计算笼虚线：仅入笼格、且与邻格笼归属不同（或邻格无笼）时画 */
function buildCageEdges(n: number, cageIndex: readonly number[]): CageEdge[] {
  const edges: CageEdge[] = [];
  for (let cell = 0; cell < n * n; cell++) {
    if (cageIndex[cell] < 0) continue;
    const r = rowOf(cell, n);
    const c = colOf(cell, n);
    if (cageBoundaryAt(n, cageIndex, cell, 'top')) {
      edges.push({ x1: c, y1: r, x2: c + 1, y2: r });
    }
    if (cageBoundaryAt(n, cageIndex, cell, 'left')) {
      edges.push({ x1: c, y1: r, x2: c, y2: r + 1 });
    }
    if (cageBoundaryAt(n, cageIndex, cell, 'bottom')) {
      edges.push({ x1: c, y1: r + 1, x2: c + 1, y2: r + 1 });
    }
    if (cageBoundaryAt(n, cageIndex, cell, 'right')) {
      edges.push({ x1: c + 1, y1: r, x2: c + 1, y2: r + 1 });
    }
  }
  return edges;
}
