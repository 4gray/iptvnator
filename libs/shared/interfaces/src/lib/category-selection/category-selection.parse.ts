import {
    parsePersonalScope,
    type PersonalScope,
} from '../profiles/profile-scope';
import {
    CATEGORY_SELECTION_MAX_CHOICES,
    CATEGORY_SELECTION_MAX_ID_LENGTH,
    type CategorySelectionAddress,
    type CategorySelectionBaseline,
    type CategorySelectionChange,
    type CategorySelectionChoice,
    type CategorySelectionOverrides,
    type CategorySelectionPatch,
    type CategorySelectionProvider,
    type CategorySelectionSection,
    type CategorySelectionSnapshot,
} from './category-selection.contract';

function invalid(field: string): never {
    throw new Error(`Invalid category selection ${field}`);
}

function isPlainRecord(value: object): boolean {
    const prototype: object | null = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    // JSON responses and IPC structured values can originate in another realm.
    if (Object.getPrototypeOf(prototype) !== null) return false;
    const constructor: unknown = Object.getOwnPropertyDescriptor(
        prototype,
        'constructor'
    )?.value;
    return (
        typeof constructor === 'function' &&
        Function.prototype.toString.call(constructor) ===
            Function.prototype.toString.call(Object)
    );
}

function record(value: unknown, fields: readonly string[]) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        !isPlainRecord(value)
    )
        return invalid('record');
    // Copy own enumerable data only. Never invoke accessors or accept inherited fields.
    const own: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string' || !fields.includes(key))
            return invalid('record field');
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor?.enumerable || !('value' in descriptor))
            return invalid('record field');
        own[key] = descriptor.value;
    }
    return own;
}

function hasControl(value: string): boolean {
    return Array.from(value).some((char) => {
        const point = char.charCodeAt(0);
        return point < 32 || point === 127;
    });
}

function token(value: unknown): string {
    if (
        typeof value !== 'string' ||
        !value ||
        value !== value.trim() ||
        value.length > 1024 ||
        hasControl(value)
    )
        return invalid('identifier');
    return value;
}

function categoryId(
    value: unknown,
    provider?: CategorySelectionProvider
): string {
    if (
        typeof value !== 'string' ||
        value.length > CATEGORY_SELECTION_MAX_ID_LENGTH ||
        hasControl(value) ||
        (provider !== undefined &&
            provider !== 'm3u' &&
            (!value.trim() || value === '*'))
    )
        return invalid('category ID');
    // Provider IDs and M3U group names are opaque; never trim, case-fold or rename.
    return value;
}

function selectionProvider(value: unknown): CategorySelectionProvider {
    if (value !== 'xtream' && value !== 'stalker' && value !== 'm3u')
        return invalid('provider');
    return value;
}

function selectionSection(
    value: unknown,
    provider: CategorySelectionProvider
): CategorySelectionSection {
    if (
        value !== 'live' &&
        !(provider === 'stalker' && value === 'radio') &&
        !(provider !== 'm3u' && (value === 'movie' || value === 'series'))
    )
        return invalid('section');
    return value;
}

function bool(value: unknown): boolean {
    if (typeof value !== 'boolean') return invalid('boolean');
    return value;
}

function revision(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
        return invalid('revision');
    return value;
}

/** Only strong quoted ETags. The client must not synthesize or interpret one. */
function etag(value: unknown): string {
    if (typeof value !== 'string' || !/^"[!#-~]{1,512}"$/.test(value))
        return invalid('ETag');
    return value;
}

export function parseCategorySelectionAddress(
    value: unknown
): CategorySelectionAddress {
    const input = record(value, [
        'instanceId',
        'sourceId',
        'sourceIncarnation',
        'provider',
        'section',
        'scope',
    ]);
    const provider = selectionProvider(input['provider']);
    return {
        instanceId: token(input['instanceId']),
        sourceId: token(input['sourceId']),
        sourceIncarnation: token(input['sourceIncarnation']),
        provider,
        section: selectionSection(input['section'], provider),
        scope: parsePersonalScope(input['scope']),
    };
}

