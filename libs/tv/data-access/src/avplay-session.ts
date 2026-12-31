import { trackLanguageName } from '@iptvnator/tv/util';

interface AvTrack {
    index: number;
    type: 'VIDEO' | 'AUDIO' | 'TEXT';
    extra_info: string;
}
export interface AvPlay {
    open(url: string): void;
    close(): void;
    prepareAsync(done: () => void, failed: (error: unknown) => void): void;
    play(): void;
    pause(): void;
    suspend(): void;
    restore(): void;
    seekTo(ms: number, done: () => void, failed: () => void): void;
    getCurrentTime(): number;
    getDuration(): number;
    getTotalTrackInfo(): AvTrack[];
    getCurrentStreamInfo(): AvTrack[];
    setSelectTrack(type: 'AUDIO' | 'TEXT', index: number): void;
    setDisplayRect(x: number, y: number, width: number, height: number): void;
    setDisplayMethod(method: string): void;
    setListener(listener: Record<string, (...args: never[]) => void>): void;
}
export interface TvSubtitles {
    /** One language code per track, in file order. */
    readonly languages: string[];
    /** Position in `languages`, or -1 while off. */
    active: number;
    select(position: number): void;
}
export const subtitleEvent = 'tvsubtitle';
/** The subtitles of the file a video element plays through AVPlay, if any. */
export const fileSubtitles = new WeakMap<HTMLVideoElement, TvSubtitles>();
export const subtitlesOf = (video: HTMLVideoElement | null) =>
    video ? fileSubtitles.get(video) : undefined;

