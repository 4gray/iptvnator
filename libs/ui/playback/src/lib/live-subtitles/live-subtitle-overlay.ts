import { readStoredSubtitleStyle } from '../player-controls/subtitle-style';

/**
 * Draws live subtitles over a `<video>` (or the canvas of Embedded MPV):
 * one centred block near the bottom, sized from the height of the picture
 * like the browser's own cues. It is a
 * sibling of the video rather than a `TextTrack`, because every engine owns
 * the element's text tracks differently (hls.js switches them off, Video.js
 * draws its own). Text only ever goes in through `textContent`.
 */
export class LiveSubtitleOverlay {
    private readonly root: HTMLDivElement;
    private readonly line: HTMLDivElement;
    private readonly block: HTMLSpanElement;
    private readonly bar: HTMLElement | null;
    private readonly barWatch: MutationObserver | null = null;

    constructor(video: HTMLElement) {
        const doc = video.ownerDocument;
        this.root = doc.createElement('div');
        this.root.dataset['testId'] = 'live-subtitles';
        this.root.setAttribute('aria-live', 'off');
        Object.assign(this.root.style, {
            position: 'absolute',
            inset: '0',
            containerType: 'size',
            pointerEvents: 'none',
            zIndex: '1',
        });
        const line = doc.createElement('div');
        this.line = line;
        Object.assign(line.style, {
            position: 'absolute',
            left: '6%',
            right: '6%',
            bottom: REST_BOTTOM,
            textAlign: 'center',
            transition: 'bottom 200ms ease-out',
        });
        this.block = doc.createElement('span');
        Object.assign(this.block.style, {
            display: 'none',
            padding: '0.12em 0.5em',
            borderRadius: '0.2em',
            background: 'rgba(8, 8, 8, 0.78)',
            lineHeight: '1.3',
            whiteSpace: 'pre-line',
            overflowWrap: 'anywhere',
            boxDecorationBreak: 'clone',
        });
        line.appendChild(this.block);
        this.root.appendChild(line);
        (video.parentElement ?? doc.body).appendChild(this.root);
        this.bar = findControlBar(video);
        if (this.bar && typeof MutationObserver === 'function') {
            this.barWatch = new MutationObserver(() => this.place());
            this.barWatch.observe(this.bar, {
                attributes: true,
                attributeFilter: ['class'],
            });
        }
        this.place();
    }

    /** The line sits above the control bar while that is on screen. */
    private place(): void {
        const bar = this.bar;
        const raised = !!bar?.classList.contains(BAR_VISIBLE_CLASS);
        const clearance = raised
            ? this.root.getBoundingClientRect().bottom -
              (bar?.getBoundingClientRect().top ?? 0)
            : 0;
        this.line.style.bottom =
            clearance > 0
                ? `max(${REST_BOTTOM}, ${Math.round(clearance) + 10}px)`
                : REST_BOTTOM;
    }

    /** Shows a cue, a quieter status line, or nothing. */
    show(text: string | null, kind: 'cue' | 'notice' = 'cue'): void {
        if (!text) {
            this.block.style.display = 'none';
            this.block.textContent = '';
            return;
        }
        const style = readStoredSubtitleStyle();
        const scale = style.sizePercent / 100;
        const size = (kind === 'cue' ? 5 : 3.4) * scale;
        Object.assign(this.block.style, {
            display: 'inline',
            fontSize: `max(13px, ${size}cqh)`,
            color: kind === 'cue' ? (style.color ?? '#fff') : '#d6dbe4',
            fontStyle: kind === 'cue' ? 'normal' : 'italic',
        });
        this.block.dataset['kind'] = kind;
        this.block.textContent = text;
    }

    destroy(): void {
        this.barWatch?.disconnect();
        this.root.remove();
    }
}

const REST_BOTTOM = '9%';
/** The shared controls' dock and its on-screen state class. */
const BAR_SELECTOR = '.player-controls__bar';
const BAR_VISIBLE_CLASS = 'player-controls__bar--visible';

/** The control bar of the player that owns `video`, a few levels up. */
function findControlBar(video: HTMLElement): HTMLElement | null {
    let host: HTMLElement | null = video.parentElement;
    for (let level = 0; host && level < 6; level += 1) {
        const bar = host.querySelector<HTMLElement>(BAR_SELECTOR);
        if (bar) {
            return bar;
        }
        host = host.parentElement;
    }
    return null;
}
