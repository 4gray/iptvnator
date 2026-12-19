import { type PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import { isDefaultPictureAdjustments } from '@iptvnator/shared/interfaces/picture-adjustments';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const PICTURE_FILTER_ID = 'iptvnator-picture-adjustments';

/**
 * SVG filter parameters that reproduce mpv's video equalizer, so one stored
 * preference looks the same in Embedded MPV and in the web engines:
 * hue rotates ±180°, saturation and contrast scale by (v+100)/100 (contrast
 * around mid grey), brightness adds v/100, and gamma raises the result to
 * 8^(-v/100), mpv's `pow(color, 1/gamma)` with gamma = 8^(v/100).
 */
export function toPictureFilterParams(values: PlayerPictureAdjustments): {
    hueDegrees: number;
    saturation: number;
    slope: number;
    intercept: number;
    gammaExponent: number;
} {
    const slope = (values.contrast + 100) / 100;
    return {
        hueDegrees: values.hue * 1.8,
        saturation: (values.saturation + 100) / 100,
        slope,
        intercept: 0.5 * (1 - slope) + values.brightness / 100,
        gammaExponent: Math.pow(8, -values.gamma / 100),
    };
}

/** Creates or updates the one document-wide filter all web videos share. */
export function syncPictureFilter(
    doc: Document,
    values: PlayerPictureAdjustments
): void {
    let filter: Element | null = doc.getElementById(PICTURE_FILTER_ID);
    if (filter === null) {
        const svg = doc.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.style.position = 'absolute';
        svg.style.pointerEvents = 'none';
        const created = doc.createElementNS(SVG_NS, 'filter');
        created.id = PICTURE_FILTER_ID;
        created.setAttribute('color-interpolation-filters', 'sRGB');
        created.append(
            matrix(doc, 'hueRotate'),
            matrix(doc, 'saturate'),
            transfer(doc, 'linear'),
            transfer(doc, 'gamma')
        );
        svg.append(created);
        filter = created;
        doc.body.append(svg);
    }
    const params = toPictureFilterParams(values);
    const [hue, saturate, linear, gamma] = Array.from(filter.children);
    hue.setAttribute('values', String(params.hueDegrees));
    saturate.setAttribute('values', String(params.saturation));
    for (const fn of Array.from(linear.children)) {
        fn.setAttribute('slope', String(params.slope));
        fn.setAttribute('intercept', String(params.intercept));
    }
    for (const fn of Array.from(gamma.children)) {
        fn.setAttribute('exponent', String(params.gammaExponent));
    }
}

/**
 * Points one `<video>` at the shared filter while the values differ from the
 * defaults. Returns a restore function that puts back the element's previous
 * inline `filter`, so detaching leaves the engine's DOM as it found it.
 */
export class WebVideoPictureController {
    private video: HTMLVideoElement | null = null;
    private previous: { value: string; priority: string } | null = null;

    attach(video: HTMLVideoElement, values: PlayerPictureAdjustments): void {
        this.detach();
        this.video = video;
        this.apply(values);
    }

    apply(values: PlayerPictureAdjustments): void {
        const video = this.video;
        if (!video) return;
        if (isDefaultPictureAdjustments(values)) {
            this.restore();
            return;
        }
        syncPictureFilter(video.ownerDocument, values);
        if (!this.previous) {
            this.previous = {
                value: video.style.getPropertyValue('filter'),
                priority: video.style.getPropertyPriority('filter'),
            };
        }
        video.style.setProperty('filter', `url(#${PICTURE_FILTER_ID})`);
    }

    detach(): void {
        this.restore();
        this.video = null;
    }

    private restore(): void {
        const video = this.video;
        const previous = this.previous;
        this.previous = null;
        if (!video || !previous) return;
        if (previous.value) {
            video.style.setProperty(
                'filter',
                previous.value,
                previous.priority
            );
        } else {
            video.style.removeProperty('filter');
        }
    }
}

function matrix(doc: Document, type: string): Element {
    const element = doc.createElementNS(SVG_NS, 'feColorMatrix');
    element.setAttribute('type', type);
    return element;
}

function transfer(doc: Document, type: 'linear' | 'gamma'): Element {
    const element = doc.createElementNS(SVG_NS, 'feComponentTransfer');
    for (const channel of ['feFuncR', 'feFuncG', 'feFuncB']) {
        const fn = doc.createElementNS(SVG_NS, channel);
        fn.setAttribute('type', type);
        if (type === 'gamma') {
            fn.setAttribute('amplitude', '1');
            fn.setAttribute('offset', '0');
        }
        element.append(fn);
    }
    return element;
}
