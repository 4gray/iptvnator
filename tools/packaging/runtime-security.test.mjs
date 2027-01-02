import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parse } from 'yaml';

const rootUrl = new URL('../../', import.meta.url);
const root = fileURLToPath(rootUrl);
const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(path, rootUrl), 'utf8');

test('Electron updater uses a patched YAML parser for release metadata', () => {
    const updater = createRequire(require.resolve('electron-updater'));
    const { version } = updater('js-yaml/package.json');
    assert.ok(
        updater('semver').satisfies(version, '>=4.3.3'),
        `electron-updater resolves js-yaml@${version}`
    );
});

test('only reviewed archive tools can still pull in tar 7', () => {
    // Include optional tools for other platforms, even on a partial install.
    const { importers, snapshots } = parse(read('pnpm-lock.yaml'));
    const reviewed = new Set([
        '@webos-tools/cli@3.2.6',
        'app-builder-lib@26.15.7',
        'node-gyp@12.4.0',
    ]);
    for (const [key, pkg] of Object.entries({ ...importers, ...snapshots })) {
        const [consumer] = key.split('(');
        for (const deps of [
            pkg.dependencies,
            pkg.devDependencies,
            pkg.optionalDependencies,
        ]) {
            const tar = deps?.tar?.version ?? deps?.tar;
            if (!tar?.startsWith('7.')) continue;
            assert.ok(
                reviewed.has(consumer),
                `Review ${consumer} → tar@${tar}`
            );
        }
    }
});

test('archive tools meet the tar version floor for each consumer', () => {
    const from = (parent, name) => createRequire(parent.resolve(name));
    const builder = from(from(require, 'electron-builder'), 'app-builder-lib');
    const rebuild = from(builder, '@electron/rebuild');
    const nodeGyp = from(require, 'node-gyp');
    const { satisfies } = nodeGyp('semver');

    // Only the three upstream 7.x ranges documented in the dependency
    // security contract can use the older branch. Restrict each to its
    // latest backport until the parent adopts 8.x.
    for (const [name, consumer, range] of [
        ['node-gyp', nodeGyp, '>=8.2.5'],
        [
            '@webos-tools/cli',
            createRequire(require.resolve('@webos-tools/cli/package.json')),
            '^7.5.24 || >=8.2.1',
        ],
        ['app-builder-lib', builder, '^7.5.24 || >=8.2.1'],
        [
            '@electron/rebuild → node-gyp',
            from(rebuild, 'node-gyp'),
            '^7.5.24 || >=8.2.1',
        ],
    ]) {
        const { version } = consumer('tar/package.json');
        assert.ok(satisfies(version, range), `${name} resolves tar@${version}`);
    }
});

test('Angular worker options do not inherit injected environment settings', async () => {
    const buildRequire = createRequire(
        require.resolve('@angular/build/package.json')
    );
    const Piscina = buildRequire('piscina');
    const pool = new Piscina({ minThreads: 0, maxThreads: 1 });
    try {
        Object.defineProperty(Object.prototype, 'env', {
            configurable: true,
            value: { EXAMPLE_WORKER_SETTING: 'injected' },
        });
        assert.equal(pool.options.env, undefined);
    } finally {
        delete Object.prototype.env;
        await pool.destroy();
    }
});

test('configuration schema URI parsing rejects unclosed host brackets', () => {
    const confRequire = createRequire(require.resolve('electron-conf/main'));
    const ajvRequire = createRequire(confRequire.resolve('ajv'));
    const uri = ajvRequire('fast-uri');
    assert.ok(uri.parse('https://[example.test/path').error);
    assert.equal(uri.parse('https://example.test/path').error, undefined);
});

test('rate limiter address checks keep IPv4 and IPv6 subnets separate', () => {
    const limiterRequire = createRequire(require.resolve('express-rate-limit'));
    const { Address4, Address6 } = limiterRequire('ip-address');
    assert.equal(
        new Address6('a00::1').isInSubnet(new Address4('10.0.0.0/8')),
        false
    );
    assert.equal(
        new Address4('32.0.0.1').isInSubnet(new Address6('2000::/3')),
        false
    );
});

