import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import {
    loadIntro,
    stremioId,
    type IntroSpan,
} from '@iptvnator/tv/data-access';
import { TvIcon, focusKey, restoreFocus } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';

const FOCUS_KEY = 'player-skip-intro';

/** "Skip intro" while a fullscreen episode is inside its known intro. */
export function useSkipIntro(
    tv: TvModel,
    video: RefObject<HTMLVideoElement>,
    hidden: boolean
) {
    const current = tv.playing;
    const [found, setFound] = useState<{ id: string; spans: IntroSpan[] }>();
    const [position, setPosition] = useState(0);
    useEffect(() => {
        if (current?.kind !== 'episode') return;
        const abort = new AbortController();
        stremioId(current, tv.data.tmdb, abort.signal)
            .then((id) => (id ? loadIntro(id, abort.signal) : []))
            .then((spans) => {
                if (!abort.signal.aborted) setFound({ id: current.id, spans });
            })
            // Optional extra: without times there is simply no button.
            .catch(() => undefined);
        return () => abort.abort();
    }, [current?.id]);
    useEffect(() => {
        const element = video.current;
        if (!element) return;
        const update = () => setPosition(element.currentTime);
        element.addEventListener('timeupdate', update);
        element.addEventListener('seeked', update);
        return () => {
            element.removeEventListener('timeupdate', update);
            element.removeEventListener('seeked', update);
        };
    }, [video.current]);
    const span =
        tv.fullscreen && !hidden && !tv.error && found?.id === current?.id
            ? found?.spans.find(
                  (s) => position >= s.start && position < s.end - 1
              )
            : undefined;
    const skip = () => {
        if (span) tv.player.current?.seekTo(span.end);
    };
    const latest = useRef(skip);
    latest.current = skip;

    // The button takes focus when it appears, so OK skips right away.
    const visible = !!span;
    useLayoutEffect(() => {
        if (!visible) return;
        let owns = true;
        restoreFocus(FOCUS_KEY, '', undefined, () => owns);
        return () => {
            owns = false;
            if (focusKey() === FOCUS_KEY) restoreFocus('player-toggle');
        };
    }, [visible]);
    // Window capture runs before dormant controls swallow the first OK.
    useEffect(() => {
        if (!visible) return;
        const keydown = (event: KeyboardEvent) => {
            if (event.key !== 'Enter' || focusKey() !== FOCUS_KEY) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            latest.current();
        };
        window.addEventListener('keydown', keydown, true);
        return () => window.removeEventListener('keydown', keydown, true);
    }, [visible]);
    return { visible, skip };
}

export function SkipIntroButton({ skip }: { skip: () => void }) {
    return (
        <button class="tv-skip-intro" data-focus={FOCUS_KEY} onClick={skip}>
            <TvIcon name="next" />
            Skip intro
        </button>
    );
}
