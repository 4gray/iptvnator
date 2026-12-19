import * as commands from './ipc-commands';

describe('IPC command names', () => {
    const names = Object.entries(commands).flatMap(
        ([constant, name]): [string, string][] =>
            typeof name === 'string' ? [[constant, name]] : []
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
