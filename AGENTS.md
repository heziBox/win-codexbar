# 仓库指南（Repository Guidelines）

## 项目概述（Project Overview）

- Windows 桌面托盘应用，用于监控 AI 提供商（provider）的用量与限额（Win-CodexBar，CodexBar 的 Windows 移植版）。
- 默认产品形态：`apps/desktop-tauri` 中的 Tauri 2 桌面壳应用，而非 CLI。
- 共享的领域/后端逻辑与 CLI 位于 `rust/` crate（名为 `codexbar`）中。
- `docs/` 下描述上游 macOS/Swift 项目的资料属于历史文档，除非任务明确涉及上游对齐，否则仅作参考。
- 当仓库文档冲突时，以活跃源码为准：`apps/desktop-tauri` 与 `rust/src`。

## 架构与数据流（Architecture & Data Flow）

- Cargo workspace（根 `Cargo.toml`）：成员为 `rust`、`apps/desktop-tauri/src-tauri`；**default-member** 是 Tauri crate。
- 路径依赖：`codexbar-desktop-tauri` → `codexbar = { path = "../../../rust" }`。
- 前端：`apps/desktop-tauri/src/` 下的 React 18 + Vite。类型化 invoke 桥接位于 `src/lib/tauri.ts`；DTO 位于 `src/types/bridge.ts`。
- 界面形态（Surfaces）：隐藏的 `main` webview 根据窗口标签/形态模式路由——TrayPanel、PopOut、Settings、FloatBar。设置、悬浮条与弹出面板在需要时使用独立窗口。
- **提供商刷新流程**：`codexbar::core::instantiate_provider`（`rust/src/core/provider_factory.rs`）→ `Provider::fetch_usage` → 壳层 `commands/providers.rs`（信号量 + 超时）→ `AppState.provider_cache` → 事件 → React `useProviders`。
- **设置**：`%config%/CodexBar/settings.json`，通过 `Settings::load` / `save` 与 `secure_file`（Windows 上支持 DPAPI）读写。前端 `updateSettings` 增量更新 → 保存 → `codexbar:settings-updated` / 悬浮条配置事件。
- **托盘**：`tray_bridge` + `tray_menu`。图标像素来自共享的 `codexbar::tray::{render_bar_icon_rgba, render_percent_icon_rgba}`。
- **悬浮条（Float bar）**：`floatbar/` 拥有这个辅助性的置顶窗口。构建器必须固定 `.theme(Some(tauri::Theme::Dark))`——WebView2 在共享进程配置文件中解析 `prefers-color-scheme`；未固定主题的窗口会把其他 webview 在 theme `auto` 下翻转。
- **证明测试装置（Proof harness）**：环境变量 `CODEXBAR_PROOF_MODE`（例如 `settings:menu`）会打开目标界面并抑制失焦关闭，供自动化 / CUA 截图使用。

## 关键目录（Key Directories）

- `apps/desktop-tauri/src/` — React UI（界面、hooks、i18n、桥接类型）
- `apps/desktop-tauri/src-tauri/src/` — Tauri 壳层（`main`、托盘、悬浮条、壳窗口、commands、proof_harness）
- `rust/src/core/` — `ProviderId`、`Provider` trait、`instantiate_provider`、抓取上下文
- `rust/src/providers/` — 每个提供商一个模块（抓取/解析/认证）
- `rust/src/settings/` — 设置模型与读写
- `rust/src/browser/` — Windows 浏览器检测 + Cookie 提取
- `rust/src/tray/` — 共享托盘图标渲染器
- `rust/src/cli/` — CLI 子命令（`codexbar` 二进制）
- `scripts/` — `dev.ps1`、`local-check.ps1`、发布与冒烟脚本
- `docs/` — Windows 移植文档（`ARCHITECTURE`、`CLI`、`CONFIGURATION`、`PROVIDERS`、`BUILDING`、`COOKIES`、`WINDOWS_PROOF`、ADRs）。上游 macOS 文档仅作只读参考。
- `.github/workflows/` — `pr-check.yml`（托管门禁）、`interaction-guard.yml`

## 开发命令（Development Commands）

