'use strict';
// The caller cannot control these options. Only the typed native library
// action decoder invokes this internal transport. Old Node 0.12-compatible.
var http = require('http'), https = require('https'), fs = require('fs'), join = require('path').join;
var crypto = require('crypto');

// Preserve the previous conservative concurrent request budget only if the
// operating system cannot report a finite descriptor limit or usage.
var UNKNOWN_BUDGET = 4, IDLE_MS = 15000, PRESSURE_RETRY_MS = 50;
function descriptorLimit(text) {
    var match = /^Max open files\s+(\d+)\s+(?:\d+|unlimited)\s+/m.exec(text || '');
    var limit = match && Number(match[1]);
    return limit > 0 && isFinite(limit) ? limit : null;
}
function descriptorHeadroom(limit) {
    // Small reserve for Luna, DNS, logs and other process files. Counts are
    // advisory snapshots, so do not try to consume every available descriptor.
    return Math.min(Math.max(1, limit - 1), Math.max(8, Math.ceil(limit * 0.02)));
}
function authorities(files, callback) {
    var missing=false, roots, extra, remaining=2, failureCode=null;
    function loaded(error,text,isSystem) {
        if (error){
            missing=true;
            // Either read may finish last. Prefer memory pressure, then
            // descriptor pressure, over an unrelated missing bundle.
            if (!memoryPressure(failureCode) && (!failureCode || resourcePressure(error)))
                failureCode=errorCode(error);
        }
        else if (isSystem) roots=text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
        else extra=text;
        if (--remaining!==0) return;
        if (missing || !roots || !roots.length || !extra){
            var failure=new Error('System certificate bundle unavailable.');
            failure.code=failureCode||'INVALID_CA_BUNDLE';return callback(failure);
        }
        roots=roots.concat(extra);
        callback(null,roots,crypto.createHash('sha256').update(JSON.stringify(roots)).digest('hex'));
    }
    files.readFile('/etc/ssl/certs/ca-certificates.crt','utf8',function(error,text){loaded(error,text,true);});
    files.readFile(join(__dirname,'isrg-root-x2.pem'),'utf8',function(error,text){loaded(error,text,false);});
}
function monotonic() {
    var time=process.hrtime();
    return time[0]*1000+time[1]/1000000;
}
function errorCode(error) {
    return error && typeof error.code==='string' && /^[A-Z0-9_]{1,80}$/.test(error.code)?error.code:null;
}
function resourcePressure(error) {
    return error && ['EMFILE','ENFILE','ENOMEM','ENOBUFS'].indexOf(error.code)>=0;
}
function memoryPressure(code) {
    return code==='ENOMEM'||code==='ENOBUFS';
}
function routeClass(route) {
    if (/\/v1\/instance(?:\?|$)/.test(route)) return 'instance';
    if (/\/v1\/profiles\/[^/]+\/unlock(?:\?|$)/.test(route)) return 'profile-unlock';
    if (/\/v1\/profiles(?:\?|$)/.test(route)) return 'profiles';
    if (/\/catalog(?:\?|$)/.test(route)) return 'catalog';
    if (/\/provider-meta(?:\?|$)/.test(route)) return 'provider-meta';
    return 'other';
}
function diagnosticObserver(explicit) {
    var observer=typeof explicit==='function'?explicit:process.env.IPTVNATOR_NATIVE_HTTP_DIAGNOSTICS==='1'?
        function(event){console.log('IPTVNATOR_NATIVE_HTTP '+JSON.stringify(event));}:null;
    return observer?function(event){try{observer(event);}catch(_){/* Diagnostic only. */}}:null;
}
/** One request lane for this service. The OS determines new connection
 * admission, not per-origin hard-coded socket counts. Reserve an outstanding
 * request even if it may reuse a socket: a peer can close an idle socket
 * before assignment. Resample on completion/pressure rather than tight polling.
 * All reads are asynchronous and the caller's original timeout includes waiting. */
