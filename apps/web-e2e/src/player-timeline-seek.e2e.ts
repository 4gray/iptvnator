import { expect, test } from './fixtures';
import {
    importPlaylist,
    selectPlayer,
    serveClip,
    startClip,
} from './player-settings-panel.fixture';

test.use({ serviceWorkers: 'block' });

for (const [layout, viewport] of [
    ['wide', { width: 1600, height: 1000 }],
    ['compact', { width: 900, height: 700 }],
] as const) {
    test(`@web @playback clicking a multi-hour timeline seeks to the hovered time (${layout})`, async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await page.setViewportSize(viewport);
        await serveClip(page);
        await selectPlayer(page);
        await importPlaylist(page);
        const { video, controls } = await startClip(page);

        const duration = 4 * 60 * 60;
        // Keep the real player and range input. Replace the short clip's duration
        // and record each seek at the media boundary before the decoder clamps it.
        // Keep playback at zero so every click starts with the short elapsed label.
        await video.evaluate((element: HTMLVideoElement, seconds) => {
            const seeks: number[] = [];
            Object.defineProperties(element, {
                duration: { value: seconds },
                currentTime: {
                    get: () => 0,
                    set: (position: number) => {
                        seeks.push(position);
                        element.dataset['testSeeks'] = JSON.stringify(seeks);
                    },
                },
            });
            element.dispatchEvent(new Event('durationchange'));
        }, duration);

        const elapsed = controls.locator('.player-controls__time--current');
        const timeline = controls.locator('.player-controls__timeline-bar');
        const slider = timeline.getByRole('slider');
        const label = timeline.locator(
            '[data-test-id="player-controls-timeline-label-time"]'
        );
        await expect(slider).toBeEnabled();
        await expect(slider).toHaveAttribute('max', String(duration));
        await page.evaluate(async () => {
            await document.fonts.ready;
        });
        const readBounds = () =>
            timeline.evaluate((element) => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return { x, y, width, height };
            });
        const box = await readBounds();

        for (const [index, fraction] of [0.12, 0.31, 0.69, 0.88].entries()) {
            await test.step(`Seek at ${fraction * 100}% of the timeline`, async () => {
                await expect(elapsed).toHaveText('0:00');
                const x = Math.round(box.x + box.width * fraction);
                const y = Math.round(box.y + box.height / 2);
                const projectedSeconds = ((x - box.x) / box.width) * duration;

                await page.mouse.move(x, y);
                await expect(label).toBeVisible();
                const hoverTime = await label.innerText();
                const hoveredSeconds = hoverTime
                    .split(':')
                    .reduce((total, part) => total * 60 + Number(part), 0);
                expect.soft(hoveredSeconds).toBe(Math.floor(projectedSeconds));

                await page.mouse.down();
                await expect(elapsed).not.toHaveText('0:00');
                expect.soft(await readBounds()).toEqual(box);
                await page.mouse.up();
                const attempts = await video.getAttribute('data-test-seeks');
                const seeks: number[] = JSON.parse(attempts ?? '[]');
                expect(seeks).toHaveLength(index + 1);
                // The label truncates to seconds and the native slider steps in seconds.
                expect
                    .soft(
                        Math.abs(seeks[index] - hoveredSeconds),
                        `Hover showed ${hoverTime} but requested ${seeks[index]}s`
                    )
                    .toBeLessThanOrEqual(1);
            });
        }
    });
}
