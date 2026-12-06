// Runs the built service bundle as webOS would, under any Node version
// (including the TV's Node 8.12), and reports its `start` replies as JSON lines.
'use strict';
const http = require('http');
// Keep the service's HTTP server, so the check can read its runtime settings.
const createServer = http.createServer;
let server;
http.createServer = function (...args) {
    server = createServer.apply(this, args);
    return server;
};
const Service = require('webos-service');
require(require('path').resolve(process.argv[2]));
const service = Service.instance;
const message = {
    isSubscription: true,
    respond(payload) {
        process.stdout.write(
            JSON.stringify({
                id: service.id,
                node: process.version,
                activities: service.activities,
                reply: payload,
            }) + '\n'
        );
    },
};
service.methods.start.request(message);
// Peak resident memory, sampled often enough to see a list held whole while it is parsed.
let peakRss = process.memoryUsage().rss;
setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
}, 20).unref();
process.stdin.on('data', (data) => {
    const command = String(data).trim();
    if (command === 'cancel') service.methods.start.cancel(message);
    if (command === 'memory')
        process.stdout.write(
            JSON.stringify({
                memory: { rss: process.memoryUsage().rss, peakRss },
            }) + '\n'
        );
    if (command === 'server')
        process.stdout.write(
            JSON.stringify({ server: { timeout: server && server.timeout } }) +
                '\n'
        );
});
