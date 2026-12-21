/**
 * Reads the one thing IPTVnator needs from an RFC 9209 `Proxy-Status`
 * response field: whether an intermediary answered itself because it had no
 * connection left to the next hop (`error=connection_limit_reached`, section
 * 2.3.12). A proxy in front of a provider sends it when every stream the
 * provider allows is already in use.
 *
 * The field is a Structured Fields list (RFC 8941): members are separated by
 * commas, each one names an intermediary and carries `;key=value` parameters,
 * and a quoted string may contain any of those characters. Members and
 * parameters are therefore split outside quoted strings, and `error` is
 * compared as a whole token, so `details="error=connection_limit_reached"`
 * and `error=connection_limit_reached_soon` do not match. The intermediary
 * can have any name. A field that is not a well-formed list is ignored, as
 * RFC 8941 requires: that covers a member that is not a name, and a
 * parameter whose key or value is not valid.
 */
export const PROXY_STATUS_HEADER = 'proxy-status';

const CONNECTION_LIMIT_REACHED = 'connection_limit_reached';
const TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*$/;
const QUOTED_STRING = /^"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*"$/;
const PARAMETER_KEY = /^[a-z*][a-z0-9_\-.*]*$/;
// An integer has up to 15 digits; a decimal up to 12 before the point.
const NUMBER = /^-?(?:\d{1,15}|\d{1,12}\.\d{1,3})$/;
const BOOLEAN = /^\?[01]$/;
const BYTE_SEQUENCE = /^:([A-Za-z0-9+/]*)(={0,2}):$/;

export function isConnectionLimitProxyStatus(
    field: string | null | undefined
): boolean {
    if (typeof field !== 'string') return false;
    const members = splitOutsideStrings(field, ',');
    if (!members) return false;
    let reached = false;
    for (const member of members) {
        const parts = splitOutsideStrings(member.trim(), ';');
        if (!parts) return false;
        const [intermediary, ...parameters] = parts;
        if (!TOKEN.test(intermediary) && !QUOTED_STRING.test(intermediary)) {
            return false;
        }
        // A repeated key keeps its last value (RFC 8941 section 3.1.2).
        let error: string | undefined;
        for (const raw of parameters) {
            const parameter = raw.replace(/^ +/, '');
            const separator = parameter.indexOf('=');
            const key =
                separator < 0 ? parameter : parameter.slice(0, separator);
            // A key on its own is the boolean true.
            const value =
                separator < 0 ? undefined : parameter.slice(separator + 1);
            if (!PARAMETER_KEY.test(key)) return false;
            if (value !== undefined && !isBareItem(value)) return false;
            if (key === 'error') error = value;
        }
        reached ||= error === CONNECTION_LIMIT_REACHED;
    }
    return reached;
}

function isBareItem(value: string): boolean {
    return (
        TOKEN.test(value) ||
        QUOTED_STRING.test(value) ||
        NUMBER.test(value) ||
        BOOLEAN.test(value) ||
        isByteSequence(value)
    );
}

/** Base64 that decodes: padding is optional, but must fit when present. */
function isByteSequence(value: string): boolean {
    const match = BYTE_SEQUENCE.exec(value);
    if (!match) return false;
    const leftover = match[1].length % 4;
    const padding = match[2].length;
    return leftover !== 1 && (padding === 0 || leftover + padding === 4);
}

/** `null` when a quoted string is left open: the field is malformed. */
function splitOutsideStrings(
    value: string,
    separator: string
): string[] | null {
    const parts: string[] = [];
    let start = 0;
    let quoted = false;
    for (let index = 0; index < value.length; index++) {
        const char = value[index];
        if (quoted) {
            if (char === '\\') index++;
            else if (char === '"') quoted = false;
        } else if (char === '"') {
            quoted = true;
        } else if (char === separator) {
            parts.push(value.slice(start, index));
            start = index + 1;
        }
    }
    if (quoted) return null;
    parts.push(value.slice(start));
    return parts;
}
