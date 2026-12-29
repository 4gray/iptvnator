import { runInNewContext } from 'node:vm';
import {
    CATEGORY_SELECTION_CAPABILITY,
    CATEGORY_SELECTION_MAX_CHOICES,
    CATEGORY_SELECTION_MAX_ID_LENGTH,
    applyCategorySelectionChanges,
    categorySelectionAddressKey,
    categorySelectionFenceKey,
    compileCategorySelection,
    displayM3uGroupName,
    effectiveCategoryIds,
    isCategoryEnabled,
    parseCategorySelectionAddress,
    parseCategorySelectionPatch,
    parseCategorySelectionSnapshot,
    type CategorySelectionAddress,
    type CategorySelectionSnapshot,
} from '../../category-selection';

const shared: CategorySelectionAddress = {
    instanceId: 'instance-1',
    sourceId: 'source-1',
    sourceIncarnation: 'inc-1',
    provider: 'xtream',
    section: 'movie',
    scope: 'shared',
};
const named: CategorySelectionAddress = {
    ...shared,
    scope: 'profile:11111111-2222-3333-4444-555555555555',
};
const snapshot = (address = named): CategorySelectionSnapshot => ({
    version: 1,
    address,
    baseline: {
        revision: 4,
        defaultEnabled: true,
        choices: [
            { categoryId: '10', enabled: false },
            { categoryId: '20', enabled: true },
            { categoryId: 'Case', enabled: false },
        ],
    },
    overrides:
        address.scope === 'shared'
            ? null
            : {
                  revision: 2,
                  choices: [
                      { categoryId: '10', enabled: true },
                      { categoryId: '20', enabled: false },
                  ],
              },
    etag: '"opaque-4-2"',
});

