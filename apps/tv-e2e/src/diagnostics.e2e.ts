import { expect, test, type Page } from '@playwright/test';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { addSource, backend, nav, start, xtream } from './helpers';

async function openDiagnostics(page: Page) {
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: /^Diagnostics/ }).click();
    return page.getByRole('list', { name: 'Log entries' });
}

test('Diagnostics shows what the TV did, newest first and without addresses or sign-in details, also after a restart', async ({
    page,
}) => {
    await start(page);
    await page.route(`${backend}/xtream?**`, (route) =>
        new URL(route.request().url()).searchParams.get('action') ===
        'get_series'
            ? route.fulfill({
                  json: { message: 'Service Unavailable', status: 503 },
              })
            : route.fallback()
    );
    await addSource(page, 'xtream');
    await nav(page, 'Series');
    await expect(page.locator('.error')).toContainText('Could not load titles');
    const log = await openDiagnostics(page);
    await expect(log).toContainText(
        /Xtream get_series via home server: failed after \d+\.\d s: provider error 503/
    );
    await expect(log).toContainText('Shown: Could not load titles');
    await expect(log).toContainText(/Xtream movie list: [\d,]+ entr/);
    await expect(page.locator('.diagnostics-facts')).toContainText(
        'Home server'
    );
    await expect(page.locator('.log-entry').last()).toContainText('started');
    const text = await log.innerText();
    for (const secret of [
        'user1',
        'pass1',
        new URL(xtream).host,
        new URL(backend).host,
    ])
        expect(text).not.toContain(secret);

    await page.unroute(`${backend}/xtream?**`);
    await page.reload();
    const restored = await openDiagnostics(page);
    await expect(restored).toContainText(
        'Xtream get_series via home server: failed'
    );
    await page.getByRole('button', { name: 'Clear log' }).click();
    await expect(page.locator('.diagnostics')).not.toContainText(
        'get_series via home server: failed'
    );
    await page.reload();
    await openDiagnostics(page);
    await expect(page.locator('.diagnostics')).not.toContainText(
        'get_series via home server: failed'
    );
});

/**
 * Stands in for the webOS JS service: it answers its own `/log` and passes
 * every provider route to the web backend, which serves the same routes.
 */
async function deviceService(entries: unknown[]) {
    const target = new URL(backend);
    const tokens: (string | undefined)[] = [];
    const cors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    const server: Server = createServer((req, res) => {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, cors);
            res.end();
            return;
        }
        if (req.url === '/log') {
            tokens.push(req.headers.authorization);
            res.writeHead(200, {
                ...cors,
                'Content-Type': 'application/json',
            });
            res.end(JSON.stringify({ entries }));
            return;
        }
        const forwarded = request(
            {
                hostname: target.hostname,
                port: target.port,
                path: req.url,
                method: req.method,
                headers: { ...req.headers, host: target.host },
            },
            (reply) => {
                res.writeHead(reply.statusCode ?? 502, reply.headers);
                reply.pipe(res);
            }
        );
        forwarded.on('error', () => {
            res.writeHead(502, cors);
            res.end();
        });
        req.pipe(forwarded);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    return {
        port: (server.address() as AddressInfo).port,
        tokens,
        close: () => {
            server.closeAllConnections();
            server.close();
        },
    };
}

test('with the TV service, Diagnostics adds that service’s own log', async ({
    page,
}) => {
    const service = await deviceService([
        {
            at: Date.now(),
            level: 'warn',
            text: 'xtream get_vod_streams: the provider stopped after 8.4 MB, 9.0 s (ECONNRESET)',
        },
    ]);
    try {
        await page.addInitScript(
            ({ port, channel }) => {
                class Bridge {
                    onservicecallback: (text: string) => void = () => undefined;
                    call(uri: string) {
                        const reply = uri.startsWith(
                            `luna://com.iptvnator.tv.${channel}.service/`
                        )
                            ? {
                                  returnValue: true,
                                  protocol: 1,
                                  port,
                                  token: 'synthetic-device-token',
                              }
                            : { returnValue: true };
                        setTimeout(() =>
                            this.onservicecallback(JSON.stringify(reply))
                        );
                    }
                    cancel() {
                        /* Subscription closed. */
                    }
                }
                (
                    window as unknown as { PalmServiceBridge: unknown }
                ).PalmServiceBridge = Bridge;
            },
            {
                port: service.port,
                channel: process.env.TV_NIGHTLY_VERSION
                    ? 'nightly'
                    : 'prototype',
            }
        );
        await start(page);
        // start() admits only the fixed test servers; this one has its own port.
        await page.route(`http://127.0.0.1:${service.port}/**`, (route) =>
            route.continue()
        );
        await addSource(page, 'xtream', { backend: '' });
        await openDiagnostics(page);
        await expect(page.locator('.diagnostics-facts')).toContainText(
            'This TV’s service'
        );
        await expect(
            page.locator('.log-entry', {
                hasText: 'the provider stopped after 8.4 MB',
            })
        ).toContainText('service · warn');
        expect(new Set(service.tokens)).toEqual(
            new Set(['Bearer synthetic-device-token'])
        );
    } finally {
        service.close();
    }
});
