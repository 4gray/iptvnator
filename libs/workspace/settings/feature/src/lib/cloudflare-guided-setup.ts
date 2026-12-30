import { parseHostedHttpsOrigin } from '@iptvnator/shared/interfaces';

// Extract only a single token from the documented install/run command. Never
// execute or interpret a command, URL, shell expansion, or additional flag.
export function parseTunnelToken(value: string): string | undefined {
    const text = value.trim();
    if (/^[A-Za-z0-9_+/=-]{16,8192}$/.test(text)) return text;
    return /^(?:cloudflared(?:\.exe)? service install|cloudflared(?:\.exe)? tunnel run --token) ([A-Za-z0-9_+/=-]{16,8192})$/i.exec(
        text
    )?.[1];
}

/** Accept the short team name or its exact published Access team domain. */
export function parseAccessTeam(value: string): string | undefined {
    const text = value.trim().toLowerCase();
    return (
        /^(?:https:\/\/)?([a-z0-9-]{1,63})\.cloudflareaccess\.com\/?$/.exec(
            text
        )?.[1] ?? (/^[a-z0-9-]{1,63}$/.test(text) ? text : undefined)
    );
}

export function validCloudflareAccountFields(
    origin: string,
    team: string,
    audience: string
): boolean {
    try {
        parseHostedHttpsOrigin(origin.trim());
    } catch {
        return false;
    }
    return !!parseAccessTeam(team) && /^[a-f0-9]{64}$/.test(audience.trim());
}