function availableMemory(text) {
    var match = /^MemAvailable:\s+(\d+)\s+kB\s*$/m.exec(text || '') ||
        /^MemFree:\s+(\d+)\s+kB\s*$/m.exec(text || '');
    var bytes = match && Number(match[1]) * 1024;
    return match && bytes >= 0 && isFinite(bytes) ? bytes : null;
}
var SOCKET_RESERVE=256*1024, SMALL_BODY_RESERVE=65536;
// If memory cannot be measured, preserve the previous four-response worst
// case (16 MiB each plus the largest shared decoding workspace).
var UNKNOWN_MEMORY_BUDGET=(UNKNOWN_BUDGET+3)*16*1024*1024;
function admission(files, retireIdle, report) {
    var queue=[], live=[], waitingBodies=[], active=0, sampling=false, timer=null;
    var memoryBudget=UNKNOWN_MEMORY_BUDGET,memorySampleAt=0,measuredMemory=false;
    var limitKnown=false,softLimit=null,limitError=null,snapshotSlots=0,snapshotMeasured=false,snapshotKnownFd=false,snapshotKnownMemory=false,snapshotId=0,snapshotAt=0,timerAt=0,snapshotDebt=0;
    // The previous known working width is a starting point, not a ceiling.
    var width=UNKNOWN_BUDGET,lastGrowth=0,backoffUntil=0,identityRtt=0,slow=0;
    function needsSample() {
        return queue.length || waitingBodies.length ||
            live.some(function(job){return job.streaming;});
    }
    function schedule(delay) {
        if (!needsSample() || sampling) return;
        var at=monotonic()+delay;
        if (timer!==null) {
            if (timerAt<=at) return;
            clearTimeout(timer);
        }
        timerAt=at;
        timer=setTimeout(function(){timer=null;sample();},delay);
    }
    function sample() {
        if (!needsSample() || sampling) return;
        var started=monotonic();
        if (canReuseSnapshot(started)) {
            // New admissions consume this snapshot's remaining descriptor
            // reservations. A release alone cannot restore them: a keep-alive
            // socket may still occupy its descriptor.
            return admit(snapshotCapacity(),snapshotMeasured);
        }
        sampling=true;
        function readSignals(limitMs) {
            var fdStart=monotonic(), memoryStart=fdStart, fdMs=null, memMs=null,fdError=null,memError=null;
            var descriptors=null, bytes=null, pressure=false, remaining=softLimit?2:1;
            function complete() {
                if (--remaining!==0) return;
                if (pressure) return constrained('fd-or-memory',pressure);
                // A transport failure may have invalidated memory while
                // these asynchronous resource reads were still pending.
                if (started<memorySampleAt) return admit(0,false);
                var knownFd=!!softLimit && descriptors!==null;
                var slots=knownFd ?
                    softLimit-descriptorHeadroom(softLimit)-descriptors-active :
                    UNKNOWN_BUDGET-active;
                var descriptorPressure=knownFd && slots<=0;
                if (descriptorPressure) limitKnown=false;
                memorySampleAt=monotonic();
                if (bytes===null) {
                    memoryBudget=measuredMemory?Math.min(memoryBudget,UNKNOWN_MEMORY_BUDGET):UNKNOWN_MEMORY_BUDGET;
                    slots=Math.min(slots,UNKNOWN_BUDGET-active);
                } else {
                    measuredMemory=true;
                    memoryBudget=Math.max(0,bytes-Math.max(4*1024*1024,Math.floor(bytes/10)));
                }
                // Debt belongs to one sampling interval. During fallback keep
                // the last lower budget (including zero) and live reservations,
                // but do not accumulate every completed request indefinitely.
                snapshotDebt=0;
                var freeBytes=remainingMemory();
                if (descriptorPressure || freeBytes<0 ||
                    (queue.length && freeBytes<initialCost(queue[0]))) shrink();
                snapshotSlots=Math.max(0,slots);
                snapshotKnownFd=knownFd; snapshotKnownMemory=bytes!==null;
                snapshotMeasured=knownFd && snapshotKnownMemory;
                snapshotAt=memorySampleAt; snapshotId++;
                if (report) report({event:'resource',id:snapshotId,limitMs:limitMs,fdMs:fdMs,memMs:memMs,
                    descriptorLimit:softLimit,openDescriptors:descriptors,availableKiB:bytes===null?null:Math.floor(bytes/1024),
                    limitError:limitError,fdError:fdError,memError:memError,
                    active:active,width:width,slots:snapshotSlots,totalMs:monotonic()-started});
                admit(snapshotCapacity(),snapshotMeasured);
            }
            if (softLimit) files.readdir('/proc/self/fd',function(error,values) {
                fdMs=monotonic()-fdStart;
                fdError=errorCode(error);
                if (resourcePressure(error) && !memoryPressure(pressure)) pressure=fdError;
                else if (!error && Array.isArray(values)) descriptors=values.length;
                complete();
            });
            files.readFile('/proc/meminfo','utf8',function(error,text) {
                memMs=monotonic()-memoryStart;
                memError=errorCode(error);
                if (resourcePressure(error) && !memoryPressure(pressure)) pressure=memError;
                else if (!error) bytes=availableMemory(text);
                complete();
            });
        }
        if (limitKnown) return readSignals(null);
        files.readFile('/proc/self/limits','utf8',function(error,text) {
            if (resourcePressure(error)) return constrained('limit',errorCode(error));
            // Soft RLIMIT belongs to this process, not the TV model. Cache it
            // for this service epoch; actual pressure invalidates it.
            softLimit=error?null:descriptorLimit(text);limitError=errorCode(error);
            limitKnown=true;
            readSignals(monotonic()-started);
        });
    }
    function snapshotHorizon() {
        // Resource-only sampling horizon, never a response or authorization
        // cache. Adapt to observed cheap identity RTT; cap freshness at a
        // short service-local second, and do not extend unknown measurements.
        return snapshotMeasured?Math.max(250,Math.min(1000,identityRtt*3)):PRESSURE_RETRY_MS;
    }
    function canReuseSnapshot(now) {
        if(!snapshotAt || now-snapshotAt>=snapshotHorizon()) return false;
        // Any new growth wave or larger unreserved body needs a fresh sample.
        if(waitingBodies.length && now-memorySampleAt>=PRESSURE_RETRY_MS) return false;
        if(snapshotMeasured&&queue.length&&active>=width&&now>=backoffUntil&&now-lastGrowth>=PRESSURE_RETRY_MS) return false;
        if(queue.length&&(snapshotCapacity()<=0||remainingMemory()<initialCost(queue[0]))) return false;
        // Retired body/connection resources may still await GC or remain idle.
        // Their debt is conservatively reserved until the next resource check.
        if(remainingMemory()<Math.max(SOCKET_RESERVE,bodyUsage().largest)) return false;
        return true;
    }
    function snapshotCapacity() {
        if(!snapshotKnownFd) return Math.max(0,UNKNOWN_BUDGET-active);
        return snapshotKnownMemory?snapshotSlots:Math.min(snapshotSlots,UNKNOWN_BUDGET-active);
    }
    function shrink() {
        width=Math.max(1,Math.floor(width/2));
        lastGrowth=monotonic();
        backoffUntil=lastGrowth+Math.max(PRESSURE_RETRY_MS,identityRtt*2);
        retireIdle();
    }
    function invalidateResources(stage,code) {
        if(report)report({event:'resource-pressure',stage:stage,errorCode:code});
        // Descriptor exhaustion invalidates FD reservations, but is not a
        // measurement of available memory. Keep the prior memory budget so
        // unavailable meminfo can recover conservatively after EMFILE/ENFILE.
        // A genuine memory-pressure signal still requires fresh measurement.
        if(memoryPressure(code)){
            memoryBudget=0; memorySampleAt=monotonic(); measuredMemory=true;
        }
        limitKnown=false;softLimit=null;snapshotAt=0;snapshotSlots=0;
        shrink();
    }
    function constrained(stage,code) {
        invalidateResources(stage,code);
        admit(0,false);
    }
    function bodyUsage() {
        var total=0,largest=0;
        live.forEach(function(job){
            total+=job.bodyBytes; largest=Math.max(largest,job.bodyBytes);
        });
        // All responses can buffer chunks concurrently, but JavaScript joins
        // and decodes only one completed body at a time. Reserve one shared
        // worst-case join + UTF-16 decode, not the theoretical route maximum
        // multiplied by every request waiting for headers.
        return {total:total,largest:largest};
    }
    function remainingMemory() {
        var usage=bodyUsage();
        return memoryBudget-snapshotDebt-active*SOCKET_RESERVE-usage.total-3*usage.largest;
    }
    function claimBody(job,size) {
        if (!job.active) return false;
        if (size<=job.bodyBytes){job.bodyBytes=size;return true;}
        var usage=bodyUsage();
        var extra=size-job.bodyBytes+3*Math.max(0,size-usage.largest);
        if (extra>0 && extra>remainingMemory()) return false;
        job.bodyBytes=size;
        return true;
    }
    function grantWaitingBodies() {
        // Finish already opened responses before opening more sockets. A
        // large paused body must not stall an independently admissible small
        // one; do not admit new socket work while any body still waits.
        for (var i=0;i<waitingBodies.length;) {
            var next=waitingBodies[i];
            if (!next.job.active) {waitingBodies.splice(i,1);continue;}
            if (!claimBody(next.job,next.size)) {i++;continue;}
            waitingBodies.splice(i,1);
            next.ready();
            i=0;
        }
        return waitingBodies.length===0;
    }
    function admit(capacity, measured) {
        sampling=false;
        if (!grantWaitingBodies()) {
            shrink();
            return schedule(PRESSURE_RETRY_MS);
        }
        var now=monotonic();
        if (measured && queue.length && active>=width && now>=backoffUntil &&
            now-lastGrowth>=PRESSURE_RETRY_MS && remainingMemory()>=SOCKET_RESERVE) {
            width+=Math.min(width,queue.length);
            lastGrowth=now;
        }
        var slots=Math.max(0,Math.min(capacity,width-active));
        while (slots>0 && queue.length && remainingMemory()>=initialCost(queue[0])) {
            slots--;if(snapshotKnownFd)snapshotSlots--;
            startJob(queue.shift());
        }
        schedule(PRESSURE_RETRY_MS);
    }
    function initialCost(job) {
        var usage=bodyUsage();
        return SOCKET_RESERVE+job.bodyBytes+3*Math.max(0,job.bodyBytes-usage.largest);
    }
    function removeWaiting(job) {
        waitingBodies=waitingBodies.filter(function(entry){return entry.job!==job;});
    }
    function startJob(job) {
        active++; live.push(job);
        var started=monotonic();
        job.start(function(success,pressure) {
            if (!job.active) return;
            job.active=false; active--;
            // Do not assume a decoded body, socket or Buffer has already been
            // reclaimed. Track conservative actual bytes, not route maxima.
            snapshotDebt+=SOCKET_RESERVE+4*job.receivedBytes;
            removeWaiting(job); live.splice(live.indexOf(job),1);
            if (pressure) invalidateResources('transport',pressure);
            if (job.identity && success) observeIdentity(monotonic()-started);
            schedule(0);
        },{
            // Known lengths can be paused at headers until a bounded body
            // lease is available. This wait shares the original deadline.
            wait:function(size,ready) {
                if (!job.active) return;
                if (size<=job.bodyBytes){claimBody(job,size);return ready();}
                if (!waitingBodies.length && monotonic()-memorySampleAt<PRESSURE_RETRY_MS && claimBody(job,size)) return ready();
                waitingBodies.push({job:job,size:size,ready:ready});
                schedule(0);
            },
            // Unknown/chunked bodies reserve actual incoming bytes before
            // retaining them. Do not pause every partial body indefinitely:
            // under pressure fail explicitly, retire its memory, never truncate.
            stream:function() { job.streaming=true; schedule(0); },
            snapshot:function(){return snapshotId;},
            grow:function(size) {
                if (size<=job.bodyBytes){if(job.active)job.receivedBytes=size;return job.active;}
                if(job.streaming&&monotonic()-memorySampleAt>=PRESSURE_RETRY_MS){snapshotAt=0;schedule(0);}
                var granted=claimBody(job,size);
                if (!granted) shrink();
                else job.receivedBytes=size;
                return granted;
            }
        });
    }
    function observeIdentity(ms) {
        ms=Math.max(1,ms);
        if (!identityRtt) identityRtt=ms;
        if (ms>identityRtt*2) {
            if (++slow>=3) {
                width=Math.max(1,Math.floor(width/2));
                lastGrowth=monotonic(); backoffUntil=lastGrowth+Math.max(PRESSURE_RETRY_MS,ms*2);
                slow=0; identityRtt=ms;
            }
        } else {
            slow=0; identityRtt=identityRtt*0.8+ms*0.2;
        }
    }
    return function(start,identity,maxBytes) {
        var job={start:start,active:true,bodyBytes:Math.min(maxBytes,SMALL_BODY_RESERVE),receivedBytes:0,streaming:false,identity:identity};
        queue.push(job);
        schedule(0);
        return function() {
            var index=queue.indexOf(job);
            if (index>=0) queue.splice(index,1);
            if (!needsSample() && timer!==null) {clearTimeout(timer);timer=null;}
        };
    };
}
/** Exact origin, DNS-pinned address, original Host and current TLS roots.
 * Only opted-in library requests pool sockets; OAuth and the legacy provider
 * transport retain their existing nonpooled behavior. No response or
 * authorization is cached. Idle pooled sockets yield on descriptor pressure. */
