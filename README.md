# InternPilot Paris · 巴黎实习每日抓取与三语 A4 简历工坊

全自动化的巴黎实习求职系统（纯 Node.js 零依赖 + GitHub Actions + GitHub Pages）：

1. **每日定时抓取**：每天巴黎时间 08:00 通过 Apify 自动拉取 LinkedIn 巴黎近 24 小时发布的实习岗位。
2. **规则 + AI 双重过滤**：自动排除采购/供应链、软件开发、会计方向；仅保留法语 / 英语 / 中文岗位。
3. **基于真实经历的 AI 简历改写**：通过 Gemini API 对照 `profile.json` 进行匹配打分、关键词差距分析，并按 JD 语言（FR / EN / ZH）改写过往经历要点（严格不编造经历）。
4. **三语 A4 PDF 简历工坊**：网页端每天自动展示最新岗位，一键切换简历语言与排版主题，实时单页检测并导出高清矢量 A4 PDF。

## 项目结构

```text
internpilot-paris/
├── .github/workflows/
│   ├── daily-jobs.yml         # 每日定时抓取 + AI 改写 + 自动重新部署网页
│   └── deploy-pages.yml       # 推送代码/经历更新时自动部署 GitHub Pages
├── scripts/
│   ├── fetch-and-match.mjs    # 零依赖 Node.js 抓取与 Gemini 匹配脚本
│   └── dev-server.mjs         # 本地静态预览服务
├── data/
│   └── jobs_today.json        # 每日生成的筛选岗位与定制经历
├── profile.json               # 唯一事实来源（中英法三语真实经历库）
├── index.html                 # InternPilot 前端页面
├── styles.css                 # 界面与 A4 简历打印样式
└── app.js                     # 前端交互、语言自动切换与 PDF 导出
```

## 云端部署步骤（GitHub）

1. 将本目录推送到你的 GitHub 仓库（分支 `main`）。
2. 在 GitHub 仓库打开 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 在 **Settings → Secrets and variables → Actions → New repository secret** 中添加：
   - `APIFY_TOKEN`：Apify Personal API Token（以 `apify_api_` 开头）
   - `GEMINI_API_KEY`：Gemini API Key
4. 在 **Actions** 页面点击 **Daily Paris Internships (Fetch, Match & Deploy)** → **Run workflow** 立即测试一次。

## 本地运行

```bash
# 1. 测试规则过滤与 profile.json 加载（不消耗额度）
npm run fetch:dry

# 2. 启动本地网页预览 (http://127.0.0.1:4173)
npm run dev

# 3. 本地真实抓取与匹配（需先复制 .env.example 为 .env 并填入密钥）
npm run fetch
```
