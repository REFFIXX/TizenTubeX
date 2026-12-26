"use strict";

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const ogHttps = require('https');
const https = require('./https.js');
const net = require('net');
const tls = require('tls');
const zlib = require('zlib');
const forge = require('node-forge');
const url = require('url');
const dnsResolver = require('./dnsResolver.js');
const adRules = require('./adRules.js');

const proxyPort = 8211;
const USERSCRIPT_ROUTE = '/__tizentubex__/userScript.js';
const PING_ROUTE = '/__tizentubex__/ping';
const BACKUP_ROUTE = '/__tizentubex__/backup';
const MIN_VALID_EPOCH = Date.UTC(2024, 0, 1);
const RENEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const AD_BREAK_PATH = adRules.AD_BREAK_PATH;
const isBlockedHost = adRules.isBlockedHost;
const isBlockedAdPath = adRules.isBlockedAdPath;

function isLoopbackAddress(addr) {
    if (!addr || typeof addr !== 'string') return false;
    var clean = addr.toLowerCase();
    if (clean.indexOf('::ffff:') === 0) {
        clean = clean.slice(7);
    }
    return clean === '::1' || clean.indexOf('127.') === 0;
}

function isCertificateValidAt(meta, nowMs) {
    if (!meta || !meta.key || !meta.cert) return false;
    const notBefore = Number(meta.notBefore);
    const notAfter = Number(meta.notAfter !== undefined ? meta.notAfter : meta.expiresAt);
    if (!isFinite(notBefore) || !isFinite(notAfter)) return false;
    if (notBefore < MIN_VALID_EPOCH) return false;
    if (nowMs < notBefore) return false;
    if (nowMs >= (notAfter - RENEW_WINDOW_MS)) return false;
    return true;
}

function positiveSerialHex(nowMs) {
    let hex = Math.max(1, Math.floor(Number(nowMs) || 1)).toString(16);
    if (hex.length % 2 === 1) hex = '0' + hex;
    if (parseInt(hex.slice(0, 2), 16) >= 0x80) hex = '00' + hex;
    return hex;
}

function isMemoryCertUsable(meta, nowMs) {
    if (!meta || !meta.key || !meta.cert) return false;
    const notBefore = Number(meta.notBefore);
    const notAfter = Number(meta.notAfter !== undefined ? meta.notAfter : meta.expiresAt);
    if (!isFinite(notBefore) || !isFinite(notAfter)) return false;
    if (nowMs < notBefore || nowMs >= notAfter) return false;
    if (nowMs >= MIN_VALID_EPOCH && notBefore < MIN_VALID_EPOCH) return false;
    return true;
}

function createHostCertificate(hostname, caCertificate, caPrivateKey, nowMs) {
    const issueNow = nowMs !== undefined ? nowMs : Date.now();
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const certificate = forge.pki.createCertificate();

    const notBeforeMs = Math.max(0, issueNow - 60000);
    const notAfterMs = issueNow + 397 * 24 * 60 * 60 * 1000;

    certificate.publicKey = keys.publicKey;
    certificate.serialNumber = positiveSerialHex(issueNow);
    certificate.validity.notBefore = new Date(notBeforeMs);
    certificate.validity.notAfter = new Date(notAfterMs);

    certificate.setSubject([{ name: 'commonName', value: hostname }]);
    certificate.setIssuer(caCertificate.subject.attributes);
    certificate.setExtensions([
        { name: 'basicConstraints', cA: false, critical: true },
        {
            name: 'keyUsage',
            digitalSignature: true,
            keyEncipherment: true,
            critical: true
        },
        { name: 'extKeyUsage', serverAuth: true },
        {
            name: 'subjectAltName',
            altNames: [{ type: 2, value: hostname }]
        },
        { name: 'subjectKeyIdentifier' },
        {
            name: 'authorityKeyIdentifier',
            keyIdentifier: caCertificate.generateSubjectKeyIdentifier().getBytes()
        }
    ]);

    certificate.sign(caPrivateKey, forge.md.sha256.create());

    return {
        key: forge.pki.privateKeyToPem(keys.privateKey),
        cert: forge.pki.certificateToPem(certificate) + forge.pki.certificateToPem(caCertificate),
        notBefore: notBeforeMs,
        notAfter: notAfterMs
    };
}

