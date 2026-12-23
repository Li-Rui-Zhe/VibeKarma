# VibeKarma 开发指南

[← 返回项目首页](../README.md)

## 环境要求

| 项目 | 要求 |
| :--- | :--- |
| 系统 | Windows 10/11，或 Intel / Apple Silicon macOS |
| Node.js | 22 或更高版本 |
| pnpm | 10；仓库指定 `10.13.1` |
| Rust | stable |
| Windows 原生构建 | Visual C++ Build Tools、Windows SDK、WebView2 Runtime |
| macOS 原生构建 | Xcode Command Line Tools |
| 使用日记功能 | 生成日记需要已登录的 Codex CLI 和可见的 Codex 窗口。本机记录可以独立使用。 |

## 启动

```bash
pnpm install
pnpm run tauri dev
```

开发服务器使用 `127.0.0.1:1420`。端口被旧开发进程占用时，先关闭该进程，再重新启动。

主窗口在 Windows 默认 `580 × 400`，在 macOS 默认 `580 × 360`，打开日记本时切换为 `1000 × 700`。透明交互窗口只在奖惩期间显示。

只查看前端预览：

```bash
pnpm dev
```

浏览器预览使用示例日记与窗口数据；真实桌面窗口识别、CLI 调用和透明覆盖层需要 Tauri 原生环境。

## 检查与构建

```bash
node scripts/check-release.mjs
pnpm test
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

在对应系统运行与 Release 相同的打包脚本。脚本会将 Rust 编译路径中的用户主目录、项目目录和自定义 Cargo 目录映射为通用路径，并校验安装包名称和版本。

```bash
# Windows x64
pnpm run bundle