```text
# 本地 CI 片段（镜像托管 PR 检查）
.\scripts\local-check.ps1

# Rust 后端 / CLI
cargo test --manifest-path rust/Cargo.toml
cargo clippy --manifest-path rust/Cargo.toml --all-targets -- -D warnings
cargo build -p codexbar
cargo run -p codexbar -- --help

# Tauri 壳层 crate
cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml
cargo clippy --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml --all-targets -- -D warnings

# 前端（cwd apps/desktop-tauri）——使用 pnpm，不要用 npm
pnpm install
pnpm test
pnpm run build
pnpm run tauri:dev
pnpm run tauri:build:debug
pnpm run tauri:build

# 开发启动辅助（仓库根）
.\scripts\dev.ps1
.\scripts\dev.ps1 -SkipBuild
./dev.sh
```

- 直接对 Tauri crate 执行 `cargo build --release` 仍可能嵌入**开发 URL**。优先使用 `pnpm run tauri:build` / `tauri:build:debug` 或 `scripts/dev.ps1`。
- 二进制产物：`codexbar.exe`（CLI）、`codexbar-desktop-tauri.exe`（桌面）。
- 默认桌面开发从仓库根目录开始（default-member）。仅在专注于 CLI/后端时才 `cd rust`。
- 没有活动的根 `Scripts/`（大写 S）流水线——请使用 `scripts/`。
- 修改 Rust 后交接前请格式化：`cargo fmt --all`。两个 manifest 都要以 `-D warnings` 跑 clippy（或说明跳过原因）。

## 代码约定与常见模式（Code Conventions & Common Patterns）

- 优先使用小而类型化的 struct/enum 与聚焦的模块；保持改动局部化。
- 提供商专属逻辑留在 `rust/src/providers/<name>/`（或该模块）内。不要在共享路径中添加跨提供商分支。
- **新增提供商**：(1) `ProviderId` 变体 + 元数据方法（`cli_name`、`display_name` 等），(2) 实现 `Provider` 的提供商模块，(3) `core/provider_factory.rs::instantiate` 中的 match 分支。该工厂是穷举式的——缺少分支会导致编译失败。绝不要在壳层或 CLI 中重复工厂。
- 错误处理：沿用 `thiserror`（`ProviderError`）与已使用的 `anyhow`；面向用户的消息保持友好。
- 日志：仅使用 `tracing`。绝不记录密钥、Cookie、令牌或原始 API key。
- 前端测试与代码同目录存放，命名 `*.test.ts` / `*.test.tsx`。`types/bridge.ts` 中的桥接类型必须与 Rust 命令载荷保持对齐（包括设置页 id）。
- **设置页 id**（区分大小写；后端白名单在 `surface_target.rs` 中，必须与前端 `SettingsTabId` / `TAB_META` 镜像一致）：`general`、`providers`、`notifications`、`menuBar`、`menu`、`usageSpend`、`advanced`、`about`。未知 id 在 UI 中回退到 General。旧 id `display` / `apiKeys` / `cookies` 不是有效的设置页。
- Cookie 导入的用户体验使用**明确的浏览器选择**（偏好设置中）——不要假定仅 Chrome。
- Claude CLI 输出可由用户配置；不要把可自定义的状态行当作用量数据的唯一来源。
- 保持提供商数据隔离：绝不在提供商 B 的 UI 中显示提供商 A 的身份 / 套餐 / 邮箱。
- 敏感信息（手动 Cookie、API key、令牌账户）：使用现有的脱敏、`secure_file` 与 keyring 辅助函数。
- 未经确认不要添加依赖或工具。
- 除非用户明确要求，不要对上游 `steipete/CodexBar` 开 issue 或 PR。本仓库仅限 Win-CodexBar。

## 重要文件（Important Files）

- `apps/desktop-tauri/src-tauri/src/main.rs` — 壳层入口、命令注册、setup
- `apps/desktop-tauri/src/App.tsx` — 按窗口标签路由界面
- `apps/desktop-tauri/src/lib/tauri.ts` — 前端 invoke 桥接
- `apps/desktop-tauri/src/types/bridge.ts` — DTO + `SettingsTabId`
- `rust/src/core/provider_factory.rs` — 唯一的提供商工厂
- `rust/src/core/provider.rs` — `ProviderId` + `Provider` trait
- `apps/desktop-tauri/src-tauri/src/commands/providers.rs` — 刷新引擎
- `apps/desktop-tauri/src-tauri/src/tray_bridge.rs` — 托盘图标与菜单
- `apps/desktop-tauri/src-tauri/src/floatbar/window.rs` — 悬浮条窗口构建器
- `apps/desktop-tauri/src-tauri/src/surface_target.rs` — 证明模式 / 设置页白名单
- `apps/desktop-tauri/src-tauri/tauri.conf.json` — 活动 Tauri 配置
- `scripts/local-check.ps1` — 本地 CI 片段
- `.github/workflows/pr-check.yml` — 托管 PR 门禁
- `CONTEXT.md` — CI 预算术语表（Blacksmith 池 / `CI_BUDGET_MODE`）

