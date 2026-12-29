import type { Page } from '@playwright/test';
import sharp from 'sharp';

type PosterBox = { left: number; top: number; right: number; bottom: number };

// Chromium can acknowledge decode() before the compositor paints a lazy
// image. Check the visible interior, excluding rounded corners and progress.
export async function blankPoster(png: Buffer, boxes: PosterBox[]) {
    const { data, info } = await sharp(png)
        .removeAlpha()
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
    return boxes.find((box) => {
        const left = Math.max(0, Math.ceil(box.left)) + 12;
        const top = Math.max(0, Math.ceil(box.top)) + 12;
        const right = Math.min(info.width, Math.floor(box.right)) - 12;
        const bottom = Math.min(info.height, Math.floor(box.bottom)) - 12;
        if (right - left < 40 || bottom - top < 40) return false;
        const first = data[top * info.width + left];
        for (let y = top; y < bottom; y += 3) {
            for (let x = left; x < right; x += 3) {
                if (data[y * info.width + x] !== first) return false;
            }
        }
        return true;
    });
}

export async function capturePosterFrame(page: Page): Promise<Buffer> {
    const posters = page.locator(
        '.rail__art:not(.rail__art--live) img, img.similar-card__poster'
    );
    for (let attempt = 0; ; attempt++) {
        const boxes = await posters.evaluateAll((images) =>
            images.map((image) => {
                const rect = image.getBoundingClientRect();
                return {
                    left: rect.left * devicePixelRatio,
                    right: rect.right * devicePixelRatio,
                    top: rect.top * devicePixelRatio,
                    bottom: rect.bottom * devicePixelRatio,
                };
            })
        );
        const png = await page.screenshot({ type: 'png' });
        const blank = await blankPoster(png, boxes);
        if (!blank) return png;
        const index = boxes.indexOf(blank);
        if (attempt === 2)
            throw new Error(
                `Poster ${index + 1} still blank at ${blank.left},${blank.top}`
            );
        await posters.nth(index).evaluate(async (element: HTMLImageElement) => {
            element.decoding = 'sync';
            await element.decode();
            await new Promise(requestAnimationFrame);
        });
    }
}
