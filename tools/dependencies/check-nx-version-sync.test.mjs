import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { stringify } from 'yaml';

const validatorPath = fileURLToPath(
    new URL('./check-nx-version-sync.mjs', import.meta.url)
);

const alignedPackageJson = {
    devDependencies: {
        '@nx/angular': '22.7.1',
        nx: '22.7.1',
        'nx-electron': '22.0.0',
    },
};

const alignedPackages = {
    '@nx/angular@22.7.1': {},
    'nx@22.7.1': {},
    'nx-electron@22.0.0': {},
};

async function createFixture(t, { packageJson, packages, allowedVersions }) {
    const rootDir = await mkdtemp(join(tmpdir(), 'nx-version-sync-'));
    t.after(() => rm(rootDir, { recursive: true, force: true }));
    await writeFile(
        join(rootDir, 'package.json'),
        `${JSON.stringify(packageJson, null, 2)}\n`
    );
    await writeFile(
        join(rootDir, 'pnpm-lock.yaml'),
        stringify({ lockfileVersion: '9.0', packages })
    );
    await writeFile(
        join(rootDir, 'pnpm-workspace.yaml'),
        stringify(
            allowedVersions ? { peerDependencyRules: { allowedVersions } } : {}
        )
    );
    return rootDir;
}

function runValidator(rootDir) {
    return spawnSync(process.execPath, [validatorPath], {
        cwd: rootDir,
        encoding: 'utf8',
    });
}

test('accepts aligned official Nx packages and ignores nx-electron', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: alignedPackageJson,
        packages: alignedPackages,
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
        result.stdout,
        /Nx dependency versions are synchronized at 22\.7\.1\./
    );
});

test('allows scoped Nx peers at the workspace version and unrelated peer rules', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: alignedPackageJson,
        packages: alignedPackages,
        allowedVersions: {
            'nx-electron@22.0.0>@nx/devkit': '22.7.1',
            'nx-electron@22.0.0>@nx/workspace': '22.7.1',
            '@nx/jest@22.7.1>jest': '^30.0.0',
            'vitest@5.1.2>@types/node': '20.19.43',
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 0, result.stderr);
});

test('rejects stale or non-exact Nx peer allowances with an aligned lockfile', async (t) => {
    const allowedVersions = {
        'nx-electron@22.0.0>@nx/devkit': '22.7.0',
        'nx-electron@22.0.0>@nx/workspace': '^22.7.1',
        nx: '22.7.2',
    };
    const rootDir = await createFixture(t, {
        packageJson: alignedPackageJson,
        packages: alignedPackages,
        allowedVersions,
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    for (const [selector, version] of Object.entries(allowedVersions)) {
        assert.ok(
            result.stderr.includes(
                `pnpm-workspace.yaml: peerDependencyRules.allowedVersions["${selector}"] must match nx@22.7.1, found "${version}"`
            ),
            result.stderr
        );
    }
});

test('rejects a direct official Nx package mismatch', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                '@nx/angular': '22.7.1',
                nx: '22.7.2',
            },
        },
        packages: {
            '@nx/angular@22.7.1': {},
            'nx@22.7.2': {},
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(
        result.stderr,
        /devDependencies\["@nx\/angular"\] must match nx@22\.7\.2, found "22\.7\.1"/
    );
});

test('rejects a direct official Nx peer dependency mismatch', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                nx: '22.7.2',
            },
            peerDependencies: {
                '@nx/angular': '22.7.1',
            },
        },
        packages: {
            '@nx/angular@22.7.2': {},
            'nx@22.7.2': {},
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(
        result.stderr,
        /peerDependencies\["@nx\/angular"\] must match nx@22\.7\.2, found "22\.7\.1"/
    );
});

test('rejects an extra direct Nx declaration mismatch', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                nx: '22.7.2',
            },
            optionalDependencies: {
                nx: '22.7.1',
            },
        },
        packages: {
            'nx@22.7.2': {},
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(
        result.stderr,
        /optionalDependencies\["nx"\] must match nx@22\.7\.2, found "22\.7\.1"/
    );
});

test('rejects a non-exact root Nx version', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                '@nx/angular': '^22.7.1',
                nx: '^22.7.1',
            },
        },
        packages: alignedPackages,
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(
        result.stderr,
        /nx must use an exact semantic version, found "\^22\.7\.1"/
    );
});

test('rejects an extra resolved Nx version', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                '@nx/angular': '22.7.2',
                nx: '22.7.2',
            },
        },
        packages: {
            '@nx/angular@22.7.2': {},
            'nx@22.7.1': {},
            'nx@22.7.2': {},
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /resolved nx@22\.7\.1 must match nx@22\.7\.2/);
});

test('rejects a transitive official Nx lockfile mismatch', async (t) => {
    const rootDir = await createFixture(t, {
        packageJson: {
            devDependencies: {
                '@nx/angular': '22.7.2',
                nx: '22.7.2',
            },
        },
        packages: {
            '@nx/angular@22.7.1': {},
            'nx@22.7.2': {},
        },
    });

    const result = runValidator(rootDir);

    assert.equal(result.status, 1);
    assert.match(
        result.stderr,
        /resolved @nx\/angular@22\.7\.1 must match nx@22\.7\.2/
    );
});
