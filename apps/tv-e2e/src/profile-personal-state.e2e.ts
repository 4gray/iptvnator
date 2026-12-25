import { expect, test } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { build } from 'esbuild';
import type { UserDataStorage as StorageClass } from '@iptvnator/tv/data-access';
import type {
    initialData as createInitialData,
    Media,
    Progress,
} from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';

test('overlapping named-profile writes preserve favorites and progress in real IndexedDB', async ({
    page,
}) => {
    // Bundle the actual adapter for a blank origin, without the app or fake IDB.
    const bundle = await build({
        stdin: {
            contents: `import { UserDataStorage } from '@iptvnator/tv/data-access';
                import { initialData } from '@iptvnator/tv/util';
                window.profileStorageTest = { UserDataStorage, initialData };`,
            resolveDir: workspaceRoot,
            loader: 'ts',
        },
        absWorkingDir: workspaceRoot,
        tsconfig: 'tsconfig.base.json',
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
    });
    await page.route('https://profile-storage.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    );
    await page.goto('https://profile-storage.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    const snapshots = await page.evaluate(async () => {
        const { UserDataStorage, initialData } = (
            window as unknown as {
                profileStorageTest: {
                    UserDataStorage: typeof StorageClass;
                    initialData: typeof createInitialData;
                };
            }
        ).profileStorageTest;
        const library = {
            url: 'https://library.test/api',
            instanceId: 'inst-1',
        };
        const id = '11111111-2222-4333-8444-555555555555';
        const profile: ServerProfile = {
            id,
            scope: `profile:${id}`,
            name: 'Robin',
            colour: '#123456',
            hasPin: false,
            kids: false,
            sortOrder: 1,
        };
        const favorite: Media = {
            id: 'movie-1',
            sourceId: 'source-1',
            providerId: '1',
            kind: 'movie',
            title: 'Synthetic Favorite',
            raw: {},
        };
        const progress: Progress = {
            item: {
                ...favorite,
                id: 'movie-2',
                providerId: '2',
                title: 'Synthetic Progress',
            },
            seconds: 12,
            duration: 50,
            updated: 1,
        };
        const defaultItem = {
            ...favorite,
            id: 'movie-3',
            providerId: '3',
            title: 'Default Favorite',
        };
        const defaultProgress = { ...progress, item: defaultItem, seconds: 23 };
        const first = new UserDataStorage();
        const second = new UserDataStorage();
        await Promise.all([first.open(), second.open()]);
        await first.write({
            ...initialData(),
            favorites: [defaultItem],
            history: [defaultProgress],
            positions: { [defaultItem.id]: defaultProgress },
        });
        const before = await first.read();
        const empty = await first.readProfileState(library, profile);
        // Start both requests before either commits. Separate IDB connections
        // prevent a per-instance JavaScript queue from hiding lost updates.
        const favoriteWrite = first.updateProfileState(
            library,
            profile,
            (state) => ({
                ...state,
                favorites: [favorite],
            })
        );
        const progressWrite = second.updateProfileState(
            library,
            profile,
            (state) => ({
                ...state,
                history: [progress],
                positions: { [progress.item.id]: progress },
            })
        );
        await Promise.all([favoriteWrite, progressWrite]);
        first.close();
        second.close();
        const reopened = new UserDataStorage();
        const named = await reopened.readProfileState(library, profile);
        const after = await reopened.read();
        reopened.close();
        return { before, empty, named, after, favorite, progress };
    });
    expect(snapshots.empty.favorites).toEqual([]);
    expect(snapshots.empty.history).toEqual([]);
    expect(snapshots.empty.positions).toEqual({});
    expect(snapshots.named.favorites).toEqual([snapshots.favorite]);
    expect(snapshots.named.history).toEqual([snapshots.progress]);
    expect(snapshots.named.positions).toEqual({
        [snapshots.progress.item.id]: snapshots.progress,
    });
    expect(snapshots.after).toEqual(snapshots.before);
});
