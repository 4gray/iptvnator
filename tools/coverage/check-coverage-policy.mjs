#!/usr/bin/env node

/**
 * Guards tools/coverage/coverage-policy.json against drift.
 *
 * Every Nx project with a `test` target must be classified in a coverage
 * tier (A, B, or C). This makes CI fail loudly when a new library is added
 * without deciding how it is tested, instead of silently skipping it.
 *
 * Usage:
 *   node tools/coverage/check-coverage-policy.mjs
 *       Validate the policy. Exits non-zero on unclassified projects, stale
 *       entries, or Tier A entries without a test target.
 *   node tools/coverage/check-coverage-policy.mjs --run-non-tier-a
 *       Run the validation command for each Tier B/C project. Uses the
 *       entry's `validationCommand` when present, falling back to
 *       `pnpm nx test <project>`. Projects with an `e2e` target are skipped
 *       here. Their Playwright runs are tracked separately.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { batchTestCommands, readResolvedProjects } from './nx-coverage-projects.mjs';

const workspaceRoot = process.cwd();
const policyPath = path.join(workspaceRoot, 'tools/coverage/coverage-policy.json');
const policy = JSON.parse(readFileSync(policyPath, 'utf8'));

const tiers = {
    tierA: policy.unitCoverage.tierA ?? [],
    tierB: policy.unitCoverage.tierB ?? [],
    tierC: policy.unitCoverage.tierC ?? [],
};

const resolvedProjects = await readResolvedProjects();
const allProjects = new Set(Object.keys(resolvedProjects));
const projectsWithTarget = (target) => new Set(
    Object.entries(resolvedProjects)
        .filter(([, project]) => project.targets?.[target])
        .map(([name]) => name)
);
const testProjects = projectsWithTarget('test');
const e2eProjects = projectsWithTarget('e2e');

function runNonTierA() {
    const validations = [];

    for (const project of [...tiers.tierB, ...tiers.tierC]) {
        if (e2eProjects.has(project.name)) {
            console.log(
                `==> Skipping ${project.name} in unit validation. ${project.reason}`
            );
            continue;
        }

        const command =
            project.validationCommand ??
            (testProjects.has(project.name)
                ? `pnpm nx test ${project.name}`
                : null);
        if (!command) {
            console.log(
                `==> Skipping ${project.name}: no validation command or test target.`
            );
            continue;
        }

        validations.push({
            name: project.name,
            command,
            hasTest: testProjects.has(project.name),
        });
    }

    let failed = false;
    for (const command of batchTestCommands(validations)) {
        console.log(`\n==> ${command}`);
        const result = spawnSync(command, {
            cwd: workspaceRoot,
            shell: true,
            stdio: 'inherit',
        });
        if (result.status !== 0) {
            failed = true;
        }
    }

    process.exit(failed ? 1 : 0);
}

if (process.argv.includes('--run-non-tier-a')) {
    runNonTierA();
}

const classified = new Map(
    Object.entries(tiers).flatMap(([tier, projects]) =>
        projects.map((project) => [project.name, tier])
    )
);

const unclassified = [...testProjects].filter((name) => !classified.has(name));
const stale = [...classified.keys()].filter((name) => !allProjects.has(name));
const tierAWithoutTest = tiers.tierA
    .map((project) => project.name)
    .filter((name) => !testProjects.has(name));

if (unclassified.length > 0) {
    console.error(
        'Coverage policy is missing projects that have a test target:\n' +
            unclassified.map((name) => `  - ${name}`).join('\n') +
            '\n\nAdd each project to a tier in tools/coverage/coverage-policy.json:' +
            '\n  tierA: runs in CI with coverage (Codecov)' +
            '\n  tierB/tierC: runs in CI without coverage'
    );
    process.exit(1);
}

if (stale.length > 0) {
    console.error(
        'Coverage policy lists projects that do not exist in the workspace:\n' +
            stale.map((name) => `  - ${name}`).join('\n') +
            '\n\nRemove them from tools/coverage/coverage-policy.json.'
    );
    process.exit(1);
}

if (tierAWithoutTest.length > 0) {
    console.error(
        'Tier A projects must have a test target, but these do not:\n' +
            tierAWithoutTest.map((name) => `  - ${name}`).join('\n') +
            '\n\nRestore the test target or move the project to Tier B/C in ' +
            'tools/coverage/coverage-policy.json.'
    );
    process.exit(1);
}

console.log(
    `Coverage policy OK: ${testProjects.size} test projects classified ` +
        `(${tiers.tierA.length} Tier A, ${tiers.tierB.length} Tier B, ${tiers.tierC.length} Tier C).`
);
