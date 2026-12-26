import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';
import { routePlayableStreams } from './playable-stream-fixture';

// Synthetic channels, teams and programmes only.
const MINUTE = 60_000;
const GAME = 'North City - South Town';
const LATER_GAME = 'Harbour United - Ridge Rovers';
// The screen joins the two sides with a dash of its own.
const SHOWN = /North City . South Town/;
const SHOWN_LATER = /Harbour United . Ridge Rovers/;

function xmltvTime(ms: number): string {
    return (
        new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000'
    );
}

interface Listing {
    channel: string;
    start: number;
    stop: number;
    title: string;
}

function xmltv(channels: [id: string, name: string][], listings: Listing[]) {
    const heads = channels.map(
        ([id, name]) =>
            `<channel id="${id}"><display-name>${name}</display-name></channel>`
    );
    const rows = listings.map(
        (row) =>
            `<programme start="${xmltvTime(row.start)}" stop="${xmltvTime(row.stop)}" channel="${row.channel}"><title>${row.title}</title></programme>`
    );
    return `<?xml version="1.0" encoding="UTF-8"?>\n<tv>${heads.join('')}${rows.join('')}</tv>\n`;
}

/**
 * A day that has a game on now on two schedules and another one later,
 * both starting inside today's local window whatever the clock says.
 */
function guides(now: number) {
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    const endOfDay = midnight + 24 * 60 * MINUTE;
    const start = Math.max(now - 20 * MINUTE, midnight + MINUTE);
    const stop = now + 100 * MINUTE;
    const later = Math.min(stop + 30 * MINUTE, endOfDay - 5 * MINUTE);
    const filler = (channel: string, title: string, shift: number) => ({
        channel,
        start: start - (180 + shift) * MINUTE,
        stop: start - shift * MINUTE,
        title,
    });
    return [
        xmltv(
            [
                ['arena.one', 'Arena One'],
                ['arena.two', 'Arena Two'],
            ],
            [
                filler('arena.one', 'Morning Magazine', 0),
                {
                    channel: 'arena.one',
                    start,
                    stop,
                    title: `Football. LIVE. ${GAME}`,
                },
                filler('arena.two', 'Studio Hour', 15),
                {
                    channel: 'arena.two',
                    start: later,
                    stop: later + 110 * MINUTE,
                    title: `Football. ${LATER_GAME}`,
                },
            ]
        ),
        xmltv(
            [['city.sport', 'City Sport']],
            [
                filler('city.sport', 'Local Report', 40),
                {
                    channel: 'city.sport',
                    start: start + 5 * MINUTE,
                    stop: stop + 5 * MINUTE,
                    title: `Football: ${GAME}`,
                },
            ]
        ),
    ];
}

/**
 * Settings → Labs → Sports: off by default; switched on, it finds games in
 * the imported XMLTV guide, binds them to M3U channels by `tvg-id` and
 * starts the channel that shows a game now.
 */
