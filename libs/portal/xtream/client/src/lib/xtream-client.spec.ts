import { XtreamAccountError, XtreamClient } from './xtream-client';

const connection = {
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
const answering = (user_info: Record<string, unknown>) =>
    new XtreamClient(connection, async () => ({ user_info }));
const account = (user_info: Record<string, unknown>) =>
    answering(user_info).account(new AbortController().signal);

describe('XtreamClient.account', () => {
    it.each([
        ['a stated expiry', { auth: 1, status: 'Expired' }, 'expired'],
        ['a disabled account', { auth: 1, status: 'Disabled' }, 'disabled'],
        ['any other stated state', { auth: '1', status: 'Banned' }, 'disabled'],
        ['auth 0 alone', { auth: 0 }, 'rejected'],
        [
            'auth 0 beside an active state',
            { auth: 0, status: 'Active' },
            'rejected',
        ],
        // A stated state wins over the auth 0 some panels add to it.
        [
            'auth 0 beside a stated expiry',
            { auth: '0', status: 'Expired' },
            'expired',
        ],
        [
            'auth 0 beside a disabled state',
            { auth: 0, status: 'Disabled' },
            'disabled',
        ],
    ] as const)(
        'names why an answering account cannot stream: %s',
        async (_case, userInfo, reason) => {
            await expect(account(userInfo)).rejects.toMatchObject({
                name: 'XtreamAccountError',
                reason,
                message: new XtreamAccountError(reason).message,
            });
        }
    );

    it('accepts an active account whose expiry date is in the past', async () => {
        await expect(
            account({ auth: 1, status: 'Active', exp_date: '1577836800' })
        ).resolves.toBeDefined();
    });

    it('does not blame the account for account information it cannot read', async () => {
        const error = await account({}).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(XtreamAccountError);
    });

    it('accepts an active account and keeps the stream formats it allows', async () => {
        const tomorrow = String(Math.floor(Date.now() / 1000) + 86400);
        const client = answering({
            auth: 1,
            status: 'Active',
            exp_date: tomorrow,
            allowed_output_formats: ['m3u8', 'ts'],
        });
        await expect(
            client.account(new AbortController().signal)
        ).resolves.toMatchObject({ user_info: { status: 'Active' } });
        expect(client.formats).toEqual(['m3u8', 'ts']);
    });
});
