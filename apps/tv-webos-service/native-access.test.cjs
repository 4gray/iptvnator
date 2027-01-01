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

function libraryLaneFixture(){
    const methods={},cancelers={},calls=[];
    registerNativeLibrary({register:(name,handler,cancel)=>{methods[name]=handler;cancelers[name]=cancel;}},app,
        (target,path,method,headers,body,max,ms,cb)=>{
            const entry={target,path,method,headers,body,cb,cancelled:false};
            calls.push(entry);
            return ()=>{entry.cancelled=true;cb(new Error('cancelled transport'));};
        });
    function start(patch={}) {
        const payload={backend:origin+'/library',instanceId:'fixture',token,deviceKey:key,method:'GET',path:'/v1/profiles',...patch};
        let resolve;
        const result=new Promise(done=>resolve=done);
        const message={sender:app,payload,respond:resolve};
        methods.libraryRequest(message);
        return {result,cancel:()=>cancelers.libraryRequest(message)};
    }
    const reply=(entry,instance='fixture',capabilities=['profiles-v1'])=>entry.cb(null,{
        status:200,headers:{},body:entry.path==='/v1/instance'?
            JSON.stringify({service:'iptvnator',apiVersion:1,storage:'server',auth:'token',instanceId:instance,capabilities}):'{}'
    });
    return {calls,start,reply};
}

test('native resume preview accepts only exact scoped bounded GET with strong source fence',()=>{
    const route='/v1/activity/sources/source%2Fid/resume-preview';
    const valid={backend:origin+'/library',instanceId:'fixture',token,deviceKey:key,method:'GET',path:route+'?scope=profile%3A01234567-0123-0123-0123-0123456789ab&limit=13&cursor=abc_DEF-123',ifMatch:'"source-generation"'};
    const op=decodeOperation(valid);
    assert.equal(op.path,valid.path);
    assert.equal(op.headers['If-Match'],valid.ifMatch);
    assert.equal(op.resumePreview,true);
    assert.equal(op.method,'GET');
    assert.equal(op.body,undefined);
    assert.equal(decodeOperation({...valid,path:route+'?scope=shared&limit=1'}).resumePreview,true);
    assert.equal(decodeOperation({...valid,path:route+'?scope=shared&limit=32'}).resumePreview,true);
    for(const bad of [
        {...valid,path:route},
        {...valid,path:route+'?limit=13'},
        {...valid,path:route+'?scope=shared'},
        {...valid,path:route+'?scope=profile%3Aother&limit=13'},
        {...valid,path:route+'?scope=shared&scope=shared&limit=13'},
        {...valid,path:route+'?scope=shared&limit=0'},
        {...valid,path:route+'?scope=shared&limit=33'},
        {...valid,path:route+'?scope=shared&limit=01'},
        {...valid,path:route+'?scope=shared&limit=13&extra=1'},
        {...valid,path:route+'?scope=shared&limit=13&cursor='},
        {...valid,path:route+'?scope=shared&limit=13&cursor=a%2Fb'},
        {...valid,path:route+'?scope=shared&limit=13&cursor='+'x'.repeat(513)},
        {...valid,path:'/v1/activity/sources/../resume-preview?scope=shared&limit=13'},
        {...valid,ifMatch:undefined},
        {...valid,ifMatch:'W/"source"'},
        {...valid,ifMatch:'*'},
        {...valid,ifNoneMatch:'*'},
        {...valid,method:'POST',body:'{}'},
        {...valid,body:'{}'},
        {...valid,requireCatalogueFence:true}
    ])assert.throws(()=>decodeOperation(bad),undefined,JSON.stringify(bad));
});

