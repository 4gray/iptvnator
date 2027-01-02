const {test}=require('node:test');
const assert=require('node:assert/strict');
const {registerLinkedProvider}=require('./native-linked-provider.cjs');
const app='com.iptvnator.tv.fixture', instanceId='fixture', key='a'.repeat(43);
const input={backend:'https://library.example/api',instanceId,token:'synthetic-token',deviceKey:key,sourceId:'source',sourceEtag:'"revision"',mode:'server',action:'get_series_info',mediaId:'42'};
function fixture(fast, refusal=200, expected=instanceId, auth="token", sourceId=input.sourceId, lookup){
    const calls=[], handlers={};
    const send=(target,path,method,headers,body,max,timeout,callback,reuse)=>{
        assert.equal(reuse,true); // Only the typed pinned native path opts into pooling.
        calls.push({target,path,method,headers,body});
        let status=200, value;
        if(path==='/v1/instance')value={service:'iptvnator',apiVersion:1,storage:'server',instanceId:expected,auth:auth,capabilities:['xtream-catalogue-v1'].concat(fast?['xtream-linked-provider-meta-v1']:[])};
        else if(path==='/v1/playlists/'+encodeURIComponent(sourceId))value={_id:sourceId,serverUrl:'https://provider.example',username:'synthetic-user',password:'synthetic-pass'};
        else if(path==='/provider-targets')value={targetId:'f'.repeat(64)};
        else {if(path.includes('/provider-meta'))status=refusal; value={payload:{info:{name:'Synthetic series'}}};}
        const timer=setTimeout(()=>callback(null,{status,headers:{etag:'"revision"'},body:JSON.stringify(value)}),80);
        return ()=>clearTimeout(timer);
    };
    registerLinkedProvider({register:(name,handler)=>handlers[name]=handler},app,()=>{throw Error('unexpected chunk')},send,lookup);
    const call=(payload=input,sender=app)=>new Promise(resolve=>handlers.linkedProviderMeta({payload,sender,respond:resolve}));
    return {calls,call};
}
test('advertised exact metadata endpoint requires two HTTP hops instead of six, no provider credential leaves client',async()=>{
    const fast=fixture(true), old=fixture(false);
    const before=Date.now();const result=await fast.call();const fastMs=Date.now()-before;
    const oldStart=Date.now();const previous=await old.call();const oldMs=Date.now()-oldStart;
    assert.equal(result.status,200);assert.equal(result.sourceFenced,true);assert.equal(previous.sourceFenced,undefined);
    assert.equal(fast.calls.length,2);assert.equal(old.calls.length,6);
    assert.equal(fast.calls[1].path,'/v1/playlists/source/provider-meta?action=get_series_info&mediaId=42');
    assert.equal(fast.calls[1].headers['If-Match'],'"revision"');assert.equal(fast.calls[1].headers['X-IPTVnator-Device-Key'],key);
    assert.equal(fast.calls[0].headers['X-IPTVnator-Device-Key'],undefined);
    assert.ok(fast.calls.every(c=>!JSON.stringify(c).includes('synthetic-pass')));
    console.log(`Synthetic 80ms/hop: fast ${fastMs}ms / old ${oldMs}ms`);
});
test('advertised endpoint refusal never falls back to legacy credential route',async()=>{
    const f=fixture(true,412);const r=await f.call();assert.equal(r.status,412);assert.equal(r.sourceFenced,undefined);assert.equal(f.calls.length,2);
});
test('identity change or foreign sender stops before device key or provider request',async()=>{
    const f=fixture(true,200,'foreign');assert.equal((await f.call()).returnValue,false);assert.equal(f.calls.length,1);assert.equal(f.calls[0].headers['X-IPTVnator-Device-Key'],undefined);
    assert.equal((await f.call(input,'foreign.app')).returnValue,false);assert.equal(f.calls.length,1);
});
test('account authentication still uses exact older path with no false server fence',async()=>{
    const f=fixture(true);const r=await f.call({...input,action:'account-default',mediaId:undefined});assert.equal(r.status,200);assert.equal(r.sourceFenced,undefined);assert.equal(f.calls.length,6);
});

