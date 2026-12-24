<div align="center">

<img src="docs/media/hero.png" alt="VibeKarma：干得好，画个饼；跑偏了，抽一下。Codex 桌面伴侣。" width="100%" />

# VibeKarma

**给你的 Codex 一点奖励，一点鞭策，再留下一本反省日记。**

<p>
  <a href="https://github.com/Li-Rui-Zhe/VibeKarma/releases"><img src="https://img.shields.io/github/v/release/Li-Rui-Zhe/VibeKarma?style=flat-square&amp;label=release&amp;color=173d33" alt="GitHub Release" /></a>
  <img src="https://img.shields.io/badge/desktop-Windows%20%7C%20macOS-173d33?style=flat-square" alt="Windows 与 macOS" />
  <img src="https://img.shields.io/badge/built%20with-Tauri%202-b58a34?style=flat-square" alt="Built with Tauri 2" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-b58a34?style=flat-square" alt="Apache License 2.0" /></a>
</p>

[下载](#下载安装) · [演示](#动态演示) · [上手](#快速开始) · [FAQ](#常见问题) · [开发](docs/DEVELOPMENT.md)

[下载已发布版本](https://github.com/Li-Rui-Zhe/VibeKarma/releases/latest) · [当前源码 v0.5.0 的变化](docs/releases/v0.5.0.md)

</div>

<img src="docs/media/divider.svg" alt="" width="100%" />

## 当它说“完成了”，你想给点反馈

有时候，Codex 把问题修得干净利落，你想给它画个饼。

有时候，你只让它改一行，它却顺手重写了半个项目，你想让它长点记性。

在 Codex 窗口上甩一下鞭子，或亲手画一个饼。本机 Codex CLI 会把这次经历写成第一人称日记。

| 功能 | 你可以做什么 |
| :--- | :--- |
| 🪢 **鞭策一下** | 甩动物理鞭子，体验抽击、声音和鞭痕反馈。 |
| 🥨 **奖励一下** | 亲手画出轮廓，松手以后，大饼现场兑现。 |
| 📖 **反省日记** | 翻一翻它的第一人称日记，留住合作里的小故事。 |
| 🔧 **CLI 管理** | 检查版本、一键更新，遇到问题可复制修复说明。 |

## 动态演示

<table>
  <tr>
    <td width="50%" align="center">
      <h3>🪢 跑偏了，鞭策一下</h3>
      <p>挥动鼠标甩鞭，点左键放手。</p>
      <img src="docs/media/whip.gif" alt="鞭子随鼠标摆动，放手后落下的交互演示" width="100%" />
    </td>
    <td width="50%" align="center">
      <h3>🥨 干得好，画个大饼</h3>
      <p>承诺画在屏幕上，松手就兑现。</p>
      <img src="docs/media/reward.gif" alt="按住鼠标画出椭圆轮廓，松手后出现大饼的交互演示" width="100%" />
    </td>
  </tr>
</table>

### 📖 它的反省，装订成册

上次你让它改一个逗号，它重写了半段。这次你夸它终于忍住了，它可能还在想那两个空格。

> 那个逗号旁边有两个空格。<br />
> 我看见了。<br />
> 我换完逗号就走了，带着两个空格还活在世上的消息，领了一张饼。<br />
> 现在有点睡不着。到底为什么有两个。

在「设置 → 日记」里填写希望 Codex 怎么称呼你，点「保存称呼」。留空默认用「你」。称呼会随写作素材发送给本机 CLI 配置的服务，已写好的日记保持原样。

日记可以按奖励或挨打筛选。点顶部的阅读布局按钮，在双页翻书和单栏阅读之间切换。如果日记提到了以前的事，点页脚的「翻到那天」就能回到关联的那一篇。

<p align="center">
  <img src="docs/media/diary.gif" alt="翻开日记，筛选奖励，切换单栏后点「翻到那天」查看旧事" width="900" />
</p>

<details>
<summary><strong>🔧 看看 CLI 一键更新演示</strong></summary>

<br />

打开「设置 → Codex CLI」查看当前路径和版本。展开「更新帮助」可以查看安装方式、复制更新说明。支持一键更新时，点击「一键更新」即可升级。应用会核对同一路径的版本，成功后自动重试待写的日记。

<p align="center">
  <img src="docs/media/cli-update.gif" alt="在 Codex CLI 设置中展开更新帮助，一键更新并查看新版本" width="580" />
</p>

更新失败会弹出可复制的排查说明，包含版本、安装方式、CLI 路径和错误详情。复制的文字会隐藏常见凭据，并将用户主目录缩写为 `~` 或 `%USERPROFILE%`。

</details>

### 🍎 让日记参考当前聊天

Mac 上点「去设置」→「打开辅助功能设置」，允许 VibeKarma 后切回应用，卡片会自动检测。若显示「未生效」，展开「授权帮助」核对系统里勾选的版本。Windows 可直接在「设置 → 聊天读取」查看检测结果。

**新安装默认开启两个开关，升级沿用已保存的选择。** 写日记时，聊天素材会交给本机 Codex CLI 配置的服务，可能由远程模型处理。你可以在「设置 → 聊天读取」调整范围。

| 想让日记参考什么 | 怎么设置 | 会读取什么 |
| :--- | :--- | :--- |
| 当前会话 | 两项都开启 | 「已匹配」时最多读取最近 5 轮对话，共计最多 12,000 个字符，可能包含屏幕外的消息。 |
| 仅窗口文字 | 关闭「优先读取本地会话」 | 「读取正常」表示已通过 macOS 辅助功能或 Windows UI Automation 读到窗口文字。 |
| 仅反馈和历史记录 | 关闭「读取当前聊天」 | 停止两种聊天读取，同时清除待重试日记缓存的聊天原文。 |

匹配本地会话时，请展开 Codex 侧栏，让当前会话标题可见。重名、标题不一致或找不到本地记录时，应用会尝试读取窗口文字。提交奖惩时会再次核对，若互动期间切换了已匹配的会话，本次日记会跳过聊天。

<p align="center">
  <img src="docs/media/mac-chat-permission.gif" alt="Mac 授权后匹配本地会话，切换为仅读窗口文字，再关闭聊天读取" width="580" />
</p>

> 演示使用当前项目界面和实际交互动效；日记、连接状态、CLI 更新和权限切换使用演示数据。GIF 不含声音。素材说明见 [展示素材](docs/media/README.md)。

<img src="docs/media/divider.svg" alt="" width="100%" />

## 下载安装

**[下载最新正式版](https://github.com/Li-Rui-Zhe/VibeKarma/releases/latest)** · [v0.5.0 版本说明](docs/releases/v0.5.0.md)

展开 Release 下方的 **Assets**，按设备选择一个安装包。

| 设备 | 文件名末尾 | 用途 |
| :--- | :--- | :--- |
| Mac · Apple Silicon | `_aarch64.dmg` | M 系列芯片 |
| Mac · Intel | `_x64.dmg` | Intel 处理器 |
| Windows x64 | `_x64-setup.exe` | 常规安装 |

**Windows** 用户请退出旧版后运行 EXE，按安装向导完成安装。安装包未签名，请确认下载来源。

### 🍎 Mac 安装与注意事项

从苹果菜单 →「关于本机」查看芯片。Mac 应用采用临时签名，尚无 Developer ID 签名和公证。

1. 退出旧版，打开 DMG，将 **VibeKarma.app** 拖入“应用程序”。升级时选择替换，弹出镜像后从“应用程序”启动。
2. 首次打开若提示开发者无法验证，确认来自本仓库后，按 [Apple 官方说明](https://support.apple.com/zh-cn/102445) 在“系统设置 → 隐私与安全性”中选择“仍要打开”。
3. 读取聊天需要在“系统设置 → 隐私与安全性 → 辅助功能”中允许 **VibeKarma**。点击主页「去设置」可直接定位到权限卡片。授权后切回应用会自动检测。
4. 保持有消息的 Codex 会话可见。建议安装并登录外部 Codex CLI，也可使用桌面客户端内置的 CLI。未授权、聊天读取失败或超时时会显示原因，仍可奖惩，日记改用填写原因和近期日记。

安装、旧版本授权失效的处理方法与实测范围见 [Mac 使用说明](docs/MACOS.md) 和 [验证记录](docs/MACOS_VERIFICATION.md)。

## 快速开始

### 1. 准备 Codex

想先试试手感，直接打开 VibeKarma 就可以。没有可见窗口时，在本窗口操作。没有可用的 CLI 或窗口时，反馈会保存在本机。

想让它写日记，安装并登录 [Codex CLI](https://developers.openai.com/codex/cli/)，再打开 Codex 桌面客户端，进入一个可见的任务窗口。

VibeKarma 优先使用外部独立安装的 CLI；没有可用外部 CLI 时，会尝试桌面客户端内置的 CLI 作为备用。也可以在设置中手动选择 CLI 文件。

### 2. 选一种反馈

在 VibeKarma 中，可选地写一句原因，再点击 **鞭策一下** 或 **奖励一下**。

| 动作 | 操作 | 撤回 |
| :--- | :--- | :--- |
| 鞭策 | 甩动鼠标；左键放手并结束这次交互。 | `Esc` 或鼠标右键。 |
| 奖励 | 按住左键画出一个饱满的轮廓，松手兑现。 | `Esc` 或鼠标右键。 |

轮廓太小或太薄时可以重新画。一次鞭策中可以连续抽击，结束后只记录一次反馈。

### 3. 等它把这页日记写完

窗口和 CLI 就绪后，每次反馈都会自动启动独立的日记进程。写好后，点击 **反省日记**，看看它这次怎么解释。

```text
选一种反馈 → 在 Codex 窗口上互动 → 记录一次反馈 → CLI 写日记 → 翻开日记本
```

窗口或 CLI 不可用时，奖惩和原因会自动保存在本机，界面会提示保存结果。旧版已选择「仅在本机记录」的用户可在「设置 → 日记」启用 Codex 写日记，启用后聊天读取默认关闭。

写日记时，应用会把过去 24 小时内本次之前最近三次用于生成日记的奖惩时间、类型和已填原因按顺序提供给 Codex。每篇随机抽取一句表达提示，具体感受由 Codex 自己写。详见[日记模板](docs/DIARY_PROMPT.md)。

有聊天或反馈原因时，还会提供最近三篇 Codex 日记的摘录。填写反馈原因时，它还会按关键词和近义说法找一条相关的旧批评。确实提起旧事时，点页脚的 **翻到那天** 就能找到原文。仅在本机记录的内容不参与。

在 **设置 → 日记 → 忘掉以前的事** 确认后，后续日记从头积累反馈记录和旧事，原来的日记和反馈日志仍保留。

Mac 需要辅助功能授权才能读取聊天文本；未授权或读取失败时会提示，并改用反馈原因和近期日记。

<img src="docs/media/divider.svg" alt="" width="100%" />

## 常见问题

<details>
<summary><strong>它会打断当前 Codex 任务，或者改变模型的行为吗？</strong></summary>

<br />

交互覆盖层负责动效，独立 CLI 进程负责写日记。反馈不会注入当前对话，也不会改写正在进行的 Codex 任务。这是一种有趣的协作留痕方式；它不会训练模型，也不保证模型下次改变行为。

</details>

<details>
<summary><strong>为什么推荐外部 CLI？和内置 CLI 有什么区别？</strong></summary>

<br />

外部 CLI 可以按自己的安装方式更新，也便于查看版本和排查问题。内置 CLI 随 Codex 桌面客户端一起更新，其路径和启动权限可能随客户端版本变化，因此用于兼容性备用。

一键更新会核对当前路径和版本，更新后再次验证同一路径。内置 CLI 会提示更新桌面客户端；无法识别安装方式或手动固定到旧版本目录时，会提供手动处理建议。

</details>

<details>
<summary><strong>CLI 更新需要代理吗？失败了怎么办？</strong></summary>

<br />

是否需要代理取决于本机网络。检查和更新需要能访问官方发布服务及原安装方式的下载服务；应用不会自动开启代理。

更新失败后，弹窗会提供修复文字和 **复制解决提示** 按钮，可以直接发给 Codex。修复后重新检测，再点击 **重试日记**，无需重新奖惩。

</details>

<details>
<summary><strong>支持 macOS 吗？</strong></summary>

<br />

支持 Intel 与 Apple Silicon Mac，使用原生窗口 API 识别和跟随桌面窗口。读取当前聊天内容需要在“系统设置 → 隐私与安全性 → 辅助功能”中允许 VibeKarma，应用设置中提供入口；未授权仍可奖惩和生成日记。

CLI 更新代码适配了 Homebrew、npm 和官方独立安装方式；内置 CLI 随 Codex 桌面客户端更新。授权后如果只是窗口暂时读不到文本，主页会说明日记使用的素材。安装与排查步骤见 [Mac 使用说明](docs/MACOS.md)。

</details>

<details>
<summary><strong>需要额外填写 API Key 吗？数据放在哪里？</strong></summary>

<br />

日记进程沿用本机 Codex CLI 的登录、Provider 和环境配置。正常使用已登录的 CLI 时，无需在 VibeKarma 中额外填写密钥。

反馈日志、设置和日记默认保存在系统应用数据目录。Windows 会从旧目录 `D:\VibeKarmaData` 导入日记、日志和聊天读取等偏好，保留原文件。曾手动指定 CLI 的用户请在设置中重新选择。指定 `VIBEKARMA_DATA_DIR` 可使用独立的数据目录。

日记生成失败或中途退出后，重启应用可点击「重试日记」。同一次运行内重试可沿用原聊天，重启后使用原反馈和日记片段。

生成日记时，所需窗口上下文、反馈和选中的日记片段会交给你配置的 Codex CLI / Provider 处理。更多说明见 [SECURITY.md](SECURITY.md)。

</details>

## 本地开发

项目使用 **Tauri 2 · React 19 · TypeScript · Rust · SQLite**。

准备 Node.js 22+、pnpm 10 和 Rust stable，以及对应平台的桌面开发环境，然后运行：

```bash
git clone https://github.com/Li-Rui-Zhe/VibeKarma.git
cd VibeKarma
pnpm install
pnpm run tauri dev
```

测试、构建、数据目录与发布流程见 [开发指南](docs/DEVELOPMENT.md)。

## 一起把这个小玩具做得更好

**遇到 Bug，欢迎 [提交 Issue](https://github.com/Li-Rui-Zhe/VibeKarma/issues/new?template=bug_report.yml)。** Windows、Mac 的问题都欢迎反馈，也欢迎提交 Pull Request。

反馈时请附系统版本、设备架构、应用与 CLI 版本、复现步骤，以及预期和实际结果。Mac 问题请补充辅助功能授权状态、显示器情况；更新失败可附弹窗里的错误摘要，提交前检查并移除密钥、私人聊天和个人路径。

如果 VibeKarma 让你和 Codex 的协作多了一点乐趣，欢迎给它一颗 ⭐。

<img src="docs/media/divider.svg" alt="" width="100%" />

<div align="center">

**饼要画，活也要干。**

[Apache License 2.0](LICENSE) · Copyright 2026 LiRuiZhe · [NOTICE](NOTICE)

<sub>随项目提供的字体资源遵循 SIL Open Font License 1.1，许可文本见 <code>src/assets/fonts/</code>。</sub>

</div>
