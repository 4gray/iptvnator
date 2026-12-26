import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

const root = resolve('apps/tv-webos-service');
const require = createRequire(join(root, 'bootstrap.cjs'));
const {
    registerNativePairing,
    pairingBackend,
} = require('./native-pairing.cjs');
const owner = 'com.iptvnator.tv.prototype';
const instanceId = 'synthetic-library';
const backend = 'http://10.0.0.5:4334/api';
type Reply = {
    returnValue: boolean;
    status?: number;
    body?: unknown;
    errorText?: string;
};
type Message = {
    sender: string;
    payload: unknown;
    respond: (reply: Reply) => void;
};
type Handler = (message: Message) => void;
type Failure =
    'redirect' | 'oversized' | 'timeout' | 'interrupted' | 'error' | 'cancel';

test('Node 0.12 bootstrap registers narrow service without loading modern provider bundle', () => {
    const methods = new Map<string, Handler>();
    class Service {
        constructor(name: string) {
            assert.equal(name, owner + '.service');
        }
        register(name: string, handler: Handler) {
            methods.set(name, handler);
        }
    }
    const run = (node: string) => {
        let modern = false;
        runInNewContext(readFileSync(join(root, 'bootstrap.cjs'), 'utf8'), {
            __dirname: root,
            process: { versions: { node } },
            require(name: string) {
                if (name === 'fs')
                    return {
                        readFileSync: () =>
                            JSON.stringify({ name: owner + '.service' }),
                    };
                if (name === 'webos-service') return Service;
                if (name === './main.js') {
                    modern = true;
                    return {};
                }
                return require(name);
            },
        });
        return modern;
    };
    assert.equal(run('0.12.2'), false);
    assert.deepEqual([...methods.keys()].sort(), [
        'libraryPairing',
        'libraryReply',
        'libraryRequest',
        'linkedProviderMeta',
        'pkce',
        'secureReply',
        'secureRequest',
        'start',
    ]);
    assert.equal(run('8.12.0'), true);
});

function fixture(replaced = false, failure?: Failure) {
    let handler: Handler | undefined;
    let cancel: Handler | undefined;
    let aborts = 0;
    const requests: Array<{ path: string; method: string; body: string }> = [];
    const replies: Reply[] = [];
    const transport = {
        request(
            options: { path: string; method: string },
            callback: (reply: EventEmitter) => void
        ) {
            const request = new EventEmitter() as EventEmitter & {
                end: (body?: string) => void;
                abort: () => void;
            };
            request.abort = () => {
                aborts++;
                request.emit('error', new Error('aborted'));
            };
            request.end = (body = '') => {
                requests.push({ ...options, body });
                const response = new EventEmitter() as EventEmitter & {
                    statusCode: number;
                    complete: boolean;
                };
                response.statusCode = failure === 'redirect' ? 302 : 200;
                response.complete = true;
                const value = options.path.endsWith('/instance')
                    ? {
                          service: 'iptvnator',
                          apiVersion: 1,
                          storage: 'server',
                          auth: 'token',
                          instanceId: replaced ? 'different' : instanceId,
                      }
                    : { approved: true };
                queueMicrotask(() => {
                    if (failure === 'timeout' || failure === 'cancel') return;
                    callback(response);
                    if (failure === 'redirect') return;
                    if (failure === 'oversized')
                        response.emit('data', Buffer.alloc(65537));
                    if (failure === 'interrupted') response.complete = false;
                    if (failure === 'error') response.emit('error');
                    response.emit('data', Buffer.from(JSON.stringify(value)));
                    response.emit('end');
                    response.emit('end');
                });
            };
            return request;
        },
    };
    registerNativePairing(
        {
            register(name: string, value: Handler, onCancel: Handler) {
                assert.equal(name, 'libraryPairing');
                handler = value;
                cancel = onCancel;
            },
        },
        owner,
        transport
    );
    assert.ok(handler);
    return {
        requests,
        replies,
        aborts: () => aborts,
        call(payload: unknown, sender = owner) {
            let message: Message;
            const result = new Promise<Reply>((resolve) => {
                message = {
                    sender,
                    payload,
                    respond: (reply) => {
                        replies.push(reply);
                        resolve(reply);
                    },
                };
                handler?.(message);
            });
            return Object.assign(result, { cancel: () => cancel?.(message) });
        },
    };
}