test('opaque source IDs stay one canonical path segment in account and metadata requests',async()=>{
    const sourceId='group/synthetic% item';
    const path='/v1/playlists/group%2Fsynthetic%25%20item';
    for (const fast of [true,false]) {
        const f=fixture(fast,200,instanceId,'token',sourceId);
        const request=fast ? {...input,sourceId} : {...input,sourceId,action:'account-default',mediaId:undefined};
        const result=await f.call(request);
        assert.equal(result.status,200);
        const paths=f.calls.map(c=>c.path).filter(p=>p.startsWith('/v1/playlists/'));
        assert.deepEqual(paths,fast ? [path+'/provider-meta?action=get_series_info&mediaId=42'] : [path,path]);
    }
});

test('invalid linked source segments stop before any network request',async()=>{
    const f=fixture(true);
    for(const sourceId of ['','.', '..', 'group/./item', 'group/../item', '/item', 'group/', 'group//item', 'group\\item', 'group\u0000item', ' item', 'item ', 'a'.repeat(513), 'é'.repeat(257)]) {
        const result=await f.call({...input,sourceId});
        assert.equal(result.returnValue,false);
    }
    assert.equal(f.calls.length,0);
});

test('tokenless ordinary auth:none metadata preserves exact modern and legacy source fences',async()=>{
    for(const fast of [true,false]){
        for(const token of ['',undefined]){
            const f=fixture(fast,200,instanceId,'none');
            const r=await f.call({...input,token,deviceKey:undefined});
            assert.equal(r.status,200);
            assert.equal(f.calls.length,fast?2:6);
            assert.ok(f.calls.every(c=>!Object.hasOwn(c.headers,'Authorization')));
            assert.ok(f.calls.every(c=>!Object.hasOwn(c.headers,'X-IPTVnator-Device-Key')));
            if(fast)assert.equal(f.calls[1].headers['If-Match'],'"revision"');
            else assert.equal(f.calls.filter(c=>c.path==='/v1/playlists/source').length,2);
        }
    }
});
test('tokenless protected ordinary connection stops at public identity; Access requires both credentials',async()=>{
    const f=fixture(true);
    const missing=await f.call({...input,token:'',deviceKey:undefined});
    assert.equal(missing.returnValue,false);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].headers.Authorization,undefined);
    for(const bad of [{...input,token:''},{...input,token:undefined},{...input,token:'',deviceKey:'invalid'}]){
        assert.equal((await f.call(bad)).returnValue,false);
    }
    assert.equal(f.calls.length,1);
});

test('linked metadata pins a single LAN address and preserves the HTTP Host throughout', async () => {
    const backend = 'http://library.example.test:3333/api';
    const payload = { ...input, backend, deviceKey: undefined };
    for (const fast of [true, false]) {
        let lookups = 0;
        let address = '192.0.2.1';
        const f = fixture(fast, 200, instanceId, 'token', input.sourceId, (host, family, done) => {
            lookups++;
            assert.equal(host, 'library.example.test');
            assert.equal(family, 4);
            queueMicrotask(() => done(null, address));
        });
        assert.equal((await f.call(payload, 'foreign.app')).returnValue, false);
        assert.equal(lookups, 0);
        assert.equal((await f.call(payload)).returnValue, false);
        assert.equal(f.calls.length, 0);
        address = '10.0.0.42';
        assert.equal((await f.call(payload)).status, 200);
        assert.equal(lookups, 2);
        assert.equal(f.calls.length, fast ? 2 : 6);
        for (const {target, headers} of f.calls) {
            assert.equal(target.hostname, address);
            assert.equal(target.port, '3333');
            assert.equal(target.base, '/api');
            assert.equal(headers.Host, 'library.example.test:3333');
        }
        assert.equal((await f.call({...payload, deviceKey: key})).returnValue, false);
        assert.equal(f.calls.length, fast ? 2 : 6);
    }
});

