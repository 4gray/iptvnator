import './polyfills';
import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runLunaService, type LunaService } from './lifecycle';
import { createProviderService } from './server';
import { ServiceLog } from './service-log';

// Register under the packaged service's name, as LG's samples do, so a renamed
// package (for example a test build next to the original) uses its own ID.
const { name } = JSON.parse(
    readFileSync(join(__dirname, 'package.json'), 'utf8')
) as { name: string };

// Provided by the webOS runtime; never bundled.
const Service = require('webos-service') as new (id: string) => LunaService;

const log = new ServiceLog();
log.info(`Service started on Node ${process.version}`);
const service = new Service(name);
require(join(__dirname, 'native-pairing.cjs')).registerNativePairing(
    service,
    name.slice(0, -8)
);
require(join(__dirname, 'native-library.cjs')).registerNativeLibrary(
    service,
    name.slice(0, -8)
);
require(join(__dirname, 'native-access.cjs')).registerNativeAccess(
    service,
    name.slice(0, -8)
);
runLunaService(service, {
    token: randomBytes(32).toString('hex'),
    createServer: (token) => createProviderService({ token, log }),
    log,
});
