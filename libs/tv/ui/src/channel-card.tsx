import { asName } from './language';
import { tvDisplayTitle } from './display-title';
import { ArtworkImage } from './artwork-image';
import { Media } from '@iptvnator/tv/util';
import { TvIcon } from './icon';
/** A local vector remains visible when a channel has no logo or its URL fails. */
export function ChannelLogo({
    src,
    onArtworkFailure,
}: {
    src?: string;
    onArtworkFailure?: (src: string) => void;
}) {
    return (
        <span class="channel-logo" aria-hidden="true">
            <TvIcon name="live" />
            {src ? (
                <ArtworkImage
                    key={src}
                    src={src}
                    onFailure={onArtworkFailure}
                />
            ) : null}
        </span>
    );
}
export function ChannelCard({
    item,
    open,
    sourceName,
    focusKey,
    onArtworkFailure,
    ...attributes
}: {
    item: Media;
    sourceName?: string;
    focusKey?: string;
    onArtworkFailure?: (src: string) => void;
    open: (item: Media) => void;
    'data-virtual-index'?: number;
}) {
    return (
        <button
            {...attributes}
            class="channel-card"
            data-focus={focusKey ?? item.id}
            onClick={() => open(item)}
        >
            <ChannelLogo
                src={item.poster}
                onArtworkFailure={onArtworkFailure}
            />
            <span class="channel-card-copy">
                <strong>{tvDisplayTitle(item.title)}</strong>
                <small>{asName(sourceName) ?? 'Live TV'}</small>
            </span>
        </button>
    );
}