test('typed native pairing blocks foreign callers, arbitrary routes, remote HTTP and wrong instance', async () => {
    const f = fixture(true);
    assert.throws(() => pairingBackend('http://public.example/api'));
    assert.throws(() =>
        pairingBackend('https://user:secret@public.example/api')
    );
    assert.throws(() => pairingBackend('https://public.example/other'));
    assert.equal(
        (await f.call({ backend, action: 'instance' }, 'com.other.app'))
            .returnValue,
        false
    );
    assert.equal(
        (
            await f.call({
                backend,
                action: 'instance',
                headers: { authorization: 'no' },
            })
        ).returnValue,
        false
    );
    assert.equal(f.requests.length, 0);
    assert.equal(
        (
            await f.call({
                backend,
                action: 'complete',
                instanceId,
                claimId: 'a'.repeat(43),
                claimSecret: 'b'.repeat(43),
            })
        ).returnValue,
        false
    );
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].method, 'GET');
});

test('approved direct native pairing uses exact instance check and typed action before transmitting claim', async () => {
    const f = fixture();
    const result = await f.call({
        backend,
        action: 'complete',
        instanceId,
        claimId: 'a'.repeat(43),
        claimSecret: 'b'.repeat(43),
    });
    assert.equal(result.returnValue, true);
    assert.deepEqual(
        f.requests.map(({ path, method }) => [path, method]),
        [
            ['/api/v1/instance', 'GET'],
            ['/api/v1/device-pairing/complete', 'POST'],
        ]
    );
    assert.equal(f.requests[0].body, '');
    assert.deepEqual(JSON.parse(f.requests[1].body), {
        claimId: 'a'.repeat(43),
        claimSecret: 'b'.repeat(43),
    });
});

const claim = {
    backend,
    action: 'complete',
    instanceId,
    claimId: 'a'.repeat(43),
    claimSecret: 'b'.repeat(43),
};

for (const [failure, error] of [
    ['redirect', 'Redirect refused.'],
    ['oversized', 'Pairing response too large.'],
    ['interrupted', 'Pairing response interrupted.'],
    ['error', 'Pairing response failed.'],
] as const) {
    test(`native pairing ${failure} stops the request once without claiming`, async () => {
        const f = fixture(false, failure);
        assert.deepEqual(await f.call(claim), {
            returnValue: false,
            errorText: error,
        });
        assert.equal(f.aborts(), 1);
        assert.equal(f.replies.length, 1);
        assert.deepEqual(
            f.requests.map((r) => r.path),
            ['/api/v1/instance']
        );
    });
}

test('native pairing timeout aborts the stalled request and never claims', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture(false, 'timeout');
    const pending = f.call(claim);
    t.mock.timers.tick(12000);
    assert.deepEqual(await pending, {
        returnValue: false,
        errorText: 'Native pairing request timed out.',
    });
    assert.equal(f.aborts(), 1);
    assert.equal(f.replies.length, 1);
    assert.equal(f.requests.length, 1);
});

test('native service cancellation aborts once and never sends the claim', async () => {
    const f = fixture(false, 'cancel');
    const pending = f.call(claim);
    pending.cancel();
    pending.cancel();
    assert.deepEqual(await pending, {
        returnValue: false,
        errorText: 'Pairing cancelled.',
    });
    assert.equal(f.aborts(), 1);
    assert.equal(f.replies.length, 1);
    assert.equal(f.requests.length, 1);
});
