import { expect, test, type Page } from '@playwright/test';
import { addSource, backFromPlayback, cardAction, nav, start } from './helpers';

// Chromium does not expose the native LG AudioTrackList. Keep the real media
// element, timing and decoder, and emulate only the optional native track API.
async function prepare(page: Page) {
    await page.addInitScript(() => {
        const lists = new WeakMap<
            HTMLMediaElement,
            Array<{ language: string; enabled: boolean }>
        >();
        const tracks = (video: HTMLMediaElement) => {
            if (!lists.has(video))
                lists.set(video, [
                    { language: 'en', enabled: true },
                    { language: 'fr', enabled: false },
                ]);
            return lists.get(video)!;
        };
        Object.defineProperty(HTMLMediaElement.prototype, 'audioTracks', {
            configurable: true,
            get() {
                return tracks(this);
            },
        });
        document.addEventListener(
            'loadedmetadata',
            (event) => {
                if (event.target instanceof HTMLMediaElement) {
                    const [en, fr] = tracks(event.target);
                    en.enabled = true;
                    fr.enabled = false;
                }
            },
            true
        );
    });
    await start(page);
    // An optional explicitly generated silent H264/AAC fixture exercises the
    // MP4 decoder; ordinary CI uses the existing synthetic video fixture.
    const fixture = process.env['TV_SYNTHETIC_SILENT_MP4'];
    if (fixture) {
        expect(fixture).toMatch(/synthetic-silent-h264-aac\.mp4$/);
        await page.route('**/tv-test-media.webm', (route) =>
            route.fulfill({ path: fixture, contentType: 'video/mp4' })
        );
    }
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    const video = page.locator('video');
    await video.evaluate((v: HTMLVideoElement) => {
        v.volume = 0.35;
        v.muted = false;
    });
    await page.locator('[data-focus="detail-play"]').click();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    return video;
}

type NativeModel = HTMLVideoElement & { audioTracks: { enabled: boolean }[] };
for (const { muted, choosePaused } of [
    { muted: false, choosePaused: false },
    { muted: true, choosePaused: false },
    { muted: false, choosePaused: true },
]) {
    const when = choosePaused ? 'while paused' : 'while playing';
    test(`native pause/resume repairs only the lost prior audio selection chosen ${when} (muted ${muted})`, async ({
        page,
    }) => {
        const video = await prepare(page);
        const toggle = page.locator('[data-focus="player-toggle"]');
        const pause = async () => {
            await toggle.click();
            await expect
                .poll(() => video.evaluate((v: HTMLVideoElement) => v.paused))
                .toBe(true);
        };
        if (choosePaused) await pause();
        // A real explicit language choice through the app.
        await page.getByRole('button', { name: 'Audio', exact: true }).click();
        await page.getByRole('button', { name: 'fr', exact: true }).click();
        await page.keyboard.press('Escape');
        await expect
            .poll(() =>
                video.evaluate((v: NativeModel) =>
                    v.audioTracks.map((t) => t.enabled)
                )
            )
            .toEqual([false, true]);
        if (!choosePaused) await pause();
        const before = await video.evaluate((v: NativeModel, mute) => {
            v.muted = mute;
            v.audioTracks.forEach((t) => (t.enabled = false));
            return v.currentTime;
        }, muted);
        await toggle.click();
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(before + 0.1);
        await expect
            .poll(() =>
                video.evaluate((v: NativeModel) =>
                    v.audioTracks.map((t) => t.enabled)
                )
            )
            .toEqual([false, !muted]);
        expect(
            await video.evaluate((v: HTMLVideoElement) => [v.muted, v.volume])
        ).toEqual([muted, 0.35]);
    });
}

test('opening saved position restores the known initial native audio only after its seek', async ({
    page,
}) => {
    const video = await prepare(page);
    await page.getByLabel('Playback position').fill('8');
    await expect
        .poll(() =>
            video.evaluate(
                (v: HTMLVideoElement) => !v.seeking && v.currentTime >= 8
            )
        )
        .toBe(true);
    await page.locator('[data-focus="player-toggle"]').click();
    await backFromPlayback(page);
    await nav(page, 'Home');
    await expect(page.locator('.resume-card')).toBeVisible();
    await video.evaluate((v: NativeModel) => {
        v.addEventListener(
            'seeking',
            () => {
                v.audioTracks.forEach((track) => (track.enabled = false));
                v.dataset.fixtureLostSelection = 'true';
            },
            { once: true }
        );
    });
    await cardAction(page, page.locator('.resume-card'));
    await expect(video).toHaveAttribute('data-fixture-lost-selection', 'true');
    await expect
        .poll(() =>
            video.evaluate(
                (v: HTMLVideoElement) => !v.seeking && v.currentTime >= 7.5
            )
        )
        .toBe(true);
    await expect
        .poll(() =>
            video.evaluate((v: NativeModel) =>
                v.audioTracks.map((t) => t.enabled)
            )
        )
        .toEqual([true, false]);
    expect(
        await video.evaluate((v: HTMLVideoElement) => [v.muted, v.volume])
    ).toEqual([false, 0.35]);
});
