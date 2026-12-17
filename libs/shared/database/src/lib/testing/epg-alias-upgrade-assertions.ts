import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';

export interface ExistingEpgRows {
    channels: unknown[];
    sources: unknown[];
    programmes: unknown[];
}

export function assertEpgAliasUpgradePreservesRows(
    sqlite: Database.Database,
    existingRows: ExistingEpgRows
): void {
    const sourceByChannel = new Map(
        existingRows.channels.map((value) => {
            const channel = value as { id: string; source_url: string };
            return [channel.id, channel.source_url] as const;
        })
    );
    const expectedRows = {
        ...existingRows,
        // The current migration backfills legacy programme provenance from
        // its channel snapshot. That adds source ownership without changing
        // the saved schedule itself.
        programmes: existingRows.programmes.map((value) => {
            const programme = value as {
                channel_id: string;
                source_url: string | null;
            };
            return {
                ...programme,
                source_url:
                    programme.source_url ??
                    sourceByChannel.get(programme.channel_id) ??
                    null,
            };
        }),
    };
    assert.deepEqual(
        {
            channels: sqlite
                .prepare('SELECT * FROM epg_channels ORDER BY id')
                .all(),
            sources: sqlite
                .prepare(
                    'SELECT * FROM epg_channel_sources ORDER BY channel_id, source_url'
                )
                .all(),
            programmes: sqlite
                .prepare('SELECT * FROM epg_programs ORDER BY id')
                .all(),
        },
        expectedRows,
        'adding the alias table must preserve existing guide rows'
    );
    assert.equal(
        (
            sqlite
                .prepare('SELECT COUNT(*) AS count FROM epg_channel_names')
                .get() as { count: number }
        ).count,
        0,
        'an upgrade creates the alias table without inventing aliases'
    );
}

export function captureEpgAliasRows(
    sqlite: Database.Database
): ExistingEpgRows {
    return {
        channels: sqlite
            .prepare('SELECT * FROM epg_channels ORDER BY id')
            .all(),
        sources: sqlite
            .prepare(
                'SELECT * FROM epg_channel_sources ORDER BY channel_id, source_url'
            )
            .all(),
        programmes: sqlite
            .prepare('SELECT * FROM epg_programs ORDER BY id')
            .all(),
    };
}
