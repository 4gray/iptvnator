import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    describeError,
    LoggedGateway,
    ProviderRequestError,
    TV_LOG_LIMIT,
    TvLog,
    type ProviderGateway,
} from '@iptvnator/tv/data-access';
import { scrubLogText } from '@iptvnator/tv/util';
import { source } from './catalog-fixtures';

class MemoryStorage {
    values = new Map<string, string>();
    getItem(key: string) {
        return this.values.get(key) ?? null;
    }
    setItem(key: string, value: string) {
        this.values.set(key, value);
    }
    removeItem(key: string) {
        this.values.delete(key);
    }
}

test('log text keeps no address, account, token or device identity', () => {
    const text = scrubLogText(
        `GET http://viewer:pass@provider.invalid/live/u1/p1/7.ts failed: username=viewer2 password="s3cret word" token: tok123 Bearer qwerty mac 00:1A:79:12:34:56 sn=SN0001 ${'f'.repeat(40)}`
    );
    for (const secret of [
        'provider.invalid',
        'viewer',
        's3cret',
        'tok123',
        'qwerty',
        '00:1A:79',
        'SN0001',
        'f'.repeat(40),
    ])
        assert.ok(!text.includes(secret), `${secret} in ${text}`);
    assert.match(text, /^GET \[address\] failed: username=\[hidden\]/);
    assert.ok(scrubLogText('word '.repeat(200)).length <= 400);
    assert.equal(
        scrubLogText('increase IPTVNATOR_MAX_PROVIDER_RESPONSE_MB on it'),
        'increase IPTVNATOR_MAX_PROVIDER_RESPONSE_MB on it',
        'a setting name is no token'
    );
    assert.equal(
        scrubLogText('rejected SYNTHETIC_DEVICE_IDENTITY_TOKEN_VALUE'),
        'rejected [hidden]',
        'a token in capitals is still hidden'
    );
});

test('an address keeps no account part, even with parentheses or quotes in it', () => {
    const text = scrubLogText(
        "Playback error 4: could not open http://provider.invalid/live/viewer(x1)/pw'secret/7.ts (demuxer)"
    );
    for (const secret of ['provider.invalid', 'viewer', 'x1', 'secret'])
        assert.ok(!text.includes(secret), `${secret} in ${text}`);
    assert.equal(text, 'Playback error 4: could not open [address] (demuxer)');
});

test('a Stalker refusal is logged by its kind, never in the portal’s own words', () => {
    const refusal = Object.assign(
        new Error(
            'Stalker portal refused the session (blocked): Account viewer42 on tv.example.net is blocked'
        ),
        { name: 'StalkerPortalError', kind: 'blocked' }
    );
    assert.equal(
        describeError(refusal),
        'access refused (StalkerPortalError: blocked)'
    );
});

test('a log whose storage refuses every call still starts and keeps its entries', () => {
    const refuse = () => {
        throw new Error('SecurityError: storage is disabled');
    };
    const log = new TvLog({
        getItem: refuse,
        setItem: refuse,
        removeItem: refuse,
    });
    log.info('test', 'started');
    log.flush();
    assert.equal(log.list().at(-1)?.text, 'started');
});

test('the log keeps its newest entries across a restart and forgets a cleared log', () => {
    const storage = new MemoryStorage();
    let now = 1000;
    const log = new TvLog(storage, () => now);
    for (let i = 0; i < TV_LOG_LIMIT + 5; i++) log.info('test', `event ${i}`);
    log.flush();
    const restored = new TvLog(storage, () => now);
    const entries = restored.list();
    assert.equal(entries.length, TV_LOG_LIMIT);
    assert.equal(entries[0].text, 'event 5');
    assert.equal(entries[entries.length - 1].text, `event ${TV_LOG_LIMIT + 4}`);
    now = 2000;
    restored.clear();
    const cleared = new TvLog(storage);
    assert.deepEqual(cleared.list(), []);
    assert.equal(cleared.cleared, 2000);
    storage.setItem('iptvnator.tv.log', '{broken');
    assert.deepEqual(new TvLog(storage).list(), []);
});

test('provider requests are logged by API name, gateway and outcome, never by their values', async () => {
    const log = new TvLog();
    const inner: ProviderGateway = {
        async request(_source, _route, params, signal) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            if (params.action === 'get_vod_streams')
                throw new ProviderRequestError(
                    502,
                    true,
                    false,
                    false,
                    'ECONNRESET'
                );
            return [{ stream_id: 1 }];
        },
        clear: () => undefined,
    };
    const gateway = new LoggedGateway(inner, 'device', log);
    const signal = new AbortController().signal;
    const account = { username: 'viewer', password: 'secret-pass' };
    await assert.rejects(
        gateway.request(
            source,
            'xtream',
            { action: 'get_vod_streams', ...account },
            signal
        )
    );
    await gateway.request(
        source,
        'xtream',
        { action: 'get_live_streams', ...account },
        signal
    );
    // Quick detail requests and cancelled ones add no line.
    await gateway.request(source, 'xtream', { action: 'get_vod_info' }, signal);
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(
        gateway.request(
            source,
            'stalker',
            { type: 'stb', action: 'handshake', token: 'tok-123' },
            cancelled.signal
        )
    );
    await gateway.request(
        source,
        'stalker',
        { type: 'stb', action: 'handshake', token: 'tok-123' },
        signal
    );
    const lines = log.list().map((e) => `${e.level} ${e.area} ${e.text}`);
    assert.equal(lines.length, 3, lines.join('\n'));
    assert.match(
        lines[0],
        /^warn gateway Xtream get_vod_streams via TV service: failed after \d+\.\d s: provider error 502 \(HTTP 502, from the provider, ECONNRESET\)$/
    );
    assert.match(
        lines[1],
        /^info gateway Xtream get_live_streams via TV service: answered in \d+\.\d s · 1 entry$/
    );
    assert.match(lines[2], /^info gateway Stalker stb\/handshake via/);
    const logged = JSON.stringify(log.list());
    for (const secret of ['viewer', 'secret-pass', 'tok-123'])
        assert.ok(!logged.includes(secret), secret);
});
