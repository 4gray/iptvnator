import { Media } from '@iptvnator/tv/util';
import { useState } from 'preact/hooks';

/** Paint-only stage: no clipping/filter layer on the page scroller. */
export function Backdrop({ item }: { item?: Media }) {
    const src = item?.backdrop || item?.poster;
    // A title's own backdrop, once shown, makes its poster a repeat.
    const [loaded, setLoaded] = useState('');
    const own = !!item?.backdrop && loaded === item.backdrop;
    return (
        <div class={`page-backdrop${own ? ' has-art' : ''}`} aria-hidden="true">
            {src ? (
                <img
                    key={src}
                    src={src}
                    alt=""
                    onLoad={() => setLoaded(src)}
                    onError={(event) => {
                        event.currentTarget.style.display = 'none';
                    }}
                />
            ) : null}
            <div class="backdrop-scrim" />
        </div>
    );
}
