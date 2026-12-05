import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BACKEND_UNREACHABLE_TIMEOUT_MS,
    BackendUnavailableMonitor,
    backendUnavailableMessage,
} from '@iptvnator/tv/util';

const server = 'http://tv-backend.test:3333';
type MonitorInput = Parameters<BackendUnavailableMonitor['update']>[0];
const input = (change: Partial<MonitorInput> = {}): MonitorInput => ({
    enabled: true,
    connecting: true,
    backendConnected: false,
    providerReady: false,
    server,
    ...change,
});
const monitor = (retry: () => void = () => undefined) =>
    new BackendUnavailableMonitor({ publish: () => undefined, retry });

test('backend connection timeout reports the unreachable server address', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = monitor();
    state.update(input());
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS - 1);
    assert.equal(state.error, '');
    t.mock.timers.tick(1);
    assert.equal(state.error, backendUnavailableMessage(server));
    state.dispose();
});

test('a failed attempt does not clear the unreachable server error', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = monitor();
    state.update(input());
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS);
    assert.equal(state.error, backendUnavailableMessage(server));
    state.update(input({ connecting: false }));
    assert.equal(state.error, backendUnavailableMessage(server));
    state.dispose();
});

test('a successful later connection clears the unreachable server error', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = monitor();
    state.update(input());
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS);
    assert.equal(state.error, backendUnavailableMessage(server));
    state.update(input({ connecting: false, providerReady: true }));
    assert.equal(state.error, '');
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS * 2);
    assert.equal(state.error, '');
    state.dispose();
});

test('a reachable backend is not blamed for a slow source connection', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = monitor();
    state.update(input({ backendConnected: true }));
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS * 2);
    assert.equal(state.error, '');
    state.dispose();
});

test('try again triggers a retry and restarts the timeout', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let retries = 0;
    const state = monitor(() => retries++);
    state.update(input());
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS);
    assert.equal(retries, 0);
    state.tryAgain();
    assert.equal(retries, 1);
    assert.equal(state.error, '');
    t.mock.timers.tick(BACKEND_UNREACHABLE_TIMEOUT_MS - 1);
    assert.equal(state.error, '');
    t.mock.timers.tick(1);
    assert.equal(state.error, backendUnavailableMessage(server));
    state.dispose();
});
