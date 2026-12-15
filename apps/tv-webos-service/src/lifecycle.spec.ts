import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { LunaMessage, LunaService, runLunaService } from './lifecycle';

function fakeLuna() {
    const activity = { created: 0, completed: 0 };
    const methods: Record<
        string,
        { request: (m: LunaMessage) => void; cancel?: (m: LunaMessage) => void }
    > = {};
    const service: LunaService = {
        register(method, request, cancel) {
            methods[method] = { request, cancel };
        },
        activityManager: {
            create(_name, callback) {
                activity.created++;
                setImmediate(() => callback({}));
            },
            complete() {
                activity.completed++;
            },
        },
    };
    const start = (isSubscription = true) =>
        new Promise<{ message: LunaMessage; reply: Record<string, unknown> }>(
            (resolve) => {
                const message: LunaMessage = {
                    isSubscription,
                    respond: (reply) => resolve({ message, reply }),
                };
                methods['start'].request(message);
            }
        );
    const cancel = (message: LunaMessage) => methods['start'].cancel?.(message);
    return { service, activity, start, cancel };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const reachable = (port: unknown) =>
    fetch(`http://127.0.0.1:${port}/`).then(
        () => true,
        () => false
    );

test('subscribers share one loopback server and one keepAlive activity until the last leaves', async () => {
    const luna = fakeLuna();
    runLunaService(luna.service, {
        token: 'synthetic-token',
        idleMs: 50,
        createServer: () => createServer((_req, res) => res.end('ok')),
    });
    const first = await luna.start();
    assert.deepEqual(Object.keys(first.reply).sort(), [
        'port',
        'protocol',
        'returnValue',
        'token',
    ]);
    assert.equal(first.reply.returnValue, true);
    assert.equal(first.reply.protocol, 1);
    assert.equal(first.reply.token, 'synthetic-token');
    const second = await luna.start();
    assert.equal(second.reply.port, first.reply.port);
    await wait(10);
    assert.equal(luna.activity.created, 1);
    luna.cancel(first.message);
    await wait(100);
    assert.equal(
        await reachable(first.reply.port),
        true,
        'one subscriber left'
    );
    luna.cancel(second.message);
    await wait(150);
    assert.equal(await reachable(first.reply.port), false);
    assert.equal(luna.activity.completed, 1);
    const restarted = await luna.start();
    assert.equal(await reachable(restarted.reply.port), true);
    assert.equal(luna.activity.created, 2);
    luna.cancel(restarted.message);
});

test('returning within the grace period keeps the server; listen failures are reported', async () => {
    const luna = fakeLuna();
    runLunaService(luna.service, {
        token: 'synthetic-token',
        idleMs: 80,
        createServer: () => createServer((_req, res) => res.end('ok')),
    });
    const first = await luna.start();
    luna.cancel(first.message);
    await wait(20);
    const reload = await luna.start();
    await wait(120);
    assert.equal(reload.reply.port, first.reply.port);
    assert.equal(await reachable(reload.reply.port), true);
    luna.cancel(reload.message);

    const failing = fakeLuna();
    runLunaService(failing.service, {
        token: 'synthetic-token',
        createServer: () => {
            const server = createServer();
            server.listen = (() => {
                setImmediate(() => server.emit('error', new Error('EACCES')));
                return server;
            }) as typeof server.listen;
            return server;
        },
    });
    const refused = await failing.start(false);
    assert.equal(refused.reply.returnValue, false);
    assert.equal(failing.activity.created, 0);
});