/** Canonical tuple: separator-bearing identifiers cannot collide. */
export function categorySelectionAddressKey(
    address: CategorySelectionAddress
): string {
    const value = parseCategorySelectionAddress(address);
    return JSON.stringify([
        'category-selection-v1',
        value.instanceId,
        value.sourceId,
        value.sourceIncarnation,
        value.provider,
        value.section,
        value.scope,
    ]);
}

function entries<T extends CategorySelectionChange>(
    value: unknown,
    provider: CategorySelectionProvider | undefined,
    parseEnabled: (value: unknown) => T['enabled']
): T[] {
    if (!Array.isArray(value) || value.length > CATEGORY_SELECTION_MAX_CHOICES)
        return invalid('choices');
    const seen = new Set<string>();
    const result: T[] = [];
    for (const raw of value) {
        const input = record(raw, ['categoryId', 'enabled']);
        const id = categoryId(input['categoryId'], provider);
        if (seen.has(id)) return invalid('duplicate category ID');
        seen.add(id);
        result.push({
            categoryId: id,
            enabled: parseEnabled(input['enabled']),
        } as T);
    }
    return result;
}

function baseline(
    value: unknown,
    provider: CategorySelectionProvider
): CategorySelectionBaseline {
    const input = record(value, ['revision', 'defaultEnabled', 'choices']);
    const parsed = {
        revision: revision(input['revision']),
        defaultEnabled: bool(input['defaultEnabled']),
        choices: entries<CategorySelectionChoice>(
            input['choices'],
            provider,
            bool
        ),
    };
    if (!parsed.revision && (!parsed.defaultEnabled || parsed.choices.length))
        return invalid('uninitialized baseline');
    return parsed;
}

function overrides(
    value: unknown,
    address: CategorySelectionAddress
): CategorySelectionOverrides | null {
    if (address.scope === 'shared') {
        if (value !== null) return invalid('shared overrides');
        return null;
    }
    const input = record(value, ['revision', 'choices']);
    const parsed = {
        revision: revision(input['revision']),
        choices: entries<CategorySelectionChoice>(
            input['choices'],
            address.provider,
            bool
        ),
    };
    if (!parsed.revision && parsed.choices.length)
        return invalid('uninitialized overrides');
    return parsed;
}

export function parseCategorySelectionSnapshot(
    value: unknown,
    expectedAddress?: CategorySelectionAddress
): CategorySelectionSnapshot {
    const input = record(value, [
        'version',
        'address',
        'baseline',
        'overrides',
        'etag',
    ]);
    if (input['version'] !== 1) return invalid('version');
    const address = parseCategorySelectionAddress(input['address']);
    if (
        expectedAddress &&
        categorySelectionAddressKey(expectedAddress) !==
            categorySelectionAddressKey(address)
    )
        return invalid('address mismatch');
    return {
        version: 1,
        address,
        baseline: baseline(input['baseline'], address.provider),
        overrides: overrides(input['overrides'], address),
        etag: etag(input['etag']),
    };
}

/** Parse an explicit edit, without substituting a new source incarnation. */
export function parseCategorySelectionPatch(
    value: unknown,
    addressOrScope?: CategorySelectionAddress | PersonalScope
): CategorySelectionPatch {
    const address =
        typeof addressOrScope === 'object'
            ? parseCategorySelectionAddress(addressOrScope)
            : undefined;
    const scope =
        address?.scope ??
        (addressOrScope === undefined
            ? undefined
            : parsePersonalScope(addressOrScope));
    const input = record(value, [
        'sourceIncarnation',
        'changes',
        'defaultEnabled',
    ]);
    const defaultEnabled = input['defaultEnabled'];
    if (
        defaultEnabled !== undefined &&
        scope !== undefined &&
        scope !== 'shared'
    )
        return invalid('profile default');
    const changes = entries<CategorySelectionChange>(
        input['changes'],
        address?.provider,
        (item) => (item === null ? null : bool(item))
    );
    if (!changes.length && defaultEnabled === undefined)
        return invalid('empty edit');
    return {
        sourceIncarnation: token(input['sourceIncarnation']),
        changes,
        ...(defaultEnabled === undefined
            ? {}
            : { defaultEnabled: bool(defaultEnabled) }),
    };
}
