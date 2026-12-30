import {
    EDGE_CHANNELS,
    EDGE_GROUPS,
    EDGE_MOVIE,
    edgeMediaExtension,
    edgeProgrammes,
    marketingSlug,
} from '@iptvnator/shared/marketing-fixtures';
import type {
    GeneratedPortalData,
    RawChannel,
    RawVodItem,
} from './portal-types.js';
import { toStalkerProgramme } from './synthetic-epg.js';

export function generateEdgeData(): GeneratedPortalData {
    const now = Math.floor(Date.now() / 1000);
    const category = ({ id, name }: { id: string; name: string }) => ({
        id,
        title: name,
        alias: marketingSlug(name).replace(/-/g, '_'),
    });
    const channels = EDGE_CHANNELS.map((channel): RawChannel => ({
        id: String(channel.id),
        name: channel.name,
        o_name: channel.name,
        cmd: `ffrt4://channel/${channel.id}/index.${edgeMediaExtension(channel.id)}`,
        logo: channel.logoPath,
        category_id: channel.group.id,
        tv_genre_id: channel.group.id,
        xmltv_id: channel.epgId,
        use_http_tmp_link: '1',
        use_load_balancing: '0',
    }));
    const movie: RawVodItem = {
        id: String(EDGE_MOVIE.id),
        name: EDGE_MOVIE.name,
        o_name: EDGE_MOVIE.name,
        title: EDGE_MOVIE.name,
        cmd: `ffrt4://vod/${EDGE_MOVIE.id}/index.m3u8`,
        category_id: EDGE_MOVIE.group.id,
        has_files: 1,
        is_series: 0,
        screenshot_uri: '',
        cover: '',
        description: '',
        actors: '',
        director: '',
        year: '',
        genre: '',
        genres_str: '',
        rating_imdb: '',
        rating_kinopoisk: '',
    };
    return {
        itvCategories: EDGE_GROUPS.map(category),
        channels: new Map(
            EDGE_GROUPS.map(({ id }) => [
                id,
                channels.filter((channel) => channel.category_id === id),
            ])
        ),
        epg: new Map(
            EDGE_CHANNELS.map((channel) => [
                String(channel.id),
                edgeProgrammes(channel, now).map((programme) =>
                    toStalkerProgramme(programme, programme.description)
                ),
            ])
        ),
        vodCategories: [category(EDGE_MOVIE.group)],
        vod: new Map([[movie.category_id, [movie]]]),
        radioCategories: [],
        radio: new Map(),
        seriesCategories: [],
        series: new Map(),
        seasons: new Map(),
    };
}
