---
name: fntv-macos-release
description: "Fix, validate, package, and release the macOS arm64 + Windows x64 Xiaomi-remote builds of fntv-electron. Use when asked to change, rebuild, or release this fork. A GitHub Release must contain only the macOS ZIP and Windows EXE; never attach preview images."
---

# fntv 小米遥控器版发版（macOS arm64 + Windows x64）

用于 `/Users/sakura/Desktop/Code/mi_remote/fntv-electron`（fork：`joamg/fntv-electron`，分支 `release`）。

## 授权边界（重要）

- **日常代码修改**：修复并通过测试与验证后，可直接提交并推送到 `origin release`，并覆盖本地 `.app`（`/Users/sakura/Desktop/Code/mi_remote/飞牛影视-小米遥控器版.app` 与 `/Applications/飞牛影视.app`）。
- **发版**：**仅当用户明确要求发版（如「发版」「发个版」）时**，才执行版本号升级、打 tag、打包 ZIP、触发 Windows 构建和创建/更新 GitHub Release；不要在未获明确发版指令时擅自升版本号或发版。

## 固定发版规则

- **GitHub Release 必须同时包含 macOS arm64 与 Windows x64 两个安装包，绝不上传、嵌入或附带任何预览图（PNG）**：
  - macOS arm64：`fntv-v<version>-macOS-arm64.zip`（本机打包并上传）
  - Windows x64：`FNMedia_<version>_win_x64.exe`（通过 GitHub Actions `release.yml` 的 `workflow_dispatch` 在 `windows-latest` 上构建并自动上传到对应 tag）
  - 本地可以截图自查，但不要上传到 Release，也不要在 Release notes 里放图片。
- 其余流程与既有版本一致：
  - patch 版本号（如 `2.7.11` → `2.7.12`）；
  - 提交并推送到 fork 的 `release` 分支；
  - 若改动了 `third_party/fntv-mpv/portable_config/scripts/uosc/` 中的 5 个受管 Lua 文件（`main.lua`、`elements/Controls.lua`、`elements/Button.lua`、`elements/Speed.lua`、`elements/Timeline.lua`），必须同步更新仓库内的 `resource/mpv-uosc/`，以便 Windows CI 构建打包相同的小米遥控器 uosc 补丁；
  - 创建并推送 tag `v<version>`；
  - GitHub Release 标题 `飞牛影视 v<version>`，正文用简短中文 `修复：` 列表；
  - 更新工作区根目录的 `.app`、`/Applications/飞牛影视.app` 与中文名 ZIP；
  - 最终回复：修复原因、验证结果、测试数量、commit、Release 链接（确认含 macOS ZIP 与 Windows EXE 两个资产）、本地 ZIP 路径。
- 不要为了发版新建分支；所有提交直接进入当前 `release` 分支。
- 不修改上游 release（`v2.7.0`、`v2.7.1`）的历史资产。

## 路径

```bash
ROOT=/Users/sakura/Desktop/Code/mi_remote
REPO="$ROOT/fntv-electron"
APP="$ROOT/飞牛影视-小米遥控器版.app"
VERSION=$(node -p "require('$REPO/package.json').version")
ZIP="$ROOT/飞牛影视-小米遥控器-macOS-arm64-$VERSION.zip"
```

- 构建产物：`$REPO/release/mac-arm64/飞牛影视.app`
- 根目录保留旧版本 ZIP 时只新增新版本包，不要删掉历史 ZIP。

## 流程

1. 按根 `AGENTS.md` / `.trellis/` 的约束修改代码。常见重点文件：
   - `src/preload/plugins/remoteNavigation.ts`：方向键焦点、弹层、滚动（同时支持 `darwin` 与 `win32`）。
   - `src/preload/plugins/playMaskButton.ts`、`src/preload/core/playback.ts`：网页按钮拦截与 MPV 播放。
   - `src/main/handlers/plugins/media.ts`、`src/modules/players/impl/mpv.ts`：播放器生命周期与遥控器按键脚本（同时支持 `darwin` 与 `win32`）。
   - `resource/mpv-uosc/` 与 `third_party/fntv-mpv/portable_config/scripts/uosc/`：uosc 底部操作栏方向键走焦与播放列表补丁（修改时两边保持同步）。
   - `src/preload/plugins/titlebar.ts`：macOS 窗口/标题栏间距。
2. `npm test` 必须全绿。
3. 用真实键盘输入或 CDP `Input.dispatchKeyEvent` 验证目标流程；不能只验证 DOM 变化。
   - 开发实例：`env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . --remote-debugging-port=9333`
   - 打包实例：启动 `飞牛影视-小米遥控器版.app` 时通过 `open -n ... --args --remote-debugging-port=9334`。
   - 查询 `http://127.0.0.1:9333/json` / `9334/json`，用 `Runtime.evaluate` / `Input.dispatchKeyEvent`。
   - 9333 正在监听时，Electron 单实例锁会让新开的打包实例不监听 9334；测试打包版前先杀掉旧进程。
