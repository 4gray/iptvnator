import { expect, test, type Page } from '@playwright/test';
import { addSource, nav, start } from './helpers';

interface Call {
    method: string;
    params: Record<string, unknown>;
}
type TvWindow = Window & { mediaCalls: Call[]; PalmServiceBridge: unknown };

/** Stands in for LG's media service, which Chromium does not have. */
async function installMediaService(page: Page) {
    await page.evaluate(() => {
        const scope = window as unknown as TvWindow;
        scope.mediaCalls = [];
        // The TV assigns an ID once a stream starts loading.
        const video = document.querySelector('video') as HTMLVideoElement & {
            mediaId?: string;
        };
        video.addEventListener('loadstart', () => {
            if (video.currentSrc) video.mediaId = '_media1';
        });
        scope.PalmServiceBridge = class {
            onservicecallback = (_: string) => undefined as void;
            cancel() {
                return undefined;
            }
            call(uri: string, args: string) {
                const method = uri.replace('luna://com.webos.media/', '');
                scope.mediaCalls.push({ method, params: JSON.parse(args) });
                const reply = {
                    returnValue: true,
                    ...(method === 'subscribe'
                        ? {
                              sourceInfo: {
                                  programInfo: [
                                      {
                                          videoTrackInfo: [{}],
                                          audioTrackInfo: [
                                              {
                                                  language: 'eng',
                                                  codec: 'eac3',
                                                  channels: 6,
                                              },
                                              {
                                                  language: 'ger',
                                                  codec: 'aac',
                                                  channels: 2,
                                              },
                                          ],
                                          subtitleTrackInfo: [
                                              { language: 'eng' },
                                              { language: 'ara' },
                                              { language: 'ger' },
                                              { language: '(null)' },
                                          ],
                                      },
                                  ],
                              },
                          }
                        : {}),
                };
                setTimeout(() => this.onservicecallback(JSON.stringify(reply)));
            }
        };
    });
}
const calls = (page: Page, method: string) =>
    page.evaluate(
        (name) =>
            (window as unknown as TvWindow).mediaCalls
                .filter((call) => call.method === name)
                .map((call) => call.params),
        method
    );

test('the remote turns embedded subtitles on, styles them and keeps the choice', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', {
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await installMediaService(page);
    await page.locator('[data-focus="detail-play"]').click();
    await expect(page.locator('[data-focus="player-toggle"]')).toBeFocused();

    const button = page.locator('[data-focus="player-tracks"]');
    await button.focus();
    await expect(button).toHaveAccessibleName('Audio & subtitles');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Audio & subtitles' });
    const subtitles = dialog.getByRole('region', {
        name: 'Subtitles',
        exact: true,
    });
    const audio = dialog.getByRole('region', { name: 'Audio', exact: true });
    await expect(subtitles.getByRole('button')).toHaveText([
        'Off',
        'English',
        'Arabic',
        'German',
        'Track 4',
    ]);
    const arabic = subtitles.getByRole('button', { name: 'Arabic' });
    await arabic.focus();
    await page.keyboard.press('Enter');
    await expect(arabic).toHaveAttribute('aria-pressed', 'true');
    await expect
        .poll(async () => (await calls(page, 'selectTrack')).pop())
        .toEqual({ mediaId: '_media1', type: 'text', index: 1 });
    expect((await calls(page, 'setSubtitleEnable')).pop()).toEqual({
        mediaId: '_media1',
        enable: true,
    });
    await audio.getByRole('button', { name: 'German · AAC' }).click();
    expect((await calls(page, 'selectTrack')).pop()).toEqual({
        mediaId: '_media1',
        type: 'audio',
        index: 1,
    });

    await dialog
        .getByRole('button', { name: 'Subtitle style and timing' })
        .click();
    const panel = page.getByRole('dialog', { name: 'Subtitle style' });
    await expect(dialog).toHaveCount(0);
    await expect(
        panel.getByRole('button', { name: 'Medium', exact: true })
    ).toBeFocused();
    await panel.getByRole('button', { name: 'XL', exact: true }).click();
    expect((await calls(page, 'setSubtitleFontSize')).pop()).toEqual({
        mediaId: '_media1',
        fontSize: 3,
    });
    await panel.getByRole('button', { name: 'Later' }).click();
    await expect(panel.getByRole('status')).toHaveText('0.25 s later');
    expect((await calls(page, 'setSubtitleSync')).pop()).toEqual({
        mediaId: '_media1',
        sync: 250,
    });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(
        await page.evaluate(() =>
            JSON.parse(localStorage.getItem('iptvnator.tv.subtitles') ?? '{}')
        )
    ).toMatchObject({ on: true, language: 'ara', style: { size: 3 } });
});
