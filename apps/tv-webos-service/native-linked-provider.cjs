'use strict';
// Only metadata of an explicitly selected, linked, server-assisted Xtream
// source. This is not a generic provider registration or media relay.
var library = require('./native-library.cjs');
var nativeHttp=require('./native-library-http.cjs');
var url=require('url');
var DEFAULT_UA='VLC/3.0.18 LibVLC/3.0.18';

function reject(){throw new Error('Unsupported linked provider metadata request.');}
function safe(value,max){
    return typeof value==='string'&&value.length>0&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value);
}
function decodeLinkedProvider(input, address){
    if(!input||typeof input!=='object'||Object.keys(input).some(function(k){
        return ['backend','instanceId','token','deviceKey','sourceId','sourceEtag','mode','action','mediaId','limit'].indexOf(k)<0;
    })) reject();
    var target=library.libraryBackend(input.backend,address),access=input.deviceKey!==undefined;
    var token=input.token===undefined?'':input.token;
    if(access&&(!token||target.protocol!=='https:'||typeof input.deviceKey!=='string'||!(/^[A-Za-z0-9_-]{43}$/).test(input.deviceKey)))reject();
    if(input.mode!=='server'||!safe(input.instanceId,256)||(token!==''&&(!safe(token,access?16384:512)||!(/^[\x21-\x7e]+$/).test(token)))||!safe(input.sourceId,512)||
        typeof input.sourceEtag!=='string'||!/^"[\x21\x23-\x7e]{1,510}"$/.test(input.sourceEtag)) reject();
    var encodedId=encodeURIComponent(input.sourceId);
    library.segment(encodedId);
    var action=input.action;
    var noMedia=['account-default','get_account_info','get_profile','get_live_categories','get_vod_categories','get_series_categories'].indexOf(action)>=0;
    var detail=['get_vod_info','get_series_info','get_short_epg'].indexOf(action)>=0;
    if(!noMedia&&!detail)reject();
    if(noMedia&&(input.mediaId!==undefined||input.limit!==undefined))reject();
    if(detail&&(typeof input.mediaId!=='string'||!/^\d{1,15}$/.test(input.mediaId)||Number(input.mediaId)<=0))reject();
    if(action==='get_short_epg'?input.limit!==12:input.limit!==undefined)reject();
    return {target:target,instanceId:input.instanceId,token:token,deviceKey:input.deviceKey,sourceId:input.sourceId,
        sourcePath:'/v1/playlists/'+encodedId,etag:input.sourceEtag,action:action,mediaId:input.mediaId};
}
function selectedAccount(doc,op){
    if(!doc||doc._id!==op.sourceId||!safe(doc.serverUrl,2048)||
        !/^https?:\/\/[^/?#\\\s]+(?:\/[^?#\\\s]*)?$/.test(doc.serverUrl)||
        !safe(doc.username,512)||!safe(doc.password,512))reject();
    var provider=url.parse(doc.serverUrl);
    if(provider.auth||provider.hash||provider.search||!provider.hostname||
        (provider.protocol!=='http:'&&provider.protocol!=='https:'))reject();
    var agent=typeof doc.userAgent==='string'?doc.userAgent.trim():'';
    if(agent&&!safe(agent,512))reject();
    return {url:doc.serverUrl,username:doc.username.trim(),password:doc.password.trim(),userAgent:agent||DEFAULT_UA};
}
function validInstance(value,op){
    return value&&value.service==='iptvnator'&&value.apiVersion===1&&value.storage==='server'&&
        value.instanceId===op.instanceId&&Array.isArray(value.capabilities)&&value.capabilities.indexOf('xtream-catalogue-v1')>=0&&
        (value.auth==='token'||value.auth==='none');
}
function parse(result){return JSON.parse(result.body);}
function metadataPath(op,account,targetId){
    if(typeof targetId!=='string'||!(/^[a-f0-9]{64}$/.test(targetId)))reject();
    var values={targetId:targetId,username:account.username,password:account.password,userAgent:account.userAgent};
    if(op.action!=='account-default')values.action=op.action;
    if(op.action==='get_vod_info')values.vod_id=op.mediaId;
    if(op.action==='get_series_info')values.series_id=op.mediaId;
    if(op.action==='get_short_epg'){values.stream_id=op.mediaId;values.limit='12';}
    return '/xtream?'+Object.keys(values).map(function(key){return encodeURIComponent(key)+'='+encodeURIComponent(values[key]);}).join('&');
}
function registerLinkedProvider(service,appId,store,transport,lookup){
    var send=transport||nativeHttp;
    service.register('linkedProviderMeta',function(message){
        if(!appId||message.sender!==appId){
            message.respond({returnValue:false,errorText:'Native provider caller is not the owning app.'});return;
        }
        library.resolveLibraryHost(message, lookup, dispatch);
    },function(message){if(message.cancelLibrary)message.cancelLibrary();});
    function dispatch(message, address) {
        var op;
        try{op=decodeLinkedProvider(message.payload||{},address);}catch(_){
            message.respond({returnValue:false,errorText:'Unsupported linked provider metadata request.'});return;
        }
        var finished=false, deadline=Date.now()+35000, serverFenced=false;
        var sourcePath=op.sourcePath;
        var auth={Accept:'application/json','X-IPTVnator-Instance-Id':op.instanceId};
        if(op.token)auth.Authorization='Bearer '+op.token;
        if(op.deviceKey)auth['X-IPTVnator-Device-Key']=op.deviceKey;
        function answer(error,result){
            if(finished)return;finished=true;
            if(error){message.respond({returnValue:false,errorText:error.message});return;}
            try{
                var reply={returnValue:true,status:result.status,headers:result.headers};
                if(serverFenced&&result.status>=200&&result.status<300)reply.sourceFenced=true;
                if(result.body.length>65536)reply.reply=store(result.body);else reply.body=result.body;
                message.respond(reply);
            }catch(_){message.respond({returnValue:false,errorText:'Native provider reply budget exceeded.'});}
        }
        function request(path,method,headers,body,max,callback){
            var remaining=deadline-Date.now();
            if(remaining<=0)return answer(new Error('Native provider request timed out.'));
            if (op.target.host) headers.Host = op.target.host;
            var cancelled=false,deferred,stopTransport;
            message.cancelLibrary=function(){
                if(cancelled||finished)return;
                cancelled=true;
                clearImmediate(deferred);
                if(stopTransport)stopTransport();
                answer(new Error('Native provider request cancelled.'));
            };
            try{stopTransport=send(op.target,path,method,headers,body,max,remaining,function(error,result){
                if(cancelled||finished)return;
                if(error)return answer(error);
                if(result.status<200||result.status>=300)return answer(null,result);
                // Node releases a completed response's keep-alive socket after
                // the end callback. Let the agent reclaim it before chaining.
                deferred=setImmediate(function(){
                    if(cancelled||finished)return;
                    if(Date.now()>=deadline)return answer(new Error('Native provider request timed out.'));
                    try{callback(result);}catch(_){answer(new Error('Linked provider account changed or metadata is invalid.'));}
                });
            },true);}catch(_){answer(new Error('Native provider connection failed.'));}
        }
        function identity(next){
            var identityHeaders={Accept:'application/json'};
            if(op.deviceKey)identityHeaders.Authorization=auth.Authorization;
            request('/v1/instance','GET',identityHeaders,null,65536,function(result){
                var instance=parse(result);
                if(!validInstance(instance,op))return answer(new Error('Linked provider instance or capability changed.'));
                if(instance.auth==='token'&&!op.token)return answer(new Error('Linked provider server requires authentication.'));
                next(instance);
            });
        }
        function source(next){
            request(sourcePath,'GET',auth,null,1024*1024,function(result){
                if(result.headers.etag!==op.etag)return answer(new Error('Linked provider generation changed.'));
                next(selectedAccount(parse(result),op));
            });
        }
        identity(function(instance){
            if(instance.capabilities.indexOf('xtream-linked-provider-meta-v1')>=0&&['get_series_info','get_vod_info','get_short_epg','get_live_categories','get_vod_categories','get_series_categories'].indexOf(op.action)>=0){
                // The advertised route verifies the stored account/revision both before
                // and after the provider request. No provider credential leaves the client.
                var values='?action='+encodeURIComponent(op.action);
                if(op.mediaId!==undefined)values+='&mediaId='+encodeURIComponent(op.mediaId);
                var headers={Accept:'application/json',
                    'X-IPTVnator-Instance-Id':op.instanceId,'If-Match':op.etag};
                if(op.token)headers.Authorization=auth.Authorization;
                if(op.deviceKey)headers['X-IPTVnator-Device-Key']=op.deviceKey;
                request(sourcePath+'/provider-meta'+values,'GET',headers,null,16*1024*1024,function(metadata){
                    serverFenced=true;answer(null,metadata);
                });
                return;
            }
            source(function(account){
                // Only this verified stored source URL enters the server's provider
                // registry, whose existing destination policy remains authoritative.
                var body=JSON.stringify({url:account.url});
                var headers={Accept:'application/json',
                    'X-IPTVnator-Instance-Id':op.instanceId,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)};
                if(op.token)headers.Authorization=auth.Authorization;
                if(op.deviceKey)headers['X-IPTVnator-Device-Key']=op.deviceKey;
                request('/provider-targets','POST',headers,body,65536,function(registered){
                    var targetId=parse(registered).targetId;
                    request(metadataPath(op,account,targetId),'GET',auth,null,16*1024*1024,function(metadata){
                        // Do not expose a response from a previous source/account
                        // generation, even if the provider answered successfully.
                        identity(function(){source(function(current){
                            if(current.url!==account.url||current.username!==account.username||
                                current.password!==account.password||current.userAgent!==account.userAgent)
                                return answer(new Error('Linked provider account changed.'));
                            answer(null,metadata);
                        });});
                    });
                });
            });
        });
    }
}
module.exports={decodeLinkedProvider:decodeLinkedProvider,registerLinkedProvider:registerLinkedProvider};
