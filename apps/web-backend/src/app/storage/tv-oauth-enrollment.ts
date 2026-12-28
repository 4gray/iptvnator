import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const lifetimeMs = 5 * 60_000;
const capacity = 64;
const randomKey = () => randomBytes(32).toString('base64url');
export const keyPattern = /^[A-Za-z0-9_-]{43}$/;
export const maxTvOAuthCodeLength = 8192;
const digest = (value: string) => createHash('sha256').update(value).digest();

type Enrollment = {
    expiresAt: number;
    proofHash: Buffer;
    code?: string;
    inviteId?: string;
    authorization?: string;
    callbackMode: 'https' | 'android';
};

export function createTvOAuthHandoff(now = Date.now) {
    const pending = new Map<string, Enrollment>();

    function find(state: unknown) {
        if (typeof state !== 'string' || !keyPattern.test(state)) return;
        const entry = pending.get(state);
        if (!entry || entry.expiresAt <= now()) {
            pending.delete(state);
            return;
        }
        return entry;
    }

    function owned(state: unknown, proof: unknown) {
        const entry = find(state);
        if (
            entry &&
            typeof proof === 'string' &&
            keyPattern.test(proof) &&
            timingSafeEqual(entry.proofHash, digest(proof))
        )
            return entry;
    }

    return {
        start(callbackMode: 'https' | 'android' = 'https') {
            for (const state of pending.keys()) find(state);
            if (pending.size >= capacity) return;
            const state = randomKey();
            const proof = randomKey();
            const expiresAt = now() + lifetimeMs;
            pending.set(state, {
                expiresAt,
                proofHash: digest(proof),
                callbackMode,
            });
            return { state, proof, expiresAt };
        },
        setAuthorization(state: string, authorization: string) {
            const entry = find(state);
            if (entry) entry.authorization = authorization;
        },
        request(state: unknown) {
            const entry = find(state);
            if (!entry?.authorization) return;
            return {
                authorize: entry.authorization,
                expiresAt: entry.expiresAt,
            };
        },
        cancel(state: string) {
            pending.delete(state);
        },
        clear() {
            pending.clear();
        },
        retract(inviteId: string) {
            for (const [state, entry] of pending)
                if (entry.inviteId === inviteId) pending.delete(state);
        },
        approve(state: unknown, issueInvite: () => string | undefined) {
            const entry = find(state);
            if (!entry) return 404;
            if (entry.inviteId) return 204;
            const inviteId = issueInvite();
            if (!inviteId) return 429;
            entry.inviteId = inviteId;
            return 204;
        },
        authorize(
            state: unknown,
            code: unknown,
            mode: 'https' | 'android' = 'https'
        ) {
            const entry = find(state);
            if (
                !entry ||
                entry.callbackMode !== mode ||
                (mode === 'android' && !entry.inviteId) ||
                entry.code ||
                typeof code !== 'string' ||
                !code.length ||
                code.length > maxTvOAuthCodeLength
            )
                return false;
            entry.code = code;
            return true;
        },
        owns(state: unknown, proof: unknown) {
            return !!owned(state, proof);
        },
        claim(state: unknown, proof: unknown) {
            const entry = owned(state, proof);
            if (!entry || typeof state !== 'string') return;
            if (!entry.code || !entry.inviteId)
                return { status: 'pending' } as const;
            pending.delete(state);
            return {
                status: 'authorized',
                code: entry.code,
                inviteId: entry.inviteId,
            } as const;
        },
    };
}
