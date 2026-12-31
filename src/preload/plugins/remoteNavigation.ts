// preload/plugins/remoteNavigation.ts
// 让小米蓝牙遥控器（在 macOS 上表现为键盘）可以像电视遥控器一样浏览飞牛影视。
import { registerHook, HookType } from '../core/hooks';
import logger from '../core/logger';

type Direction = 'left' | 'right' | 'up' | 'down';
type RemoteCommand = Direction | 'enter' | 'back' | 'home' | 'help';

interface RemoteTarget {
    el: HTMLElement;
    surface: HTMLElement;
    key: string;
    label: string;
    overlay: boolean;
    sidebar: boolean;
}

interface SeasonReturnState {
    key: string;
    scrollLeft: number | null;
    rangeLabel: string;
}

interface SeasonReturnGuard extends SeasonReturnState {
    path: string;
    until: number;
    revealDeadline: number;
    lastRangeClickAt: number;
    revealed: boolean;
}

// React 重新渲染侧栏激活项时会覆盖 className，所以焦点标记用 data 属性而不是 class。
const FOCUS_ATTR = 'data-fntv-remote-focused';
const STATIC_POS_ATTR = 'data-fntv-remote-positioned';
const VIEWPORT_RING_ATTR = 'data-fntv-remote-viewport-ring';
const RESTORING_ATTR = 'data-fntv-remote-restoring';
const CARD_SELECTOR = '.card-root, .continue-card-root, .library-card-root';
// 首页「影视 ›」分区标题只是一个可点击的 DIV，没有链接或按钮语义，需要单独加入焦点候选。
const SECTION_LINK_SELECTOR = 'div.flex.cursor-pointer.items-center.gap-1';
// 收藏页/影视页的筛选、排序和布局是胶囊形 DIV；响应点击的是里面的文字节点。
const TOOLBAR_PILL_SELECTOR = 'div.h-9.cursor-pointer.rounded-full';
// 「筛选」展开的是页内面板，而不是 Semi 弹层；把展开后的面板当作作用域即可用方向键选择条件。
const FILTER_PANEL_SELECTOR = 'div[class*="rounded-[12px]"][class*="shadow-md"]';
const FILTER_OPTION_SELECTOR = 'div.cursor-pointer.px-3.text-sm.leading-sm';
// 详情页的喜欢 / 已观看是没有 button 语义的圆形按钮；字幕是 hover 弹层；音频仅在可切换时带有 cursor-pointer。
const DETAIL_ACTION_SELECTOR = 'div[class~="size-[54px]"][class~="cursor-pointer"][title]';
const SUBTITLE_TRIGGER_SELECTOR = 'div.cursor-pointer.relative[class*="after:absolute"]';
const AUDIO_LABEL_SELECTOR = 'div.flex.items-center.gap-5 > div:last-child > div.cursor-pointer';
// 横向轮播左右悬浮箭头仅用于鼠标翻页，遥控器方向键已自动滚动，避免成为不可达或多余焦点。
const CAROUSEL_ARROW_SELECTOR = 'div.group.flex.size-10.cursor-pointer.items-center.justify-center.rounded-full';
// 账号设置页密码框、页头搜索框等文本输入框需要可走焦并通过确认键激活输入。
const TEXT_INPUT_SELECTOR = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea';
// 演职人员的链接只有 90px 宽，焦点框要框住包含姓名和角色的整张 120px 卡片。
const CAST_CARD_SELECTOR = 'div[class*="w-[120px]"][class*="h-[145px]"]';
// 字幕选择是 hover 触发的页内弹层，不是 Semi Dropdown。
const HOVER_POPOVER_SELECTOR = 'div.cursor-default.fixed';
const OVERLAY_SELECTOR = [
    '.semi-modal-wrap',
    '.semi-modal',
    '.semi-modal-content',
    '.semi-sidesheet',
    '.semi-sidesheet-inner',
    '.semi-popover',
    '.semi-dropdown',
    HOVER_POPOVER_SELECTOR,
    '[role="dialog"]',
    '[role="menu"]',
    '[role="listbox"]',
].join(',');
const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    '[role="button"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[role="switch"]',
    SECTION_LINK_SELECTOR,
    FILTER_OPTION_SELECTOR,
    DETAIL_ACTION_SELECTOR,
    SUBTITLE_TRIGGER_SELECTOR,
    AUDIO_LABEL_SELECTOR,
    TEXT_INPUT_SELECTOR,
].join(',');

let initialized = false;
let engaged = false;
let helpOpen = false;
let current: RemoteTarget | null = null;
let focusedSurface: HTMLElement | null = null;
let lastPath = '';
let preferRememberedOnSeasonReturn = false;
let overlayWasOpen = false;
let remoteActionAt = 0;
let ensureTimer: number | null = null;
let hintTimer: number | null = null;
let hintShown = false;
let ignoreProgrammaticEscape = false;
let pendingContentFocus = false;
let pendingContentFocusUntil = 0;
let stalePrimaryLabels = new Map<HTMLElement, string>();
let activatedSidebarPath = '';
let skipNextFocusScroll = false;
let lastSubtitleTrigger: HTMLElement | null = null;
let lastOverlayTrigger: HTMLElement | null = null;
let restoreOverlayTrigger = false;
let remoteMenuKeyAt = 0;
let tabRingRafId: number | null = null;
let seasonReturnRafId: number | null = null;
let restoringSeasonScroller: HTMLElement | null = null;
const viewportRingSurfaces = new WeakSet<HTMLElement>();
const lastFocusByPath = new Map<string, string>();
const lastSeasonStateByPath = new Map<string, SeasonReturnState>();
let seasonReturnGuard: SeasonReturnGuard | null = null;

function collapseText(value: string | null | undefined): string {
    return (value || '').replace(/\s+/g, ' ').trim();
}

function pageKey(): string {
    return `${location.pathname}${location.search}`;
}

function pathFromHref(href: string | null): string {
    if (!href) return '';
    try {
        const url = new URL(href, location.href);
        return `${url.pathname}${url.search}`;
    } catch {
        return '';
    }
}

function isSidebarLink(el: HTMLElement): boolean {
    if (!el.matches('a[href]')) return false;
    // 选集卡片的容器同样带有 w-[260px]，必须限定到整高且包含首页链接的左侧栏，
    // 否则选集卡片会被误判为侧栏链接，按确认进入单集时触发 keepSidebarFocus，
    // 跳过等待播放按钮并直接落焦到左侧栏「首页」。
    const sidebar = el.closest<HTMLElement>('div[class~="w-[260px]"][class~="h-full"]');
    return sidebar !== null && sidebar.querySelector('a[href="/v"]') !== null;
}

function injectStyle(): void {
    if (document.getElementById('fntv-remote-style')) return;
    const style = document.createElement('style');
    style.id = 'fntv-remote-style';
    style.textContent = `
        [${FOCUS_ATTR}] {
            z-index: 50 !important;
            outline: none !important;
            box-shadow: none !important;
            scroll-margin: 72px 64px 48px 64px;
        }
        /* 仅对原本为 position: static 的元素补充 relative，避免破坏 absolute/fixed/sticky 控件的布局与尺寸（如排序升降序图标）。 */
        [${FOCUS_ATTR}][${STATIC_POS_ATTR}] {
            position: relative !important;
        }
        /* 横向卡片栏会裁掉向外伸出的 outline；把琥珀金焦点框画在元素内部的最上层，圆角由脚本跟随元素形状设置。
           蓝色已经用于「继续播放」等主操作，焦点改用暖金色并加深色内描边，避免两种状态混在一起。 */
        [${FOCUS_ATTR}]::after {
            content: "";
            position: absolute;
            inset: 0;
            z-index: 9999;
            box-sizing: border-box;
            border: 4px solid #ffd166;
            border-radius: var(--fntv-remote-ring-radius, 8px);
            box-shadow: inset 0 0 0 2px rgba(66, 32, 0, .55), inset 0 0 20px rgba(255, 209, 102, .28);
            pointer-events: none;
        }
        /* 卡片底部是片名/年份文字；焦点框向下探出 8px，不盖住文字，也给横向海报栏补足裁剪空间。 */
        [${FOCUS_ATTR}]:is(.card-root, .continue-card-root)::after {
            bottom: -8px;
        }
        .ms-container[class~="!overflow-x-scroll"] {
            padding-bottom: 12px !important;
            margin-bottom: -12px !important;
        }
        .trim-ui__scrollbar--list-specific {
            scroll-padding-bottom: 20px !important;
        }
        /* “影视 ›”这类分区标题只有 24px 高，内描边会压住文字；把边框向外扩一点留出呼吸空间。 */
        [${FOCUS_ATTR}]:is(${SECTION_LINK_SELECTOR})::after {
            inset: -5px -9px;
            border-radius: 12px;
        }
        /* 收藏页 Tab 所在滚动容器从 y=90 裁切，画在 ::after 的圆角上沿会被切平。
           Tab 的焦点框改由 createUi 中固定在视口层的 #fntv-remote-tab-focus 绘制，
           这里禁用会被裁切的 ::after，并让那个框只围住文字、上下居中。 */
        [${FOCUS_ATTR}][role="tab"]::after {
            content: none;
        }
        #fntv-remote-tab-focus {
            position: fixed;
            z-index: 100000;
            display: none;
            box-sizing: border-box;
            border: 3px solid #ffd166;
            border-radius: 12px;
            box-shadow: inset 0 0 0 2px rgba(66, 32, 0, .55), inset 0 0 16px rgba(255, 209, 102, .24);
            pointer-events: none;
        }
        /* 筛选面板里的选项只有 18px 高，用更细的小焦点框，避免盖住文字。 */
        [${FOCUS_ATTR}]:is(${FILTER_OPTION_SELECTOR})::after {
            inset: -4px -5px;
            border-radius: 9px;
            border-width: 2px;
            box-shadow: inset 0 0 0 1px rgba(66, 32, 0, .55), inset 0 0 12px rgba(255, 209, 102, .24);
        }
        /* 字幕 / 音频这类只有 20px 高的小文字，把焦点框向外扩，避免压住文字。 */
        [${FOCUS_ATTR}]:is(${SUBTITLE_TRIGGER_SELECTOR}, ${AUDIO_LABEL_SELECTOR})::after {
            inset: -4px -7px;
            border-radius: 10px;
            border-width: 3px;
        }
        /* 演职人员卡由视口层的 #fntv-remote-tab-focus 画在外侧，不覆盖头像与姓名。 */
        [${FOCUS_ATTR}]:is(${CAST_CARD_SELECTOR})::after {
            content: none;
        }
        [${FOCUS_ATTR}][${VIEWPORT_RING_ATTR}]::after {
            content: none;
        }
        [${RESTORING_ATTR}] {
            opacity: 0 !important;
        }
        #fntv-remote-help, #fntv-remote-hint {
            font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
            pointer-events: none;
        }
        #fntv-remote-help {
            position: fixed;
            right: 24px;
            bottom: 24px;
            z-index: 100001;
            width: 410px;
            max-width: calc(100vw - 48px);
            max-height: calc(100vh - 48px);
            overflow-y: auto;
            box-sizing: border-box;
            padding: 18px 22px 16px;
            border-radius: 20px;
            border: 1px solid rgba(125, 211, 252, .95);
            background: rgba(250, 253, 255, .97);
            color: #1e293b;
            box-shadow: 0 24px 64px rgba(14, 116, 144, .2), 0 4px 18px rgba(15, 23, 42, .1);
            font-size: 13px;
            line-height: 1.5;
            display: none;
            backdrop-filter: blur(18px) saturate(1.2);
        }
        #fntv-remote-help .fntv-remote-title {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 10px;
            color: #0f172a;
            font-size: 16px;
            font-weight: 650;
        }
        #fntv-remote-help .fntv-remote-tag {
            padding: 2px 9px;
            border-radius: 999px;
            background: #e0f2fe;
            color: #0369a1;
            font-size: 11px;
            font-weight: 500;
            letter-spacing: .3px;
        }
        #fntv-remote-help .fntv-remote-section {
            margin: 6px 0 4px;
            color: #64748b;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 1px;
        }
        #fntv-remote-help .fntv-remote-row {
            display: grid;
            grid-template-columns: 104px minmax(0, 1fr);
            align-items: start;
            gap: 12px;
            margin: 5px 0;
        }
        #fntv-remote-help .fntv-remote-key {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            width: 100%;
            min-height: 24px;
            padding: 2px 8px;
            border: 1px solid #bae6fd;
            border-radius: 7px;
            background: #f0f9ff;
            color: #0369a1;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.35;
            text-align: center;
            white-space: nowrap;
        }
        #fntv-remote-help .fntv-remote-desc { color: #334155; padding-top: 2px; }
        #fntv-remote-help .fntv-remote-divider {
            height: 1px;
            margin: 12px 0 10px;
            background: #e2e8f0;
        }
        #fntv-remote-help .fntv-remote-foot {
            margin-top: 12px;
            padding-top: 10px;
            border-top: 1px solid #e2e8f0;
            color: #64748b;
            font-size: 11px;
        }
        #fntv-remote-hint {
            position: fixed;
            left: 50%;
            bottom: 28px;
            transform: translateX(-50%);
            z-index: 100001;
            display: none;
            padding: 10px 18px;
            border: 1px solid rgba(125, 211, 252, .95);
            border-radius: 999px;
            background: rgba(250, 253, 255, .97);
            color: #075985;
            font-size: 13px;
            font-weight: 500;
            box-shadow: 0 12px 30px rgba(2, 132, 199, .18), 0 2px 8px rgba(15, 23, 42, .08);
            white-space: nowrap;
        }
        .fntv-remote-sr {
            position: fixed !important;
            width: 1px !important;
            height: 1px !important;
            overflow: hidden !important;
            clip-path: inset(50%) !important;
            opacity: 0 !important;
            pointer-events: none !important;
        }

        /* 横向列表按整卡对齐，避免右侧被切掉的下一位演员 / 下一张海报。 */
        .ms-container[class~="!overflow-x-scroll"] [class~="gap-x-5"] {
            column-gap: 22px !important;
        }
        .ms-container[class~="!overflow-x-scroll"] [class~="w-max"][class~="h-full"] {
            column-gap: 19px !important;
        }
        .ms-container:has(> .continue-card-root) > .continue-card-root {
            width: calc((100% - 64px) / 4) !important;
        }
        .ms-container p[class~="truncate"][class~="w-[120px]"] {
            width: max-content !important;
            max-width: 160px !important;
            margin-left: 50% !important;
            transform: translateX(-50%);
            overflow: visible !important;
            text-overflow: clip !important;
            white-space: nowrap;
        }
        .ms-container div[class~="w-[120px]"][class~="overflow-hidden"] {
            overflow: visible !important;
        }
    `;
    document.head.appendChild(style);
}

