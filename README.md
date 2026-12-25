<p align="center">
  <a href="docs/media/hero.png">
    <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/hero.png" alt="VibeKarma 控制台，反馈框里写着「快点干活！」" width="100%" />
  </a>
</p>

**VibeKarma 是 Codex 的桌面伴侣。** 你在任务窗口上甩一鞭、画个饼，Codex 把这次经历写进自己的反省日记。

## 下载安装

| 设备 | 下载 v0.5.0 | 安装方法 |
| --- | --- | --- |
| macOS | [M 系列 DMG](https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/v0.5.0/VibeKarma_0.5.0_aarch64.dmg) · [Intel DMG](https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/v0.5.0/VibeKarma_0.5.0_x64.dmg) | 打开 DMG，将 VibeKarma 拖入「应用程序」 |
| Windows 10 / 11 · x64 | [Windows EXE](https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/v0.5.0/VibeKarma_0.5.0_x64-setup.exe) | 运行 EXE，按向导安装 |

升级前请先退出旧版。Windows 安装包未签名，Mac 版采用临时签名，尚未公证。

[Mac 安装与授权指南](docs/MACOS.md) · [v0.5.0 更新说明](docs/releases/v0.5.0.md) · [所有版本](https://github.com/Li-Rui-Zhe/VibeKarma/releases)

## 第一次使用

在 VibeKarma 里选一个动作，再到 Codex 桌面窗口上操作。反馈原因可以留空。

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <strong>鞭策一下</strong>
      <p>挥动鼠标甩鞭，左键结束。</p>
      <a href="docs/media/whip.gif">
        <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/whip.gif" alt="填写「快点干活」，连续抽八鞭后点左键放手" width="390" />
      </a>
    </td>
    <td width="50%" align="center" valign="top">
      <strong>奖励一下</strong>
      <p>按住左键画圈，松手出饼。</p>
      <a href="docs/media/reward.gif">
        <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/reward.gif" alt="填写「干的不错，兄弟」，按住左键画圈，松手后出现一张饼" width="390" />
      </a>
    </td>
  </tr>
</table>

按 `Esc` 或点鼠标右键可以取消。连续甩几鞭，结束时只记一次。

### 翻开反省日记

登录 [Codex CLI](https://developers.openai.com/codex/cli/) 后，Codex 会在独立会话里写日记。反馈不会发到当前对话里，也不会打断任务。找不到 Codex 窗口或 CLI 时，反馈和原因会保存在本机。

点 **反省日记**，可以按「挨打」或「奖励」筛选。点页脚的「翻到那天」，就能读到它提起的那篇旧日记。

<p align="center">
  <a href="docs/media/diary.gif">
    <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/diary.gif" alt="从「快点干活」到「干的不错，兄弟」，翻看同一个任务的两篇示例日记" width="900" />
  </a>
</p>

## 写日记时会读取什么？

**新安装默认开启两个读取选项，升级沿用原有设置。** 写日记时，反馈、称呼、相关历史记录和可读取的聊天会交给本机 CLI 配置的服务，可能由远程模型处理。你可以在「设置 → 聊天读取」调整范围。

| 读取范围 | 怎么设置 |
| --- | --- |
| 最近的对话 | 两项都开启。匹配到当前会话后，最多读取最近 5 轮、共 12,000 个字符，可能包含屏幕外的消息。匹配失败时尝试读取窗口文字。 |
| 仅窗口文字 | 保持「读取当前聊天」开启，关闭「优先读取本地会话」。 |
| 跳过聊天 | 关闭「读取当前聊天」。Codex 仍可根据反馈和历史记录写日记。 |

## 常见问题

<details>
<summary><strong>怎么确认读到了当前聊天？</strong></summary>

展开 Codex 侧栏，让当前会话标题可见。在「设置 → 聊天读取」中，「已匹配」表示找到了本地会话，「读取正常」表示读到了窗口文字。

Mac 需要辅助功能权限。点「去设置 → 打开辅助功能设置」，允许 VibeKarma 后切回应用即可重新检测。

<a href="docs/media/mac-chat-permission.gif">
  <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/mac-chat-permission.gif" alt="Mac 辅助功能授权与聊天读取范围切换演示" width="580" />
</a>

</details>

<details>
<summary><strong>怎么改称呼，或让它忘掉以前的事？</strong></summary>

在「设置 → 日记」里填写称呼并保存，留空时用「你」。选择「忘掉以前的事」后，新日记从头积累记忆，旧日记和反馈日志仍保存在本机。

</details>

<details>
<summary><strong>日记没写出来，怎么处理？</strong></summary>

打开「设置 → Codex CLI」检查路径和版本。应用优先使用独立安装的 CLI，也会尝试桌面客户端内置的 CLI。旧版用户若选过「仅在本机记录」，可在「设置 → 日记」启用 Codex 写日记。

看到「一键更新」时可以直接升级，成功后会自动重试待写日记。其他情况可展开「更新帮助」，或在报错弹窗里点「复制解决提示」，修复后点「重试日记」。

<a href="docs/media/cli-update.gif">
  <img src="https://cdn.jsdelivr.net/gh/Li-Rui-Zhe/VibeKarma@f7eeb5b519dd6c0e574d2a01d860ee52d29a4882/docs/media/cli-update.gif" alt="查看 CLI 版本、展开更新帮助并一键更新" width="580" />
</a>

</details>

---

[开发指南](docs/DEVELOPMENT.md) · [数据与隐私](SECURITY.md) · [日记写作规则](docs/DIARY_PROMPT.md) · [演示素材与示例数据](docs/media/README.md) · [反馈问题](https://github.com/Li-Rui-Zhe/VibeKarma/issues/new?template=bug_report.yml)

[Apache License 2.0](LICENSE) · Copyright 2026 LiRuiZhe · [NOTICE](NOTICE) · [字体许可](src/assets/fonts/)
