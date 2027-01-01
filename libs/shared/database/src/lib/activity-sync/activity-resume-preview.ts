import { createHash } from 'node:crypto';
import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    activityAddressKey,
    activityResumeRecency,
    type ActivityAddress,
    type ActivityState,
    type ActivityListResponse,
    type ActivityResumePreviewResponse,
} from '@iptvnator/shared/interfaces/activity-sync';

export interface ResumePreviewRow {
    address: string;
    value: string;
    address_key: string;
}
type PreviewOwner = Pick<
    ActivityResumePreviewResponse,
    'instanceId' | 'scope' | 'sourceEtag' | 'context'
>;
type Entry = ActivityListResponse['entries'][number];

/** No cache and no writes. Hash every exact scoped row, including resets, to fence pagination. */
export function projectResumePreview(
    rows: Iterable<ResumePreviewRow>,
    owner: PreviewOwner,
    limit: number,
    cursor?: string
): ActivityResumePreviewResponse {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT
    )
        throw new Error('Invalid resume limit');
    const hash = createHash('sha256').update(
        JSON.stringify([
            owner.instanceId,
            owner.context,
            owner.sourceEtag,
            owner.scope,
        ])
    );
    const latest = new Map<string, Entry>();
    for (const row of rows) {
        hash.update(JSON.stringify([row.address_key, row.address, row.value]));
        const entry = {
            address: JSON.parse(row.address) as ActivityAddress,
            state: JSON.parse(row.value) as ActivityState,
        };
        if (!owned(entry.address, row.address_key, owner)) continue;
        const c = entry.address.content;
        const key = JSON.stringify([
            c.provider,
            c.kind,
            c.kind === 'episode' ? c.seriesId : c.id,
        ]);
        const previous = latest.get(key);
        // Same stable key traversal as full sync; ties retain the first canonical key.
        if (
            !previous ||
            activityResumeRecency(entry.state) >
                activityResumeRecency(previous.state)
        )
            latest.set(key, entry);
    }
    const revision = hash.digest('hex');
    const offset = cursor ? cursorOffset(cursor, revision) : 0;
    const resumable = [...latest.values()]
        .filter(
            ({ state }) =>
                !state.watched && (state.resume?.positionSeconds ?? 0) > 0
        )
        .sort(
            (a, b) =>
                activityResumeRecency(b.state) -
                    activityResumeRecency(a.state) ||
                (activityAddressKey(a.address) < activityAddressKey(b.address)
                    ? -1
                    : 1)
        );
    if (cursor && offset >= resumable.length)
        throw new Error('Invalid resume cursor');
    const entries = resumable.slice(offset, offset + limit);
    const next = offset + entries.length;
    return {
        ...owner,
        revision,
        entries,
        ...(next < resumable.length
            ? {
                  cursor: Buffer.from(
                      JSON.stringify([revision, next])
                  ).toString('base64url'),
              }
            : {}),
    };
}

function owned(
    address: ActivityAddress,
    key: string,
    owner: PreviewOwner
): boolean {
    const source = owner.context;
    return (
        address.instanceId === owner.instanceId &&
        address.scope === owner.scope &&
        address.sourceId === source.sourceId &&
        address.sourceIncarnation === source.sourceIncarnation &&
        address.content.provider === source.provider &&
        activityAddressKey(address) === key
    );
}

function cursorOffset(cursor: string, revision: string): number {
    let decoded: unknown;
    try {
        decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
        throw new Error('Invalid resume cursor');
    }
    if (
        !Array.isArray(decoded) ||
        decoded.length !== 2 ||
        typeof decoded[0] !== 'string' ||
        !/^[a-f0-9]{64}$/.test(decoded[0]) ||
        !Number.isSafeInteger(decoded[1]) ||
        decoded[1] < 1 ||
        Buffer.from(JSON.stringify(decoded)).toString('base64url') !== cursor
    )
        throw new Error('Invalid resume cursor');
    if (decoded[0] !== revision) throw new Error('Stale resume cursor');
    return decoded[1];
}