function createUi(): void {
    if (document.getElementById('fntv-remote-help')) return;

    const help = document.createElement('div');
    help.id = 'fntv-remote-help';
    help.setAttribute('data-fntv-remote-ui', '');
    help.setAttribute('role', 'dialog');
    help.setAttribute('aria-label', '小米遥控器按键说明');
    help.innerHTML = `
        <div class="fntv-remote-title"><span>小米遥控器</span><span class="fntv-remote-tag">按键说明</span></div>
        <div class="fntv-remote-section">浏览与导航</div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">方向键</span><span class="fntv-remote-desc">移动焦点；搜索框按 ↓ 切入结果，输入框按 ↑↓ 退出编辑</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">OK / 确定</span><span class="fntv-remote-desc">进入详情 / 执行选中的操作</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">返回</span><span class="fntv-remote-desc">返回上一层 / 关闭弹窗 / 退出搜索</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">主页 / TV</span><span class="fntv-remote-desc">回到首页 / 重置首页焦点</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">菜单</span><span class="fntv-remote-desc">显示或隐藏本说明</span></div>
        <div class="fntv-remote-divider"></div>
        <div class="fntv-remote-section">播放中（MPV）</div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">OK</span><span class="fntv-remote-desc">单击暂停 · 双击切换全屏</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">左右</span><span class="fntv-remote-desc">快退 / 快进 10 秒</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">上下</span><span class="fntv-remote-desc">增大 / 减小音量</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">菜单</span><span class="fntv-remote-desc">显示 / 隐藏底部操作栏（开启方向键走焦）</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">返回</span><span class="fntv-remote-desc">关闭子菜单、退出调速、收起操作栏或退出播放</span></div>
        <div class="fntv-remote-divider"></div>
        <div class="fntv-remote-section">操作栏展开时（MPV）</div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">左右 / 上下</span><span class="fntv-remote-desc">按钮间走焦；下切进度条（左右 ±10 秒），上回按钮行</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">OK / 确定</span><span class="fntv-remote-desc">执行按钮或暂停；聚焦倍速按 OK 进出调速（方向键调速）</span></div>
        <div class="fntv-remote-row"><span class="fntv-remote-key">子菜单内</span><span class="fntv-remote-desc">上下选条目，OK 确认，返回 / 菜单关闭子菜单</span></div>
        <div class="fntv-remote-foot">音量键由系统处理 · 按任意键关闭</div>
    `;
    document.body.appendChild(help);

    const hint = document.createElement('div');
    hint.id = 'fntv-remote-hint';
    hint.setAttribute('data-fntv-remote-ui', '');
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = '小米遥控器已启用 · 按「菜单」键查看按键说明';
    document.body.appendChild(hint);

    const status = document.createElement('div');
    status.id = 'fntv-remote-status';
    status.className = 'fntv-remote-sr';
    status.setAttribute('data-fntv-remote-ui', '');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    document.body.appendChild(status);

    // Tab 的焦点框画在视口层，不受顶部滚动容器 y=90 的裁切影响。
    const tabFocus = document.createElement('div');
    tabFocus.id = 'fntv-remote-tab-focus';
    tabFocus.setAttribute('data-fntv-remote-ui', '');
    tabFocus.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tabFocus);
}

function isFilterPanel(el: HTMLElement): boolean {
    return el.matches(FILTER_PANEL_SELECTOR) && el.querySelector(FILTER_OPTION_SELECTOR) !== null;
}

function getOverlayRoots(): HTMLElement[] {
    const roots: HTMLElement[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR))) {
        if (el.closest('[data-fntv-remote-ui]') || el.closest('#custom-titlebar')) continue;
        if (el.matches(HOVER_POPOVER_SELECTOR) && el.closest('.semi-toast-wrapper, .semi-notification-list')) continue;
        if (el.getAttribute('aria-hidden') === 'true') continue;
        if (!isRendered(el)) continue;
        roots.push(el);
    }
    // 「筛选」面板在页内展开，没有 dialog/menu 角色；不同列表页的分类标题不同（如电影页无「影视分类」），
    // 统一按面板内存在筛选项来识别，确保所有列表页都能把方向键限制在筛选项内。
    for (const panel of Array.from(document.querySelectorAll<HTMLElement>(FILTER_PANEL_SELECTOR))) {
        if (panel.closest('[data-fntv-remote-ui]') || panel.closest('#custom-titlebar')) continue;
        if (!isRendered(panel) || roots.includes(panel)) continue;
        if (!isFilterPanel(panel)) continue;
        roots.push(panel);
    }
    return roots;
}

function isRendered(el: HTMLElement): boolean {
    if (!el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    let node: HTMLElement | null = el;
    let opacity = 1;
    while (node && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
        if (!node.hasAttribute(RESTORING_ATTR)) {
            opacity *= Number.parseFloat(style.opacity || '1');
            if (opacity < 0.05) return false;
        }
        node = node.parentElement;
    }
    return true;
}

function isUsable(el: HTMLElement): boolean {
    if (!isRendered(el)) return false;
    if (el.matches(':disabled, [aria-disabled="true"], [aria-hidden="true"]')) return false;
    if (el.closest('[inert]')) return false;
    if (window.getComputedStyle(el).pointerEvents === 'none') return false;
    return true;
}

function isEditable(el: Element | null): boolean {
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable) return true;
    if (el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLInputElement) {
        return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'image', 'file'].includes(el.type);
    }
    return false;
}

function isSearchInput(el: Element | null): boolean {
    return el instanceof HTMLInputElement
        && el.type === 'text'
        && /搜索片名|搜索/.test(el.placeholder || '');
}

/**
 * 飞牛影视的搜索框是页头内联输入框，不是弹窗。遥控器的返回键应当退出搜索，
 * 而不是让空输入框一直吞掉所有按键。通过点击内容区触发页面的外部点击处理。
 */
function closeSearchInput(): void {
    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement)) return;
    active.blur();
    const scroller = Array.from(document.querySelectorAll<HTMLElement>('.ms-container'))
        .find(el => isRendered(el) && el.scrollWidth > el.clientWidth + 20 && el.querySelector('.card-root, .continue-card-root'))
        || Array.from(document.querySelectorAll<HTMLElement>('.ms-container')).find(isRendered);
    const target: HTMLElement = scroller || document.body;
    const rect = target.getBoundingClientRect();
    const init: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: rect.left + 4,
        clientY: rect.top + 4,
    };
    target.dispatchEvent(new MouseEvent('mousedown', init));
    target.dispatchEvent(new MouseEvent('mouseup', init));
    target.dispatchEvent(new MouseEvent('click', init));
    window.setTimeout(() => {
        if (document.activeElement === active) active.blur();
    }, 80);
}

function targetLabel(el: HTMLElement, surface: HTMLElement): string {
    const own = collapseText(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText);
    if (own) return own.slice(0, 80);
    const surfaceText = collapseText(surface.innerText);
    if (surfaceText) return surfaceText.slice(0, 80);
    const imageAlt = surface.querySelector('img[alt]')?.getAttribute('alt');
    if (imageAlt) return imageAlt.slice(0, 80);
    return el.tagName === 'BUTTON' ? '按钮' : '链接';
}

/**
 * 筛选 / 排序胶囊的点击处理器绑在文字节点上，直接点外层 DIV 不会打开。
 * 返回真正响应 click 的文字节点，外层胶囊仍作为焦点框的 surface。
 */
function toolbarClickTarget(pill: HTMLElement): HTMLElement {
    const label = collapseText(pill.innerText);
    const leaf = Array.from(pill.querySelectorAll<HTMLElement>('div, span'))
        .find(el => el.children.length === 0 && collapseText(el.textContent) === label);
    return leaf || pill;
}

