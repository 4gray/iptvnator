/**
 * Hides the value of every `password` query parameter for display, keeping
 * the rest of the URL byte-identical so the user still recognizes their link.
 *
 * Works pair by pair on the raw query rather than through `URLSearchParams`,
 * for two reasons: re-serializing would re-encode the whole URL (the mask
 * itself included) into something unreadable, and every occurrence must be
 * covered, not just the first. The parameter NAME is decoded before the
 * comparison because `pass%77ord=` is what `URLSearchParams` — and therefore
 * the importer — reads as `password`.
 */
export function maskUrlPasswords(url: string): string {
    return maskUrlQueryPasswords(maskUrlUserinfoPassword(url));
}

/**
 * Hides the password half of HTTP Basic userinfo
 * (`https://alice:secret@host/…`), which is a password on the card exactly
 * like a query one. The username stays visible, as it does everywhere else.
 */
function maskUrlUserinfoPassword(url: string): string {
    const schemeEnd = url.indexOf('://');
    if (schemeEnd === -1) {
        return url;
    }
    const authorityStart = schemeEnd + 3;
    const authorityEnd = (() => {
        const rest = url.slice(authorityStart);
        const cut = rest.search(/[/?#]/);
        return cut === -1 ? url.length : authorityStart + cut;
    })();

    const authority = url.slice(authorityStart, authorityEnd);
    // Last `@`: one inside the password itself has to be percent-encoded, so
    // whatever follows the final `@` is the host.
    const userinfoEnd = authority.lastIndexOf('@');
    if (userinfoEnd === -1) {
        return url;
    }
    const userinfo = authority.slice(0, userinfoEnd);
    const separator = userinfo.indexOf(':');
    if (separator === -1) {
        return url;
    }

    const masked = `${userinfo.slice(0, separator)}:••••••`;
    return (
        url.slice(0, authorityStart) +
        masked +
        authority.slice(userinfoEnd) +
        url.slice(authorityEnd)
    );
}

function maskUrlQueryPasswords(url: string): string {
    const queryStart = url.indexOf('?');
    if (queryStart === -1) {
        return url;
    }
    const head = url.slice(0, queryStart + 1);
    const rest = url.slice(queryStart + 1);
    const hashStart = rest.indexOf('#');
    const query = hashStart === -1 ? rest : rest.slice(0, hashStart);
    const hash = hashStart === -1 ? '' : rest.slice(hashStart);

    const masked = query
        .split('&')
        .map((pair) => {
            const separator = pair.indexOf('=');
            if (separator === -1) {
                return pair;
            }
            const rawName = pair.slice(0, separator);
            let name = rawName;
            try {
                name = decodeURIComponent(rawName);
            } catch {
                // A malformed escape stays as written; it cannot be the
                // decoded `password` the importer would read either.
            }
            return name.toLowerCase() === 'password'
                ? `${rawName}=••••••`
                : pair;
        })
        .join('&');

    return `${head}${masked}${hash}`;
}