## 运行时/工具偏好（Runtime/Tooling Preferences）

- 包管理器：**pnpm@10.18.1**（`apps/desktop-tauri/package.json` 中的 `packageManager` + lockfile）。不要引入 npm 或 yarn lockfile。
- Node：CI 使用 Node 20；仓库无 `.nvmrc`——本地建议也用 Node 20 保持一致。
- Rust：edition **2024**，stable 工具链；CI 目标 `x86_64-pc-windows-msvc`。仓库不提交 `rust-toolchain.toml` / `rustfmt.toml` / `clippy.toml`——使用默认值加 CI 参数（`clippy -- -D warnings`）。
- 托盘 / DPAPI / 浏览器 Cookie 行为：必须在**原生 Windows** 主机上验证。WSL/Linux 不足以验证这些路径。
- **CUA（computer-use，用于 UI 证明）**——见 [Testing & QA](#testing--qa)。项目：[trycua/cua](https://github.com/trycua/cua)。本机 Windows 驱动通常位于 `%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`。

## Testing & QA

- Rust：优先在改动模块附近编写聚焦的 `#[cfg(test)]` 单元测试。修改 Rust 后对两个 manifest 都运行测试。
- 前端：Vitest 3 + jsdom + Testing Library。在 `apps/desktop-tauri` 下运行 `pnpm test`（匹配 `src/**/*.{test,spec}.{ts,tsx}`）。
- **托管 PR 检查**（当 `vars.CI_BUDGET_MODE != 'off'` 时）：`cargo fmt --check`、两个 crate 以 `-D warnings` 跑 clippy、两个 crate 的 cargo test、`pnpm --dir apps/desktop-tauri test`、`pnpm --dir apps/desktop-tauri run build`（Blacksmith Windows）。预算细节：`CONTEXT.md`、`docs/adr/` 下的 ADR。
- **本地镜像**：`.\scripts\local-check.ps1`（默认覆盖 Rust + Tauri + 前端）。除非传入对应参数，否则不跑完整安装器/冒烟测试。
- 解析器/抓取器改动：尽量添加确定性的样例或 fixture。
- 未配置覆盖率阈值——不要自行发明。

### UI validation with CUA ([trycua/cua](https://github.com/trycua/cua))

单元测试与 `local-check` 并**不能**证明托盘、设置、悬浮条、主题或 WebView2 行为。对于 UI / 托盘 / 设置 / 悬浮条 / 视觉改动，agent **必须**在真实 Windows 桌面构建上使用 **Cua Drivers**（后台计算机使用：点击、输入、截图、UIA）重新测试，驱动来自开源项目 [trycua/cua](https://github.com/trycua/cua)。文档：[cua.ai/docs](https://cua.ai/docs)，驱动安装：[install guide](https://cua.ai/docs/how-to-guides/driver/install)，CLI 参考：[cua-driver CLI](https://cua.ai/docs/reference/cua-driver/cli-reference)。

**安装（Windows PowerShell，来自上游 README）：**

```powershell
irm https://cua.ai/driver/install.ps1 | iex
```

然后按照安装后的说明操作（按提示授予权限/辅助功能）。

**安装后的典型布局：**

- 驱动二进制：`%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`
- 常驻守护进程：`cua-driver serve`（通常走命名管道）。一次性工具：`cua-driver call <tool> '<json>'`（例如 `list_windows`、`get_window_state`、`click`，截图用 `--screenshot-out-file`）。

**影响 UI 的代码改动后必需的重测循环：**

1. **重新构建**包含改动的本地桌面二进制（`pnpm --dir apps/desktop-tauri run tauri:build:debug` 或 `.\scripts\dev.ps1`）。不要用改动前的旧 exe 验证。
2. **关闭**任何正在运行的 CodexBar 实例（单实例插件可能把请求转交给旧进程）。
3. **启动**新二进制。为稳定自动化（无失焦关闭），设置证明模式，例如
   `$env:CODEXBAR_PROOF_MODE = 'settings:menu'`
   （设置页 id：`general`、`providers`、`notifications`、`menuBar`、`menu`、`usageSpend`、`advanced`、`about`——悬浮条部分在 **`menu`** 页）。
4. **用 CUA 驱动**：如需则先启动驱动守护进程，然后列出窗口 / UIA 树、点击被测控件、等待 UI 稳定、拍摄前后截图。
5. **断言可观测结果**（像素、窗口列表、开关状态、theme `auto` 下仍为暗色、悬浮条窗口存在等）——而不仅是"命令退出码为 0"。
6. **把证明附加到 PR**（截图或简注 + 路径）。如果 CUA 无法运行，说明原因并附上等效的手动证明（PR 模板）。

**不要**把 Vitest/jsdom 或 `cargo test` 单独视为托盘图标、DWM、WebView2 主题、悬浮条 z-order 或设置界面的充分验证。**不要**对 trycua/cua 开 issue/PR，除非用户明确要求；把它当作工具使用。

## 提交与 PR 指南（Commit & PR Guidelines）

- 使用简短祈使句的提交消息（例如 `Fix Claude CLI parser`、`Improve cookie import errors`）。
- 提交保持单一改动范围。
- PR / 补丁中包含：
  - 行为变更摘要
  - 运行过的命令（`cargo test`、`pnpm test`、`.\scripts\local-check.ps1` 等）
  - UI 改动的截图 / GIF（Windows）
  - 相关时关联 issue / 引用
- 存在托管 PR 检查（`.github/workflows/pr-check.yml`）；仍要运行并报告本地片段。不要说没有 CI。
- 涉及 UI / 托盘 / 设置 / 悬浮条 / 视觉的 PR：**CUA Driver 证明为默认要求**（[trycua/cua](https://github.com/trycua/cua)），且必须在**全新本地重建**之后——见 [UI validation with CUA](#ui-validation-with-cua-trycuacua)。如果无法使用 CUA，说明原因并附等效手动证明（PR 模板复选框）。
- 非平凡合并前：当项目流程要求时进行彻底的（thermo-nuclear）结构审查。

## 发布与 Winget 说明（Release & Winget Notes）

- GitHub 发布产物稳定后，把 Winget 更新当作常规发布步骤。
- Winget 不跟踪 GitHub 的 "latest" 发布；每个版本都需要在 `microsoft/winget-pkgs` 中拥有自己不可变的 manifest 目录，例如 `manifests/f/Finesssee/Win-CodexBar/0.23.6/`。
- 常规版本号提升时，复制上一份已批准的 manifest 目录，仅修改版本相关字段：`PackageVersion`、`InstallerUrl`、`InstallerSha256`、`DisplayName`、`DisplayVersion`、`ReleaseNotes`、`ReleaseNotesUrl`。
- 除非确有打包原因，保持稳定的包标识与安装器行为不变：`PackageIdentifier`、`InstallerType`、`Scope`、`ProductCode`、`Publisher`、包 URL 与静默安装行为。
- 打开 Winget PR 前，验证发布安装器 URL 可解析，并重新计算下载产物的 SHA-256。Windows 上可用时运行 `winget validate`。
- 首个 Winget 包提交已在 `microsoft/winget-pkgs#366653` 获批；v0.23.5 更新在 `microsoft/winget-pkgs#366794` 获批。后续更新会更快，但仍需等待 Microsoft 的验证/审查。

---

# 当前会话状态（Session Notes — 供 codex 继续处理）

> 本段由 2026-08-10 会话写入，供后续 codex / agent 会话直接接续使用。

## 项目当前位置与环境

- **源码唯一副本**：`D:\space_dev\project\My\win-codexbar`（git 仓库完整）。旧 TEMP 副本 `C:\Users\10453\AppData\Local\Temp\opencode\win-codexbar` 已删除。
- **构建产物目录**：`C:\Users\10453\Documents\CodexBar-Builds\`（NSIS + MSI + 便携 exe 三件套，均为最新中文版）。
- **本机工具链**：
  - Rust/cargo：`D:\soft_dev\rust\rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\cargo.exe`
  - 必须设置 `CARGO_HOME=D:\soft_dev\rust\cargo`、`RUSTUP_HOME=D:\soft_dev\rust\rustup`、`RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc`，且把 toolchain bin 与 cargo bin 加入 PATH（rustup 无默认 toolchain）。
  - pnpm：`D:\soft_dev\pnpm\pnpm.cmd`（`D:\soft_dev\pnpm` 需在 PATH 中）。
  - 网络注意：cargo fetch 在线可用（曾短暂超时但可成功）；`--offline` 仅在依赖已缓存时使用。

## 最近一次会话已完成的工作

**1. 悬浮球特性整合（更早会话，已交付）**：Codex Quota Float（圆形悬浮球）作为内建功能整合进 Win-CodexBar——Rust 侧 `floatball` 子模块（窗口/命令/检查器）与前端 `FloatBall.tsx` 等组件均已就位并验证（窗口 "CodexBar Float Ball" 创建成功）。

**2. 仓库迁移**：源码从 TEMP 迁移至 `D:\space_dev\project\My\win-codexbar`（robocopy，排除 `target/` 与 `node_modules`；`.git` 完整保留）。迁移后重新执行了 `pnpm install` 与 Rust 全量编译。

**3. 界面中文化（默认简体中文，专有名称保留英文）**：
- `rust/src/settings/types.rs`：`Language` 枚举 `#[default]` 从 `English` 改为 `Chinese`。
- `rust/src/settings.rs`：相关注释同步为中文语义。
- `rust/src/settings/tests.rs`：两个默认语言测试改名为 `test_language_defaults_to_chinese` / `test_settings_load_missing_language_field_defaults_to_chinese` 并断言 Chinese。
- `apps/desktop-tauri/src/i18n/LocaleProvider.tsx`：错误兜底文案 `Locale load failed` → `语言加载失败`。
- `rust/src/locale/zh-CN.ftl`：补齐 13 个缺失键（CodexAccounts 系列）+ 32 个未翻译键中文化；键数与 en-US 对齐（751/751）。
- `rust/src/locale/zh-TW.ftl`：同样补齐 13 键 + 31 键繁体化（751/751）。
- 保留英文的值均为专有名称（Codex、Claude、GitHub、OpenAI、API、URL、占位符等）。

**4. 验证结果（全部通过）**：
- `cargo test`：957 个测试全部通过（语言相关 15/15）。
- `pnpm run check-locale`：751 键 Rust↔TS 匹配 OK。
- `pnpm run build`（tsc --noEmit + vite build）：通过。
- 中文字符串（简体 + 繁体）已确认内嵌进 `target\release\codexbar-desktop-tauri.exe`。
- 启动冒烟测试：Float Ball 窗口正常创建。

**5. 重新打包（中文版）**：
- `pnpm exec tauri build` 完成，产物：
  - `CodexBar Desktop_0.47.0_x64-setup.exe`（NSIS，8.1MB）
  - `CodexBar Desktop_0.47.0_x64_en-US.msi`（MSI，11.2MB）
  - `codexbar-desktop-tauri.exe`（便携版，28.9MB）
- 均已复制到 `C:\Users\10453\Documents\CodexBar-Builds\`；旧包备份为 `__old_*` 前缀文件（可清理）。

## 已知状态与后续建议

- 本机 `%APPDATA%\CodexBar\settings.json` **无 `ui_language` 字段**（该文件为 DPAPI 加密的 "codexbar.secure-file"），因此新安装默认即中文界面；用户后续可在设置中切换语言。
- 若之后要对外发布 / 提交 PR：预计需要跑 `.\scripts\local-check.ps1`（本地 CI 镜像）、对 UI 改动附 CUA 或手动截图证明（本机可用 `%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`），并按仓库规范提交（简短祈使句、单一范围）。
- `target/` 与 `node_modules` 未纳入 git；迁移后首次全量编译耗时约 4-6 分钟（已缓存于 `D:\soft_dev\rust\cargo\registry`）。
- 尚未执行 git commit（用户未要求）。后续如需提交，先 `git status` / `git diff` 核对改动范围（应为 settings 语言默认值、locale 翻译、LocaleProvider 文案）。