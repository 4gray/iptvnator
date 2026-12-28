import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { tvPackageInfo } from './build-info.ts';
import { verifyTvBundle } from './build-check.mjs';
import { stageTizenPackage } from './tizen-package.mjs';
const base = 'dist/apps/tv';
const bytes = verifyTvBundle(base);
const app = JSON.parse(readFileSync(base + '/appinfo.json', 'utf8'));
assert.deepEqual(app, tvPackageInfo().app);
const { version } = app;
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(app.disableBackHistoryAPI, true);
assert.equal(app.main, 'index.html');
assert.equal(
    existsSync(base + '/config.xml'),
    false,
    'LG input must exclude Tizen metadata'
);
// The LG package carries the provider service; its ID must extend the app ID.
const service = 'dist/apps/tv-webos-service';
const serviceId = `${app.id}.service`;
const servicePackage = JSON.parse(
    readFileSync(service + '/package.json', 'utf8')
);
assert.equal(servicePackage.name, serviceId);
assert.equal(servicePackage.version, version);
assert.equal(servicePackage.main, 'bootstrap.cjs');
for (const file of [
    'bootstrap.cjs',
    'native-pairing.cjs',
    'native-library.cjs',
    'native-library-http.cjs',
    'native-library-replies.cjs',
    'native-access.cjs',
    'native-linked-provider.cjs',
    'isrg-root-x2.pem',
])
    assert(
        existsSync(service + '/' + file),
        'Missing typed native pairing runtime ' + file
    );
const services = JSON.parse(readFileSync(service + '/services.json', 'utf8'));
assert.equal(services.id, serviceId);
assert.deepEqual(
    services.services.map(({ name }) => name),
    [serviceId]
);
assert.deepEqual(services.services[0].commands, [
    { name: 'start', public: false },
    { name: 'libraryPairing', public: false },
    { name: 'libraryRequest', public: false },
    { name: 'libraryReply', public: false },
    { name: 'secureRequest', public: false },
    { name: 'secureReply', public: false },
    { name: 'pkce', public: false },
    { name: 'linkedProviderMeta', public: false },
]);
const bundle = readdirSync(base + '/assets').find((f) => f.endsWith('.js'));
const appCode = readFileSync(`${base}/assets/${bundle}`, 'utf8');
// The client derives its service's Luna ID from the running app's ID.
assert(
    appCode.includes('.service/start'),
    'TV client must locate the packaged service by app ID'
);
// Declaring requiredACG makes webOS TV 26 refuse every Luna service without a
// declared group. LG's ACG table has no group for com.webos.media, which lists
// and switches subtitles, so the list stays out until LG publishes one. webOS
// TV 27 will require a list for store submission.
if (appCode.includes('luna://com.webos.media/'))
    assert.equal(
        app.requiredACG,
        undefined,
        'requiredACG would block luna://com.webos.media on webOS TV 26'
    );
const serverClient = app.id === 'com.iptvnator.tv.serverclient';
if (!serverClient) stageTizenPackage(process.cwd());
const platforms = serverClient ? 'LG Server Client' : 'LG and Tizen';
console.log(
    `Verified ${platforms} inputs: classic deferred TV bundle, ES2016 syntax, unsupported-builtin scan (` +
        bytes +
        ' bytes) and the LG provider service ID. This is not a Chromium 53/68 or device runtime test.'
);
