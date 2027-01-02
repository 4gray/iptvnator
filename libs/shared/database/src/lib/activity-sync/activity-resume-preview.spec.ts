import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    activityAddressKey,
    emptyActivityState,
    type ActivityAddress,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import { projectResumePreview } from './activity-resume-preview';

const owner = {
    instanceId: 'synthetic-instance',
    scope: 'profile:00000000-0000-0000-0000-000000000001',
    sourceEtag: '"revision-1"',
    context: {
        sourceId: 'synthetic-source',
        sourceIncarnation: 'first',
        provider: 'xtream',
    },
} as const;

function row(
    id: string,
    day: number,
    state: Partial<ActivityState> = {},
    fields: Partial<ActivityAddress> = {}
) {
    const address: ActivityAddress = {
        instanceId: owner.instanceId,
        scope: owner.scope,
        sourceId: owner.context.sourceId,
        sourceIncarnation: owner.context.sourceIncarnation,
        content: { provider: 'xtream', kind: 'vod', id },
        ...fields,
    };
    return {
        address: JSON.stringify(address),
        address_key: activityAddressKey(address),
        value: JSON.stringify({
            ...emptyActivityState(),
            updatedAt: `2026-01-0${day}T00:00:00.000Z`,
            resume: { positionSeconds: 30 },
            ...state,
        }),
    };
}

function episode(
    seriesId: string,
    id: string,
    day: number,
    state?: Partial<ActivityState>
) {
    return row(id, day, state, {
        content: { provider: 'xtream', kind: 'episode', seriesId, id },
    });
}

describe('scoped activity resume projection', () => {
    it('chooses a single episode before removing watched or reset series', () => {
        const rows = [
            episode('a', '11', 1),
            episode('a', '12', 2, { resume: null }),
            episode('b', '21', 3, { watched: true }),
            episode('b', '22', 1),
            episode('c', '31', 2),
            episode('c', '32', 2),
            episode('d', '41', 1),
            episode('d', '42', 4),
            row('c', 3),
            row('zero', 5, { resume: { positionSeconds: 0 } }),
        ];
        const page = projectResumePreview(rows, owner, 10);
        expect(page.entries.map((entry) => entry.address.content.id)).toEqual([
            '42',
            'c',
            '31',
        ]);
        expect(page.cursor).toBeUndefined();
    });

    it('requires an exact owner and a matching canonical storage key', () => {
        const foreign: Partial<ActivityAddress>[] = [
            { instanceId: 'other-instance' },
            { scope: 'shared' },
            { sourceId: 'other-source' },
            { sourceIncarnation: 'retired' },
            { content: { provider: 'stalker', kind: 'vod', id: 'foreign' } },
        ];
        const rows = [
            ...foreign.map((fields) => row('other', 2, {}, fields)),
            {
                ...row('mismatch', 3),
                address_key: row('different', 3).address_key,
            },
            row('own', 1),
        ];
        expect(projectResumePreview(rows, owner, 5)).toMatchObject({
            ...owner,
            entries: [{ address: { content: { id: 'own' } } }],
        });
    });

    it('breaks recency ties by address across page boundaries', () => {
        const rows = [row('2', 2), row('3', 2), row('1', 2)];
        const first = projectResumePreview(rows, owner, 2);
        expect(first.cursor).toEqual(expect.any(String));
        const next = projectResumePreview(rows, owner, 2, first.cursor);
        expect(next.revision).toBe(first.revision);
        expect(next.cursor).toBeUndefined();
        const entries = [...first.entries, ...next.entries];
        expect(entries.map((entry) => entry.address.content.id)).toEqual([
            '1',
            '2',
            '3',
        ]);
    });

    it('invalidates a cursor even when only a hidden reset or the source revision changes', () => {
        const rows = [row('1', 1), row('2', 2)];
        const { cursor } = projectResumePreview(rows, owner, 1);
        const changed = [...rows, row('3', 3, { resume: null })];
        expect(() => projectResumePreview(changed, owner, 1, cursor)).toThrow(
            'Stale resume cursor'
        );
        const edited = { ...owner, sourceEtag: '"revision-2"' };
        expect(() => projectResumePreview(rows, edited, 1, cursor)).toThrow(
            'Stale resume cursor'
        );
    });

    it.each([0, 1.5, ACTIVITY_RESUME_PREVIEW_MAX_LIMIT + 1])(
        'rejects invalid page size %s',
        (limit) => {
            expect(() => projectResumePreview([], owner, limit)).toThrow(
                'Invalid resume limit'
            );
        }
    );

    it('rejects malformed, noncanonical and out-of-range cursors', () => {
        const rows = [row('1', 1), row('2', 2)];
        const { revision, cursor } = projectResumePreview(rows, owner, 1);
        const encode = (value: unknown) =>
            Buffer.from(JSON.stringify(value)).toString('base64url');
        for (const invalid of [
            'not-json',
            encode({ revision, offset: 1 }),
            encode([revision]),
            encode([1, 1]),
            encode(['invalid', 1]),
            encode([revision, 1.5]),
            encode([revision, 0]),
            encode([revision, 2]),
            cursor + '=',
        ]) {
            expect(() => projectResumePreview(rows, owner, 1, invalid)).toThrow(
                'Invalid resume cursor'
            );
        }
    });
});
