import { useEffect, useRef, useState } from 'preact/hooks';

/** One bounded retry for a transient image failure. Never rewrite its URL. */
export const ARTWORK_RETRY_MS = 2000;
export function ArtworkImage({
    src,
    lazy = true,
    onLoad,
    onFailure,
}: {
    src: string;
    lazy?: boolean;
    onLoad?: () => void;
    onFailure?: (src: string) => void;
}) {
    const [attempt, setAttempt] = useState(0);
    const timer = useRef<ReturnType<typeof setTimeout>>();
    useEffect(() => () => clearTimeout(timer.current), []);
    return (
        <img
            key={attempt}
            src={src}
            alt=""
            loading={lazy ? 'lazy' : undefined}
            onLoad={(event) => {
                event.currentTarget.style.display = '';
                clearTimeout(timer.current);
                onLoad?.();
            }}
            onError={(event) => {
                event.currentTarget.style.display = 'none';
                if (attempt === 0) {
                    clearTimeout(timer.current);
                    timer.current = setTimeout(
                        () => setAttempt(1),
                        ARTWORK_RETRY_MS
                    );
                } else onFailure?.(src);
            }}
        />
    );
}
