"use strict";

// TizenTubeX Standalone service

const express = require('express');
const app = express();
const PORT = 8210;
const fetch = require('node-fetch');
const cobaltSetup = require('./utils/cobaltSetup.js');
const startServer = require('./utils/cobaltProxyServer.js');
const URL = require('url');
const fs = require('fs');
const path = require('path');
const injector = require('./utils/injector.js');
const adRules = require('./utils/adRules.js');

const USERSCRIPT_ROUTE = '/tizentubex/userScript.js';
const BACKUP_FILE_PATH = '/home/owner/share/tizentubex-settings-backup.json';

const ALLOWED_CORS_ORIGINS = [
    'https://www.youtube.com',
    'https://youtube.com',
    'http://localhost:8210',
    'http://127.0.0.1:8210',
    'http://127.0.0.2:8211',
    'http://127.0.0.1:8211'
];

const ALLOWED_CORS_BYPASS_DOMAINS = [
    'youtube.com',
    'googlevideo.com',
    'ytimg.com',
    'gstatic.com',
    'google.com',
    'googleapis.com',
    'googleusercontent.com',
    'ggpht.com',
    'sponsor.ajay.app',
    'dearrow-thumb.ajay.app',
    'returnyoutubedislikeapi.com',
    'api.github.com'
];

function applyCorsHeaders(req, res) {
    const origin = req && req.headers && req.headers.origin;
    if (origin && ALLOWED_CORS_ORIGINS.indexOf(origin) !== -1) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    res.setHeader('Access-Control-Allow-Headers', '*');
}

function isAllowedCorsBypassUrl(rawUrl) {
    try {
        const parsed = URL.parse(rawUrl);
        if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
            return false;
        }
        const host = (parsed.hostname || '').toLowerCase();
        if (!host) return false;
        for (let i = 0; i < ALLOWED_CORS_BYPASS_DOMAINS.length; i++) {
            const allowed = ALLOWED_CORS_BYPASS_DOMAINS[i];
            if (host === allowed || host.endsWith('.' + allowed)) {
                return true;
            }
        }
        return false;
    } catch (_) {
        return false;
    }
}

let cachedUserScriptPath = null;
let cachedUserScriptMtime = -1;
let cachedUserScriptBody = '';

function getLocalUserScript() {
    const candidates = [
        path.join(__dirname, 'userScript.js'),
        path.join(__dirname, 'service/dist/userScript.js'),
        path.join(process.cwd(), 'service/dist/userScript.js'),
        path.join(__dirname, '../dist/userScript.js'),
        path.join(__dirname, '../../../dist/userScript.js')
    ];

    for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        try {
            if (fs.existsSync(candidate)) {
                const mtime = fs.statSync(candidate).mtimeMs;
                if (candidate !== cachedUserScriptPath || mtime !== cachedUserScriptMtime) {
                    cachedUserScriptBody = fs.readFileSync(candidate, 'utf8');
                    cachedUserScriptPath = candidate;
                    cachedUserScriptMtime = mtime;
                }
                return cachedUserScriptBody;
            }
        } catch (_) { }
    }
    return cachedUserScriptBody;
}

getLocalUserScript();

app.use((req, res, next) => {
    applyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }
    next();
});

app.get(USERSCRIPT_ROUTE, (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(getLocalUserScript());
});

app.get('/__tizentubex__/ping', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain').send('ok');
});

app.get('/__tizentubex__/backup', (req, res) => {
    try {
        if (!fs.existsSync(BACKUP_FILE_PATH)) {
            return res.status(404).json({ error: 'not_found' });
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(fs.readFileSync(BACKUP_FILE_PATH, 'utf8'));
    } catch (_) {
        res.status(500).json({ error: 'read_failed' });
    }
});

app.post('/__tizentubex__/backup', (req, res) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
        size += chunk.length;
        if (size <= 262144) chunks.push(chunk);
    });
    req.on('end', () => {
        if (size > 262144) return res.status(413).json({ error: 'too_large' });
        let raw;
        try {
            raw = Buffer.concat(chunks).toString('utf8');
            JSON.parse(raw);
        } catch (_) {
            return res.status(400).json({ error: 'invalid_json' });
        }
        try {
            const tmpPath = `${BACKUP_FILE_PATH}.tmp`;
            fs.writeFileSync(tmpPath, raw, 'utf8');
            fs.renameSync(tmpPath, BACKUP_FILE_PATH);
            res.json({ ok: true });
        } catch (_) {
            res.status(500).json({ error: 'write_failed' });
        }
    });
});

