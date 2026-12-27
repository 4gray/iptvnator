import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    CLOUDFLARE_CLI_SCOPES,
    createCloudflareSetupCli,
} from './cloudflare-setup-cli';

jest.mock('node:child_process', () => ({ spawn: jest.fn() }));

const prefix = 'Visit this link to authenticate: ';
const authorization = new URL('https://dash.cloudflare.com/oauth2/auth');
authorization.search = new URLSearchParams({
    response_type: 'code',
    client_id: 'cbca97e7-c331-4cdd-8fd8-e25a451b98bf',
    redirect_uri: 'http://localhost:8877/oauth/callback',
    scope: [...CLOUDFLARE_CLI_SCOPES, 'offline_access'].join(' '),
    state: 's'.repeat(32),
    code_challenge: 'c'.repeat(43),
    code_challenge_method: 'S256',
}).toString();

function pipeFixture() {
    const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: jest.fn(),
    });
    (spawn as jest.Mock).mockReturnValue(child);
    return child;
}

async function disposeFixture(
    cli: ReturnType<typeof createCloudflareSetupCli>
) {
    const child = pipeFixture();
    const disposed = cli.dispose();
    child.emit('close', 0);
    await disposed;
}

describe('isolated CLI process failure fences', () => {
    let root: string;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'iptvnator-cli-pipe-'));
        jest.useFakeTimers();
        jest.clearAllMocks();
    });
    afterEach(() => {
        jest.useRealTimers();
        rmSync(root, { recursive: true, force: true });
    });

    it('cancels a running command when its deadline elapses', async () => {
        const child = pipeFixture();
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            jest.fn()
        );
        const signal = new AbortController();
        const result = cli.request(['accounts', 'list'], signal.signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'timeout',
        });
        jest.advanceTimersByTime(30_000);
        expect(child.kill).toHaveBeenCalledTimes(1);
        child.emit('close', null);
        await assertion;
        await cli.dispose();
        expect(readdirSync(root)).toEqual([]);
    });

    it('redacts and rejects command output when the user cancels in flight', async () => {
        const child = pipeFixture();
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            jest.fn()
        );
        const signal = new AbortController();
        const result = cli.request(['accounts', 'list'], signal.signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'cancelled',
        });
        signal.abort();
        child.stdout.emit(
            'data',
            Buffer.from('synthetic confidential response')
        );
        expect(child.kill).toHaveBeenCalledTimes(1);
        child.emit('close', 0);
        await assertion;
        await cli.dispose();
    });

    it('opens the validated browser URL exactly once and rejects repeated authorization requests', async () => {
        const child = pipeFixture();
        const open = jest.fn(async () => undefined);
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            open
        );
        const result = cli.authorize(new AbortController().signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'command-failed',
        });
        const line = prefix + authorization.href;
        child.stderr.emit('data', Buffer.from(line.slice(0, 50)));
        child.stderr.emit('data', Buffer.from(line.slice(50) + '\r\n'));
        await Promise.resolve();
        expect(open).toHaveBeenCalledWith(authorization.href);
        child.stderr.emit('data', Buffer.from(line + '\n'));
        expect(child.kill).toHaveBeenCalledTimes(1);
        child.emit('close', 0);
        await assertion;
        expect(open).toHaveBeenCalledTimes(1);
        await disposeFixture(cli);
    });

    it('does not open a valid authorization URL if cancelled before the browser callback runs', async () => {
        const child = pipeFixture();
        const open = jest.fn(async () => undefined);
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            open
        );
        const controller = new AbortController();
        const result = cli.authorize(controller.signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'cancelled',
        });
        child.stderr.emit(
            'data',
            Buffer.from(prefix + authorization.href + '\n')
        );
        controller.abort();
        child.emit('close', null);
        await assertion;
        expect(open).not.toHaveBeenCalled();
        expect(child.kill).toHaveBeenCalled();
        await disposeFixture(cli);
    });
    it('fails closed if a browser launch is rejected', async () => {
        const child = pipeFixture();
        const open = jest
            .fn()
            .mockRejectedValue(new Error('synthetic browser failure'));
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            open
        );
        const result = cli.authorize(new AbortController().signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'command-failed',
        });
        child.stderr.emit(
            'data',
            Buffer.from(prefix + authorization.href + '\n')
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(child.kill).toHaveBeenCalled();
        child.emit('close', null);
        await assertion;
        await disposeFixture(cli);
    });

    it('bounds browser launch time and ignores late oversized diagnostic lines', async () => {
        const child = pipeFixture();
        const open = jest.fn(() => new Promise<void>(() => undefined));
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            open
        );
        const result = cli.authorize(new AbortController().signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'command-failed',
        });
        child.stderr.emit(
            'data',
            Buffer.from(
                'x'.repeat(9000) + '\n' + prefix + authorization.href + '\n'
            )
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(open).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(10_000);
        expect(child.kill).toHaveBeenCalled();
        child.stderr.emit(
            'data',
            Buffer.from(prefix + authorization.href + '\n')
        );
        child.emit('close', null);
        await assertion;
        expect(open).toHaveBeenCalledTimes(1);
        await disposeFixture(cli);
    });

    it('does not invoke the browser when a foreign endpoint appears', async () => {
        const child = pipeFixture();
        const open = jest.fn();
        const cli = createCloudflareSetupCli(
            { node: 'fixture', entry: 'fake' },
            root,
            open
        );
        const result = cli.authorize(new AbortController().signal);
        const assertion = expect(result).rejects.toMatchObject({
            reason: 'command-failed',
        });
        child.stderr.emit(
            'data',
            Buffer.from(prefix + 'https://foreign.example.test/' + '\n')
        );
        expect(child.kill).toHaveBeenCalledTimes(1);
        child.emit('close', 0);
        await assertion;
        expect(open).not.toHaveBeenCalled();
        await disposeFixture(cli);
    });
});
