import { ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
    BasePlayer,
    Config,
    PlayStatusData,
    PlayerType,
    EventType,
    PlayErrorData,
    PlayExitData,
    PlayItem // <-- Add PlayItem to the import list
} from '../types';
import { PlayerFactory } from '../factory';
import log from '../../logger';
import NodeMpv, { TimePosition } from 'node-mpv-2';

export const REMOTE_CONTROL_SCRIPT = `
-- macOS / Windows 小米蓝牙遥控器 MPV 键位控制（配合 uosc）：
-- 1. 菜单键（MENU / 0x10 / 0xf735）与语音键（F5 / SEARCH）：显示 / 隐藏底部进度条及操作栏，并启用方向键走焦。
-- 2. 操作栏隐藏时：OK 单击暂停/播放、双击（350ms 内）切换全屏；左右快退/快进 10 秒；上下调音量；返回（BS / ESC / BACK）退出播放。
-- 3. 操作栏显示时：左右在操作按钮间走焦，下切换到进度条（进度条上左右快退/快进、确定暂停/播放、上返回按钮行），
--    确定执行当前聚焦按钮（倍速按钮支持确定进入调节模式）；再按菜单键或返回键收起操作栏。
-- 4. 若打开了 uosc 弹出子菜单（如菜单/字幕/音轨/弹幕/播放列表），自动让出方向键/OK 给子菜单，
--    返回或菜单键关闭子菜单后自动回到操作栏焦点。
local mp = require 'mp'

local DOUBLE_PRESS_INTERVAL = 0.35

local pending_single = nil
local last_press_at = nil
local menu_bs_timer = nil
local menu_open = false
local ui_visible = false

local function cancel_single()
    if pending_single then
        pending_single:kill()
        pending_single = nil
    end
end

local function cancel_menu_bs_timer()
    if menu_bs_timer then
        menu_bs_timer:kill()
        menu_bs_timer = nil
    end
end

local function on_ok()
    local now = mp.get_time()
    if last_press_at and now - last_press_at <= DOUBLE_PRESS_INTERVAL then
        cancel_single()
        last_press_at = nil
        mp.command('cycle fullscreen')
        return
    end

    cancel_single()
    last_press_at = now
    pending_single = mp.add_timeout(DOUBLE_PRESS_INTERVAL, function()
        pending_single = nil
        last_press_at = nil
        mp.command('cycle pause')
    end)
end

local function on_playback_back()
    cancel_single()
    last_press_at = nil
    mp.command('quit')
end

local PLAYBACK_BINDINGS = {
    { key = 'ENTER', name = 'fntv-remote-ok', fn = on_ok },
    { key = 'KP_ENTER', name = 'fntv-remote-kp-ok', fn = on_ok },
    { key = 'LEFT', name = 'fntv-remote-left', fn = function() mp.command('seek -10') end, flags = { repeatable = true } },
    { key = 'RIGHT', name = 'fntv-remote-right', fn = function() mp.command('seek 10') end, flags = { repeatable = true } },
    { key = 'UP', name = 'fntv-remote-up', fn = function() mp.command('add volume 5') end, flags = { repeatable = true } },
    { key = 'DOWN', name = 'fntv-remote-down', fn = function() mp.command('add volume -5') end, flags = { repeatable = true } },
    { key = 'BS', name = 'fntv-remote-bs', fn = on_playback_back },
    { key = 'ESC', name = 'fntv-remote-esc', fn = on_playback_back },
    -- Windows 小米遥控器返回键（VK_BROWSER_BACK）在 mpv 中映射为 BACK
    { key = 'BACK', name = 'fntv-remote-back', fn = on_playback_back },
}

local BAR_NAV_BINDINGS = {
    { key = 'ENTER', name = 'fntv-remote-bar-ok', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-activate') end },
    { key = 'KP_ENTER', name = 'fntv-remote-bar-kp-ok', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-activate') end },
    { key = 'LEFT', name = 'fntv-remote-bar-left', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-move', 'left') end, flags = { repeatable = true } },
    { key = 'RIGHT', name = 'fntv-remote-bar-right', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-move', 'right') end, flags = { repeatable = true } },
    { key = 'UP', name = 'fntv-remote-bar-up', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-move', 'up') end, flags = { repeatable = true } },
    { key = 'DOWN', name = 'fntv-remote-bar-down', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-move', 'down') end, flags = { repeatable = true } },
    { key = 'BS', name = 'fntv-remote-bar-bs', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-back') end },
    { key = 'ESC', name = 'fntv-remote-bar-esc', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-back') end },
    { key = 'BACK', name = 'fntv-remote-bar-back', fn = function() mp.commandv('script-message-to', 'uosc', 'remote-focus-back') end },
}

local MENU_KEYS = {
    { key = 'MENU', name = 'fntv-remote-menu' },
    -- Windows 小米遥控器语音键（VK_BROWSER_SEARCH）在 mpv 中映射为 SEARCH
    { key = 'SEARCH', name = 'fntv-remote-search' },
    -- macOS 的 kVK_ContextualMenu (0x6E) 不在 mpv 的 input_helper.swift 键表里，
    -- 会退回到 NSEvent.charactersIgnoringModifiers 的 U+0010，在 mpv 里表现为 0x10。
    -- 同时兼容 NSMenuFunctionKey (0xf735)。
    { key = '0x10', name = 'fntv-remote-menu-0x10' },
    { key = '0xf735', name = 'fntv-remote-menu-0xf735' },
}
local MENU_CLOSE_SECTION = 'fntv-remote-menu-close'
local MENU_CLOSE_BINDINGS = table.concat({
    'BS script-message-to uosc close-menu',
    'BACK script-message-to uosc close-menu',
    'MENU script-message-to uosc close-menu',
    'SEARCH script-message-to uosc close-menu',
    '0x10 script-message-to uosc close-menu',
    '0xf735 script-message-to uosc close-menu',
}, string.char(10))

local function remove_bindings(bindings)
    for _, b in ipairs(bindings) do
        mp.remove_key_binding(b.name)
    end
end

local function add_bindings(bindings)
    for _, b in ipairs(bindings) do
        mp.add_forced_key_binding(b.key, b.name, b.fn, b.flags)
    end
end

local function apply_active_bindings()
    cancel_menu_bs_timer()
    mp.commandv('disable-section', MENU_CLOSE_SECTION)
    if menu_open then
        cancel_single()
        last_press_at = nil
        remove_bindings(PLAYBACK_BINDINGS)
        remove_bindings(BAR_NAV_BINDINGS)
        menu_bs_timer = mp.add_timeout(0.18, function()
            menu_bs_timer = nil
            if not menu_open then return end
            mp.commandv('disable-section', MENU_CLOSE_SECTION)
            mp.commandv('define-section', MENU_CLOSE_SECTION, MENU_CLOSE_BINDINGS, 'force')
            mp.commandv('enable-section', MENU_CLOSE_SECTION, 'allow-hide-cursor+allow-vo-dragging')
        end)
        return
    end

    if ui_visible then
        cancel_single()
        last_press_at = nil
        remove_bindings(PLAYBACK_BINDINGS)
        add_bindings(BAR_NAV_BINDINGS)
    else
        remove_bindings(BAR_NAV_BINDINGS)
        add_bindings(PLAYBACK_BINDINGS)
    end
end

local function set_bar_visible(visible)
    ui_visible = visible
    if visible then
        mp.commandv('script-message-to', 'uosc', 'remote-focus-show')
    else
        mp.commandv('script-message-to', 'uosc', 'remote-focus-hide')
    end
    apply_active_bindings()
end

local function on_toggle_ui_key()
    cancel_single()
    last_press_at = nil
    local cur = mp.get_property_native('user-data/uosc/menu/type')
    if cur ~= nil and cur ~= '' then
        mp.commandv('script-message-to', 'uosc', 'close-menu')
        return
    end
    set_bar_visible(not ui_visible)
end

mp.observe_property('user-data/uosc/menu/type', 'native', function(_, value)
    local is_open = value ~= nil and value ~= ''
    if is_open == menu_open then
        return
    end
    menu_open = is_open
    apply_active_bindings()
end)

mp.observe_property('user-data/uosc/remote-focus/active', 'native', function(_, value)
    if value == nil then return end
    local is_active = value == true
    if is_active == ui_visible then
        return
    end
    ui_visible = is_active
    apply_active_bindings()
end)

apply_active_bindings()
for _, mk in ipairs(MENU_KEYS) do
    mp.add_forced_key_binding(mk.key, mk.name, on_toggle_ui_key)
end
mp.add_forced_key_binding('F5', 'fntv-remote-toggle-ui', on_toggle_ui_key)
`;

