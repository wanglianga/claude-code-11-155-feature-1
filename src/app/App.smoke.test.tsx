// App 级冒烟测试（jsdom + fake-indexeddb）：验证关键交互链路无运行时错误。
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';

beforeEach(() => {
  localStorage.clear();
});

function renderApp() {
  return render(<App />);
}

async function loginTeacher() {
  renderApp();
  expect(await screen.findByText('内置测试账号（点击直接进入）')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /teacher \/ teacher123/ }));
  await screen.findByText('我的数独题册');
}

function openCard(title: string) {
  const titleEl = screen.getByText(title);
  const card = titleEl.closest('.puzzle-card') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: '试玩' }));
}

describe('App 端到端冒烟', () => {
  it('老师登录 → 打开规范4盘 → 填 1 → 求解判唯一并展示真实统计', async () => {
    await loginTeacher();
    await screen.findByText('入门 4 盘 · 规范解删一格');
    openCard('入门 4 盘 · 规范解删一格');

    // 棋盘渲染 16 格
    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));

    // 首个空格 (0,0) 默认选中；数字键盘第一个键为 1
    const padKeys = document.querySelectorAll('.pad-key');
    expect(padKeys.length).toBe(4);
    fireEvent.click(padKeys[0]);

    const cell0 = document.querySelector('[data-cell="0"]') as HTMLElement;
    expect(cell0.className).toContain('is-player');
    expect(cell0.textContent).toContain('1');

    // 触发求解
    fireEvent.click(screen.getByRole('button', { name: /求解并判定/ }));
    await screen.findByText('唯一解', { selector: '.status-badge' });
    expect(document.querySelector('.status-unique')).toBeTruthy();
    // 统计面板含真实分支/深度数字
    expect(screen.getByText('最大搜索深度')).toBeTruthy();
    expect(screen.getByText('初始关联边')).toBeTruthy();
  });

  it('打开同行双1冲突样例 → 立即显示直接冲突横幅', async () => {
    await loginTeacher();
    await screen.findByText('样例 · 同行两个 1（直接冲突）');
    openCard('样例 · 同行两个 1（直接冲突）');

    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));
    // 同行重复 + 左上 2×2 区域重复，共 2 处冲突
    expect(await screen.findByText(/发现 2 处直接冲突/)).toBeTruthy();
    expect(document.querySelectorAll('.cell.is-conflict').length).toBeGreaterThan(0);
  });

  it('学生账号登录后，题册卡片的编辑按钮被禁用', async () => {
    renderApp();
    await screen.findByText('内置测试账号（点击直接进入）');
    fireEvent.click(screen.getByRole('button', { name: /student \/ student123/ }));
    await screen.findByText('我的数独题册');
    await screen.findByText('空白 4 盘 · 多解演示');
    const card = (screen.getByText('空白 4 盘 · 多解演示').closest('.puzzle-card') as HTMLElement);
    const editBtn = within(card).getByRole('button', { name: '编辑' }) as HTMLButtonElement;
    expect(editBtn.disabled).toBe(true);
    // 学生仍可试玩
    expect(within(card).getByRole('button', { name: '试玩' })).toBeTruthy();
  });

  it('空4盘求解给出多解与差异高亮控件', async () => {
    await loginTeacher();
    await screen.findByText('空白 4 盘 · 多解演示');
    openCard('空白 4 盘 · 多解演示');
    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));
    fireEvent.click(screen.getByRole('button', { name: /求解并判定/ }));
    await screen.findByText('至少两解', { selector: '.status-badge' });
    // 默认进入差异高亮视图，差异格带 is-diff
    await waitFor(() => expect(document.querySelectorAll('.cell.is-diff').length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: '解 A' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '解 B' })).toBeTruthy();
  });

  it('杀手4盘两格和3笼：笼边/目标和渲染，填 2 后搭档位置仅支持 1', async () => {
    await loginTeacher();
    await screen.findByText('杀手 4 盘 · 空盘两格和3笼（填2强制1）');
    openCard('杀手 4 盘 · 空盘两格和3笼（填2强制1）');
    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));

    // 笼目标和标签与 SVG 笼边
    expect(document.querySelector('.cage-sum-label')?.textContent).toBe('3');
    expect(document.querySelectorAll('.cage-edge-line').length).toBeGreaterThan(0);
    // 和笼检查面板出现
    expect(screen.getByText('和笼检查（1 个）')).toBeTruthy();

    // 选中笼内首格 (0,0) 并填 2
    const cell0 = document.querySelector('[data-cell="0"]') as HTMLElement;
    fireEvent.click(cell0);
    const padKeys = document.querySelectorAll('.pad-key');
    fireEvent.click(padKeys[1]); // 数字 2
    await waitFor(() => expect(cell0.textContent).toContain('2'));

    // 第二位置（cell1）的有支持数字只剩 1
    const supportCells = document.querySelectorAll('.cage-support-table .support-digits');
    expect(supportCells[1].textContent?.trim()).toBe('1');

    // 选中搭档格 cell1：数字键盘只有 1 可行（2 被同行占用，3/4 被笼和排除）
    const cell1 = document.querySelector('[data-cell="1"]') as HTMLElement;
    fireEvent.click(cell1);
    await waitFor(() => expect((padKeys[0] as HTMLButtonElement).className).not.toContain('is-excluded'));
    expect((padKeys[1] as HTMLButtonElement).className).toContain('is-excluded');
    expect((padKeys[2] as HTMLButtonElement).className).toContain('is-excluded');
    expect((padKeys[3] as HTMLButtonElement).className).toContain('is-excluded');
  });

  it('两格和2无解笼：试玩页显示笼无合法赋值横幅且求解判无解', async () => {
    await loginTeacher();
    await screen.findByText('样例 · 两格笼和2无解（不能用1,1放行）');
    openCard('样例 · 两格笼和2无解（不能用1,1放行）');
    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));
    expect(await screen.findByText(/个和笼已无合法赋值/)).toBeTruthy();
    expect(document.querySelectorAll('.cell.is-cage-infeasible').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /求解并判定/ }));
    await screen.findByText('无解', { selector: '.status-badge' });
  });

  it('编辑器新建和笼：拖格归属、设目标和3后笼边/标签/传播出现，求解仍可判定', async () => {
    await loginTeacher();
    // 新建空白 4×4（直接进入编辑草稿）
    fireEvent.click(screen.getByRole('button', { name: '新建 4×4' }));
    await waitFor(() => expect(document.querySelectorAll('.board .cell')).toHaveLength(16));

    // 切到第三步并新建笼
    fireEvent.click(screen.getByRole('button', { name: '③ 编和笼' }));
    fireEvent.click(screen.getByRole('button', { name: '＋ 新建笼' }));

    // 指针按下两格把它们加入笼（自动行优先排序、自动从其他笼移出）
    const c0 = document.querySelector('[data-cell="0"]') as HTMLElement;
    const c1 = document.querySelector('[data-cell="1"]') as HTMLElement;
    fireEvent.pointerDown(c0);
    fireEvent.pointerDown(c1);

    // 设置目标和 3
    const sumInput = document.querySelector('.cage-sum-input') as HTMLInputElement;
    fireEvent.change(sumInput, { target: { value: '3' } });

    // 棋盘出现笼虚线与目标和标签，面板显示该笼“未排除”
    await waitFor(() => expect(document.querySelectorAll('.cage-edge-line').length).toBeGreaterThan(0));
    expect(document.querySelector('.cage-sum-label')?.textContent).toBe('3');
    expect(screen.getByText('未排除')).toBeTruthy();

    // 空 4 盘 + 一个两格和3笼仍可求解（基础全异 + 笼同时成立 → 多解）
    fireEvent.click(screen.getByRole('button', { name: /求解并判定/ }));
    await screen.findByText('至少两解', { selector: '.status-badge' });
  });
});
