# VibeKarma 应用更新

**v0.6.0 及更早版本不再支持在线升级。请直接[下载最新版安装包](https://github.com/Li-Rui-Zhe/VibeKarma/releases/latest)，退出应用后覆盖安装。** 无需卸载，保留原有数据目录即可继续使用日记和设置。

v0.6.1 及更高版本可在「设置 → 关于」查看版本和更新说明。默认每天自动检查一次，包含仅在本机记录日记的模式。关闭后仍可手动检查。自动检查会访问 GitHub，不会上传聊天、日记和配置。发现新版时，设置和关于会显示红点。跳过仅针对当前版本，手动检查可再次查看。

确认「更新并重启」后，应用按平台下载，遇到网络错误自动重试一次。签名或版本校验失败会停止安装。日记生成或 CLI 更新期间请等待任务结束。Mac 请从「应用程序」启动。旧版或无法联网检查时，可退出应用并用官网安装包覆盖安装，保留原有应用数据目录。

## 发布维护

正式版 `vX.Y.Z` 只放两份 DMG 和一份 NSIS EXE。新版客户端先查询 GitHub Latest，发现更高的正式版后才读取固定清单 `https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/updater/update.json`。清单版本必须与 Latest 一致，下载地址必须匹配当前平台、版本和固定标签。安装前还会验证包签名和签名中的版本。

`updater` 是长期复用的预发布，始终保持 Pre-release，不能设为 Latest。更新包文件名带版本号。旧包保留以便已开始的下载完成，清单只指向当前版本。

### 应用内更新说明

在 `docs/releases/vX.Y.Z.md` 的一级标题和「## 下载」之间写更新内容。发布脚本会保留段落、列表和链接文字，去掉加粗标记、链接地址等 Markdown 格式。安装包链接和仅适用于 GitHub 页面的提示请放在「## 下载」下方。

### 发布步骤

1. 在签名 Mac 上检出对应发布提交，运行 `pnpm install --frozen-lockfile` 和 `node scripts/check-release.mjs`。把发布流程测试过的三个原始安装包放入项目根目录的 `installers/`。
2. 签名私钥位于 `~/.tauri/vibekarma/updater.key`。首次发布前做好加密备份，严格限制访问。配置文件只存公钥。若更换密钥，需要在仍持有旧私钥时先发布过渡版本。私钥遗失时旧客户端需要手动覆盖升级。
3. 运行 `pnpm updates:prepare`。核对未公开草稿需要通过环境变量 `GH_TOKEN` 提供仓库读取权限。脚本比对正式版资产摘要、检查两个 DMG、签名并验证三个更新包，使用临时目录试装 Mac 包。Mac 更新包只保留数字 UID 和 GID。签名前和上传前都会逐条检查归档，发现用户名或用户组名就停止。仅使用最后输出的验证成功目录。该命令不会发布。
4. 保持正式版为草稿，在签名 Mac 上使用已登录并有仓库发布权限的 GitHub CLI，先预演，再发布更新资源。将 `VERIFIED_DIR` 设为上一步输出的目录。脚本校验发布提交、草稿和签名，核对上传包的 SHA-256，最后替换清单。

```sh
pnpm updates:publish "$VERIFIED_DIR"
pnpm updates:publish "$VERIFIED_DIR" --publish
```

5. 两个命令成功后，立即通过原有正式版发布流程将草稿设为 Latest。清单与 Latest 切换之间，旧客户端可能暂时提示版本不匹配，请稍后重新检查。若正式版发布取消，应恢复固定入口上一份已验证的清单。
6. 在 Apple 芯片、Intel Mac 和 Windows x64 上分别从上一版检查更新，确认重启、版本号、历史日记及设置。

## 本机验证

在 Mac 上运行 `pnpm tauri build --ci --bundles app -- --locked`，再运行 `pnpm updates:prepare --smoke`。该模式使用一次性密钥、当前架构的应用和临时目录，检查包内容遭修改、版本不符以及签名正确的覆盖安装。验证产物仅用于测试。
