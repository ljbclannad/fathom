# AGENTS.md

Fathom 是一个 AI 资讯与开发者 RSS 信号雷达平台。生产环境直接部署在 **Cloudflare Workers + Static Assets + Neon PostgreSQL**，线上域名为 `https://radar.manbangbang.com/`（启用 `radar.*` 域名以避开 AdBlock 对 `fathom.*` 域名的误拦截）。

## 仓库结构

- `worker/`：生产主运行时（Cloudflare Worker，Hono REST API + Edge Cache + SEO/OG 注入 + 每 15 分钟 Cron 抓取与分析 + 托管 `frontend/dist` 静态资源）。
- `frontend/`：React 19 + Vite 6 + TypeScript + Tailwind CSS 单页应用。
- `backend/`：Java 21 / Spring Boot 3.4 自托管后端；`backend/src/main/resources/db/migration/V1..V8` 同时也是 Neon PostgreSQL 的 schema 迁移来源。
- `SPEC.md`：架构与数据模型设计说明（仅在涉及字段、接口契约或流水线改造时查阅）。

## 常用命令

仓库根目录无 `package.json`，命令需在对应子目录执行：

```bash
# Worker（主运行时、校验与部署）
cd worker
npm ci
npm run typecheck        # tsc --noEmit
npm test                 # vitest run（worker/tests/*.test.ts）
npm run build:frontend   # 执行 npm --prefix ../frontend ci && npm --prefix ../frontend run build
npm run dev              # 本地 Wrangler 开发服务器（默认 http://localhost:8787）
npm run deploy           # wrangler deploy

# Frontend（独立开发与构建）
cd frontend
npm ci
npm run dev              # Vite 开发服务器（http://localhost:5173，代理 /api -> http://localhost:8080）
npm run build            # tsc -b && vite build（输出到 frontend/dist）
npm run preview          # 本地预览构建产物
```

- **本地密钥**：运行 `wrangler dev` 前，复制 `worker/.dev.vars.example` 为 `worker/.dev.vars`（已 gitignore）填入 `DATABASE_URL` 等变量。
- **Cloudflare Git 自动构建配置**：Root directory=`worker`，Build command=`npm ci && npm run build:frontend`，Deploy command=`npx wrangler deploy`；调整脚本或依赖时保持该链路可用。
- **提交前校验**：改动 `worker/` 时执行 `cd worker && npm run typecheck && npm test`；改动 `frontend/` 时执行 `cd frontend && npm run build`。

## 红线与强约束

### 1. 环境变量与部署红线
- **LLM 变量统一在 Cloudflare Dashboard 管理**：`FATHOM_LLM_BASE_URL`、`FATHOM_LLM_MODEL`、`FATHOM_LLM_API_KEY` 统一在 Cloudflare Dashboard（Worker → Settings → Variables and Secrets）配置，配合 `worker/wrangler.toml` 中的 `keep_vars = true` 保留线上值。
- **严禁在 `worker/wrangler.toml` 的 `[vars]` 中写死上述 LLM 变量**，避免部署时覆盖线上配置；`[vars]` 仅保留非敏感运行参数（`FATHOM_ANALYSIS_LANGUAGE`、`FATHOM_DIGEST_HOURS`、`FATHOM_CRON_BATCH_SIZE`、`FATHOM_CRON_MAX_NEW_ITEMS`）。
- **敏感配置一律使用 Secret**：`DATABASE_URL`、`FATHOM_ADMIN_PASSWORD`、`FATHOM_AUTH_JWT_SECRET`、`FATHOM_LLM_API_KEY`、`FATHOM_GITHUB_OAUTH_CLIENT_SECRET`、`FATHOM_GITHUB_TOKEN` 只能通过 Dashboard Secret 或 `wrangler secret put` 注入，严禁写入仓库文件。
- **坚持免费且免绑信用卡路线**：架构调整与外部服务选型必须兼容 Cloudflare Workers Free + Static Assets + Neon Free PostgreSQL，不引入需绑卡或强制付费的依赖。

