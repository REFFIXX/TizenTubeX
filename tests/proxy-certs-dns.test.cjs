const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const tls = require('node:tls');
const path = require('node:path');
const forge = require(path.join(process.cwd(), 'standalone/service/node_modules/node-forge'));

const startServer = require('../standalone/service/utils/cobaltProxyServer.js');
const { createResolver } = require('../standalone/service/utils/dnsResolver.js');

function createTestCa(dir) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = keys.publicKey;
  caCert.serialNumber = '01';
  caCert.validity.notBefore = new Date(Date.UTC(2025, 0, 1));
  caCert.validity.notAfter = new Date(Date.UTC(2035, 0, 1));
  const attrs = [{ name: 'commonName', value: 'TizenTubeX Test CA' }];
  caCert.setSubject(attrs);
  caCert.setIssuer(attrs);
  caCert.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectKeyIdentifier' }]);
  caCert.sign(keys.privateKey, forge.md.sha256.create());

  const caCertPath = path.join(dir, 'ca.crt');
  const caKeyPath = path.join(dir, 'ca.key');
  fs.writeFileSync(caCertPath, forge.pki.certificateToPem(caCert));
  fs.writeFileSync(caKeyPath, forge.pki.privateKeyToPem(keys.privateKey));
  return { caCert, caPrivateKey: keys.privateKey, caCertPath, caKeyPath };
}

