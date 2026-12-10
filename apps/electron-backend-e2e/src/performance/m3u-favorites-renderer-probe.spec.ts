import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { installM3uFavoriteRendererProbe } from './m3u-favorites-renderer-probe';
import { m3uFavoriteMeasurement } from './m3u-favorites-journey-record';
import type { Capture } from './m3u-favorites-probe';

test('renderer records the clicked control and its icon independently of persistence', async () => {
    const dom = new JSDOM(
        '<button><mat-icon>favorite_border</mat-icon></button>',
        { runScripts: 'outside-only' }
    );
    const window = dom.window;
    // tsx/esbuild preserves function names through this helper when serializing.
    Object.defineProperty(window, '__name', { value: (fn: unknown) => fn });
    try {
        window.eval(
            `(${installM3uFavoriteRendererProbe.toString()})(document.querySelector('button'), 'favorite')`
        );
        assert.equal(window.__m3uFavoriteProbe!.click, null);
        window.document.body.click();
        assert.equal(window.__m3uFavoriteProbe!.click, null);
        window.document.querySelector('button')!.click();
        assert.ok(window.__m3uFavoriteProbe!.click);
        assert.equal(window.__m3uFavoriteProbe!.icon, null);
        window.document.querySelector('mat-icon')!.textContent = 'favorite';
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.ok(
            window.__m3uFavoriteProbe!.icon! >=
                window.__m3uFavoriteProbe!.click!
        );
        window.__m3uFavoriteProbe!.stop();
    } finally {
        window.close();
    }
});
test('record preserves separate icon/commit/ack times and fails closed on missing/crash evidence', () => {
    const capture = {
        calls: [
            {
                channel: 'DB_UPSERT_APP_PLAYLIST',
                playlistId: 'synthetic',
                start: 5,
                end: 100,
            },
        ],
        ack: 110,
        transfers: [
            { id: 'synthetic', items: 1000, direction: 'renderer-to-main' },
        ],
        errors: [],
        cpu: { user: 1000, system: 1000 },
        rssBefore: 1,
        rssAfterCommit: 2,
        sampledPeakRss: 2,
        maxTimerDelayMs: 0,
    } satisfies Capture;
    const renderer = { click: 1, icon: 2, maxTimerDelayMs: 0 };
    const record = m3uFavoriteMeasurement(capture, renderer, 'synthetic');
    assert.equal(
        record.counters['renderer.fullPlaylistTransfersPerMutation'],
        1
    );
    assert.equal(record.wallClock.clickToIconMs, 1);
    assert.equal(record.wallClock.clickToCommitMs, 99);
    assert.equal(record.wallClock.clickToDatabaseWorkEndMs, 99);
    assert.equal(record.wallClock.clickToAckObservedMs, 109);
    assert.throws(() =>
        m3uFavoriteMeasurement(
            capture,
            { ...renderer, icon: null },
            'synthetic'
        )
    );
    assert.throws(() =>
        m3uFavoriteMeasurement({ ...capture, ack: null }, renderer, 'synthetic')
    );
    assert.throws(() =>
        m3uFavoriteMeasurement({ ...capture, calls: [] }, renderer, 'synthetic')
    );
    assert.throws(() =>
        m3uFavoriteMeasurement(
            capture,
            { ...renderer, click: 120 },
            'synthetic'
        )
    );
});
