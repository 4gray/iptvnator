import { CHANNEL_LOGOS } from './channel-logos';
import { RADIO_LOGOS } from './radio-logos';
import { SPECIALTY_LOGOS } from './specialty-logos';

const logos = new Map(
    Object.entries({
        ...CHANNEL_LOGOS,
        ...SPECIALTY_LOGOS,
        ...RADIO_LOGOS,
    })
);

export function stationLogo(slug: string): string | undefined {
    return logos.get(slug.replace(/\.svg$/i, ''));
}