function baseTargetKey(el: HTMLElement): string {
    const href = el.getAttribute('href');
    if (href) return `href:${href}`;
    const label = collapseText(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title')).slice(0, 80);
    return `el:${el.tagName}:${label}:${el.className.toString().slice(0, 80)}`;
}

function collectCandidates(): RemoteTarget[] {
    const overlayRoots = getOverlayRoots();
    const overlay = overlayRoots.length > 0;
    const inScope = (el: HTMLElement): boolean => {
        if (!overlay) return true;
        return overlayRoots.some(root => root.contains(el));
    };

    const targets: RemoteTarget[] = [];
    const seen = new Set<HTMLElement>();
    const seenSurfaces = new Set<HTMLElement>();
    const keyCounts = new Map<string, number>();

    const add = (el: HTMLElement, surface: HTMLElement): void => {
        if (seen.has(el) || seenSurfaces.has(surface)) return;
        const base = baseTargetKey(el);
        const count = keyCounts.get(base) || 0;
        keyCounts.set(base, count + 1);
        seen.add(el);
        seenSurfaces.add(surface);
        targets.push({
            el,
            surface,
            key: count === 0 ? base : `${base}#${count}`,
            label: targetLabel(el, surface),
            overlay,
            sidebar: isSidebarLink(el),
        });
    };

    // 海报 / 继续观看卡片：整张卡片是一个焦点，避免把同一卡片的图片链接和标题链接当成两个目标。
    for (const card of Array.from(document.querySelectorAll<HTMLElement>(CARD_SELECTOR))) {
        if (!inScope(card) || !isRendered(card) || card.closest('#custom-titlebar')) continue;
        const anchors = Array.from(card.querySelectorAll<HTMLElement>('a[href]')).filter(anchor => {
            const rect = anchor.getBoundingClientRect();
            return rect.width >= 2 && rect.height >= 2;
        });
        if (anchors.length === 0) {
            // 首页顶部的「媒体库」大卡不是链接，整卡只有 click 处理器。
            if (card.matches('.library-card-root')) add(card, card);
            continue;
        }
        const anchor = anchors.find(item => collapseText(item.innerText).length > 0) || anchors[0];
        add(anchor, card);
    }

    // 演职人员卡片的链接只包住 90px 的头像，整张卡是 120x145；
    // 用整张卡作为焦点表面，焦点框才能同时包住头像、姓名和角色。
    for (const card of Array.from(document.querySelectorAll<HTMLElement>(CAST_CARD_SELECTOR))) {
        if (!inScope(card) || !isRendered(card) || card.closest('#custom-titlebar')) continue;
        const anchor = card.querySelector<HTMLElement>('a[href]');
        if (anchor && isRendered(anchor)) add(anchor, card);
    }

    // 网站里还有不少只有 cursor:pointer 的点击容器（剧集选集卡片、更多、选集分段等），
    // 没有 button/link 语义，也不会被 INTERACTIVE_SELECTOR 收集。统一把它们作为候选；
    // 有可点击子元素时用子元素触发，整块容器作为焦点框的 surface。
    const claimedPointerRoots: HTMLElement[] = [];
    const pointerRoots = Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter(element => {
        if (!isRendered(element) || getComputedStyle(element).cursor !== 'pointer') return false;
        const parent = element.parentElement;
        return !parent || getComputedStyle(parent).cursor !== 'pointer';
    });
    for (const root of pointerRoots) {
        if (!inScope(root) || !isUsable(root)) continue;
        if (root.closest(CARD_SELECTOR) || root.closest(CAST_CARD_SELECTOR)) continue;
        if (root.closest('[data-fntv-remote-ui]') || root.closest('#custom-titlebar')) continue;
        // 这些由下面已有的专用候选逻辑处理，避免重复。
        if (root.matches(INTERACTIVE_SELECTOR) || root.matches(TOOLBAR_PILL_SELECTOR)) continue;
        // 跳过横向轮播两侧的纯鼠标翻页图标按钮。
        if (root.matches(CAROUSEL_ARROW_SELECTOR) && !collapseText(root.innerText || root.getAttribute('aria-label') || root.getAttribute('title'))) continue;
        // 选集卡片同时有 hover 时才显示的图片链接（opacity 为 0）和可见的标题链接；
        // 不能只取 querySelector 的第一个，否则会把整张卡误判为不可用。
        const action = Array.from(root.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR))
            .find(element => isUsable(element)) || (isUsable(root) ? root : null);
        if (!action) continue;
        add(action, root);
        claimedPointerRoots.push(root);
        viewportRingSurfaces.add(root);
    }

    // 其它按钮、链接（侧栏、详情页操作、筛选器、弹窗里的控件等）。
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR))) {
        if (!inScope(el) || !isUsable(el)) continue;
        // 顶部工具栏胶囊（含同时匹配 SECTION_LINK_SELECTOR 的「布局」）统一由下面的 TOOLBAR_PILL_SELECTOR 处理，避免重复收集。
        if (el.matches(TOOLBAR_PILL_SELECTOR)) continue;
        // 剧集数字网格的每个格子是 Semi Button 里再包一个真正带 href 的 <a>。
        // 只保留链接，避免同一个 52px 格子在候选里出现两次（按钮一次、链接一次）。
        if (el.tagName === 'BUTTON' && el.querySelector('a[href]')) continue;
        if (claimedPointerRoots.some(root => root.contains(el))) continue;
        if (el.closest(CARD_SELECTOR)) continue; // 已由上面的整卡焦点代表
        if (el.closest('[data-fntv-remote-ui]') || el.closest('#custom-titlebar')) continue;
        if (el instanceof HTMLAnchorElement && (!el.getAttribute('href') || el.getAttribute('href') === '#')) continue;
        add(el, el);
    }

    // 筛选 / 收藏时间 / 添加日期 / 布局：外框是不可聚焦的 DIV，将内部文字节点作为激活目标。
    for (const pill of Array.from(document.querySelectorAll<HTMLElement>(TOOLBAR_PILL_SELECTOR))) {
        if (!inScope(pill) || !isRendered(pill)) continue;
        if (pill.closest(CARD_SELECTOR) || pill.closest('[data-fntv-remote-ui]') || pill.closest('#custom-titlebar')) continue;
        add(toolbarClickTarget(pill), pill);
    }

    return targets;
}

const DETAIL_ROUTE_RE = /\/(?:movie|tv|season|series|episode|detail|video|other|item)\/[^/]+/i;
const PRIMARY_PLAY_LABEL_RE = /^(?:立即|继续|重新)?播放(?:\s*(?:第\s*\d+\s*集|S\d+\s*E\d+|全部))?$|^继续观看(?:\s*第\s*\d+\s*集)?$|^继续第\s*\d+\s*集$|^下一集$/i;
const PRIMARY_SEMI_PLAY_RE = /播放|继续|下一集|观看|第\s*\d+\s*集|S\d+\s*E\d+/i;
const FIRST_EPISODE_LABEL_RE = /^第\s*0*1\s*集$/;

function isDetailPage(): boolean {
    return DETAIL_ROUTE_RE.test(location.pathname) || DETAIL_ROUTE_RE.test(location.hash);
}

function isStalePrimaryElement(el: HTMLElement, label: string): boolean {
    if (!pendingContentFocus || stalePrimaryLabels.size === 0) return false;
    const prevLabel = stalePrimaryLabels.get(el);
    return prevLabel !== undefined && prevLabel === collapseText(label);
}

function captureStalePrimaryElements(): void {
    stalePrimaryLabels = new Map();
    const selector = 'button[data-mpv-detail-intercepted="true"], button.semi-button-primary';
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
        stalePrimaryLabels.set(el, targetLabel(el, el));
    }
}

function clearPendingContentFocus(): void {
    pendingContentFocus = false;
    pendingContentFocusUntil = 0;
    preferRememberedOnSeasonReturn = false;
    stalePrimaryLabels.clear();
}

function isPrimaryPlayTarget(target: RemoteTarget): boolean {
    if (target.sidebar || target.surface.matches(CARD_SELECTOR)) return false;
    if (isStalePrimaryElement(target.el, target.label) || isStalePrimaryElement(target.surface, target.label)) return false;
    if (target.surface.matches('button[data-mpv-detail-intercepted="true"]')) return true;
    if (target.el.matches('button[data-mpv-detail-intercepted="true"]')) return true;
    if (target.el.matches('button.semi-button-primary') && PRIMARY_SEMI_PLAY_RE.test(target.label)) return true;
    if (target.el.matches('button, [role="button"], a[href]') && PRIMARY_PLAY_LABEL_RE.test(target.label)) return true;
    return false;
}

function findPrimaryPlayTarget(candidates: RemoteTarget[]): RemoteTarget | null {
    const intercepted = candidates.find(item => !item.sidebar
        && !isStalePrimaryElement(item.el, item.label)
        && !isStalePrimaryElement(item.surface, item.label)
        && (item.surface.matches('button[data-mpv-detail-intercepted="true"]')
            || item.el.matches('button[data-mpv-detail-intercepted="true"]')));
    if (intercepted) return intercepted;

    const semiPrimary = candidates.find(item => !item.sidebar
        && !item.surface.matches(CARD_SELECTOR)
        && !isStalePrimaryElement(item.el, item.label)
        && item.el.matches('button.semi-button-primary')
        && PRIMARY_SEMI_PLAY_RE.test(item.label));
    if (semiPrimary) return semiPrimary;

    const playControl = candidates.find(item => !item.sidebar
        && !item.surface.matches(CARD_SELECTOR)
        && !isStalePrimaryElement(item.el, item.label)
        && item.el.matches('button, [role="button"], a[href]')
        && PRIMARY_PLAY_LABEL_RE.test(item.label));
    if (playControl) return playControl;

    return candidates.find(item => !item.sidebar
        && !item.surface.matches(CARD_SELECTOR)
        && !isStalePrimaryElement(item.el, item.label)
        && item.el.matches('button, [role="button"]')
        && FIRST_EPISODE_LABEL_RE.test(item.label)) || null;
}

function isContentTarget(target: RemoteTarget): boolean {
    return target.surface.matches(CARD_SELECTOR) || isPrimaryPlayTarget(target);
}

function pickDefault(candidates: RemoteTarget[]): RemoteTarget | null {
    if (candidates.length === 0) return null;
    // 弹窗 / 弹出菜单 / 筛选面板打开时，优先落到弹层内最左上方的第一项（避免 pointerRoots 先于 INTERACTIVE_SELECTOR 导致跳到中下部的「帮助中心」「收起」）。
    if (candidates[0].overlay) {
        return [...candidates].sort((a, b) => {
            const ra = a.surface.getBoundingClientRect();
            const rb = b.surface.getBoundingClientRect();
            return Math.abs(ra.top - rb.top) > 12 ? ra.top - rb.top : ra.left - rb.left;
        })[0];
    }

    // 从剧集单集详情返回季详情时，回到刚看过的那张选集卡片（而不是季页头部的
    // 「播放第 N 集」主按钮）；其余场景仍优先主播放按钮。
    if (preferRememberedOnSeasonReturn) {
        const remembered = lastFocusByPath.get(pageKey());
        const match = remembered ? candidates.find(item => item.key === remembered) : null;
        if (match) return match;
        // 选集卡片可能比季页头部的主按钮晚挂载。等待期间不要退回到主按钮，
        // 否则不仅会抢走焦点，还会把原来记住的选集卡片覆盖掉；但若选集已挂载却不在当前分段，
        // 则立刻放行回落，避免 8 秒无焦点。
        const episodesMounted = candidates.some(isSeasonEpisodeItem);
        if (!episodesMounted && pendingContentFocus && Date.now() < pendingContentFocusUntil) return null;
    }

    // 详情页的播放按钮（含剧集「播放第1集」等）是主操作，必须比页内记忆和海报卡片优先。
    // 否则从海报进入剧集或再次进入详情页时，会落到海报或上次停留的喜欢 / 字幕等控件。
    const primary = findPrimaryPlayTarget(candidates);
    if (primary) return primary;

    // 详情页切换后主播放按钮尚未挂载时，等待它出现，不要先落到左侧栏「首页」或页内次要按钮。
    if (isDetailPage() && pendingContentFocus && Date.now() < pendingContentFocusUntil) {
        return null;
    }

    const remembered = lastFocusByPath.get(pageKey());
    if (remembered) {
        const match = candidates.find(item => item.key === remembered);
        if (match) return match;
    }

    const card = candidates.find(item => item.surface.matches(CARD_SELECTOR));
    if (card) return card;
    return candidates[0];
}

function updateTabFocusRing(): void {
    const ring = document.getElementById('fntv-remote-tab-focus');
    if (!ring) return;
    const tab = !!focusedSurface && focusedSurface.matches('[role="tab"]');
    const castCard = !!focusedSurface && focusedSurface.matches(CAST_CARD_SELECTOR);
    const viewportRing = !!focusedSurface && focusedSurface.hasAttribute(VIEWPORT_RING_ATTR);
    if (!engaged || !focusedSurface || !focusedSurface.isConnected || (!tab && !castCard && !viewportRing) || focusedSurface.closest(`[${RESTORING_ATTR}]`)) {
        ring.style.display = 'none';
        return;
    }
    const label = tab && focusedSurface.firstElementChild instanceof HTMLElement
        ? focusedSurface.firstElementChild
        : focusedSurface;
    const rect = label.getBoundingClientRect();
    if (
        rect.width < 2
        || rect.height < 2
        || rect.bottom <= 0
        || rect.top >= window.innerHeight
        || rect.right <= 0
        || rect.left >= window.innerWidth
    ) {
        ring.style.display = 'none';
        return;
    }
    ring.style.display = 'block';
    if (tab) {
        ring.style.left = `${rect.left - 8}px`;
        ring.style.top = `${rect.top - 6}px`;
        ring.style.width = `${rect.width + 16}px`;
        ring.style.height = `${rect.height + 14}px`;
    } else {
        ring.style.left = `${rect.left - 4}px`;
        ring.style.top = `${rect.top - 4}px`;
        ring.style.width = `${rect.width + 8}px`;
        ring.style.height = `${rect.height + 8}px`;
    }
}

function scheduleTabFocusRingUpdate(): void {
    if (tabRingRafId !== null) return;
    tabRingRafId = window.requestAnimationFrame(() => {
        tabRingRafId = null;
        updateTabFocusRing();
    });
}