export class MpvPlayer extends BasePlayer {
    private mpvInstance: NodeMpv | null = null;
    // 节流调用
    private lastProgressTime: number = 0;
    private throttleInterval: number = 15000; // 15秒间隔（毫秒）
    // 播放列表相关
    private playlistItems: PlayItem[] = [];
    private playlistFilePath: string = '';
    private remoteScriptPath: string = '';
    private hasExited: boolean = false;

    constructor(config: Config) {
        super(config);
    }

    /**
     * 播放媒体列表
     */
    async playList(infos: PlayItem[], pos: number, args?: string[]): Promise<boolean> {
        this.hasExited = false;
        try {
            // 构建 MPV 参数
            const mpvArgs: string[] = [];

            // 添加请求头
            const headerArgs: string[] = [];
            for (const [key, value] of Object.entries(this.config.headers)) {
                headerArgs.push(`${key}: ${value}`);
            }
            if (headerArgs.length > 0) {
                mpvArgs.push(`--http-header-fields=${headerArgs.join(',')}`);
            }

            // 添加其他参数
            mpvArgs.push(
                ...this.config.extraArgs,
                ...args || []
            );

            if (process.platform === 'darwin' || process.platform === 'win32') {
                this.cleanupRemoteScript();
                this.remoteScriptPath = path.join(os.tmpdir(), `fntv-mpv-remote-ok-${process.pid}-${Date.now()}.lua`);
                await fs.promises.writeFile(this.remoteScriptPath, REMOTE_CONTROL_SCRIPT, 'utf-8');
                mpvArgs.push(`--script=${this.remoteScriptPath}`);
            }

            let mpvOptions = {
                debug: this.config.debug,
                binary: this.config.playerPath.length > 0 ? this.config.playerPath : undefined,
            };

            this.mpvInstance = new NodeMpv(mpvOptions, mpvArgs);

            // 设置事件监听器
            this.setupEventListeners();

            // 启动 MPV 并加载媒体
            await this.mpvInstance.start()

            // 将所有的infos按顺序加入播放列表，并且播放第pos个视频
            await this.loadPlaylistItems(infos, pos);

            if (this.config.debug) {
                log.debug('MPV 实例启动成功');
            }

            return true;

        } catch (error: any) {
            this.cleanupRemoteScript();
            log.error('MPV 初始化失败:', error);
            const errorEvent: PlayErrorData = {
                message: error.message || error.toString()
            };
            this.emitEvent(EventType.ERROR, errorEvent);
            return false;
        }
    }

