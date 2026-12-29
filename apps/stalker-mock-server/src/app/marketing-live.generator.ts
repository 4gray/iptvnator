import { buildSyntheticStalkerEpg } from './synthetic-epg';
import {
    MARKETING_LIVE_CATEGORIES,
    MARKETING_LIVE_CHANNELS,
    MARKETING_LOGO_ASSET_PATH,
    MarketingLiveCategoryKey,
    marketingSlug,
    type SyntheticEpgTemplate,
} from '@iptvnator/shared/marketing-fixtures';
import type {
    RawCategory,
    RawChannel,
    RawEpgProgram,
} from './data-generator.js';

/**
 * ITV side of the `marketing-demo` scenario: the provider-neutral channel
 * list shared with the Xtream mock, logos served by this process from
 * `/assets/marketing/logo/<slug>.svg`, and a schedule built from the
 * channels' own fictional programme titles. Nothing here reaches a
 * third-party host, which is what lets the release screenshot guards accept
 * a Stalker live-TV frame.
 */

const STALKER_MARKETING_ITV_CATEGORY_IDS: Record<
    MarketingLiveCategoryKey,
    string
> = {
    newsroom: '1101',
    sports: '1102',
    family: '1103',
    culture: '1104',
    cinema: '1105',
    music: '1106',
    travel: '1107',
    lifestyle: '1108',
};

export const MARKETING_CHANNEL_ID_BASE = 11_000;

export function marketingLogoPath(name: string): string {
    return `${MARKETING_LOGO_ASSET_PATH}/${marketingSlug(name)}.svg?size=256x256`;
}

export function generateMarketingItvCategories(): RawCategory[] {
    return MARKETING_LIVE_CATEGORIES.map((category) => ({
        id: STALKER_MARKETING_ITV_CATEGORY_IDS[category.key],
        title: category.name,
        alias: marketingSlug(category.name).replace(/-/g, '_'),
    }));
}

export function generateMarketingChannels(): RawChannel[] {
    return MARKETING_LIVE_CHANNELS.map((channel, index) => {
        const id = String(MARKETING_CHANNEL_ID_BASE + index);

        return {
            id,
            name: channel.name,
            o_name: channel.name,
            cmd: `ffrt4://ch/live/${id}/index.m3u8`,
            logo: marketingLogoPath(channel.name),
            category_id:
                STALKER_MARKETING_ITV_CATEGORY_IDS[channel.categoryKey],
            tv_genre_id:
                STALKER_MARKETING_ITV_CATEGORY_IDS[channel.categoryKey],
            xmltv_id: `${marketingSlug(channel.name)}.fictional`,
            use_http_tmp_link: '1',
            use_load_balancing: '0',
        };
    });
}

/** Shared, varied UTC schedule for the fictional marketing channels. */
export function generateMarketingEpg(
    channelName: string,
    templates: readonly SyntheticEpgTemplate[] | undefined
): RawEpgProgram[] {
    return buildSyntheticStalkerEpg(channelName, templates);
}

export function marketingEpgProgrammesFor(
    channelName: string
): readonly SyntheticEpgTemplate[] | undefined {
    return MARKETING_LIVE_CHANNELS.find(
        (channel) => channel.name === channelName
    )?.epgProgrammes;
}
