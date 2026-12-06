// 和笼检查面板：点笼查看目标总和、已定和、余量与每个位置的真实支持，
// 并展示 DP 各层驻留状态数 / 峰值 / 合法有序赋值计数。
// 纪律：局部“未排除”只说明该笼自身仍有合法赋值，不宣布全盘可解（全盘判定走求解器）。
import type { CageBoardReport, CagePropagation, KillerCage } from '../engine/types';
import { colOf, rowOf } from '../engine/geometry';

interface CagePanelProps {
  n: number;
  cages: readonly KillerCage[];
  report: CageBoardReport | null;
  selectedCageId: string | null;
  onSelectCage: (cageId: string) => void;
  /** 是否渲染笼列表（编辑器自带列表时可只显示详情） */
  showList?: boolean;
}

function rc(cell: number, n: number): string {
  return `R${rowOf(cell, n) + 1}C${colOf(cell, n) + 1}`;
}

function CageDetail({ n, cage, prop }: { n: number; cage: KillerCage; prop?: CagePropagation }) {
  if (!prop) {
    return <p className="muted">该笼尚未参与传播复查。</p>;
  }
  return (
    <div className="cage-detail">
      <div className="cage-sum-grid">
        <div><span>目标总和</span><b>{cage.sum}</b></div>
        <div><span>已定和</span><b>{prop.settledSum}</b></div>
        <div><span>余量</span><b className={prop.remainingSum < 0 ? 'bad' : ''}>{prop.remainingSum}</b></div>
        <div><span>格数</span><b>{cage.cells.length}</b></div>
      </div>

      <div className={prop.locallyFeasible ? 'cage-status cage-ok' : 'cage-status cage-bad'}>
        {prop.locallyFeasible
          ? `笼内约束暂未被排除：仍有 ${prop.tupleCount >= 1_000_000_000 ? '≥10亿' : prop.tupleCount} 份合法有序赋值（不代表全盘可解）`
          : `该笼已无合法赋值：${prop.infeasibleReason ?? '不重复且和正确的赋值不存在'}`}
      </div>
      {prop.settledConflict && (
        <div className="cage-status cage-bad">笼内已落定数字出现重复——即使和凑对也违法。</div>
      )}

      <table className="cage-support-table">
        <thead>
          <tr><th>位置</th><th>格</th><th>有支持的数字</th><th>无支持</th></tr>
        </thead>
        <tbody>
          {cage.cells.map((cell, p) => {
            const unsupported = prop.unsupported.filter((u) => u.position === p).map((u) => u.digit);
            return (
              <tr key={cell} className={unsupported.length ? 'row-unsupported' : ''}>
                <td>#{p + 1}</td>
                <td>{rc(cell, n)}</td>
                <td className="support-digits">
                  {prop.positionSupport[p]?.length
                    ? prop.positionSupport[p].join(' ')
                    : '—'}
                </td>
                <td className="unsupported-digits">{unsupported.join(' ') || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <details className="cage-dp-details">
        <summary>DP 状态驻留（位置 → 已用数字位集/累计和状态数）</summary>
        <div className="cage-dp-layers">
          {prop.layerStateCounts.map((cnt, p) => (
            <span key={p} className="dp-layer-chip" title={`赋值完前 ${p + 1} 个位置后存活状态数`}>
              位置{p + 1}：<b>{cnt}</b>
            </span>
          ))}
        </div>
        <div className="cage-dp-meta">
          驻留峰值 <b>{prop.peakStates}</b> · 状态总数 <b>{prop.totalStates}</b> · 合法元组 <b>{prop.tupleCount >= 1_000_000_000 ? '≥10亿(饱和)' : prop.tupleCount}</b>
        </div>
      </details>
    </div>
  );
}

export function CagePanel({ n, cages, report, selectedCageId, onSelectCage, showList = true }: CagePanelProps) {
  if (!cages || cages.length === 0) {
    return (
      <div className="card cage-card">
        <h3>和笼</h3>
        <p className="muted">本题没有和笼。在编辑器用「③ 编和笼」画出四邻连通、不重叠的格集并设置正整数目标和。</p>
      </div>
    );
  }

  const selectedIdx = cages.findIndex((c) => c.id === selectedCageId);
  const selected = selectedIdx >= 0 ? cages[selectedIdx] : cages[0];
  const prop = report?.perCage.find((p) => p.cageId === selected.id);

  const inner = (
    <>
      {showList && (
        <>
          <p className="muted">
            点笼或下方列表选择；每位置支持来自“各格当前域 + 笼内不重复 + 和正确”的 DP 复查，
            候选笔记不作为禁值。局部有支持只称该笼未排除，不代表全盘可解。
          </p>
          <ul className="cage-list">
            {cages.map((cage) => {
              const p = report?.perCage.find((x) => x.cageId === cage.id);
              const active = selected.id === cage.id;
              return (
                <li key={cage.id}>
                  <button
                    type="button"
                    className={'cage-item' + (active ? ' is-active' : '') + (p && !p.locallyFeasible ? ' is-infeasible' : '')}
                    onClick={() => onSelectCage(cage.id)}
                    title="查看该笼总和/余量/每位置支持"
                  >
                    <span className="cage-item-sum">{cage.sum}</span>
                    <span className="cage-item-label">{cage.cells.length} 格笼</span>
                    <span className={'cage-item-state ' + (p ? (p.locallyFeasible ? 'ok' : 'bad') : 'muted')}>
                      {p ? (p.locallyFeasible ? '未排除' : '无合法赋值') : '未复查'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <CageDetail n={n} cage={selected} prop={prop} />
    </>
  );

  // 试玩页（showList）用独立卡片；编辑器内嵌（showList=false）只渲染内容，避免卡片套卡片
  if (!showList) return <div className="cage-panel-inner">{inner}</div>;
  return (
    <div className="card cage-card">
      <h3>和笼检查（{cages.length} 个）</h3>
      {inner}
    </div>
  );
}
