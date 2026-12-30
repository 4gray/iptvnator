const {test}=require('node:test');
const assert=require('node:assert/strict');
const {registerLinkedProvider}=require('./native-linked-provider.cjs');
const app='com.iptvnator.tv.fixture', instanceId='fixture', key='a'.repeat(43);
const input={backend:'https://library.example/api',instanceId,token:'synthetic-token',deviceKey:key,sourceId:'source',sourceEtag:'"revision"',mode:'server',action:'get_series_info',mediaId:'42'};
function fixture(fast, refusal=200, expected=instanceId, auth="token", sourceId=input.sourceId, lookup){
    const calls=[], handlers={};
    const send=(target,path,method,headers,body,max,timeout,callback)=>{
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