// Security floors from the October 2026 Node release, independent of the
// package specifier: a valid Electron version can still bundle an unsafe Node.
function assertPatchedNode(version) {
    const [major, minor, patch] = version.split('.').map(Number);
    const floor = { 22: [23, 4], 24: [22, 1], 26: [12, 1] }[major];
    assert.ok(
        floor &&
            (minor > floor[0] || (minor === floor[0] && patch >= floor[1])),
        `Node ${version} predates the October 2026 security fixes`
    );
}

test('development and actual Electron binary use patched Node runtimes', () => {
    assertPatchedNode(process.versions.node);
    const result = spawnSync(
        require('electron'),
        ['-p', 'JSON.stringify(process.versions)'],
        {
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
            encoding: 'utf8',
            timeout: 30_000,
        }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const versions = JSON.parse(result.stdout);
    assert.equal(versions.electron, require('electron/package.json').version);
    assertPatchedNode(versions.node);
});

test('Docker stages and CI select the repository Node version', () => {
    const version = read('.nvmrc').trim();
    assertPatchedNode(version);
    const dockerfile = read('docker/Dockerfile');
    assert.ok(dockerfile.includes(`ARG NODE_VERSION=${version}\n`));
    const stages = dockerfile.match(/^FROM .+$/gm);
    assert.equal(stages.length, 3);
    assert.ok(
        stages.every((stage) => stage.includes('node:${NODE_VERSION}-alpine'))
    );
    for (const name of readdirSync(`${root}.github/workflows`)) {
        if (!/\.ya?ml$/.test(name)) continue;
        const workflow = parse(read(`.github/workflows/${name}`));
        for (const job of Object.values(workflow.jobs ?? {})) {
            for (const step of job.steps ?? []) {
                if (!step.uses?.startsWith('actions/setup-node@')) continue;
                assert.equal(step.with?.['node-version-file'], '.nvmrc', name);
                assert.equal(step.with?.['node-version'], undefined, name);
            }
        }
    }
});

// CVE-2026-111181: the gzip decoder finishes a valid frame before processing
// the trailing data. Isolate Express so a regression cannot crash the runner.
const compressedRequestServer = `
    const express = require('express');
    const app = express();
    app.post('/', express.json(), (_req, res) => res.json({ ok: true }));
    app.get('/health', (_req, res) => res.send('healthy'));
    const server = app.listen(0, '127.0.0.1', () => {
        process.send({ port: server.address().port });
    });
`;

test(
    'Express survives trailing bytes after a compressed JSON frame',
    {
        timeout: 10_000,
    },
    async (t) => {
        const child = spawn(process.execPath, ['-e', compressedRequestServer], {
            cwd: root,
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        });
        let stderr = '';
        child.stderr.setEncoding('utf8').on('data', (chunk) => {
            stderr += chunk;
        });
        t.after(async () => {
            if (child.exitCode === null && child.signalCode === null) {
                const exited = once(child, 'exit');
                child.kill();
                await exited;
            }
        });
        const [{ port }] = await once(child, 'message', {
            signal: AbortSignal.timeout(5_000),
        });
        const socket = connect(port, '127.0.0.1');
        t.after(() => socket.destroy());
        socket.on('error', () => {
            // A vulnerable child can reset the socket; its exit is asserted below.
        });
        await once(socket, 'connect');
        let response = '';
        const responded = new Promise((resolve) => {
            socket.on('data', (chunk) => {
                response += chunk.toString();
                if (response.includes('{"ok":true}')) resolve();
            });
        });
        const body = Buffer.concat([
            gzipSync('{"value":1}'),
            Buffer.from([0]),
            Buffer.alloc(100 * 1024, 0x58),
        ]);
        socket.write(
            'POST / HTTP/1.1\r\nHost: localhost\r\n' +
                'Content-Type: application/json\r\nContent-Encoding: gzip\r\n' +
                `Content-Length: ${body.length}\r\n\r\n`
        );
        socket.write(body);
        await Promise.race([
            responded,
            once(child, 'exit').then(() => assert.fail(stderr)),
        ]);
        await delay(100);
        assert.equal(child.exitCode, null, stderr);
        const health = await fetch(`http://127.0.0.1:${port}/health`, {
            signal: AbortSignal.timeout(2_000),
        });
        assert.equal(await health.text(), 'healthy');
    }
);
