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
// webOS TV 26 Re:New applies requiredACG once present and webOS TV 27 requires
// it: each Luna service the app or its in-app service calls needs its group
// from LG's ACG table. Calls to the app's own service need none.
const acgGroups = {
    'com.palm.activitymanager': 'activity.operation',
    'com.palm.connectionmanager': 'network.query',
    'com.palm.db': 'database.operation',
};
const lunaServices = new Set(
    [...appCode.matchAll(/luna:\/\/([\w.-]+)\//g)].map((match) => match[1])
);
// The runtime's webos-service module implements activityManager on the TV.
if (readFileSync(service + '/main.js', 'utf8').includes('activityManager'))
    lunaServices.add('com.palm.activitymanager');
lunaServices.delete(serviceId);
// LG's ACG table lists no group for the media service that names and switches
// embedded tracks. Whether webOS TV 26 then refuses it under the declared list
// is not confirmed on a TV; the app falls back to the element's own tracks.
lunaServices.delete('com.webos.media');
for (const name of lunaServices) {
    const group = acgGroups[name];
    assert(group, `Add the ACG group of luna://${name} from LG's ACG table`);
    assert(
        app.requiredACG.includes(group),
        `appinfo.json requiredACG must declare ${group} for luna://${name}`
    );
}
const serverClient = [
    'com.iptvnator.tv.serverclient',
    'com.iptvnator.tv.nightly.serverclient',
].includes(app.id);
if (!serverClient) stageTizenPackage(process.cwd());
const platforms = serverClient ? 'LG Server Client' : 'LG and Tizen';
console.log(
    `Verified ${platforms} inputs: classic deferred TV bundle, ES2016 syntax, unsupported-builtin scan (` +
        bytes +
        ' bytes), the LG provider service ID and its Luna ACG groups. This is not a Chromium 53/68 or device runtime test.'
);
