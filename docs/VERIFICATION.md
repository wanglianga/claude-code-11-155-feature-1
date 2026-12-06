# 验证记录（实际执行）

日期：2026-12-06。环境：容器内 Linux（WSL2），Node v22.14.0 / npm 10.9.2（`/opt/node-22/bin`），npm 源 `https://registry.npmmirror.com`。项目依赖已安装于 `node_modules`。

> 本文件只描述本次真实执行过的命令与结果；基础引擎指标的机器生成版本见 [`engine-metrics.generated.md`](./engine-metrics.generated.md)（由 `src/engine/benchmark.test.ts` 运行时写出，可用 `npm run benchmark` 复现）。本迭代新增杀手数独「和笼」，引擎、UI、存储与打印均已联动改造。

## 1. 自动化测试

命令：`npm test`（等价 `vitest run`）

结果：**5 个测试文件、47 个用例全部通过**（退出码 0）：

```
✓ src/engine/cage.test.ts        (18 tests)
✓ src/engine/engine.test.ts      (17 tests)
✓ src/engine/benchmark.test.ts   (2 tests)
✓ src/app/App.smoke.test.tsx     (7 tests)
✓ src/storage/db.test.ts         (3 tests)
Test Files  5 passed (5)
Tests       47 passed (47)
```

其中新增 `src/engine/cage.test.ts`（18 例）覆盖的和笼规定点：

- 结构校验：内置 4/9 笼编排全部四邻连通、不重叠、规模 ≤ N、目标和为正整数；能识别重叠（格被两笼占用）、对角不连通、超 N 格、目标和非正整数。
- 编辑纯操作：加格自动从旧笼移出并按行优先重建格序（不套用旧元组）；移除格、新建笼、清理空笼；笼边界只在入笼格与邻格归属不同处画出、无笼格不画。
- 短笼列尽：4 盘两格和 3 的合法排列恰为 `(1,2)` 与 `(2,1)`；两格和 2 列尽结果为空，DP `feasible=false`、元组数 0，**绝不用 `(1,1)` 放行**。
- 位置域不同而非无序子集：两格和 3 笼首格落定 2（域退化为单值 `[2]`）后，第二位置支持只剩 `[1]`。
- 9 盘长笼（6 格和 30）：空盘局部可行、元组数 > 1，报告 6 个位置层状态数、驻留峰值与状态总数；每个位置支持非空且为 1..9 子集。
- 9 盘短笼（2 格和 10）：空盘元组恰 8 个（排除 `(5,5)`）；填入 cell1=3 后元组降为 1、搭档位置仅支持 7、已定和 3 / 余量 7；撤回后逐位置支持、元组数、各层状态数与填入前完全一致。
- 长笼逐步填入/撤回：首格填解值 8 后该位置支持收窄为 `[8]`、元组数下降、驻留状态数变化；撤回全部后逐位置支持、各层状态数、峰值、元组数逐字段复原；所有“无支持”值确实不在对应支持集中。
- 完整解线索下长笼只剩唯一元组（即解本身）；把首格错改为 9 时该 `(格,值)` 被报为无支持。
- 局部有解 ≠ 全盘可解：在基础约束本身无解的 `UNSAT_4_GIVENS` 上叠加三个各自可满足的笼，传播阶段每笼 `locallyFeasible=true`，而 `solvePuzzle(...,{cages})` 仍判 `unsat`。
- DLX 接入：无笼时 `cageConstraintNodes/cageAssociationLinks` 恒 0、基础统计（64 约束 / 256 关联边等）与判定完全向后兼容；杀手 9 盘（经典 30 线索 + 4 笼）仍唯一且解逐格等于经典解，每个笼在解上互不重复且和正确；杀手 4 盘联合求解每笼约束成立、单格笼强制取目标值；两格和 2 在预处理阶段返回 `cage-unsat`；非法笼结构返回 `invalid-cages`；笼内已落定重复数字报 `settledConflict` 且局部无解。

逐步填入/撤回的真实 DP 输出（测试内 `console.log`，可复现）：

```
短笼[1,10]和10 空盘: 元组=8 驻留峰值=9 各层=9,4 位置0支持=[1,2,3,4,6,7,8,9]
短笼 填入R1C2=3: 元组=1 已定和=3 余量=7 位置1支持=[7]
短笼 撤回后: 元组=8 各层=9,4（与空盘一致即恢复）
长笼6格和30 空盘: 元组=5760 驻留峰值=118 状态总数=342 各层状态=9,36,84,118,86,8
长笼 填入R1C6=8: 元组=600 驻留峰值=52 各层状态=1,8,28,52,48,5 位置0支持=[8] 无支持项=2
长笼 撤回后: 元组=5760 驻留峰值=118 各层状态=9,36,84,118,86,8（恢复）
```

