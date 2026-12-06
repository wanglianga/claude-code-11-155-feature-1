// 可打印题面：只渲染真实给定线索、区域粗边界与杀手和笼（橙色虚线 + 目标和），
// 调用浏览器打印（可另存 PDF）。笼边按当前 cages 实时计算，不依赖任何缓存状态。
import type { PuzzleData } from '../engine/types';
import { REGION_COLORS, regionBoundaryAt, colOf, rowOf } from '../engine/geometry';
import { cageAnchor, cageBoundaryAt, cageIndexOfCell } from '../engine/cages';

interface PrintSheetProps {
  puzzle: PuzzleData;
  onClose: () => void;
}

interface CageEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function buildCageEdges(n: number, cageIndex: readonly number[]): CageEdge[] {
  const edges: CageEdge[] = [];
  for (let cell = 0; cell < n * n; cell++) {
    if (cageIndex[cell] < 0) continue;
    const r = rowOf(cell, n);
    const c = colOf(cell, n);
    if (cageBoundaryAt(n, cageIndex, cell, 'top')) edges.push({ x1: c, y1: r, x2: c + 1, y2: r });
    if (cageBoundaryAt(n, cageIndex, cell, 'left')) edges.push({ x1: c, y1: r, x2: c, y2: r + 1 });
    if (cageBoundaryAt(n, cageIndex, cell, 'bottom')) edges.push({ x1: c, y1: r + 1, x2: c + 1, y2: r + 1 });
    if (cageBoundaryAt(n, cageIndex, cell, 'right')) edges.push({ x1: c + 1, y1: r, x2: c + 1, y2: r + 1 });
  }
  return edges;
}

export function PrintSheet({ puzzle, onClose }: PrintSheetProps) {
  const { size: n, regionOf, givens, name, cages } = puzzle;
  const date = new Date().toLocaleDateString('zh-CN');
  const cageList = cages ?? [];
  const cageIndex = cageList.length ? cageIndexOfCell(n, cageList) : new Array<number>(n * n).fill(-1);
  const cageEdges = buildCageEdges(n, cageIndex);

  return (
    <div className="print-overlay" role="dialog" aria-modal="true" aria-label="打印题面预览">
      <div className="print-toolbar no-print">
        <span>打印预览：只含真实线索、区域形状与和笼边界/目标和</span>
        <div>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            打印 / 另存为 PDF
          </button>
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
      <div className="print-sheet">
        <h1 className="print-title">{name}</h1>
        <div className="print-meta">
          <span>阶数 N = {n}（数字 1–{n}）</span>
          <span>区域数 = {n}（每区 {n} 格，四邻连通）</span>
          {cageList.length > 0 && <span>和笼 = {cageList.length} 个（橙色虚线，左上角为目标和）</span>}
          <span>日期：{date}</span>
        </div>
        <div className="print-sign">
          姓名：____________　　班级：____________　　用时：________
        </div>
        <div
          className="print-board-wrap"
          style={{ ['--n' as string]: n }}
        >
          <div
            className="print-grid"
            style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}
          >
            {Array.from({ length: n * n }, (_, cell) => {
              const side = (s: 'top' | 'bottom' | 'left' | 'right') => {
                const thick = regionBoundaryAt(n, regionOf, cell, s);
                return { width: thick ? 2.2 : 0.7, color: thick ? '#111827' : '#94a3b8' };
              };
              const t = side('top');
              const b = side('bottom');
              const l = side('left');
              const r = side('right');
              return (
                <div
                  key={cell}
                  className="print-cell"
                  style={{
                    borderTopWidth: t.width,
                    borderTopColor: t.color,
                    borderBottomWidth: b.width,
                    borderBottomColor: b.color,
                    borderLeftWidth: l.width,
                    borderLeftColor: l.color,
                    borderRightWidth: r.width,
                    borderRightColor: r.color,
                    background: REGION_COLORS[regionOf[cell] % REGION_COLORS.length],
                  }}
                >
                  {givens[cell] !== 0 && <span className="print-digit">{givens[cell]}</span>}
                </div>
              );
            })}
          </div>

          {cageList.length > 0 && (
            <>
              <svg
                className="print-cage-edge-layer"
                viewBox={`0 0 ${n} ${n}`}
                preserveAspectRatio="none"
                aria-hidden
              >
                {cageEdges.map((e, i) => (
                  <line key={i} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} className="print-cage-edge-line" />
                ))}
              </svg>
              <div className="print-cage-label-layer" aria-hidden>
                {cageList.map((cage) => {
                  const anchor = cageAnchor(cage.cells);
                  const r = rowOf(anchor, n);
                  const c = colOf(anchor, n);
                  const pct = 100 / n;
                  return (
                    <span
                      key={cage.id}
                      className="print-cage-sum"
                      style={{ left: `calc(${c * pct}% + 3px)`, top: `calc(${r * pct}% + 1px)` }}
                    >
                      {cage.sum}
                    </span>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <p className="print-rule">
          规则：在每行、每列、每个由粗线/底色界定的区域中，数字 1 至 {n} 各出现恰好一次；
          {cageList.length > 0
            ? '每个橙色虚线和笼内数字互不重复，且其和恰等于左上角标注的目标和（允许部分格不属于任何笼）。'
            : ''}
        </p>
      </div>
    </div>
  );
}