app.get('/__tizentubex__/health', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json(serviceHealth);
});

app.get(['/tizentubex/getState', '/tizentube/getState'], (req, res) => {
    injector.canConnectToDaemon().then(r => {
        res.json(r);
    });
});

app.get(['/tizentubex/debugger', '/tizentube/debugger'], (req, res) => {
    const args = req.originalUrl.split('?')[1] || '';
    let triggered = false;
    const startedAt = Date.now();
    const interval = setInterval(() => {
        if (triggered || Date.now() - startedAt > 10000) {
            clearInterval(interval);
            return;
        }
        try {
            tizen.application.getAppsContext((appsContext) => {
                if (triggered) return;
                try {
                    const packageId = tizen.application.getAppInfo().packageId;
                    const runningApp = Array.isArray(appsContext)
                        ? appsContext.find(a => a.appId === `${packageId}.TizenTubeX`)
                        : null;
                    if (!runningApp) {
                        triggered = true;
                        clearInterval(interval);
                        injector.startDebugger(args);
                    }
                } catch (_) { }
            }, () => {
                clearInterval(interval);
            });
        } catch (_) {
            clearInterval(interval);
        }
    }, 50);
    if (typeof interval.unref === 'function') interval.unref();
    res.json({ started: true });
});

app.all('*', (req, res) => {
    const isCorsBypass = req.path.indexOf('/cors-bypass/') === 0;

    let targetUrl;
    if (isCorsBypass) {
        const rawTarget = req.url.substring('/cors-bypass/'.length);
        targetUrl = rawTarget.indexOf('http') === 0 ? rawTarget : `https://${rawTarget}`;
        if (!isAllowedCorsBypassUrl(targetUrl)) {
            return res.status(403).send('Forbidden target host');
        }
    } else {
        targetUrl = `https://www.youtube.com${req.url}`;
    }

    let parsedTargetHost = 'www.youtube.com';
    let parsedTargetPath = '/';
    try {
        const parsedUrl = URL.parse(targetUrl);
        if (parsedUrl && parsedUrl.hostname) {
            parsedTargetHost = parsedUrl.hostname.toLowerCase();
        }
        if (parsedUrl && parsedUrl.pathname) {
            parsedTargetPath = parsedUrl.pathname;
        }
    } catch (_) { }

    if (adRules.isBlockedHost(parsedTargetHost)) {
        return res.status(403).end();
    }
    if (parsedTargetPath === adRules.AD_BREAK_PATH) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send('{}');
    }
    if (adRules.isBlockedAdPath(parsedTargetPath)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(204).end();
    }

    const isGoogleOrYtHost = !isCorsBypass ||
        parsedTargetHost === 'youtube.com' || parsedTargetHost.endsWith('.youtube.com') ||
        parsedTargetHost === 'google.com' || parsedTargetHost.endsWith('.google.com');

    const headers = {};
    for (const key in req.headers) {
        if (Object.prototype.hasOwnProperty.call(req.headers, key)) {
            const lowerKey = key.toLowerCase();
            if (lowerKey === 'if-none-match' || lowerKey === 'if-modified-since') {
                continue;
            }
            if (lowerKey === 'cookie') {
                if (!isGoogleOrYtHost) {
                    continue;
                }
                headers[key] = req.headers[key]
                    .replace(/__LocalSecure-/g, '__Secure-')
                    .replace(/__LocalHost-/g, '__Host-');
                continue;
            }
            headers[key] = req.headers[key];
        }
    }

    try {
        const parsedUrl = URL.parse(targetUrl);
        headers['host'] = parsedUrl.host;
    } catch (e) {
        headers['host'] = 'www.youtube.com';
    }

    headers['origin'] = 'https://www.youtube.com';
    if (headers['referer']) {
        headers['referer'] = 'https://www.youtube.com/tv';
    }

    headers['accept-encoding'] = 'gzip, deflate';

    const hasBody = ['POST', 'PUT', 'PATCH'].indexOf(req.method) !== -1;
    const fetchOptions = {
        method: req.method,
        headers: headers,
        body: hasBody ? req : undefined,
        redirect: 'manual'
    };

    fetch(targetUrl, fetchOptions)
        .then((response) => {
            if (req.method === 'OPTIONS') {
                res.status(200);
            } else {
                res.status(response.status);
            }

            const headerKeys = response.headers.raw();
            for (const key in headerKeys) {
                if (Object.prototype.hasOwnProperty.call(headerKeys, key)) {
                    const lowerKey = key.toLowerCase();
                    const skipHeaders = ['content-encoding', 'content-length', 'transfer-encoding', 'content-security-policy', 'alt-svc', 'etag', 'last-modified'];
                    if (isCorsBypass) skipHeaders.push('access-control-allow-origin');

                    if (skipHeaders.indexOf(lowerKey) !== -1) continue;

                    const value = response.headers.get(key);
                    if (lowerKey === 'set-cookie') {
                        const rawCookies = headerKeys[key];
                        if (Array.isArray(rawCookies)) {
                            const modifiedCookies = rawCookies.map(cookieStr => {
                                return cookieStr
                                    .replace(/^__Secure-/i, '__LocalSecure-')
                                    .replace(/^__Host-/i, '__LocalHost-')
                                    .replace(/Domain=[^;]+/i, 'Domain=localhost')
                                    .replace(/;\s*Secure/i, '')
                                    .replace(/;\s*SameSite=None/i, '')
                                    .replace(/;\s*;/g, ';')
                                    .replace(/;\s*$/, '');
                            });
                            res.setHeader('Set-Cookie', modifiedCookies);
                            continue;
                        }
                    }

                    res.setHeader(key, value);
                }
            }

            applyCorsHeaders(req, res);

            const contentType = response.headers.get('content-type') || '';

            if (contentType.indexOf('text/html') !== -1 ||
                contentType.indexOf('application/json') !== -1 ||
                contentType.indexOf('javascript') !== -1 ||
                contentType.indexOf('text/css') !== -1) {

                return response.text().then((text) => {
                    if (req.url.indexOf('/tv') === 0 && req.url.indexOf('/tv_config') === -1 && contentType.indexOf('text/html') !== -1) {
                        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
                        if (text.indexOf(USERSCRIPT_ROUTE) === -1) {
                            const scriptTag = `<script src="http://localhost:${PORT}${USERSCRIPT_ROUTE}?v=${Math.floor(cachedUserScriptMtime || Date.now())}"></script>`;
                            if (/<head(\s[^>]*)?>/i.test(text)) {
                                text = text.replace(/<head(\s[^>]*)?>/i, '$&' + scriptTag);
                            } else {
                                text += scriptTag;
                            }
                        }
                    }

                    const proxyPrefix = `http://localhost:${PORT}/cors-bypass/`;

                    // Rewrite rules for replacing URLs so CORS and presumably YT is happy.
                    text = text.replace(/https:\/\/([a-zA-Z0-9-.]+)\.googlevideo\.com/g, `${proxyPrefix}https://$1.googlevideo.com`);
                    text = text.replace(/https:\\\/\\\/([a-zA-Z0-9-.]+)\.googlevideo\.com/g, `http:\\\/\\\/localhost:${PORT}\\\/cors-bypass\\\/https:\\\/\\\/$1.googlevideo.com`);
                    text = text.replace(/"\/\/([a-zA-Z0-9-.]+)\.googlevideo\.com/g, `"${proxyPrefix}https://$1.googlevideo.com`);

                    text = text.replace(/https:\/\/www\.gstatic\.com/g, `${proxyPrefix}https://www.gstatic.com`);
                    text = text.replace(/http:\/\/www\.gstatic\.com/g, `${proxyPrefix}https://www.gstatic.com`);
                    text = text.replace(/"\/\/www\.gstatic\.com/g, `"${proxyPrefix}https://www.gstatic.com`);
                    text = text.replace(/\(\/\/www\.gstatic\.com/g, `(${proxyPrefix}https://www.gstatic.com`);

                    text = text.replace(/https:\/\/yt3\.ggpht\.com/g, `${proxyPrefix}https://yt3.ggpht.com`);

                    text = text.replace(/https:\/\/clients1\.google\.com/g, `${proxyPrefix}https://clients1.google.com`);
                    text = text.replace(/http:\/\/clients1\.google\.com/g, `${proxyPrefix}https://clients1.google.com`);
                    text = text.replace(/"\/\/clients1\.google\.com/g, `"${proxyPrefix}https://clients1.google.com`);

                    text = text.replace('Set(["www.youtube.com","accounts.google.com"]);', 'Set(["www.youtube.com", "accounts.google.com", "localhost"]);');
                    text = text.replace(/:document\.location\.toString\(\)/g, `:document.location.toString().replace("http://localhost:${PORT}", "https://www.youtube.com")`);
                    text = text.replace(/euri:[^,]+,/g, `euri:document.location.toString().replace("http://localhost:${PORT}", "https://www.youtube.com"),`);
                    text = text.replace(/https:\/\/s\.youtube\.com/g, `${proxyPrefix}https://s.youtube.com`);
                    text = text.replace(/this.scheme="https"/, 'this.scheme="http"');
                    text = text.replace(/https\:\/\/jnn-pa.googleapis.com/g, `${proxyPrefix}https://jnn-pa.googleapis.com`);
                    text = text.replace(/https:\/\/yt3\.googleusercontent\.com/g, `${proxyPrefix}https://yt3.googleusercontent.com`);
                    text = text.replace(/"\/\/yt3\.googleusercontent\.com/g, `"${proxyPrefix}https://yt3.googleusercontent.com`);

                    // In order to fix history not working
                    text = text.replace(/=window\.location\.href;/, `=window.location.href.replace("http://localhost:${PORT}", "https://www.youtube.com");`);
                    text = text.replace(/=document\.location\.href/, `=document.location.href.replace("http://localhost:${PORT}", "https://www.youtube.com")`);

                    if (
                        response.status === 200 &&
                        contentType.indexOf('application/json') !== -1 &&
                        adRules.shouldStripJsonPath(parsedTargetPath) &&
                        text.length <= adRules.MAX_JSON_STRIP_BYTES
                    ) {
                        text = adRules.stripAdsFromJsonString(text).text;
                    }

                    res.send(text);
                });
            } else {
                if (response.body) {
                    response.body.on('error', () => {
                        if (!res.headersSent) {
                            res.status(502).end();
                        } else {
                            res.end();
                        }
                    });
                    response.body.pipe(res);
                } else {
                    res.end();
                }
            }
        })
        .catch((error) => {
            console.error(`Proxy Error for [${targetUrl}]: ${error}`);
            console.error(error.stack);
            if (!res.headersSent) {
                res.status(500).send('Proxy Connection Broken');
            }
        });
});

const serviceHealth = {
    service: 'ok',
    cobaltSetupOk: false,
    proxyReady: false,
    proxyHost: null,
    proxyPort: 8211,
    error: null,
    nodeVersion: process.version
};

const httpServer = app.listen(PORT, '127.0.0.1');
if (httpServer && typeof httpServer.on === 'function') {
    httpServer.on('error', (err) => {
        if (err && err.code === 'EADDRINUSE') {
            return;
        }
        serviceHealth.error = err && err.message ? err.message : String(err);
    });
}

try {
    if (cobaltSetup()) {
        serviceHealth.cobaltSetupOk = true;
        const proxyServer = startServer();
        if (proxyServer && (proxyServer.listening || proxyServer.isListening)) {
            serviceHealth.proxyReady = true;
            const addr = proxyServer.address && proxyServer.address();
            serviceHealth.proxyHost = addr && addr.address ? addr.address : '127.0.0.2';
        }
        if (proxyServer && typeof proxyServer.on === 'function') {
            proxyServer.on('listening', () => {
                serviceHealth.proxyReady = true;
                try {
                    const addr = proxyServer.address && proxyServer.address();
                    serviceHealth.proxyHost = addr && addr.address ? addr.address : '127.0.0.2';
                } catch (_) {
                    serviceHealth.proxyHost = '127.0.0.2';
                }
            });
            proxyServer.on('error', (err) => {
                if (err && err.code === 'EADDRINUSE') {
                    return;
                }
                if (proxyServer.lastError || (err && err.code !== 'EADDRNOTAVAIL')) {
                    serviceHealth.error = proxyServer.lastError || (err && err.message) || String(err);
                }
            });
        }
    } else {
        // Start the DIAL server for non-Cobalt Tizen devices
        global.isTizenTube = true;
        try {
            const nodeRequire = typeof __non_webpack_require__ === 'function' ? __non_webpack_require__ : require;
            const bundledDialPath = path.join(__dirname, 'dial-service.js');
            if (fs.existsSync(bundledDialPath)) {
                nodeRequire(bundledDialPath);
            } else {
                const distDialPath = path.join(__dirname, '../../../dist/service.js');
                if (fs.existsSync(distDialPath)) {
                    nodeRequire(distDialPath);
                }
            }
        } catch (dialErr) {
            console.warn('TizenTubeX DIAL startup failed:', dialErr && dialErr.message ? dialErr.message : dialErr);
        }
    }
} catch (err) {
    serviceHealth.error = err && err.message ? err.message : String(err);
}

// To avoid issues on newer versions of Tizen.
module.exports = {
    onStart: () => {},
    onRequest: () => {},
    onStop: () => {}
};
