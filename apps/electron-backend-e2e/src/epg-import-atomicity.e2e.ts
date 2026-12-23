import { createServer, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

function fixtureAddress(server: ReturnType<typeof createServer>) {
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('No fixture port');
    }
    return address;
}

function feed(title: string, count = 1): string {
    const date = (offset: number) =>
        new Date(Date.now() + offset)
            .toISOString()
            .replace(/[-:T]/g, '')
            .slice(0, 14) + ' +0000';
    return (
        '<tv><channel id="atomic"><display-name>' +
        title +
        '</display-name></channel>' +
        Array.from(
            { length: count },
            (_, index) =>
                // Keep the fixture out of the retained archive around UTC midnight.
                `<programme channel="atomic" start="${date(60000)}" stop="${date(3600000)}"><title>${title} ${index}</title></programme>`
        ).join('') +
        '</tv>'
    );
}

for (const failure of ['xml', 'gzip', 'remove'] as const) {
    test(`@epg @electron preserves the live guide during staging and handles ${failure} without false completion`, async ({
        dataDir,
    }) => {
        let mode: 'seed' | 'failure' | 'retry' = 'seed';
        let held: ServerResponse | undefined;
        const server = createServer((request, response) => {
            const other = request.url === '/other.xml';
            if (other || mode === 'seed') {
                response.end(feed(other ? 'Other' : 'Previous'));
            } else if (mode === 'retry') {
                response.end(feed('Replacement'));
            } else {
                const xml = feed('Unpublished', 1001);
                if (failure === 'gzip') {
                    response.writeHead(200, {
                        'Content-Type': 'application/gzip',
                    });
                    const compressed = gzipSync(xml);
                    response.end(compressed.subarray(0, compressed.length - 8));
                } else {
                    response.writeHead(200, {
                        'Content-Type': 'application/xml',
                    });
                    response.write(xml.replace('</tv>', ''));
                    held = response;
                }
            }
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const address = fixtureAddress(server);
        const source = `http://127.0.0.1:${address.port}/guide.xml`;
        const otherSource = `http://127.0.0.1:${address.port}/other.xml`;
        const app = await launchElectronApp(dataDir);
        let pending: Promise<unknown> | undefined;
        try {
            for (const url of [source, otherSource]) {
                expect(
                    await app.mainWindow.evaluate(
                        (value) => window.electron.forceFetchEpg(value),
                        url
                    )
                ).toMatchObject({ success: true });
            }
            const titles = () =>
                app.mainWindow.evaluate(async () =>
                    (await window.electron.getChannelPrograms('atomic'))
                        .map((p) => p.title)
                        .sort()
                );
            expect(await titles()).toEqual(['Other 0', 'Previous 0']);
            await app.mainWindow.evaluate((url) => {
                document.documentElement.dataset['importStats'] = '0';
                document.documentElement.dataset['importStatus'] = '';
                window.electron.onEpgProgress?.((progress) => {
                    if (progress.url !== url) return;
                    document.documentElement.dataset['importStatus'] =
                        progress.status;
                    if (progress.stats)
                        document.documentElement.dataset['importStats'] =
                            String(progress.stats.totalPrograms);
                });
            }, source);
            mode = 'failure';
            pending = app.mainWindow.evaluate(
                (url) => window.electron.forceFetchEpg(url),
                source
            );
            void pending.catch(() => undefined);
            if (failure !== 'gzip') {
                await expect
                    .poll(() =>
                        app.mainWindow.evaluate(() =>
                            Number(
                                document.documentElement.dataset['importStats']
                            )
                        )
                    )
                    .toBeGreaterThanOrEqual(1000);
                expect(await titles()).toEqual(['Other 0', 'Previous 0']);
                if (failure === 'remove') {
                    expect(
                        await app.mainWindow.evaluate(
                            (url) => window.electron.clearEpgDataForSource(url),
                            source
                        )
                    ).toMatchObject({ success: true });
                } else {
                    expect(held).toBeDefined();
                    held?.end('<broken></tv>');
                }
            }
            const result = await pending;
            if (failure !== 'remove')
                expect(result).toMatchObject({ success: false });
            expect(
                await app.mainWindow.evaluate(
                    () => document.documentElement.dataset['importStatus']
                )
            ).toBe(failure === 'remove' ? 'cancelled' : 'error');
            expect(await titles()).toEqual(
                failure === 'remove' ? ['Other 0'] : ['Other 0', 'Previous 0']
            );
            mode = 'retry';
            expect(
                await app.mainWindow.evaluate(
                    (url) => window.electron.forceFetchEpg(url),
                    source
                )
            ).toMatchObject({ success: true });
            expect(await titles()).toEqual(['Other 0', 'Replacement 0']);
        } finally {
            held?.destroy();
            await pending?.catch(() => undefined);
            await closeElectronApp(app);
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
}

test('@epg @electron cancels an active replacement import from the progress panel, preserves saved guide data, and lets the queued import finish', async ({
    dataDir,
}) => {
    let mode: 'seed' | 'cancel' = 'seed';
    let held: ServerResponse | undefined;
    const server = createServer((request, response) => {
        if (request.url === '/queued.xml') {
            response.end(feed('Queued'));
            return;
        }
        if (mode === 'seed') {
            response.end(feed('Previous'));
            return;
        }
        const xml = feed('Cancelled', 1001);
        response.writeHead(200, { 'Content-Type': 'application/xml' });
        response.write(xml.replace('</tv>', ''));
        held = response;
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = fixtureAddress(server);
    const source = `http://127.0.0.1:${address.port}/guide.xml`;
    const queuedSource = `http://127.0.0.1:${address.port}/queued.xml`;
    const app = await launchElectronApp(dataDir);
    let pendingReplacement: Promise<unknown> | undefined;
    let pendingQueued: Promise<unknown> | undefined;
    try {
        expect(
            await app.mainWindow.evaluate(
                (value) => window.electron.forceFetchEpg(value),
                source
            )
        ).toMatchObject({ success: true });

        const titles = () =>
            app.mainWindow.evaluate(async () =>
                (await window.electron.getChannelPrograms('atomic'))
                    .map((p) => p.title)
                    .sort()
            );
        expect(await titles()).toEqual(['Previous 0']);

        mode = 'cancel';
        pendingReplacement = app.mainWindow.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            source
        );
        pendingQueued = app.mainWindow.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            queuedSource
        );
        void pendingReplacement.catch(() => undefined);
        void pendingQueued.catch(() => undefined);

        const cancelBtn = app.mainWindow.locator(
            '.epg-progress-panel .import-item .cancel-btn'
        );
        await expect(cancelBtn).toBeVisible();
        const queue = app.mainWindow.locator(
            '.epg-progress-panel .queue-section'
        );
        await expect(queue.locator('.queue-item')).toBeVisible();
        await expect(queue).toHaveCSS('border-top-width', '1px');
        await expect(
            app.mainWindow.locator('.epg-progress-panel .import-item').last()
        ).toHaveCSS('border-bottom-width', '0px');

        await cancelBtn.click();

        expect(await pendingReplacement).toMatchObject({
            success: false,
            cancelled: true,
        });
        expect(await pendingQueued).toMatchObject({ success: true });
        expect(await titles()).toEqual(['Previous 0', 'Queued 0']);
    } finally {
        held?.destroy();
        await pendingReplacement?.catch(() => undefined);
        await pendingQueued?.catch(() => undefined);
        await closeElectronApp(app);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

test('@epg @electron revalidates only committed feeds and forgets the validator on clear', async ({
    dataDir,
}) => {
    const seen: (string | undefined)[] = [];
    const server = createServer((request, response) => {
        seen.push(request.headers['if-none-match']);
        if (seen.length === 2) {
            response.writeHead(304, { ETag: '"one"' });
            response.end();
            return;
        }
        response.setHeader('ETag', seen.length === 1 ? '"one"' : '"two"');
        if (seen.length === 3) response.end('<tv><broken>');
        else response.end(feed(seen.length === 1 ? 'Previous' : 'Current'));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = fixtureAddress(server);
    const source = `http://127.0.0.1:${address.port}/guide.xml`;
    const app = await launchElectronApp(dataDir);
    try {
        const load = () =>
            app.mainWindow.evaluate(
                (url) => window.electron.forceFetchEpg(url),
                source
            );
        const titles = () =>
            app.mainWindow.evaluate(async () =>
                (await window.electron.getChannelPrograms('atomic')).map(
                    (row) => row.title
                )
            );
        expect(await load()).toMatchObject({ success: true });
        expect(await load()).toMatchObject({ success: true });
        expect(await titles()).toEqual(['Previous 0']);
        expect(await load()).toMatchObject({ success: false });
        expect(await titles()).toEqual(['Previous 0']);
        expect(await load()).toMatchObject({ success: true });
        expect(await titles()).toEqual(['Current 0']);
        await app.mainWindow.evaluate(
            (url) => window.electron.clearEpgDataForSource(url),
            source
        );
        expect(await load()).toMatchObject({ success: true });
        expect(seen).toEqual([undefined, '"one"', '"one"', '"one"', undefined]);
    } finally {
        await closeElectronApp(app);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
