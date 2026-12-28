import logger from '../core/logger';
import {
    findItemGuid,
    getPlayButtonConfig,
    getSelectedSourceIndex,
    findSemanticPlayButton,
    sendPlayEvent,
} from '../core/playback';

let initialized = false;
let pressedPlayButton: HTMLElement | null = null;
let handledPointerButton: HTMLElement | null = null;

function isCardPlayButton(button: HTMLElement): boolean {
    if (button.dataset.mpvDetailIntercepted === 'true') return false;

    const className = typeof button.className === 'string' ? button.className.toLowerCase() : '';
    if (className.includes('play-mask') || className.includes('playmask')) return true;

    return Boolean(button.closest('[class*="poster" i], [class*="card" i], a[href]'));
}

function findManagedPlayButton(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;

    const button = findSemanticPlayButton(target);
    if (!button) return null;
    if (button.dataset.mpvDetailIntercepted === 'true') return button;
    return isCardPlayButton(button) ? button : null;
}

function suppressNativePlayback(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
}

function playManagedButton(button: HTMLElement): void {
    const itemGuid = button.dataset.mpvDetailIntercepted === 'true'
        ? findItemGuid(null)
        : findItemGuid(button);
    if (!itemGuid) {
        logger.error('无法调用 MPV：未能识别播放项');
        return;
    }

    const sourceIndex = button.dataset.mpvDetailIntercepted === 'true'
        ? getSelectedSourceIndex()
        : 0;
    sendPlayEvent(itemGuid, sourceIndex);
}

function handlePointerDown(event: PointerEvent): void {
    const button = findManagedPlayButton(event.target);
    if (!button) return;

    pressedPlayButton = button;
    suppressNativePlayback(event);
}

function handlePointerUp(event: PointerEvent): void {
    const button = findManagedPlayButton(event.target);
    const shouldPlay = Boolean(button && button === pressedPlayButton);
    pressedPlayButton = null;
    if (!button) return;

    suppressNativePlayback(event);
    if (!shouldPlay) return;

    handledPointerButton = button;
    setTimeout(() => {
        if (handledPointerButton === button) handledPointerButton = null;
    }, 0);
    playManagedButton(button);
}

function handleClick(event: MouseEvent): void {
    if (handleContinueMenuClick(event)) return;

    const button = findManagedPlayButton(event.target);
    if (!button) return;

    suppressNativePlayback(event);
    if (handledPointerButton === button) {
        handledPointerButton = null;
        return;
    }

    playManagedButton(button);
}

function handleContinueMenuClick(event: MouseEvent): boolean {
    if (!(event.target instanceof Element)) return false;

    const menuItem = event.target.closest<HTMLElement>('.semi-dropdown-item[role="menuitem"]');
    if (!menuItem) return false;

    const label = (menuItem.textContent || '').replace(/\s+/g, '');
    if (label !== '继续播放' && label !== '从头开始播放') return false;

    const menuId = menuItem.closest<HTMLElement>('.semi-dropdown-wrapper')?.id;
    if (!menuId) return false;
    const trigger = document.querySelector<HTMLElement>(
        `[aria-haspopup="true"][aria-describedby="${CSS.escape(menuId)}"]`
    );
    if (!trigger || !trigger.closest('.continue-card-root')) return false;

    const itemGuid = findItemGuid(trigger);
    if (!itemGuid) return false;

    suppressNativePlayback(event);
    sendPlayEvent(itemGuid, 0, label === '从头开始播放');

    // 阻止原生菜单点击后，模拟一次页面空白处的点击来收起菜单。
    // 只调用 trigger.click() 不会关闭这个 Semi Dropdown。
    setTimeout(() => {
        if (!trigger.isConnected || trigger.getAttribute('aria-expanded') !== 'true') return;
        const init: MouseEventInit = {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: 700,
            clientY: 60,
        };
        const pointerInit: PointerEventInit = {
            ...init,
            pointerId: 1,
            pointerType: 'mouse',
            button: 0,
        };
        document.body.dispatchEvent(new PointerEvent('pointerdown', pointerInit));
        document.body.dispatchEvent(new MouseEvent('mousedown', init));
        document.body.dispatchEvent(new PointerEvent('pointerup', pointerInit));
        document.body.dispatchEvent(new MouseEvent('mouseup', init));
        document.body.dispatchEvent(new MouseEvent('click', init));
    }, 0);
    return true;
}

async function setupDelegatedPlayHandler(): Promise<void> {
    if (initialized) return;

    const config = await getPlayButtonConfig();
    if (!config.hideOriginalPlayButton) return;

    initialized = true;
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointerup', handlePointerUp, true);
    document.addEventListener('pointercancel', () => {
        pressedPlayButton = null;
    }, true);
    document.addEventListener('click', handleClick, true);
}

// 只有用户明确启用时才由 MPV 接管；读取失败时保留原生播放。
setupDelegatedPlayHandler().catch((error: unknown) => {
    logger.error('初始化 MPV 播放接管失败:', error);
});

export {};
