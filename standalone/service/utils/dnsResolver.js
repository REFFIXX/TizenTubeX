"use strict";

var dns = require('dns');
var net = require('net');

var DEFAULT_TIMEOUT_MS = 2500;
var DEFAULT_CACHE_TTL_MS = 60000;
var DEFAULT_CACHE_MAX = 256;

function createResolver(config) {
    var cfg = config || {};
    var timeoutMs = cfg.timeoutMs !== undefined ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
    var cacheTtlMs = cfg.cacheTtlMs !== undefined ? cfg.cacheTtlMs : DEFAULT_CACHE_TTL_MS;
    var cacheMax = cfg.cacheMax !== undefined ? cfg.cacheMax : DEFAULT_CACHE_MAX;
    var lookupImpl = cfg.lookupImpl || dns.lookup;
    var resolve4Impl = cfg.resolve4Impl;
    var nowFn = cfg.nowFn || Date.now;
    var cache = new Map();

    if (!resolve4Impl) {
        if (process.env.TTX_FALLBACK_DNS && typeof dns.Resolver === 'function') {
            try {
                var customResolver = new dns.Resolver();
                customResolver.setServers(process.env.TTX_FALLBACK_DNS.split(',').map(function (s) {
                    return s.trim();
                }).filter(Boolean));
                resolve4Impl = function (host, cb) {
                    customResolver.resolve4(host, cb);
                };
            } catch (_) {
                resolve4Impl = dns.resolve4;
            }
        } else {
            resolve4Impl = dns.resolve4;
        }
    }

    function getCached(hostname) {
        var entry = cache.get(hostname);
        if (!entry) return null;
        if (nowFn() - entry.ts > cacheTtlMs) {
            cache.delete(hostname);
            return null;
        }
        return entry;
    }

    function setCached(hostname, address, family) {
        if (cache.size >= cacheMax) {
            var oldestKey = cache.keys().next().value;
            if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(hostname, { address: address, family: family, ts: nowFn() });
    }

    function resolveHost(hostname, options, callback) {
        var opts = options;
        var cb = callback;
        if (typeof opts === 'function') {
            cb = opts;
            opts = {};
        }
        opts = opts || {};

        if (!hostname || typeof hostname !== 'string') {
            return cb(new Error('DNS resolution failed: empty hostname'));
        }

        var trimmed = hostname.trim();
        var ipFamily = net.isIP(trimmed);
        if (ipFamily) {
            return cb(null, trimmed, ipFamily);
        }

        var lower = trimmed.toLowerCase();
        if (lower === 'localhost' || lower === 'localhost.localdomain') {
            return cb(null, '127.0.0.1', 4);
        }

        var reqFamily = (opts && opts.family) ? opts.family : 4;
        var cacheKey = lower + ':' + reqFamily + ':' + (opts && opts.all ? 'all' : 'one');
        var cached = getCached(cacheKey);
        if (cached) {
            return cb(null, cached.address, cached.family);
        }

        var settled = false;
        var fallbackStarted = false;
        var timer = null;

        function finishWithResult(err, address, family) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (err) return cb(err);
            setCached(cacheKey, address, family || reqFamily);
            cb(null, address, family || reqFamily);
        }

        function tryFallback(primaryReason) {
            if (settled || fallbackStarted) return;
            fallbackStarted = true;
            var fallbackDone = false;
            var fallbackTimer = setTimeout(function () {
                if (fallbackDone || settled) return;
                fallbackDone = true;
                finishWithResult(new Error(
                    'DNS resolution failed for "' + trimmed + '": primary lookup (' + primaryReason + ') and direct UDP fallback timed out after ' + timeoutMs + 'ms'
                ));
            }, timeoutMs);

            try {
                resolve4Impl(trimmed, function (fbErr, addresses) {
                    if (fallbackDone || settled) return;
                    fallbackDone = true;
                    clearTimeout(fallbackTimer);
                    if (!fbErr && Array.isArray(addresses) && addresses.length > 0) {
                        return finishWithResult(null, addresses[0], 4);
                    }
                    var fbReason = fbErr ? fbErr.message : 'no A records returned';
                    finishWithResult(new Error(
                        'DNS resolution failed for "' + trimmed + '": primary=(' + primaryReason + '), fallback=(' + fbReason + ')'
                    ));
                });
            } catch (syncErr) {
                if (fallbackDone || settled) return;
                fallbackDone = true;
                clearTimeout(fallbackTimer);
                finishWithResult(new Error(
                    'DNS resolution failed for "' + trimmed + '": primary=(' + primaryReason + '), fallback=(' + syncErr.message + ')'
                ));
            }
        }

        timer = setTimeout(function () {
            tryFallback('dns.lookup timed out after ' + timeoutMs + 'ms');
        }, timeoutMs);

        try {
            var lookupOpts = opts && opts.all ? { all: true } : { family: reqFamily };
            lookupImpl(trimmed, lookupOpts, function (err, address, family) {
                if (settled) return;
                clearTimeout(timer);
                if (!err && address) {
                    if (Array.isArray(address) && address.length > 0) {
                        if (opts && opts.all) {
                            var sorted = address.slice().sort(function (a, b) {
                                return (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1);
                            });
                            return finishWithResult(null, sorted, sorted[0].family || 4);
                        }
                        var v4 = address.find(function (a) { return a.family === 4; });
                        var chosen = v4 || address[0];
                        return finishWithResult(null, chosen.address, chosen.family || reqFamily);
                    }
                    return finishWithResult(null, address, family || reqFamily);
                }
                tryFallback(err ? err.message : 'empty lookup result');
            });
        } catch (syncLookupErr) {
            clearTimeout(timer);
            tryFallback(syncLookupErr.message);
        }
    }

    function createLookupFn() {
        return function customLookup(hostname, options, callback) {
            var opts = options;
            var cb = callback;
            if (typeof opts === 'function') {
                cb = opts;
                opts = {};
            }
            resolveHost(hostname, opts, function (err, address, family) {
                if (err) return cb(err);
                if (opts && opts.all) {
                    if (Array.isArray(address)) {
                        return cb(null, address);
                    }
                    return cb(null, [{ address: address, family: family || 4 }]);
                }
                if (Array.isArray(address)) {
                    var first = address[0];
                    return cb(null, first ? first.address : address, (first && first.family) || 4);
                }
                cb(null, address, family || 4);
            });
        };
    }

    return {
        resolveHost: resolveHost,
        createLookupFn: createLookupFn,
        clearCache: function () { cache.clear(); }
    };
}

var defaultInstance = createResolver();

module.exports = {
    createResolver: createResolver,
    resolveHost: defaultInstance.resolveHost,
    createLookupFn: defaultInstance.createLookupFn
};
