import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadIntro } from '@iptvnator/tv/data-access';

const respond = (body: unknown, status = 200) => {
    globalThis.fetch = async () =>
        new Response(JSON.stringify(body), { status });
};
const signal = new AbortController().signal;

test('intro times: seconds, open start, open end dropped, 404, SkipDB fallback', async () => {
    const original = globalThis.fetch;
    try {
        respond({
            intro: [
                { start_ms: null, end_ms: 30_500 },
                { start_ms: 60_000, end_ms: null },
            ],
        });
        assert.deepEqual(await loadIntro('tt1:1:2', signal), [
            { start: 0, end: 30.5 },
        ]);
        respond({ error: 'not found' }, 404);
        assert.deepEqual(await loadIntro('tt1:1:2', signal), []);
        globalThis.fetch = async (url) => {
            if (String(url).includes('theintrodb')) throw new TypeError('down');
            return new Response(
                JSON.stringify({
                    segments: { intro: { start_ms: 1000, end_ms: 2000 } },
                })
            );
        };
        assert.deepEqual(await loadIntro('tt1:1:2', signal), [
            { start: 1, end: 2 },
        ]);
    } finally {
        globalThis.fetch = original;
    }
});
