'use strict';
// Adapted from frozen C9 reply handoff; exact owning-app sender and bounded chunks.
var crypto = require('crypto');
module.exports = function createLibraryReplies(service, appId, method) {
    var replies = Object.create(null), total = 0, count = 0;
    var maxBytes = 24 * 1024 * 1024, chunkSize = 65536;
    function remove(id) {
        var entry = replies[id];
        if (!entry) return;
        clearTimeout(entry.timer); total -= entry.bytes; count--; delete replies[id];
    }
    service.register(method || 'libraryReply', function(message) {
        var p=message.payload || {};
        var entry = typeof p.id === 'string' && /^[0-9a-f]{48}$/.test(p.id) ? replies[p.id] : null;
        // A cancelled call can lose the last chunk after the service advanced the offset.
        if (!appId || message.sender !== appId || !entry ||
            (p.discard !== true && p.offset !== entry.offset)) {
            message.respond({returnValue:false,errorText:'Native reply expired or invalid.'}); return;
        }
        if (p.discard === true) { remove(p.id); message.respond({returnValue:true}); return; }
        var body=entry.body.slice(entry.offset,entry.offset+chunkSize);
        entry.offset+=body.length;
        var done=entry.offset===entry.body.length;
        if(done) remove(p.id);
        message.respond({returnValue:true,body:body,done:done});
    });
    return function(body) {
        var bytes=Buffer.byteLength(body);
        if(count>=4 || total+bytes>maxBytes) throw new Error('Native library reply budget exceeded.');
        var id=crypto.randomBytes(24).toString('hex');
        var entry={body:body,bytes:bytes,offset:0};
        replies[id]=entry;total+=bytes;count++;
        entry.timer=setTimeout(function(){remove(id);},60000);
        if(entry.timer.unref)entry.timer.unref();
        return {id:id,length:body.length};
    };
};