let cachedScriptPath = null;
let cachedScriptMtime = -1;
let cachedScriptBody = '';

function loadLocalUserScriptWithMeta() {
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
                if (candidate !== cachedScriptPath || mtime !== cachedScriptMtime) {
                    cachedScriptBody = fs.readFileSync(candidate, 'utf8');
                    cachedScriptPath = candidate;
                    cachedScriptMtime = mtime;
                }
                return { body: cachedScriptBody, version: String(Math.floor(mtime || Date.now())) };
            }
        } catch (_) { }
    }

    return { body: cachedScriptBody, version: '0' };
}

function loadLocalUserScript() {
    return loadLocalUserScriptWithMeta().body;
}

function decompressBody(buffer, contentEncoding, callback) {
    const encoding = (contentEncoding || '').toLowerCase();
    if (encoding.indexOf('gzip') !== -1) {
        return zlib.gunzip(buffer, callback);
    }
    if (encoding.indexOf('deflate') !== -1) {
        return zlib.inflate(buffer, callback);
    }
    callback(null, buffer);
}

function clientAcceptsGzip(headers) {
    const value = String((headers && headers['accept-encoding']) || '').toLowerCase();
    return value.split(',').some(part => {
        const bits = part.trim().split(';');
        if (bits[0].trim() !== 'gzip') return false;
        return !/^\s*q\s*=\s*0(\.0*)?\s*$/.test(bits[1] || '');
    });
}

// The upstream leg's connection handling must not leak to the client leg.
function dropConnectionHeaders(headers) {
    Object.keys(headers).forEach(key => {
        const lower = key.toLowerCase();
        if (lower === 'connection' || lower === 'keep-alive' || lower === 'proxy-connection') {
            delete headers[key];
        }
    });
    return headers;
}

function stripConditionalRequestHeaders(headers) {
    const cleaned = {};
    Object.keys(headers || {}).forEach(key => {
        const lower = key.toLowerCase();
        if (lower === 'if-none-match' || lower === 'if-modified-since') {
            return;
        }
        cleaned[key] = headers[key];
    });
    cleaned['accept-encoding'] = 'identity';
    return cleaned;
}

function injectUserScriptTag(html, cacheBust) {
    if (typeof html !== 'string') return html;
    if (html.indexOf(USERSCRIPT_ROUTE) !== -1) {
        return html;
    }
    const suffix = cacheBust ? `?v=${encodeURIComponent(String(cacheBust))}` : '';
    const tag = `<script src="${USERSCRIPT_ROUTE}${suffix}"></script>`;
    if (/<head(\s[^>]*)?>/i.test(html)) {
        return html.replace(/<head(\s[^>]*)?>/i, '$&' + tag);
    }
    if (/<\/body>/i.test(html)) {
        return html.replace(/<\/body>/i, tag + '</body>');
    }
    return tag + html;
}

