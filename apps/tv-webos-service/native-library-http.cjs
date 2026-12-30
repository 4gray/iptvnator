'use strict';
// The caller cannot control these options. Only the typed native library
// action decoder invokes this internal transport. Old Node 0.12-compatible.
var http = require('http'), https = require('https'), fs = require('fs'), join = require('path').join;
function authorities() {
    var roots = fs.readFileSync('/etc/ssl/certs/ca-certificates.crt', 'utf8')
        .match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!roots || !roots.length) throw new Error('System certificate bundle unavailable.');
    return roots.concat(fs.readFileSync(join(__dirname, 'isrg-root-x2.pem'), 'utf8'));
}
module.exports = function nativeLibraryHttp(target, route, method, headers, body, maxBytes, timeout, callback) {
    var options = {hostname:target.hostname,port:target.port,path:target.base + route,method:method,headers:headers};
    var client = target.protocol === 'https:' ? https : http;
    if (target.protocol === 'https:') {
        options.rejectUnauthorized = true;
        options.servername = target.hostname;
        options.ca = authorities();
    }
    var request, timer, done = false;
    function finish(error,result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        callback(error,result);
    }
    function fail(message, transient) {
        var error = new Error(message);
        if (transient) error.transportUnavailable = true;
        finish(error);
        if (request) request.abort();
    }
    try {
        request = client.request(options, function(response) {
            var status = response.statusCode || 502;
            if (status >= 300 && status < 400) return fail('Redirect refused.');
            var chunks=[], size=0;
            response.on('data',function(chunk) {
                size += chunk.length;
                if (size > maxBytes) fail('Native library response too large.');
                else if (!done) chunks.push(chunk);
            });
            response.on('aborted',function(){fail('Native library response interrupted.');});
            response.on('error',function(){fail('Native library response failed.');});
            response.on('end',function(){
                if (done) return;
                if (response.complete === false) return fail('Native library response interrupted.');
                var text=Buffer.concat(chunks).toString('utf8');
                // The only metadata consumers need is the server ETag, never cookies.
                var metadata = {'content-type':'application/json'};
                var etag = response.headers.etag;
                if (typeof etag === 'string' && /^"[\x21\x23-\x7e]{1,512}"$/.test(etag)) metadata.etag=etag;
                finish(null,{ status:status, body:text, headers:metadata });
            });
        });
        request.on('error',function(error){fail('Native library connection failed.', ['ECONNREFUSED','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','EAI_AGAIN'].indexOf(error && error.code)>=0);});
        timer=setTimeout(function(){fail('Native library request timed out.', true);},timeout);
        request.end(body || '');
    } catch (_) { fail('Native library connection failed.'); }
    return function(){fail('Native library request cancelled.');};
};
