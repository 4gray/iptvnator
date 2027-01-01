import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isLocalToolingChange } from './local-tooling-scope.mjs';

// Exercise the real CLI entry points against committed merge-parent snapshots.
function fixture(t) {
    const root = realpathSync(
        mkdtempSync(path.join(tmpdir(), 'local-tool-scope-'))
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const repo = path.join(root, 'repo');
    mkdirSync(path.join(repo, 'tools/packaging'), { recursive: true });
    for (const file of [
        'pr-build-scope.mjs',
        'pr-e2e-scope.mjs',
        'local-tooling-scope.mjs',
    ]) {
        copyFileSync(
            new URL(file, import.meta.url),
            path.join(repo, 'tools/packaging', file)
        );
    }
    const env = {
        ...Object.fromEntries(
            Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))
        ),
        GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
        GITHUB_OUTPUT: path.join(root, 'output'),
        GITHUB_STEP_SUMMARY: path.join(root, 'summary'),
    };
    writeFileSync(env.GIT_CONFIG_GLOBAL, '');
    const git = (...args) =>
        execFileSync(
            'git',
            [
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.test',
                '-c',
                'commit.gpgsign=false',
                '-c',
                `core.hooksPath=${path.join(root, 'hooks')}`,
                ...args,
            ],
            {
                cwd: repo,
                env,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        ).trim();
    const write = (file, value) => {
        mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
        writeFileSync(
            path.join(repo, file),
            typeof value === 'string' ? value : JSON.stringify(value)
        );
    };
    const commit = () => {
        git('add', '.');
        git('commit', '-m', 'synthetic fixture');
    };
    const scope = (labels = []) => {
        writeFileSync(path.join(root, 'labels.json'), JSON.stringify(labels));
        // Labels alone select packaging and the macOS/Windows shards; the
        // diff decides whether each script recommends its label in a notice.
        const run = (file, recommendation, notice) => {
            writeFileSync(env.GITHUB_OUTPUT, '');
            const stdout = execFileSync(
                process.execPath,
                [
                    path.join(repo, 'tools/packaging', file),
                    '--labels-file',
                    path.join(root, 'labels.json'),
                ],
                { cwd: repo, env, encoding: 'utf8' }
            );
            return {
                ...Object.fromEntries(
                    readFileSync(env.GITHUB_OUTPUT, 'utf8')
                        .trim()
                        .split('\n')
                        .map((line) => line.split('='))
                ),
                [recommendation]: String(notice.test(stdout)),
            };
        };
        return {
            ...run(
                'pr-build-scope.mjs',
                'packaging-recommended',
                /::notice::Packaging inputs changed/
            ),
            ...run(
                'pr-e2e-scope.mjs',
                'cross-platform-recommended',
                /::notice::Platform-sensitive inputs changed/
            ),
        };
    };
    git('init', '-b', 'main');
    const manifest = {
        name: 'fixture',
        dependencies: { example: '1.0.0' },
        scripts: {
            build: 'node build.mjs',
            postinstall: 'node install.mjs',
            'pr:check': 'node tools/coverage/check-before-pr.mjs',
        },
    };
    write('package.json', manifest);
    commit();
    return { git, write, commit, scope, manifest };
}

const skipped = {
    'check-website': 'false',
    packaging: 'false',
    run: 'false',
    'cross-platform': 'false',
    'packaging-recommended': 'false',
    'cross-platform-recommended': 'false',
};

test('local check commands alone do not select runtime E2E or packaging', (t) => {
    const f = fixture(t);
    f.manifest.scripts['pr:check'] =
        'node tools/skills/local-check.mjs node tools/coverage/check-before-pr.mjs';
    f.manifest.scripts['check:local'] = 'node tools/skills/local-check.mjs';
    f.write('package.json', f.manifest);
    f.commit();
    assert.deepEqual(f.scope(), skipped);
});

test('the local resource wrapper alone does not select runtime E2E or packaging', (t) => {
    const f = fixture(t);
    f.write('tools/skills/local-check.mjs', '// synthetic local wrapper');
    f.commit();
    assert.deepEqual(f.scope(), skipped);
});

const full = {
    ...skipped,
    run: 'true',
    'packaging-recommended': 'true',
    'cross-platform-recommended': 'true',
};

