import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createProjectGraphAsync } from '@nx/devkit';

const { nodes, dependencies } = await createProjectGraphAsync({
    exitOnError: true,
});

function nxJson(command) {
    return JSON.parse(
        execSync(`pnpm nx ${command} --json`, {
            encoding: 'utf8',
            // pnpm can print warnings about generated manifests to stdout.
            env: { ...process.env, npm_config_loglevel: 'error' },
        })
    );
}

for (const file of [
    'eslint.config.mjs',
    'tools/eslint/max-lines-baseline.mjs',
]) {
    test(`changing ${file} selects every ESLint target`, () => {
        const expected = Object.values(nodes)
            .filter(({ data }) => {
                const lint = data.targets?.lint;
                return (
                    lint?.metadata?.technologies?.includes('eslint') ||
                    /\beslint\b/.test(lint?.options?.command ?? '')
                );
            })
            .map(({ name }) => name);
        assert.ok(expected.includes('electron-backend'));
        const selected = nxJson(
            `show projects --affected --withTarget=lint --files=${file}`
        );
        assert.deepEqual(
            expected.filter((name) => !selected.includes(name)),
            []
        );
    });
}

const { files: tvInputs } = nxJson('show target inputs tv:build');

test('TV builds follow both wire clients independently of Angular stores', () => {
    for (const provider of ['xtream', 'stalker']) {
        const root = `libs/portal/${provider}`;
        assert.equal(
            tvInputs.find((file) => file.startsWith(`${root}/data-access/`)),
            undefined
        );
        assert.ok(tvInputs.includes(`${root}/client/src/index.ts`), provider);
    }
});

test('TV sync follows IndexedDB without pulling in services or SQLite', () => {
    for (const root of ['libs/services/', 'libs/shared/database/']) {
        assert.equal(
            tvInputs.find((file) => file.startsWith(root)),
            undefined
        );
    }
    const store =
        'libs/shared/sync-storage/src/lib/indexeddb-sync-record-store.ts';
    assert.ok(tvInputs.includes(store), store);
});

test('activity and favorites depend on storage independently', () => {
    for (const [source, other] of [
        ['services', 'shared-sync'],
        ['shared-sync', 'services'],
    ]) {
        const imports = dependencies[source].map(({ target }) => target);
        assert.ok(imports.includes('shared-sync-storage'), source);
        assert.ok(!imports.includes(other), `${source} imports ${other}`);
    }
});

test('Tier B checks TV app tests, their library tests and the build', () => {
    const { unitCoverage } = JSON.parse(
        readFileSync('tools/coverage/coverage-policy.json', 'utf8')
    );
    const commands = unitCoverage.tierB.map(
        ({ validationCommand }) => validationCommand
    );
    assert.ok(commands.includes('pnpm nx run tv:verify-build'));
    assert.ok(commands.includes('pnpm nx test tv'));
    assert.ok(
        nodes.tv.data.targets.test.dependsOn.some(
            (dep) => dep.target === 'test' && dep.projects?.includes('tv-tests')
        )
    );
});

test('packaging:test runs each local packaging suite', () => {
    const suites = readdirSync('tools/packaging').filter((file) =>
        /\.test\.[cm]?js$/.test(file)
    );
    assert.ok(suites.length);
    const command =
        nodes.packaging.data.targets.test.options.command.split(/\s+/);
    const missing = suites.filter(
        (file) => !command.includes(`tools/packaging/${file}`)
    );
    assert.deepEqual(missing, []);
});
