---
name: fntv-macos-release
description: "Fix, validate, package, and release the macOS arm64 Xiaomi-remote build of fntv-electron. Use when asked to change, rebuild, or release this fork. A GitHub Release must contain only the ZIP; never attach preview images."
---

# fntv 小米遥控器版 macOS 发版

用于 `/Users/sakura/Desktop/Code/mi_remote/fntv-electron`（fork：`joamg/fntv-electron`，分支 `release`）。
用户已授权：修复或修改完成并通过验证后，直接走完版本号、提交、推送、打包和 GitHub Release，不再询问是否发版。

## 固定发版规则

- **GitHub Release 只上传 `fntv-v<version>-macOS-arm64.zip`，绝不上传、嵌入或附带任何预览图（PNG）。**
  本地可以截图自查，但不要上传到 Release，也不要在 Release notes 里放图片。
- 其余流程与既有版本一致：
  - patch 版本号（如 2.7.6 → 2.7.7）；
  - 提交并推送到 fork 的 `release` 分支；
  - 创建并推送 tag `v<version>`；
  - GitHub Release 标题 `飞牛影视 v<version>`，正文用简短中文 `修复：` 列表；
  - 更新工作区根目录的 `.app` 与中文名 ZIP；
  - 最终回复：修复原因、验证结果、测试数量、commit、Release 链接、ZIP 路径。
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
   - `src/preload/plugins/remoteNavigation.ts`：方向键焦点、弹层、滚动。
   - `src/preload/plugins/playMaskButton.ts`、`src/preload/core/playback.ts`：网页按钮拦截与 MPV 播放。
   - `src/main/handlers/plugins/media.ts`、`src/modules/players/impl/mpv.ts`：播放器生命周期与按键。
   - `src/preload/plugins/titlebar.ts`：macOS 窗口/标题栏间距。
2. `npm test`（当前为 43 项）必须全绿。
3. 用真实键盘输入或 CDP `Input.dispatchKeyEvent` 验证目标流程；不能只验证 DOM 变化。
   - 开发实例：`env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . --remote-debugging-port=9333`
   - 打包实例：启动 `release/mac-arm64/飞牛影视.app` 时在 `--args` 前加 `--remote-debugging-port=9334`（或用可执行文件加参数）。
   - 查询 `http://127.0.0.1:9333/json/list` / `9334/json/list`，用 `Runtime.evaluate` / `Input.dispatchKeyEvent`。
   - 9333 正在监听时，Electron 单实例锁会让新开的打包实例不监听 9334；测试打包版前先杀掉 9333 的进程。
4. 提版本并提交（`package-lock.json` 被忽略，只需提交实际被跟踪的文件）：

```bash
cd "$REPO"
npm version patch --no-git-tag-version
git add <changed files> package.json
git commit -m 'fix(...): ...'
git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin release
```

5. 构建（不签名；不要让 electron-builder 自动发现签名）：

```bash
cd "$REPO"
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir --arm64 --publish never
```

6. 杀旧调试实例 → 用新包验证关键流程 → 关闭调试实例。
7. 把构建产物复制到工作区根目录并打中文名 ZIP：

```bash
cd "$ROOT"
rm -rf "$APP"
ditto "$REPO/release/mac-arm64/飞牛影视.app" "$APP"
rm -f "$ZIP"
zip -qry -y "飞牛影视-小米遥控器-macOS-arm64-$VERSION.zip" "飞牛影视-小米遥控器版.app"
unzip -tq "$ZIP" | tail -1
```

8. 创建 tag，并用 **ASCII 文件名副本**上传资源（`gh` 上传中文 ZIP 文件名会乱码/失败）：

```bash
cd "$REPO"
git tag "v$VERSION"
git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin "refs/tags/v$VERSION"
cp "$ZIP" "/tmp/fntv-v$VERSION-macOS-arm64.zip"
gh release create "v$VERSION" "/tmp/fntv-v$VERSION-macOS-arm64.zip" \
  --title "飞牛影视 v$VERSION" --notes $'修复：\n- ...'
# 绝不添加 preview.png！
gh api "repos/joamg/fntv-electron/releases/tags/v$VERSION" --jq '[.assets[].name]'
# 应只有 ["fntv-vX.Y.Z-macOS-arm64.zip"]
```

9. 启动最终交付的根目录 App（不带调试参数）并留在运行状态：

```bash
env -u ELECTRON_RUN_AS_NODE open -n "$ROOT/飞牛影视-小米遥控器版.app"
```

10. 最终回复保持简洁：问题原因 → 已修复内容 → 43 项测试通过 / 关键验证 → commit → Release 链接 → ZIP 路径。
    **不要在 Release 或回复中附带预览图。**

## 已知坑

- 本环境常带 `ELECTRON_RUN_AS_NODE=1`。启动 Electron / 打包 App 时用 `env -u ELECTRON_RUN_AS_NODE`，否则会报 `bad option: --remote-debugging-port` 或当成 Node 执行。
- 不要做 ad-hoc `codesign --deep --sign -`：会触发 Keychain `fntv Safe Storage` 弹窗并卡死启动。保持 electron-builder 的不签名产物。
- 不要把 `gh release create` 指向中文 ZIP 路径；先复制到 `/tmp/fntv-v$VERSION-macOS-arm64.zip` 再上传。
- 复制新 app 前要退出已经运行的旧 app（单实例锁），并确认 `lsof -nP -iTCP:9333 -sTCP:LISTEN` / `9334` 已释放。
- 验证“点击”类问题要区分原始 `element.click()` 与真实指针事件；hover 弹层可能需要 `mouseover/mouseenter` 而不是 click。
- 验证脚本、临时截图放 `/tmp`；不要把 `/tmp` 的调试产物提交进仓库。