    /**
     * 生成并加载播放列表文件
     */
    private async loadPlaylistItems(infos: PlayItem[], pos: number): Promise<void> {
        if (!this.mpvInstance || infos.length === 0) {
            throw new Error('MPV实例未启动或播放列表为空');
        }

        try {
            // 保存播放列表信息
            this.playlistItems = infos;

            // 生成 M3U8 播放列表文件
            const playlistContent = this.generateM3U8Playlist(infos);
            this.playlistFilePath = path.join(os.tmpdir(), `mpv_playlist_${Date.now()}.m3u8`);

            await fs.promises.writeFile(this.playlistFilePath, playlistContent, 'utf-8');

            if (this.config.debug) {
                log.debug(`生成播放列表文件: ${this.playlistFilePath}`);
                log.debug(`播放列表已生成，共 ${infos.length} 项`);
            }

            // 加载播放列表文件
            await this.mpvInstance.loadPlaylist(this.playlistFilePath, 'replace');

            // 跳转到指定位置
            if (pos > 0) {
                // 更新全局状态
                this.updateCurrentItemStatus(pos);
                // 这个函数如果await的话有可能会卡死，有点坑
                this.mpvInstance.jump(pos);
                if (this.config.debug) {
                    log.debug(`跳转到播放列表位置: ${pos} (${infos[pos].title})`);
                }
            }

            if (this.config.debug) {
                log.debug(`播放列表加载完成，当前播放: ${infos[pos].title}`);
            }
        } catch (error: any) {
            log.error('加载播放列表失败:', error);
            throw error;
        }
    }