test('local tooling opt-out does not mask runtime, dependency, unknown or mixed website changes', (t) => {
    const f = fixture(t);
    for (const [file, expected] of [
        ['tools/coverage/check-before-pr.mjs', skipped],
        ['tools/skills/local-check.test.mjs', skipped],
        ['apps/website/page.astro', { ...skipped, 'check-website': 'true' }],
        ['apps/electron-backend/src/main.ts', full],
        ['pnpm-lock.yaml', full],
        ['pnpm-workspace.yaml', full],
        [
            'tools/skills/unknown-tool.mjs',
            { ...full, 'cross-platform-recommended': 'false' },
        ],
        [
            'tools/coverage/e2e-shard-reports.mjs',
            { ...full, 'cross-platform-recommended': 'false' },
        ],
        ['tools/packaging/pr-build-scope.mjs.fixture', full],
        ['unknown-input', full],
        ['apps/web/src/app/example.ts', { ...skipped, run: 'true' }],
    ]) {
        f.manifest.scripts['pr:check'] += ' ';
        f.write('package.json', f.manifest);
        f.write(file, '// synthetic fixture');
        f.commit();
        assert.deepEqual(f.scope(), expected, file);
    }
});

test('cross-platform label still opts local tooling into E2E', (t) => {
    const f = fixture(t);
    f.manifest.scripts['check:local'] = 'node tools/skills/local-check.mjs';
    f.write('package.json', f.manifest);
    f.commit();
    assert.deepEqual(f.scope(['cross-platform-e2e']), {
        ...skipped,
        run: 'true',
        'cross-platform': 'true',
    });
});

test('validation target edits are local but project graph edits keep full checks', (t) => {
    const f = fixture(t);
    const project = {
        name: 'repository-skills',
        sourceRoot: 'tools/skills',
        targets: {
            test: {
                options: {
                    command: 'node --test tools/skills/example.test.mjs',
                },
            },
            lint: {
                options: { command: 'node --check tools/skills/example.mjs' },
            },
        },
    };
    f.write('tools/skills/project.json', project);
    f.commit();
    assert.deepEqual(f.scope(), { ...full, 'cross-platform-recommended': 'false' }); // New config: not an edit.
    project.targets.test.options.command +=
        ' tools/skills/local-check.test.mjs';
    f.write('tools/skills/project.json', project);
    f.commit();
    assert.deepEqual(f.scope(), skipped);
    project.implicitDependencies = ['web'];
    f.write('tools/skills/project.json', project);
    f.commit();
    assert.deepEqual(f.scope(), { ...full, 'cross-platform-recommended': 'false' });
});

test('package comparison uses the merge first parent and committed blobs', (t) => {
    const f = fixture(t);
    f.git('switch', '-c', 'local-tools');
    f.manifest.scripts['check:local'] = 'node tools/skills/local-check.mjs';
    f.write('package.json', f.manifest);
    f.commit();
    f.git('switch', 'main');
    const base = structuredClone(f.manifest);
    delete base.scripts['check:local'];
    base.dependencies.example = '2.0.0';
    f.write('package.json', base);
    f.commit();
    // Resolve a synthetic conflict explicitly so the fixture works with compact JSON.
    f.git('merge', '--no-ff', '--no-commit', '-s', 'ours', 'local-tools');
    base.scripts['check:local'] = f.manifest.scripts['check:local'];
    f.write('package.json', base);
    f.commit();
    assert.deepEqual(f.scope(), skipped);
    base.dependencies.example = '3.0.0';
    f.write('package.json', base); // An uncommitted file must not affect the decision.
    assert.deepEqual(f.scope(), skipped);
    f.commit();
    base.dependencies.example = '2.0.0';
    f.write('package.json', base); // Nor hide the committed dependency update.
    assert.deepEqual(f.scope(), full);
});

test('renames and deletions cannot hide runtime or package inputs in local tools', (t) => {
    const f = fixture(t);
    f.write('apps/electron-backend/src/main.ts', '// synthetic runtime');
    f.commit();
    f.write('tools/skills/local-check.test.mjs', '// synthetic test');
    f.git(
        'mv',
        'apps/electron-backend/src/main.ts',
        'tools/skills/local-check.mjs'
    );
    f.commit();
    assert.deepEqual(f.scope(), full);
    f.git('rm', 'package.json');
    f.commit();
    assert.deepEqual(f.scope(), full);
});