function clearRing(): void {
    if (focusedSurface) {
        focusedSurface.removeAttribute(FOCUS_ATTR);
        focusedSurface.removeAttribute(STATIC_POS_ATTR);
        focusedSurface.removeAttribute(VIEWPORT_RING_ATTR);
        focusedSurface.style.removeProperty('--fntv-remote-ring-radius');
        focusedSurface = null;
    }
    updateTabFocusRing();
}

function setCurrent(target: RemoteTarget): void {
    if (focusedSurface && focusedSurface !== target.surface) {
        focusedSurface.removeAttribute(FOCUS_ATTR);
        focusedSurface.removeAttribute(STATIC_POS_ATTR);
        focusedSurface.removeAttribute(VIEWPORT_RING_ATTR);
    }
    focusedSurface = target.surface;
    current = target;
    // 读取元素原本的 position 前必须先暂时移除我们自己加的 STATIC_POS_ATTR，
    // 否则对同一元素再次调用 setCurrent（例如按确认切换 4K/1080P 版本）时会读到自己注入的 relative
    // 并误删该属性，导致元素退回 static、::after 焦点框扩散到外层大容器。
    if (focusedSurface.hasAttribute(STATIC_POS_ATTR)) {
        focusedSurface.removeAttribute(STATIC_POS_ATTR);
    }
    const computed = window.getComputedStyle(focusedSurface);
    const radius = Number.parseFloat(computed.borderTopLeftRadius) || 0;
    focusedSurface.style.setProperty('--fntv-remote-ring-radius', `${Math.max(radius, 8)}px`);
    if (computed.position === 'static') focusedSurface.setAttribute(STATIC_POS_ATTR, '');
    if (engaged) focusedSurface.setAttribute(FOCUS_ATTR, '');
    const useViewportRing = target.surface.matches('[role="tab"]')
        || target.surface.matches(CAST_CARD_SELECTOR)
        || viewportRingSurfaces.has(target.surface);
    if (useViewportRing) focusedSurface.setAttribute(VIEWPORT_RING_ATTR, '');
    else focusedSurface.removeAttribute(VIEWPORT_RING_ATTR);
    // 新页面内容还没加载完时，先临时落到侧栏（或详情页主播放按钮尚未挂载时的海报）的焦点不记入当前路由，
    // 否则 pickDefault 会一直命中这个临时焦点，等不到真正的海报 / 播放按钮。
    const waitingForContent = pendingContentFocus
        && Date.now() < pendingContentFocusUntil
        && (isDetailPage() ? !isPrimaryPlayTarget(target) : !isContentTarget(target));
    if (!target.overlay && !waitingForContent) lastFocusByPath.set(pageKey(), target.key);

    const status = document.getElementById('fntv-remote-status');
    if (status) status.textContent = target.label;

    // 进入详情页时，页面自己的「滚动到顶部」会在路由变化后稍晚执行。
    // 如果这里先对主按钮调用 scrollIntoView，会把沿用自上一页的滚动位置
    // 调整到刚好露出按钮的位置，并抢在页面复位滚动之前，导致详情页停在半途。
    if (!skipNextFocusScroll) {
        focusedSurface.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    }
    if (!target.overlay && !waitingForContent && isSeasonPage()) {
        if (isSeasonEpisodeItem(target)) {
            saveSeasonEpisodeState(target);
        } else {
            lastSeasonStateByPath.delete(pageKey());
        }
    }
    skipNextFocusScroll = false;
    updateTabFocusRing();
    scheduleTabFocusRingUpdate();
}

function getActiveSeasonRangeLabel(): string {
    const activeRange = Array.from(document.querySelectorAll<HTMLElement>('span, div'))
        .find(el => el.children.length === 0
            && /^\d+\s*[-–—~]\s*\d+$/.test(collapseText(el.textContent))
            && isRendered(el)
            && Number.parseFloat(window.getComputedStyle(el).fontWeight) >= 600);
    return activeRange ? collapseText(activeRange.textContent) : '';
}

function saveSeasonEpisodeState(target: RemoteTarget): void {
    const scroller = getHorizontalScroller(target.surface);
    lastSeasonStateByPath.set(pageKey(), {
        key: target.key,
        scrollLeft: scroller ? scroller.scrollLeft : null,
        rangeLabel: getActiveSeasonRangeLabel(),
    });
}

function findEpisodeScroller(): HTMLElement | null {
    for (const scroller of Array.from(document.querySelectorAll<HTMLElement>('.ms-container'))) {
        if (!scroller.querySelector('a[href^="/v/tv/episode/"]')) continue;
        const style = window.getComputedStyle(scroller);
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && scroller.scrollWidth > scroller.clientWidth + 4) {
            return scroller;
        }
    }
    return null;
}

function isSeasonGuardRangeReady(guard: SeasonReturnGuard): boolean {
    if (!guard.rangeLabel) return true;
    const active = getActiveSeasonRangeLabel();
    return active === '' || active === guard.rangeLabel;
}

function lockSeasonReturnScroller(guard: SeasonReturnGuard, scroller: HTMLElement, emitScrollEvent = false): boolean {
    if (guard.scrollLeft === null) return false;
    const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const targetLeft = Math.max(0, Math.min(guard.scrollLeft, maxLeft));
    if (Math.abs(scroller.scrollLeft - targetLeft) <= 1) return false;
    scroller.scrollLeft = targetLeft;
    if (emitScrollEvent) {
        scroller.dispatchEvent(new Event('scroll'));
    }
    return true;
}

function setSeasonReturnRestoring(scroller: HTMLElement | null): void {
    if (restoringSeasonScroller && restoringSeasonScroller !== scroller) {
        restoringSeasonScroller.removeAttribute(RESTORING_ATTR);
    }
    restoringSeasonScroller = scroller;
    if (scroller) {
        scroller.setAttribute(RESTORING_ATTR, '');
    }
}

function clearSeasonReturnGuard(): void {
    seasonReturnGuard = null;
    setSeasonReturnRestoring(null);
    if (seasonReturnRafId !== null) {
        window.cancelAnimationFrame(seasonReturnRafId);
        seasonReturnRafId = null;
    }
}

function scheduleSeasonReturnRaf(): void {
    if (seasonReturnRafId !== null) return;
    if (!engaged || !isActiveSeasonReturnGuard() || !seasonReturnGuard || seasonReturnGuard.revealed) return;
    seasonReturnRafId = window.requestAnimationFrame(() => {
        seasonReturnRafId = null;
        if (!engaged || !isActiveSeasonReturnGuard() || !seasonReturnGuard) return;
        restoreSeasonReturnFromGuard(collectCandidates());
        if (seasonReturnGuard && !seasonReturnGuard.revealed) {
            scheduleSeasonReturnRaf();
        }
    });
}

function isActiveSeasonReturnGuard(): boolean {
    if (!seasonReturnGuard) return false;
    if (pageKey() !== seasonReturnGuard.path || Date.now() >= seasonReturnGuard.until) {
        clearSeasonReturnGuard();
        return false;
    }
    return true;
}

function isSurfaceOutOfView(surface: HTMLElement): boolean {
    const rect = surface.getBoundingClientRect();
    const scroller = getHorizontalScroller(surface);
    return rect.bottom <= 0
        || rect.top >= window.innerHeight
        || rect.right <= 0
        || rect.left >= window.innerWidth
        || !isHorizontallyVisibleInScroller(rect, scroller);
}

function restoreSeasonReturnFromGuard(candidates: RemoteTarget[]): RemoteTarget | null | 'waiting' {
    if (!isActiveSeasonReturnGuard() || !seasonReturnGuard) return null;
    if (candidates.length > 0 && candidates[0].overlay) {
        setSeasonReturnRestoring(null);
        return null;
    }
    const guard = seasonReturnGuard;
    const scroller = findEpisodeScroller();
    const canHide = !guard.revealed && Date.now() < guard.revealDeadline;
    if (canHide && scroller) {
        // 在目标分段切换、虚拟列表渲染和 scrollLeft 对齐全部完成前先隐去选集轮播，
        // 避免先露出 1-30 或 scrollLeft=0 再跳到 31-40 / 目标集数的闪烁和滚动感。
        setSeasonReturnRestoring(scroller);
    } else if (!canHide) {
        setSeasonReturnRestoring(null);
    }

    // 若上次离开的是 31-40 等非首段选集，先切回对应分段再恢复虚拟滚动位置。
    // 页面异步接口返回后可能把分段重置回 1-30，用短间隔（80ms）快速重试，避免长时间停留在错误分段。
    if (guard.rangeLabel) {
        const rangeTab = candidates.find(item => isSeasonEpisodeRange(item)
            && collapseText(item.label) === guard.rangeLabel);
        if (rangeTab) {
            const isActive = Number.parseFloat(window.getComputedStyle(rangeTab.surface).fontWeight) >= 600;
            if (!isActive) {
                if (scroller && Date.now() < guard.revealDeadline) {
                    guard.revealed = false;
                    setSeasonReturnRestoring(scroller);
                }
                if (Date.now() - guard.lastRangeClickAt >= 80) {
                    guard.lastRangeClickAt = Date.now();
                    remoteActionAt = Date.now();
                    rangeTab.el.click();
                }
                scheduleSeasonReturnRaf();
                return 'waiting';
            }
        }
    }

    // 优先在聚焦之前立即把横向轮播定位回离开时的精确 scrollLeft，
    // 避免先在 scrollLeft=0 触发 scrollIntoView 再被页面异步复位拉回产生来回滚动。
    if (scroller && guard.scrollLeft !== null) {
        lockSeasonReturnScroller(guard, scroller, true);
    }

    const match = candidates.find(item => item.key === guard.key);
    if (match) {
        clearPendingContentFocus();
        const needsFocusUpdate = !current || current.el !== match.el || !match.surface.hasAttribute(FOCUS_ATTR);
        if (needsFocusUpdate) {
            skipNextFocusScroll = true;
            setCurrent(match);
        }
        if (isSurfaceOutOfView(match.surface)) {
            match.surface.scrollIntoView({
                block: 'nearest',
                inline: 'nearest',
                behavior: 'instant' as ScrollBehavior,
            });
            const matchScroller = getHorizontalScroller(match.surface);
            if (matchScroller) guard.scrollLeft = matchScroller.scrollLeft;
        }
        guard.revealed = true;
        setSeasonReturnRestoring(null);
        updateTabFocusRing();
        scheduleTabFocusRingUpdate();
        return match;
    }

    // 选集横向轮播使用虚拟列表：若目标集数尚未挂载进 DOM，直接将 scrollLeft 锁到记录位并派发 scroll
    // 同步唤醒虚拟列表；若位置已对齐仍未挂载，则同步轻推 2px 再回位（同一帧内完成，不产生可见晃动）。
    if (guard.scrollLeft !== null && scroller) {
        const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        const targetLeft = Math.max(0, Math.min(guard.scrollLeft, maxLeft));
        const nudge = targetLeft > 2 ? targetLeft - 2 : Math.min(maxLeft, targetLeft + 2);
        if (nudge !== targetLeft) {
            scroller.scrollLeft = nudge;
            scroller.dispatchEvent(new Event('scroll'));
            scroller.scrollLeft = targetLeft;
            scroller.dispatchEvent(new Event('scroll'));
        }
    }
    scheduleSeasonReturnRaf();
    return 'waiting';
}

