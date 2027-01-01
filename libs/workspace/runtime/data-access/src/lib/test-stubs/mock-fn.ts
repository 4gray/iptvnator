// These fixtures are imported by both the web Jest suite and Vitest projects.
// Use the active runner's own mocks so its reset and restore hooks still work.
type Runner = typeof globalThis extends { jest: infer Jest }
    ? Jest
    : typeof import('vitest').vi;
declare const vi: Runner;
declare const jest: Runner;

export const mockFn = typeof vi === 'undefined' ? jest.fn : vi.fn;