test('semantic package comparison allows only the two local script entries', async (t) => {
    const before = {
        name: 'fixture',
        version: '1.0.0',
        dependencies: { example: '1.0.0' },
        scripts: {
            build: 'node build.mjs',
            postinstall: 'node install.mjs',
            'pr:check': 'node check.mjs',
        },
    };
    for (const [name, change, expected] of [
        [
            'edit local command',
            (p) => {
                p.scripts['pr:check'] = 'node check-new.mjs';
            },
            true,
        ],
        [
            'add local command',
            (p) => {
                p.scripts['check:local'] = 'node local.mjs';
            },
            true,
        ],
        [
            'remove local command',
            (p) => {
                delete p.scripts['pr:check'];
            },
            true,
        ],
        [
            'dependencies',
            (p) => {
                p.dependencies.example = '2.0.0';
            },
            false,
        ],
        [
            'dev dependencies',
            (p) => {
                p.devDependencies = { example: '1.0.0' };
            },
            false,
        ],
        [
            'optional dependencies',
            (p) => {
                p.optionalDependencies = { example: '1.0.0' };
            },
            false,
        ],
        [
            'build command',
            (p) => {
                p.scripts.build = 'node new-build.mjs';
            },
            false,
        ],
        [
            'postinstall',
            (p) => {
                p.scripts.postinstall = 'node new-install.mjs';
            },
            false,
        ],
        [
            'preinstall',
            (p) => {
                p.scripts.preinstall = 'node setup.mjs';
            },
            false,
        ],
        [
            'prepare',
            (p) => {
                p.scripts.prepare = 'node setup.mjs';
            },
            false,
        ],
        [
            'pre local hook',
            (p) => {
                p.scripts['prepr:check'] = 'node setup.mjs';
            },
            false,
        ],
        [
            'unknown script',
            (p) => {
                p.scripts.unknown = 'node check.mjs';
            },
            false,
        ],
        [
            'remove build script',
            (p) => {
                delete p.scripts.build;
            },
            false,
        ],
        [
            'package manager',
            (p) => {
                p.packageManager = 'pnpm@10.33.0';
            },
            false,
        ],
        [
            'engines',
            (p) => {
                p.engines = { node: '24' };
            },
            false,
        ],
        [
            'package version',
            (p) => {
                p.version = '2.0.0';
            },
            false,
        ],
        [
            'pnpm configuration',
            (p) => {
                p.pnpm = { overrides: { example: '2.0.0' } };
            },
            false,
        ],
        [
            'unknown field',
            (p) => {
                p.futureBuildInput = true;
            },
            false,
        ],
        [
            'invalid local command',
            (p) => {
                p.scripts['pr:check'] = null;
            },
            false,
        ],
    ]) {
        await t.test(name, () => {
            const after = structuredClone(before);
            change(after);
            const read = (revision) =>
                JSON.stringify(revision === 'HEAD^1' ? before : after);
            assert.equal(isLocalToolingChange('package.json', read), expected);
        });
    }
    assert.equal(
        isLocalToolingChange('package.json', (revision) =>
            JSON.stringify(
                revision === 'HEAD^1'
                    ? before
                    : {
                          ...before,
                          scripts: { ...before.scripts },
                          dependencies: { ...before.dependencies },
                      },
                null,
                revision === 'HEAD' ? 4 : 0
            )
        ),
        true,
        'formatting alone'
    );
});

test('missing, malformed and unreadable snapshots conservatively retain checks', () => {
    for (const file of ['package.json', 'tools/skills/project.json']) {
        for (const invalid of [
            undefined,
            '{',
            'null',
            '[]',
            '{}',
            '{"scripts":[],"targets":[]}',
            '{"scripts":null,"targets":null}',
        ]) {
            for (const revision of ['HEAD^1', 'HEAD']) {
                assert.equal(
                    isLocalToolingChange(file, (ref) =>
                        ref === revision
                            ? invalid
                            : '{"scripts":{},"targets":{}}'
                    ),
                    false
                );
            }
        }
        assert.equal(
            isLocalToolingChange(file, () => {
                throw new Error('unreadable');
            }),
            false
        );
    }
});
