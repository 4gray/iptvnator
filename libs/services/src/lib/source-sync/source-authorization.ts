import { CATEGORY_SELECTION_CAPABILITY } from '@iptvnator/shared/interfaces/category-selection';
import { sourceProfileStorageKey } from './source-profile-storage';
import {
    assertSourceInstance,
    isSourceBackendRequest,
    sourceConnection,
    sourceVerificationEpoch,
    invalidateSourceVerification,
    readBrowserSourceToken,
} from './source-connection';
import type { ServerInstanceInfo } from '@iptvnator/shared/interfaces';

let verifiedEpoch = -1;
let refusal:
    | { connection: ReturnType<typeof sourceConnection>; status: number }
    | undefined;

// Only a completed inventory can establish that visibility is device-local.
// This hint never authorizes a request or impersonates a successful sync.
function legacyCategoryKey(): string {
    return sourceProfileStorageKey('local-categories-v1');
}

function clearLocalCategoriesHint(): void {
    try {
        localStorage.removeItem(legacyCategoryKey());
    } catch {
        // Storage can be unavailable in private browsing.
    }
}

export function rememberLocalCategories(
    connection: ReturnType<typeof sourceConnection>,
    capabilities: ReadonlySet<string>,
    epoch: number
): void {
    if (
        !connection ||
        connection !== sourceConnection() ||
        epoch !== sourceVerificationEpoch() ||
        capabilities.has(CATEGORY_SELECTION_CAPABILITY)
    )
        return;
    try {
        localStorage.setItem(
            legacyCategoryKey(),
            JSON.stringify([connection.instanceId, connection.apiUrl])
        );
    } catch {
        // Optional offline hint. A storage failure must not stop synchronization.
    }
}

export function hasLocalCategoriesHint(): boolean {
    const connection = sourceConnection();
    if (!connection) return false;
    try {
        return (
            localStorage.getItem(legacyCategoryKey()) ===
            JSON.stringify([connection.instanceId, connection.apiUrl])
        );
    } catch {
        return false;
    }
}

export function rejectSourceInstance(
    status: number,
    connection = sourceConnection()
): void {
    if (!connection || connection !== sourceConnection()) return;
    clearLocalCategoriesHint();
    refusal = { connection, status };
    invalidateSourceVerification();
}
export function sourceVerificationRefusal(): number | undefined {
    return refusal?.connection === sourceConnection()
        ? refusal?.status
        : undefined;
}

/** Loaded with server transports; standalone bootstrap needs only connection state. */
export function verifySourceInstance(
    value: unknown,
    expected = sourceConnection(),
    epoch = sourceVerificationEpoch()
): asserts value is ServerInstanceInfo {
    if (epoch !== sourceVerificationEpoch())
        throw new Error('SOURCE_SYNC.OFFLINE');
    verifiedEpoch = -1;
    try {
        assertSourceInstance(value);
        if (value.instanceId !== expected?.instanceId)
            throw new Error('SOURCE_SYNC.INSTANCE_CHANGED');
    } catch (error) {
        rejectSourceInstance(409);
        throw error;
    }
    if (value.capabilities?.includes(CATEGORY_SELECTION_CAPABILITY))
        clearLocalCategoriesHint();
    refusal = undefined;
    verifiedEpoch = epoch;
}

/** Block the whole call: its body/query may contain provider credentials. */
export function assertSourceRequestAllowed(url: string): void {
    if (
        isSourceBackendRequest(url) &&
        verifiedEpoch !== sourceVerificationEpoch()
    )
        throw new Error('SOURCE_SYNC.INSTANCE_CHANGED');
}

export function sourceAuthorization(url: string): Record<string, string> {
    if (
        verifiedEpoch !== sourceVerificationEpoch() ||
        !isSourceBackendRequest(url)
    )
        return {};
    try {
        const token = readBrowserSourceToken(sourceConnection()!);
        return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
        return {};
    }
}
