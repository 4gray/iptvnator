import { webcrypto } from 'node:crypto';
import { signal } from '@angular/core';
import {
    applyParentalLockPinRead,
    storeParentalLockPin,
} from './parental-lock-pin-read';

beforeAll(() => {
    if (!globalThis.crypto?.subtle)
        Object.defineProperty(globalThis, 'crypto', {
            configurable: true,
            value: webcrypto,
        });
});

function signals() {
    return {
        pinHash: signal<string | null>(null),
        pinUnreadable: signal(false),
    };
}

describe('applyParentalLockPinRead', () => {
    it('publishes a stored hash and clears the unreadable flag', () => {
        const { pinHash, pinUnreadable } = signals();
        pinUnreadable.set(true);
        applyParentalLockPinRead({ hash: 'abc' }, pinHash, pinUnreadable);
        expect(pinHash()).toBe('abc');
        expect(pinUnreadable()).toBe(false);
    });

    it('treats an absent PIN as readable', () => {
        const { pinHash, pinUnreadable } = signals();
        applyParentalLockPinRead({ hash: null }, pinHash, pinUnreadable);
        expect(pinHash()).toBeNull();
        expect(pinUnreadable()).toBe(false);
    });

    it('marks a failed read unreadable and keeps the old hash', () => {
        const { pinHash, pinUnreadable } = signals();
        pinHash.set('old');
        const error = jest.spyOn(console, 'error').mockImplementation();
        applyParentalLockPinRead(null, pinHash, pinUnreadable);
        expect(pinUnreadable()).toBe(true);
        expect(pinHash()).toBe('old');
        expect(error).toHaveBeenCalledWith(
            '[Parental lock]',
            'The parental lock PIN could not be read.'
        );
        error.mockRestore();
    });
});

describe('storeParentalLockPin', () => {
    it('writes the hash, publishes it and returns true', async () => {
        const { pinHash, pinUnreadable } = signals();
        pinUnreadable.set(true);
        const writePinHash = jest.fn(async () => true);
        expect(
            await storeParentalLockPin(
                { writePinHash },
                '1234',
                pinHash,
                pinUnreadable
            )
        ).toBe(true);
        const hash = (writePinHash.mock.calls[0] as unknown[])[0];
        expect(typeof hash).toBe('string');
        expect(pinHash()).toBe(hash);
        expect(pinUnreadable()).toBe(false);
    });

    it('returns false and publishes nothing when the write is refused', async () => {
        const { pinHash, pinUnreadable } = signals();
        const writePinHash = jest.fn(async () => false);
        expect(
            await storeParentalLockPin(
                { writePinHash },
                '1234',
                pinHash,
                pinUnreadable
            )
        ).toBe(false);
        expect(pinHash()).toBeNull();
    });

    it('returns false when the write throws', async () => {
        const { pinHash, pinUnreadable } = signals();
        const error = jest.spyOn(console, 'error').mockImplementation();
        const writePinHash = jest.fn(async () => {
            throw new Error('disk full');
        });
        expect(
            await storeParentalLockPin(
                { writePinHash },
                '1234',
                pinHash,
                pinUnreadable
            )
        ).toBe(false);
        expect(pinHash()).toBeNull();
        expect(error).toHaveBeenCalled();
        error.mockRestore();
    });
});
