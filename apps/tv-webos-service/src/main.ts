import './polyfills';
import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runLunaService, type LunaService } from './lifecycle';
import { createProviderService } from './server';

// Register under the packaged service's name, as LG's samples do, so a renamed
// package (for example a test build next to the original) uses its own ID.
const { name } = JSON.parse(
    readFileSync(join(__dirname, 'package.json'), 'utf8')
) as { name: string };

// Provided by the webOS runtime; never bundled.
const Service = require('webos-service') as new (id: string) => LunaService;

runLunaService(new Service(name), {
    token: randomBytes(32).toString('hex'),
    createServer: (token) => createProviderService({ token }),
});