### 2. LLM Token 成本控制红线
- **严禁未经主人确认擅自执行批量 LLM 回填或重算**：调用 `/api/items/reanalyze-batch` 或任何批量重算脚本时，**超过 5 条必须先估算 Token 与费用并征得明确同意**后再执行。
- **历史评分校准优先 0 LLM 成本算法**：调整历史数据评分、排序或去噪规则时，优先采用确定性算法与启发式规则（见 `worker/src/analyzer/verifier.ts`），非必要不触发 LLM 重算。

### 3. 对外宣传与文案红线
- **去除「开源」属性**：任何前端页面、页脚、弹窗/引导文案、`frontend/index.html`、SEO/OG/分享海报及对外宣传内容中，**不提“开源”且不附 GitHub 仓库链接**。

## 产品、UI 与交互决策

### 品牌视觉
- 全站左上角 Logo（`frontend/src/components/Layout.tsx`、`frontend/src/components/FathomMascot.tsx`）与浏览器 Favicon / PWA 图标（`frontend/index.html`、`frontend/public/icons/*`）统一采用**带浅色圆角背景的章鱼声呐图标**，避免纯线条图标在深色标签页或暗黑模式下难以辨认。

### 首页信息密度与排序
- 首页（`frontend/src/pages/RadarFeedPage.tsx`）避免大段文字堆砌，参考 shadcn/ui 与 folo.is 的信息密度并兼顾中英文阅读友好。
- 坚守 Fathom 自身的 AI 资讯 / RSS 信号雷达定位，吸收可读性优点而非机械照搬。
- 默认展示**近 24 小时**数据，按**可读性/信号分数从高到低排序（高分在前）**，每张卡片保留摘要。

### 内容权重与导航交互
- **详情页**：`frontend/src/pages/ItemDetailPage.tsx` 与分栏预览（`frontend/src/components/SplitPreviewPane.tsx`）放大「适用场景（能用来干嘛 / `fitScenarios`）」的展示比例。
- **`/models` 模型页**：`frontend/src/pages/ModelsGuidePage.tsx` 默认采用**列表展示**，支持点击标题或整行进入详情，并基于 `frontend/src/lib/navigation.ts` 按来源页智能返回。
- **侧边栏与频道**：左侧边栏保持精简，**不放订阅主题包下拉树**；频道切换统一使用首页顶部横向频道 Tab。

### 登录与收藏
- 使用 **GitHub OAuth 一键登录**（`worker/src/auth.ts`、`worker/src/routes/library.ts`）实现多用户独立的收藏、已读状态和笔记。
- **未登录态不提供收藏能力**，保持公开只读浏览。

## 关键代码与运行机制指针

仅在改动命中对应分支时按需阅读，避免无关文件挤占上下文：

- **Worker 入口 / 路由 / SEO / Cron**：`worker/src/index.ts`。新增需要 Worker 注入 SEO/OG 的页面路由时，必须同步更新 `worker/wrangler.toml` 中的 `run_worker_first` 列表，否则会被 Static Assets 直接按 SPA 回退。
- **边缘缓存**：`worker/src/lib/edgeCache.ts` 与 `worker/src/index.ts`（HTML 边缘缓存按静态资源指纹做版本隔离，带认证凭据的请求自动绕过缓存）。
- **抓取与分析流水线**：`worker/src/collectors/pipeline.ts`（Cron 轮转、子请求预算、`reanalyzeBatch`）、`worker/src/analyzer/verifier.ts`（4 维度评分与双语结构化分析）、`worker/src/analyzer/securityScanner.ts`（`SKILL.md` 静态安全扫描）。
- **模型目录**：`worker/src/lib/modelsCatalog.ts`、`worker/src/routes/models.ts`。
- **前端路由、文案与元信息**：`frontend/src/App.tsx`、`frontend/src/lib/i18n.tsx`、`frontend/src/lib/usePageMeta.ts`（路由级 `document.title` 不得被 `I18nProvider` 覆盖）。

## 调试与协作约定

- **白屏 / 资源拦截排查**：本地或线上验证遇到白屏、Logo 消失或 `/api/*` 请求异常失败时，优先检查浏览器 **AdBlock 插件**是否误拦截含 `fathom` 字样的域名或资源路径。
- **复杂改动先列 TODO**：遇到 UI 重构、多页面联动或跨端改造等复杂任务时，先列出清晰的 TODO 清单再分步推进与验证，避免一次性大包大揽。
