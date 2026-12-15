const MAX_LENGTH = 400;
// Parentheses and quotes are valid in an account name inside an address, so
// an address ends only at whitespace, a double quote or an angle bracket.
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"<>]+/gi;
const BEARER = /\bBearer\s+\S+/gi;
const SECRET_PAIR =
    /\b(password|passwd|pwd|username|user|login|token|access_token|api_?key|key|auth|authorization|cookie|mac|mac_?address|serial|serial_?number|sn|device_?id[12]?|signature[12]?)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&,;]+)/gi;
const MAC = /\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi;
const LONG_TOKEN = /\b[0-9a-z_-]{32,}\b/gi;
/** Setting names the app's own notices ask a viewer to change. */
const SETTING_NAMES = ['IPTVNATOR_MAX_PROVIDER_RESPONSE_MB'];

/**
 * Log text as the TV keeps it: the TV never records portal or stream
 * addresses, so every address is removed rather than redacted, and anything
 * that reads like a credential or device identity is hidden.
 */
export function scrubLogText(text: string): string {
    const clean = String(text)
        .replace(ADDRESS, '[address]')
        .replace(BEARER, 'Bearer [hidden]')
        .replace(
            SECRET_PAIR,
            (_match, key: string, separator: string) =>
                `${key}${separator}[hidden]`
        )
        .replace(MAC, '[hidden]')
        // Only the app's own setting names stay readable; a token in
        // capitals may still be a credential.
        .replace(LONG_TOKEN, (token) =>
            SETTING_NAMES.includes(token) ? token : '[hidden]'
        )
        .replace(/\s+/g, ' ')
        .trim();
    return clean.length > MAX_LENGTH
        ? `${clean.slice(0, MAX_LENGTH - 1)}…`
        : clean;
}
