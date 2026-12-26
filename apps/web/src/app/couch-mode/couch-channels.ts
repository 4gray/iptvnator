import { CouchChannelRequest } from '@iptvnator/shared/interfaces';

export const CHANNEL_TIMINGS = {
    /** Wait after the last digit before tuning. */
    digitTimeoutMs: 1500,
    maxDigits: 4,
    /** Pause after the last channel key before tuning. */
    zapSettleMs: 600,
    /** Channels loaded in quick succession fail to play. */
    zapMinGapMs: 2000,
    noticeMs: 1500,
};

const NOTICE_STYLE =
    'position:fixed;transform:translateX(-50%);z-index:2147483647;' +
    'padding:6px 24px;border-radius:12px;background:rgba(0,0,0,0.85);' +
    'color:#fff;font:600 28px/1.2 sans-serif;pointer-events:none';

/** The embedded player with its dock, whose video may be a native window. */
const DOCKED_VIDEO =
    'app-embedded-mpv-player .embedded-mpv-player--controls-enabled ' +
    '.embedded-mpv-player__viewport';
/** The frame-copy engine's video is ordinary DOM, which can be drawn over. */
const DOM_VIDEO = '.embedded-mpv-player__frame-canvas';

/** Channel numbers typed on the remote, and its channel keys. */
export class CouchChannels {
    private digits = '';
    private steps = 0;
    private lastZapAt = -Infinity;
    private digitTimer: ReturnType<typeof setTimeout> | undefined;
    private zapTimer: ReturnType<typeof setTimeout> | undefined;
    private noticeTimer: ReturnType<typeof setTimeout> | undefined;
    private notice: HTMLElement | undefined;

    /**
     * `offset`: typed number = position in the list + offset, for playlists
     * whose numbering does not start at the first entry.
     */
    constructor(
        private readonly doc: Document,
        private readonly tune: (request: CouchChannelRequest) => void,
        private readonly offset: () => number
    ) {}

    /** True while a channel number is being typed. */
    get typing(): boolean {
        return this.digits !== '';
    }

    addDigit(digit: string): void {
        clearTimeout(this.digitTimer);
        this.digits += digit;
        this.show(this.digits);
        if (this.digits.length >= CHANNEL_TIMINGS.maxDigits) {
            this.submit();
            return;
        }
        this.digitTimer = setTimeout(
            () => this.submit(),
            CHANNEL_TIMINGS.digitTimeoutMs
        );
    }

    /** Tunes the number typed so far. */
    submit(): void {
        clearTimeout(this.digitTimer);
        if (!this.typing) return;
        const typed = Number(this.digits);
        this.digits = '';
        const position = typed - this.offset();
        if (position < 1) {
            this.show(`✕ ${typed}`, true);
            return;
        }
        this.show(`→ ${typed}`, true);
        this.tune({ number: position });
    }

    /** Counts the presses, then changes channel once. */
    zap(step: 1 | -1): void {
        clearTimeout(this.zapTimer);
        this.steps += step;
        this.show(`CH ${this.steps > 0 ? '+' : ''}${this.steps}`);
        const sinceLast = Date.now() - this.lastZapAt;
        this.zapTimer = setTimeout(
            () => this.flushZap(),
            Math.max(
                CHANNEL_TIMINGS.zapSettleMs,
                CHANNEL_TIMINGS.zapMinGapMs - sinceLast
            )
        );
    }

    cancel(): void {
        clearTimeout(this.digitTimer);
        clearTimeout(this.zapTimer);
        this.digits = '';
        this.steps = 0;
        this.hide();
    }

    private flushZap(): void {
        const step = this.steps;
        this.steps = 0;
        this.hide();
        // Back and forth: stay on the channel.
        if (step === 0) return;
        this.lastZapAt = Date.now();
        this.tune({ step });
    }

    private show(text: string, briefly = false): void {
        clearTimeout(this.noticeTimer);
        if (!this.notice) {
            this.notice = this.doc.createElement('div');
            this.notice.setAttribute('data-couch-notice', '');
            this.notice.setAttribute('role', 'status');
            this.notice.style.cssText = NOTICE_STYLE;
        }
        // Only the fullscreen element and its content are shown in fullscreen.
        const host = this.doc.fullscreenElement ?? this.doc.body;
        if (this.notice.parentElement !== host) host.appendChild(this.notice);
        this.notice.textContent = text;
        this.place(this.notice);
        if (briefly) {
            this.noticeTimer = setTimeout(
                () => this.hide(),
                CHANNEL_TIMINGS.noticeMs
            );
        }
    }

    /**
     * A native video window paints above every element, so the notice goes in
     * the dock just below it; anywhere else it sits near the top.
     */
    private place(notice: HTMLElement): void {
        const video = [
            ...this.doc.querySelectorAll<HTMLElement>(DOCKED_VIDEO),
        ].find((element) => !element.querySelector(DOM_VIDEO));
        const area = video?.getBoundingClientRect();
        notice.style.top = area ? `${area.bottom + 8}px` : '12%';
        notice.style.left = area ? `${area.left + area.width / 2}px` : '50%';
    }

    private hide(): void {
        clearTimeout(this.noticeTimer);
        this.notice?.remove();
    }
}
