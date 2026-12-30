import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { xtreamMockServer } from '../electron-test-fixtures';

/** An Xtream portal that passes the mock server on until it is stopped. */
export async function startStoppablePortal() {
    const server = createServer((incoming, response) => {
        const upstream = httpRequest(
            new URL(incoming.url ?? '/', xtreamMockServer),
            { method: incoming.method, headers: { connection: 'close' } },
            (answer) => {
                response.writeHead(answer.statusCode ?? 502, answer.headers);
                answer.pipe(response);
            }
        );
        upstream.on('error', () => response.destroy());
        incoming.pipe(upstream);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, 'localhost', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        url: `http://localhost:${port}`,
        stop: () => {
            server.closeAllConnections();
            return new Promise<void>((resolve) =>
                server.close(() => resolve())
            );
        },
    };
}

/** Routes the running app to one of its own URLs; a file:// app has no goto. */
export async function openAppUrl(page: Page, url: string): Promise<void> {
    await page.evaluate((target) => {
        history.pushState(null, '', target);
        dispatchEvent(new PopStateEvent('popstate'));
    }, url);
}
