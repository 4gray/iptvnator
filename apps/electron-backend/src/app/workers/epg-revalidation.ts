import type BetterSqlite3 from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { EpgImportCancelledError } from './epg-cancel-signal';

type Counts = { totalChannels: number; totalPrograms: number };
type Validator = { target: string; etag: string };
type Saved = Validator & Counts & { cutoff: number };

export const CREATE_EPG_VALIDATORS = `
    CREATE TABLE epg_http_cache (
        source_url TEXT PRIMARY KEY, target TEXT NOT NULL, etag TEXT NOT NULL,
        cutoff INTEGER NOT NULL, totalChannels INTEGER NOT NULL, totalPrograms INTEGER NOT NULL
    ) WITHOUT ROWID`;

// Redirects can contain temporary credentials. Keep only the identity of
// the exact resource that issued the tag, never another copy of its URL.
function target(url: string): string {
    return createHash('sha256').update(url).digest('hex');
}

function validTag(value: unknown): value is string {
    return typeof value === 'string' && /^"[!#-~]{1,512}"$/.test(value);
}

export class EpgRevalidation {
    private readonly saved?: Saved;
    private next?: Validator;
    private readonly enabled =
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1';

    constructor(
        private readonly db: BetterSqlite3.Database,
        private readonly source: string,
        private readonly archiveCutoff: () => number
    ) {
        if (!this.enabled) return;
        const saved = db
            .prepare<[string], Saved>(
                'SELECT target, etag, cutoff, totalChannels, totalPrograms FROM epg_http_cache WHERE source_url = ?'
            )
            .get(source);
        if (saved && validTag(saved.etag)) this.saved = saved;
    }

    ifNoneMatch(url: string): string | undefined {
        return this.saved?.target === target(url) ? this.saved.etag : undefined;
    }

    receive(url: string, etag: unknown): void {
        if (this.enabled && validTag(etag))
            this.next = { target: target(url), etag };
    }

    private resolvedCutoff?: number;
    get cutoff(): number {
        return (this.resolvedCutoff ??= this.archiveCutoff());
    }

    // Called inside the same transaction as the complete, validated guide.
    save(counts: Counts): void {
        if (!this.next) {
            this.db
                .prepare('DELETE FROM epg_http_cache WHERE source_url = ?')
                .run(this.source);
            return;
        }
        this.db
            .prepare(
                `INSERT OR REPLACE INTO epg_http_cache
            (source_url, target, etag, cutoff, totalChannels, totalPrograms)
            VALUES (@source, @target, @etag, @cutoff, @totalChannels, @totalPrograms)`
            )
            .run({
                source: this.source,
                ...this.next,
                ...counts,
                cutoff: this.cutoff,
            });
    }

    // Shared channel identities require the normal last-writer reconciliation.
    // A new archive boundary also needs the full feed, even after a 304.
    canReuse(url: string, etag: unknown): boolean {
        const previous = this.saved;
        if (
            !previous ||
            !this.ifNoneMatch(url) ||
            (etag !== undefined && previous.etag !== etag) ||
            previous.cutoff !== this.cutoff
        )
            return false;
        return !this.db
            .prepare(
                `SELECT 1 FROM epg_channel_sources AS a
            JOIN epg_channel_sources AS b ON a.channel_id = b.channel_id
            WHERE a.source_url = ? AND a.source_url <> b.source_url LIMIT 1`
            )
            .get(this.source);
    }

    confirm(beforeCommit: () => boolean): Counts {
        if (!this.saved) throw new Error('Missing cached EPG response');
        const { totalChannels, totalPrograms } = this.saved;
        this.db
            .transaction(() => {
                const result = this.db
                    .prepare(
                        `UPDATE epg_channel_sources
                SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), write_order = write_order + 1
                WHERE source_url = ? AND updated_at IS NOT NULL`
                    )
                    .run(this.source);
                if (!result.changes)
                    throw new Error('Missing cached EPG channels');
                this.db
                    .prepare(
                        `UPDATE epg_channels SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                WHERE id IN (SELECT channel_id FROM epg_channel_sources
                    WHERE source_url = ? AND updated_at IS NOT NULL)`
                    )
                    .run(this.source);
                if (!beforeCommit()) throw new EpgImportCancelledError();
            })
            .immediate();
        return { totalChannels, totalPrograms };
    }
}
