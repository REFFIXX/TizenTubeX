const { writeFileSync, readFileSync, existsSync, statSync, mkdirSync, readdirSync, renameSync, unlinkSync } = require('fs');
const { positiveSerialHex } = require('./cobaltProxyServer.js');
const { pki, md, asn1 } = require('node-forge');
const { createHash } = require('crypto');
const { join } = require('path');
const ogPath = '/usr/apps/com.samsung.tv.cobalt/content/app/cobalt/content';
const oldTizenPath = '/usr/apps/com.samsung.tv.cobalt/content/data';
const newPath = '/home/owner/share/tizentubex-content';
const caCertPath = '/home/owner/share/tizentubex-ca.crt';
const caKeyPath = '/home/owner/share/tizentubex-ca.key';

function copyRecursiveSync(src, dest) {
    const exists = existsSync(src);
    const stats = exists && statSync(src);
    const isDirectory = exists && stats.isDirectory();

    if (isDirectory) {
        if (!existsSync(dest)) {
            mkdirSync(dest);
        }
        readdirSync(src).forEach(function (childItemName) {
            copyRecursiveSync(join(src, childItemName), join(dest, childItemName));
        });
    } else {
        writeFileSync(dest, readFileSync(src));
    }
}

function copyCobaltContent() {
    const pathToUse = existsSync(ogPath) ? ogPath : (existsSync(oldTizenPath) ? oldTizenPath : null);
    if (!pathToUse || !existsSync(pathToUse)) return false;
    try {
        if (existsSync(join(newPath, 'ssl/certs'))) return true;
        const tmpPath = `${newPath}.tmp`;
        copyRecursiveSync(pathToUse, tmpPath);
        if (!existsSync(newPath)) {
            renameSync(tmpPath, newPath);
        } else {
            copyRecursiveSync(tmpPath, newPath);
        }
        return existsSync(join(newPath, 'ssl/certs'));
    } catch (err) {
        return false;
    }
}

function createX509Certificate() {
    try {
        const nowMs = Date.now();
        const minValidEpoch = Date.UTC(2024, 0, 1);
        const maxSafeEpoch = Date.UTC(2037, 11, 31);
        if (existsSync(caCertPath) && existsSync(caKeyPath)) {
            const existing = pki.certificateFromPem(readFileSync(caCertPath, 'utf8'));
            const existingKey = pki.privateKeyFromPem(readFileSync(caKeyPath, 'utf8'));
            if (
                existing &&
                existingKey &&
                existing.validity &&
                (nowMs < minValidEpoch || existing.validity.notBefore.getTime() >= minValidEpoch) &&
                nowMs >= existing.validity.notBefore.getTime() &&
                nowMs < existing.validity.notAfter.getTime()
            ) {
                return existing;
            }
        }
        const keys = pki.rsa.generateKeyPair(2048);
        const caCert = pki.createCertificate();

        const notBeforeMs = Math.max(0, Math.min(nowMs - 60000, minValidEpoch));
        const notAfterMs = Math.min(
            Math.max(nowMs, Date.UTC(2026, 0, 1)) + 10 * 365 * 24 * 60 * 60 * 1000,
            maxSafeEpoch
        );
        caCert.publicKey = keys.publicKey;
        caCert.serialNumber = positiveSerialHex(nowMs);
        caCert.validity.notBefore = new Date(notBeforeMs);
        caCert.validity.notAfter = new Date(notAfterMs);

        const attrs = [
            { name: 'commonName', value: 'TizenTubeX Proxy CA' }
        ];
        caCert.setSubject(attrs);
        caCert.setIssuer(attrs);

        caCert.setExtensions([
            { name: 'basicConstraints', cA: true, critical: true },
            { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
            { name: 'subjectKeyIdentifier' }
        ]);

        caCert.sign(keys.privateKey, md.sha256.create());

        // Convert to PEM format
        const caPemCert = pki.certificateToPem(caCert);
        const caPemPrivateKey = pki.privateKeyToPem(keys.privateKey);

        writeFileSync(caCertPath, caPemCert);
        writeFileSync(caKeyPath, caPemPrivateKey);
        try {
            const cacheDir = '/home/owner/share';
            for (const entry of readdirSync(cacheDir)) {
                if (entry.indexOf('tizentubex-host-') === 0 && entry.endsWith('.json')) {
                    try { unlinkSync(join(cacheDir, entry)); } catch (_) { }
                }
            }
        } catch (_) { }
        return caCert;
    } catch (err) {
        return false;
    }
}

function copyCertToCertFolder(ca, maxSlots = 5) {
    try {
        const certsDir = newPath + '/ssl/certs';

        const pem = pki.certificateToPem(ca);
        const commonName = ca.subject.attributes.find(attribute => attribute.name === 'commonName').value;
        const encodedName = (value, outerSequence) => {
            const oid = asn1.create(
                asn1.Class.UNIVERSAL,
                asn1.Type.OID,
                false,
                asn1.oidToDer('2.5.4.3').getBytes()
            );
            const text = asn1.create(
                asn1.Class.UNIVERSAL,
                asn1.Type.UTF8,
                false,
                value
            );
            const attribute = asn1.create(
                asn1.Class.UNIVERSAL,
                asn1.Type.SEQUENCE,
                true,
                [oid, text]
            );
            const set = asn1.create(
                asn1.Class.UNIVERSAL,
                asn1.Type.SET,
                true,
                [attribute]
            );
            const name = outerSequence
                ? asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [set])
                : set;
            return new Buffer(asn1.toDer(name).getBytes(), 'binary');
        };
        const der = new Buffer(asn1.toDer(pki.distinguishedNameToAsn1(ca.subject)).getBytes(), 'binary');
        const canonicalSubject = encodedName(
            commonName.replace(/\s+/g, ' ').trim().toLowerCase(),
            false
        );
        const hashName = (algorithm, value) => {
            const hex = createHash(algorithm)
                .update(value)
                .digest()
                .readUInt32LE(0)
                .toString(16);
            return ('00000000' + hex).slice(-8);
        };

        const hashes = [
            hashName('sha1', canonicalSubject),
            hashName('md5', der)
        ];

        let allHashesInstalled = true;

        for (const h of hashes) {
            let hashInstalled = false;

            for (let i = 0; i < maxSlots; i++) {
                const file = join(certsDir, `${h}.${i}`);
                try {
                    const existingPem = readFileSync(file, 'utf8');
                    if (existingPem === pem) {
                        hashInstalled = true;
                        break;
                    }
                    try {
                        const existingCert = pki.certificateFromPem(existingPem);
                        const cnAttr = existingCert && existingCert.subject && existingCert.subject.attributes
                            ? existingCert.subject.attributes.find(a => a.name === 'commonName')
                            : null;
                        if (cnAttr && cnAttr.value === 'TizenTubeX Proxy CA') {
                            writeFileSync(file, pem);
                            hashInstalled = true;
                            break;
                        }
                    } catch (_) { }
                } catch {
                    writeFileSync(file, pem);
                    hashInstalled = true;
                    break;
                }
            }

            if (!hashInstalled) allHashesInstalled = false;
        }

        return allHashesInstalled;
    } catch (err) {
        return false;
    }
}

function checkAndSetupCobaltContent() {
    if (!copyCobaltContent()) {
        return false;
    }

    const caCert = createX509Certificate();
    if (!caCert) {
        return false;
    }

    return copyCertToCertFolder(caCert);
}

module.exports = checkAndSetupCobaltContent;