test('TLS cert validator rejects 1970, expired, and not-yet-valid certs (#771)', () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-cert-test-'));
  try {
    const { caCert, caPrivateKey } = createTestCa(tmpDir);
    const jan1970 = Date.UTC(1970, 0, 1, 0, 1, 39);
    const synced2026 = Date.UTC(2026, 11, 3);

    const bad1970Cert = startServer.createHostCertificate('www.youtube.com', caCert, caPrivateKey, jan1970);
    assert.equal(startServer.isCertificateValidAt(bad1970Cert, jan1970), false, '1970 cert must be rejected');
    assert.equal(startServer.isCertificateValidAt(bad1970Cert, synced2026), false, '1970 cert must still be rejected in 2026');

    const good2026Cert = startServer.createHostCertificate('www.youtube.com', caCert, caPrivateKey, synced2026);
    assert.equal(startServer.isCertificateValidAt(good2026Cert, synced2026), true, 'Valid 2026 cert must be accepted');
    assert.equal(startServer.isCertificateValidAt(good2026Cert, synced2026 - 120000), false, 'Not-yet-valid cert must be rejected');
    assert.equal(startServer.isCertificateValidAt(good2026Cert, good2026Cert.notAfter), false, 'Expired cert must be rejected');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Proxy generates certs lazily, does not poison disk with 1970 cert, and recovers once clock syncs (#771)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-lazy-cert-'));
  let mockClock = Date.UTC(1970, 0, 1, 0, 1, 0);
  const { caCertPath, caKeyPath } = createTestCa(tmpDir);
  const server = startServer({
    port: 0,
    host: '127.0.0.1',
    caCertPath,
    caKeyPath,
    certCacheDir: tmpDir,
    userScript: 'window.__TTX_OK = true;',
    nowFn: () => mockClock
  });

  try {
    await new Promise((resolve) => server.on('listening', resolve));
    const cacheFile = path.join(tmpDir, 'tizentubex-host-www.youtube.com.json');
    assert.equal(fs.existsSync(cacheFile), false, 'Cert must not be generated eagerly before first connection');

    // Simulate cold boot request while clock is 1970 -> should not persist poisoned 1970 cert to disk
    const coldCert = server.getValidHostCertificate('www.youtube.com');
    assert(coldCert.cert.includes('BEGIN CERTIFICATE'));
    assert.equal(fs.existsSync(cacheFile), false, '1970-clock cert must NOT be written to disk cache');

    // Simulate NTP clock sync to 2026 -> next call automatically mints valid cert with SAN and caches it
    mockClock = Date.UTC(2026, 11, 3);
    const validCert = server.getValidHostCertificate('www.youtube.com');
    const parsedLeaf = forge.pki.certificateFromPem(validCert.cert.split('-----END CERTIFICATE-----')[0] + '-----END CERTIFICATE-----');
    assert(parsedLeaf.validity.notBefore.getTime() >= startServer.MIN_VALID_EPOCH);
    const sanExt = parsedLeaf.extensions.find(e => e.name === 'subjectAltName');
    assert(sanExt && sanExt.altNames.some(a => a.value === 'www.youtube.com'), 'Leaf cert must have www.youtube.com SAN');
    assert.equal(fs.existsSync(cacheFile), true, 'Valid synced cert should be persisted');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Proxy tunnels voice-search subdomains directly, blocks ad domains, and serves ping & <head> injection (#647 / PR #760)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-proxy-routes-'));
  const { caCertPath, caKeyPath } = createTestCa(tmpDir);
  let tunnelCalledFor = null;

  // Create dummy upstream TLS echo server to verify subdomain tunneling without MITM
  const { key: mKey, cert: mCert } = startServer.createHostCertificate(
    'm.youtube.com',
    forge.pki.certificateFromPem(fs.readFileSync(caCertPath, 'utf8')),
    forge.pki.privateKeyFromPem(fs.readFileSync(caKeyPath, 'utf8')),
    Date.UTC(2026, 11, 3)
  );
  const upstreamTls = tls.createServer({ key: mKey, cert: mCert }, (sock) => {
    sock.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok');
  });
  await new Promise((resolve) => upstreamTls.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstreamTls.address().port;

  const server = startServer({
    port: 0,
    host: '127.0.0.1',
    caCertPath,
    caKeyPath,
    certCacheDir: tmpDir,
    userScript: 'console.log("ttx");',
    nowFn: () => Date.UTC(2026, 11, 3),
    lookupFn: (host, opts, cb) => {
      tunnelCalledFor = host;
      cb(null, '127.0.0.1', 4);
    }
  });

  try {
    await new Promise((resolve) => server.on('listening', resolve));
    const proxyPort = server.address().port;

    // 1. /__tizentubex__/ping health check
    const pingBody = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${proxyPort}${startServer.PING_ROUTE}`, (res) => {
        assert.equal(res.statusCode, 200);
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve(data));
      }).on('error', reject);
    });
    assert.equal(pingBody, 'ok');

    // 2. Ad domain blocked on CONNECT
    await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: 'pagead2.googlesyndication.com:443' });
      req.on('connect', (res) => {
        assert.equal(res.statusCode, 403);
        resolve();
      });
      req.on('error', reject);
      req.end();
    });

    // 3. m.youtube.com tunneled directly (receives upstream's m.youtube.com cert, not MITM www.youtube.com cert)
    await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `m.youtube.com:${upstreamPort}` });
      req.on('connect', (res, socket) => {
        assert.equal(res.statusCode, 200);
        const tlsSock = tls.connect({ socket, rejectUnauthorized: false }, () => {
          const peerCert = tlsSock.getPeerCertificate();
          assert.equal(peerCert.subject.CN, 'm.youtube.com', 'Subdomain m.youtube.com must be tunneled directly, not MITM-ed');
          assert.equal(tunnelCalledFor, 'm.youtube.com');
          tlsSock.end();
          resolve();
        });
        tlsSock.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });

    // 4. <head> injection and conditional cache stripping
    const html = startServer.injectUserScriptTag('<html><head><script src="/app.js"></script></head><body></body></html>');
    assert(html.indexOf('/__tizentubex__/userScript.js') < html.indexOf('/app.js'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstreamTls.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DNS resolver handles IP literals, localhost, hung dns.lookup timeout fallback, and caching (#702)', async () => {
  let lookupCalls = 0;
  let resolve4Calls = 0;
  const resolver = createResolver({
    timeoutMs: 60,
    lookupImpl: (host, opts, cb) => {
      lookupCalls++;
      if (host === 'hung.example.com') {
        return; // simulate libc getaddrinfo hang
      }
      cb(null, '203.0.113.10', 4);
    },
    resolve4Impl: (host, cb) => {
      resolve4Calls++;
      if (host === 'hung.example.com') {
        return cb(null, ['198.51.100.42']);
      }
      cb(new Error('NXDOMAIN'));
    }
  });

  // IP literal fast path
  const ipRes = await new Promise((res, rej) => resolver.resolveHost('1.1.1.1', (e, a, f) => e ? rej(e) : res({ a, f })));
  assert.deepEqual(ipRes, { a: '1.1.1.1', f: 4 });
  assert.equal(lookupCalls, 0);

  // localhost fast path
  const localRes = await new Promise((res, rej) => resolver.resolveHost('localhost', (e, a, f) => e ? rej(e) : res({ a, f })));
  assert.deepEqual(localRes, { a: '127.0.0.1', f: 4 });
  assert.equal(lookupCalls, 0);

  // Hung dns.lookup falls back to UDP resolve4 after timeout
  const hungRes = await new Promise((res, rej) => resolver.resolveHost('hung.example.com', (e, a, f) => e ? rej(e) : res({ a, f })));
  assert.deepEqual(hungRes, { a: '198.51.100.42', f: 4 });
  assert.equal(lookupCalls, 1);
  assert.equal(resolve4Calls, 1);

  // Second call hits TTL cache
  const cachedRes = await new Promise((res, rej) => resolver.resolveHost('hung.example.com', (e, a, f) => e ? rej(e) : res({ a, f })));
  assert.deepEqual(cachedRes, { a: '198.51.100.42', f: 4 });
  assert.equal(lookupCalls, 1);
  assert.equal(resolve4Calls, 1);
});

test('Proxy /__tizentubex__/backup persists and restores settings JSON (#777)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-backup-test-'));
  const { caCertPath, caKeyPath } = createTestCa(tmpDir);
  const backupPath = path.join(tmpDir, 'backup.json');
  const server = startServer({
    port: 0,
    host: '127.0.0.1',
    caCertPath,
    caKeyPath,
    certCacheDir: tmpDir,
    backupPath,
    nowFn: () => Date.UTC(2026, 11, 3)
  });

  try {
    await new Promise((resolve) => server.on('listening', resolve));
    const proxyPort = server.address().port;

    // MITM HTTPS request to www.youtube.com/__tizentubex__/backup
    const connectTls = () => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: 'www.youtube.com:443' });
      req.on('connect', (res, socket) => {
        const tlsSock = tls.connect({ socket, rejectUnauthorized: false }, () => resolve(tlsSock));
        tlsSock.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });

    const sampleSettings = JSON.stringify({ enableAdBlock: true, preferredVideoQuality: '2160p' });
    const postSock = await connectTls();
    const postResp = await new Promise((resolve) => {
      let data = '';
      postSock.on('data', c => data += c.toString('utf8'));
      postSock.on('end', () => resolve(data));
      postSock.write(
        `POST ${startServer.BACKUP_ROUTE} HTTP/1.1\r\nHost: www.youtube.com\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(sampleSettings)}\r\nConnection: close\r\n\r\n${sampleSettings}`
      );
    });
    assert(postResp.includes('200 OK') && postResp.includes('"ok":true'));

    const getSock = await connectTls();
    const getResp = await new Promise((resolve) => {
      let data = '';
      getSock.on('data', c => data += c.toString('utf8'));
      getSock.on('end', () => resolve(data));
      getSock.write(`GET ${startServer.BACKUP_ROUTE} HTTP/1.1\r\nHost: www.youtube.com\r\nConnection: close\r\n\r\n`);
    });
    assert(getResp.includes('200 OK') && getResp.includes('"preferredVideoQuality":"2160p"'));

    // /youtubei/v1/player/ad_break returns clean empty {} JSON instead of erroring
    const adBreakSock = await connectTls();
    const adBreakResp = await new Promise((resolve) => {
      let data = '';
      adBreakSock.on('data', c => data += c.toString('utf8'));
      adBreakSock.on('end', () => resolve(data));
      adBreakSock.write('POST /youtubei/v1/player/ad_break HTTP/1.1\r\nHost: www.youtube.com\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}');
    });
    assert(adBreakResp.includes('200 OK') && adBreakResp.endsWith('{}'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Loopback address guard allows localhost/127.0.0.2 and rejects LAN IPs', () => {
  assert.equal(startServer.isLoopbackAddress('127.0.0.1'), true);
  assert.equal(startServer.isLoopbackAddress('127.0.0.2'), true);
  assert.equal(startServer.isLoopbackAddress('::1'), true);
  assert.equal(startServer.isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(startServer.isLoopbackAddress('192.168.1.50'), false);
  assert.equal(startServer.isLoopbackAddress('10.0.0.5'), false);
});

test('injectUserScriptTag is idempotent and appends cache-buster version when provided', () => {
  const html = '<html><head><title>YouTube</title></head><body></body></html>';
  const once = startServer.injectUserScriptTag(html, '12345');
  assert.equal(once.includes('/__tizentubex__/userScript.js?v=12345'), true);
  const twice = startServer.injectUserScriptTag(once, '12345');
  assert.equal(twice, once, 'injectUserScriptTag must never double-inject userScript.js');
});

test('custom https preserves multiple Set-Cookie headers and handles split chunked 0\\r\\n\\r\\n terminator', async () => {
  const customHttps = require('../standalone/service/utils/https.js');
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-https-test-'));
  let server;
  try {
    const { caCert, caPrivateKey } = createTestCa(tmpDir);
    const hostCert = startServer.createHostCertificate('127.0.0.1', caCert, caPrivateKey, Date.now());
    server = tls.createServer({ key: hostCert.key, cert: hostCert.cert }, (socket) => {
      socket.once('data', () => {
        socket.write(
          'HTTP/1.1 200 OK\r\n' +
          'Transfer-Encoding: chunked\r\n' +
          'Set-Cookie: a=1; Path=/\r\n' +
          'Set-Cookie: b=2; Path=/\r\n' +
          '\r\n' +
          '5\r\nhello\r\n0\r\n'
        );
        setTimeout(() => {
          if (!socket.destroyed) socket.write('\r\n');
        }, 25);
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const result = await new Promise((resolve, reject) => {
      const req = customHttps.get({
        hostname: '127.0.0.1',
        port,
        path: '/',
        rejectUnauthorized: false
      }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk.toString('utf8'); });
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body }));
      });
      req.on('error', reject);
    });

    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.headers['set-cookie'], ['a=1; Path=/', 'b=2; Path=/']);
    assert.equal(result.body, 'hello');
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cobaltProxyServer regenerates cached host certificate when caFingerprint mismatches', async () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-ca-fp-test-'));
  let proxyServer;
  try {
    const { caCert, caPrivateKey, caCertPath, caKeyPath } = createTestCa(tmpDir);
    const staleHostCert = startServer.createHostCertificate('www.youtube.com', caCert, caPrivateKey, Date.now());
    const cacheFile = path.join(tmpDir, 'tizentubex-host-www.youtube.com.json');
    fs.writeFileSync(cacheFile, JSON.stringify({
      cert: staleHostCert.cert,
      key: staleHostCert.key,
      notBefore: staleHostCert.notBefore,
      notAfter: staleHostCert.notAfter,
      caFingerprint: 'stale-fingerprint-mismatch'
    }));

    proxyServer = startServer({
      caCertPath,
      caKeyPath,
      certCacheDir: tmpDir,
      listenHost: '127.0.0.1',
      listenPort: 0
    });
    await new Promise((resolve) => proxyServer.once('listening', resolve));

    const fresh = proxyServer.getValidHostCertificate('www.youtube.com');
    assert.notEqual(fresh.cert, staleHostCert.cert, 'Stale cached cert with mismatched caFingerprint must be regenerated');
    const persisted = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.notEqual(persisted.caFingerprint, 'stale-fingerprint-mismatch');
  } finally {
    if (proxyServer) await new Promise((resolve) => proxyServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
