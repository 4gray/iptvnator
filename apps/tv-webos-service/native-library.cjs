'use strict';
// An explicit PR6/PR7/PR11 library operation allowlist, not a general URL relay.
var dns = require('dns');
var net = require('net');
var pairingBackend = require('./native-pairing.cjs').pairingBackend;
var nativeHttp = require('./native-library-http.cjs');
var createReplies = require('./native-library-replies.cjs');
var MAX_BODY = 1024 * 1024;
var MAX_REPLY = 16 * 1024 * 1024;
var profileId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function unlockProfileId(value) {
    // The system Default uses a fixed sentinel; every other adult profile
    // is a UUID. This does not widen personal scope or other routes.
    return value === 'default' || profileId.test(value);
}

function invalid() { throw new Error('Unsupported native library operation.'); }
function scope(value) {
    return value === 'shared' || (typeof value==='string' && value.indexOf('profile:')===0 && profileId.test(value.slice(8)));
}
function segment(raw) {
    if(typeof raw!=='string'|| !raw || raw.length>1536) invalid();
    var value=decodeURIComponent(raw);
    // Source IDs are opaque server keys (including encoded slash and percent).
    // Keep the canonical encoded segment on the wire; never construct a path from its decoded value.
    if(!value||value.length>512||value!==value.trim()||/[\\\x00-\x1f\x7f]/.test(value)||encodeURIComponent(value)!==raw||
        value.split('/').some(function(part){return !part||part==='.'||part==='..';})) invalid();
    return value;
}
function query(raw, allowed) {
    var result=Object.create(null);
    if(!raw) return result;
    raw.split('&').forEach(function(pair){
        var match=/^([^=]+)=(.*)$/.exec(pair);
        if(!match) invalid();
        var key=decodeURIComponent(match[1].replace(/\+/g,'%20')),
            value=decodeURIComponent(match[2].replace(/\+/g,'%20'));
        if(allowed.indexOf(key)<0||Object.prototype.hasOwnProperty.call(result,key)||/[\x00-\x1f\x7f]/.test(value)) invalid();
        result[key]=value;
    });
    return result;
}
function canonicalQuery(values) {
    var parts=Object.keys(values).map(function(key){return encodeURIComponent(key)+'='+encodeURIComponent(values[key]);});
    return parts.length?'?'+parts.join('&'):'';
}
function exactKeys(value, keys) {
    return value && typeof value==='object' && !Array.isArray(value) &&
        Object.keys(value).length===keys.length && keys.every(function(key){return Object.prototype.hasOwnProperty.call(value,key);});
}
function jsonObject(text) {
    if(typeof text!=='string'||Buffer.byteLength(text)>MAX_BODY) invalid();
    var object=JSON.parse(text);
    if(!object||typeof object!=='object'||Array.isArray(object)) invalid();
    return object;
}
function syncMutation(input, kind, readOnly) {
    var value=jsonObject(input.body);
    var address=kind==='history'?value.scope:value.address;
    var keys=readOnly?['address']:kind==='history'?['scope','operation']:['address','operation'];
    if(!exactKeys(value,keys)||!address||address.instanceId!==input.instanceId||
        typeof address.sourceId!=='string'||!address.sourceId||
        typeof address.sourceIncarnation!=='string'||!address.sourceIncarnation||
        (kind==='history'?(address.personalScope!==undefined&&!scope(address.personalScope)):!scope(address.scope))) invalid();
    if(kind!=='history'&&(!address.content||typeof address.content!=='object')) invalid();
    if(readOnly)return;
    var op=value.operation;
    if(!op||typeof op!=='object'||typeof op.operationId!=='string'||!op.operationId||
        typeof op.deviceId!=='string'||!op.deviceId) invalid();
    if(kind==='history'&&['touch','remove','clear'].indexOf(op.kind)<0) invalid();
    if(kind==='activity'&&['begin','checkpoint','mark-watched','reset','import'].indexOf(op.kind)<0) invalid();
    if(kind==='favorites'&&typeof op.member!=='boolean') invalid();
}
function strongEtag(value){return typeof value==='string'&&/^"[\x21\x23-\x7e]{1,512}"$/.test(value);}
function categoryPatch(input,values) {
    var body=jsonObject(input.body), keys=['sourceIncarnation','changes'];
    if(Object.prototype.hasOwnProperty.call(body,'defaultEnabled'))keys.push('defaultEnabled');
    if(!exactKeys(body,keys)||typeof body.sourceIncarnation!=='string'||!body.sourceIncarnation||
        body.sourceIncarnation!==body.sourceIncarnation.trim()||body.sourceIncarnation.length>1024||
        /[\x00-\x1f\x7f]/.test(body.sourceIncarnation)||!Array.isArray(body.changes)||body.changes.length>10000||
        (!body.changes.length&&!Object.prototype.hasOwnProperty.call(body,'defaultEnabled'))||
        (Object.prototype.hasOwnProperty.call(body,'defaultEnabled')&&(values.scope!=='shared'||typeof body.defaultEnabled!=='boolean')))invalid();
    var seen=Object.create(null);
    body.changes.forEach(function(change){
        if(!exactKeys(change,['categoryId','enabled'])||typeof change.categoryId!=='string'||change.categoryId.length>512||
            /[\x00-\x1f\x7f]/.test(change.categoryId)||Object.prototype.hasOwnProperty.call(seen,change.categoryId)||
            (values.section!=='live'&&(!change.categoryId.trim()||change.categoryId==='*'))||
            (change.enabled!==null&&typeof change.enabled!=='boolean'))invalid();
        seen[change.categoryId]=true;
    });
}
function validateCatalogue(raw) {
    var values=query(raw,['kind','sort','page','limit','q','category','refresh','ids','cacheOnly','scope','categorySelectionEtag']);
    if((values.scope!==undefined)!==(values.categorySelectionEtag!==undefined)||
        values.scope!==undefined&&(!scope(values.scope)||!strongEtag(values.categorySelectionEtag)))invalid();
    if(values.kind!==undefined&&['movie','series','live'].indexOf(values.kind)<0||
        values.sort!==undefined&&['recent','title','provider'].indexOf(values.sort)<0||
        values.refresh!==undefined&&['0','1'].indexOf(values.refresh)<0||
        values.q!==undefined&&values.q.length>200||
        values.category!==undefined&&values.category.length>128||
        values.page!==undefined&&(!/^\d{1,12}$/.test(values.page)||Number(values.page)>1000000)||
        values.limit!==undefined&&(!/^\d{1,12}$/.test(values.limit)||Number(values.limit)<1||Number(values.limit)>100)) invalid();
    if(values.ids!==undefined){
        if(values.ids.length>6000)invalid();
        var ids=JSON.parse(values.ids);
        if(!Array.isArray(ids)||!ids.length||ids.length>40||ids.some(function(id,index){
            return typeof id!=='string'||!id||id.length>128||/[\x00-\x1f\x7f]/.test(id)||ids.indexOf(id)!==index;
        })) invalid();
    }
    if(values.cacheOnly!==undefined&&['0','1'].indexOf(values.cacheOnly)<0||
        values.cacheOnly==='1'&&(!ids||values.refresh==='1'||values.q||values.category||
            Number(values.page||0)!==0||Number(values.limit||40)<ids.length))invalid();
    return values;
}
function validateProviderMetadata(raw) {
    var values=query(raw,['action','mediaId']);
    var detail=['get_series_info','get_vod_info','get_short_epg'].indexOf(values.action)>=0;
    var category=['get_live_categories','get_vod_categories','get_series_categories'].indexOf(values.action)>=0;
    if(!detail&&!category||detail&&(typeof values.mediaId!=='string'||!/^\d{1,15}$/.test(values.mediaId)||Number(values.mediaId)<=0)||category&&values.mediaId!==undefined)invalid();
    return values;
}
// The TV companion serves its library at /library, separate from the TV API.
// For HTTP names, resolve once and pass only the pinned IPv4 to the LAN check.
function lanName(raw) {
    var match = typeof raw === 'string' && raw.length <= 2048 &&
        /^http:\/\/([a-z0-9.-]+)(:\d{1,5})?(?:\/(?:api|library))?\/?$/.exec(raw);
    return match && !net.isIP(match[1]) ? match : null;
}
function libraryBackend(raw, address) {
    if (typeof raw !== 'string' || raw.length > 2048) invalid();
    var parts = /^(https?:\/\/[^/?#\\\s]+)(\/(?:api|library))?\/?$/.exec(raw);
    if (!parts) invalid();
    var name = lanName(raw);
    if (name && net.isIP(address) !== 4) invalid();
    var target = pairingBackend(name ? 'http://' + address + (name[2] || '') : parts[1]);
    target.base = parts[2] || '';
    if (name) target.host = name[1] + (name[2] || '');
    return target;
}
function decodeOperation(input, address) {
    if(!input || typeof input!=='object' ||
        Object.keys(input).some(function(k){return ['backend','instanceId','path','method','token','deviceKey','body','ifMatch','ifNoneMatch','requireCatalogueFence'].indexOf(k)<0;})) invalid();
    var raw=input.path, method=input.method;
    if(typeof raw!=='string'||raw.length>80000||/[#\\\x00-\x1f\x7f]/.test(raw)) invalid();
    var parts=raw.split('?');
    if(parts.length>2||parts.length===2&&!parts[1]) invalid();
    var path=parts[0], rawQuery=parts[1], match, values, body=input.body;
    if(input.requireCatalogueFence!==undefined&&(input.requireCatalogueFence!==true||method!=='GET'||!/^\/v1\/playlists\/[^/]+\/catalog$/.test(path)))invalid();
    var headers={Accept:'application/json'}, timeout=15000, categoryCapability, resumePreview, resumePrefetch;
    var target=libraryBackend(input.backend,address);
    var access=input.deviceKey!==undefined;
    if(access&&(target.protocol!=='https:'||typeof input.deviceKey!=='string'||!(/^[A-Za-z0-9_-]{43}$/).test(input.deviceKey)||typeof input.token!=='string'))invalid();
    var publicRequest=path==='/v1/instance'&&method==='GET'&&!access;
    if(publicRequest) {
        if(rawQuery||input.token!==undefined||body!==undefined||input.ifMatch!==undefined||input.ifNoneMatch!==undefined) invalid();
    } else {
        if(typeof input.instanceId!=='string'||!input.instanceId||input.instanceId.length>256||/[\x00-\x1f\x7f]/.test(input.instanceId)) invalid();
        if(input.token!==undefined) {
            if(typeof input.token!=='string'||!(/^[\x21-\x7e]+$/).test(input.token)||input.token.length>(access?16384:512)) invalid();
            headers.Authorization='Bearer '+input.token;
        }
        headers['X-IPTVnator-Instance-Id']=input.instanceId;
        if(access)headers['X-IPTVnator-Device-Key']=input.deviceKey;
        if(method==='GET'&&path==='/v1/instance'&&access){
            if(rawQuery||body!==undefined||input.ifMatch!==undefined||input.ifNoneMatch!==undefined)invalid();
        } else if(method==='GET' && path==='/v1/playlists') {
            values=query(rawQuery,['view']);
            if(values.view!=='meta') invalid();
            path+=canonicalQuery(values);
        } else if((match=/^\/v1\/playlists\/([^/]+)$/.exec(path)) && (method==='GET'||method==='PUT')) {
            var id=segment(match[1]);
            if(rawQuery) invalid();
            if(method==='PUT') {
                if(input.ifNoneMatch!=='*'||jsonObject(body)._id!==id) invalid();
                headers['If-None-Match']='*';
            }
        } else if(method==='GET' && path==='/v1/profiles') {
            if(rawQuery) invalid();
        } else if(method==='POST' && (match=/^\/v1\/profiles\/([^/]+)\/unlock$/.exec(path))) {
            var pin=jsonObject(body);
            if(rawQuery||!unlockProfileId(segment(match[1]))||!exactKeys(pin,['pin'])||typeof pin.pin!=='string'||!/^\d{4,8}$/.test(pin.pin)) invalid();
        } else if(method==='GET' && (match=/^\/v1\/favorites\/sources\/([^/]+)(\/items)?$/.exec(path))) {
            segment(match[1]);
            if(match[2]) {
                values=query(rawQuery,['scope','cursor']);
                if(values.scope!==undefined&&!scope(values.scope)||values.cursor!==undefined&&(!values.cursor||values.cursor.length>65536)) invalid();
                path+=canonicalQuery(values);
            } else if(rawQuery) invalid();
        } else if(method==='POST' && path==='/v1/favorites/operations') {
            if(rawQuery) invalid();
            syncMutation(input,'favorites',false);
        } else if(method==='GET'&&(match=/^\/v1\/history\/sources\/([^/]+)$/.exec(path))) {
            segment(match[1]);
            values=query(rawQuery,['scope']);
            if(values.scope!==undefined&&!scope(values.scope))invalid();
            path+=canonicalQuery(values);
        } else if(method==='POST'&&path==='/v1/history/operations') {
            if(rawQuery)invalid();
            syncMutation(input,'history',false);
        } else if(method==='GET'&&(match=/^\/v1\/activity\/sources\/([^/]+)\/resume-prefetch$/.exec(path))) {
            segment(match[1]);
            values=query(rawQuery,['profileId','profilesRevision','scope','limit']);
            if(!headers.Authorization||!unlockProfileId(values.profileId)||
                values.scope!==(values.profileId==='default'?'shared':'profile:'+values.profileId)||
                !/^(0|[1-9][0-9]{0,15})$/.test(values.profilesRevision)||Number(values.profilesRevision)>9007199254740991||
                !/^([1-9]|[12][0-9]|3[0-2])$/.test(values.limit)||!strongEtag(input.ifMatch))invalid();
            path+=canonicalQuery(values);
            headers['If-Match']=input.ifMatch;
            headers['Cache-Control']='no-store';
            resumePrefetch=true;
        } else if(method==='GET'&&(match=/^\/v1\/activity\/sources\/([^/]+)\/resume-preview$/.exec(path))) {
            segment(match[1]);
            values=query(rawQuery,['scope','limit','cursor']);
            if(!scope(values.scope)||!/^([1-9]|[12][0-9]|3[0-2])$/.test(values.limit)||
                values.cursor!==undefined&&(!/^[A-Za-z0-9_-]{1,512}$/.test(values.cursor))||
                !strongEtag(input.ifMatch))invalid();
            path+=canonicalQuery(values);
            headers['If-Match']=input.ifMatch;
            resumePreview=true;
        } else if(method==='GET'&&(match=/^\/v1\/activity\/sources\/([^/]+)(\/items)?$/.exec(path))) {
            segment(match[1]);
            if(match[2]) {
                values=query(rawQuery,['scope','cursor']);
                if(values.scope!==undefined&&!scope(values.scope)||values.cursor!==undefined&&(!values.cursor||values.cursor.length>65536))invalid();
                path+=canonicalQuery(values);
            } else if(rawQuery) invalid();
        } else if(method==='POST'&&(path==='/v1/activity/read'||path==='/v1/activity/operations')) {
            if(rawQuery)invalid();
            syncMutation(input,'activity',path==='/v1/activity/read');
        } else if((method==='GET'||method==='PATCH')&&(match=/^\/v1\/playlists\/([^/]+)\/category-selection$/.exec(path))) {
            segment(match[1]);
            categoryCapability='category-selection-v1';
            values=query(rawQuery,['section','scope']);
            if(!headers.Authorization||!scope(values.scope)||['live','movie','series','radio'].indexOf(values.section)<0)invalid();
            path+=canonicalQuery(values);
            if(method==='PATCH'){
                if(!strongEtag(input.ifMatch))invalid();
                categoryPatch(input,values);
                headers['If-Match']=input.ifMatch;
            }
        } else if(method==='GET'&&(match=/^\/v1\/playlists\/([^/]+)\/provider-meta$/.exec(path))) {
            segment(match[1]);
            if(typeof input.ifMatch!=='string'||!/^"[\x21\x23-\x7e]{1,510}"$/.test(input.ifMatch)) invalid();
            values=validateProviderMetadata(rawQuery);
            path+=canonicalQuery(values);
            headers['If-Match']=input.ifMatch;
            timeout=35000;
        } else if(method==='GET'&&(match=/^\/v1\/playlists\/([^/]+)\/catalog$/.exec(path))) {
            segment(match[1]);
            if(typeof input.ifMatch!=='string'||!/^"[\x21\x23-\x7e]{1,510}"$/.test(input.ifMatch)) invalid();
            values=validateCatalogue(rawQuery);
            if(values.scope!==undefined)categoryCapability='category-selection-catalogue-v1';
            path+=canonicalQuery(values);
            headers['If-Match']=input.ifMatch;
            timeout=310000;
        } else invalid();
        if(input.ifMatch!==undefined&&!headers['If-Match']) invalid();
        if(input.ifNoneMatch!==undefined && headers['If-None-Match']!=='*') invalid();
        if(method==='GET' && body!==undefined) invalid();
        if(method==='POST'||method==='PUT'||method==='PATCH') {
            if(typeof body!=='string'||Buffer.byteLength(body)>MAX_BODY) invalid();
            headers['Content-Type']='application/json';
            headers['Content-Length']=Buffer.byteLength(body);
        }
    }
    return {target:target,access:access,path:path,method:method,headers:headers,
        body:body,publicRequest:publicRequest,timeout:timeout,categoryCapability:categoryCapability,resumePreview:resumePreview,resumePrefetch:resumePrefetch,
        requireCatalogueFence:input.requireCatalogueFence===true};
}
function validIdentity(text, expected) {
    try {
        var body=JSON.parse(text);
        return body&&body.service==='iptvnator'&&body.apiVersion===1&&body.storage==='server'&&
            typeof body.instanceId==='string'&&!!body.instanceId&&(!expected||body.instanceId===expected)&&
            (body.auth==='token'||body.auth==='none') ? body : null;
    } catch(_) {return null;}
}
function resolveLibraryHost(message, lookup, dispatch) {
    var name = lanName((message.payload || {}).backend);
    if (!name) return dispatch(message);
    var pending = true;
    function stop() {
        if (!pending) return;
        pending = false;
        clearTimeout(timer);
        message.respond({returnValue:false,errorText:'Library name resolution failed.'});
    }
    var timer = setTimeout(stop, 5000);
    message.cancelLibrary = stop;
    try {
        (lookup || dns.lookup)(name[1], 4, function(error, address) {
            if (!pending) return;
            if (error || net.isIP(address) !== 4) return stop();
            clearTimeout(timer);
            pending = false;
            dispatch(message, address);
        });
    } catch (_) { stop(); }
}
function registerNativeLibrary(service, appId, transport, lookup) {
    var store=createReplies(service,appId);
    require('./native-linked-provider.cjs').registerLinkedProvider(service,appId,store,transport,lookup);

    service.register('libraryRequest',function(message){
        if(!appId||message.sender!==appId){
            message.respond({returnValue:false,errorText:'Native library caller is not the owning app.'});return;
        }
        resolveLibraryHost(message, lookup, dispatch);
    },function(message){if(message.cancelLibrary)message.cancelLibrary();});
    function dispatch(message, address) {
        var op;
        try {op=decodeOperation(message.payload||{},address);} catch(_){
            message.respond({returnValue:false,errorText:'Unsupported native library operation.'});return;
        }
        var deadline=Date.now()+op.timeout;
        var finished=false;
        function answer(error,result){
            if(finished)return;finished=true;
            if(error){var failure={returnValue:false,errorText:error.message};if(error.transportUnavailable===true)failure.transportUnavailable=true;message.respond(failure);return;}
            try {
                var reply={returnValue:true,status:result.status,headers:result.headers};
                if(result.body.length>65536)reply.reply=store(result.body);
                else reply.body=result.body;
                message.respond(reply);
            } catch(_){message.respond({returnValue:false,errorText:'Native library reply budget exceeded.'});}
        }
        function send(path,method,headers,body,max,timeout,callback){
            if (op.target.host) headers.Host = op.target.host;
            try {message.cancelLibrary=(transport||nativeHttp)(op.target,path,method,headers,body,max,timeout,callback,true);}
            catch(_){answer(new Error('Native library connection failed.'));}
        }
        if(op.publicRequest){
            send(op.path,op.method,op.headers,op.body,65536,12000,answer); return;
        }
        // Re-identify with a public GET before any bearer/PIN/scope crosses the wire.
        var identityHeaders={Accept:'application/json'};
        if(op.access)identityHeaders.Authorization=op.headers.Authorization;

        send('/v1/instance','GET',identityHeaders,null,65536,12000,function(error,result){
            if(finished)return;
            if(error)return answer(error);
            if(result.status<200||result.status>=300)return answer(null,result);
            var identity=validIdentity(result.body,message.payload.instanceId);
            if(!identity) return answer(new Error('Library identity changed.'));
            if(/^\/v1\/playlists\/[^/]+\/provider-meta\?/.test(op.path)&&(!Array.isArray(identity.capabilities)||identity.capabilities.indexOf('xtream-linked-provider-meta-v1')<0))
                return answer(new Error('Server provider metadata capability changed.'));
            if(/^\/v1\/profiles(?:\/|$)/.test(op.path)&&(!Array.isArray(identity.capabilities)||identity.capabilities.indexOf('profiles-v1')<0))
                return answer(new Error('Server profiles are no longer available.'));
            if(op.categoryCapability&&(!Array.isArray(identity.capabilities)||identity.capabilities.indexOf(op.categoryCapability)<0))
                return answer(new Error('Server category selection is no longer available.'));
            if(op.resumePrefetch&&(!Array.isArray(identity.capabilities)||
                !['activity-resume-prefetch-v1','profiles-v1','favorites-v1','activity-v1','history-v1'].every(function(capability){
                    return identity.capabilities.indexOf(capability)>=0;
                })))
                return answer(new Error('Server activity resume prefetch unavailable.'));
            if(op.resumePreview&&(!Array.isArray(identity.capabilities)||identity.capabilities.indexOf('activity-resume-preview-v1')<0))
                return answer(new Error('Server activity resume preview unavailable.'));
            if(op.requireCatalogueFence&&(!Array.isArray(identity.capabilities)||identity.capabilities.indexOf('xtream-catalogue-fenced-v1')<0))
                return answer(new Error('Server catalogue fence unavailable.'));
            if(identity.auth==='token'&&!op.headers.Authorization)return answer(new Error('Library access token required.'));
            var remaining=deadline-Date.now();
            if(remaining<=0)return answer(new Error('Native library request timed out.'));
            send(op.path,op.method,op.headers,op.body,MAX_REPLY,remaining,answer);
        });
    }
}
module.exports = {
    registerNativeLibrary: registerNativeLibrary,
    decodeOperation: decodeOperation,
    segment: segment,
    libraryBackend: libraryBackend,
    resolveLibraryHost: resolveLibraryHost
};