function ensureCurrent(candidates: RemoteTarget[]): RemoteTarget | null {
    if (engaged && isActiveSeasonReturnGuard()) {
        const guarded = restoreSeasonReturnFromGuard(candidates);
        if (guarded === 'waiting') {
            return current;
        }
        if (guarded) {
            return guarded;
        }
    }

    let target: RemoteTarget | null = null;
    if (current) {
        target = candidates.find(item => item.el === current!.el)
            || candidates.find(item => item.key === current!.key)
            || null;
    }
    if (!target) target = pickDefault(candidates);
    // 路由切换后，页面内容（海报/播放按钮）可能晚于侧栏加载；
    // 详情页（含剧集）优先等待主播放按钮出现，不要被先渲染出的海报卡片提前锁住焦点。
    if (pendingContentFocus && Date.now() < pendingContentFocusUntil && engaged && candidates.length > 0 && !candidates[0].overlay) {
        const preferred = pickDefault(candidates);
        const detail = isDetailPage();
        const preferredIsPrimary = !!preferred && isPrimaryPlayTarget(preferred);
        const targetIsPrimary = !!target && isPrimaryPlayTarget(target);
        const preferredIsSeasonReturnCard = !!preferred
            && detail
            && preferRememberedOnSeasonReturn
            && isSeasonEpisodeItem(preferred);
        if (preferred && (
            (preferredIsPrimary && !targetIsPrimary)
            || (preferredIsSeasonReturnCard && (!target || target.key !== preferred.key))
            || (!detail && isContentTarget(preferred) && (!target || !isContentTarget(target)))
        )) {
            target = preferred;
        }
        const settled = detail
            ? (preferredIsPrimary || preferredIsSeasonReturnCard)
            : (!!preferred && isContentTarget(preferred));
        if (settled) clearPendingContentFocus();
    } else if (pendingContentFocus && Date.now() >= pendingContentFocusUntil) {
        clearPendingContentFocus();
        if (!target) target = pickDefault(candidates);
    }
    if (!target) {
        current = null;
        clearRing();
        return null;
    }
    setCurrent(target);
    return target;
}

function isSeasonPage(): boolean {
    return location.pathname.startsWith('/v/tv/season/');
}

function isSeasonEpisodeRange(target: RemoteTarget): boolean {
    return !target.sidebar
        && !target.overlay
        && /^\d+\s*[-–—~]\s*\d+$/.test(collapseText(target.label));
}

function isSeasonEpisodeItem(target: RemoteTarget): boolean {
    const hasEpisodeLink = (target.el.getAttribute('href') || '').startsWith('/v/tv/episode/')
        || !!target.el.closest('a[href^="/v/tv/episode/"]')
        || !!target.el.querySelector('a[href^="/v/tv/episode/"]');
    return !target.sidebar
        && !target.overlay
        && hasEpisodeLink;
}

function seasonRangeFor(candidates: RemoteTarget[], target: RemoteTarget): RemoteTarget | null {
    const ranges = candidates.filter(isSeasonEpisodeRange);
    if (ranges.length === 0) return null;
    const active = ranges.find(range => Number.parseFloat(getComputedStyle(range.surface).fontWeight) >= 600);
    if (active) return active;
    const label = collapseText(target.label);
    const numberMatch = label.match(/^(\d+)$/) || label.match(/^第\s*(\d+)\s*集/);
    if (numberMatch) {
        const number = Number(numberMatch[1]);
        return ranges.find(range => {
            const match = collapseText(range.label).match(/^(\d+)\s*[-–—~]\s*(\d+)$/);
            return !!match && number >= Number(match[1]) && number <= Number(match[2]);
        }) || null;
    }
    return ranges[0];
}

const SEASON_SELECTOR_LABEL_RE = /^(?:第\s*\d+\s*季|特别篇|番外篇?|剧场版|OVA|SP|Season\s*\d+)$/i;

function isDetailMoreButton(target: RemoteTarget): boolean {
    if (target.sidebar || target.overlay) return false;
    if (target.surface.matches(CARD_SELECTOR) || target.surface.matches(CAST_CARD_SELECTOR)) return false;
    return /^(?:更多|展开|收起)$/.test(collapseText(target.label));
}

function findSeasonMoreButton(candidates: RemoteTarget[]): RemoteTarget | null {
    const primary = findPrimaryPlayTarget(candidates);
    const primaryTop = primary ? primary.surface.getBoundingClientRect().top : 0;
    return candidates.find(candidate => isDetailMoreButton(candidate)
        && candidate.surface.getBoundingClientRect().top >= primaryTop) || null;
}

function isSeasonSelectorButton(target: RemoteTarget, layoutToggle?: RemoteTarget | null): boolean {
    if (target.sidebar || target.overlay) return false;
    if (
        isPrimaryPlayTarget(target)
        || isSeasonEpisodeItem(target)
        || isSeasonEpisodeRange(target)
        || isSeasonLayoutToggle(target)
        || isDetailMoreButton(target)
    ) {
        return false;
    }
    if (!target.el.matches('button, [role="button"]')) return false;
    const rect = target.surface.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    if (layoutToggle && rowsOverlapVertically(rect, layoutToggle.surface.getBoundingClientRect())) {
        return true;
    }
    return SEASON_SELECTOR_LABEL_RE.test(collapseText(target.label));
}

function seasonFirstEpisode(candidates: RemoteTarget[]): RemoteTarget | null {
    const items = candidates
        .filter(isSeasonEpisodeItem)
        .map(item => ({ item, rect: item.surface.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width >= 2 && rect.height >= 2);
    if (items.length === 0) return null;
    const fullyVisible = items.filter(({ item, rect }) => {
        const scroller = getHorizontalScroller(item.surface);
        if (!scroller) return true;
        const sRect = scroller.getBoundingClientRect();
        return rect.left >= sRect.left - 24 && rect.right <= sRect.right + 24;
    });
    const visible = fullyVisible.length > 0
        ? fullyVisible
        : items.filter(({ item, rect }) => isHorizontallyVisibleInScroller(rect, getHorizontalScroller(item.surface)));
    const pool = visible.length > 0 ? visible : items;
    return pool.sort((a, b) => Math.abs(a.rect.top - b.rect.top) > 8
        ? a.rect.top - b.rect.top
        : a.rect.left - b.rect.left)[0]?.item || null;
}

function isSeasonLayoutToggle(target: RemoteTarget): boolean {
    return !target.sidebar
        && !target.overlay
        && !!target.el.closest('div[title^="切换为"]');
}

function findDetailHeaderBar(): HTMLElement | null {
    const backBtn = document.querySelector<HTMLElement>('button[aria-label="返回"]');
    if (!backBtn) return null;
    let node: HTMLElement | null = backBtn.parentElement;
    for (let i = 0; i < 4 && node && node !== document.body; i++, node = node.parentElement) {
        const rect = node.getBoundingClientRect();
        if (rect.height >= 40 && rect.height <= 120 && rect.width >= window.innerWidth * 0.4) {
            return node;
        }
    }
    return backBtn.parentElement;
}

function getHorizontalScroller(el: HTMLElement): HTMLElement | null {
    let node = el.parentElement;
    while (node && node !== document.body) {
        if (node.matches('.ms-container')) {
            const style = window.getComputedStyle(node);
            if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 4) {
                return node;
            }
        }
        node = node.parentElement;
    }
    return null;
}

function isHorizontallyVisibleInScroller(rect: DOMRect, scroller: HTMLElement | null): boolean {
    if (!scroller) return true;
    const sRect = scroller.getBoundingClientRect();
    return rect.right > sRect.left + 8 && rect.left < sRect.right - 8;
}

function rowsOverlapVertically(a: DOMRect, b: DOMRect): boolean {
    const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (overlap > 2) return true;
    const aCenter = a.top + a.height / 2;
    const bCenter = b.top + b.height / 2;
    return Math.abs(aCenter - bCenter) <= Math.max(a.height, b.height) * 0.55;
}

function pickNearestHorizontal(originX: number, pool: RemoteTarget[]): RemoteTarget | null {
    let best: RemoteTarget | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const item of pool) {
        const r = item.surface.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const dist = Math.abs(cx - originX);
        if (dist < bestDist) {
            bestDist = dist;
            best = item;
        }
    }
    return best;
}

function pickInDetailDirection(currentTarget: RemoteTarget, candidates: RemoteTarget[], direction: Direction): RemoteTarget | null {
    const origin = currentTarget.surface.getBoundingClientRect();
    const originX = origin.left + origin.width / 2;
    const originY = origin.top + origin.height / 2;
    const headerBar = findDetailHeaderBar();
    const isHeader = (t: RemoteTarget): boolean => !!headerBar && headerBar.contains(t.el);
    const originInHeader = isHeader(currentTarget);
    const originScroller = getHorizontalScroller(currentTarget.surface);

    // 侧栏按下右时进入右侧主内容区（优先同一水平行，否则最近可见非侧栏项）
    if (currentTarget.sidebar && direction === 'right') {
        const content = candidates.filter(c => !c.sidebar && !c.overlay && !isHeader(c)
            && isHorizontallyVisibleInScroller(c.surface.getBoundingClientRect(), getHorizontalScroller(c.surface)));
        const sameRow = content.filter(c => rowsOverlapVertically(origin, c.surface.getBoundingClientRect()));
        const pool = sameRow.length > 0 ? sameRow : content;
        return pool
            .sort((a, b) => {
                const ra = a.surface.getBoundingClientRect();
                const rb = b.surface.getBoundingClientRect();
                const dyA = Math.abs((ra.top + ra.height / 2) - originY);
                const dyB = Math.abs((rb.top + rb.height / 2) - originY);
                if (sameRow.length > 0) return ra.left - rb.left;
                return dyA - dyB || ra.left - rb.left;
            })[0] || null;
    }

    // 侧栏上下移动限制在侧栏内；在侧栏最左侧按 ← 保持在侧栏，避免跳进被侧栏遮住的水平滚动卡片。
    if (currentTarget.sidebar) {
        if (direction === 'left') return null;
        const sidebars = candidates.filter(c => c.sidebar && c.el !== currentTarget.el);
        const filtered = direction === 'up'
            ? sidebars.filter(c => c.surface.getBoundingClientRect().bottom <= origin.top + 4)
            : sidebars.filter(c => c.surface.getBoundingClientRect().top >= origin.bottom - 4);
        if (filtered.length === 0) return null;
        return filtered.sort((a, b) => {
            const ra = a.surface.getBoundingClientRect();
            const rb = b.surface.getBoundingClientRect();
            return direction === 'up' ? rb.bottom - ra.bottom : ra.top - rb.top;
        })[0] || null;
    }

    if (direction === 'left' || direction === 'right') {
        // 1. 水平滚动容器（剧集 / 演职人员）内左右移动：严格留在同一容器内（允许滚入视口外卡片）
        if (originScroller) {
            const inSameScroller = candidates.filter(c => c.el !== currentTarget.el
                && !c.sidebar && !c.overlay
                && originScroller.contains(c.surface));
            let best: RemoteTarget | null = null;
            let bestDist = Number.POSITIVE_INFINITY;
            for (const c of inSameScroller) {
                const r = c.surface.getBoundingClientRect();
                if (r.width < 2 || r.height < 2) continue;
                const cx = r.left + r.width / 2;
                const delta = direction === 'right' ? cx - originX : originX - cx;
                if (delta <= 1) continue;
                if (delta < bestDist) {
                    bestDist = delta;
                    best = c;
                }
            }
            if (best) return best;
            // 已到最左侧卡片时允许按 ← 进入左侧栏；最右侧卡片停住，不斜跳其他行
            if (direction === 'left') {
                const sidebars = candidates.filter(c => c.sidebar);
                return sidebars.sort((a, b) => {
                    const ra = a.surface.getBoundingClientRect();
                    const rb = b.surface.getBoundingClientRect();
                    return Math.abs((ra.top + ra.height / 2) - originY) - Math.abs((rb.top + rb.height / 2) - originY);
                })[0] || null;
            }
            return null;
        }

        // 2. 普通行（顶部栏、播放操作行、简介操作行等）：严格限制在垂直重叠的同一行内
        const sameRowPool = candidates.filter(c => {
            if (c.el === currentTarget.el || c.sidebar || c.overlay) return false;
            if (isHeader(c) !== originInHeader) return false;
            if (getHorizontalScroller(c.surface)) return false;
            const r = c.surface.getBoundingClientRect();
            return r.width >= 2 && r.height >= 2 && rowsOverlapVertically(origin, r);
        });
        let best: RemoteTarget | null = null;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const c of sameRowPool) {
            const r = c.surface.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const delta = direction === 'right' ? cx - originX : originX - cx;
            if (delta <= 1) continue;
            if (delta < bestDist) {
                bestDist = delta;
                best = c;
            }
        }
        if (best) return best;
        if (direction === 'left') {
            const sidebars = candidates.filter(c => c.sidebar);
            return sidebars.sort((a, b) => {
                const ra = a.surface.getBoundingClientRect();
                const rb = b.surface.getBoundingClientRect();
                return Math.abs((ra.top + ra.height / 2) - originY) - Math.abs((rb.top + rb.height / 2) - originY);
            })[0] || null;
        }
        return null;
    }

    // 上 / 下导航：按内容行分带，避免斜跳、跳过中间行，以及与固定顶栏「返回」死循环
    if (originInHeader) {
        if (direction === 'up') return null; // 顶栏继续按上保持在顶栏
        const headerBottom = headerBar ? headerBar.getBoundingClientRect().bottom : origin.bottom;
        const below = candidates.filter(c => {
            if (c.el === currentTarget.el || c.sidebar || c.overlay || isHeader(c)) return false;
            const r = c.surface.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return false;
            if (!isHorizontallyVisibleInScroller(r, getHorizontalScroller(c.surface))) return false;
            return r.top >= headerBottom - 4;
        });
        if (below.length === 0) return null;
        const anchor = below.reduce((best, c) =>
            c.surface.getBoundingClientRect().top < best.surface.getBoundingClientRect().top ? c : best);
        const anchorRect = anchor.surface.getBoundingClientRect();
        const nextRow = below.filter(c => rowsOverlapVertically(anchorRect, c.surface.getBoundingClientRect()));
        return pickNearestHorizontal(originX, nextRow);
    }

    const contentPool = candidates.filter(c => {
        if (c.el === currentTarget.el || c.sidebar || c.overlay || isHeader(c)) return false;
        const r = c.surface.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        if (originScroller && originScroller.contains(c.surface)) return false;
        return isHorizontallyVisibleInScroller(r, getHorizontalScroller(c.surface));
    });

    if (direction === 'up') {
        const above = contentPool.filter(c => c.surface.getBoundingClientRect().bottom <= origin.top + 4);
        if (above.length > 0) {
            // 优先回到离当前行最近的上方内容行（即使该行滚动到顶栏后方，setCurrent 会自动滚回视野）
            const anchor = above.reduce((best, c) =>
                c.surface.getBoundingClientRect().bottom > best.surface.getBoundingClientRect().bottom ? c : best);
            const anchorRect = anchor.surface.getBoundingClientRect();
            const prevRow = above.filter(c => rowsOverlapVertically(anchorRect, c.surface.getBoundingClientRect()));
            if (isDetailMoreButton(currentTarget)) {
                const primary = findPrimaryPlayTarget(prevRow);
                if (primary) return primary;
            }
            return pickNearestHorizontal(originX, prevRow);
        }
        const headers = candidates.filter(c => !c.overlay && isHeader(c));
        return pickNearestHorizontal(originX, headers);
    }

    const below = contentPool.filter(c => c.surface.getBoundingClientRect().top >= origin.bottom - 4);
    if (below.length > 0) {
        const anchor = below.reduce((best, c) =>
            c.surface.getBoundingClientRect().top < best.surface.getBoundingClientRect().top ? c : best);
        const anchorRect = anchor.surface.getBoundingClientRect();
        const nextRow = below.filter(c => rowsOverlapVertically(anchorRect, c.surface.getBoundingClientRect()));
        // 「更多 / 收起」靠右对齐，往下进入演职人员或季列表时应从左侧第一项开始，不要被最右侧 X 坐标拖到队尾。
        if (isDetailMoreButton(currentTarget)) {
            return [...nextRow].sort((a, b) =>
                a.surface.getBoundingClientRect().left - b.surface.getBoundingClientRect().left)[0] || null;
        }
        return pickNearestHorizontal(originX, nextRow);
    }
    return null;
}

