import { CouchVoiceSearch, VOICE_TIMINGS } from './couch-voice';

describe('CouchVoiceSearch', () => {
    let dictate: jest.Mock;
    let search: jest.Mock;
    let fullscreen: Element | null;
    let exitFullscreen: jest.Mock;
    let voice: CouchVoiceSearch;

    const listener = (event: KeyboardEvent) => {
        if (event.ctrlKey && event.key === 'f') search();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        dictate = jest.fn();
        search = jest.fn();
        fullscreen = null;
        exitFullscreen = jest.fn(async () => {
            fullscreen = null;
        });
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreen,
        });
        Object.defineProperty(document, 'exitFullscreen', {
            configurable: true,
            value: exitFullscreen,
        });
        document.addEventListener('keydown', listener);
        voice = new CouchVoiceSearch(document, dictate);
    });

    afterEach(() => {
        document.removeEventListener('keydown', listener);
        jest.useRealTimers();
    });

    it('opens the search, then starts dictating', async () => {
        void voice.run();
        expect(search).toHaveBeenCalledTimes(1);
        expect(dictate).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(VOICE_TIMINGS.searchMs);

        expect(dictate).toHaveBeenCalledTimes(1);
    });

    it('leaves fullscreen first', async () => {
        fullscreen = document.body;

        void voice.run();
        expect(search).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(
            VOICE_TIMINGS.fullscreenMs + VOICE_TIMINGS.searchMs
        );

        expect(exitFullscreen).toHaveBeenCalled();
        expect(dictate).toHaveBeenCalledTimes(1);
    });

    it('ignores a press while the search opens, not the next one', async () => {
        void voice.run();
        void voice.run();
        await jest.advanceTimersByTimeAsync(VOICE_TIMINGS.searchMs);
        void voice.run();
        await jest.advanceTimersByTimeAsync(VOICE_TIMINGS.searchMs);

        expect(dictate).toHaveBeenCalledTimes(2);
    });
});
