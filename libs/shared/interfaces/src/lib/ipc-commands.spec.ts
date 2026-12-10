import * as commands from './ipc-commands';

describe('IPC command names', () => {
    const names = Object.entries(commands).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
    );

    it('gives every channel its own name', () => {
        // Two constants sharing a name would route one request to the other
        // constant's handler, or fail the second `ipcMain.handle`.
        const owners = new Map<string, string[]>();
        for (const [constant, name] of names) {
            owners.set(name, [...(owners.get(name) ?? []), constant]);
        }
        expect(
            [...owners.values()].filter((constants) => constants.length > 1)
        ).toEqual([]);
    });

    it('leaves no channel unnamed', () => {
        expect(names.length).toBeGreaterThan(0);
        expect(names.filter(([, name]) => !name.trim())).toEqual([]);
    });
});
