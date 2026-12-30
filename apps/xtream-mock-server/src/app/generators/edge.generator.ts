import {
    EDGE_CHANNELS,
    EDGE_GROUPS,
    EDGE_MOVIE,
    edgeProgrammes,
} from '@iptvnator/shared/marketing-fixtures';
import type { PortalData } from '../data-store.js';
import type { ScenarioConfig } from '../scenarios.js';
import { buildEpgListing } from './live.generator.js';

export function buildEdgePortalFixture(scenario: ScenarioConfig): PortalData {
    const now = Math.floor(Date.now() / 1000);
    const category = ({ id, name }: { id: string; name: string }) => ({
        category_id: id,
        category_name: name,
        parent_id: 0,
    });
    return {
        scenario,
        liveCategories: EDGE_GROUPS.map(category),
        liveStreams: EDGE_CHANNELS.map((channel, index) => ({
            num: index + 1,
            name: channel.name,
            stream_type: 'live',
            stream_id: channel.id,
            stream_icon: channel.logoPath,
            epg_channel_id: channel.epgId,
            category_id: channel.group.id,
            added: '',
            custom_sid: '',
            direct_source: '',
            tv_archive: 0,
            tv_archive_duration: 0,
            rating_imdb: '',
        })),
        // Keep an explicit [] for the no-guide row to suppress the generic lazy fallback.
        epgListingsByStreamId: new Map(
            EDGE_CHANNELS.map((channel) => [
                channel.id,
                edgeProgrammes(channel, now).map((programme) =>
                    buildEpgListing({
                        id: programme.id,
                        epgId: channel.epgId,
                        channelId: channel.epgId,
                        title: programme.title,
                        description: programme.description,
                        startTimestamp: programme.start,
                        stopTimestamp: programme.stop,
                    })
                ),
            ])
        ),
        vodCategories: [category(EDGE_MOVIE.group)],
        vodStreams: [
            {
                num: 1,
                stream_id: EDGE_MOVIE.id,
                name: EDGE_MOVIE.name,
                stream_type: 'movie',
                type: 'movie',
                stream_icon: '',
                category_id: EDGE_MOVIE.group.id,
                added: '',
                custom_sid: '',
                direct_source: '',
                rating: 0,
                rating_5based: 0,
                rating_imdb: '',
                container_extension: 'mp4',
            },
        ],
        seriesCategories: [],
        seriesItems: [],
    };
}
