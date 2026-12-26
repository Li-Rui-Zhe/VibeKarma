# VibeKarma 应用更新

安装 v0.6.0 之后，在「设置 → 关于」查看版本和更新说明。默认每天自动检查一次，包含仅在本机记录日记的模式。关闭后仍可手动检查。自动检查会访问 GitHub，不会上传聊天、日记和配置。发现新版时，设置和关于会显示红点。跳过仅针对当前版本，手动检查可再次查看。

确认「更新并重启」后，应用按平台下载，遇到网络错误自动重试一次。签名或版本校验失败会停止安装。日记生成或 CLI 更新期间请等待任务结束。Mac 请从「应用程序」启动。旧版或无法联网检查时，可退出应用并用官网安装包覆盖安装，保留原有应用数据目录。

## 发布维护

正式版使用 `vX.Y.Z`，下载页仍放两份 DMG 和一份 NSIS EXE。应用查询 GitHub 最新正式版，只有发现更高版本时才会请求同仓库 `updater-vX.Y.Z` 预发布里的 `latest.json`。预发布也会出现在所有版本列表中。请勿将它标记为 Latest。

1. 在签名 Mac 上检出对应发布提交，运行 `pnpm install --frozen-lockfile` 和 `node scripts/check-release.mjs`。把发布流程测试过的三个原始安装包放入项目根目录的 `installers/`。
2. 签名私钥位于 `~/.tauri/vibekarma/updater.key`。首次发布前做好加密备份，严格限制访问。配置文件只存公钥。若更换密钥，需要在仍持有旧私钥时先发布过渡版本。私钥遗失时旧客户端需要手动覆盖升级。
3. 运行 `pnpm updates:prepare`。核对未公开草稿需要通过环境变量 `GH_TOKEN` 提供仓库读取权限。脚本比对正式版资产摘要、检查两个 DMG、签名并验证三个更新包，使用临时目录试装 Mac 包。仅使用最后输出的验证成功目录。该命令不会发布。
4. 在 GitHub 新建预发布，标签 `updater-vX.Y.Z` 指向正式版相同提交。上传验证目录中的两份 `.app.tar.gz`、一份 EXE 和 `latest.json`。签名已写入清单。先公开预发布，再将正式版草稿发布为 Latest。若使用 GitHub CLI，可用以下命令创建预发布。

```sh
gh release create "updater-v$VERSION" "$VERIFIED_DIR"/* --repo Li-Rui-Zhe/VibeKarma --target "$COMMIT_SHA" --prerelease --latest=false --title "VibeKarma $VERSION 应用内更新" --notes "应用内更新专用。手动安装请下载正式版。"
```

5. 使用已安装的上一版分别检查 macOS Apple 芯片、Intel 和 Windows x64，确认重启、版本号、历史日记及设置。v0.6.0 是首个带更新入口的版本，首次跨版本在线验证需要后续版本。

## 本机验证

在 Mac 上运行 `pnpm tauri build --ci --bundles app -- --locked`，再运行 `pnpm updates:prepare --smoke`。该模式使用一次性密钥、当前架构的应用和临时目录，检查包内容遭修改、版本不符以及签名正确的覆盖安装。验证产物仅用于测试。
