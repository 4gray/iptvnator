'use strict';
// Owning-app HTTPS OAuth operation allowlist. No generic URL relay, cookies,
// custom CA, redirects or arbitrary identity headers. Re-resolve discovery
// before each token exchange; never trust a client-supplied issuer endpoint.
var crypto=require('crypto'),url=require('url');
var http=require('./native-library-http.cjs');
var createReplies=require('./native-library-replies.cjs');
var opaque=/^[A-Za-z0-9_-]{43}$/;
function isOpaque(v){return typeof v==='string'&&opaque.test(v);}
function invalid(){throw new Error('Unsupported secure pairing operation.');}
function https(raw){
    if(typeof raw!=='string'||raw.length>4096||!/^https:\/\/[^/?#\\\s]+(?:\/[^?#\\\s]*)?$/.test(raw))invalid();
    var p=url.parse(raw);
    if(!p.hostname||!(/^[a-z0-9.-]+$/i).test(p.hostname)||p.port&&(!/^\d{1,5}$/.test(p.port)||Number(p.port)<1||Number(p.port)>65535)||p.auth||p.hash||p.search||p.protocol!=='https:')invalid();
    // Match the browser's URL.origin, which omits the default HTTPS port.
    var port = Number(p.port || 443);
    return {
        origin: 'https://' + p.hostname + (port === 443 ? '' : ':' + port),
        target: { protocol: 'https:', hostname: p.hostname, port: port, base: '' },
        path: p.pathname || '/'
    };
}
function exact(obj,keys){
    return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(function(k){return Object.prototype.hasOwnProperty.call(obj,k);});
}
function safe(v,max){return typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x20\x7f]/.test(v);}
function parseForm(raw){
    var values=Object.create(null);
    raw.split('&').forEach(function(pair){
        var i=pair.indexOf('=');if(i<1)invalid();
        var k=decodeURIComponent(pair.slice(0,i).replace(/\+/g,' ')),v=decodeURIComponent(pair.slice(i+1).replace(/\+/g,' '));
        if(Object.prototype.hasOwnProperty.call(values,k)||!safe(v,16384))invalid();
        values[k]=v;
    });
    return values;
}
function decode(input){
    if(!input||Object.keys(input).some(function(k){return ['origin','url','method','headers','body'].indexOf(k)<0;}))invalid();
    var server=https(input.origin),dest=https(input.url), raw=input.headers||{},headers={Accept:'application/json'},body=input.body, method=input.method, path=dest.path;
    if(server.path!=='/'||!exact(raw,Object.keys(raw))||Object.keys(raw).some(function(k){return ['content-type','authorization','x-iptvnator-device-key','x-iptvnator-instance-id'].indexOf(k)<0;}))invalid();
    if(raw.authorization!==undefined){if(typeof raw.authorization!=='string'||!/^Bearer [\x21-\x7e]{1,16384}$/.test(raw.authorization))invalid();headers.Authorization=raw.authorization;}
    if(raw['x-iptvnator-device-key']!==undefined){if(!isOpaque(raw['x-iptvnator-device-key']))invalid();headers['X-IPTVnator-Device-Key']=raw['x-iptvnator-device-key'];}
    if(raw['x-iptvnator-instance-id']!==undefined){if(!safe(raw['x-iptvnator-instance-id'],256))invalid();headers['X-IPTVnator-Instance-Id']=raw['x-iptvnator-instance-id'];}
    var token=false;
    if(method==='GET'&&dest.origin===server.origin&&(path==='/.well-known/oauth-authorization-server'||path==='/api/v1/instance')){
        if(body!==undefined||raw['content-type']!==undefined||headers['X-IPTVnator-Device-Key']||headers['X-IPTVnator-Instance-Id']||path.indexOf('/.well-known/')===0&&headers.Authorization)invalid();
    }else if(method==='POST'&&typeof body==='string'&&Buffer.byteLength(body)<=65536){
        if(dest.origin===server.origin&&/^\/api\/v1\/device-pairing\/(tv-oauth\/(start|claim)|cloudflare)$/.test(path)){
            if(raw['content-type']!=='application/json')invalid();
            var value=JSON.parse(body);
            if(path.slice(-6)==='/start'){
                if(!exact(value,['codeChallenge','callbackMode'])||!isOpaque(value.codeChallenge)||value.callbackMode!=='android'||Object.keys(raw).length!==1)invalid();
            }else if(path.slice(-6)==='/claim'){
                if(!exact(value,['state','proof'])||!isOpaque(value.state)||!isOpaque(value.proof)||Object.keys(raw).length!==1)invalid();
            }else if(!exact(value,['inviteId','name'])||(value.inviteId!==''&&!isOpaque(value.inviteId))||value.name!=='IPTVnator TV'||!headers.Authorization||!headers['X-IPTVnator-Device-Key']||!headers['X-IPTVnator-Instance-Id'])invalid();
            headers['Content-Type']='application/json';
        }else{
            if(Object.keys(raw).length!==1||typeof raw['content-type']!=='string'||!/^application\/x-www-form-urlencoded(?:;charset=UTF-8)?$/i.test(raw['content-type']))invalid();
            var form=parseForm(body);
            if(form.resource!==server.origin||!safe(form.client_id,2048))invalid();
            if(form.grant_type==='authorization_code'){
                if(!exact(form,['grant_type','client_id','code','code_verifier','redirect_uri','resource'])||!isOpaque(form.code_verifier)||form.redirect_uri!=='org.tvshell.iptvnator://oauth/callback')invalid();
            }else if(form.grant_type==='refresh_token'){
                if(!exact(form,['grant_type','client_id','refresh_token','resource']))invalid();
            }else invalid();
            if(dest.origin!==server.origin&&(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(dest.target.hostname)||String(dest.target.port)!=='443'))invalid();
            headers['Content-Type']='application/x-www-form-urlencoded';token=true;
        }
        headers['Content-Length']=Buffer.byteLength(body);
    }else invalid();
    return {server:server,dest:dest,method:method,headers:headers,body:body,token:token};
}
function verifiedEndpoint(text,op){
    var meta=JSON.parse(text),issuer=https(meta.issuer),endpoint=https(meta.token_endpoint);
    if(issuer.origin!==op.server.origin&&(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer.target.hostname)||String(issuer.target.port)!=='443'))invalid();
    return (endpoint.origin===issuer.origin||endpoint.origin===op.server.origin)&&endpoint.origin===op.dest.origin&&endpoint.path===op.dest.path;
}
function pkceValue(){return crypto.randomBytes(32).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function registerNativeAccess(service,appId,transport){
    var store=createReplies(service,appId,'secureReply'),send=transport||http;
    service.register('pkce',function(m){
        if(m.sender!==appId||!exact(m.payload||{},[])){m.respond({returnValue:false,errorText:'Invalid pairing proof request.'});return;}
        try{var verifier=pkceValue(),challenge=crypto.createHash('sha256').update(verifier).digest('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');m.respond({returnValue:true,verifier:verifier,challenge:challenge});}
        catch(_){m.respond({returnValue:false,errorText:'Pairing proof unavailable.'});}
    });
    service.register('secureRequest',function(m){
        var op;
        try{if(!appId||m.sender!==appId)invalid();op=decode(m.payload);}catch(_){m.respond({returnValue:false,errorText:'Unsupported secure pairing operation.'});return;}
        var finished=false,deadline=Date.now()+25000;
        function answer(error,result){
            if(finished)return;finished=true;
            if(error){m.respond({returnValue:false,errorText:'Secure pairing request failed.'});return;}
            try{var reply={returnValue:true,status:result.status,headers:result.headers};if(result.body.length>65536)reply.reply=store(result.body);else reply.body=result.body;m.respond(reply);}
            catch(_){m.respond({returnValue:false,errorText:'Secure pairing reply budget exceeded.'});}
        }
        function request(dest,method,headers,body,cb){
            var remaining=deadline-Date.now();if(remaining<=0)return answer(new Error('timeout'));
            try{m.cancelSecure=send(dest.target,dest.path,method,headers,body,1024*1024,remaining,function(err,result){if(finished)return;if(err)return answer(err);cb(result);});}catch(_){answer(new Error('request failed'));}
        }
        function dispatch(){request(op.dest,op.method,op.headers,op.body,function(result){answer(null,result);});}
        if(op.token){
            var meta={target:op.server.target,path:'/.well-known/oauth-authorization-server'};
            request(meta,'GET',{Accept:'application/json'},null,function(result){
                try{if(result.status!==200||!verifiedEndpoint(result.body,op))invalid();dispatch();}catch(_){answer(new Error('endpoint unverified'));}
            });
        }else if(op.dest.path==='/api/v1/device-pairing/cloudflare'){
            request({target:op.server.target,path:'/api/v1/instance'},'GET',{Accept:'application/json',Authorization:op.headers.Authorization},null,function(result){
                try{var value=JSON.parse(result.body);if(result.status!==200||value.service!=='iptvnator'||value.apiVersion!==1||value.storage!=='server'||value.instanceId!==op.headers['X-IPTVnator-Instance-Id'])invalid();dispatch();}catch(_){answer(new Error('identity changed'));}
            });
        }else dispatch();
    },function(m){if(m.cancelSecure)m.cancelSecure();});
}
module.exports={registerNativeAccess:registerNativeAccess,decode:decode,verifiedEndpoint:verifiedEndpoint};