function pickInDirection(currentTarget: RemoteTarget, candidates: RemoteTarget[], direction: Direction): RemoteTarget | null {
    const origin = currentTarget.surface.getBoundingClientRect();
    const originX = origin.left + origin.width / 2;
    const originY = origin.top + origin.height / 2;
    let best: RemoteTarget | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    if (isSeasonPage() && !candidates[0]?.overlay) {
        // 剧集季页的纵向分区顺序固定为：主播放操作行 → 简介「更多」（如有）→ 选季下拉 / 选集分段（如有）→ 选集列表。
        // 右侧的「切换为序号视图 / 切换为卡片视图」仅通过同行的 →（或无选季/分段时从「更多」/操作行最右按 →）进入，
        // 避免从「第 1 集」→「更多」按 ↓ 时被最右侧的视图切换按钮截胡。
        const primaryPlay = findPrimaryPlayTarget(candidates);
        const moreBtn = findSeasonMoreButton(candidates);
        const layoutToggle = candidates.find(isSeasonLayoutToggle) || null;
        const seasonSelector = candidates.find(candidate => isSeasonSelectorButton(candidate, layoutToggle)) || null;
        const ranges = candidates
            .filter(isSeasonEpisodeRange)
            .sort((a, b) => a.surface.getBoundingClientRect().left - b.surface.getBoundingClientRect().left);
        const activeRange = seasonRangeFor(candidates, currentTarget);
        const toolbarEntry = seasonSelector || activeRange;

        const isActionRow = isPrimaryPlayTarget(currentTarget) || (
            !!primaryPlay
            && !currentTarget.sidebar
            && !currentTarget.overlay
            && !isDetailMoreButton(currentTarget)
            && !isSeasonSelectorButton(currentTarget, layoutToggle)
            && !isSeasonEpisodeRange(currentTarget)
            && !isSeasonLayoutToggle(currentTarget)
            && !isSeasonEpisodeItem(currentTarget)
            && rowsOverlapVertically(origin, primaryPlay.surface.getBoundingClientRect())
        );

        if (isActionRow) {
            if (direction === 'down') {
                if (moreBtn) return moreBtn;
                if (toolbarEntry) return toolbarEntry;
                const firstEpisode = seasonFirstEpisode(candidates);
                if (firstEpisode) return firstEpisode;
            }
            if (direction === 'right' && !moreBtn && !toolbarEntry && layoutToggle) {
                const hasSameRowRight = candidates.some(candidate => candidate.el !== currentTarget.el
                    && !candidate.sidebar && !candidate.overlay
                    && !getHorizontalScroller(candidate.surface)
                    && rowsOverlapVertically(origin, candidate.surface.getBoundingClientRect())
                    && candidate.surface.getBoundingClientRect().left + candidate.surface.getBoundingClientRect().width / 2 > originX + 1);
                if (!hasSameRowRight) return layoutToggle;
            }
        }

        if (isDetailMoreButton(currentTarget)) {
            if (direction === 'down') {
                if (toolbarEntry) return toolbarEntry;
                const firstEpisode = seasonFirstEpisode(candidates);
                if (firstEpisode) return firstEpisode;
            }
            if (direction === 'up' && primaryPlay) return primaryPlay;
            if (direction === 'right' && layoutToggle) return layoutToggle;
        }

        if (isSeasonSelectorButton(currentTarget, layoutToggle)) {
            if (direction === 'down') {
                const firstEpisode = seasonFirstEpisode(candidates);
                if (firstEpisode) return firstEpisode;
            }
            if (direction === 'up') {
                if (moreBtn) return moreBtn;
                if (primaryPlay) return primaryPlay;
            }
            if (direction === 'right') {
                if (ranges.length > 0) return ranges[0];
                if (layoutToggle) return layoutToggle;
            }
        }

        if (isSeasonEpisodeRange(currentTarget)) {
            const index = ranges.findIndex(range => range.el === currentTarget.el);
            if (direction === 'down') {
                const firstEpisode = seasonFirstEpisode(candidates);
                if (firstEpisode) return firstEpisode;
            }
            if (direction === 'up') {
                if (moreBtn) return moreBtn;
                if (primaryPlay) return primaryPlay;
            }
            if (direction === 'right') {
                if (index >= 0 && index < ranges.length - 1) return ranges[index + 1];
                if (layoutToggle) return layoutToggle;
            }
            if (direction === 'left') {
                if (index > 0) return ranges[index - 1];
                if (seasonSelector) return seasonSelector;
            }
        }

        if (isSeasonLayoutToggle(currentTarget)) {
            if (direction === 'down') {
                const firstEpisode = seasonFirstEpisode(candidates);
                if (firstEpisode) return firstEpisode;
            }
            if (direction === 'left') {
                if (ranges.length > 0) return ranges[ranges.length - 1];
                if (seasonSelector) return seasonSelector;
                if (moreBtn) return moreBtn;
                if (primaryPlay) return primaryPlay;
            }
            if (direction === 'up') {
                if (moreBtn) return moreBtn;
                if (primaryPlay) return primaryPlay;
            }
        }

        if (direction === 'up' && isSeasonEpisodeItem(currentTarget)) {
            const hasEpisodeAbove = candidates.some(candidate => candidate !== currentTarget
                && isSeasonEpisodeItem(candidate)
                && candidate.surface.getBoundingClientRect().bottom <= origin.top + 1);
            if (!hasEpisodeAbove) {
                if (activeRange && seasonSelector) {
                    const selectorRect = seasonSelector.surface.getBoundingClientRect();
                    const rangeRect = activeRange.surface.getBoundingClientRect();
                    const selectorDist = Math.abs((selectorRect.left + selectorRect.width / 2) - originX);
                    const rangeDist = Math.abs((rangeRect.left + rangeRect.width / 2) - originX);
                    return selectorDist <= rangeDist ? seasonSelector : activeRange;
                }
                if (activeRange) return activeRange;
                if (seasonSelector) return seasonSelector;
                if (moreBtn) return moreBtn;
                if (primaryPlay) return primaryPlay;
            }
        }
    }

    // 详情页（电影 / 剧集季 / 单集）启用按行与水平滚动容器约束的走焦，避免斜跳、死循环和跳到视口外卡片。
    if (isDetailPage() && !candidates[0]?.overlay) {
        return pickInDetailDirection(currentTarget, candidates, direction);
    }

    // 首页「影视」这类分区标题位于海报行上方。只有最左侧海报能靠几何位置摸到标题，
    // 其余列会直接越过标题，跳到「继续观看」甚至顶部搜索按钮。在海报卡上按上时，
    // 先回到同一分区内、真正承载整行内容的标题按钮。
    if (direction === 'up' && currentTarget.surface.matches('.card-root')) {
        const section = currentTarget.surface.closest('div.relative');
        const heading = section
            ? candidates.find(candidate => candidate.el.matches(SECTION_LINK_SELECTOR)
                && section.contains(candidate.el)
                && candidate.surface.getBoundingClientRect().bottom <= origin.top + 1)
            : null;
        if (heading) return heading;
    }

    for (const candidate of candidates) {
        if (candidate.el === currentTarget.el) continue;
        const rect = candidate.surface.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        let primary = 0;
        let cross = 0;
        if (direction === 'left') {
            if (rect.right > origin.left + 1 && x >= originX) continue;
            primary = originX - x;
            cross = Math.abs(originY - y);
        } else if (direction === 'right') {
            if (rect.left < origin.right - 1 && x <= originX) continue;
            primary = x - originX;
            cross = Math.abs(originY - y);
        } else if (direction === 'up') {
            if (rect.bottom > origin.top + 1 && y >= originY) continue;
            primary = originY - y;
            cross = Math.abs(originX - x);
        } else {
            if (rect.top < origin.bottom - 1 && y <= originY) continue;
            primary = y - originY;
            cross = Math.abs(originX - x);
        }
        if (primary <= 1) continue;

        // 以视线方向的距离为主，并惩罚偏离轴线的距离，让方向键移动符合直觉。
        const score = primary + cross * 3.2;
        if (score < bestScore) {
            bestScore = score;
            best = candidate;
        }
    }
    return best;
}

function moveFocus(direction: Direction): void {
    clearSeasonReturnGuard();
    const hadCurrent = current !== null;
    const candidates = collectCandidates();
    if (!hadCurrent && isDetailPage() && !candidates[0]?.overlay) {
        // 首次进入详情页尚未落焦时，先确保落到主播放按钮，而不是被清除等待后误落到左侧栏。
        const initial = ensureCurrent(candidates);
        if (initial) return;
    }
    clearPendingContentFocus();
    const target = ensureCurrent(candidates);
    if (!target) return;
    const next = pickInDirection(target, candidates, direction);
    if (next) setCurrent(next);
}

function showHintOnce(): void {
    if (hintShown) return;
    hintShown = true;
    const hint = document.getElementById('fntv-remote-hint');
    if (!hint) return;
    hint.style.display = 'block';
    if (hintTimer !== null) window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => {
        hint.style.display = 'none';
        hintTimer = null;
    }, 4500);
}

