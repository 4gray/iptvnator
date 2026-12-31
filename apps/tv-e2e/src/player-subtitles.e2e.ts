import { expect, test, type Page } from '@playwright/test';
import { addSource, nav, start } from './helpers';

/** Stands in for webapis.avplay, which exists only on Samsung TVs. */
async function fakeAvplay(page: Page, prepares: boolean) {
    await page.addInitScript((works) => {
        const calls: string[] = [];
        let listener: Record<string, (...args: unknown[]) => void> = {};
        let state = 'NONE';
        let time = 0;
        const playing = () => {
            if (state !== 'PLAYING') throw new Error('InvalidStateError');
        };
        const info = (value: object) => JSON.stringify(value);
        const tracks = [
            { index: 0, type: 'VIDEO', extra_info: '{}' },
            { index: 1, type: 'AUDIO', extra_info: info({ language: 'en' }) },
            { index: 2, type: 'AUDIO', extra_info: info({ language: 'tu' }) },
            {
                index: 3,
                type: 'TEXT',
                extra_info: info({ track_lang: 'tu  ' }),
            },
            {
                index: 4,
                type: 'TEXT',
                extra_info: info({ track_lang: 'de  ' }),
            },
            {
                index: 5,
                type: 'TEXT',
                extra_info: info({ track_lang: 'tu  ' }),
            },
        ];
        const avplay = {
            open: () => void (state = 'IDLE'),
            close: () => {
                calls.push('close');
                state = 'NONE';
            },
            prepareAsync: (done: () => void, failed: () => void) =>
                setTimeout(() => {
                    if (works) state = 'READY';
                    (works ? done : failed)();
                }, 20),
            play: () => {
                state = 'PLAYING';
                calls.push('play');
            },
            pause: () => {
                playing();
                state = 'PAUSED';
                calls.push('pause');
            },
            suspend: () => calls.push('suspend'),
            restore: () => calls.push('restore'),
            seekTo: (ms: number, done: () => void) => {
                calls.push(`seek ${Math.round(ms / 1000)} ${state}`);
                setTimeout(() => {
                    time = ms;
                    done();
                }, 20);
            },
            getCurrentTime: () => time,
            getDuration: () => 3600000,
            getTotalTrackInfo: () => tracks,
            getCurrentStreamInfo: () => [tracks[0], tracks[1]],
            setSelectTrack: (type: string, index: number) => {
                playing();
                calls.push(`${type} ${index}`);
            },
            setDisplayRect: () => undefined,
            setDisplayMethod: () => undefined,
            setListener: (value: typeof listener) => (listener = value),
        };
        Object.assign(window, {
            webapis: { avplay },
            avplayCalls: calls,
            subtitle: (text: string, ms = 0) =>
                listener['onsubtitlechange'](ms, text, 0),
        });
    }, prepares);
}
const calls = (page: Page) =>
    page.evaluate(
        () => (window as unknown as { avplayCalls: string[] }).avplayCalls
    );
const say = (page: Page, text: string, ms = 0) =>
    page.evaluate(
        ([line, time]) =>
            (
                window as unknown as {
                    subtitle: (t: string, ms: number) => void;
                }
            ).subtitle(line as string, time as number),
        [text, ms]
    );
const SETTING = 'iptvnator-tv-samsung-file-player';
const useSamsungPlayer = (page: Page) =>
    page.addInitScript(
        (key) => window.localStorage.setItem(key, 'on'),
        SETTING
    );
