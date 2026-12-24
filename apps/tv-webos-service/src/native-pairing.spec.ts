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
type Handler = (message: {
    sender: string;
    payload: unknown;
    respond: (reply: Reply) => void;
}) => void;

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
    assert.deepEqual([...methods.keys()].sort(), ['libraryPairing', 'start']);
    assert.equal(run('8.12.0'), true);
});

function fixture(replaced = false) {
    let handler: Handler | undefined;
    const requests: Array<{ path: string; method: string; body: string }> = [];
    const transport = {
        request(
            options: { path: string; method: string },
            callback: (reply: EventEmitter) => void
        ) {
            const request = new EventEmitter() as EventEmitter & {
                end: (body?: string) => void;
                abort: () => void;
            };
            request.abort = () => undefined;
            request.end = (body = '') => {
                requests.push({ ...options, body });
                const response = new EventEmitter() as EventEmitter & {
                    statusCode: number;
                    complete: boolean;
                };
                response.statusCode = 200;
                response.complete = true;
                callback(response);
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
                    response.emit('data', Buffer.from(JSON.stringify(value)));
                    response.emit('end');
                });
            };
            return request;
        },
    };
    registerNativePairing(
        {
            register(name: string, value: Handler) {
                assert.equal(name, 'libraryPairing');
                handler = value;
            },
        },
        owner,
        transport
    );
    assert.ok(handler);
    return {
        requests,
        call(payload: unknown, sender = owner) {
            return new Promise<Reply>((resolve) =>
                handler?.({ sender, payload, respond: resolve })
            );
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