4. 提版本并提交（仅在用户明确要求发版时执行）：

```bash
cd "$REPO"
npm version patch --no-git-tag-version
git add <changed files> package.json
git commit -m 'chore(release): bump version to X.Y.Z'
git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin release
```

5. 构建 macOS arm64（不签名；不要让 electron-builder 自动发现签名）：

```bash
cd "$REPO"
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir --arm64 --publish never
```

6. 杀旧实例 → 覆盖安装本地 `.app` 与 `/Applications/飞牛影视.app` → 校验 `app.asar` SHA-256 → 打中文名 ZIP：

```bash
cd "$ROOT"
(pkill -x "飞牛影视" || true) && sleep 1.5
rm -rf "$APP" "/Applications/飞牛影视.app"
ditto "$REPO/release/mac-arm64/飞牛影视.app" "$APP"
ditto "$REPO/release/mac-arm64/飞牛影视.app" "/Applications/飞牛影视.app"
rm -f "$ZIP"
zip -qry -y "飞牛影视-小米遥控器-macOS-arm64-$VERSION.zip" "飞牛影视-小米遥控器版.app"
unzip -tq "$ZIP" | tail -1
```

7. 创建 tag 并发布 GitHub Release（先上传 macOS ASCII 文件名副本，避免 `gh` 上传中文名乱码）：

```bash
cd "$REPO"
git tag "v$VERSION"
git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin "refs/tags/v$VERSION"
cp "$ZIP" "/tmp/fntv-v$VERSION-macOS-arm64.zip"
gh release create "v$VERSION" "/tmp/fntv-v$VERSION-macOS-arm64.zip" \
  -R joamg/fntv-electron \
  --title "飞牛影视 v$VERSION" --notes $'修复：\n- ...'
rm -f "/tmp/fntv-v$VERSION-macOS-arm64.zip"
```

8. 触发 GitHub Actions 构建 Windows x64 并自动上传到同一个 Release `v$VERSION`：

```bash
gh workflow run release.yml -R joamg/fntv-electron --ref release \
  -f platform=windows -f release_tag="v$VERSION"
# 等待最新的 workflow_dispatch 运行完成
RUN_ID=$(gh run list -R joamg/fntv-electron --workflow=release.yml --event=workflow_dispatch -L 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN_ID" -R joamg/fntv-electron --exit-status
# 核验 Release 资产同时包含 macOS ZIP 与 Windows EXE（且绝无 preview.png）
gh api "repos/joamg/fntv-electron/releases/tags/v$VERSION" --jq '[.assets[].name]'
# 应为 ["FNMedia_X.Y.Z_win_x64.exe", "fntv-vX.Y.Z-macOS-arm64.zip"]
```

9. 启动最终交付的根目录 App（不带调试参数）并留在运行状态：

```bash
env -u ELECTRON_RUN_AS_NODE open -n "$ROOT/飞牛影视-小米遥控器版.app"
```

10. 最终回复保持简洁：修复内容 → 测试数量 / 关键验证 → commit → Release 链接（含 macOS + Windows 资产名）→ 本地 ZIP 路径。
    **不要在 Release 或回复中附带预览图。**

## 已知坑

- 本环境常带 `ELECTRON_RUN_AS_NODE=1`。启动 Electron / 打包 App 时用 `env -u ELECTRON_RUN_AS_NODE`，否则会报 `bad option: --remote-debugging-port` 或当成 Node 执行。
- 不要做 ad-hoc `codesign --deep --sign -`：会触发 Keychain `fntv Safe Storage` 弹窗并卡死启动。保持 electron-builder 的不签名产物。
- 不要把 `gh release create` 指向中文 ZIP 路径；先复制到 `/tmp/fntv-v$VERSION-macOS-arm64.zip` 再上传。
- `scripts/overlay-uosc.cjs` 会在 `npm run build:win` 时把 `resource/mpv-uosc/` 覆盖进 `third_party/fntv-mpv/portable_config/scripts/uosc/`；不要改动 `.github/workflows/*.yml`（当前 `gh` OAuth token 不含 `workflow` scope）。
- 复制新 app 前要退出已经运行的旧 app（单实例锁），并确认调试端口已释放。
- 验证「点击」类问题要区分原始 `element.click()` 与真实指针事件；hover 弹层可能需要 `mouseover/mouseenter` 而不是 click。
- 验证脚本、临时截图放 `/tmp`；不要把 `/tmp` 的调试产物提交进仓库。
