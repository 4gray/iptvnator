import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickCodecovBase } from './pick-codecov-base.mjs';

/** master is c1 <- c2 <- c3; c3 also merges the branch commit b1. */
function api(reported) {
    const parents = { c3: ['c2', 'b1'], c2: ['c1'], c1: [] };
    return async (path) => {
        if (path === 'repos/o/r/compare/master...head') {
            return { merge_base_commit: { sha: 'c3' } };
        }
        const status = path.match(
            /^repos\/o\/r\/commits\/(\w+)\/status\?per_page=100$/
        );
        if (status) {
            // The bundle status exists without a coverage report.
            const contexts = ['codecov/bundles'];
            if (reported.includes(status[1])) contexts.push('codecov/project');
            return { statuses: contexts.map((context) => ({ context })) };
        }
        const sha = path.match(/^repos\/o\/r\/git\/commits\/(\w+)$/)[1];
        return { parents: parents[sha].map((parent) => ({ sha: parent })) };
    };
}
const pick = (reported) =>
    pickCodecovBase({
        getJson: api(reported),
        repository: 'o/r',
        headSha: 'head',
    });

test('keeps the merge base when it has a report', async () => {
    assert.equal(await pick(['c3', 'c2']), 'c3');
});

test('skips commits without a report, on master only', async () => {
    assert.equal(await pick(['b1', 'c1']), 'c1'    );
});

test('finds nothing when no commit has a report', async () => {
    assert.equal(await pick([]), null);
});
