// Runs the built webOS service under WEBOS_NODE (default: this Node) with a
// stand-in `webos-service` module and checks its provider routes end to end.
// Use the TV runtime for the real check: WEBOS_NODE=<path to Node 8.12 binary>.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { strict as assert } from 'node:assert';

const node = process.env.WEBOS_NODE || process.execPath;
const app = JSON.parse(readFileSync('apps/tv/public/appinfo.json', 'utf8'));
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MiB`;
// The service runs with a small heap, as on a TV with little memory: a list
// or playlist held whole cannot fit, whatever the runtime's collector does.
const SERVICE_HEAP_MB = 64;
const playlist =
    '#EXTM3U\n#EXTINF:-1 group-title="News",Synthetic News\nhttp://media.example/news.m3u8\n';
// A catalog-sized movie list. Holding one this size parsed cost the service
// several hundred megabytes on the TV, where the system then stopped it.
const MOVIES = 280000;
const movies = Buffer.from(
    JSON.stringify(
        Array.from({ length: MOVIES }, (_, i) => ({
            stream_id: i,
            name: `Synthetic Movie ${i}`,
            stream_icon: `http://images.example/${i}.jpg`,
            added: String(1700000000 + i),
            category_id: String(i % 200),
            container_extension: 'mkv',
        }))
    ).replace('"added"', '"rating":7.0,"added"')
);
const moviesGzip = gzipSync(movies);
// A weekly guide for every channel, as the TV asks a portal for it.
const GUIDE_CHANNELS = 1000;
const guide = Buffer.from(
    JSON.stringify({
        js: {
            data: Object.fromEntries(
                Array.from({ length: GUIDE_CHANNELS }, (_, channel) => [
                    String(channel),
                    Array.from({ length: 168 }, (_, hour) => ({
                        id: `${channel}-${hour}`,
                        ch_id: String(channel),
                        name: `Synthetic Programme ${hour}`,
                        descr: 'A synthetic programme description, long enough to stand for a real guide entry on a portal.',
                        start_timestamp: 1700000000 + hour * 3600,
                        stop_timestamp: 1700003600 + hour * 3600,
                    })),
                ])
            ),
        },
    })
);
const guideGzip = gzipSync(guide);
// A playlist with as many channels: converting one this size at once cost
// the service about twenty times the playlist's size.
const CHANNELS = 100000;
const channels = ['#EXTM3U x-tvg-url="http://guide.example/epg.xml"\n'];
for (let i = 0; i < CHANNELS; i++)
    channels.push(
        `#EXTINF:-1 tvg-id="channel${i}.example" tvg-logo="http://images.example/${i}.png" group-title="Group ${i % 300}",Synthetic Channel ${i}\nhttp://media.example/live/${i}.ts\n`
    );
const channelsGzip = gzipSync(channels.join(''));
// Each ends its connection partway through a body the service has started relaying.
const DROPPED = {
    '/dropping/player_api.php': '[{"stream_id":1},',
    '/dropping-portal/server/load.php': '{"js":{"token":',
    '/dropping.m3u':
        '#EXTM3U\n#EXTINF:-1,Synthetic One\nhttp://media.example/1.ts\n',
};

const provider = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const json = (body) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
    };
    if (url.pathname in DROPPED) {
        res.writeHead(200);
        res.write(DROPPED[url.pathname]);
        setTimeout(() => res.socket?.destroy(), 50);
        return;
    }
    if (url.pathname === '/large.m3u') {
        res.writeHead(200, { 'Content-Encoding': 'gzip' });
        return res.end(channelsGzip);
    }
    if (
        url.pathname === '/xtream/player_api.php' &&
        url.searchParams.get('action') === 'get_vod_streams'
    ) {
        res.writeHead(200, {
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
        });
        return res.end(moviesGzip);
    }
    if (url.pathname === '/xtream/player_api.php')
        return json({ user_info: { auth: 1 }, query: url.search });
    if (
        url.pathname === '/portal/server/load.php' &&
        url.searchParams.get('action') === 'get_epg_info'
    ) {
        res.writeHead(200, {
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
        });
        return res.end(guideGzip);
    }
    if (url.pathname === '/portal/server/load.php')
        return json({
            js: {
                cookie: req.headers.cookie ?? '',
                agent: req.headers['user-agent'] ?? '',
                query: url.search,
            },
        });
    if (url.pathname === '/list.m3u') {
        res.writeHead(200, { 'Content-Encoding': 'gzip' });
        return res.end(gzipSync(playlist));
    }
    res.writeHead(404);
    res.end();
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');
const upstream = `http://127.0.0.1:${provider.address().port}`;

