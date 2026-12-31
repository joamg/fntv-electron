# fntv-electron 桌面客户端

飞牛影视桌面客户端，基于Electron构建，提供更好的桌面体验和增强功能。

<img src="resource/docs/switch.png" width="90%">
<img src="resource/docs/simple.png" width="90%">

[演示视频](https://www.bilibili.com/video/BV12dYXzhE6U/)

## ✨ 主要功能

- **原生桌面体验** - 基于飞牛影视Web端构建的桌面应用，提供类原生体验
- **多账户管理** - 支持自动登录，支持多账户管理，自由切换账户和服务器
- **远程访问** - 支持使用FN Connect，通过FN ID登录实现远程访问
- **硬解播放** - 使用MPV播放器，支持H264 / HEVC / VP9 / AV1等编码格式
- **直链播放** - 适配官方直链 / STRM播放，默认使用302重定向，可以在托盘处调整为nas代理模式
- **进度回传** - MPV播放器支持实时将进度回传到飞牛服务器
- **弹幕支持** - MPV播放器支持弹幕自动匹配加载，无法匹配时支持手动搜索
- **视频增强** - 内置anime4K着色器以及对应预设模式
- **智能跳过** - 可在MPV播放器界面设置。支持三种跳过片头片尾模式：章节检查，手动设置片头片尾，快捷键跳过固定时长
- **小米遥控器** - macOS / Windows 下支持用蓝牙遥控器浏览海报墙、进入详情和控制 MPV 播放
- **跨平台支持** - 支持windows、macos和linux

## 🎛️ 小米蓝牙遥控器（macOS / Windows）

这个分支为 macOS 与 Windows 增加了小米蓝牙遥控器支持。适用于在系统蓝牙设置中被识别为**键盘**的小米蓝牙语音遥控器（已按 RC003 / `0x2717:0x32B8` 的 HID 描述符适配）。

### 使用

1. 在系统蓝牙设置中连接遥控器。
2. macOS 请先确认已安装 mpv（`brew install mpv`）；Windows 安装包已内置 `mpv.exe`，安装后直接启动即可。
3. 在主窗口按一下方向键启用遥控焦点，底部会出现「小米遥控器已启用」提示。之后即可用遥控器操作。

不需要额外的辅助功能或输入监控权限。播放窗口是独立的 mpv 窗口，播放中的按键由 MPV 直接处理。

### 按键

| 遥控器按键 | 海报墙 / 详情页 | 播放中（MPV，操作栏隐藏） | 播放中（MPV，操作栏展开） |
| --- | --- | --- | --- |
| 方向键 | 移动焦点（搜索框按 ↓ 切入结果，输入框按 ↑↓ 退出编辑） | 上：增大音量；下：减小音量；左右：快退 / 快进 10 秒 | 左右：切换操作栏按钮；下：切到进度条（左右 ±10 秒）；上：返回按钮行；子菜单内上下选条目 |
| OK / 确定 | 进入详情、执行按钮 / 激活输入框 | 单击暂停 / 继续；双击切换全屏 | 执行按钮 / 进度条暂停；聚焦倍速按 OK 进出调速模式（方向键调速）；子菜单内确认 |
| 返回 | 返回上一层、关闭弹窗、退出搜索框 | 退出播放 | 依次：关闭子菜单 → 退出调速 → 收起操作栏（收起后再按退出播放） |
| 主页 / TV | 回到首页 / 重置首页焦点 | 无 | 无 |
| 菜单 / 语音 | 显示 / 隐藏按键说明 | 显示底部操作栏并开启方向键走焦 | 关闭子菜单或隐藏底部操作栏 |

遥控器上独立的音量加减键由系统音量处理，不经过本应用；播放时请用方向键上下调整 MPV 音量。语音键不提供语音助手功能，在本分支中与菜单键作用一致。

### 适配说明

- 页面按键映射与焦点导航在 `src/preload/plugins/remoteNavigation.ts`（`mapKey()` 与全站走焦逻辑）。
- 播放器按键与操作栏走焦由 `src/modules/players/impl/mpv.ts` 的 `REMOTE_CONTROL_SCRIPT`（启动时写入临时 Lua 脚本，350ms 内双击 OK 切换全屏、单击暂停/继续）配合 `resource/mpv-uosc/` 中的 `uosc` 补丁共同完成。
- 遥控器必须在系统里被识别为键盘；若开机后在窗口里按键没有反应，请先在系统蓝牙设置确认遥控器已连接。
- 遥控器各型号的返回键/菜单键/语音键在不同系统上可能略有不同，可按实际 `KeyboardEvent.key` / mpv 键名调整 `mapKey()` 与 `REMOTE_CONTROL_SCRIPT`。

## 爱发电

<a href="https://afdian.com/a/qiaoke" target="_blank">
  <img src="resource/docs/support_aifadian.svg" alt="support_aifadian">
</a>

您的每一次 star ⭐ 和 赞助 🎁 都是我持续优化的动力。让我们一起维护这个用爱发电的项目！

## 赞助者

感谢这些来自爱发电的赞助者：

<!-- AFDIAN-ACTION:START -->

<a href="https://afdian.com/u/8378f91cb7ed11ecbae652540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-blue.png?imageView2/1/w/120/h/120" width="40" height="40" alt="摆烂咸鱼开发者" title="摆烂咸鱼开发者"/>
</a>
<a href="https://afdian.com/u/41cb933ef7ff11f0a9a952540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_41cb9" title="爱发电用户_41cb9"/>
</a>
<a href="https://afdian.com/u/bf093216d1da11f085b852540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-blue.png?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_7kDX" title="爱发电用户_7kDX"/>
</a>
<a href="https://afdian.com/u/5251e4e2d1c611f0b83d52540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_5251e" title="爱发电用户_5251e"/>
</a>
<a href="https://afdian.com/u/ec6015fcd0ca11ef8f8e52540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_ec601" title="爱发电用户_ec601"/>
</a>
<a href="https://afdian.com/u/713bc866afc811f093a952540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_7WxX" title="爱发电用户_7WxX"/>
</a>
<a href="https://afdian.com/u/f9548ae809f311ef805e52540025c377">
    <img src="https://pic1.afdiancdn.com/user/f9548ae809f311ef805e52540025c377/avatar/b585c02959db06c4ea614f6e94fba294_w279_h252_s65.jpg.gif?imageView2/1/w/120/h/120" width="40" height="40" alt="1" title="1"/>
</a>
<a href="https://afdian.com/u/4514cc8c9a8411f0992b52540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_4514c" title="爱发电用户_4514c"/>
</a>
<a href="https://afdian.com/u/2685303096b611f0b4a652540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-purple.png?imageView2/1/?imageView2/1/w/120/h/120" width="40" height="40" alt="嬴游仙人莫迪" title="嬴游仙人莫迪"/>
</a>
<a href="https://afdian.com/u/8a03268e8ba411f0bcbb52540025c377">
    <img src="https://pic1.afdiancdn.com/default/avatar/avatar-orange.png?imageView2/1/w/120/h/120" width="40" height="40" alt="爱发电用户_e6g3" title="爱发电用户_e6g3"/>
</a>

<details>
  <summary>点我 打开/关闭 赞助者列表</summary>

<a href="https://afdian.com/u/8378f91cb7ed11ecbae652540025c377">
摆烂咸鱼开发者
</a>
<span>( 1 次赞助, 共 ￥30 ) 留言: 非常感谢作者的项目和...</span><br>
<a href="https://afdian.com/u/41cb933ef7ff11f0a9a952540025c377">
爱发电用户_41cb9
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: </span><br>
<a href="https://afdian.com/u/bf093216d1da11f085b852540025c377">
爱发电用户_7kDX
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: </span><br>
<a href="https://afdian.com/u/5251e4e2d1c611f0b83d52540025c377">
爱发电用户_5251e
</a>
<span>( 1 次赞助, 共 ￥20 ) 留言: </span><br>
<a href="https://afdian.com/u/ec6015fcd0ca11ef8f8e52540025c377">
爱发电用户_ec601
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: 不错不错</span><br>
<a href="https://afdian.com/u/713bc866afc811f093a952540025c377">
爱发电用户_7WxX
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: 加油，支持一杯蜜雪</span><br>
<a href="https://afdian.com/u/f9548ae809f311ef805e52540025c377">
1
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: fntv</span><br>
<a href="https://afdian.com/u/4514cc8c9a8411f0992b52540025c377">
爱发电用户_4514c
</a>
<span>( 1 次赞助, 共 ￥10 ) 留言: </span><br>
<a href="https://afdian.com/u/2685303096b611f0b4a652540025c377">
嬴游仙人莫迪
</a>
<span>( 1 次赞助, 共 ￥60 ) 留言: 谢谢，我是真的很喜欢...</span><br>
<a href="https://afdian.com/u/8a03268e8ba411f0bcbb52540025c377">
爱发电用户_e6g3
</a>
<span>( 1 次赞助, 共 ￥20 ) 留言: 给几个建议我是mac...</span><br>

</details>
<!-- 注意: 尽量将标签前靠,否则经测试可能被 GitHub 解析为代码块 -->

<!-- AFDIAN-ACTION:END -->

## 📦 安装方法

### 预编译版本

前往 [Releases页面](https://github.com/QiaoKes/fntv-electron/releases) 下载最新版本：

* 文件名: `FNMedia_${version}_${os}_${arch}.${ext}`

1.字段含义：

- version：版本号
- os：操作系统
- arch：系统架构
- ext：文件扩展名

2.安装步骤

- windows直接安装即可使用
- macos请使用brew安装mpv

```bash
brew install mpv
# 安装dmg后执行
sudo find "/Applications/飞牛影视.app" -exec xattr -d com.apple.quarantine {} \; 2>/dev/null
```

- linux请先安装mpv播放器(版本>0.37.0)再使用，插件前往[fntv-mpv](https://github.com/QiaoKes/fntv-mpv-config/releases) 自行安装，可以参考[issue#54](https://github.com/QiaoKes/fntv-electron/issues/54)

### 从源码构建

1. 克隆仓库：

```bash
git clone https://github.com/QiaoKes/fntv-electron.git
cd fntv-electron
```

2. 安装依赖：

```bash
npm i
```

3. 运行开发模式：

```bash
npm start
```

5. 构建安装包：

```bash
npm run build:win
npm run build:mac
npm run build:linux
```

## 常用问题Q&A

### 1. mpv播放器功能有点少，怎么客制化，想添加补帧滤镜等？

1. 自动方法
   克隆fntv-mpv仓库，自己改一下相关配置：[fntv-mpv-config](https://github.com/QiaoKes/fntv-mpv-config)
2. 手动方法
   打开你安装目录的third_party，只修改third_party\fntv-mpv\portable_config下面的插件，其余的不要动。其中input.conf是快捷键。

注意重新安装或者更新，会清空安装目录，注意备份你的mpv插件目录。

### 2. 能否支持potplayer？

目前我这边没有使用potplayer的需求，如果需要的话可以自行修改源码适配一下，已留好interface，只需要适配。

### 3. 弹幕相关问题？

弹幕问题查看uosc_danmaku的文档，根据文档内容调整配置。

### 4. 登录完客户端后，如果服务器连接不上登录会超时卡透明屏，无法切换或修改服务器配置，卸载重装也不行

去C:\\Users\\{你的计算机用户名}\\.fntv 下面把config.json删除了，因为连接成功后实际上加载的还是飞牛网页端，没响应当然会透明了。

### 5. 打开弹幕视频掉帧

打开弹幕时，默认开启fps平滑滤镜，比较吃性能，不需要可以去安装目录下的third_party\fntv-mpv\portable_config\script-opts下uosc_danmaku.conf关闭相关配置

### 6. 视频播放卡慢，双显卡，调用时发现使用核显

以下两种方法任选其一：

1) NVIDIA控制面板-管理3D设置-程序设置-添加飞牛影视-应用
2) 设置-系统-屏幕-图形显示-添加飞牛影视-选择高性能

## ⌨️ MPV播放器

1. 快捷键

```text
部分快捷键兼容potpolyer
查看安装目录下
third_party\fntv-mpv\portable_config\input.conf
```

2. MPV配置由以下仓库单独管理:
   [fntv-mpv-config](https://github.com/QiaoKes/fntv-mpv-config)
3. 预设着色器方案
   [mpv.conf](https://github.com/QiaoKes/fntv-mpv-config/blob/release/custom_config/mpv/mpv.conf)

## 🙏 特别感谢

本项目参考以下开源项目：

- [enable-chromium-hevc-hardware-decoding](https://github.com/StaZhu/enable-chromium-hevc-hardware-decoding) - Chromium HEVC硬解码支持
- [electron-media-patch](https://github.com/5rahim/electron-media-patch) - Electron硬解码补丁
- [fnToPotplayer](https://github.com/gudqs7/fnToPotplayer) - 飞牛影视调用Potplayer
- [fnos-tv](https://github.com/thshu/fnos-tv) - fnos-tv 支持弹幕的飞牛影视
- [mpv弹幕插件](https://github.com/Tony15246/uosc_danmaku) - uosc_danmaku 基于uosc的弹幕插件

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=QiaoKes/fntv-electron&type=date&legend=top-left)](https://www.star-history.com/#QiaoKes/fntv-electron&type=date&legend=top-left)

## 📄 许可证

本项目采用 [GPL3.0 许可证](LICENSE)

Copyright (c) 2025 Tag mig hånden

---

**温馨提示**：本项目为第三方客户端，与飞牛影视官方无关。使用前请确保遵守相关服务条款。