function setHelpOpen(open: boolean): void {
    helpOpen = open;
    const help = document.getElementById('fntv-remote-help');
    if (help) help.style.display = open ? 'block' : 'none';
    if (open) {
        const hint = document.getElementById('fntv-remote-hint');
        if (hint) hint.style.display = 'none';
    } else {
        scheduleEnsure(30);
    }
}

function findCloseButton(roots: HTMLElement[]): HTMLElement | null {
    const closeWords = /^(关闭|取消|close|cancel|收起)$/i;
    for (const root of roots) {
        const controls = Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], a[aria-label], [class~="cursor-pointer"]'));
        for (const control of controls) {
            if (!isRendered(control) || control.closest('[data-fntv-remote-ui]')) continue;
            const aria = collapseText(control.getAttribute('aria-label'));
            const title = collapseText(control.getAttribute('title'));
            const text = collapseText(control.innerText);
            if (closeWords.test(aria) || closeWords.test(title) || closeWords.test(text)) return control;
            if (/close/i.test(control.className.toString())) return control;
        }
    }
    return null;
}

function findExpandedTrigger(): HTMLElement | null {
    // 添加日期 / 收藏时间 / 布局 使用 Semi Dropdown。菜单打开后再次点击
    // 原胶囊（实际监听 click 的文字叶子）可以收起；合成的 Escape 事件
    // 对这些下拉菜单无效，所以优先使用同一个触发按钮来关闭。
    const triggers = Array.from(document.querySelectorAll<HTMLElement>('[aria-haspopup="true"][aria-expanded="true"]'));
    for (const trigger of triggers) {
        if (!isRendered(trigger) || trigger.closest('[data-fntv-remote-ui]')) continue;
        const pill = trigger.matches(TOOLBAR_PILL_SELECTOR)
            ? trigger
            : trigger.querySelector<HTMLElement>(TOOLBAR_PILL_SELECTOR);
        if (pill) return toolbarClickTarget(pill);
    }
    return null;
}

function closeOverlay(roots: HTMLElement[]): void {
    current = null;
    clearRing();

    // 字幕弹层由 hover 打开，不是 Semi Dropdown，Escape 也关不掉；
    // 且弹层内的「关闭」（关闭字幕）选项会被 findCloseButton 误判为关闭弹窗按钮，必须最先处理。
    if (roots.some(root => root.matches(HOVER_POPOVER_SELECTOR))) {
        const trigger = (lastSubtitleTrigger && lastSubtitleTrigger.isConnected && isRendered(lastSubtitleTrigger))
            ? lastSubtitleTrigger
            : Array.from(document.querySelectorAll<HTMLElement>(SUBTITLE_TRIGGER_SELECTOR)).find(isRendered);
        lastSubtitleTrigger = null;
        if (trigger) {
            remoteActionAt = Date.now();
            trigger.dispatchEvent(new MouseEvent('mouseout', {
                bubbles: true,
                cancelable: true,
                relatedTarget: document.body,
            }));
            trigger.dispatchEvent(new MouseEvent('mouseleave', {
                bubbles: false,
                cancelable: true,
                relatedTarget: document.body,
            }));
            scheduleEnsure(180);
            return;
        }
    }

    // 页内展开的「筛选」面板没有关闭按钮或 aria-expanded，再次点击「筛选」胶囊即可收起。
    if (roots.some(isFilterPanel)) {
        const filterPill = Array.from(document.querySelectorAll<HTMLElement>(TOOLBAR_PILL_SELECTOR))
            .find(pill => isRendered(pill) && collapseText(pill.innerText).startsWith('筛选'));
        if (filterPill) {
            remoteActionAt = Date.now();
            toolbarClickTarget(filterPill).click();
            scheduleEnsure(180);
            return;
        }
    }

    const closeButton = findCloseButton(roots);
    if (closeButton) {
        remoteActionAt = Date.now();
        closeButton.click();
        scheduleEnsure(120);
        return;
    }

    const expandedTrigger = findExpandedTrigger();
    if (expandedTrigger) {
        remoteActionAt = Date.now();
        expandedTrigger.click();
        scheduleEnsure(180);
        return;
    }

    // 大多数 Semi UI 弹窗监听 Escape；派发一个键盘事件让应用自己关闭它。
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    ignoreProgrammaticEscape = true;
    try {
        target.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            keyCode: 27,
            which: 27,
            bubbles: true,
            cancelable: true,
        }));
    } finally {
        ignoreProgrammaticEscape = false;
    }
    window.setTimeout(() => {
        const remaining = getOverlayRoots();
        if (remaining.length === 0) return;
        const fallback = findCloseButton(remaining);
        if (fallback) {
            remoteActionAt = Date.now();
            fallback.click();
            return;
        }
        // Semi Select 等弹层不响应合成 Escape，但监听文档外部的 mousedown/click 来关闭；
        // 这里派发 mouse 事件（不会触发 window pointerdown 退出遥控器模式）。
        const init: MouseEventInit = {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: 4,
            clientY: 4,
        };
        document.body.dispatchEvent(new MouseEvent('mousedown', init));
        document.body.dispatchEvent(new MouseEvent('mouseup', init));
        document.body.dispatchEvent(new MouseEvent('click', init));
    }, 180);
    scheduleEnsure(260);
}

function handleBack(): void {
    clearSeasonReturnGuard();
    activatedSidebarPath = '';
    const roots = getOverlayRoots();
    if (roots.length > 0) {
        restoreOverlayTrigger = true;
        closeOverlay(roots);
        return;
    }
    if (location.pathname === '/v' || location.pathname === '/v/') return;

    const backButton = Array.from(document.querySelectorAll<HTMLElement>('button[aria-label="返回"]')).find(isRendered);
    remoteActionAt = Date.now();
    if (backButton) {
        backButton.click();
        return;
    }
    if (history.length > 1) history.back();
}

function handleHome(): void {
    clearSeasonReturnGuard();
    activatedSidebarPath = '';
    const roots = getOverlayRoots();
    if (roots.length > 0) {
        closeOverlay(roots);
        return;
    }
    if (location.pathname === '/v' || location.pathname === '/v/') {
        current = null;
        clearRing();
        lastFocusByPath.delete(pageKey());
        pendingContentFocus = true;
        pendingContentFocusUntil = Date.now() + 1500;
        ensureCurrent(collectCandidates());
        return;
    }
    const homeLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
        .find(link => link.getAttribute('href') === '/v' && isRendered(link));
    remoteActionAt = Date.now();
    if (homeLink) {
        homeLink.click();
    } else {
        location.assign('/v');
    }
}

function extractSubtitleRowLabel(row: HTMLElement): string {
    const ps = Array.from(row.querySelectorAll<HTMLElement>('p'));
    const primary = collapseText(ps[0]?.textContent).replace(/\s*-\s*默认\s*$/, '');
    if (!primary || primary === '关闭') return '关闭字幕';
    const subSpans = ps[1]
        ? Array.from(ps[1].querySelectorAll<HTMLElement>('span'))
            .map(span => collapseText(span.textContent))
            .filter(Boolean)
        : [];
    const customTitle = subSpans.length >= 2 ? subSpans.slice(1).join(' ') : '';
    if (customTitle) return customTitle;
    if (subSpans[0]) return `${primary} ${subSpans[0]}`;
    return primary.endsWith('字幕') ? primary : `${primary}字幕`;
}

function findSubtitlePopover(): HTMLElement | null {
    for (const pop of Array.from(document.querySelectorAll<HTMLElement>(HOVER_POPOVER_SELECTOR))) {
        if (pop.closest('[data-fntv-remote-ui]')) continue;
        const heading = collapseText(pop.querySelector('h3')?.textContent);
        if (heading === '字幕') return pop;
    }
    return null;
}

function syncSubtitleTriggerLabel(explicitLabel?: string): void {
    if (!isDetailPage()) return;
    const trigger = (lastSubtitleTrigger && lastSubtitleTrigger.isConnected && isRendered(lastSubtitleTrigger))
        ? lastSubtitleTrigger
        : Array.from(document.querySelectorAll<HTMLElement>(SUBTITLE_TRIGGER_SELECTOR)).find(isRendered);
    const span = trigger?.querySelector<HTMLElement>('span');
    if (!span) return;

    let label = explicitLabel || '';
    if (!label) {
        const pop = findSubtitlePopover();
        if (!pop) return;
        const activeRow = Array.from(pop.querySelectorAll<HTMLElement>('div.cursor-pointer')).find(row =>
            row.querySelector('p[class*="semi-color-primary"]'),
        );
        if (!activeRow) return;
        label = extractSubtitleRowLabel(activeRow);
    }

    if (!label) return;
    if (span.textContent !== label) {
        span.textContent = label;
    }
    span.title = label;
    span.style.maxWidth = '220px';
    span.style.overflow = 'hidden';
    span.style.textOverflow = 'ellipsis';
    span.style.whiteSpace = 'nowrap';
}

function clickPopoverItem(el: HTMLElement): void {
    // 详情页字幕 / 音轨弹层的外层 cursor:pointer 容器只绑了 hover 事件，真正的 React onClick
    // 在内层节点（如 div.flex.size-full.items-center）。由于 preload 开启了 contextIsolation，
    // 不能读取 main world 的 __reactProps；改为从该行的左侧文本区做命中点击，让事件自然冒泡
    // 穿过内层 onClick 与外层容器（同时避开右侧可能的删除图标）。
    const rect = el.getBoundingClientRect();
    if (rect.width >= 4 && rect.height >= 4) {
        const clientX = rect.left + Math.max(4, Math.min(rect.width * 0.35, 100));
        const clientY = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(clientX, clientY);
        if (hit && el.contains(hit)) {
            hit.dispatchEvent(new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                view: window,
                clientX,
                clientY,
            }));
            return;
        }
    }
    const inner = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : el;
    inner.click();
}

function activateTarget(target: RemoteTarget): void {
    if (!target.overlay && isSeasonPage() && isSeasonEpisodeItem(target)) {
        // 点击选集进入单集前刷新一次精确 scrollLeft，确保返回时原地恢复零滚动。
        saveSeasonEpisodeState(target);
    }
    clearSeasonReturnGuard();
    remoteActionAt = Date.now();
    activatedSidebarPath = target.sidebar ? pathFromHref(target.el.getAttribute('href')) : '';
    if (!target.overlay) {
        lastOverlayTrigger = target.el;
        restoreOverlayTrigger = false;
    }
    if (target.el.matches(SUBTITLE_TRIGGER_SELECTOR)) {
        lastSubtitleTrigger = target.el;
        // 字幕 / 音频弹层由父级的 onMouseEnter 打开；单纯的 click 不会触发它。
        target.el.dispatchEvent(new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            relatedTarget: document.body,
        }));
        target.el.dispatchEvent(new MouseEvent('mouseenter', {
            bubbles: false,
            cancelable: true,
            relatedTarget: document.body,
        }));
    } else if (
        target.overlay
        && target.el.closest(HOVER_POPOVER_SELECTOR)
        && !target.el.matches('button, a, [role="menuitem"], [role="option"]')
    ) {
        const pop = target.el.closest(HOVER_POPOVER_SELECTOR);
        const isSubtitlePopover = collapseText(pop?.querySelector('h3')?.textContent) === '字幕';
        const chosenLabel = isSubtitlePopover ? extractSubtitleRowLabel(target.surface) : '';
        clickPopoverItem(target.el);
        // 详情页字幕 / 音轨弹层选中某一项后不会自动收起；延迟一拍等 React 状态更新完成后自动关闭并把焦点还给触发器。
        window.setTimeout(() => {
            if (chosenLabel) syncSubtitleTriggerLabel(chosenLabel);
            const hoverRoots = getOverlayRoots().filter(root => root.matches(HOVER_POPOVER_SELECTOR));
            if (hoverRoots.length === 0) return;
            restoreOverlayTrigger = true;
            closeOverlay(hoverRoots);
        }, 120);
        return;
    } else if (isEditable(target.el)) {
        target.el.focus();
        target.el.click();
    } else {
        target.el.click();
    }
    // Semi Dropdown 用 portal 挂载并带过渡动画；它刚插入 DOM 时可能还没有可见尺寸，
    // MutationObserver 的首轮检查会错过「弹层打开」。动画稳定后再探测一次，
    // 让 Enter 打开菜单后焦点能自动进入第一项。
    for (const delay of [120, 320]) {
        window.setTimeout(() => {
            if (engaged && getOverlayRoots().length > 0) scheduleEnsure(0);
        }, delay);
    }
}

