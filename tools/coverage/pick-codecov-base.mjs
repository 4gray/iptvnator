#!/usr/bin/env node

/**
 * Prints `base_sha=<sha>` for GITHUB_OUTPUT: the newest master commit under a
 * pull request that has a Codecov report.
 *
 * Codecov compares a pull request with its merge base only. When that commit
 * has no report, codecov/project passes with "No report found to compare
 * against". That is common on master: the unit job skips to the newest commit
 * during bursts of merges and may still be queued for the latest ones.
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_COMMITS = 40;

/** Walks first parents, so it never lands on a commit of a merged branch. */
export async function pickCodecovBase({ getJson, repository, headSha }) {
    const repo = `repos/${repository}`;
    const comparison = await getJson(`${repo}/compare/master...${headSha}`);
    let sha = comparison.merge_base_commit.sha;

    for (let count = 0; sha && count < MAX_COMMITS; count += 1) {
        // On master commits Codecov sets this status (pull requests get a
        // check run instead) once it has processed the coverage report.
        const { statuses } = await getJson(
            `${repo}/commits/${sha}/status?per_page=100`
        );
        if (statuses.some(({ context }) => context === 'codecov/project')) {
            return sha;
        }
        const commit = await getJson(`${repo}/git/commits/${sha}`);
        sha = commit.parents[0]?.sha;
    }
    return null;
}

async function getGithubJson(path) {
    const response = await fetch(`${process.env.GITHUB_API_URL}/${path}`, {
        headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        },
        signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    let base = null;
    try {
        base = await pickCodecovBase({
            getJson: getGithubJson,
            repository: process.env.GITHUB_REPOSITORY,
            headSha: process.env.HEAD_SHA,
        });
    } catch (error) {
        console.log(`Lookup failed: ${error.message}`);
    }
    if (base) {
        console.log(`Codecov base: ${base}`);
        appendFileSync(process.env.GITHUB_OUTPUT, `base_sha=${base}\n`);
    } else {
        console.log(
            '::warning::No master commit with a Codecov report found; codecov/project may pass without a comparison.'
        );
    }
}