function createPoolManager(idleMs) {
    var pools = Object.create(null);
    function retire(key, entry) {
        if (pools[key] !== entry || entry.active) return false;
        delete pools[key];
        clearTimeout(entry.timer);
        entry.agent.destroy();
        return true;
    }
    return {
        acquire:function(target,options,client,trustKey) {
            var key=crypto.createHash('sha256').update(JSON.stringify([
                target.protocol,target.hostname,target.port,target.base,target.host||'',
                options.servername||'',trustKey||''
            ])).digest('hex');
            var entry=pools[key];
            if (!entry) {
                // Global admission reserves descriptors before allocating any
                // socket, including a new origin. Do not add a second arbitrary
                // per-origin clamp or a bypass when the origin count grows.
                entry={agent:new client.Agent({keepAlive:true,maxSockets:Infinity,maxFreeSockets:Infinity}),active:0,timer:null};
                pools[key]=entry;
            }
            clearTimeout(entry.timer);
            entry.active++;
            return {agent:entry.agent,release:function() {
                if (--entry.active !== 0) return;
                entry.timer=setTimeout(function(){retire(key,entry);},idleMs);
                if(entry.timer.unref)entry.timer.unref();
            }};
        },
        retireIdle:function() {
            Object.keys(pools).forEach(function(key) {
                var entry = pools[key];
                if (retire(key,entry)) return;
                // Some requests may still be active; release only free sockets.
                Object.keys(entry.agent.freeSockets || {}).forEach(function(name) {
                    entry.agent.freeSockets[name].slice().forEach(function(socket){socket.destroy();});
                });
            });
        }
    };
}

