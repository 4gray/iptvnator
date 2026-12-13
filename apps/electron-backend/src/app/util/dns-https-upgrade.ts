/**
 * Keeps `http://` stream URLs on `http://` (#1959).
 *
 * Chromium reads a host's DNS HTTPS record (type 65) and, when one exists,
 * upgrades a plain `http://` request to `https://` before it leaves the
 * renderer. Many IPTV panels sit behind Cloudflare, which publishes that record
 * for every proxied domain, while the panel itself serves no HTTPS. The
 * upgraded request then gets Cloudflare's HTTP 521 and the built-in players
 * fail, although the portal API (axios in the main process, which never
 * upgrades) and external players keep working.
 *
 * Turning off the `UseDnsHttpsSvcb` feature makes Chromium honour the scheme
 * the playlist gave. An explicit `--enable-features=UseDnsHttpsSvcb` wins.
 */
export const DNS_HTTPS_SVCB_FEATURE = 'UseDnsHttpsSvcb';

export interface FeatureSwitches {
    hasSwitch(name: string): boolean;
    getSwitchValue(name: string): string;
    appendSwitch(name: string, value?: string): void;
}

function listFeatures(value: string): string[] {
    return value
        .split(',')
        .map((feature) => feature.trim())
        .filter(Boolean);
}

export function disableDnsHttpsUpgrade(commandLine: FeatureSwitches): boolean {
    const enabled = commandLine.hasSwitch('enable-features')
        ? listFeatures(commandLine.getSwitchValue('enable-features'))
        : [];
    if (enabled.includes(DNS_HTTPS_SVCB_FEATURE)) {
        return false;
    }
    const disabled = commandLine.hasSwitch('disable-features')
        ? listFeatures(commandLine.getSwitchValue('disable-features'))
        : [];
    if (disabled.includes(DNS_HTTPS_SVCB_FEATURE)) {
        return false;
    }
    // Chromium reads one value per switch, so merge with what the user passed.
    commandLine.appendSwitch(
        'disable-features',
        [...disabled, DNS_HTTPS_SVCB_FEATURE].join(',')
    );
    return true;
}
