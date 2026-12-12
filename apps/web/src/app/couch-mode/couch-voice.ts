export const VOICE_TIMINGS = {
    /** Time the window needs to leave fullscreen. */
    fullscreenMs: 600,
    /** Time the search needs to open and take the focus. */
    searchMs: 700,
};

const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The remote's voice button: opens the application's search and starts the
 * system's voice typing. Another press stops or restarts the dictation.
 */
export class CouchVoiceSearch {
    private opening = false;

    constructor(
        private readonly doc: Document,
        private readonly startDictation: () => void
    ) {}

    async run(): Promise<void> {
        if (this.opening) return;
        this.opening = true;
        try {
            if (this.doc.fullscreenElement) {
                await this.doc.exitFullscreen().catch(() => undefined);
                await pause(VOICE_TIMINGS.fullscreenMs);
            }
            // The application's own search shortcut.
            this.doc.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'f',
                    code: 'KeyF',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                })
            );
            await pause(VOICE_TIMINGS.searchMs);
            this.startDictation();
        } finally {
            this.opening = false;
        }
    }
}
