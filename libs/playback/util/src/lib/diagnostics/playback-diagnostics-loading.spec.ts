const loadHls = jest.fn(() => ({}));
jest.unstable_mockModule('hls.js', loadHls);

it('loads shared playback utilities without loading the HLS engine', async () => {
    const playbackUtils = await import('../../index');

    expect(playbackUtils.classifyNativePlaybackIssue).toBeDefined();
    expect(loadHls).not.toHaveBeenCalled();
});
