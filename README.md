> Created: 2026-08-09 (UTC+8)

# MultiChat-Lite（个人精简版）

> **Fork 自：** https://github.com/max-doo/MultiChat-desk
> **用途：仅个人使用，不分发、不商用。** 上游项目遵循 Apache-2.0，本仓库为个人裁剪定制版，不对外发布。

本仓库基于上游 `max-doo/MultiChat-desk`（一个聚合多个网页端 AI 的 Electron 桌面应用）做了一次彻底精简，只保留「同时打开多个网页端 AI、一键统一发送、并排对比」这一核心用途，并加上了本机代理支持与一个自用网页（AgentMore）。

---

## 一、本 session 对项目的全部调整

相对上游原始版本：**约 205 个文件变更、约 186 个文件删除、净减约 6.3 万行代码**；当前自写源码约 6,500 行（主进程 1,241 / 渲染层 3,596 / shared 1,618），渲染层 JS bundle 由 1.1 MB 降至 **398 KB**，运行时依赖由 ~14 个降至 **4 个**。

### 第一轮：精简为「多 AI 对比 + AI 总结」
**删除的后台常驻服务**（卡顿主因）：
- 划词悬浮工具条 + 系统级低层输入钩子 + UIA 选择助手
- CLI 守护服务、自动更新检查器、后台 automation/session 服务
- 全局快捷键、系统托盘、快捷弹窗、诊断窗

**删除的功能**：辩论模式、任务拆分模式、历史记录抽屉。

**移除依赖**：`commander`、`monio-napi`、`react-virtuoso`。

**保留**：多 webview 并排 + 统一发送/抓取 + AI 综合总结 + 文件上传 + 深度研究/生图开关 + webview 休眠。

**行为变更**：原「关闭主窗口 = 最小化到托盘」改为「关闭主窗口 = 退出」（托盘已删，避免后台僵尸）。

### 第二轮：深度精简至纯核心
**删除功能**：API 调用、AI 综合总结、文件与缓存、AI 生图、深度研究。

**连带清除（删总结后失去消费者的死代码）**：
- 回复抓取管线：`getLatestResponse` / `monitor` / `getAllResponses` / `beginConversation` / 内存 `history`
- Markdown 渲染链：`turndown` / `react-markdown` / `remark-gfm` / `ModelOutputCard` / `htmlToMarkdown` / Gemini·Qwen 提取器

**结构调整**：`SettingsDrawer` 两段删空后整文件删除；页面路由收敛为单页（仅主页）。

**新增网页**：AgentMore（`https://agentmore.chatglm.cn/partners/add`，智谱 agent 平台）加入模型池。

**移除依赖**：`react-markdown`、`remark-gfm`、`turndown`、`turndown-plugin-gfm`、`@types/turndown`、`@tailwindcss/typography`。

### 第三轮：代理支持 + 版本号
- **默认走代理 `127.0.0.1:7899`**（Clash 等），启动时应用到 `persist:shared` + 默认 session，所有 webview 流量经此代理。实测 ChatGPT/Gemini/Grok 由超时变为正常加载。
  改/关代理：编辑 `%APPDATA%\multichat\config.json` 的 `"proxy"` 键（置空或写 `"direct"` = 直连）。
- **版本号** `1.2.3 → 1.0.0`，安装包更名为 `MultiChat Setup 1.0.0.exe`。
- AgentMore 输入适配：配多候选选择器（该页为登录墙，登录后生效）。

### 第四轮：项目迁移
- 代码目录迁移到本地项目代码目录（`robocopy /MOVE` 整体搬迁，含 node_modules/.git/dist）。
- 登录态不受影响（cookie 在 `%APPDATA%\multichat\session`，与代码目录无关）。

### 第五轮：清理多余文件
- **构建产物/缓存**：`out/`、`tsconfig.web.tsbuildinfo`、`node_modules/.vite` 等（可再生）。
- **废弃/平台不符**：`build/multichat-cli.cmd|.sh`（CLI 已删）、Mac 资源（`generate-mac-assets.sh`/`entitlements.mac.plist`/`MACOS_FIRST_OPEN.md`）、`scripts/generate-release-checksums.js`；`electron-builder.yml` 删 mac/dmg 段与 `asarUnpack`（无 `.node` 了）；`package.json` 删 mac/linux 脚本。
- **过时文档**：原 `README.md`、`CHANGELOG.md`、`TODO.md`、整个 `docs/`（均描述已删功能，有误导）。
- **项目记忆/协作文档**：`.memory/`、`SESSION_LOG.md`、`AGENTS.md`、`CLAUDE.md`。

---

## 二、当前保留功能（核心）

- **多 webview 并排**：1/2/3/4 窗口切换，每个槽位可在 13+1 个 AI 间切换。
- **统一发送**：输入框填入 → 再点发送统一触发；支持取消；文件上传（选择/拖拽/粘贴图片）并行到所有窗口。
- **webview 激进休眠**（省内存）：换出槽位 30s 休眠、主窗口隐藏 5min 休眠、存活超 8 个按最久未活跃 LRU 淘汰；休眠即导航至 `about:blank` 真卸载页面。
- **复用登录态**：所有 webview 共享 `persist:shared` Session，登录一次全局生效。
- **默认代理** `127.0.0.1:7899`（见上）。

**内置网页（14 个）**：ChatGPT、Gemini、Grok、Claude、Perplexity、Arena、豆包、元宝、千问、DeepSeek、Kimi、智谱清言、文心一言、AgentMore。

---

## 三、构建与运行

```bash
# 国内首次安装需镜像（npm install 常静默失败下载 electron 二进制）
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js   # 补装 electron.exe
npm install

npm run dev                       # 开发（HMR，弹出桌面窗口）
MM_OBFUSCATE=0 npm run build      # 类型检查 + 打包到 out/（不加混淆，便于自查）
npm run lint

# 产出 Windows 安装包（首次需 electron-builder 镜像）
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
npm run build:win:nsis
# → dist/MultiChat Setup 1.0.0.exe
```

> 注：`npm run build`（electron-vite build）不需要 electron 二进制即可成功，只有 `dev`（启动 electron）与打包需要——所以「build 过」≠「能运行」。

---

## 四、技术栈

Electron 42 · electron-vite 5 · Vite 5 · React 18 · Zustand · Tailwind CSS 3 · electron-builder 26 · TypeScript（strict）。运行时依赖仅 `@fontsource/roboto`、`electron-store`、`material-symbols`、`zustand`。

---

## 五、致谢与许可

- 上游原创：**[max-doo/MultiChat-desk](https://github.com/max-doo/MultiChat-desk)**（Apache-2.0）。
- 本仓库为其个人精简 fork，**仅供本人使用**，不对公众分发；上游许可（Apache-2.0）继续适用。
