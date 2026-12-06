// The TizenBrew-way of TizenTubeX. Uses CDP and SDB to inject the local userscript.

const adbhost = require('adbhost');
const CDP = require('chrome-remote-interface');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

var isConnecting = false;
function checkIsTizen3() {
    try {
        if (typeof tizen !== 'undefined' && tizen.systeminfo && typeof tizen.systeminfo.getCapability === 'function') {
            const ver = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version');
            return typeof ver === 'string' && ver.startsWith('3.0');
        }
    } catch (_) { }
    return false;
}

function loadLocalUserScript() {
    const candidates = [
        path.join(__dirname, 'userScript.js'),
        path.join(__dirname, 'service/dist/userScript.js'),
        path.join(process.cwd(), 'service/dist/userScript.js'),
        path.join(__dirname, '../userScript.js'),
        path.join(__dirname, '../../dist/userScript.js'),
        path.join(__dirname, '../../../../dist/userScript.js')
    ];

    for (let i = 0; i < candidates.length; i++) {
        try {
            if (fs.existsSync(candidates[i])) {
                return fs.readFileSync(candidates[i], 'utf8');
            }
        } catch (_) { }
    }
    return '';
}

function connectToDebugger(host, port, args, attempts = 0) {
    fetch(`http://${host}:${port}`).then(_ => {
        CDP({ host, port, local: true }, client => {
            isConnecting = false;
            client.on('error', () => { isConnecting = false; });
            client.Runtime.enable();
            client.Page.enable();

            const modFile = loadLocalUserScript();

            client.on('Runtime.executionContextCreated', m => {
                if (modFile) {
                    client.Runtime.evaluate({ expression: modFile, contextId: m.context.id });
                } else {
                    client.Runtime.evaluate({ expression: 'alert("TizenTubeX: local userScript.js bundle not found.")', contextId: m.context.id });
                }
            });

            client.Page.navigate({ url: `https://youtube.com/tv?additionalDataUrl=http%3A%2F%2Flocalhost%3A8195%2Fdial%2Fapps%2FYouTube${args ? `&${args}` : ''}` });

            client.Page.setBypassCSP({ enabled: true });
        }).on('error', () => {
            isConnecting = false;
        });
    }).catch(() => {
        if (attempts >= 50) {
            isConnecting = false;
            return;
        }
        return setTimeout(() => connectToDebugger(host, port, args, attempts + 1), 100);
    });
}

function canConnectToDaemon() {
    return fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
        .then(json => {
            return { canConnectToDaemon: (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1', ip: json.device.ip, isConnecting };
        }).catch(() => {
            return { canConnectToDaemon: false, ip: null, isConnecting };
        });
}

function startDebugger(args) {
    return canConnectToDaemon().then(res => {
        if (!res.canConnectToDaemon) return false;
        const client = adbhost.createConnection({ host: '127.0.0.1', port: 26101 });
        client._stream.on('error', () => { isConnecting = false; });

        client._stream.on('connect', () => {
            try {
                const packageId = tizen.application.getAppInfo().packageId;
                isConnecting = true;
                let handled = false;
                const shellCmd = client.createStream(`shell:0 debug ${packageId}.TizenTubeX${checkIsTizen3() ? ' 0' : ''}`);
                shellCmd.on('error', () => { isConnecting = false; });
                shellCmd.on('data', (data) => {
                    if (handled) return;
                    const dataString = data.toString();
                    if (dataString.includes('debug')) {
                        const match = dataString.match(/:\s*(\d+)/);
                        const port = match ? Number(match[1]) : NaN;
                        if (isFinite(port) && port > 0) {
                            handled = true;
                            connectToDebugger(res.ip, port, args);
                        } else {
                            isConnecting = false;
                        }
                        setTimeout(() => { try { client._stream.end(); } catch (_) { } }, 1000);
                    }
                });
            } catch (_) {
                isConnecting = false;
            }
        });

        return true;
    });
}

module.exports = {
    startDebugger,
    canConnectToDaemon
};