const child = spawn(
    node,
    [
        `--max-old-space-size=${SERVICE_HEAP_MB}`,
        'apps/tv-webos-service/runtime-check/harness.js',
        'dist/apps/tv-webos-service/main.js',
    ],
    {
        env: {
            ...process.env,
            NODE_PATH: resolve('apps/tv-webos-service/runtime-check/modules'),
        },
        stdio: ['pipe', 'pipe', 'inherit'],
    }
);
try {
    const lines = createInterface({ input: child.stdout });
    const nextLine = () =>
        new Promise((resolveLine, reject) => {
            lines.once('line', resolveLine);
            child.once('exit', (code) =>
                reject(
                    new Error(`Service exited before replying (code ${code}).`)
                )
            );
        });
    const memory = async () => {
        child.stdin.write('memory\n');
        return JSON.parse(await nextLine()).memory;
    };
    // A bundle that cannot load on this Node exits before its first reply.
    const started = JSON.parse(await nextLine());
    assert.equal(started.id, `${app.id}.service`);
    assert.equal(started.reply.returnValue, true);
    assert.equal(started.reply.protocol, 1);
    assert.equal(started.activities.created, 1, 'subscriber holds keepAlive');
    child.stdin.write('server\n');
    assert.equal(
        JSON.parse(await nextLine()).server.timeout,
        0,
        'no idle socket timeout: Node 8 cuts a waiting reply after two minutes'
    );
    const base = `http://127.0.0.1:${started.reply.port}`;
    const auth = { Authorization: `Bearer ${started.reply.token}` };
    assert.equal((await fetch(`${base}/health`)).status, 401);
    const target = async (url) => {
        const response = await fetch(`${base}/provider-targets`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
        });
        assert.equal(response.status, 200);
        return (await response.json()).targetId;
    };
    const get = async (route, query) => {
        const response = await fetch(
            `${base}/${route}?${new URLSearchParams(query)}`,
            { headers: auth }
        );
        return { status: response.status, body: await response.json() };
    };

    const xtreamTarget = await target(`${upstream}/xtream/`);
    const xtream = await get('xtream', {
        targetId: xtreamTarget,
        username: 'synthetic-user',
        password: 'synthetic-pass',
        action: 'get_live_categories',
    });
    assert.equal(xtream.body.action, 'get_live_categories');
    assert.match(xtream.body.payload.query, /username=synthetic-user/);

    const idle = await memory();
    const listed = await fetch(
        `${base}/xtream?${new URLSearchParams({
            targetId: xtreamTarget,
            action: 'get_vod_streams',
        })}`,
        { headers: auth }
    );
    const listText = await listed.text();
    const relayed = await memory();
    const growth = relayed.peakRss - idle.rss;
    assert.equal(
        listText,
        `{"action":"get_vod_streams","payload":${movies.toString()}}`,
        'the list is relayed byte for byte'
    );
    assert.equal(JSON.parse(listText).payload.length, MOVIES);
    // Holding the list whole even once would exceed this; parsing it took ten times as much.
    assert(
        growth < movies.length,
        `relaying a ${mb(movies.length)} list grew the service by ${mb(growth)}`
    );

    const stalker = await get('stalker', {
        targetId: await target(`${upstream}/portal/server/load.php`),
        type: 'itv',
        action: 'get_genres',
        macAddress: '00:1A:79:00:00:01',
        token: 'synthetic-token',
    });
    const portal = stalker.body.payload.js;
    assert.match(portal.cookie, /mac=00(:|%3A)1A/i);
    assert.match(portal.agent, /MAG/);
    assert.doesNotMatch(portal.query, /macAddress|synthetic-token|targetId/);

    const beforeGuide = await memory();
    const guided = await fetch(
        `${base}/stalker?${new URLSearchParams({
            targetId: await target(`${upstream}/portal/server/load.php`),
            type: 'itv',
            action: 'get_epg_info',
            period: '168',
            macAddress: '00:1A:79:00:00:01',
        })}`,
        { headers: auth }
    );
    const guideText = await guided.text();
    const guideGrowth = (await memory()).peakRss - beforeGuide.rss;
    assert.equal(
        guideText,
        `{"action":"get_epg_info","payload":${guide.toString()}}`,
        'the weekly guide is relayed byte for byte'
    );
    assert(
        guideGrowth < guide.length,
        `relaying a ${mb(guide.length)} guide grew the service by ${mb(guideGrowth)}`
    );

    const parsed = await get('parse', {
        targetId: await target(`${upstream}/list.m3u`),
    });
    assert.equal(parsed.status, 200);
    assert.equal(parsed.body.playlist.items.length, 1);
    assert.equal(parsed.body.playlist.items[0].name, 'Synthetic News');

    const beforePlaylist = await memory();
    const converted = await fetch(
        `${base}/parse?${new URLSearchParams({
            targetId: await target(`${upstream}/large.m3u`),
        })}`,
        { headers: auth }
    );
    const documentText = await converted.text();
    const afterPlaylist = await memory();
    const playlistGrowth = afterPlaylist.peakRss - beforePlaylist.rss;
    assert.equal(converted.status, 200);
    const document = JSON.parse(documentText);
    assert.equal(document.count, CHANNELS);
    assert.equal(document.playlist.items.length, CHANNELS);
    assert.equal(
        document.playlist.items[CHANNELS - 1].name,
        `Synthetic Channel ${CHANNELS - 1}`
    );
    assert.deepEqual(document.epgUrls, ['http://guide.example/epg.xml']);

    // A cut provider body is never passed off as complete.
    const cutList = await fetch(
        `${base}/xtream?${new URLSearchParams({
            targetId: await target(`${upstream}/dropping/`),
            action: 'get_vod_streams',
        })}`,
        { headers: auth }
    );
    await assert.rejects(cutList.text(), 'a cut Xtream list ends its reply');
    const cutPortal = await fetch(
        `${base}/stalker?${new URLSearchParams({
            targetId: await target(
                `${upstream}/dropping-portal/server/load.php`
            ),
            type: 'itv',
            action: 'get_genres',
            macAddress: '00:1A:79:00:00:01',
        })}`,
        { headers: auth }
    );
    await assert.rejects(
        cutPortal.text(),
        'a cut portal answer ends its reply'
    );
    const cutPlaylist = await fetch(
        `${base}/parse?${new URLSearchParams({
            targetId: await target(`${upstream}/dropping.m3u`),
        })}`,
        { headers: auth }
    );
    await assert.rejects(cutPlaylist.text(), 'a cut playlist ends its reply');
    assert.equal(
        (await fetch(`${base}/health`, { headers: auth })).status,
        200,
        'the service keeps serving'
    );

    const missing = await get('xtream', { targetId: 'missing' });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.message, 'Provider target not found');
    console.log(
        `Verified ${started.id} on Node ${started.node}: Luna start, no idle socket timeout, auth, Xtream, a ${mb(movies.length)} list relayed with ${mb(growth)} peak growth, Stalker headers, a ${mb(guide.length)} weekly guide relayed with ${mb(guideGrowth)} peak growth, gzip M3U, a ${CHANNELS}-channel playlist converted with ${mb(playlistGrowth)} peak growth, cut provider bodies and target repair contract.`
    );
} finally {
    child.kill();
    provider.close();
}
