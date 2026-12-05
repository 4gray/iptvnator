import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BACKEND_UNREACHABLE_TIMEOUT_MS,
    BackendUnavailableMonitor,
    backendUnavailableMessage,
} from '@iptvnator/tv/util';

const server = 'http://tv-backend.test:3333';

test('backend connection timeout reports the unreachable server address', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const monitor = new BackendUnavailableMonitor({
        publish: () => undefined,
        retry: () => undefined,
    });
    monitor.update({ connecting: true, backendConnected: false, server });
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS - 1);
    assert.equal(monitor.error, '');
    t.mock.timers.tick(1);
    assert.equal(monitor.error, backendUnavailableMessage(server));
    monitor.dispose();
});

test('a successful later connection clears the unreachable server error', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const monitor = new BackendUnavailableMonitor({
        publish: () => undefined,
        retry: () => undefined,
    });
    monitor.update({ connecting: true, backendConnected: false, server });
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS);
    assert.equal(monitor.error, backendUnavailableMessage(server));
    monitor.update({ connecting: false, backendConnected: true, server });
    assert.equal(monitor.error, '');
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS * 2);
    assert.equal(monitor.error, '');
    monitor.dispose();
});

test('a reachable backend is not blamed for a slow source connection', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const monitor = new BackendUnavailableMonitor({
        publish: () => undefined,
        retry: () => undefined,
    });
    monitor.update({ connecting: true, backendConnected: true, server });
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS * 2);
    assert.equal(monitor.error, '');
    monitor.dispose();
});

test('try again triggers a retry and restarts the timeout', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let retries = 0;
    const monitor = new BackendUnavailableMonitor({
        publish: () => undefined,
        retry: () => retries++,
    });
    monitor.update({ connecting: true, backendConnected: false, server });
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS);
    assert.equal(retries, 0);
    monitor.tryAgain();
    assert.equal(retries, 1);
    assert.equal(monitor.error, '');
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS - 1);
    assert.equal(monitor.error, '');
    t.mock.timers.tick(1);
    assert.equal(monitor.error, backendUnavailableMessage(server));
    monitor.dispose();
});