这组数字直接体现“同一用数状态被不同前缀反复到达 → DP 合并前缀”：长笼 5760 个合法有序赋值只用最多 118 个驻留状态表达。

React 冒烟（jsdom + Testing Library，真实渲染 `<App/>` 与 IndexedDB 种子，共 7 例）在原有 4 例基础上新增：

- 杀手 4 盘两格和 3 笼：笼目标和标签（`.cage-sum-label` 文本 `3`）与 SVG 笼边（`.cage-edge-line`）渲染；和笼检查面板出现；R1C1 填 2 后支持表第二位置只剩 `1`，选中搭档格时数字键盘仅 1 未置灰。
- 两格和 2 无解笼：出现“和笼已无合法赋值”横幅、笼格带 `is-cage-infeasible`，求解徽章为“无解”。
- 编辑器新建和笼：新建 4×4 → ③ 编和笼 → 新建笼 → 指针按下两格入笼 → 目标和改 3 → 笼虚线/标签出现且面板显示“未排除”，求解判定为“至少两解”。

## 2. 类型检查与生产构建

命令：`npm run build`（= `tsc --noEmit && vite build`）

结果：**退出码 0**。

```
✓ 54 modules transformed.
dist/index.html                   0.43 kB │ gzip:  0.34 kB
dist/assets/index-VQP3FPaZ.css   28.31 kB │ gzip:  6.66 kB
dist/assets/index-BKe9UHe9.js   210.08 kB │ gzip: 71.84 kB
✓ built in 1.31s
```

`tsc --noEmit` 对 `src` 全部代码（含新增 `cages.ts` / `cagePropagation.ts` / `CagePanel.tsx` 与全部测试）零错误。

## 3. 预览服务 HTTP 冒烟

命令：`vite preview --host 0.0.0.0 --port 4173` + `curl`

结果：

```
index:200
<title>数独编辑与解题台 · Sudoku Workbench</title>
asset=/assets/index-BKe9UHe9.js js:200
spa-fallback:/some/route -> 200
```

## 4. 引擎基准实测

命令：`npm run benchmark`（随 `npm test` 中 `benchmark.test.ts` 自动执行并落盘）

产物：`docs/engine-metrics.generated.md`、`docs/engine-metrics.generated.json` 已重新生成。三盘基础基准（空 4 / 少线索 9 / 近满 16）的确定性结构计数与分支数保持不变；杀手和笼不改变无笼路径的任何统计（笼口径字段在无笼时恒为 0）。

## 5. 数据与持久化

- 种子版本升级为 `v2-builtins-with-killer-cages`：首次启动（或旧库升级）会把 6 个基础题与 6 个杀手和笼题一并写入 IndexedDB；`PuzzleData` 新增可选 `cages` 字段，旧数据无该字段时按“无笼”处理，向后兼容。
- 复制题目深拷贝 `regionOf/givens/cages`；新建草稿 `cages: []`；玩家进度仍只存 `entries/notes`，笼元组/DP 状态/试算值一律不落库。

## 6. Docker 配置

已交付 `Dockerfile`（node:22-bookworm-slim 多阶段 → nginx:1.27-alpine）、`docker-compose.yml`（宿主 8080 → 容器 80）、`nginx.conf`（SPA 回退/gzip/缓存）、`.dockerignore`，本迭代未改动其构建方式。

**限制（如实说明）**：本任务容器内没有 `docker` CLI 与 Docker 守护进程，因此未能在此环境实际 `docker compose build/up`。Dockerfile 构建步骤等价于已验证的 `npm ci` + `npm run build`（已通过）；运行时为纯静态文件 + nginx，且已用 `vite preview` 验证静态托管与 SPA 回退。在具备 Docker 的环境执行 `docker compose up --build` 即可一键启动。

## 7. 未做的验证

- 未在真实桌面浏览器中人工点击/截图（容器无 Chromium/Playwright）；浏览器行为由 jsdom + Testing Library 组件冒烟覆盖，笼虚线/标签的视觉像素效果与打印 CSS 未经可视化确认（DOM 结构、类名与样式规则均已就位并有断言）。
- 未连接 PostgreSQL/Redis（本项目为纯前端 + IndexedDB，不需要）。