# macOS
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm run bundle
# 在对应机型执行。非本机架构可追加 --inspect-only，仅检查包内容和签名。
bash scripts/check-mac-dmg.sh src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/*.dmg
bash scripts/check-mac-dmg.sh src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/*.dmg
```

检查脚本要求每种格式只保留本次构建的一份安装包。可设置绝对路径 `CARGO_TARGET_DIR` 隔离新旧构建，并相应调整 DMG 检查路径。发布工作流从安装包启动程序前，会检查可执行文件中是否残留构建用户的主目录路径。

运行已构建前端与原生后端：

```bash
pnpm build
cargo run --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
```

## 技术结构

```text
src/
  App.tsx                       控制台、设置、CLI 状态与修复弹窗
  OverlayApp.tsx                透明交互层、画饼与反馈
  components/ChatContextAccess.tsx  聊天读取、Mac 授权与返回检测
  components/FeedbackAction.tsx  鞭策与奖励入口
  components/WhipPhysics.tsx     鞭子的物理运动与抽击反馈
  components/DiaryBook.tsx       翻页、筛选与长文分页
  lib/backend.ts                原生命令与浏览器预览数据
src-tauri/src/
  codex.rs                      CLI 调度、日记生成与失败重试
  diary.rs                      日记语气、创作素材、输出解析
  codex/resolver.rs              CLI 检测、路径与调用优先级
  codex/updater.rs               更新方式识别、执行与原路径验证
  codex/diagnostics.rs           分类错误与可复制的处理说明
  codex/{windows,macos}.rs       各平台 CLI 发现
  codex_window/{macos,windows}.rs  原生窗口定位与文字读取
  codex_window/session.rs        两端共用的本地会话核对、读取和回退
  codex_window/context_reader.rs  两端共用的有界文本遍历
  storage/{memory,queue,migration}.rs  日记检索、持久化任务与旧目录导入
  storage.rs                    设置、事件与 SQLite 日记存储
docs/media/                     GitHub 首页的展示图片和 GIF
```

反馈只静默记录一次，再由独立的 CLI 进程写日记；它不会注入或改写当前 Codex 对话。

## 验证聊天读取

在 Mac 和 Windows 上分别打开两条内容不同的测试会话。使用合成消息，避免把真实聊天写入测试报告。

1. 关闭「优先读取本地会话」，确认只读取窗口文字。开启后展开侧栏，确认标题唯一时能看到「已匹配」。
2. 提交前切换会话，检查本次反馈跳过聊天。将两个会话改为同名，确认不会根据更新时间猜测会话。
3. 用超过五轮的会话检查读取上限。对话解析保留最近五轮、最多 12,000 个字符，跳过工具输出和过程消息。
4. 在「仅在本机记录」模式下，确认不读取聊天、不调用日记模型。

自动化测试使用临时 SQLite 和合成 JSONL，覆盖重名、错误元数据、会话变化与窗口回退。CI 的启动检查验证应用和数据库初始化，实际的侧栏匹配仍需在 Codex 桌面端验证。

## CLI 发现与更新

自动模式先检查外部 CLI，再尝试桌面客户端内置 CLI。手动配置 CLI 后，优先使用指定路径；指定文件不可用时会提示修复或切回自动检测。

macOS 会在 `/Applications` 和 `~/Applications` 下查找 `Codex.app` 与 `ChatGPT.app`，同时支持 `Contents/Resources/codex` 和 `Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`。验证内置 CLI 时，从 Finder 启动应用，在设置中确认检测到的路径和版本，避免终端的 `PATH` 掩盖路径识别问题。

- 候选文件通过短超时的 `--version` 检查，跳过损坏的候选。
- 设置中展示实际路径、版本与来源；启动成功不代表当前模型、账号或网络一定可用。
- 旧设置中的 `codex`、`codex.cmd` 等命令名仍可通过 `PATH` 解析。
- 更新检查成功后缓存 30 分钟，失败后缓存 60 秒；手动检查可强制刷新。
- 官方独立安装使用自更新；npm 使用原安装前缀；macOS Homebrew 使用对应 cask。
- 更新期间禁止并发生成日记。更新前后校验原路径及版本，防止只更新另一份 CLI。
- 内置 CLI、手动固定版本目录和无法识别的安装方式提供人工处理建议。
- 更新成功后自动重试待写日记。任务在调用 CLI 前入库，写入成品与移除任务使用同一事务。进程退出时系统释放任务锁，重新打开应用可手动重试。聊天原文只在同一进程内复用，跨重启保留反馈、时间、情绪强度和选中的日记片段。

Windows 商店版客户端位于系统管理的 `WindowsApps` 目录，内部 CLI 可能无法启动。遇到这种情况应安装外部 CLI；不要通过修改系统目录权限来绕过限制。

## 本地数据

默认使用系统应用数据目录。Windows 首次检测到旧目录 `D:\VibeKarmaData` 时，按 ID 合并旧日记，原日志归入 `events/legacy`。缺少当前设置时仅导入记录模式，CLI 路径、配置目录和环境变量需重新指定。导入失败会写入 `legacy_import_failed` 事件，下次启动重试。显式指定 `VIBEKARMA_DATA_DIR` 时跳过导入。

```text
settings.json                  日记模式、称呼、本地会话开关、CLI 路径、Codex 配置目录及额外环境变量
events/YYYY-MM-DD.jsonl         反馈与本地事件
vibekarma.sqlite3               日记数据库
cli-update-cache/              更新缓存与临时下载
```

旧版本的 `diaries/index.json` 首次启动时会导入 SQLite，原文件保留。

日记 CLI 使用临时会话与 `read-only` 沙箱，工作目录为应用数据目录。日记进程沿用本机登录、Provider、`CODEX_HOME`，也可通过本地设置指定配置目录或额外环境变量。

SQLite FTS5 为 Codex 生成的日记建立中文双字和英文单词索引。每次选最近三篇，另按反馈原因或窗口末尾文字匹配最多一篇相关旧日记。窗口上下文、反馈和选中的片段由本机 CLI 配置的 Provider 处理。真实日志、数据库、认证文件和密钥不应进入公开仓库或展示素材。

Windows 通过 Win32 和 UI Automation 读取窗口。macOS 读取聊天内容需要辅助功能授权；未授权或读取失败不会阻止奖惩，会显示提示并降级生成日记。实现范围与后续验证步骤见 [Mac 验证说明](MACOS_VERIFICATION.md)。

复测 Mac 授权时，可以给本地测试包使用独立的名称和应用标识。这样能在系统辅助功能列表中直接区分正式版与测试版。运行下面的命令后，从 Finder 启动生成的 VibeKarma Test.app，并在系统设置中允许这一项。独立标识使用独立的默认数据目录。

```bash
pnpm run tauri build --debug --bundles app --config '{"productName":"VibeKarma Test","identifier":"com.vibekarma.localtest"}'
```

## 发布流程

1. 同步 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json` 的版本，更新 README 和 `docs/releases/v版本号.md`。运行 `node scripts/check-release.mjs` 核对版本、说明、安装包名称和首页素材。
2. 将代码合入 main，等待同一提交的 `CI` 全部通过。Windows、Intel Mac 和 Apple Silicon Mac 分别启动原生应用，等待隔离目录中的 SQLite 初始化（最多 60 秒），再确认进程持续运行 12 秒。Linux 执行编译检查和测试。
3. 为该提交推送对应的 `v*` 标签。`Release` 核对 CI 后构建 Windows x64 NSIS、Apple Silicon DMG 和 Intel DMG。Windows runner 静默安装 EXE 后启动程序。两种 Mac runner 分别挂载对应的 DMG，验证版本、单一架构、临时签名和启动。
4. 全部通过后上传三个安装包到唯一的草稿，核对 SHA-256。重跑时可以复用同名的 `untagged-*` 草稿。遇到重复草稿、额外附件或已发布的版本会停止。人工检查安装体验、真实聊天、辅助功能和版本说明。
5. 确认正式发布时，在构建产物保留期（14 天）内更新 `.github/release-publish.json` 的 `version`、`commit`、`ciRunId`、`buildRunId` 和 `releaseId`。该文件推到 main 会触发正式发布，也可在 main 手动重跑 `Publish verified release`。发布请求保留上一次发布的值，准备新版本时无需改动。

正式发布前会核对标签、提交、两次工作流的成功记录、草稿 ID 和三个附件的大小及 SHA-256。附件必须与指定打包运行的产物一致。标签之后只允许 README、docs 和 .github 变动。验证通过后将现有草稿关联到版本标签并转为正式版。

当前 Mac 构建使用 Ad Hoc 临时签名，打包后用 `codesign --verify --strict --all-architectures` 检查 DMG 内的应用。此检查验证包的完整性。跨版本授权需要单独测试，临时签名的应用更新后可能需要重新授权。正式签名证书与认证信息使用发布平台的加密秘密存储。

## 相关文档

- [首页与功能演示](../README.md)
- [展示素材说明](media/README.md)
- [Mac 安装与注意事项](MACOS.md)
- [安全说明](../SECURITY.md)
- [Apache License 2.0](../LICENSE)
- [署名与资源许可](../NOTICE)