test('@sports @electron @epg the Sports lab finds a game in the guide and opens its channel', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const servers = await Promise.all(
        guides(Date.now()).map((body) =>
            createMutableTextServer(body, {
                contentType: 'application/xml',
                resourcePath: '/guide.xml',
            })
        )
    );
    const playlist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'Arena One HD',
                tvgId: 'arena.one',
                url: 'https://streams.example.test/arena-one.m3u8',
            },
            {
                name: 'Arena Two HD',
                tvgId: 'arena.two',
                url: 'https://media.example.test/arena-two.m3u8',
            },
            {
                name: 'Kitchen Channel',
                url: 'https://media.example.test/kitchen.m3u8',
            },
        ]),
        { resourcePath: '/sports-lab.m3u' }
    );
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await routePlayableStreams(page);
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await waitForM3uCatalog(page);
        for (const server of servers) {
            const result = await page.evaluate(
                (url) => window.electron.forceFetchEpg(url),
                server.resourceUrl
            );
            expect(result.success).toBe(true);
        }

        // The lab is off: its route is closed and nothing is scanned.
        await openSettings(page);
        // Exercise list previews with continuation across pages disabled.
        await openSettingsSection(page, 'playback');
        await setSwitch(
            page.getByTestId('mini-player-toggle').getByRole('switch'),
            false
        );
        await saveSettings(page);
        await openSettingsSection(page, 'labs');
        const toggle = page
            .getByTestId('labs-sports-toggle')
            .getByRole('switch');
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        await setSwitch(toggle, true);
        await page.getByTestId('labs-sports-open').click();
        await page.waitForURL(/\/workspace\/sports/);

        const matches = page.getByTestId('sports-match');
        await expect(matches.filter({ hasText: SHOWN })).toBeVisible({
            timeout: 30_000,
        });
        await expect(matches.filter({ hasText: SHOWN_LATER })).toBeVisible();

        // The switch above the list narrows it to what is live.
        await expect(page.getByTestId('sports-air-all')).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        await page.getByTestId('sports-air-live').click();
        await expect(matches.filter({ hasText: SHOWN })).toBeVisible();
        await expect(matches.filter({ hasText: SHOWN_LATER })).toHaveCount(0);
        // The later game carries no live or replay mark: it is only under All.
        await expect(page.getByTestId('sports-air-unclear')).toBeVisible();
        await expect(page.getByTestId('sports-air-replay')).toBeDisabled();
        await page.getByTestId('sports-air-all').click();
        await expect(matches.filter({ hasText: SHOWN_LATER })).toBeVisible();

        // The answer names channels by id only: no stream address.
        const answer = await page.evaluate(async () => {
            const from = new Date();
            from.setHours(0, 0, 0, 0);
            return JSON.stringify(
                await window.electron.findSportsGuide?.({
                    fromMs: from.getTime(),
                    toMs: from.getTime() + 24 * 3_600_000,
                    nowMs: Date.now(),
                    selection: 'all',
                })
            );
        });
        expect(answer).toContain('North City');
        expect(answer).not.toContain('example.test');
        expect(answer).not.toContain('127.0.0.1');

        await matches.filter({ hasText: SHOWN }).click();
        const detail = page.getByTestId('sports-detail');
        await expect(detail.getByTestId('sports-detail-title')).toContainText(
            SHOWN
        );
        // Both schedules list the game; only Arena One is in the playlist,
        // so it is the one channel to start and City Sport is only named.
        await expect(detail.getByTestId('sports-show')).toHaveCount(1);
        await expect(detail.getByTestId('sports-show')).toContainText(
            'Arena One HD'
        );
        // Under the channel: the guide's own line for it.
        await expect(detail.getByTestId('sports-guide-line')).toContainText(
            `Football. LIVE. ${GAME}`
        );
        await expect(detail.getByTestId('sports-elsewhere')).toContainText(
            'City Sport'
        );
        // The row names the channel, and the clock has no AM or PM.
        const row = matches.filter({ hasText: SHOWN });
        await expect(row).toContainText('Arena One HD');
        await expect(page.getByTestId('sports-list')).not.toContainText(
            /\b[AP]M\b/
        );

        // Why the label says what it says waits behind the info button.
        await expect(detail.getByTestId('sports-show-why')).toHaveCount(0);
        await detail.getByTestId('sports-details-toggle').click();
        await expect(detail.getByTestId('sports-show-why')).toHaveCount(1);
        await detail.getByTestId('sports-details-toggle').click();

        // The guide entry opens in the shared programme dialog.
        await detail.getByTestId('sports-show').hover();
        await detail.getByTestId('sports-programme').click();
        const dialog = page.locator('.epg-programme-dialog-panel');
        await expect(dialog).toContainText(`Football. LIVE. ${GAME}`);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);

        // Following a side puts the game under "My games" and offers a filter.
        await expect(page.getByTestId('sports-mine-only')).toHaveCount(0);
        await detail.getByTestId('sports-follow-team').first().click();
        await expect(row.getByTestId('sports-mine-mark')).toBeVisible();
        await page.getByTestId('sports-mine-only').click();
        await expect(matches).toHaveCount(1);
        await page.getByTestId('sports-mine-only').click();
        // Pinning works on its own, without following anyone.
        await detail.getByTestId('sports-follow-team').first().click();
        await expect(page.getByTestId('sports-mine-only')).toHaveCount(0);
        await detail.getByTestId('sports-pin').click();
        await expect(row.getByTestId('sports-mine-mark')).toBeVisible();

        // Team or channel is typed in the workspace header's search box.
        const search = page.locator('#workspace-shell-search-input');
        await expect(search).toHaveAttribute('placeholder', 'Team or channel');
        await search.fill('harbour');
        await expect(matches).toHaveCount(1);
        await search.fill('');
        await expect(matches).not.toHaveCount(1);
        await matches.filter({ hasText: SHOWN }).click();

        // A list short enough to scroll, to see its position come back.
        await page.addStyleTag({
            content: '.sports__list { max-height: 120px !important; }',
        });
        const list = page.getByTestId('sports-list');
        await page.getByTestId('sports-air-live').click();
        await expect(matches).toHaveCount(1);
        await list.evaluate((element) => element.scrollTo({ top: 40 }));
        await expect
            .poll(() => list.evaluate((element) => element.scrollTop))
            .toBe(40);
        // Play opens the channel in the small window; the list stays, and
        // the channel shows that it is the one playing.
        const watch = detail.getByTestId('sports-watch-show');
        const mini = page.getByTestId('mini-player');
        const picture = mini.locator('video');
        await watch.click();
        await expect(mini).toContainText('Arena One HD', { timeout: 20_000 });
        await expect
            .poll(() =>
                picture.evaluate(
                    (video) => (video as HTMLVideoElement).currentTime
                )
            )
            .toBeGreaterThan(0);
        expect(page.url()).toMatch(/\/workspace\/sports/);
        await expect(watch).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('sports-watch-row')).toHaveAttribute(
            'aria-pressed',
            'true'
        );

        // Another channel takes the window over, whether it plays or not.
        await page.getByTestId('sports-air-all').click();
        await matches.filter({ hasText: SHOWN_LATER }).click();
        const early = detail.getByTestId('sports-open-channel');
        await early.click();
        await expect(mini).toContainText('Arena Two HD');
        await expect(early).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('sports-watch-row')).toHaveAttribute(
            'aria-pressed',
            'false'
        );
        // The same button stops it.
        await early.click();
        await expect(mini).toHaveCount(0);

        await page.getByTestId('sports-air-live').click();
        await matches.filter({ hasText: SHOWN }).click();
        await list.evaluate((element) => element.scrollTo({ top: 40 }));
        await watch.click();
        await expect(mini).toContainText('Arena One HD');
        // The window leads to the channel's page, which takes playback over.
        await mini.hover();
        await mini.getByTestId('mini-player-expand').click();
        await page.waitForURL(/\/workspace\/playlists\/.+\/all$/);
        await expect(channelItemByTitle(page, 'Arena One HD')).toHaveClass(
            /active/,
            { timeout: 20_000 }
        );
        await expect(mini).toHaveCount(0);

        // Back from the channel: the same match, side and list position.
        await page.goBack();
        await page.waitForURL(/\/workspace\/sports/);
        await expect(page.getByTestId('sports-air-live')).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        await expect(matches).toHaveCount(1);
        await expect(detail.getByTestId('sports-detail-title')).toContainText(
            SHOWN
        );
        await expect
            .poll(() => list.evaluate((element) => element.scrollTop))
            .toBe(40);

        // The mini player is off, so the preview ends with the screen.
        await watch.click();
        await expect(mini).toBeVisible();
        await openSettings(page);
        await expect(mini).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
        await playlist.close();
        await Promise.all(servers.map((server) => server.close()));
    }
});