    /**
     * 获取视频标题
     */
    private getTitle(info: PlayItem): string {
        // 构建标题
        let title = info.title || '';
        if (info.tvTitle) {
            title = `${info.tvTitle || 'noTVTitle'} - S${info.seasonNumber || '0'}E${info.episodeNumber || '0'}: ${info.title || 'noTitle'}`;
        }

        // 补充一个item_id用于区分当前是哪个视频
        // title = `${title}@${info.itemGuid}`;
        return title;
    }

    /**
     * 生成 M3U8 播放列表内容
     */
    private generateM3U8Playlist(infos: PlayItem[]): string {
        let content = '#EXTM3U\n';

        for (let i = 0; i < infos.length; i++) {
            const item = infos[i];
            const title = this.getTitle(item);

            // 使用实际时长，如果没有则使用 -1
            const duration = item.duration || -1;

            // 添加扩展信息，包含播放进度
            content += `#EXTINF:${duration},${title}\n`;
            content += `${item.playLink}\n`;
        }

        return content;
    }

    /**
     * 更新当前播放项状态
     */
    private updateCurrentItemStatus(index: number): void {
        if (index >= 0 && index < this.playlistItems.length) {
            const currentItem = this.playlistItems[index];

            let st = this.getStatus();
            st.itemGuid = currentItem.itemGuid;
            st.ts = currentItem.ts;
            st.duration = currentItem.duration;
            st.percentage = currentItem.duration > 0 ? Math.floor((currentItem.ts / currentItem.duration) * 100) : 0;
            this.updateGlobalStatus(st);
        }
    }

    /**
     * 保存当前播放项状态
     * @param status 播放状态数据
     * @param itemGuid 当前播放项 GUID
     */
    private saveCurrentItemStatus(status: PlayStatusData): void {
        const item = this.playlistItems.find(i => i.itemGuid === status.itemGuid);
        if (item) {
            item.ts = status.ts;
        }
    }