function createNativeLibraryHttp(files, idleMs, observer) {
    var pools = createPoolManager(idleMs === undefined ? IDLE_MS : idleMs);
    var report=diagnosticObserver(observer), enqueue=admission(files,pools.retireIdle,report);
    var pendingAuthorities=null,requestId=0,seenSockets=report&&typeof WeakMap==='function'?new WeakMap():null;
    function sharedAuthorities(callback) {
        if (pendingAuthorities){pendingAuthorities.push(callback);return;}
        pendingAuthorities=[callback];
        authorities(files,function(error,roots,trustKey){
            var waiters=pendingAuthorities;pendingAuthorities=null;
            waiters.forEach(function(waiter){waiter(error,roots,trustKey);});
        });
    }
    return function nativeLibraryHttp(target, route, method, headers, body, maxBytes, timeout, callback, reuse) {
        var options = {hostname:target.hostname,port:target.port,path:target.base + route,method:method,headers:headers};
        var client = target.protocol === 'https:' ? https : http;
        var request,timer,done=false,pooled,release,lease,cancelQueued,trustKey,pressure=false;
        var started=report?monotonic():0,trace=report?{event:'request',id:++requestId,route:routeClass(route),method:method,admissionMs:null,caMs:null,socketMs:null,connectMs:null,tlsMs:null,headersMs:null,bodyLeaseMs:null,bytes:0,status:null}:null;
        function finish(error,result) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (cancelQueued) cancelQueued();
            if (error && request) request.abort();
            if (pooled) pooled.release();
            if (trace){trace.totalMs=monotonic()-started;trace.failed=!!error;trace.outcome=error?error.message:'ok';trace.transient=!!(error&&error.transportUnavailable);report(trace);}
            try { callback(error,result); } finally { if (release) release(!error,pressure); }
        }
        function fail(message, transient) {
            var error = new Error(message);
            if (transient) error.transportUnavailable = true;
            finish(error);
        }
        function recordFailure(error) {
            if (done) return;
            if (trace) trace.errorCode=errorCode(error);
            if (resourcePressure(error)) pressure=error.code;
        }
        function onResponse(response) {
            var status=response.statusCode || 502;
            if(trace){trace.status=status;trace.headersMs=monotonic()-started;}
            if (status>=300 && status<400) return fail('Redirect refused.');
            var value=response.headers['content-length'];
            var declared=method==='HEAD' || status===204 ? 0 :
                !response.headers['transfer-encoding'] && typeof value==='string' && /^\d+$/.test(value)
                    ? Number(value) : null;
            if (declared!==null && (!isFinite(declared) || declared>maxBytes))
                return fail('Native library response too large.');
            var chunks=[],size=0;
            response.on('aborted',function(){fail('Native library response interrupted.');});
            response.on('error',function(error){
                recordFailure(error);
                fail('Native library response failed.',pressure);
            });
            function consume() {
                if (done) return;
                if(trace){trace.bodyLeaseMs=monotonic()-started;trace.bodyResourceSnapshot=lease.snapshot();}
                response.on('data',function(chunk) {
                    if (done) return;
                    size+=chunk.length;if(trace)trace.bytes=size;
                    if (size>maxBytes || (declared!==null && size>declared))
                        return fail('Native library response too large.');
                    if (!lease.grow(size)) return fail('Native library response memory pressure.',true);
                    chunks.push(chunk);
                });
                response.on('end',function() {
                    if (done) return;
                    if (response.complete===false || (declared!==null && size!==declared))
                        return fail('Native library response interrupted.');
                    var text=Buffer.concat(chunks).toString('utf8');
                    chunks.length=0;if(trace)trace.decodeMs=monotonic()-started;
                    // The only metadata consumers need is the server ETag, never cookies.
                    var metadata={'content-type':'application/json'};
                    var etag=response.headers.etag;
                    if (typeof etag==='string' && /^"[\x21\x23-\x7e]{1,512}"$/.test(etag)) metadata.etag=etag;
                    finish(null,{status:status,body:text,headers:metadata});
                });
                response.resume();
            }
            response.pause();
            if (declared===null) {lease.stream();consume();}
            else lease.wait(declared,consume);
        }
        function send() {
            if (done) return;
            try {
                if (reuse === true) {
                    pooled=pools.acquire(target,options,client,trustKey);
                    options.agent=pooled.agent;
                } else options.agent=false;
                request = client.request(options,onResponse);
                if(trace){request.once('finish',function(){trace.requestFinishMs=monotonic()-started;});request.on('socket',function(socket){
                    trace.socketMs=monotonic()-started;
                    trace.reused=request.reusedSocket===true||(seenSockets&&seenSockets.has(socket))?true:socket.connecting===true?false:null;
                    if(seenSockets)seenSockets.set(socket,true);
                    if(socket.connecting){socket.once('connect',function(){trace.connectMs=monotonic()-started;});socket.once('secureConnect',function(){trace.tlsMs=monotonic()-started;});}
                });}
                request.on('error',function(error){
                    recordFailure(error);
                    fail('Native library connection failed.',pressure || ['ECONNREFUSED','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','EAI_AGAIN'].indexOf(error && error.code)>=0);
                });
                request.end(body || '');
            } catch (error) {
                recordFailure(error);
                fail('Native library connection failed.',pressure);
            }
        }
        timer=setTimeout(function(){fail('Native library request timed out.',true);},timeout);
        cancelQueued=enqueue(function(retire, bodyLease) {
            release=retire; lease=bodyLease;
            if(trace){trace.admissionMs=monotonic()-started;trace.resourceSnapshot=lease.snapshot();}
            if (done) return retire();
            if (target.protocol !== 'https:') return send();
            options.rejectUnauthorized = true;
            options.servername = target.hostname;
            var caStarted=trace?monotonic():0;
            sharedAuthorities(function(error,roots,key) {
                if (done) return;
                if(trace)trace.caMs=monotonic()-caStarted;
                if (error){
                    recordFailure(error);
                    return fail('System certificate bundle unavailable.',pressure);
                }
                options.ca=roots;trustKey=key;
                send();
            });
        },method==='GET' && route==='/v1/instance',maxBytes);
        return function(){fail('Native library request cancelled.');};
    };
}
// Temporary rollback for performance reports on older service runtimes.
// Retain the original transport and every validation on the rollback path.
function legacyAuthorities() {
    var roots = fs.readFileSync('/etc/ssl/certs/ca-certificates.crt', 'utf8')
        .match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!roots || !roots.length) throw new Error('System certificate bundle unavailable.');
    return roots.concat(fs.readFileSync(join(__dirname, 'isrg-root-x2.pem'), 'utf8'));
}
function legacyNativeLibraryHttp(target, route, method, headers, body, maxBytes, timeout, callback) {
    var options = {hostname:target.hostname,port:target.port,path:target.base + route,method:method,headers:headers};
    var client = target.protocol === 'https:' ? https : http;
    if (target.protocol === 'https:') {
        options.rejectUnauthorized = true;
        options.servername = target.hostname;
        options.ca = legacyAuthorities();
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
}
module.exports=process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS==='1'?
    legacyNativeLibraryHttp:createNativeLibraryHttp(fs);
module.exports.createNativeLibraryHttp=createNativeLibraryHttp;
module.exports.descriptorLimit=descriptorLimit;
module.exports.descriptorHeadroom=descriptorHeadroom;
module.exports.availableMemory=availableMemory;
