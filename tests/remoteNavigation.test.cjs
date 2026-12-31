const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('remote navigation runs on darwin and win32 and skips local login pages', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /process\.platform\s*!==\s*['"]darwin['"]\s*&&\s*process\.platform\s*!==\s*['"]win32['"]/);
    assert.match(code, /location\.protocol\s*===\s*['"]file:['"]/);
});

test('help overlay closes on any non-modifier key and ignores toast containers', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /isModifierOnlyKey/);
    assert.match(code, /if\s*\(helpOpen\)\s*\{[\s\S]{0,160}isModifierOnlyKey/);
    assert.match(code, /\.semi-toast-wrapper,\s*\.semi-notification-list/);
    assert.match(code, /requestAnimationFrame/);
});

test('mpv remote script uses unique temp path, cleans up, and guards duplicate exit', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'modules', 'players', 'impl', 'mpv.js'),
        'utf8',
    );
    assert.match(code, /fntv-mpv-remote-ok-\$\{process\.pid\}-\$\{Date\.now\(\)\}\.lua/);
    assert.match(code, /cleanupRemoteScript\(\)/);
    assert.match(code, /if\s*\(this\.hasExited\)\s*return;/);
    assert.match(code, /user-data\/uosc\/menu\/type/);
    assert.match(code, /user-data\/uosc\/remote-focus\/active/);
    assert.match(code, /key = 'MENU', name = 'fntv-remote-menu'/);
    assert.match(code, /key = '0x10', name = 'fntv-remote-menu-0x10'/);
    assert.match(code, /add_forced_key_binding\('F5',\s*'fntv-remote-toggle-ui'/);
    assert.match(code, /remote-focus-show/);
    assert.match(code, /remote-focus-hide/);
    assert.match(code, /remote-focus-move/);
    assert.match(code, /remote-focus-activate/);
    assert.match(code, /remote-focus-back/);
    assert.doesNotMatch(code, /table\.concat\(\{[\s\S]*?\},\s*'\r?\n'\)/);

    const Module = require('node:module');
    const origLoad = Module._load;
    let remoteScript;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') {
            return { app: { isPackaged: false, getPath: () => '/tmp', getAppPath: () => '/tmp' } };
        }
        return origLoad.apply(this, arguments);
    };
    try {
        const modPath = path.join(root, 'dest', 'modules', 'players', 'impl', 'mpv.js');
        delete require.cache[require.resolve(modPath)];
        remoteScript = require(modPath).REMOTE_CONTROL_SCRIPT;
    } finally {
        Module._load = origLoad;
    }
    assert.equal(typeof remoteScript, 'string');
    assert.match(remoteScript, /key = 'ENTER', name = 'fntv-remote-ok'/);
    assert.match(remoteScript, /key = '0x10', name = 'fntv-remote-menu-0x10'/);
    assert.match(remoteScript, /remote-focus-show/);
    assert.match(remoteScript, /remote-focus-move/);
    assert.match(remoteScript, /remote-focus-activate/);
    assert.doesNotMatch(remoteScript, /script-binding',\s*'uosc\/menu'/);
    for (const [idx, line] of remoteScript.split(/\r?\n/).entries()) {
        const stripped = line.replace(/--.*$/, '').replace(/\\'/g, '');
        const quoteCount = (stripped.match(/'/g) || []).length;
        assert.equal(quoteCount % 2, 0, `Lua line ${idx + 1} has an unterminated single-quoted string: ${line}`);
    }
});

test('media plugin skips refocusing main window during app quit or without windows', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'main', 'handlers', 'plugins', 'media.js'),
        'utf8',
    );
    assert.match(code, /isQuitting\s*=\s*true/);
    assert.match(code, /if\s*\(isQuitting\s*\|\|\s*(?:\w+\.)?BrowserWindow\.getAllWindows\(\)\.length\s*===\s*0\)\s*return;/);
});

test('update checker defaults to the fork repository owner', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'modules', 'updater', 'updateChecker.js'),
        'utf8',
    );
    assert.match(code, /constructor\(owner\s*=\s*'joamg',\s*repo\s*=\s*'fntv-electron'/);
    assert.match(code, /function getInstance\(owner\s*=\s*'joamg',\s*repo\s*=\s*'fntv-electron'/);
});