    /**
     * 设置事件监听器
     */
    private setupEventListeners(): void {
        if (!this.mpvInstance) return;

        // 开始进度监控
        this.startProgressMonitoring();

        // 监听播放结束事件
        this.mpvInstance.on('stopped', () => {
            // this.handleExit(0);
            log.info('MPV 播放结束');
        });

        // 监听错误事件
        this.mpvInstance.on('crashed', () => {
            log.error('MPV 播放器崩溃');
            const errorEvent: PlayErrorData = {
                message: 'MPV 播放器崩溃'
            };
            this.emitEvent(EventType.ERROR, errorEvent);
            this.handleExit(1);
        });

        // 监听退出事件
        this.mpvInstance.on('quit', () => {
            this.handleExit(0);
        });

        // 监听状态变化
        this.mpvInstance.on('status', (status: any) => {
            if (this.config.debug) {
                log.debug('MPV 状态变化:', status);
            }

            if (status.property === 'playlist-pos' && typeof status.value === 'number') {
                // 更新当前播放项状态
                this.updateCurrentItemStatus(status.value);
            }

            if (status.property === 'volume' && typeof status.value === 'number') {
                this.config.onVolumeChange(status.value);
            }

            // 监听播放路径位置
            if (status.property === 'path' && typeof status.value === 'string') {
                // 解析url中的itemid
                const itemGuid = this.getItemIdFromFilename(status.value);
                if (!itemGuid) {
                    if (this.config.debug) {
                        log.debug('path changed: 无法从路径中解析出 itemGuid:', status.value);
                    }
                    return;
                }

                const currentItem = this.playlistItems.find(item => item.itemGuid === itemGuid);
                if (currentItem) {
                    const title = this.getTitle(currentItem);
                    // 设置窗口标题
                    this.mpvInstance?.setProperty('force-media-title', title).catch(err => {
                        if (this.config.debug) {
                            log.debug('设置窗口标题失败:', err);
                        }
                    });

                    // 尝试跳转到上次播放位置, 即将到达片尾不跳转
                    if (currentItem.ts > 0 && currentItem.ts <= 0.98 * currentItem.duration) {
                        // 使用重试机制进行跳转, 这里粗暴了点, 视频没加载没法跳，只能重试
                        this.seekWithRetry(currentItem.ts, 50000, 10);
                    }
                }

                const fnapi = this.getFnApi();
                // 获取并下载字幕
                fnapi.getSubtitle(itemGuid)
                    .then(fnapi.downloadSubtitle)
                    .then(subPaths => {
                        // 加载字幕
                        subPaths.forEach(subPath => {
                            const subName = path.basename(subPath).split("@")[0]; // 获取原始字幕名称
                            this.mpvInstance?.addSubtitles(subPath, "select", subName).catch(err => {
                                if (this.config.debug) {
                                    log.debug('加载字幕失败:', err);
                                }
                            });
                        });
                    });
            }
        });

        // 监听跳转事件
        this.mpvInstance.on('seek', (t: TimePosition) => {
            // Handle seek events
            if (this.config.debug) {
                log.debug('Seek event detected, new position:', t);
            }

            // 通知更新跳转
            const st = this.getStatus();
            st.ts = Math.floor(t.end);

            // 保存到全局的playlist
            this.saveCurrentItemStatus(st);
            this.emitEvent(EventType.PROGRESS, st);
        });
    }

    /**
     * 带重试机制的跳转函数
     * @param position 跳转位置（秒）
     * @param maxRetries 最大重试次数
     * @param delayMs 每次重试的延迟时间（毫秒）
     */
    private async seekWithRetry(position: number, maxRetries: number, delayMs: number): Promise<void> {
        let retryCount = 0;

        const attemptSeek = async (): Promise<void> => {
            return new Promise((resolve, reject) => {
                setTimeout(async () => {
                    if (!this.mpvInstance || !this.mpvInstance.isRunning()) {
                        reject(new Error('MPV 实例不存在或未运行'));
                        return;
                    }

                    try {
                        await this.mpvInstance.goToPosition(position);
                        if (this.config.debug) {
                            log.info(`跳转成功: 位置 ${position}s ${retryCount > 0 ? `(重试 ${retryCount} 次后成功)` : ''}`);
                        }
                        resolve();
                    } catch (error) {
                        retryCount++;
                        if (retryCount <= maxRetries) {
                            // 重试，使用固定延迟时间
                            setTimeout(() => {
                                attemptSeek().then(resolve).catch(reject);
                            }, delayMs);
                        } else {
                            log.info(`跳转失败，已达到最大重试次数 ${maxRetries} (位置: ${position}s):`, error);
                            reject(error);
                        }
                    }
                }, delayMs);
            });
        };

        try {
            await attemptSeek();
        } catch (error) {
            // 最终失败，记录错误但不抛出异常
            if (this.config.debug) {
                log.debug('path changed: 跳转到指定时间点最终失败:', error);
            }
        }
    }

    /**
     * 从 filename 中提取 itemId
     * @param filename 播放的文件名或 URL
     * @returns 提取的 itemId 或 null
     */
    public getItemIdFromFilename(filename: string): string | null {
        const url = new URL(filename);
        const itemGuid = url.pathname.split('/').pop();
        return itemGuid || null;
    }

