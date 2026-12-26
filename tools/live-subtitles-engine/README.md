# Live subtitles engine

The engine behind the "Live subtitles with translation" lab of IPTVnator. The
app sends it the audio of what is playing; it answers with translated
subtitle lines. It runs on your own computer and sends nothing anywhere.
How the app uses it and the protocol:
[docs/architecture/live-subtitles.md](../../docs/architecture/live-subtitles.md).

## What you need

- A Mac with Apple Silicon. 24 GB of memory or more is a sensible minimum for
  the default models; the smaller translator needs less.
- Python 3.11 or newer.
- About 8 GB of disk space. The models are downloaded on first start.

## Start

```bash
cd tools/live-subtitles-engine
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python engine.py
```

The first start downloads the models and takes a while. When the line
`ready: … on ws://127.0.0.1:8765` appears, the engine is ready. Leave the
window open while you watch.

In the app: Settings → Labs → turn on "Live subtitles with translation", open
its options and check that the status says "Connected". Then play something
in Video.js, HTML5 or ArtPlayer and choose "Live translation" in the player's
subtitle list.

## Options

| Option                                 | Default     | Meaning                                                                                              |
| -------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------- |
| `--translator 12b` or `4b`             | `12b`       | TranslateGemma size. `4b` uses less memory and translates worse.                                     |
| `--port`                               | `8765`      | Port to listen on. Change the engine address in the app to match.                                    |
| `--host`                               | `127.0.0.1` | `0.0.0.0` serves other devices at home. There is no password, so use it only on a network you trust. |
| `--phrase-limit`                       | `8`         | Longest phrase in seconds before a forced cut.                                                       |
| `--vad-model`                          | downloaded  | Path to `silero_vad.onnx`, to skip the download.                                                     |
| `--backend captions --asr-model <dir>` |             | Recognition without translation on any CPU, with a sherpa-onnx transducer model. Meant for tests.    |
| `--no-voice`                           | off         | Never speak the lines, whatever the app asks for.                                                    |
| `--verbose`                            | off         | Print every phrase with its timing. Off by default so that nothing you watch ends up in a log.       |

Models are cached where Hugging Face keeps them (`HF_HOME`); the phrase
detector and the voices go to `~/.cache/iptvnator-live-subtitles`
(`IPTVNATOR_LIVE_SUBTITLES_CACHE`).

## Voice-over

With "Speak the translation" on in the lab's options, the engine also speaks
each translated line and the app plays it over the lowered programme. The
voice for the subtitle language (about 60 to 80 MB) is downloaded the first
time it is needed. Languages with a voice are listed in `VOICES` in
`voice.py`; where there are two, the lower or the higher one is picked from
the pitch of the speaker. It runs on the CPU and needs no extra packages.

## Models

- Speech recognition: `mlx-community/whisper-large-v3-turbo`.
- Translation: `mlx-community/translategemma-12b-it-4bit` (or `4b`).
  The model has its own terms of use; they are linked on its model page.
- Phrase detection: Silero VAD through sherpa-onnx.
- Voices: Piper voices as packaged by the sherpa-onnx project. Every voice
  has its own licence in its model card, and some allow non-commercial use
  only.