test('detail pages wait for and prioritize series play / first-episode buttons over posters', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function isDetailPage\(\)/);
    assert.match(code, /function findPrimaryPlayTarget\(/);
    assert.match(code, /PRIMARY_PLAY_LABEL_RE/);
    assert.match(code, /FIRST_EPISODE_LABEL_RE/);
    assert.match(code, /function moveFocus\(direction\)[\s\S]{0,420}clearPendingContentFocus\(\)/);
});

test('detail route transitions ignore stale primary buttons, avoid sidebar fallback while loading, and re-poll until settled', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function captureStalePrimaryElements\(\)/);
    assert.match(code, /function isStalePrimaryElement\(/);
    assert.match(code, /if\s*\(isDetailPage\(\)\s*&&\s*pendingContentFocus\s*&&\s*Date\.now\(\)\s*<\s*pendingContentFocusUntil\)\s*\{\s*return null;\s*\}/);
    assert.match(code, /if\s*\(pendingContentFocus\s*&&\s*Date\.now\(\)\s*<\s*pendingContentFocusUntil\)\s*\{[\s\S]{0,160}scheduleEnsure\(100\)/);
    assert.match(code, /scheduleEnsure\(80,\s*true\)/);
});

test('sidebar link detection excludes w-[260px] episode cards', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function isSidebarLink\(el\)[\s\S]{0,300}w-\[260px\]"\]\[class~="h-full"/);
    assert.match(code, /function isSidebarLink\(el\)[\s\S]{0,360}querySelector\('a\[href="\/v"\]'\)/);
});

test('detail hover popover items dispatch bubbling click on inner hit element and close popover', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function clickPopoverItem\(el\)/);
    assert.match(code, /document\.elementFromPoint\(clientX,\s*clientY\)/);
    assert.match(code, /target\.el\.closest\(HOVER_POPOVER_SELECTOR\)/);
    assert.match(code, /getOverlayRoots\(\)\.filter\(root\s*=>\s*root\.matches\(HOVER_POPOVER_SELECTOR\)\)/);
    assert.match(code, /closeOverlay\(hoverRoots\)/);
    const fnStart = code.indexOf('function closeOverlay(roots)');
    assert.ok(fnStart >= 0);
    const fnBody = code.slice(fnStart, fnStart + 1800);
    const hoverIdx = fnBody.indexOf('HOVER_POPOVER_SELECTOR');
    const closeBtnIdx = fnBody.indexOf('findCloseButton(roots)');
    assert.ok(hoverIdx >= 0 && closeBtnIdx > hoverIdx, 'HOVER_POPOVER_SELECTOR must run before findCloseButton(roots)');
});

test('detail subtitle trigger displays the selected subtitle title instead of generic language label', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function extractSubtitleRowLabel\(row\)/);
    assert.match(code, /function syncSubtitleTriggerLabel\(explicitLabel\)/);
    assert.match(code, /semi-color-primary/);
    assert.match(code, /function onDomMutation\(\)\s*\{\s*syncSubtitleTriggerLabel\(\);/);
});

