'use strict';
/** Private typed native pairing for webOS 4.x / Node 0.12. No browser Origin or generic relay. */
var http = require('http');
var https = require('https');
var url = require('url');
var fs = require('fs');
var path = require('path');
var net = require('net');

var MAX_RESPONSE = 65536;
var REQUEST_MS = 12000;
var opaque = /^[A-Za-z0-9_-]{43}$/;

function privateLan(host) {
    if (net.isIP(host) !== 4) return false;
    var parts = host.split('.').map(Number);
    return parts[0] === 10 ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168);
}

function pairingBackend(raw) {
    if (typeof raw !== 'string' || raw.length > 2048 ||
        !/^https?:\/\/[^/?#\\\s]+(?:\/api)?\/?$/.test(raw))
        throw new Error('Invalid pairing server.');
    var target = url.parse(raw);
    if (!target.hostname || target.auth || target.search || target.hash ||
        (target.protocol !== 'https:' && target.protocol !== 'http:') ||
        (target.protocol === 'http:' && !privateLan(target.hostname)) ||
        !/^(\/|\/api\/?|)$/.test(target.pathname || ''))
        throw new Error('Invalid pairing server.');
    return {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        base: target.pathname && target.pathname.indexOf('/api') === 0 ? '/api' : '',
    };
}

// Reuse the frozen C9 trust-store approach: maintained system roots plus the
// public ISRG Root X2. No caller-supplied CA or insecure fallback.
function certificateAuthorities() {
    var roots = fs.readFileSync('/etc/ssl/certs/ca-certificates.crt', 'utf8')
        .match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!roots || !roots.length) throw new Error('System certificate bundle unavailable.');
    return roots.concat(fs.readFileSync(path.join(__dirname, 'isrg-root-x2.pem'), 'utf8'));
}

function validInstance(body) {
    return body && body.service === 'iptvnator' && body.apiVersion === 1 &&
        body.storage === 'server' && typeof body.instanceId === 'string' &&
        body.instanceId.length > 0 && body.instanceId.length <= 256 &&
        (body.auth === 'none' || body.auth === 'token');
}

/** Exact action-derived path, no request URL, headers, token, cookie or redirect supplied by caller. */
function requestPairing(target, action, body, done, transport) {
    var method = action === 'instance' ? 'GET' : 'POST';
    var route = action === 'instance' ? '/v1/instance' :
        action === 'start' ? '/v1/device-pairing/start' :
        action === 'complete' ? '/v1/device-pairing/complete' : null;
    if (!route) throw new Error('Unsupported pairing action.');
    var data = body ? JSON.stringify(body) : '';
    var headers = {Accept: 'application/json'};
    if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(data);
    }
    var options = {
        hostname: target.hostname, port: target.port, path: target.base + route,
        method: method, headers: headers,
    };
    var client = target.protocol === 'https:' ? https : http;
    if (target.protocol === 'https:') {
        options.rejectUnauthorized = true;
        options.servername = target.hostname;
        options.ca = certificateAuthorities();
    }
    var request;
    var timer;
    var finished = false;
    function finish(error, reply) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        done(error, reply);
    }
    try {
        request = (transport || client).request(options, function (response) {
            var status = response.statusCode || 502;
            // Explicitly reject redirects; never send pairing secrets onward.
            if (status >= 300 && status < 400) {
                finish(new Error('Redirect refused.'));
                request.abort();
                return;
            }
            var chunks = [], size = 0;
            response.on('data', function (chunk) {
                size += chunk.length;
                if (size > MAX_RESPONSE) {
                    finish(new Error('Pairing response too large.'));
                    request.abort();
                } else if (!finished) chunks.push(chunk);
            });
            response.on('error', function () { finish(new Error('Pairing response failed.')); });
            response.on('aborted', function () { finish(new Error('Pairing response interrupted.')); });
            response.on('end', function () {
                if (finished) return;
                if (response.complete === false) return finish(new Error('Pairing response interrupted.'));
                if (status < 200 || status >= 300) return finish(null, {status: status, body: {}});
                try {
                    var value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    finish(null, {status: status, body: value});
                } catch (_) {
                    finish(new Error('Invalid pairing response.'));
                }
            });
        });
        request.on('error', function () { finish(new Error('Native pairing connection failed.')); });
        timer = setTimeout(function () {
            finish(new Error('Native pairing request timed out.'));
            request.abort();
        }, REQUEST_MS);
        request.end(data);
    } catch (_) {
        finish(new Error('Native pairing connection failed.'));
    }
    return function () {
        finish(new Error('Pairing cancelled.'));
        if (request) request.abort();
    };
}

function registerNativePairing(service, owningAppId, transport) {
    service.register('libraryPairing', function (message) {
        // sender is the platform-provided application ID, never caller payload.
        if (!owningAppId || message.sender !== owningAppId) {
            message.respond({returnValue: false, errorText: 'Native pairing caller is not the owning app.'});
            return;
        }
        var input = message.payload || {};
        var target;
        var action = input.action;
        try {
            target = pairingBackend(input.backend);
            var fields = action === 'instance' ? ['backend', 'action'] :
                action === 'start' ? ['backend', 'action', 'instanceId'] :
                ['backend', 'action', 'instanceId', 'claimId', 'claimSecret'];
            if (Object.keys(input).some(function (key) { return fields.indexOf(key) < 0; }))
                throw new Error('Unsupported pairing input.');
            if (action !== 'instance' && action !== 'start' && action !== 'complete')
                throw new Error('Invalid pairing action.');
            if (action !== 'instance' &&
                (typeof input.instanceId !== 'string' || !input.instanceId || input.instanceId.length > 256))
                throw new Error('Missing expected library identity.');
            if (action === 'complete' &&
                (typeof input.claimId !== 'string' || typeof input.claimSecret !== 'string' ||
                !opaque.test(input.claimId) || !opaque.test(input.claimSecret)))
                throw new Error('Invalid pairing claim.');
        } catch (_) {
            message.respond({returnValue: false, errorText: 'Invalid native pairing request.'});
            return;
        }
        var finished = false;
        function respond(error, result) {
            if (finished) return;
            finished = true;
            // Do not return raw TLS/HTTP error details or credentials to logs.
            message.respond(error
                ? {returnValue: false, errorText: error.message}
                : {returnValue: true, status: result.status, body: result.body});
        }
        function send(action, body, callback) {
            try { message.cancelPairing = requestPairing(target, action, body, callback, transport); }
            catch (_) { respond(new Error('Native pairing connection failed.')); }
        }
        send('instance', null, function (error, result) {
            if (error) return respond(error);
            if (result.status < 200 || result.status >= 300) return respond(null, result);
            if (!validInstance(result.body)) return respond(new Error('Invalid library identity.'));
            if (action === 'instance') return respond(null, result);
            if (result.body.instanceId !== input.instanceId)
                return respond(new Error('Library identity changed.'));
            // The viewer confirmed this configured server, and we verified
            // its public identity before submitting the corresponding action.
            send(action, action === 'start' ? {name: 'IPTVnator TV'} :
                {claimId: input.claimId, claimSecret: input.claimSecret}, respond);
        });
    }, function (message) {
        if (message.cancelPairing) message.cancelPairing();
    });
}
module.exports = {registerNativePairing: registerNativePairing, pairingBackend: pairingBackend};
