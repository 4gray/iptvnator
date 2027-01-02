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

test('native prefetch needs all personal capabilities and exact identity before sending scope',async()=>{
    const lane=libraryLaneFixture();
    const preview={path:'/v1/activity/sources/source/resume-prefetch?profileId=default&profilesRevision=2&scope=shared&limit=12',ifMatch:'"source-generation"'};
    const cap=['activity-resume-prefetch-v1','profiles-v1','favorites-v1','activity-v1','history-v1'];
    for (const missing of cap) {
        const partial=libraryLaneFixture();
        const request=partial.start(preview);
        partial.reply(partial.calls[0],'fixture',cap.filter(value=>value!==missing));
        assert.equal((await request.result).returnValue,false);
        assert.equal(partial.calls.length,1);
    }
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

test('opt-in native HTTP reuses an exact origin connection but isolates original DNS host and retires idle sockets',async(t)=>{
    const http=require('http'),nativeHttp=require('./native-library-http.cjs').createNativeLibraryHttp(require('fs'),80);
    const ids=new Map(),sockets=new Set();
    const server=http.createServer((req,res)=>{
        res.end(JSON.stringify({connection:ids.get(req.socket),host:req.headers.host}));
    });
    server.keepAliveTimeout=30000; // Prove client retirement, not the server's default idle timeout.
    server.on('connection',socket=>{
        ids.set(socket,ids.size+1);sockets.add(socket);
        socket.on('close',()=>sockets.delete(socket));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
    const target={protocol:'http:',hostname:'127.0.0.1',port:server.address().port,base:'/api',host:'first.test'};
    const request=(target)=>new Promise((resolve,reject)=>nativeHttp(target,'/v1/instance','GET',{Host:target.host},null,65536,1000,
        (err,res)=>err?reject(err):resolve(JSON.parse(res.body)),true));
    const a=await request(target);await new Promise(resolve=>setImmediate(resolve));
    const b=await request(target);
    assert.equal(a.connection,b.connection);
    const other=await request({...target,host:'second.test'});
    assert.notEqual(other.connection,a.connection);assert.equal(other.host,'second.test');
    // Wait for the bounded idle retirement (also verified under Node 8 API shape).
    await new Promise(resolve=>setTimeout(resolve,180));
    assert.equal(sockets.size,0);
});

function adaptiveHardware(state) {
    state.reads ||= {limit:0,fd:0,memory:0};
    return {
        readFile(path,encoding,callback) {
            if(path==='/proc/self/limits')state.reads.limit++;
            if(path==='/proc/meminfo')state.reads.memory++;
            process.nextTick(()=>{
                if (state.unavailable) return callback(Object.assign(new Error('unavailable'),{code:'ENOENT'}));
                if (state.pressure) return callback(Object.assign(new Error('descriptors'),{code:'EMFILE'}));
                if (path==='/proc/meminfo' && state.memUnavailable) return callback(Object.assign(new Error('memory unavailable'),{code:'ENOENT'}));
                if (path==='/proc/meminfo' && state.memoryPressure) return callback(Object.assign(new Error('memory pressure'),{code:'ENOMEM'}));
                if (path==='/proc/self/limits')
                    return callback(null,'Max open files            '+state.limit+'                  '+state.limit+'                  files\n');
                if (path==='/proc/meminfo')
                    return callback(null,'MemAvailable: '+state.availableKb+' kB\n');
                callback(new Error('unexpected hardware path'));
            });
        },
        readdir(path,callback) {
            state.reads.fd++;
            process.nextTick(()=>{
                assert.equal(path,'/proc/self/fd');
                callback(null,Array.from({length:state.open},(_,i)=>String(i)));
            });
        }
    };
}
async function adaptiveFixture(t,state,delay=100,payload='{}',observer) {
    const http=require('http');
    const native=require('./native-library-http.cjs');
    const send=native.createNativeLibraryHttp(adaptiveHardware(state),1000,observer);
    let active=0,peak=0,requests=0;
    const sockets=new Set();
    const server=http.createServer((req,res)=>{
        requests++;active++;peak=Math.max(peak,active);
        setTimeout(()=>{
            active--;
            res.setHeader('Content-Length',Buffer.byteLength(payload));res.end(payload);
        },delay);
    });
    server.keepAliveTimeout=30000;
    server.on('connection',socket=>{
        sockets.add(socket);socket.on('close',()=>sockets.delete(socket));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
    const target={protocol:'http:',hostname:'127.0.0.1',port:server.address().port,base:'/api',host:'first.test'};
    return {
        send(max=65536,timeout=2000,host=target.host) {
            let cancel;
            const result=new Promise(resolve=>{
                cancel=send({...target,host},'/v1/instance','GET',{Host:host},null,max,timeout,
                    (error,response)=>resolve({error,response}),true);
            });
            return {result,cancel};
        },
        counts:()=>({peak,requests,sockets:sockets.size})
    };
}
test('measurable OS capacity expands beyond four on sustained demand, keeping exact origin pooling',async(t)=>{
    const state={limit:512,open:18,availableKb:208*1024};
    const fixture=await adaptiveFixture(t,state,250);
    const requests=Array.from({length:16},()=>fixture.send());
    const results=await Promise.all(requests.map(item=>item.result));
    assert.ok(results.every(item=>!item.error&&item.response.status===200));
    assert.equal(fixture.counts().requests,16);
    assert.ok(fixture.counts().peak>4,'queue should grow while hardware capacity remains available');
    // More than eight distinct origin partitions can make progress without a
    // separate bypass path, and remain separately owned until idle retirement.
    const origins=await Promise.all(Array.from({length:10},(_,i)=>fixture.send(65536,2000,'origin-'+i+'.test').result));
    assert.ok(origins.every(item=>!item.error&&item.response.status===200));
    assert.ok(fixture.counts().sockets>=10);
});
test('unknown resource limits retain a conservative baseline rather than assuming unlimited sockets',async(t)=>{
    const fixture=await adaptiveFixture(t,{unavailable:true},100);
    const results=await Promise.all(Array.from({length:10},()=>fixture.send().result));
    assert.ok(results.every(item=>!item.error));
    assert.equal(fixture.counts().peak,4);
});
test('descriptor or memory pressure queues without network access; cancellation/timeout retire pending work',async(t)=>{
    const state={limit:64,open:61,availableKb:208*1024};
    const fixture=await adaptiveFixture(t,state,20);
    const cancelled=fixture.send(65536,1000),expired=fixture.send(65536,90),survivor=fixture.send(65536,2000);
    cancelled.cancel();
    assert.match((await cancelled.result).error.message,/cancelled/);
    assert.match((await expired.result).error.message,/timed out/);
    assert.equal(fixture.counts().requests,0);
    state.open=10;state.availableKb=0;
    await new Promise(resolve=>setTimeout(resolve,120));
    assert.equal(fixture.counts().requests,0);
    state.availableKb=208*1024;
    const resumed=await survivor.result;
    assert.equal(resumed.error,null);
    assert.equal(fixture.counts().requests,1);
    // Once the short measured snapshot expires, new pressure must prevent
    // admission and retire existing idle connections.
    state.pressure=true;
    await new Promise(resolve=>setTimeout(resolve,1100));
    const blocked=fixture.send(65536,150);
    assert.match((await blocked.result).error.message,/timed out/);
    assert.equal(fixture.counts().sockets,0);
    assert.ok(state.reads.limit>=2,'pressure invalidates the process soft-limit epoch');
});
test('descriptor pressure recovery retains conservative memory admission when meminfo remains unavailable',async(t)=>{
    const state={limit:64,open:10,memUnavailable:true,pressure:true};
    const fixture=await adaptiveFixture(t,state,20);
    const blocked=fixture.send(65536,110);
    assert.match((await blocked.result).error.message,/timed out/);
    assert.equal(fixture.counts().requests,0);
    state.pressure=false;
    const recovered=await fixture.send(65536,500).result;
    assert.equal(recovered.error,null,'a descriptor-only error must not become permanent measured memory exhaustion');
    assert.equal(fixture.counts().requests,1);
    const results=await Promise.all(Array.from({length:8},()=>fixture.send().result));
    assert.ok(results.every(item=>!item.error&&item.response.status===200));
    assert.ok(fixture.counts().peak<=4);
});
test('completed requests stop counting against a previous memory snapshot when meminfo becomes unavailable',async(t)=>{
    // The initial measurement leaves a 1 MiB budget after headroom. Three
    // completed requests must not permanently consume the socket reserves.
    const state={limit:64,open:10,availableKb:5*1024};
    const fixture=await adaptiveFixture(t,state,5);
    assert.equal((await fixture.send().result).error,null);
    state.memUnavailable=true;
    for(let i=0;i<4;i++) {
        const reply=await fixture.send(65536,500).result;
        assert.equal(reply.error,null,'completed requests must not exhaust the fallback budget');
    }
    assert.ok(state.reads.memory>1);
    assert.equal(fixture.counts().requests,5);
});
test('a measured memory shortage retires idle pooled sockets even when no requests are active',async(t)=>{
    // One descriptor slot forces a fresh sample for the next request.
    const state={limit:64,open:55,availableKb:32*1024};
    const fixture=await adaptiveFixture(t,state,5);
    assert.equal((await fixture.send().result).error,null);
    assert.equal(fixture.counts().sockets,1);
    state.availableKb=0;
    assert.match((await fixture.send(65536,200).result).error.message,/timed out/);
    assert.ok(state.reads.memory>1);
    assert.equal(fixture.counts().requests,1);
    assert.equal(fixture.counts().sockets,0,'idle sockets must be released under measured memory pressure');
});
test('real memory pressure stays constrained until a fresh available-memory sample',async(t)=>{
    const state={limit:64,open:10,memoryPressure:true,availableKb:32*1024};
    const fixture=await adaptiveFixture(t,state,20);
    assert.match((await fixture.send(65536,110).result).error.message,/timed out/);
    state.memoryPressure=false;state.memUnavailable=true;
    assert.match((await fixture.send(65536,110).result).error.message,/timed out/);
    assert.equal(fixture.counts().requests,0);
    state.memUnavailable=false;
    assert.equal((await fixture.send(65536,500).result).error,null);
});
test('sixteen real small responses retain parallelism under a nominal 16 MiB route ceiling',async(t)=>{
    const state={limit:4096,open:17,availableKb:208*1024};
    const payload='x'.repeat(15*1024);
    const fixture=await adaptiveFixture(t,state,250,payload);
    const requests=Array.from({length:16},()=>fixture.send(16*1024*1024));
    const results=await Promise.all(requests.map(item=>item.result));
    assert.ok(results.every(item=>!item.error&&item.response.body===payload));
    assert.ok(fixture.counts().peak>4);
    assert.equal(fixture.counts().requests,16);
});

async function bodyPressureFixture(t,state) {
    const native=require('./native-library-http.cjs');
    const http=require('http');
    const send=native.createNativeLibraryHttp(adaptiveHardware(state),1000);
    const sockets=new Set();
    const payload=Buffer.alloc(1024*1024,'x');
    let starts=0;
    const server=http.createServer((req,res)=>{
        starts++;
        if (req.url.includes('redirect')) {res.writeHead(302,{Location:'/elsewhere'});return res.end();}
        const body=req.url.includes('small')?payload.subarray(0,1024):payload;
        if (req.url.includes('known')) res.setHeader('Content-Length',body.length);
        res.flushHeaders();
        setTimeout(()=>{if(!res.destroyed)res.end(body);},120);
    });
    server.on('connection',socket=>{
        sockets.add(socket);socket.on('close',()=>sockets.delete(socket));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
    const target={protocol:'http:',hostname:'127.0.0.1',port:server.address().port,base:'/api',host:'fixture.test'};
    return {
        request(route,max=16*1024*1024,timeout=2000) {
            let cancel;
            const result=new Promise(resolve=>{
                cancel=send(target,route,'GET',{Host:target.host},null,max,timeout,
                    (error,response)=>resolve({error,response}),true);
            });
            return {result,cancel};
        },
        starts:()=>starts
    };
}
test('actual large known bodies wait at headers under memory pressure, with timeout/cancellation and later recovery',async(t)=>{
    // 8 MiB available leaves 4 MiB reserve; a 1 MiB body needs another
    // 4 MiB including shared decode, so headers arrive but cannot flow.
    const state={limit:512,open:18,availableKb:8*1024};
    const fixture=await bodyPressureFixture(t,state);
    const cancelled=fixture.request('/known',16*1024*1024,2000);
    const expired=fixture.request('/known',16*1024*1024,100);
    const survivor=fixture.request('/known');
    const small=fixture.request('/known-small');
    await new Promise(resolve=>setTimeout(resolve,65));
    assert.equal(fixture.starts(),4);
    cancelled.cancel();
    assert.match((await cancelled.result).error.message,/cancelled/);
    assert.match((await expired.result).error.message,/timed out/);
    const smallResult=await small.result;
    assert.equal(smallResult.error,null);assert.equal(smallResult.response.body.length,1024);
    state.availableKb=24*1024;
    const result=await survivor.result;
    assert.equal(result.error,null);
    assert.equal(result.response.body.length,1024*1024);
});
test('unknown chunked bodies enforce aggregate measured memory and existing per-response size limit; no partial body',async(t)=>{
    const state={limit:512,open:18,availableKb:8*1024};
    const fixture=await bodyPressureFixture(t,state);
    const pressure=await fixture.request('/chunked').result;
    assert.match(pressure.error.message,/memory pressure/);
    assert.equal(pressure.error.transportUnavailable,true);
    assert.equal(pressure.response,undefined);
    state.availableKb=24*1024;
    const recovered=await fixture.request('/chunked').result;
    assert.equal(recovered.error,null);
    assert.equal(recovered.response.body.length,1024*1024);
    for (const route of ['/known','/chunked']) {
        const tooLarge=await fixture.request(route,65536).result;
        assert.match(tooLarge.error.message,/too large/);
        assert.equal(tooLarge.response,undefined);
    }
    const redirect=await fixture.request('/redirect').result;
    assert.match(redirect.error.message,/Redirect refused/);
});
test('small sequential responses reuse a measured resource epoch without another delayed header read',async(t)=>{
    const state={limit:4096,open:17,availableKb:33*1024};
    const phases=[];
    const fixture=await adaptiveFixture(t,state,100,'x'.repeat(359),phase=>phases.push(phase));
    for(let i=0;i<3;i++){
        const result=await fixture.send(16*1024*1024).result;
        assert.equal(result.error,null);
        assert.equal(result.response.body.length,359);
    }
    assert.equal(state.reads.limit,1);assert.equal(state.reads.fd,state.reads.memory);
    assert.ok(state.reads.fd<3,'sequential demand should reuse a fresh resource snapshot');
    const samples=phases.filter(p=>p.event==='resource'),requests=phases.filter(p=>p.event==='request');
    assert.equal(samples.length,state.reads.fd);assert.equal(requests.length,3);
    assert.ok(requests.every(p=>p.bodyLeaseMs-p.headersMs<10));
    assert.ok(samples.slice(1).every(p=>p.limitMs===null));
    assert.ok(!JSON.stringify(phases).includes('first.test'));
});

test('concurrent TLS authority reads are shared only while pending; later trust changes fail closed even with idle sockets',async(t)=>{
    const fs=require('fs'),path=require('path'),https=require('https');
    const fixtureRoot=path.resolve(__dirname,'../web-backend/src/app/testing');
    const cert=fs.readFileSync(path.join(fixtureRoot,'provider-test.pem'),'utf8');
    const key=fs.readFileSync(path.join(fixtureRoot,'provider-test.key'));
    const state={limit:4096,open:17,availableKb:33*1024},hardware=adaptiveHardware(state);
    let trust=cert,systemReads=0,extraReads=0,requests=0;
    const phases=[];
    const files={readdir:hardware.readdir,readFile(name,encoding,callback){
        if(name.startsWith('/proc/'))return hardware.readFile(name,encoding,callback);
        if(name==='/etc/ssl/certs/ca-certificates.crt')systemReads++;
        else if(name.endsWith('isrg-root-x2.pem'))extraReads++;
        else throw Error('Unexpected certificate file');
        const value=name==='/etc/ssl/certs/ca-certificates.crt'?trust:cert;
        setTimeout(()=>callback(null,value),20);
    }};
    const server=https.createServer({cert,key},(req,res)=>{
        requests++;assert.equal(req.headers.authorization,'Bearer fixture-secret');
        res.setHeader('Content-Length','2');res.end('{}');
    });
    const sockets=new Set();
    server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
    // Fixture-only DNS pin. Actual production transport receives its already
    // validated hostname and does not use this test override.
    const original=https.request;
    t.mock.method(https,'request',function(options,callback){
        assert.equal(options.hostname,'provider.example');
        return original.call(this,{...options,lookup:(name,opts,done)=>{
            assert.equal(name,'provider.example');
            if(opts.all)done(null,[{address:'127.0.0.1',family:4}]);
            else done(null,'127.0.0.1',4);
        }},callback);
    });
    const send=require('./native-library-http.cjs').createNativeLibraryHttp(files,1000,p=>phases.push(p));
    const target={protocol:'https:',hostname:'provider.example',port:server.address().port,base:'/api'};
    const call=()=>new Promise(resolve=>send(target,'/v1/profiles','GET',{Authorization:'Bearer fixture-secret'},null,65536,2000,(error,response)=>resolve({error,response}),true));
    const first=await Promise.all(Array.from({length:4},call));
    assert.ok(first.every(result=>!result.error&&result.response.body==='{}'));
    assert.equal(systemReads,1);assert.equal(extraReads,1);assert.equal(requests,4);
    trust='not a certificate';
    const changed=await call();
    assert.match(changed.error.message,/certificate bundle unavailable/);
    assert.equal(systemReads,2);assert.equal(extraReads,2);assert.equal(requests,4);
    trust=cert;
    assert.equal((await call()).error,null);
    assert.equal(systemReads,3);assert.equal(extraReads,3);assert.equal(requests,5);
    const diagnostic=JSON.stringify(phases);
    assert.ok(!diagnostic.includes('fixture-secret')&&!diagnostic.includes('provider.example'));
});

test('actual socket pressure invalidates a fresh resource snapshot before later requests, without replaying failed work',async(t)=>{
    const state={limit:4096,open:17,availableKb:33*1024};
    const fixture=await adaptiveFixture(t,state,20);
    const healthy=await fixture.send().result;assert.equal(healthy.error,null);
    const http=require('http'),original=http.request;
    let inject=true;
    t.mock.method(http,'request',function(options,callback){
        if(!inject)return original.call(this,options,callback);
        inject=false;
        const req=new (require('node:events').EventEmitter)();
        req.abort=()=>{};
        req.end=()=>process.nextTick(()=>req.emit('error',Object.assign(new Error('socket limit'),{code:'EMFILE'})));
        return req;
    });
    const failed=await fixture.send().result;
    assert.equal(failed.error.transportUnavailable,true);
    const recovered=await fixture.send().result;
    assert.equal(recovered.error,null);
    assert.equal(fixture.counts().requests,2,'failed transport was not replayed');
    assert.ok(state.reads.limit>=2,'socket pressure invalidated cached soft limit');
});

test('socket ENOMEM waits for fresh memory telemetry before sending more requests',async(t)=>{
    const state={limit:64,open:10,availableKb:32*1024};
    const fixture=await adaptiveFixture(t,state,5);
    const http=require('http');
    const injected=t.mock.method(http,'request',()=>{
        const req=new (require('node:events').EventEmitter)();
        req.abort=()=>{};
        req.end=()=>process.nextTick(()=>req.emit('error',Object.assign(new Error('socket pressure'),{code:'ENOMEM'})));
        return req;
    });
    assert.equal((await fixture.send().result).error.transportUnavailable,true);
    injected.mock.restore();
    state.memUnavailable=true;
    assert.match((await fixture.send(65536,150).result).error?.message||'',/timed out/);
    assert.equal(fixture.counts().requests,0);
    state.memUnavailable=false;
    assert.equal((await fixture.send().result).error,null);
    assert.equal(fixture.counts().requests,1);
});

test('certificate ENOBUFS survives another failed read and blocks admission until memory recovers',async()=>{
    const state={limit:64,open:10,availableKb:32*1024};
    const files=adaptiveHardware(state),read=files.readFile;
    let attempts=0;
    files.readFile=(path,encoding,callback)=>{
        if(path.startsWith('/proc/'))return read(path,encoding,callback);
        const code=++attempts%2?'ENOBUFS':'ENOENT';
        process.nextTick(callback,Object.assign(new Error('CA read failed'),{code}));
    };
    const send=require('./native-library-http.cjs').createNativeLibraryHttp(files);
    const target={protocol:'https:',hostname:'library.example.test',port:443,base:'/api'};
    const call=()=>new Promise(resolve=>send(target,'/v1/instance','GET',{},null,65536,150,resolve,true));
    const first=await call();
    state.memUnavailable=true;
    assert.match((await call()).message,/timed out/);
    assert.equal(first.transportUnavailable,true);
    assert.equal(attempts,2);
    state.memUnavailable=false;
    assert.match((await call()).message,/certificate bundle unavailable/);
    assert.equal(attempts,4);
});

test('temporary transport rollback selects original unpooled HTTP implementation',()=>{
    const path=require.resolve('./native-library-http.cjs');
    const previous=process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS;
    try{
        process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS='1';
        delete require.cache[path];
        assert.equal(require(path).name,'legacyNativeLibraryHttp');
        delete process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS;
        delete require.cache[path];
        assert.equal(require(path).name,'nativeLibraryHttp');
    }finally{
        if(previous===undefined)delete process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS;
        else process.env.IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS=previous;
        delete require.cache[path];
    }
});