test('detail page directional navigation scopes horizontal rows, carousels, header bar, and initial focus', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function pickInDetailDirection\(/);
    assert.match(code, /function findDetailHeaderBar\(/);
    assert.match(code, /function getHorizontalScroller\(/);
    assert.match(code, /function isHorizontallyVisibleInScroller\(/);
    assert.match(code, /function rowsOverlapVertically\(/);
    assert.match(code, /if \(!hadCurrent && isDetailPage\(\)/);
});

test('filter panels, toolbar pills, inputs, static audio labels, carousel arrows, and semi-select close behave cleanly', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function isFilterPanel\(el\)/);
    assert.match(code, /el\.querySelector\(FILTER_OPTION_SELECTOR\)\s*!==\s*null/);
    assert.match(code, /if\s*\(roots\.some\(isFilterPanel\)\)/);
    assert.match(code, /seenSurfaces\.has\(surface\)/);
    assert.match(code, /if\s*\(el\.matches\(TOOLBAR_PILL_SELECTOR\)\)\s*continue;/);
    assert.match(code, /CAROUSEL_ARROW_SELECTOR/);
    assert.match(code, /AUDIO_LABEL_SELECTOR\s*=\s*['"][^'"]*cursor-pointer['"]/);
    assert.match(code, /TEXT_INPUT_SELECTOR/);
    assert.match(code, /else if\s*\(isEditable\(target\.el\)\)/);
    assert.match(code, /document\.body\.dispatchEvent\(new MouseEvent\('mousedown'/);
    assert.match(code, /STATIC_POS_ATTR/);
    assert.match(code, /if\s*\(focusedSurface\.hasAttribute\(STATIC_POS_ATTR\)\)\s*\{\s*focusedSurface\.removeAttribute\(STATIC_POS_ATTR\);\s*\}/);
    assert.match(code, /computed\.position\s*===\s*['"]static['"]/);
    assert.match(code, /if\s*\(candidates\[0\]\.overlay\)\s*\{[\s\S]{0,260}ra\.top\s*-\s*rb\.top/);
});

test('returning from an episode page to season page restores exact scroll position without visible bounce', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /skipNextFocusScroll\s*=\s*isDetailPage\(\)\s*&&\s*!preferRememberedOnSeasonReturn/);
    assert.match(code, /const episodesMounted\s*=\s*candidates\.some\(isSeasonEpisodeItem\)/);
    assert.match(code, /lastSeasonStateByPath/);
    assert.match(code, /function saveSeasonEpisodeState\(/);
    assert.match(code, /function lockSeasonReturnScroller\(/);
    assert.match(code, /function setSeasonReturnRestoring\(/);
    assert.match(code, /function scheduleSeasonReturnRaf\(/);
    assert.match(code, /RESTORING_ATTR/);
    assert.match(code, /function onDocumentScroll\(/);
    assert.match(code, /function restoreSeasonReturnFromGuard\(/);
    assert.match(code, /scroller\.scrollLeft\s*=\s*targetLeft/);
    assert.match(code, /scroller\.dispatchEvent\(new Event\('scroll'\)\)/);
    assert.match(code, /behavior:\s*['"]instant['"]/);
    assert.match(code, /addEventListener\('wheel'/);
});

test('windows remote support excludes custom titlebar buttons, suppresses native context menu, and binds MPV BACK/SEARCH', () => {
    const navCode = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(navCode, /root\.closest\('\[data-fntv-remote-ui\]'\)\s*\|\|\s*root\.closest\('#custom-titlebar'\)/);
    assert.match(navCode, /el\.closest\('\[data-fntv-remote-ui\]'\)\s*\|\|\s*el\.closest\('#custom-titlebar'\)/);
    assert.match(navCode, /case 'GoBack':/);
    assert.match(navCode, /case 'BrowserSearch':/);
    assert.match(navCode, /addEventListener\('contextmenu'/);
    assert.doesNotMatch(navCode, /音量键由 macOS 系统处理/);
    assert.match(navCode, /增大 \/ 减小音量/);
    assert.doesNotMatch(navCode, /减小 \/ 增大音量/);
    assert.match(navCode, /操作栏展开时（MPV）/);
    assert.doesNotMatch(navCode, /菜单 \/ 语音/);

    const mpvCode = fs.readFileSync(
        path.join(root, 'dest', 'modules', 'players', 'impl', 'mpv.js'),
        'utf8',
    );
    assert.match(mpvCode, /key = 'BACK', name = 'fntv-remote-back'/);
    assert.match(mpvCode, /key = 'BACK', name = 'fntv-remote-bar-back'/);
    assert.match(mpvCode, /key = 'SEARCH', name = 'fntv-remote-search'/);
    assert.match(mpvCode, /BACK script-message-to uosc close-menu/);
    assert.match(mpvCode, /process\.platform === 'darwin' \|\| process\.platform === 'win32'/);

    const mediaCode = fs.readFileSync(
        path.join(root, 'dest', 'main', 'handlers', 'plugins', 'media.js'),
        'utf8',
    );
    assert.match(mediaCode, /if \(process\.platform === 'win32'\)\s*mainWindow\.moveTop\(\);/);
});

test('season and detail downward navigation routes from More to season selector / range / visible episodes instead of right-edge view toggle', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /function isDetailMoreButton\(/);
    assert.match(code, /function findSeasonMoreButton\(/);
    assert.match(code, /function isSeasonSelectorButton\(/);
    assert.match(code, /const toolbarEntry\s*=\s*seasonSelector\s*\|\|\s*activeRange/);
    assert.match(code, /if\s*\(isDetailMoreButton\(currentTarget\)\)\s*\{[\s\S]{0,220}if\s*\(toolbarEntry\)\s*return toolbarEntry;[\s\S]{0,120}seasonFirstEpisode\(candidates\)/);
    assert.match(code, /if\s*\(isDetailMoreButton\(currentTarget\)\)\s*\{[\s\S]{0,200}nextRow[\s\S]{0,120}getBoundingClientRect\(\)\.left/);
    assert.match(code, /const fullyVisible\s*=\s*items\.filter\(/);
});
