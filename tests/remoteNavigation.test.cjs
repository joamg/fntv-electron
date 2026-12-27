const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('remote navigation is restricted to darwin and skips local login pages', () => {
    const code = fs.readFileSync(
        path.join(root, 'dest', 'preload', 'plugins', 'remoteNavigation.js'),
        'utf8',
    );
    assert.match(code, /process\.platform\s*!==\s*['"]darwin['"]/);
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
    assert.match(code, /function moveFocus\(direction\)[\s\S]{0,120}pendingContentFocus\s*=\s*false/);
});
