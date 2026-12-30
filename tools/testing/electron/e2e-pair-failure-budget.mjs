import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const failureLimit = 3;

// Only final unexpected outcomes consume a slot. Successful retries, expected
// failures and declared skips retain Playwright's ordinary PR budget semantics.
export function isFinalUnexpected(test, result) {
    return (
        result.retry >= test.retries &&
        result.status !== test.expectedStatus &&
        result.status !== 'skipped' &&
        result.status !== 'interrupted'
    );
}

export function recordFinalFailure(directory, id) {
    const key = createHash('sha256').update(id).digest('hex');
    try {
        mkdirSync(join(directory, key));
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
    }
    return countFinalFailures(directory);
}

export function countFinalFailures(directory) {
    return readdirSync(directory).filter((name) => /^[a-f0-9]{64}$/.test(name))
        .length;
}

export default class SharedPairFailureBudget {
    onTestEnd(test, result) {
        if (isFinalUnexpected(test, result)) {
            const count = recordFinalFailure(
                process.env.IPTVNATOR_E2E_PAIR_FAILURE_BUDGET,
                test.id
            );
            const supervisor = process.env.IPTVNATOR_E2E_PAIR_SUPERVISOR_PID;
            if (
                count >= failureLimit &&
                supervisor &&
                process.platform === 'linux' &&
                /^[1-9]\d*$/.test(supervisor)
            ) {
                process.kill(Number(supervisor), 'SIGUSR2');
            }
        }
    }
}