async function playMovie(page: Page) {
    await start(page);
    // After `start`, whose own route would win otherwise. The mock server varies
    // the file type; only MKV and MP4 go to AVPlay.
    await page.route('**/xtream?**', async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        await route.fulfill({
            response,
            body: body.replace(/("container_extension":\s*)"\w+"/g, '$1"mkv"'),
        });
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();
}

test('Samsung TVs show subtitles from the file and remember the language', async ({
    page,
}) => {
    await fakeAvplay(page, true);
    await useSamsungPlayer(page);
    await playMovie(page);
    const button = page.locator('[data-focus="player-tracks"]');
    const dialog = page.getByRole('dialog', { name: 'Audio & subtitles' });
    const subtitles = dialog.getByRole('region', {
        name: 'Subtitles',
        exact: true,
    });
    const audio = dialog.getByRole('region', { name: 'Audio', exact: true });
    const line = page.locator('.player-subtitles');
    await expect(button).toHaveAccessibleName('Audio & subtitles');
    await say(page, 'Not chosen yet');
    await expect(line).toHaveText('');

    await button.click();
    await expect(subtitles.getByRole('button')).toHaveText([
        'Off',
        'Türkçe',
        'Deutsch',
        'Türkçe 2',
    ]);
    await expect(audio.getByRole('button')).toHaveText(['English', 'Türkçe']);
    await subtitles
        .getByRole('button', { name: 'Türkçe', exact: true })
        .click();
    await expect(
        subtitles.getByRole('button', { name: 'Türkçe', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => calls(page)).toContain('TEXT 3');
    // Audio tracks go through the same dialog and the same player.
    await audio.getByRole('button', { name: 'Türkçe' }).click();
    await expect.poll(() => calls(page)).toContain('AUDIO 2');
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await say(page, '-Ne?\r<br><i>-Gel</i>\r');
    await expect(line).toHaveText('-Ne?\n-Gel');
    await say(page, ' ');
    await expect(line).toHaveText('');
    // A line ends after its own time even when the TV reports no end.
    await say(page, 'Short line', 400);
    await expect(line).toHaveText('Short line');
    await expect(line).toHaveText('');

    await say(page, 'Before the jump');
    await page.getByRole('button', { name: 'Forward 10 seconds' }).click();
    await expect.poll(() => calls(page)).toContain('seek 10 PLAYING');
    await expect(line).toHaveText('');

    await page.locator('[data-focus="player-toggle"]').click();
    await expect.poll(() => calls(page)).toContain('pause');
    // Past the first minutes, so the position is worth resuming.
    await page.getByRole('slider').focus();
    for (let press = 0; press < 30; press++)
        await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect
        .poll(async () => (await calls(page)).filter((c) => /PAUSED/.test(c)))
        .toHaveLength(1);
    const saved = (await calls(page)).find((c) => /PAUSED/.test(c))!;
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('[data-focus="nav:movies"]')).toBeVisible();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.locator('[data-focus="detail-play"]').click();
    // One jump, before the first frame.
    await expect.poll(() => calls(page)).toContain('play');
    await page.waitForTimeout(1000);
    expect((await calls(page)).filter((c) => /^seek/.test(c))).toEqual([
        saved.replace('PAUSED', 'READY'),
    ]);
    // The remembered language is on again without opening the dialog.
    await expect.poll(() => calls(page)).toContain('TEXT 3');
    await button.click();
    await expect(
        subtitles.getByRole('button', { name: 'Türkçe', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await subtitles.getByRole('button', { name: 'Off' }).click();
    await expect(
        subtitles.getByRole('button', { name: 'Off' })
    ).toHaveAttribute('aria-pressed', 'true');
});

test('a file the Samsung player rejects plays in the native element', async ({
    page,
}) => {
    await fakeAvplay(page, false);
    await useSamsungPlayer(page);
    await playMovie(page);
    await expect
        .poll(() =>
            page
                .locator('.native-player video')
                .evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0.1);
    await expect(page.locator('.native-player video')).toBeVisible();
    expect(await calls(page)).toContain('close');
});

test('the Samsung player stays off until it is turned on in Settings', async ({
    page,
}) => {
    await fakeAvplay(page, true);
    await playMovie(page);
    await expect
        .poll(() =>
            page
                .locator('.native-player video')
                .evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0.1);
    expect(await calls(page)).toEqual([]);
    await page.reload();
    await expect(page.locator('[data-focus="nav:movies"]')).toBeVisible();
    await nav(page, 'Settings');
    await page.locator('[data-focus="settings:playback"]').click();
    const setting = page.getByRole('checkbox', {
        name: 'Samsung player for films and episodes',
    });
    await expect(setting).not.toBeChecked();
    await setting.check();
    await page.locator('[data-focus="settings:playback:save"]').click();
    await expect(page.getByRole('status')).toHaveText(
        'Settings saved on this TV.'
    );
    expect(
        await page.evaluate((key) => window.localStorage.getItem(key), SETTING)
    ).toBe('on');
});
