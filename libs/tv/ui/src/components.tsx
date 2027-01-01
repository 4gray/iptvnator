import { asName } from './language';
import { tvDisplayTitle } from './display-title';
import { ArtworkImage } from './artwork-image';
import { ChannelCard } from './channel-card';
import { Media } from '@iptvnator/tv/util';
export * from './focus';
export function Poster({
    item,
    open,
    saved,
    sourceName,
    focusKey,
    plain = false,
    onArtworkFailure,
    ...attributes
}: {
    item: Media;
    open: (m: Media) => void;
    /** The page already names this kind and source: no badge or source filler. */
    plain?: boolean;
    onArtworkFailure?: (src: string) => void;
    saved?: boolean;
    sourceName?: string;
    focusKey?: string;
    'data-virtual-index'?: number;
}) {
    if (item.kind === 'live')
        return (
            <ChannelCard
                item={item}
                open={open}
                sourceName={sourceName}
                focusKey={focusKey}
                onArtworkFailure={onArtworkFailure}
                {...attributes}
            />
        );
    return (
        <button
            {...attributes}
            class="poster-card"
            data-focus={focusKey ?? item.id}
            onClick={() => open(item)}
        >
            <span class="poster-art">
                {item.poster ? (
                    <ArtworkImage
                        key={item.poster}
                        src={item.poster}
                        onFailure={onArtworkFailure}
                    />
                ) : null}
                <span class="poster-fallback">
                    {tvDisplayTitle(item.title)}
                </span>
                {plain ? null : (
                    <small>
                        {item.kind === 'series'
                            ? 'SERIES'
                            : item.kind === 'episode'
                              ? 'EPISODE'
                              : 'FILM'}
                    </small>
                )}
            </span>
            <strong>{tvDisplayTitle(item.title)}</strong>
            <span class="muted">
                {asName(sourceName) ??
                    (saved
                        ? '♥ Saved'
                        : item.year || (plain ? '' : 'From your source'))}
            </span>
        </button>
    );
}
export function Empty({ children }: { children: preact.ComponentChildren }) {
    return <div class="empty">{children}</div>;
}
