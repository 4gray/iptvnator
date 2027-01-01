/**
 * How a URL's parts read once decoded, for every check that compares them
 * by name: the log redactor and the on-screen URL cleanup share these, so a
 * spelling one of them understands the other does too.
 */

const XTREAM_CREDENTIAL_PATH_SEGMENTS: ReadonlySet<string> = new Set([
    'live',
    'movie',
    'series',
    'timeshift',
]);
/** Percent-decoding rounds before a name is compared. */
const MAX_DECODE_ROUNDS = 4;

/**
 * A name as it reads once every percent-encoding layer is undone, within a
 * bound: `%2570assword` is `password`, and `%256Cive` is `live`. Every
 * check that compares a key or marker by name must see this form, or one
 * more encoding layer slips a secret past it. A malformed escape (`100%`)
 * ends the decoding as written.
 */
export function decodeFully(value: string): string {
    let current = value;
    for (
        let round = 0;
        round < MAX_DECODE_ROUNDS && current.includes('%');
        round += 1
    ) {
        let next: string;
        try {
            next = decodeURIComponent(current);
        } catch {
            break;
        }
        if (next === current) {
            break;
        }
        current = next;
    }
    return current;
}

export interface XtreamAccountScan {
    /** Indexes of the raw path segments that hold an account part. */
    readonly segments: ReadonlySet<number>;
    /** Each account found, as `[user, password]`. */
    readonly accounts: readonly (readonly [string, string])[];
}

/** A decoded path part and the raw segment it came from. */
interface PathPart {
    readonly text: string;
    readonly owner: number;
}

/**
 * The last part of a markerless Xtream stream URL: a numeric stream id, bare
 * or with a stream container. Playlist files such as `1.m3u` do not match.
 */
const MARKERLESS_XTREAM_STREAM_ID =
    /^[0-9]+(\.(ts|m3u8|mp4|mkv|avi|mov|flv|mpg|mpeg|webm|wmv))?$/i;

/**
 * Finds the Xtream account in a URL path (`/live/<user>/<password>/…`,
 * markers in any case or encoding). The path is read two ways and both
 * count: each raw segment decoded whole, so a slash encoded inside a user
 * name stays part of it (`/live/joe%2Fx/hunter2/…`), and the decoded path
 * split on every separator, so one segment cannot carry a whole account
 * (`live%2Fjoe%2Fhunter2%2F1.ts`). With `streamFollows`, the two parts
 * after a marker count only when another part follows them, as a stream
 * does; a log line redacts without it.
 */
export function findXtreamAccount(
    rawSegments: readonly string[],
    options: { streamFollows?: boolean } = {}
): XtreamAccountScan {
    const whole: PathPart[] = [];
    const split: PathPart[] = [];
    rawSegments.forEach((raw, owner) => {
        const decoded = decodeFully(raw);
        whole.push({ text: decoded, owner });
        for (const text of decoded.split('/')) {
            split.push({ text, owner });
        }
    });
    const segments = new Set<number>();
    const accounts: [string, string][] = [];
    const after = options.streamFollows ? 3 : 2;
    for (const parts of [whole, split]) {
        for (let index = 0; index + after < parts.length; index += 1) {
            if (
                XTREAM_CREDENTIAL_PATH_SEGMENTS.has(
                    parts[index].text.toLowerCase()
                )
            ) {
                const [user, password] = [parts[index + 1], parts[index + 2]];
                segments.add(user.owner).add(password.owner);
                accounts.push([user.text, password.text]);
            }
        }
    }
    // Markerless Xtream stream URL `/<user>/<password>/<streamId>`: no type
    // marker precedes the account, so the loop above never finds it. The lone
    // numeric stream id as the only trailing path segment is the signal, and
    // the two segments before it are the account. Kept strict (exactly three
    // path parts, a numeric id, and a first part that is not itself a marker)
    // so ordinary three-segment paths and marked paths are left to the logic
    // above. The id carries no extension or a stream container: a numbered
    // playlist file (`/iptv/lists/1.m3u`) names no account.
    const nonEmpty = whole.filter((part) => part.text !== '');
    if (
        nonEmpty.length === 3 &&
        !XTREAM_CREDENTIAL_PATH_SEGMENTS.has(nonEmpty[0].text.toLowerCase()) &&
        MARKERLESS_XTREAM_STREAM_ID.test(nonEmpty[2].text)
    ) {
        const [user, password] = nonEmpty;
        segments.add(user.owner).add(password.owner);
        accounts.push([user.text, password.text]);
    }

    return { segments, accounts };
}