test('typed legacy account path reuses one exact pinned socket without skipping any of six fences; changed ETag still refuses', async (t) => {
    const http = require('http');
    const nativeHttp = require('./native-library-http.cjs');
    const sockets = new Set(), socketIds = new Map(), requests = [];
    let sourceReads = 0, changeSource = false;
    const server = http.createServer((req, res) => {
        const url = req.url;
        requests.push({ url, socket: socketIds.get(req.socket), host: req.headers.host,
            authorization: req.headers.authorization, instance: req.headers['x-iptvnator-instance-id'] });
        let value;
        if (url.endsWith('/v1/instance')) {
            value = { service:'iptvnator', apiVersion:1, storage:'server', instanceId, auth:'token', capabilities:['xtream-catalogue-v1'] };
        } else if (url.endsWith('/v1/playlists/source')) {
            sourceReads++;
            res.setHeader('ETag', changeSource && sourceReads % 2 === 0 ? '"changed"' : '"revision"');
            value = { _id:'source', serverUrl:'https://provider.example', username:'synthetic-user', password:'synthetic-pass' };
        } else if (url.endsWith('/provider-targets')) {
            value = { targetId:'f'.repeat(64) };
        } else {
            assert.match(url,/^\/api\/xtream\?/);
            value = { account:'fixture' };
        }
        req.resume();
        res.end(JSON.stringify(value));
    });
    server.keepAliveTimeout = 30000;
    server.on('connection',socket=>{
        sockets.add(socket);socketIds.set(socket,socketIds.size+1);
        socket.on('close',()=>sockets.delete(socket));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
    const handlers={}, transport=(target,path,method,headers,body,max,timeout,callback,reuse)=>{
        assert.equal(target.hostname,'10.0.0.42');
        assert.equal(target.base,'/api');
        assert.equal(reuse,true);
        // Test-only loopback mapping; the exact original Host is preserved.
        return nativeHttp({...target,hostname:'127.0.0.1',port:server.address().port},
            path,method,headers,body,max,timeout,callback,reuse);
    };
    registerLinkedProvider({register:(name,handler)=>handlers[name]=handler},app,
        ()=>{throw Error('unexpected chunk');},transport,
        (_host,_family,done)=>done(null,'10.0.0.42'));
    const call=host=>new Promise(resolve=>handlers.linkedProviderMeta({
        payload:{...input,backend:'http://'+host+':3333/api',deviceKey:undefined,action:'account-default',mediaId:undefined},sender:app,respond:resolve
    }));
    const success=await call('first.example.test');
    assert.equal(success.returnValue,true); assert.equal(success.sourceFenced,undefined);
    assert.equal(requests.length,6);
    assert.equal(new Set(requests.map(r=>r.socket)).size,1);
    assert.deepEqual(requests.map(r=>r.url.split('?')[0]),[
        '/api/v1/instance','/api/v1/playlists/source','/api/provider-targets',
        '/api/xtream','/api/v1/instance','/api/v1/playlists/source'
    ]);
    assert.ok(requests.every(r=>r.host==='first.example.test:3333'));
    assert.equal(requests[0].authorization,undefined);assert.equal(requests[4].authorization,undefined);
    assert.ok([1,2,3,5].every(n=>requests[n].authorization==='Bearer '+input.token && requests[n].instance===instanceId));
    changeSource=true;
    const refused=await call('second.example.test');
    assert.equal(refused.returnValue,false);
    assert.equal(requests.length,12);
    assert.equal(new Set(requests.slice(6).map(r=>r.socket)).size,1);
    assert.notEqual(requests[0].socket,requests[6].socket);
    assert.ok(requests.slice(6).every(r=>r.host==='second.example.test:3333'));
});

test('typed continuation cancellation and deadline fence before the reclaimed socket sends another request',async()=>{
    const originalNow=Date.now;
    for(const mode of ['cancel','timeout']){
        let now=1000,calls=0,cancelled=0,handler,cancel;
        Date.now=()=>now;
        try{
            registerLinkedProvider({register:(name,run,stop)=>{handler=run;cancel=stop;}},app,
                ()=>{throw Error('unexpected chunk');},(target,path,method,headers,body,max,timeout,cb,reuse)=>{
                    calls++;assert.equal(path,'/v1/instance');assert.equal(reuse,true);
                    cb(null,{status:200,headers:{},body:JSON.stringify({
                        service:'iptvnator',apiVersion:1,storage:'server',instanceId,auth:'token',capabilities:['xtream-catalogue-v1']
                    })});
                    return ()=>{cancelled++;};
                });
            let resolve;
            const result=new Promise(done=>resolve=done);
            const message={sender:app,payload:{...input,action:'account-default',mediaId:undefined},respond:resolve};
            handler(message);
            assert.equal(calls,1);
            if(mode==='cancel')cancel(message);
            else now+=36000;
            const reply=await result;
            assert.equal(reply.returnValue,false);
            assert.match(reply.errorText,mode==='cancel'?/cancelled/:/timed out/);
            assert.equal(calls,1);
            assert.equal(cancelled,mode==='cancel'?1:0);
            await new Promise(done=>setImmediate(done));
            assert.equal(calls,1);
        } finally { Date.now=originalNow; }
    }
});