function startServer(options) {
    const opts = options || {};
    const caCertPath = opts.caCertPath || '/home/owner/share/tizentubex-ca.crt';
    const caKeyPath = opts.caKeyPath || '/home/owner/share/tizentubex-ca.key';
    const certCacheDir = opts.certCacheDir || '/home/owner/share';
    const backupFilePath = opts.backupPath || path.join(certCacheDir, 'tizentubex-settings-backup.json');
    const listenPort = opts.port !== undefined ? opts.port : proxyPort;
    const listenHost = opts.host || (process.platform === 'linux' ? '127.0.0.2' : '127.0.0.1');
    const nowFn = opts.nowFn || Date.now;
    const lookupFn = opts.lookupFn || dnsResolver.createLookupFn();

    const caCertPem = fs.readFileSync(caCertPath, 'utf8');
    const caCertificate = forge.pki.certificateFromPem(caCertPem);
    const caFingerprint = crypto.createHash('sha256').update(caCertPem).digest('hex');

    const caPrivateKey = forge.pki.privateKeyFromPem(
        fs.readFileSync(caKeyPath, 'utf8')
    );

    const getUserScriptInfo = () => {
        if (opts.userScript !== undefined) {
            return { body: opts.userScript || '', version: '' };
        }
        return loadLocalUserScriptWithMeta();
    };
    getUserScriptInfo();
    const memoryCerts = {};
    const upstreamHttpsModule = parseInt(process.version.split('.')[0].replace('v', ''), 10) >= 13 ? ogHttps : https;
    const keepAliveHttpsAgent = typeof upstreamHttpsModule.Agent === 'function'
        ? new upstreamHttpsModule.Agent({
            keepAlive: true,
            maxSockets: 16,
            maxFreeSockets: 8,
            keepAliveMsecs: 30000
        })
        : undefined;

    function getValidHostCertificate(hostname) {
        const currentNow = nowFn();
        const memCached = memoryCerts[hostname];
        if (memCached && memCached.caFingerprint === caFingerprint && isMemoryCertUsable(memCached, currentNow)) {
            return { key: memCached.key, cert: memCached.cert };
        }

        const safeHost = hostname.replace(/[^a-zA-Z0-9.-]/g, '_');
        const cachePath = path.join(certCacheDir, `tizentubex-host-${safeHost}.json`);

        try {
            if (fs.existsSync(cachePath)) {
                const diskCached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                if (isCertificateValidAt(diskCached, currentNow) && diskCached.caFingerprint === caFingerprint) {
                    memoryCerts[hostname] = diskCached;
                    return { key: diskCached.key, cert: diskCached.cert };
                }
            }
        } catch (_) { }

        const generated = createHostCertificate(hostname, caCertificate, caPrivateKey, currentNow);
        generated.caFingerprint = caFingerprint;
        if (isMemoryCertUsable(generated, currentNow)) {
            memoryCerts[hostname] = generated;
        }
        if (isCertificateValidAt(generated, currentNow)) {
            try {
                fs.writeFileSync(cachePath, JSON.stringify(generated));
            } catch (_) { }
        }

        return {
            key: generated.key,
            cert: generated.cert
        };
    }

    function tunnel(hostname, port, clientSocket, initialData) {
        clientSocket.on('error', () => {
            try { clientSocket.destroy(); } catch (_) { }
        });

        lookupFn(hostname, { family: 4 }, (lookupErr, resolvedIp) => {
            if (clientSocket.destroyed) return;
            if (lookupErr) {
                try {
                    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
                    clientSocket.end();
                } catch (_) { }
                return;
            }

            const targetSocket = net.connect(Number(port), resolvedIp, () => {
                if (clientSocket.destroyed) {
                    try { targetSocket.destroy(); } catch (_) { }
                    return;
                }
                clientSocket.write(
                    'HTTP/1.1 200 Connection Established\r\n\r\n'
                );

                if (initialData && initialData.length) {
                    targetSocket.write(initialData);
                }

                clientSocket.pipe(targetSocket);
                targetSocket.pipe(clientSocket);
            });

            targetSocket.on('error', () => {
                try { clientSocket.destroy(); } catch (_) { }
            });
            targetSocket.on('close', () => {
                if (!clientSocket.destroyed) {
                    try { clientSocket.destroy(); } catch (_) { }
                }
            });
            clientSocket.on('close', () => {
                if (!targetSocket.destroyed) {
                    try { targetSocket.destroy(); } catch (_) { }
                }
            });
        });
    }

    function handleMitmHttpRequest(hostname, port, request, response) {
        const pathname = (request.url || '/').split('?')[0];

        if (pathname === PING_ROUTE) {
            response.writeHead(200, {
                'content-type': 'text/plain; charset=utf-8',
                'access-control-allow-origin': '*',
                'cache-control': 'no-store',
                'content-length': '2',
                'connection': 'close'
            });
            return response.end('ok');
        }

        if (pathname === BACKUP_ROUTE) {
            if (request.method === 'GET') {
                try {
                    if (!fs.existsSync(backupFilePath)) {
                        response.writeHead(404, { 'content-type': 'application/json', 'content-length': '21', 'connection': 'close' });
                        return response.end('{"error":"not_found"}');
                    }
                    const data = fs.readFileSync(backupFilePath, 'utf8');
                    response.writeHead(200, {
                        'content-type': 'application/json; charset=utf-8',
                        'cache-control': 'no-store',
                        'content-length': Buffer.byteLength(data, 'utf8'),
                        'connection': 'close'
                    });
                    return response.end(data);
                } catch (_) {
                    response.writeHead(500, { 'content-type': 'application/json', 'content-length': '23', 'connection': 'close' });
                    return response.end('{"error":"read_failed"}');
                }
            }
            if (request.method === 'POST') {
                const bodyChunks = [];
                let bodySize = 0;
                let tooLarge = false;
                request.on('data', chunk => {
                    bodySize += chunk.length;
                    if (bodySize > 262144) {
                        tooLarge = true;
                        return;
                    }
                    bodyChunks.push(chunk);
                });
                request.on('end', () => {
                    if (tooLarge) {
                        response.writeHead(413, { 'content-type': 'application/json', 'content-length': '21', 'connection': 'close' });
                        return response.end('{"error":"too_large"}');
                    }
                    let raw;
                    try {
                        raw = Buffer.concat(bodyChunks).toString('utf8');
                        JSON.parse(raw);
                    } catch (_) {
                        response.writeHead(400, { 'content-type': 'application/json', 'content-length': '24', 'connection': 'close' });
                        return response.end('{"error":"invalid_json"}');
                    }
                    try {
                        const tmpBackupPath = `${backupFilePath}.tmp`;
                        fs.writeFileSync(tmpBackupPath, raw, 'utf8');
                        fs.renameSync(tmpBackupPath, backupFilePath);
                        response.writeHead(200, {
                            'content-type': 'application/json',
                            'content-length': '11',
                            'connection': 'close'
                        });
                        return response.end('{"ok":true}');
                    } catch (_) {
                        response.writeHead(500, { 'content-type': 'application/json', 'content-length': '24', 'connection': 'close' });
                        return response.end('{"error":"write_failed"}');
                    }
                });
                return;
            }
        }

        if (pathname === USERSCRIPT_ROUTE) {
            const scriptBody = getUserScriptInfo().body || '';
            response.writeHead(200, {
                'content-type': 'application/javascript; charset=utf-8',
                'cache-control': 'no-store, no-cache, must-revalidate',
                'pragma': 'no-cache',
                'content-length': Buffer.byteLength(scriptBody, 'utf8'),
                'connection': 'close'
            });
            return response.end(scriptBody);
        }

        if (pathname === AD_BREAK_PATH) {
            response.writeHead(200, {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
                'content-length': '2'
            });
            return response.end('{}');
        }

        if (isBlockedAdPath(pathname)) {
            response.writeHead(204, {
                'cache-control': 'no-store',
                'content-length': '0'
            });
            return response.end();
        }

        const isTvPath = pathname === '/tv' || pathname === '/tv/';
        const isJsonAdStripPath = adRules.shouldStripJsonPath(pathname);
        const reqHeaders = (isTvPath || isJsonAdStripPath)
            ? stripConditionalRequestHeaders(request.headers)
            : Object.assign({}, request.headers);
        if (isJsonAdStripPath && clientAcceptsGzip(request.headers)) {
            reqHeaders['accept-encoding'] = 'gzip';
        }

        const allowDateSkew = nowFn() < MIN_VALID_EPOCH;
        const useCustomHttps = upstreamHttpsModule === https;
        const targetRequest = upstreamHttpsModule.request({
            hostname,
            port,
            method: request.method,
            path: request.url,
            headers: reqHeaders,
            servername: hostname,
            lookup: lookupFn,
            agent: keepAliveHttpsAgent,
            rejectUnauthorized: useCustomHttps ? true : !allowDateSkew,
            clock: useCustomHttps ? nowFn : undefined,
            maxHeaderSize: 1024 * 1024
        }, targetResponse => {
            targetResponse.on('error', () => {
                try { response.destroy(); } catch (_) { }
            });
            const headers = dropConnectionHeaders(Object.assign({}, targetResponse.headers));
            const contentType = String(headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
            const shouldInjectHtml = isTvPath && targetResponse.statusCode === 200 && contentType.indexOf('text/html') !== -1;
            const declaredLen = parseInt(String(headers['content-length'] || headers['Content-Length'] || '0'), 10);
            const shouldStripJson = isJsonAdStripPath &&
                targetResponse.statusCode === 200 &&
                contentType.indexOf('application/json') !== -1 &&
                (!isFinite(declaredLen) || declaredLen <= adRules.MAX_JSON_STRIP_BYTES);

            if (!shouldInjectHtml && !shouldStripJson) {
                response.writeHead(
                    targetResponse.statusCode,
                    headers
                );
                return targetResponse.pipe(response);
            }

            if (shouldStripJson && !shouldInjectHtml) {
                const jsonChunks = [];
                let jsonBytes = 0;
                let overflowed = false;
                targetResponse.on('data', chunk => {
                    if (overflowed) {
                        response.write(chunk);
                        return;
                    }
                    jsonBytes += chunk.length;
                    if (jsonBytes > adRules.MAX_JSON_STRIP_BYTES) {
                        overflowed = true;
                        response.writeHead(targetResponse.statusCode, headers);
                        for (let ci = 0; ci < jsonChunks.length; ci++) {
                            response.write(jsonChunks[ci]);
                        }
                        jsonChunks.length = 0;
                        response.write(chunk);
                        return;
                    }
                    jsonChunks.push(chunk);
                });
                targetResponse.on('end', () => {
                    if (overflowed) {
                        return response.end();
                    }
                    const rawBuf = Buffer.concat(jsonChunks);
                    const enc = headers['content-encoding'] || headers['Content-Encoding'] || '';
                    decompressBody(rawBuf, enc, (err, decodedBuf) => {
                        if (err || decodedBuf.length > adRules.MAX_JSON_STRIP_BYTES) {
                            response.writeHead(targetResponse.statusCode, headers);
                            return response.end(rawBuf);
                        }
                        const result = adRules.stripAdsFromJsonString(decodedBuf.toString('utf8'));
                        if (!result.modified) {
                            response.writeHead(targetResponse.statusCode, headers);
                            return response.end(rawBuf);
                        }
                        Object.keys(headers).forEach(key => {
                            const lower = key.toLowerCase();
                            if (
                                lower === 'content-length' ||
                                lower === 'transfer-encoding' ||
                                lower === 'content-encoding' ||
                                lower === 'etag' ||
                                lower === 'last-modified'
                            ) {
                                delete headers[key];
                            }
                        });
                        headers['content-encoding'] = 'identity';
                        headers['content-length'] = Buffer.byteLength(result.text, 'utf8');
                        response.writeHead(targetResponse.statusCode, headers);
                        response.end(result.text);
                    });
                });
                return;
            }

            const chunks = [];
            targetResponse.on('data', chunk => chunks.push(chunk));
            targetResponse.on('end', () => {
                const rawBuffer = Buffer.concat(chunks);
                const contentEncoding = headers['content-encoding'] || headers['Content-Encoding'] || '';

                decompressBody(rawBuffer, contentEncoding, (err, decodedBuffer) => {
                    if (err) {
                        response.writeHead(targetResponse.statusCode, headers);
                        return response.end(rawBuffer);
                    }

                    let body = decodedBuffer.toString('utf8');

                    Object.keys(headers).forEach(key => {
                        const lower = key.toLowerCase();
                        if (
                            lower === 'content-security-policy' ||
                            lower === 'content-security-policy-report-only' ||
                            lower === 'content-length' ||
                            lower === 'transfer-encoding' ||
                            lower === 'content-encoding' ||
                            lower === 'connection' ||
                            lower === 'etag' ||
                            lower === 'last-modified' ||
                            lower === 'cache-control' ||
                            lower === 'pragma'
                        ) {
                            delete headers[key];
                        }
                    });

                    headers['content-security-policy'] = [
                        "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'",
                        'img-src * https://dearrow-thumb.ajay.app data: blob:',
                        'media-src * data: blob:',
                        "script-src * https://sponsor.ajay.app data: blob: 'unsafe-inline' 'unsafe-eval'",
                        "style-src * data: blob: 'unsafe-inline'",
                        'connect-src * https://sponsor.ajay.app https://dearrow-thumb.ajay.app https://returnyoutubedislikeapi.com https://api.github.com',
                        'font-src * data:'
                    ].join('; ');

                    body = body.replace(
                        /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy(?:-Report-Only)?["'][^>]*>/gi,
                        ''
                    );

                    body = injectUserScriptTag(body, getUserScriptInfo().version);

                    headers['cache-control'] = 'no-store, no-cache, must-revalidate';
                    headers['pragma'] = 'no-cache';
                    headers['content-length'] = Buffer.byteLength(body, 'utf8');
                    headers['connection'] = 'close';
                    headers['content-encoding'] = 'identity';

                    response.writeHead(
                        targetResponse.statusCode,
                        headers
                    );
                    response.end(body);
                });
            });
        });

        if (!useCustomHttps && allowDateSkew) {
            targetRequest.on('socket', (socket) => {
                if (!socket || socket.__ttxTlsGuard) return;
                socket.__ttxTlsGuard = true;
                const verify = () => {
                    let peer = null;
                    try {
                        peer = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate() : null;
                    } catch (_) {}
                    if (https.acceptUpstreamTls(socket.authorized, socket.authorizationError, hostname, peer, nowFn())) {
                        return;
                    }
                    const reason = socket.authorizationError;
                    const message = (reason && reason.message) || (typeof reason === 'string' ? reason : '') || 'TLS authorization failed';
                    const err = new Error(message);
                    try { socket.destroy(err); } catch (_) {}
                    try {
                        if (typeof targetRequest.destroy === 'function') targetRequest.destroy(err);
                        else if (typeof targetRequest.abort === 'function') targetRequest.abort();
                    } catch (_) {}
                };
                socket.on('secureConnect', verify);
            });
        }

        targetRequest.on('error', () => {
            try { response.destroy(); } catch (_) { }
        });

        request.on('error', () => {
            try { targetRequest.abort(); } catch (_) { }
        });

        response.on('close', () => {
            if (!response.writableEnded) {
                try { targetRequest.abort(); } catch (_) { }
            }
        });

        request.pipe(targetRequest);
    }

    const mitmServers = {};

    // One TLS server per host: building a secure context per connection is slow on TV hardware
    // and gives every connection its own ticket keys, so the client could never resume a session.
    function getMitmServer(hostname, port) {
        const hostCert = getValidHostCertificate(hostname);
        const cacheKey = `${hostname}:${port}`;
        const cached = mitmServers[cacheKey];
        if (cached && cached.cert === hostCert.cert) {
            return cached.tlsServer;
        }

        const httpServer = http.createServer((request, response) => {
            handleMitmHttpRequest(hostname, port, request, response);
        });
        const tlsServer = new tls.Server(hostCert);

        tlsServer.on('secureConnection', clientTlsSocket => {
            clientTlsSocket.on('error', () => {
                try { clientTlsSocket.destroy(); } catch (_) { }
            });
            httpServer.emit('connection', clientTlsSocket);
        });

        tlsServer.on('tlsClientError', (err, clientTlsSocket) => {
            try { clientTlsSocket.destroy(); } catch (_) { }
        });

        mitmServers[cacheKey] = { cert: hostCert.cert, tlsServer };
        return tlsServer;
    }

    function mitm(hostname, port, clientSocket, initialData) {
        clientSocket.on('error', () => {
            try { clientSocket.destroy(); } catch (_) { }
        });

        const tlsServer = getMitmServer(hostname, port);

        clientSocket.write(
            'HTTP/1.1 200 Connection Established\r\n\r\n'
        );

        if (initialData && initialData.length) {
            clientSocket.unshift(initialData);
        }

        tlsServer.emit('connection', clientSocket);
    }

    const proxyServer = http.createServer((request, response) => {
        const parsedReqUrl = url.parse(request.url || '/');
        if (parsedReqUrl.pathname === PING_ROUTE) {
            response.writeHead(200, {
                'content-type': 'text/plain; charset=utf-8',
                'access-control-allow-origin': '*',
                'cache-control': 'no-store',
                'content-length': '2',
                'connection': 'close'
            });
            return response.end('ok');
        }

        const targetUrl = parsedReqUrl;
        if (!targetUrl.hostname) {
            response.writeHead(400, { 'content-length': '0', 'connection': 'close' });
            return response.end();
        }
        if (isBlockedHost(targetUrl.hostname) || isBlockedAdPath(targetUrl.pathname)) {
            response.writeHead(403, { 'content-length': '0', 'connection': 'close' });
            return response.end();
        }

        const targetRequest = http.request({
            hostname: targetUrl.hostname,
            port: targetUrl.port || 80,
            method: request.method,
            path: (targetUrl.pathname || '/') + (targetUrl.search || ''),
            headers: request.headers,
            lookup: lookupFn
        }, targetResponse => {
            targetResponse.on('error', () => {
                try { response.destroy(); } catch (_) { }
            });
            response.writeHead(
                targetResponse.statusCode,
                targetResponse.headers
            );

            targetResponse.pipe(response);
        });

        targetRequest.on('error', () => {
            try { response.destroy(); } catch (_) { }
        });
        response.on('close', () => {
            if (!response.writableEnded) {
                try { targetRequest.abort(); } catch (_) { }
            }
        });
        request.pipe(targetRequest);
    });

    proxyServer.on('connect', (request, clientSocket, initialData) => {
        const rawAuth = String(request.url || '');
        const ipv6Match = rawAuth.match(/^\[([^\]]+)\]:(\d+)$/);
        let hostname;
        let port;
        if (ipv6Match) {
            hostname = ipv6Match[1].toLowerCase();
            port = ipv6Match[2];
        } else {
            const lastColon = rawAuth.lastIndexOf(':');
            hostname = (lastColon !== -1 ? rawAuth.slice(0, lastColon) : rawAuth).toLowerCase();
            port = (lastColon !== -1 ? rawAuth.slice(lastColon + 1) : '') || 443;
        }

        if (isBlockedHost(hostname)) {
            clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
            return clientSocket.end();
        }

        if (hostname !== 'www.youtube.com' && hostname !== 'youtube.com') {
            return tunnel(
                hostname,
                Number(port),
                clientSocket,
                initialData
            );
        }

        mitm(
            hostname,
            Number(port),
            clientSocket,
            initialData
        );
    });

    proxyServer.on('connection', function (socket) {
        if (socket.remoteAddress && !isLoopbackAddress(socket.remoteAddress)) {
            try { socket.destroy(); } catch (_) { }
        }
    });

    var fellBackToAnyHost = false;
    proxyServer.isListening = false;
    proxyServer.lastError = null;
    proxyServer.on('listening', function () {
        proxyServer.isListening = true;
    });
    proxyServer.on('error', function (err) {
        if (!fellBackToAnyHost && err && err.code === 'EADDRNOTAVAIL' && listenHost !== '0.0.0.0') {
            fellBackToAnyHost = true;
            proxyServer.listen(listenPort, '0.0.0.0');
            return;
        }
        proxyServer.lastError = err && err.message ? err.message : String(err);
    });

    proxyServer.listen(listenPort, listenHost);
    proxyServer.on('close', function () {
        if (keepAliveHttpsAgent && typeof keepAliveHttpsAgent.destroy === 'function') {
            try { keepAliveHttpsAgent.destroy(); } catch (_) { }
        }
    });
    proxyServer.getValidHostCertificate = getValidHostCertificate;
    return proxyServer;
}

startServer.isBlockedHost = isBlockedHost;
startServer.isBlockedAdPath = isBlockedAdPath;
startServer.isLoopbackAddress = isLoopbackAddress;
startServer.clientAcceptsGzip = clientAcceptsGzip;
startServer.stripConditionalRequestHeaders = stripConditionalRequestHeaders;
startServer.injectUserScriptTag = injectUserScriptTag;
startServer.isCertificateValidAt = isCertificateValidAt;
startServer.createHostCertificate = createHostCertificate;
startServer.positiveSerialHex = positiveSerialHex;
startServer.acceptUpstreamTls = https.acceptUpstreamTls;
startServer.MIN_VALID_EPOCH = MIN_VALID_EPOCH;
startServer.USERSCRIPT_ROUTE = USERSCRIPT_ROUTE;
startServer.PING_ROUTE = PING_ROUTE;
startServer.BACKUP_ROUTE = BACKUP_ROUTE;

module.exports = startServer;