    /**
     * 开始进度监控
     */
    private startProgressMonitoring(): void {
        this.mpvInstance?.on('timeposition', async (currentTime: number) => {
            if (!this.mpvInstance || !this.mpvInstance.isRunning()) {
                return;
            }

            const [duration, percentage, filename] = await Promise.all([
                this.mpvInstance.getDuration().catch(() => 0),
                this.mpvInstance.getPercentPosition().catch(() => 0),
                this.mpvInstance.getFilename().catch(() => 0)
            ]);

            if (duration === 0) {
                log.warn('视频时长为 0，无法获取进度信息');
                return;
            }

            // 从filename获取当前播放的itemGuid
            const itemGuid = this.getItemIdFromFilename(String(filename));
            if (!itemGuid) {
                log.warn('无法从文件名中解析出 itemGuid:', filename);
                return;
            }

            const progressData: PlayStatusData = this.getStatus();
            progressData.itemGuid = itemGuid;
            progressData.ts = Math.floor(currentTime);
            progressData.duration = Math.floor(duration);
            progressData.percentage = Math.floor(percentage);

            // 保存当前播放项状态
            this.saveCurrentItemStatus(progressData);
            // 更新全局状态
            this.updateGlobalStatus(progressData);
            // 节流处理
            const now = Date.now();
            if (now - this.lastProgressTime >= this.throttleInterval) {
                this.emitEvent(EventType.PROGRESS, progressData);
                this.lastProgressTime = now;
            }
        });
    }

    /**
     * 处理退出事件
     */
    private handleExit(code: number): void {
        if (this.hasExited) return;
        this.hasExited = true;

        // 清理临时文件
        this.cleanupPlaylistFile();
        this.cleanupRemoteScript();

        // 发射退出事件
        const event: PlayExitData = {
            code: code,
            status: this.getStatus()
        };

        this.emitEvent(EventType.EXIT, event);

        if (this.config.debug) {
            if (code !== 0) {
                log.error(`播放异常结束 (code ${code})`);
            } else {
                log.info('播放器正常退出');
            }
        }

        // 清理实例引用
        this.mpvInstance = null;
    }

    /**
     * 清理播放列表文件
     */
    private cleanupPlaylistFile(): void {
        if (this.playlistFilePath && fs.existsSync(this.playlistFilePath)) {
            try {
                fs.unlinkSync(this.playlistFilePath);
                if (this.config.debug) {
                    log.debug(`已清理播放列表文件: ${this.playlistFilePath}`);
                }
            } catch (error) {
                if (this.config.debug) {
                    log.debug('清理播放列表文件失败:', error);
                }
            }
            this.playlistFilePath = '';
        }
    }

    /**
     * 清理遥控器临时 Lua 脚本
     */
    private cleanupRemoteScript(): void {
        if (this.remoteScriptPath && fs.existsSync(this.remoteScriptPath)) {
            try {
                fs.unlinkSync(this.remoteScriptPath);
                if (this.config.debug) {
                    log.debug(`已清理遥控器脚本文件: ${this.remoteScriptPath}`);
                }
            } catch (error) {
                if (this.config.debug) {
                    log.debug('清理遥控器脚本文件失败:', error);
                }
            }
            this.remoteScriptPath = '';
        }
    }

    /**
     * 停止播放
     */
    stop(): void {
        if (this.mpvInstance) {
            try {
                log.info('停止播放');
                this.mpvInstance.quit().catch((error: any) => {
                    if (this.config.debug) {
                        log.debug('停止播放时出错:', error);
                    }
                });
            } catch (error) {
                if (this.config.debug) {
                    log.debug('停止播放异常:', error);
                }
            }

            // 手动触发退出事件
            this.handleExit(0);
        } else {
            // 如果实例已经不存在，也要清理临时文件
            this.cleanupPlaylistFile();
            this.cleanupRemoteScript();
        }
    }

    /**
     * 检查是否正在播放
     */
    isPlaying(): boolean {
        return this.mpvInstance !== null && this.mpvInstance.isRunning();
    }
}

// 注册 MPV 播放器到工厂
PlayerFactory.registerPlayer(PlayerType.MPV, MpvPlayer);
