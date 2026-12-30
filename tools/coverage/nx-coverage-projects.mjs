import path from 'node:path';

/** Resolve inferred and explicit targets once, using the same graph as Nx runs. */
export async function readResolvedProjects() {
    const { createProjectGraphAsync } = await import('@nx/devkit');
    const graph = await createProjectGraphAsync({ exitOnError: false });
    // Nx has already applied target defaults and expanded cwd/command tokens.
    return Object.fromEntries(
        Object.entries(graph.nodes).map(([name, node]) => [name, node.data])
    );
}

// Share Nx startup for consecutive plain test targets. A custom build or
// validation command remains a barrier and runs in its original position.
export function batchTestCommands(validations) {
    const commands = [];
    const tests = [];
    function flush() {
        if (!tests.length) return;
        commands.push(
            `pnpm nx run-many --target=test --parallel=2 --output-style=static --projects=${tests.join(',')}`
        );
        tests.length = 0;
    }
    for (const { name, command, hasTest } of validations) {
        if (hasTest && command === `pnpm nx test ${name}` && /^[\w-]+$/.test(name)) {
            tests.push(name);
        } else {
            flush();
            commands.push(command);
        }
    }
    flush();
    return commands;
}

export function buildCoverageNxArgs({
    project,
    resolvedProject,
    workspaceRoot,
    workers,
}) {
    const target = resolvedProject?.targets?.test;
    if (!target) {
        throw new Error(`Tier A project ${project.name} has no test target.`);
    }
    if (target.executor !== 'nx:run-commands') {
        throw new Error(
            `Tier A project ${project.name} uses unsupported test executor: ${target.executor}`
        );
    }

    const args = [
        'nx',
        'run',
        `${project.name}:test`,
        '--output-style=static',
        '--',
        `--maxWorkers=${workers}`,
    ];
    if (target.metadata?.technologies?.includes('vitest')) {
        return [
            ...args,
            '--coverage',
            '--reporter=default',
            '--reporter=junit',
            `--outputFile.junit=${path.join(workspaceRoot, 'coverage', project.root, 'junit.xml')}`,
        ];
    }

    // The ESM wrapper uses the shared workspace Jest config; inferred Jest
    // targets and the web app use their project-local Jest configs.
    const mode =
        project.jestRootMode ??
        (target.metadata?.technologies?.includes('jest')
            ? 'project'
            : 'workspace');
    if (mode !== 'workspace' && mode !== 'project') {
        throw new Error(
            `Tier A project ${project.name} has unsupported jestRootMode: ${mode}`
        );
    }
    const sourcePrefix = (
        mode === 'project'
            ? path.relative(project.root, project.sourceRoot)
            : project.sourceRoot
    )
        .split(path.sep)
        .join('/');

    return [
        ...args,
        '--reporters=default',
        '--reporters=jest-junit',
        '--coverage',
        `--coverageDirectory=${path.join(workspaceRoot, 'coverage', project.root)}`,
        `--collectCoverageFrom=${sourcePrefix}/**/*.{ts,js,mjs,html}`,
        `--collectCoverageFrom=!${sourcePrefix}/**/*.{spec,test}.ts`,
        `--collectCoverageFrom=!${sourcePrefix}/**/test-setup.ts`,
        `--collectCoverageFrom=!${sourcePrefix}/**/test-stubs/**`,
        `--collectCoverageFrom=!${sourcePrefix}/**/*.generated.*`,
        `--collectCoverageFrom=!${sourcePrefix}/**/environments/**`,
        `--collectCoverageFrom=!${sourcePrefix}/**/index.ts`,
    ];
}