describe('portable category selection', () => {
    it('publishes a capability and a strict exact address', () => {
        expect(CATEGORY_SELECTION_CAPABILITY).toBe('category-selection-v1');
        expect(parseCategorySelectionAddress(shared)).toEqual(shared);
        expect(parseCategorySelectionAddress(named)).toEqual(named);
        expect(categorySelectionAddressKey(shared)).not.toBe(
            categorySelectionAddressKey(named)
        );
    });
    it('inherits the live household baseline, then applies explicit show/hide', () => {
        const household = snapshot(shared);
        const personal = snapshot();
        expect(isCategoryEnabled(household, '10')).toBe(false);
        expect(isCategoryEnabled(personal, '10')).toBe(true);
        expect(isCategoryEnabled(personal, '20')).toBe(false);
        expect(
            effectiveCategoryIds(personal, ['20', 'Case', 'case', '10', 'new'])
        ).toEqual(['case', '10', 'new']);
        expect(isCategoryEnabled(personal)).toBe(true);
        expect(compileCategorySelection(personal)('')).toBe(true);
    });
    it('retains exact unavailable choices, equal-valued overrides and future inheritance', () => {
        const initial = [
            { categoryId: 'future', enabled: false },
            { categoryId: '10', enabled: true },
        ];
        const edited = applyCategorySelectionChanges(initial, [
            { categoryId: '10', enabled: null },
            { categoryId: '20', enabled: true },
        ]);
        expect(edited).toEqual([
            { categoryId: 'future', enabled: false },
            { categoryId: '20', enabled: true },
        ]);
        expect(initial).toHaveLength(2);
        const current = snapshot();
        const changed = {
            ...current,
            baseline: {
                ...current.baseline,
                defaultEnabled: false,
                choices: [
                    { categoryId: '10', enabled: false },
                    { categoryId: '20', enabled: false },
                ],
            },
            overrides: { revision: 3, choices: edited },
        };
        expect(
            effectiveCategoryIds(changed, ['10', '20', 'future', 'new'])
        ).toEqual(['20']);
        expect(isCategoryEnabled(changed)).toBe(false);
    });
    it('keeps M3U group names opaque and source/provider/section identities distinct', () => {
        const m3u = { ...shared, provider: 'm3u', section: 'live' } as const;
        const value = {
            ...snapshot(m3u),
            baseline: {
                revision: 1,
                defaultEnabled: false,
                choices: [
                    { categoryId: ' Français ', enabled: true },
                    { categoryId: '*', enabled: true },
                    { categoryId: '__proto__', enabled: true },
                ],
            },
        };
        expect(
            effectiveCategoryIds(parseCategorySelectionSnapshot(value, m3u), [
                ' Français ',
                'Français',
                '*',
                '__proto__',
                'constructor',
            ])
        ).toEqual([' Français ', '*', '__proto__']);
        expect(
            categorySelectionAddressKey({
                ...shared,
                sourceId: 'a:b',
                sourceIncarnation: 'c',
            })
        ).not.toBe(
            categorySelectionAddressKey({
                ...shared,
                sourceId: 'a',
                sourceIncarnation: 'b:c',
            })
        );
        expect(categorySelectionAddressKey(shared)).not.toBe(
            categorySelectionAddressKey({ ...shared, section: 'series' })
        );
        expect(
            categorySelectionAddressKey({ ...shared, provider: 'stalker' })
        ).not.toBe(categorySelectionAddressKey(shared));
    });
    it.each([
        { ...shared, provider: 'm3u', section: 'movie' },
        { ...shared, section: 'radio' },
        { ...shared, provider: 'unknown' },
        { ...shared, scope: 'profile:bad' },
        { ...shared, sourceIncarnation: ' ' },
        { ...shared, instanceId: 'one\nother' },
        { ...shared, extra: true },
    ])('rejects malformed category selection address %o', (address) => {
        expect(() => parseCategorySelectionAddress(address)).toThrow();
    });
    it('treats the exact empty M3U group key as selectable, distinct from an absent group ID or the display label', () => {
        const m3u = { ...shared, provider: 'm3u', section: 'live' } as const;
        const value = {
            ...snapshot(m3u),
            baseline: {
                revision: 1,
                defaultEnabled: true,
                choices: [{ categoryId: '', enabled: false }],
            },
        };
        const parsed = parseCategorySelectionSnapshot(value, m3u);
        expect(isCategoryEnabled(parsed, '')).toBe(false);
        expect(isCategoryEnabled(parsed)).toBe(true);
        expect(
            effectiveCategoryIds(parsed, ['', 'Ungrouped', 'Films'])
        ).toEqual(['Ungrouped', 'Films']);
        const namedM3u = { ...m3u, scope: named.scope };
        const override = parseCategorySelectionSnapshot({
            ...value,
            address: namedM3u,
            overrides: {
                revision: 1,
                choices: [{ categoryId: '', enabled: true }],
            },
        });
        expect(isCategoryEnabled(override, '')).toBe(true);
        const inherited = {
            ...override,
            overrides: {
                revision: 2,
                choices: applyCategorySelectionChanges(
                    override.overrides?.choices ?? [],
                    [{ categoryId: '', enabled: null }]
                ),
            },
        };
        expect(isCategoryEnabled(inherited, '')).toBe(false);
        expect(isCategoryEnabled(inherited)).toBe(true);
    });
    it('permits provisional empty-ID edits only until concrete provider validation and never aliases invalid portal groups', () => {
        const m3u = { ...shared, provider: 'm3u', section: 'live' } as const;
        const patch = {
            sourceIncarnation: 'inc-1',
            changes: [{ categoryId: '', enabled: false }],
        };
        expect(parseCategorySelectionPatch(patch, 'shared')).toEqual(patch);
        expect(parseCategorySelectionPatch(patch, m3u)).toEqual(patch);
        expect(
            parseCategorySelectionPatch(
                { ...patch, changes: [{ categoryId: '', enabled: null }] },
                { ...m3u, scope: named.scope }
            ).changes
        ).toEqual([{ categoryId: '', enabled: null }]);
        for (const address of [
            shared,
            { ...shared, provider: 'stalker' as const },
        ]) {
            expect(() => parseCategorySelectionPatch(patch, address)).toThrow(
                'category ID'
            );
            const malformed = {
                ...snapshot(address),
                baseline: {
                    revision: 1,
                    defaultEnabled: true,
                    choices: patch.changes,
                },
            };
            expect(() =>
                parseCategorySelectionSnapshot(malformed, address)
            ).toThrow('category ID');
            expect(isCategoryEnabled(malformed, '')).toBe(true);
        }
        const whitespace = {
            ...patch,
            changes: [{ categoryId: ' ', enabled: false }],
        };
        expect(parseCategorySelectionPatch(whitespace, 'shared')).toEqual(
            whitespace
        );
        expect(parseCategorySelectionPatch(whitespace, m3u)).toEqual(
            whitespace
        );
        expect(() => parseCategorySelectionPatch(whitespace, shared)).toThrow(
            'category ID'
        );
        expect(() =>
            parseCategorySelectionPatch(whitespace, {
                ...shared,
                provider: 'stalker',
            })
        ).toThrow('category ID');
        expect(() =>
            parseCategorySelectionPatch(
                { ...patch, changes: [...patch.changes, ...patch.changes] },
                m3u
            )
        ).toThrow('duplicate');
    });
    it('does not conflate raw M3U whitespace-only groups with empty, trimmed or absent groups', () => {
        const m3u = { ...shared, provider: 'm3u', section: 'live' } as const;
        const value = parseCategorySelectionSnapshot(
            {
                ...snapshot(m3u),
                baseline: {
                    revision: 1,
                    defaultEnabled: true,
                    choices: [
                        { categoryId: '', enabled: false },
                        { categoryId: ' ', enabled: true },
                        { categoryId: '  ', enabled: false },
                        { categoryId: '  News  ', enabled: false },
                    ],
                },
            },
            m3u
        );
        expect(
            effectiveCategoryIds(value, [
                '',
                ' ',
                '  ',
                '  News  ',
                'News',
                'Ungrouped',
            ])
        ).toEqual([' ', 'News', 'Ungrouped']);
        expect(isCategoryEnabled(value)).toBe(true);
        expect(() =>
            parseCategorySelectionPatch(
                {
                    sourceIncarnation: 'inc-1',
                    changes: [{ categoryId: '\t', enabled: false }],
                },
                m3u
            )
        ).toThrow();
    });
    it('allows Stalker radio only in its own section', () => {
        const radio = {
            ...shared,
            provider: 'stalker',
            section: 'radio',
        } as const;
        expect(parseCategorySelectionAddress(radio)).toEqual(radio);
        expect(categorySelectionAddressKey(radio)).not.toBe(
            categorySelectionAddressKey({ ...radio, section: 'live' })
        );
    });
    it('parses JSON from another VM realm and refuses class, inherited or accessor fields', () => {
        const expected = snapshot();
        const foreign: unknown = runInNewContext('JSON.parse(input)', {
            input: JSON.stringify(expected),
        });
        expect(Object.getPrototypeOf(foreign as object)).not.toBe(
            Object.prototype
        );
        expect(parseCategorySelectionSnapshot(foreign, named)).toEqual(
            expected
        );
        expect(
            parseCategorySelectionSnapshot(
                Object.assign(Object.create(null), expected),
                named
            )
        ).toEqual(expected);
        class ClassSnapshot {
            readonly version = 1;
        }
        expect(() =>
            parseCategorySelectionSnapshot(
                Object.assign(new ClassSnapshot(), expected)
            )
        ).toThrow();
        const inherited = Object.create(expected);
        expect(() => parseCategorySelectionSnapshot(inherited)).toThrow();
        const hostile = { ...expected };
        let invoked = false;
        Object.defineProperty(hostile, 'etag', {
            enumerable: true,
            get() {
                invoked = true;
                return expected.etag;
            },
        });
        expect(() => parseCategorySelectionSnapshot(hostile)).toThrow();
        expect(invoked).toBe(false);
    });
    it('treats revision zero exclusively as fresh, uninitialized choices', () => {
        const fresh = {
            ...snapshot(),
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
            overrides: { revision: 0, choices: [] },
        };
        expect(parseCategorySelectionSnapshot(fresh)).toEqual(fresh);
        expect(() =>
            parseCategorySelectionSnapshot({
                ...fresh,
                baseline: { ...fresh.baseline, defaultEnabled: false },
            })
        ).toThrow('uninitialized baseline');
        expect(() =>
            parseCategorySelectionSnapshot({
                ...fresh,
                baseline: {
                    ...fresh.baseline,
                    choices: [{ categoryId: '10', enabled: true }],
                },
            })
        ).toThrow('uninitialized baseline');
        expect(() =>
            parseCategorySelectionSnapshot({
                ...fresh,
                overrides: {
                    revision: 0,
                    choices: [{ categoryId: '10', enabled: true }],
                },
            })
        ).toThrow('uninitialized overrides');
        expect(
            parseCategorySelectionSnapshot({
                ...fresh,
                baseline: { revision: 1, defaultEnabled: false, choices: [] },
            }).baseline.revision
        ).toBe(1);
    });
    it.each([
        { ...snapshot(), version: 2 },
        { ...snapshot(), etag: 'weak' },
        { ...snapshot(), etag: 'W/"weak"' },
        { ...snapshot(), etag: '"bad\nvalue"' },
        {
            ...snapshot(),
            baseline: { revision: -1, defaultEnabled: true, choices: [] },
        },
        {
            ...snapshot(),
            baseline: { revision: 1, defaultEnabled: 1, choices: [] },
        },
        {
            ...snapshot(),
            baseline: {
                revision: 0,
                defaultEnabled: true,
                choices: [{ categoryId: '10', enabled: null }],
            },
        },
        { ...snapshot(), overrides: null },
        { ...snapshot(shared), overrides: { revision: 0, choices: [] } },
        { ...snapshot(), unexpected: 'invalid' },
    ])('rejects malformed snapshot v1 %o', (value) => {
        expect(() => parseCategorySelectionSnapshot(value)).toThrow();
    });
    it.each([
        { ...named, instanceId: 'instance-2' },
        { ...named, sourceId: 'source-2' },
        { ...named, sourceIncarnation: 'inc-2' },
        { ...named, scope: 'shared' as const },
        { ...named, section: 'series' as const },
        { ...named, provider: 'stalker' as const },
    ])(
        'requires exact response address and invalidates cache on any identity change %o',
        (address) => {
            expect(() =>
                parseCategorySelectionSnapshot(snapshot(), address)
            ).toThrow('address mismatch');
            expect(categorySelectionFenceKey(snapshot())).not.toBe(
                categorySelectionFenceKey(snapshot(address))
            );
        }
    );
    it('changes cache fence for baseline, named override or opaque revision ETag', () => {
        const value = snapshot();
        for (const next of [
            { ...value, baseline: { ...value.baseline, revision: 5 } },
            { ...value, overrides: { revision: 3, choices: [] } },
            { ...value, etag: '"new"' },
        ])
            expect(categorySelectionFenceKey(value)).not.toBe(
                categorySelectionFenceKey(next)
            );
    });
    it('parses explicit sparse edits and forbids default mutation in named scope', () => {
        const patch = {
            sourceIncarnation: 'inc-1',
            changes: [
                { categoryId: '10', enabled: null },
                { categoryId: '20', enabled: false },
            ],
        };
        expect(parseCategorySelectionPatch(patch)).toEqual(patch);
        expect(parseCategorySelectionPatch(patch, named)).toEqual(patch);
        expect(
            parseCategorySelectionPatch(
                {
                    sourceIncarnation: 'inc-1',
                    changes: [],
                    defaultEnabled: false,
                },
                shared
            ).defaultEnabled
        ).toBe(false);
        expect(() =>
            parseCategorySelectionPatch(
                { ...patch, defaultEnabled: false },
                named
            )
        ).toThrow('profile default');
        expect(() =>
            parseCategorySelectionPatch(
                { ...patch, defaultEnabled: false },
                named.scope
            )
        ).toThrow('profile default');
    });
    it.each([
        { sourceIncarnation: 'inc', changes: [] },
        {
            sourceIncarnation: 'inc',
            changes: [
                { categoryId: '10', enabled: true },
                { categoryId: '10', enabled: false },
            ],
        },
        {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '*', enabled: true }],
        },
        {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: ' ', enabled: true }],
        },
        {
            sourceIncarnation: 'inc',
            changes: [
                {
                    categoryId: 'x'.repeat(
                        CATEGORY_SELECTION_MAX_ID_LENGTH + 1
                    ),
                    enabled: true,
                },
            ],
        },
        {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: 'aa\u0000bb', enabled: true }],
        },
        {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '10', enabled: true, rename: 'new' }],
        },
        {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '10', enabled: true }],
            sourceId: 'other',
        },
    ])('rejects invalid explicit edits %o', (value) => {
        expect(() => parseCategorySelectionPatch(value, shared)).toThrow();
    });
    it('bounds huge lists, rejects duplicate choices, and does not mutate or instantiate keys from provider input', () => {
        const choices = Array.from(
            { length: CATEGORY_SELECTION_MAX_CHOICES },
            (_, index) => ({
                categoryId: String(index),
                enabled: index % 2 === 0,
            })
        );
        const base = {
            ...snapshot(shared),
            baseline: { revision: 1, defaultEnabled: true, choices },
        };
        const parsed = parseCategorySelectionSnapshot(base);
        const predicate = compileCategorySelection(parsed);
        expect(
            choices.map(({ categoryId }) => categoryId).filter(predicate)
        ).toHaveLength(5000);
        expect(() =>
            parseCategorySelectionSnapshot({
                ...base,
                baseline: {
                    ...base.baseline,
                    choices: [
                        ...choices,
                        { categoryId: 'overflow', enabled: true },
                    ],
                },
            })
        ).toThrow();
        expect(() =>
            parseCategorySelectionSnapshot({
                ...base,
                baseline: {
                    ...base.baseline,
                    choices: [choices[0], choices[0]],
                },
            })
        ).toThrow('duplicate');
    });
});

it('marks spaces that a group label would collapse while preserving ordinary words', () => {
    const label = (id: string) => displayM3uGroupName(id, 'Synthetic fallback');
    expect(label('')).toBe('Synthetic fallback');
    expect(label(' ')).toBe('␠');
    expect(label(' A  B ')).toBe('␠A␠␠B␠');
    expect(label('A B')).toBe('A B');
});
