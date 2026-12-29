const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'resource', 'mpv-uosc');
const dstDir = path.join(root, 'third_party', 'fntv-mpv', 'portable_config', 'scripts', 'uosc');

function copyRecursive(from, to) {
    if (!fs.existsSync(from)) return;
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const srcPath = path.join(from, entry.name);
        const dstPath = path.join(to, entry.name);
        if (entry.isDirectory()) {
            copyRecursive(srcPath, dstPath);
        } else {
            fs.copyFileSync(srcPath, dstPath);
        }
    }
}

if (fs.existsSync(srcDir)) {
    copyRecursive(srcDir, dstDir);
    console.log(`Overlaid Xiaomi remote uosc patches into ${dstDir}`);
}
