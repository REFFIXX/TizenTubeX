'use strict';
// Drives the real proxy through CONNECT + TLS against a fake YouTube and prints what the client saw.
// Runs in its own process because Node only reads NODE_EXTRA_CA_CERTS at startup.
// Usage: NODE_EXTRA_CA_CERTS=<dir>/ca.crt node mitm-check.cjs <dir with ca.crt and ca.key> [utils dir]
const fs = require('fs');
const http = require('http');
const path = require('path');
const tls = require('tls');
const https = require('https');
const zlib = require('zlib');

const dir = process.argv[2];
const utils = path.resolve(process.argv[3] || path.join(__dirname, '../../standalone/service/utils'));
const startServer = require(path.join(utils, 'cobaltProxyServer.js'));
const forge = require(path.join(utils, '../node_modules/node-forge'));

const ca = fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8');
const caKey = fs.readFileSync(path.join(dir, 'ca.key'), 'utf8');
const HOST = 'www.youtube.com';

const items = [];
for (let i = 0; i < 1500; i++) {
    items.push({ tileRenderer: { contentId: 'video' + i, metadata: { tileMetadataRenderer: { title: { simpleText: 'Some video title ' + i } } } } });
}
const clean = JSON.stringify({ contents: { items: items } });
const withAds = JSON.stringify({ contents: { items: [{ adSlotRenderer: { id: 'ad' } }].concat(items) } });

const leaf = startServer.createHostCertificate(HOST, forge.pki.certificateFromPem(ca), forge.pki.privateKeyFromPem(caKey), Date.now());
const seen = { upstreamConnections: 0, upstreamResumed: 0, upstreamBytes: 0, encodings: {} };
const upstream = https.createServer({ key: leaf.key, cert: leaf.cert }, (req, res) => {
    const route = req.url.split('?')[0];
    seen.encodings[route] = req.headers['accept-encoding'];
    if (route === '/youtubei/v1/next') {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '5000' });
        res.write('{"contents":');
        return setTimeout(() => res.socket.destroy(), 50);
    }
    let body = Buffer.from(route === '/youtubei/v1/browse' ? withAds : clean);
    const headers = { 'content-type': 'application/json' };
    if (/gzip/.test(req.headers['accept-encoding'] || '')) {
        body = zlib.gzipSync(body);
        headers['content-encoding'] = 'gzip';
    }
    headers['content-length'] = body.length;
    seen.upstreamBytes += body.length;
    res.writeHead(200, headers);
    res.end(body);
});
upstream.on('secureConnection', (socket) => {
    seen.upstreamConnections++;
    if (socket.isSessionReused()) seen.upstreamResumed++;
});

function listen(server) {
    return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

upstream.keepAliveTimeout = 60000;
listen(upstream).then(() => {
    const proxy = startServer({
        port: 0, host: '127.0.0.1', certCacheDir: dir, userScript: '/* ttx */',
        caCertPath: path.join(dir, 'ca.crt'), caKeyPath: path.join(dir, 'ca.key'),
        lookupFn: (host, opts, cb) => (opts && opts.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4))
    });
    const client = { connections: 0, resumed: 0 };
    let session;

    function openTunnel() {
        return new Promise((resolve, reject) => {
            http.request({ host: '127.0.0.1', port: proxy.address().port, method: 'CONNECT', path: HOST + ':' + upstream.address().port, agent: false })
                .on('connect', (res, socket) => {
                    const secure = tls.connect({ socket: socket, servername: HOST, ca: ca, session: session }, () => {
                        client.connections++;
                        if (secure.isSessionReused()) client.resumed++;
                        const now = secure.getSession();
                        if (now) session = now;
                        resolve(secure);
                    });
                    secure.on('session', (s) => { session = s; });
                    secure.on('error', reject);
                })
                .on('error', reject).end();
        });
    }

    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    agent.createConnection = (opts, cb) => { openTunnel().then((s) => cb(null, s), cb); };

    function get(route, encoding, useAgent) {
        return new Promise((resolve) => {
            const started = Date.now();
            const req = http.request({ agent: useAgent || agent, path: route, headers: { host: HOST, 'accept-encoding': encoding } }, (res) => {
                const chunks = [];
                const done = (failed) => resolve({
                    failed: failed, status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), ms: Date.now() - started
                });
                res.on('data', (c) => chunks.push(c));
                res.on('aborted', () => done(true));
                res.on('error', () => done(true));
                res.on('end', () => done(false));
            });
            req.setTimeout(3000, () => resolve({ failed: true, timedOut: true, ms: Date.now() - started }));
            req.on('error', () => resolve({ failed: true, ms: Date.now() - started }));
            req.end();
        });
    }

    function text(r) {
        return (r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString();
    }

    const out = {};
    const times = [];
    let chain = new Promise((resolve) => proxy.on('listening', resolve))
        .then(() => get('/youtubei/v1/browse', 'gzip'))
        .then((r) => { out.adsStripped = r.status === 200 && text(r) === clean; })
        .then(() => get('/youtubei/v1/search', 'gzip'))
        .then((r) => { out.cleanUntouched = r.status === 200 && text(r) === clean; })
        .then(() => get('/youtubei/v1/search', 'identity'))
        .then((r) => {
            out.identityRespected = !/gzip/.test(seen.encodings['/youtubei/v1/search']) &&
                r.headers['content-encoding'] === undefined && text(r) === clean;
        })
        .then(() => get('/youtubei/v1/player/ad_break', 'gzip'))
        .then((r) => { out.adBreakStub = r.body.toString() === '{}'; })
        .then(() => get('/pagead/x', 'gzip'))
        .then((r) => { out.blockedPath = r.status === 204; });
    for (let i = 0; i < 20; i++) {
        chain = chain.then(() => get('/youtubei/v1/browse', 'gzip')).then((r) => { times.push(r.ms); });
    }
    chain
        .then(() => { out.keepAliveConnections = client.connections; })
        .then(() => {
            // Fresh agents force new TLS connections, which should resume the earlier session
            const once = new http.Agent({ keepAlive: false });
            once.createConnection = agent.createConnection;
            return get('/youtubei/v1/search', 'gzip', once).then(() => get('/youtubei/v1/search', 'gzip', once));
        })
        .then(() => get('/youtubei/v1/next', 'gzip'))
        .then((r) => { out.truncatedFailsFast = r.failed === true && !r.timedOut; })
        .then(() => {
            times.sort((a, b) => a - b);
            out.clientConnections = client.connections;
            out.clientResumed = client.resumed;
            out.medianMs = times[times.length >> 1];
            Object.assign(out, seen);
            out.node = process.version;
            console.log(JSON.stringify(out));
            process.exit(0);
        })
        .catch((err) => { console.error(err); process.exit(1); });
});
