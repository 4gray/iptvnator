const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {decode,registerNativeAccess,verifiedEndpoint}=require('./native-access.cjs');
const {decodeOperation,registerNativeLibrary}=require('./native-library.cjs');
const app='com.iptvnator.tv.fixture',origin='https://library.example',issuer='https://test.cloudflareaccess.com';
const key='a'.repeat(43),token='synthetic-token';
function fixture(transport){
    const handlers={};registerNativeAccess({register:(name,handler)=>handlers[name]=handler},app,transport);
    function call(name,payload,sender=app){return new Promise(resolve=>handlers[name]({sender,payload,respond:resolve}));}
    return {call};
}
function form(dest=issuer+'/token'){
    return {origin,url:dest,method:'POST',headers:{'content-type':'application/x-www-form-urlencoded;charset=UTF-8'},body:'grant_type=refresh_token&client_id=fixture&refresh_token=synthetic-refresh&resource='+encodeURIComponent(origin)};
}
test('OAuth discovery matches the browser default HTTPS port and keeps other ports and paths distinct', () => {
    const op = decode(form(origin + '/token'));
    const matches = (endpoint) => verifiedEndpoint(
        JSON.stringify({ issuer: origin, token_endpoint: endpoint }), op
    );
    assert.equal(matches(origin + ':443/token'), true);
    assert.equal(matches(origin + ':8443/token'), false);
    assert.equal(matches(origin + ':443/other'), false);
});
test('secure access verifies metadata endpoint before dispatch, never forwards tokens to unverified origins',async()=>{
    const calls=[];
    const api=fixture((target,path,method,headers,body,max,ms,cb)=>{
        calls.push({target,path,method,headers,body});
        process.nextTick(()=>cb(null,{status:200,headers:{},body:path.startsWith('/.well-known/')?JSON.stringify({issuer,token_endpoint:issuer+'/token'}):'{"access_token":"synthetic"}'}));
        return ()=>{};
    });
    const ok=await api.call('secureRequest',form());
    assert.equal(ok.returnValue,true);assert.equal(calls.length,2);
    assert.equal(calls[0].target.hostname,'library.example');assert.equal(calls[0].body,null);assert.equal(calls[0].headers.Authorization,undefined);
    assert.equal(calls[1].target.hostname,'test.cloudflareaccess.com');
    const denied=await api.call('secureRequest',form('https://wrong.cloudflareaccess.com/token'));
    assert.equal(denied.returnValue,false);assert.equal(calls.length,3);
    for(const bad of [form('https://evil.example/token'),{...form(),body:form().body+'&refresh_token=duplicate'},{...form(),headers:{...form().headers,authorization:'Bearer leak'}},{...form(),origin:'https://library.example/api'}])assert.throws(()=>decode(bad));
    const foreign=await api.call('secureRequest',form(),'foreign.app');assert.equal(foreign.returnValue,false);assert.equal(calls.length,3);
});
test('native PKCE proof exact verifier challenge and owning sender, typed OAuth and registration',async()=>{
    const calls=[];
    const api=fixture((target,path,method,headers,body,max,ms,cb)=>{
        calls.push({target,path,method,headers,body});
        process.nextTick(()=>cb(null,{status:path.endsWith('/cloudflare')?204:200,headers:{},body:path.endsWith('/instance')?JSON.stringify({service:'iptvnator',apiVersion:1,storage:'server',instanceId:'fixture'}):''}));
        return ()=>{};
    });
    const proof=await api.call('pkce',{});
    assert.equal(proof.verifier.length,43);assert.equal(proof.challenge,crypto.createHash('sha256').update(proof.verifier).digest('base64url'));
    assert.equal((await api.call('pkce',{},'foreign')).returnValue,false);
    const start={origin,url:origin+'/api/v1/device-pairing/tv-oauth/start',method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({codeChallenge:key,callbackMode:'android'})};
    assert.equal((await api.call('secureRequest',start)).returnValue,true);
    assert.throws(()=>decode({...start,body:JSON.stringify({codeChallenge:key,callbackMode:'android',redirect:'evil'})}));
    const reg={origin,url:origin+'/api/v1/device-pairing/cloudflare',method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-iptvnator-device-key':key,'x-iptvnator-instance-id':'fixture'},body:JSON.stringify({inviteId:key,name:'IPTVnator TV'})};
    assert.equal((await api.call('secureRequest',reg)).status,204);
    assert.equal(calls[1].path,'/api/v1/instance');assert.equal(calls[1].headers['X-IPTVnator-Device-Key'],undefined);
    assert.equal(calls[2].headers['X-IPTVnator-Device-Key'],key);
    assert.equal((await api.call('secureRequest',{...reg,headers:{...reg.headers,'x-iptvnator-instance-id':'wrong'}})).returnValue,false);
    assert.equal(calls.length,4);
});
test('existing-device reauthorization allows only exact empty invite and identity-bound Access check',async()=>{
    const calls=[];
    const api=fixture((target,path,method,headers,body,max,ms,cb)=>{
        calls.push({target,path,method,headers,body});
        process.nextTick(()=>cb(null,{status:path.endsWith('/cloudflare')?403:200,headers:{},body:path.endsWith('/instance')?JSON.stringify({service:'iptvnator',apiVersion:1,storage:'server',instanceId:'fixture'}):'{"code":"revoked"}'}));return ()=>{};
    });
    const reg={origin,url:origin+'/api/v1/device-pairing/cloudflare',method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-iptvnator-device-key':key,'x-iptvnator-instance-id':'fixture'},body:JSON.stringify({inviteId:'',name:'IPTVnator TV'})};
    assert.equal((await api.call('secureRequest',reg)).status,403);
    assert.equal(calls.length,2);assert.equal(calls[1].body,reg.body);assert.equal(calls[1].headers['X-IPTVnator-Device-Key'],key);
    for (const inviteId of [null,'not-an-invite',undefined])assert.throws(()=>decode({...reg,body:JSON.stringify({inviteId,name:'IPTVnator TV'})}));
    assert.equal((await api.call('secureRequest',reg,'foreign')).returnValue,false);
    assert.equal((await api.call('secureRequest',{...reg,headers:{...reg.headers,'x-iptvnator-instance-id':'wrong'}})).returnValue,false);
    assert.equal(calls.length,3);
});
test('native secure reply is owner-bound, chunked with exact offset and discard',async()=>{
    const body='x'.repeat(100000);
    const api=fixture((target,path,method,headers,data,max,ms,cb)=>{process.nextTick(()=>cb(null,{status:200,body,headers:{}}));return ()=>{};});
    const r=await api.call('secureRequest',{origin,url:origin+'/.well-known/oauth-authorization-server',method:'GET',headers:{}});
    assert.equal(r.reply.length,100000);
    assert.equal((await api.call('secureReply',{id:r.reply.id,offset:0},'other')).returnValue,false);
    assert.equal((await api.call('secureReply',{id:r.reply.id,offset:1})).returnValue,false);
    const first=await api.call('secureReply',{id:r.reply.id,offset:0});assert.equal(first.body.length,65536);assert.equal(first.done,false);
    const second=await api.call('secureReply',{id:r.reply.id,offset:65536});assert.equal(first.body+second.body,body);assert.equal(second.done,true);
});
test('typed device key authorizes only HTTPS library routes',()=>{
    const base={backend:origin+'/api',instanceId:'fixture',token:'t'.repeat(1024),deviceKey:key};
    for(const path of ['/v1/instance','/v1/profiles','/v1/playlists?view=meta']){
        const op=decodeOperation({...base,path,method:'GET'});
        assert.equal(op.headers['X-IPTVnator-Device-Key'],key);assert.equal(op.access,true);
    }
    assert.throws(()=>decodeOperation({...base,backend:'http://library.example.test/api',path:'/v1/profiles',method:'GET'},'10.0.0.1'));
    assert.throws(()=>decodeOperation({...base,path:'/evil',method:'GET'}));
});

test('secure library preserves companion base path and fences device key behind identity',async()=>{
    const handlers={},calls=[];
    let instance='different',capabilities=['profiles-v1'];
    registerNativeLibrary({register:(name,handler)=>handlers[name]=handler},app,(target,path,method,headers,body,max,ms,cb)=>{
        calls.push({target,path,method,headers,body});
        process.nextTick(()=>cb(null,{status:200,headers:{},body:path==='/v1/instance'?JSON.stringify({service:'iptvnator',apiVersion:1,storage:'server',auth:'token',instanceId:instance,capabilities}):'{}'}));
        return ()=>{};
    });
    const payload={backend:origin+'/library',instanceId:'fixture',token,deviceKey:key,method:'POST',path:'/v1/profiles/default/unlock',body:'{"pin":"1234"}'};
    const call=()=>new Promise(resolve=>handlers.libraryRequest({sender:app,payload,respond:resolve}));
    assert.equal((await call()).returnValue,false);
    assert.equal(calls.length,1);
    assert.equal(calls[0].target.base,'/library');
    assert.equal(calls[0].headers.Authorization,'Bearer '+token);
    assert.equal(calls[0].headers['X-IPTVnator-Device-Key'],undefined);
    assert.equal(calls[0].body,null);
    instance='fixture';capabilities=[];
    assert.equal((await call()).returnValue,false);
    assert.equal(calls.length,2);
    capabilities=['profiles-v1'];
    assert.equal((await call()).returnValue,true);
    assert.equal(calls.length,4);
    assert.equal(calls[3].target.base,'/library');
    assert.equal(calls[3].path,payload.path);
    assert.equal(calls[3].headers['X-IPTVnator-Device-Key'],key);
    assert.equal(calls[3].body,payload.body);
    // Exercise both the resolved address and the DNS name of the mock LAN server.
    const companion = new URL('http://companion.example.test/library');
    const address = '10.0.0.42';
    for (const host of [address, companion.hostname]) {
        companion.hostname = host;
        assert.throws(() => decodeOperation({...payload, backend: companion.href}, address));
    }
});
