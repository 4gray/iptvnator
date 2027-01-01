# Synthetic playback fixtures

`live.mpegts` is six seconds of generated color-pattern video and a sine wave,
H.264 baseline + AAC, used by the local Xtream live-format regression account.
No real provider media or credentials are included.

Regenerate from the repository root with FFmpeg:

```sh
ffmpeg -f lavfi -i testsrc2=size=160x90:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 6 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 25 -c:a aac -b:a 48k -f mpegts apps/xtream-mock-server/src/fixtures/live.mpegts
```

`live.mp4` is the same six seconds as a progressive MP4 (moov first), served
by the engine-sniff channels that declare or serve MP4 (#2429):

```sh
ffmpeg -f lavfi -i testsrc2=size=160x90:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 6 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 25 -c:a aac -b:a 48k -movflags +faststart -fflags +bitexact -map_metadata -1 apps/xtream-mock-server/src/fixtures/live.mp4
```

`hevc.mpegts` is the same six seconds as HEVC + AAC. The web E2E test of the
Video.js switch to hls.js (#2601) serves it as an HLS segment:

```sh
ffmpeg -f lavfi -i testsrc2=size=160x90:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 6 -c:v libx265 -preset ultrafast -x265-params keyint=25:log-level=none:info=0 -pix_fmt yuv420p -c:a aac -b:a 48k -f mpegts apps/xtream-mock-server/src/fixtures/hevc.mpegts
```

`episode.mkv` is sixty seconds of the same pattern, H.264 only, keyframes every
second, played by the `streamdrop` account's episodes:

```sh
ffmpeg -f lavfi -i testsrc2=size=160x90:rate=10 -t 60 -c:v libx264 -preset veryslow -crf 40 -pix_fmt yuv420p -g 10 -fflags +bitexact -flags:v +bitexact -map_metadata -1 apps/xtream-mock-server/src/fixtures/episode.mkv
```

The mock returns `live.mpegts` only for synthetic live-format account media
and the `/engine-sniff/` channels;
manifest and denied-segment routes return controlled 200/403 responses. Web and
Electron E2E tests check advancing playback, not HTTP status alone.
