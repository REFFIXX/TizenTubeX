'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execSync, exec } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const modsDir = path.join(rootDir, 'mods');
const dialServiceDir = path.join(rootDir, 'service');
const standaloneDir = path.join(rootDir, 'standalone');
const standaloneServiceDir = path.join(standaloneDir, 'service');
const standaloneDistDir = path.join(standaloneServiceDir, 'dist');
const starterDir = path.join(standaloneDir, 'starter');
const starterDistDir = path.join(starterDir, 'service', 'dist');
const releaseDir = path.join(rootDir, 'release');

function run(cmd, cwd) {
    console.log(`\n> [${path.relative(rootDir, cwd) || '.'}] ${cmd}`);
    execSync(cmd, { cwd, stdio: 'inherit' });
}

function runAsync(cmd, cwd) {
    const label = `[${path.relative(rootDir, cwd) || '.'}] ${cmd}`;
    return new Promise((resolve, reject) => {
        exec(cmd, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
            console.log(`\n> ${label}\n${stdout}${stderr}`);
            if (err) reject(new Error(`${label} failed with exit code ${err.code}`));
            else resolve();
        });
    });
}

function ensureInstalled(dir) {
    if (!fs.existsSync(path.join(dir, 'node_modules'))) {
        run('npm install --no-audit --no-fund', dir);
    }
}

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function collectFiles(dir, baseDir) {
    const entries = [];
    const items = fs.readdirSync(dir).sort();
    for (const item of items) {
        const fullPath = path.join(dir, item);
        const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');

        if (
            relPath === 'service/node_modules' ||
            relPath.startsWith('service/node_modules/') ||
            relPath === 'service/transpiled' ||
            relPath.startsWith('service/transpiled/') ||
            relPath === 'starter' ||
            relPath.startsWith('starter/') ||
            relPath === 'release' ||
            relPath.startsWith('release/') ||
            relPath.endsWith('.wgt') ||
            relPath.endsWith('.bak')
        ) {
            continue;
        }

        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
            entries.push(...collectFiles(fullPath, baseDir));
        } else if (stat.isFile()) {
            entries.push({ fullPath, relPath });
        }
    }
    return entries;
}

function createZipArchive(sourceDir, outFile) {
    const files = collectFiles(sourceDir, sourceDir);
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F);

    for (const file of files) {
        const raw = fs.readFileSync(file.fullPath);
        const compressed = zlib.deflateRawSync(raw, { level: 9 });
        const useDeflate = compressed.length < raw.length;
        const payload = useDeflate ? compressed : raw;
        const method = useDeflate ? 8 : 0;
        const crc = crc32(raw);
        const nameBuf = Buffer.from(file.relPath, 'utf8');

        const localHeader = Buffer.alloc(30 + nameBuf.length);
        localHeader.writeUInt32LE(0x04034B50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0x0800, 6);
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(dosTime, 10);
        localHeader.writeUInt16LE(dosDate, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(payload.length, 18);
        localHeader.writeUInt32LE(raw.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);
        nameBuf.copy(localHeader, 30);

        localParts.push(localHeader, payload);

        const centralHeader = Buffer.alloc(46 + nameBuf.length);
        centralHeader.writeUInt32LE(0x02014B50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(dosTime, 12);
        centralHeader.writeUInt16LE(dosDate, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(payload.length, 20);
        centralHeader.writeUInt32LE(raw.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(offset, 42);
        nameBuf.copy(centralHeader, 46);

        centralParts.push(centralHeader);
        offset += localHeader.length + payload.length;
    }

    const centralDir = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, Buffer.concat([...localParts, centralDir, eocd]));
    return files.length;
}

async function main() {
    const noPack = process.argv.includes('--no-pack');

    console.log('=== Building TizenTubeX ===');
    [modsDir, dialServiceDir, standaloneServiceDir].forEach(ensureInstalled);

    // The three bundles do not read each other's output
    await Promise.all([
        runAsync('npm run build', modsDir),
        runAsync('npx rollup -c rollup.config.js', dialServiceDir),
        runAsync('npm run build', standaloneServiceDir)
    ]);

    fs.mkdirSync(standaloneDistDir, { recursive: true });
    fs.copyFileSync(path.join(rootDir, 'dist/userScript.js'), path.join(standaloneDistDir, 'userScript.js'));
    fs.copyFileSync(path.join(rootDir, 'dist/service.js'), path.join(standaloneDistDir, 'dial-service.js'));

    // Prepare starter package files
    fs.mkdirSync(starterDistDir, { recursive: true });
    fs.copyFileSync(path.join(standaloneDistDir, 'index.js'), path.join(starterDistDir, 'index.js'));
    fs.copyFileSync(path.join(standaloneDistDir, 'userScript.js'), path.join(starterDistDir, 'userScript.js'));
    fs.copyFileSync(path.join(standaloneDistDir, 'dial-service.js'), path.join(starterDistDir, 'dial-service.js'));
    fs.copyFileSync(path.join(standaloneDir, 'icon.png'), path.join(starterDir, 'icon.png'));

    if (!noPack) {
        const outWgt = path.join(releaseDir, 'TizenTubeXCobalt.wgt');
        const count = createZipArchive(standaloneDir, outWgt);
        const sizeMb = (fs.statSync(outWgt).size / (1024 * 1024)).toFixed(2);
        console.log(`\nPackaged ${count} files -> ${outWgt} (${sizeMb} MB)`);

        const pkgVersion = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version || '';
        const aliasArg = process.argv.find(a => a.startsWith('--alias='));
        const aliasName = aliasArg
            ? aliasArg.slice('--alias='.length)
            : (pkgVersion.includes('-') ? 'latestbeta.wgt' : 'latest.wgt');
        const outAlias = path.join(releaseDir, aliasName);
        fs.copyFileSync(outWgt, outAlias);
        console.log(`Aliased ${path.basename(outWgt)} -> ${outAlias} (${sizeMb} MB)`);

        const outStarterWgt = path.join(releaseDir, 'TizenTubeXStarter.wgt');
        const starterCount = createZipArchive(starterDir, outStarterWgt);
        const starterSizeMb = (fs.statSync(outStarterWgt).size / (1024 * 1024)).toFixed(2);
        console.log(`Packaged ${starterCount} files -> ${outStarterWgt} (${starterSizeMb} MB)`);
    }
}

main().catch(err => {
    console.error(err.message);
    process.exit(1);
});