function mapKey(event: KeyboardEvent): RemoteCommand | null {
    switch (event.key) {
        case 'ArrowLeft': return 'left';
        case 'ArrowRight': return 'right';
        case 'ArrowUp': return 'up';
        case 'ArrowDown': return 'down';
        case 'Enter': return 'enter';
        case 'Backspace':
        case 'Escape':
        case 'BrowserBack':
        case 'GoBack': return 'back';
        case 'Home':
        case 'BrowserHome':
        case '`': return 'home'; // 小米遥控器 TV 键在 macOS 上对应反引号键，Windows 上为 BrowserHome
        case 'ContextMenu':
        case 'Apps':
        case 'BrowserSearch':
        case 'F5': return 'help'; // 语音键在 macOS 上为 F5，Windows 上可能为 BrowserSearch / F5；菜单键为 ContextMenu
        default:
            if (event.code === 'ContextMenu') return 'help';
            return null;
    }
}

function isModifierOnlyKey(key: string): boolean {
    return ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Dead'].includes(key);
}

function onKeyDown(event: KeyboardEvent): void {
    if (ignoreProgrammaticEscape || event.defaultPrevented || event.isComposing) return;
    if (helpOpen) {
        if (isModifierOnlyKey(event.key)) return;
        consume(event);
        if (!event.repeat) setHelpOpen(false);
        return;
    }
    const command = mapKey(event);
    if (!command) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    const overlayOpen = getOverlayRoots().length > 0;
    const editable = isEditable(document.activeElement);
    // 搜索框是页头内联控件：返回键关闭搜索，按下方向键则收起输入焦点进入搜索结果列表走焦。
    if (isSearchInput(document.activeElement)) {
        if (command === 'back') {
            consume(event);
            closeSearchInput();
            return;
        }
        if (command === 'down') {
            consume(event);
            const searchInput = document.activeElement as HTMLInputElement;
            const searchBottom = searchInput.getBoundingClientRect().bottom;
            searchInput.blur();
            engaged = true;
            showHintOnce();
            current = null;
            const candidates = collectCandidates();
            const below = candidates
                .filter(c => !c.sidebar && !isSearchInput(c.el) && c.surface.getBoundingClientRect().top >= searchBottom + 4)
                .sort((a, b) => {
                    const ra = a.surface.getBoundingClientRect();
                    const rb = b.surface.getBoundingClientRect();
                    return Math.abs(ra.top - rb.top) > 12 ? ra.top - rb.top : ra.left - rb.left;
                });
            if (below[0]) setCurrent(below[0]);
            else moveFocus('down');
            return;
        }
    }
    // 普通单行输入框（如修改密码）：按上/下或 Escape 退出文本编辑恢复遥控器走焦，左右/退格仍留给输入编辑。
    if (editable && document.activeElement instanceof HTMLInputElement && !isSearchInput(document.activeElement)) {
        if (event.key === 'Escape') {
            consume(event);
            document.activeElement.blur();
            engaged = true;
            scheduleEnsure(20);
            return;
        }
        if (command === 'up' || command === 'down') {
            consume(event);
            document.activeElement.blur();
            engaged = true;
            showHintOnce();
            moveFocus(command);
            return;
        }
    }
    // 在输入框里不抢方向键 / 回车；但在弹窗里按「返回」仍然关闭弹窗。
    if (editable && !(overlayOpen && command === 'back')) return;

    consume(event);
    if (event.repeat && command !== 'left' && command !== 'right' && command !== 'up' && command !== 'down') {
        return;
    }

    engaged = true;
    showHintOnce();

    switch (command) {
        case 'left':
        case 'right':
        case 'up':
        case 'down':
            moveFocus(command);
            break;
        case 'enter': {
            const target = ensureCurrent(collectCandidates());
            if (target) activateTarget(target);
            break;
        }
        case 'back':
            handleBack();
            break;
        case 'home':
            handleHome();
            break;
        case 'help':
            if (event.key === 'ContextMenu' || event.key === 'Apps' || event.code === 'ContextMenu') {
                remoteMenuKeyAt = Date.now();
            }
            setHelpOpen(true);
            break;
    }
}

function consume(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
}

function scheduleEnsure(delay = 60, reset = false): void {
    if (ensureTimer !== null) {
        if (!reset) return;
        window.clearTimeout(ensureTimer);
        ensureTimer = null;
    }
    ensureTimer = window.setTimeout(() => {
        ensureTimer = null;
        if (!engaged || helpOpen) return;
        if (handleRouteChangeIfNeeded()) return;
        const candidates = collectCandidates();
        const target = ensureCurrent(candidates);
        if (isActiveSeasonReturnGuard()) {
            // 返回季页恢复虚拟列表选集期间持续守卫，防止页面异步复位 scrollLeft 卸载或挤出目标卡片。
            scheduleEnsure(140);
        } else if (pendingContentFocus && Date.now() < pendingContentFocusUntil) {
            // 详情页主按钮可能通过样式/文本变化显现而非 childList 变更，持续短间隔复检直到就绪或超时。
            scheduleEnsure(100);
        } else if (!target && candidates.length === 0 && getOverlayRoots().length > 0) {
            // 弹窗内容可能异步挂载，稍后再试一次。
            scheduleEnsure(120);
        }
    }, delay);
}

function handleRouteChangeIfNeeded(): boolean {
    const path = pageKey();
    if (path === lastPath) return false;

    const returningFromEpisode = lastPath.startsWith('/v/tv/episode/')
        && path.startsWith('/v/tv/season/');
    preferRememberedOnSeasonReturn = returningFromEpisode;
    const savedSeasonState = returningFromEpisode ? lastSeasonStateByPath.get(path) : undefined;
    clearSeasonReturnGuard();
    seasonReturnGuard = savedSeasonState ? {
        ...savedSeasonState,
        path,
        until: Date.now() + 2600,
        revealDeadline: Date.now() + 950,
        lastRangeClickAt: 0,
        revealed: false,
    } : null;
    if (seasonReturnGuard) scheduleSeasonReturnRaf();
    const previous = current;
    const keepSidebarFocus = activatedSidebarPath === path
        && !!previous
        && previous.sidebar
        && pathFromHref(previous.el.getAttribute('href')) === path;
    activatedSidebarPath = '';
    const navigatedByRemote = Date.now() - remoteActionAt < 3000;
    lastPath = path;
    if (keepSidebarFocus) {
        // 侧栏 tab 是通过遥控器确认键切换的：保留当前 tab 的焦点和焦点框，
        // 不再等页面内容加载后把焦点自动移走。
        clearPendingContentFocus();
        if (navigatedByRemote) engaged = true;
        overlayWasOpen = getOverlayRoots().length > 0;
        scheduleEnsure(80, true);
        return true;
    }
    // 记录旧路由残留的主播放按钮，防止新详情页挂载前被旧按钮提前结束等待。
    captureStalePrimaryElements();
    current = null;
    clearRing();
    pendingContentFocus = true;
    pendingContentFocusUntil = Date.now() + (isDetailPage() ? 8000 : 3000);
    // 详情页的内容焦点在路由切换后自动落到播放按钮；这次不要抢先滚动，
    // 让页面按原本的滚动复位逻辑回到顶部。但从单集返回季页恢复选集卡片时必须允许滚入视野，
    // 否则第 7 集等右侧卡片会留在视口外并隐藏焦点框。
    skipNextFocusScroll = isDetailPage() && !preferRememberedOnSeasonReturn;
    if (navigatedByRemote) engaged = true;
    overlayWasOpen = getOverlayRoots().length > 0;
    scheduleEnsure(80, true);
    return true;
}

function onDocumentScroll(event: Event): void {
    // 返回季页恢复选集期间，飞牛网页自身的 React effect 会异步调用 scrollTo(0, 0) 或滚向最近观看集数。
    // 在 scroll 事件里、浏览器绘制下一帧前立即把 scrollLeft 锁回离开时的位置，避免画面来回跳动。
    if (
        engaged
        && isActiveSeasonReturnGuard()
        && seasonReturnGuard
        && seasonReturnGuard.scrollLeft !== null
        && isSeasonGuardRangeReady(seasonReturnGuard)
        && event.target instanceof HTMLElement
        && event.target.matches('.ms-container')
        && event.target.querySelector('a[href^="/v/tv/episode/"]')
    ) {
        if (lockSeasonReturnScroller(seasonReturnGuard, event.target, false)) {
            updateTabFocusRing();
        }
    }
    scheduleTabFocusRingUpdate();
}

function onDomMutation(): void {
    syncSubtitleTriggerLabel();
    if (handleRouteChangeIfNeeded()) return;

    if (engaged && isActiveSeasonReturnGuard() && seasonReturnGuard) {
        const scroller = findEpisodeScroller();
        if (scroller && !seasonReturnGuard.revealed && Date.now() < seasonReturnGuard.revealDeadline) {
            setSeasonReturnRestoring(scroller);
        }
        if (scroller && seasonReturnGuard.scrollLeft !== null && isSeasonGuardRangeReady(seasonReturnGuard)) {
            lockSeasonReturnScroller(seasonReturnGuard, scroller, true);
        }
        const needsImmediateRestore = !seasonReturnGuard.revealed
            || !current
            || !current.surface.isConnected
            || !current.surface.hasAttribute(FOCUS_ATTR)
            || !isSeasonGuardRangeReady(seasonReturnGuard);
        if (needsImmediateRestore) {
            restoreSeasonReturnFromGuard(collectCandidates());
        }
    }

    const overlayOpen = getOverlayRoots().length > 0;
    if (overlayOpen !== overlayWasOpen) {
        overlayWasOpen = overlayOpen;
        if (engaged) {
            if (!overlayOpen) {
                lastSubtitleTrigger = null;
                if (restoreOverlayTrigger && lastOverlayTrigger && lastOverlayTrigger.isConnected && isUsable(lastOverlayTrigger)) {
                    const candidates = collectCandidates();
                    const triggerTarget = candidates.find(item => item.el === lastOverlayTrigger);
                    restoreOverlayTrigger = false;
                    lastOverlayTrigger = null;
                    if (triggerTarget) {
                        setCurrent(triggerTarget);
                        return;
                    }
                }
                restoreOverlayTrigger = false;
                lastOverlayTrigger = null;
                // 在排序菜单里确认后，按钮文字可能改变（例如 添加日期 → 发行日期），
                // 旧记忆键会失效；此时列表也常会异步刷新。列表就绪后优先回到内容卡片，
                // 不要让焦点临时落到第一个侧栏链接上。
                pendingContentFocus = true;
                pendingContentFocusUntil = Date.now() + 1500;
            }
            scheduleEnsure(80);
        }
        return;
    }
    if (engaged && (
        !current
        || !current.surface.isConnected
        || !isRendered(current.surface)
        || isActiveSeasonReturnGuard()
        || (pendingContentFocus && Date.now() < pendingContentFocusUntil)
    )) {
        scheduleEnsure(80);
    }
}

function onPointerDown(): void {
    engaged = false;
    clearSeasonReturnGuard();
    activatedSidebarPath = '';
    clearRing();
}

function initRemoteNavigation(): void {
    if (initialized || !document.body) return;
    if ((process.platform !== 'darwin' && process.platform !== 'win32') || location.protocol === 'file:') return;
    initialized = true;
    logger.info('Initializing Xiaomi remote navigation plugin...');
    injectStyle();
    createUi();
    lastPath = pageKey();
    overlayWasOpen = getOverlayRoots().length > 0;

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('contextmenu', event => {
        // Windows 按遥控器菜单键（ContextMenu / VK_APPS）后可能仍触发浏览器原生右键菜单，这里拦截掉。
        if (helpOpen || Date.now() - remoteMenuKeyAt < 350) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('wheel', clearSeasonReturnGuard, { capture: true, passive: true });
    document.addEventListener('scroll', onDocumentScroll, true);
    window.addEventListener('resize', scheduleTabFocusRingUpdate);
    new MutationObserver(onDomMutation).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
    });
}

registerHook(HookType.OnReady, initRemoteNavigation);

export {};