test('native resume preview checks fresh identity and capability before scoped request; fallback and cancellation stay intact',async()=>{
    const lane=libraryLaneFixture();
    const preview={path:'/v1/activity/sources/source/resume-preview?scope=shared&limit=13',ifMatch:'"source-generation"'};
    const cap=['activity-resume-preview-v1'];
    const older=lane.start(preview);
    lane.reply(lane.calls[0],'fixture',[]);
    assert.equal((await older.result).returnValue,false);
    assert.equal(lane.calls.length,1);
    const replaced=lane.start(preview);
    lane.reply(lane.calls[1],'replaced',cap);
    assert.equal((await replaced.result).returnValue,false);
    assert.equal(lane.calls.length,2);
    const request=lane.start(preview);
    assert.equal(lane.calls[2].path,'/v1/instance');
    assert.equal(lane.calls[2].headers['If-Match'],undefined);
    assert.equal(lane.calls[2].headers['X-IPTVnator-Device-Key'],undefined);
    lane.reply(lane.calls[2],'fixture',cap);
    assert.equal(lane.calls.length,4);
    assert.equal(lane.calls[3].path,preview.path);
    assert.equal(lane.calls[3].headers['If-Match'],preview.ifMatch);
    assert.equal(lane.calls[3].headers['X-IPTVnator-Device-Key'],key);
    assert.equal(lane.calls[3].body,undefined);
    lane.calls[3].cb(null,{status:412,headers:{},body:'{}'});
    assert.equal((await request.result).status,412);
    const pending=lane.start(preview);
    pending.cancel();
    assert.equal((await pending.result).returnValue,false);
    lane.reply(lane.calls[4],'fixture',cap);
    assert.equal(lane.calls.length,5);
    const fallback=lane.start({path:'/v1/activity/sources/source/items?scope=shared'});
    lane.reply(lane.calls[5],'fixture',[]);
    assert.equal(lane.calls[6].path,'/v1/activity/sources/source/items?scope=shared');
    lane.reply(lane.calls[6]);
    assert.equal((await fallback.result).returnValue,true);
});

test('native prefetch admits only paired bounded unprotected-profile revision shape',()=>{
    const route='/v1/activity/sources/source%2Fid/resume-prefetch';
    const id='01234567-0123-0123-0123-0123456789ab';
    const valid={backend:origin+'/library',instanceId:'fixture',token,deviceKey:key,method:'GET',path:route+'?profileId='+id+'&profilesRevision=9&scope=profile%3A'+id+'&limit=12',ifMatch:'"source-generation"'};
    const op=decodeOperation(valid);
    assert.equal(op.resumePrefetch,true);
    assert.equal(op.path,valid.path);
    assert.equal(op.headers['If-Match'],valid.ifMatch);
    assert.equal(op.headers['Cache-Control'],'no-store');
    assert.equal(decodeOperation({...valid,path:route+'?profileId=default&profilesRevision=0&scope=shared&limit=32'}).resumePrefetch,true);
    for(const bad of [
        {...valid,token:undefined,deviceKey:undefined},
        {...valid,ifMatch:undefined}, {...valid,ifMatch:'W/"v"'},
        {...valid,path:valid.path+'&scope=shared'}, {...valid,path:valid.path+'&cursor=abc'},
        {...valid,path:valid.path.replace('profilesRevision=9','profilesRevision=09')},
        {...valid,path:valid.path.replace('profilesRevision=9','profilesRevision=9007199254740992')},
        {...valid,path:valid.path.replace('limit=12','limit=33')},
        {...valid,path:valid.path.replace('scope=profile%3A'+id,'scope=shared')},
        {...valid,path:valid.path.replace('profileId='+id,'profileId=default')},
        {...valid,method:'POST',body:'{}'}, {...valid,body:'{}'}
    ])assert.throws(()=>decodeOperation(bad));
});

test('native prefetch needs both capabilities and exact identity before sending scope',async()=>{
    const lane=libraryLaneFixture();
    const preview={path:'/v1/activity/sources/source/resume-prefetch?profileId=default&profilesRevision=2&scope=shared&limit=12',ifMatch:'"source-generation"'};
    const cap=['activity-resume-prefetch-v1','profiles-v1'];
    const older=lane.start(preview);
    lane.reply(lane.calls[0],'fixture',['profiles-v1']);
    assert.equal((await older.result).returnValue,false);
    assert.equal(lane.calls.length,1);
    const replaced=lane.start(preview);
    lane.reply(lane.calls[1],'replaced',cap);
    assert.equal((await replaced.result).returnValue,false);
    assert.equal(lane.calls.length,2);
    const request=lane.start(preview);
    lane.reply(lane.calls[2],'fixture',cap);
    assert.equal(lane.calls[3].path,preview.path);
    assert.equal(lane.calls[3].headers['If-Match'],preview.ifMatch);
    lane.calls[3].cb(null,{status:409,headers:{},body:'{}'});
    assert.equal((await request.result).status,409);
    const pending=lane.start(preview);
    pending.cancel();
    assert.equal((await pending.result).returnValue,false);
    lane.reply(lane.calls[4],'fixture',cap);
    assert.equal(lane.calls.length,5);
});