function trackLanguage(track: AvTrack) {
    try {
        const info = JSON.parse(track.extra_info);
        return String(info.track_lang ?? info.language ?? '').trim();
    } catch {
        return '';
    }
}
/** AVPlay separates lines with <br> and may keep the file's own markup. */
function plainText(text: string) {
    return text
        .replace(/\r/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
        .trim();
}
const attempt = (action: () => void) => {
    try {
        action();
        return true;
    } catch {
        // AVPlay throws when a call does not fit its current state.
        return false;
    }
};

/** One file in AVPlay, with the state and timing of a media element. */
export class AvplaySession {
    ready = false;
    paused = true;
    ended = false;
    seeking = false;
    error: { code: number; message: string } | null = null;
    duration = NaN;
    private target = 0;
    private queued?: number;
    private closed = false;
    private audio: AvTrack[] = [];
    private audioActive = -1;
    private text: AvTrack[] = [];
    private started?: { done: () => void; failed: (error: Error) => void };
    private selecting?: ReturnType<typeof setInterval>;
    readonly subtitles: TvSubtitles;
    audioTracks: { length: number; [index: number]: unknown } = { length: 0 };

    constructor(
        readonly url: string,
        private avplay: AvPlay,
        private view: HTMLElement,
        private emit: (name: string, detail?: string) => void,
        private unsupported: () => void
    ) {
        const select = (position: number) => {
            this.subtitles.active = this.text[position] ? position : -1;
            this.showLine('');
            this.applyTracks();
        };
        this.subtitles = { languages: [], active: -1, select };
    }
    open() {
        const { avplay } = this;
        const opened = attempt(() => {
            avplay.open(this.url);
            avplay.setListener({
                oncurrentplaytime: () => {
                    this.fitView();
                    this.emit('timeupdate');
                },
                onstreamcompleted: () => {
                    this.ended = this.paused = true;
                    attempt(() => avplay.pause());
                    this.emit('ended');
                },
                onsubtitlechange: (ms: number, text: string) => {
                    if (this.subtitles.active >= 0 && !this.seeking)
                        this.showLine(plainText(String(text)), Number(ms));
                },
                onerror: (type: string) => this.fail(String(type)),
            });
            this.fitView();
            attempt(() =>
                avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX')
            );
            avplay.prepareAsync(
                () => !this.closed && this.prepared(),
                () => this.fail('prepare')
            );
        });
        if (!opened) this.fail('open');
    }
    private line?: { ms: number; timer?: ReturnType<typeof setTimeout> };
    /** AVPlay need not report the end of a line, so it ends after its own time. */
    private showLine(text: string, ms = 0) {
        clearTimeout(this.line?.timer);
        this.line = text && ms > 0 ? { ms } : undefined;
        this.emit(subtitleEvent, text);
        this.expireLine();
    }
    /** A paused line stays; its time starts again with playback. */
    private expireLine() {
        const line = this.line;
        if (!line) return;
        clearTimeout(line.timer);
        if (!this.paused)
            line.timer = setTimeout(() => this.showLine(''), line.ms);
    }
    private fail(message: string) {
        if (this.closed) return;
        if (!this.ready) {
            this.unsupported();
            return;
        }
        this.error = { code: 2, message };
        this.paused = true;
        this.emit('error');
    }
    private prepared() {
        this.duration = this.avplay.getDuration() / 1000;
        attempt(() => {
            const tracks = this.avplay.getTotalTrackInfo();
            this.text = tracks.filter((track) => track.type === 'TEXT');
            this.audio = tracks.filter((track) => track.type === 'AUDIO');
            const current = this.avplay
                .getCurrentStreamInfo()
                .find((track) => track.type === 'AUDIO');
            this.audioActive = Math.max(
                0,
                this.audio.findIndex((track) => track.index === current?.index)
            );
        });
        this.subtitles.languages.push(...this.text.map(trackLanguage));
        this.audioTracks = this.listAudio();
        this.ready = true;
        for (const name of [
            'durationchange',
            'loadedmetadata',
            'loadeddata',
            'canplay',
        ])
            this.emit(name);
        if (this.started) this.start();
    }
    private listAudio() {
        const list: { length: number; [index: number]: unknown } = {
            length: this.audio.length,
        };
        this.audio.forEach((track, position) => {
            const active = () => this.audioActive === position;
            const enable = () => {
                if (active()) return;
                this.audioActive = position;
                this.audioChanged = true;
                this.applyTracks();
            };
            list[position] = {
                // The chooser shows the label; a raw code next to it adds nothing.
                language: '',
                label: trackLanguageName(trackLanguage(track)),
                get enabled() {
                    return active();
                },
                set enabled(on: boolean) {
                    if (on) enable();
                },
            };
        });
        return list;
    }
    private audioChanged = false;
    private textApplied = -1;
    /** AVPlay only accepts a track once playback runs, so keep trying briefly. */
    private applyTracks() {
        clearInterval(this.selecting);
        let tries = 0;
        const apply = () => {
            const text = this.subtitles.active;
            if (
                this.audioChanged &&
                attempt(() =>
                    this.avplay.setSelectTrack(
                        'AUDIO',
                        this.audio[this.audioActive].index
                    )
                )
            )
                this.audioChanged = false;
            if (
                text >= 0 &&
                text !== this.textApplied &&
                attempt(() =>
                    this.avplay.setSelectTrack('TEXT', this.text[text].index)
                )
            )
                this.textApplied = text;
            if (
                (!this.audioChanged &&
                    (text < 0 || text === this.textApplied)) ||
                ++tries > 20
            )
                clearInterval(this.selecting);
        };
        this.selecting = setInterval(apply, 500);
        if (this.ready && !this.paused) apply();
    }
    play() {
        return new Promise<void>((done, failed) => {
            // Every caller waiting for the same start hears how it ended.
            const earlier = this.started;
            this.started = {
                done: () => {
                    earlier?.done();
                    done();
                },
                failed: (error) => {
                    earlier?.failed(error);
                    failed(error);
                },
            };
            if (this.ready) this.start();
        });
    }
    /** Hands an unanswered play request to whoever continues the file. */
    takeStart() {
        const started = this.started;
        this.started = undefined;
        return started;
    }
    /** Jumping before the first frame is several seconds faster than after it. */
    startAt = 0;
    private start() {
        if (this.startAt > 0) {
            this.target = Math.min(this.startAt, this.duration - 1);
            this.startAt = 0;
            this.seeking = true;
            const begin = () => {
                this.seeking = false;
                if (!this.closed && this.started) this.start();
            };
            if (
                !attempt(() =>
                    this.avplay.seekTo(
                        Math.round(this.target * 1000),
                        begin,
                        begin
                    )
                )
            )
                begin();
            return;
        }
        const started = this.takeStart();
        if (!attempt(() => this.avplay.play())) {
            started?.failed(new DOMException('', 'InvalidStateError'));
            return;
        }
        this.paused = this.ended = false;
        this.expireLine();
        this.applyTracks();
        this.emit('play');
        this.emit('playing');
        started?.done();
    }
    pause() {
        this.started?.failed(new DOMException('', 'AbortError'));
        this.started = undefined;
        if (this.paused) return;
        attempt(() => this.avplay.pause());
        this.paused = true;
        clearTimeout(this.line?.timer);
        this.emit('pause');
    }
    private get playedTime() {
        let time = 0;
        attempt(() => (time = this.avplay.getCurrentTime() / 1000));
        return time;
    }
    get currentTime() {
        return this.seeking ? this.target : this.playedTime;
    }
    set currentTime(seconds: number) {
        if (!this.ready) throw new DOMException('', 'InvalidStateError');
        this.target = seconds;
        this.ended = false;
        if (this.seeking) {
            this.queued = seconds;
            return;
        }
        const near = Math.abs(this.playedTime - seconds) < 1.8;
        this.seeking = true;
        this.showLine('');
        this.emit('seeking');
        const settled = () => {
            if (this.closed) return;
            this.seeking = false;
            const next = this.queued;
            this.queued = undefined;
            if (next !== undefined) {
                this.currentTime = next;
                return;
            }
            this.emit('seeked');
            this.emit('timeupdate');
        };
        // Already there, for example after `startAt`: report it, do not jump.
        if (near) setTimeout(settled);
        else if (
            !attempt(() =>
                this.avplay.seekTo(Math.round(seconds * 1000), settled, settled)
            )
        )
            settled();
    }
    /** AVPlay draws on a fixed 1920x1080 plane behind the page. */
    fitView() {
        const box = this.view.getBoundingClientRect();
        const scale = 1920 / window.innerWidth;
        if (!box.width || !box.height) return;
        const rect = [box.left, box.top, box.width, box.height].map((value) =>
            Math.round(value * scale)
        ) as [number, number, number, number];
        if (rect.join() === this.rect) return;
        if (attempt(() => this.avplay.setDisplayRect(...rect)))
            this.rect = rect.join();
    }
    private rect = '';
    /** The system may take the decoder while the app is in the background. */
    background(hidden: boolean) {
        if (hidden) {
            this.pause();
            attempt(() => this.avplay.suspend());
        } else attempt(() => this.avplay.restore());
    }
    close() {
        this.pause();
        this.closed = true;
        clearTimeout(this.line?.timer);
        clearInterval(this.selecting);
        attempt(() => this.avplay.close());
    }
}
