import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { subtitleEvent } from '@iptvnator/tv/data-access';

/** The only video element, with the line the Samsung player reads from the file. */
export function PlayerPicture({
    video,
    raised,
}: {
    video: RefObject<HTMLVideoElement>;
    raised: boolean;
}) {
    return (
        <>
            <video ref={video} playsInline preload="metadata" />
            <SubtitleText video={video} raised={raised} />
        </>
    );
}
/** The current line, above the controls while they are visible. */
function SubtitleText({
    video,
    raised,
}: {
    video: RefObject<HTMLVideoElement>;
    raised: boolean;
}) {
    const text = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const element = video.current;
        if (!element) return;
        // Written directly: the words belong to the film, not to the interface.
        const show = (event: Event) => {
            if (text.current)
                text.current.textContent =
                    (event as CustomEvent<string>).detail ?? '';
        };
        element.addEventListener(subtitleEvent, show);
        return () => element.removeEventListener(subtitleEvent, show);
    }, [video]);
    return (
        <p class={`player-subtitles ${raised ? 'raised' : ''}`} dir="auto">
            <span ref={text} />
        </p>
    );
}
