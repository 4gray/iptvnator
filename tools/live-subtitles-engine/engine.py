#!/usr/bin/env python3
"""Live subtitles engine for IPTVnator: speech in, translated cues out.

The app sends the audio of what is playing over a WebSocket, as it is
buffered and ahead of the picture. This process cuts it into phrases,
recognizes and translates each one and answers with cues on the same media
timeline. Protocol: docs/architecture/live-subtitles.md.

    python engine.py                    # Apple Silicon: Whisper + TranslateGemma 12B
    python engine.py --translator 4b    # smaller translator, less memory
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import struct
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import websockets

from backends import CaptionsBackend, MlxBackend, SessionState
from phrases import SAMPLE_RATE, Phrase, PhraseCutter

PROTOCOL = 1
VAD_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
CACHE = Path(os.environ.get("IPTVNATOR_LIVE_SUBTITLES_CACHE", Path.home() / ".cache" / "iptvnator-live-subtitles"))
#: Phrases waiting for the models; beyond it the oldest are dropped, so a slow
#: machine falls behind by seconds instead of minutes.
MAX_WAITING = 12
#: One audio message may carry at most this much sound.
MAX_MESSAGE_SECONDS = 120

log = logging.getLogger("engine")


def vad_model(path: str | None) -> str:
    if path:
        return path
    target = CACHE / "silero_vad.onnx"
    if not target.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        log.info("downloading the voice activity model to %s", target)
        urllib.request.urlretrieve(VAD_URL, target)
    return str(target)


class Engine:
    def __init__(self, backend, vad: str, limit: float):
        self.backend = backend
        self.vad = vad
        self.limit = limit
        # The models are not safe to call from two threads; one worker serves all viewers in turn.
        self.worker = ThreadPoolExecutor(max_workers=1)

    async def serve(self, websocket) -> None:
        await send(websocket, {"type": "hello", "protocol": PROTOCOL, "engine": self.backend.name})
        try:
            start = json.loads(await asyncio.wait_for(websocket.recv(), timeout=30))
        except (asyncio.TimeoutError, websockets.ConnectionClosed, ValueError, TypeError):
            return
        problem = check_start(start)
        if problem:
            await send(websocket, {"type": "error", "code": problem})
            return
        state = SessionState(source=start["sourceLanguage"], target=start["targetLanguage"])
        cutter = PhraseCutter(self.vad, self.limit)
        waiting: asyncio.Queue[Phrase] = asyncio.Queue()
        await send(websocket, {"type": "ready", "engine": self.backend.name})
        log.info("viewer connected: %s to %s", state.source, state.target)
        translating = asyncio.create_task(self.translate(websocket, waiting, state))
        try:
            async for message in websocket:
                if isinstance(message, str) or len(message) < 10:
                    continue
                (media_time,) = struct.unpack_from("<d", message)
                pcm = np.frombuffer(message, dtype="<i2", offset=8)
                if not np.isfinite(media_time) or len(pcm) > MAX_MESSAGE_SECONDS * SAMPLE_RATE:
                    continue
                phrases, restarted = cutter.feed(media_time, pcm.astype(np.float32) / 32768)
                if restarted:
                    # A seek or a channel change: what was waiting is no longer on screen.
                    drain(waiting)
                    state.reset_context()
                for phrase in phrases:
                    while waiting.qsize() >= MAX_WAITING:
                        waiting.get_nowait()
                    waiting.put_nowait(phrase)
        except websockets.ConnectionClosed:
            pass
        finally:
            translating.cancel()
            log.info("viewer disconnected")

    async def translate(self, websocket, waiting: asyncio.Queue[Phrase], state: SessionState) -> None:
        loop = asyncio.get_running_loop()
        while True:
            phrase = await waiting.get()
            began = time.monotonic()
            try:
                result = await loop.run_in_executor(self.worker, self.backend.process, phrase.audio, state)
            except Exception:  # one bad phrase must not end the session
                log.exception("phrase failed")
                continue
            if result is None:
                continue
            log.debug("%.1f-%.1f s in %.2f s: %s", phrase.start, phrase.end, time.monotonic() - began, result.text)
            cue = {
                "type": "cue",
                "start": round(phrase.start, 3),
                "end": round(phrase.end, 3),
                "text": result.text,
                "sourceText": result.source_text,
                "language": result.language,
            }
            try:
                await send(websocket, cue)
            except websockets.ConnectionClosed:
                return


def check_start(start) -> str | None:
    if not isinstance(start, dict) or start.get("type") != "start":
        return "bad-start"
    if start.get("protocol") != PROTOCOL:
        return "protocol-mismatch"
    if start.get("sampleRate") != SAMPLE_RATE:
        return "bad-sample-rate"
    for key in ("sourceLanguage", "targetLanguage"):
        value = start.get(key)
        if not isinstance(value, str) or not 2 <= len(value) <= 16:
            return "bad-language"
    return None


def drain(queue: asyncio.Queue) -> None:
    while not queue.empty():
        queue.get_nowait()


async def send(websocket, message: dict) -> None:
    await websocket.send(json.dumps(message, ensure_ascii=False))


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1", help="address to listen on; 0.0.0.0 serves the whole network")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--backend", choices=["mlx", "captions"], default="mlx")
    parser.add_argument("--translator", choices=["12b", "4b"], default="12b", help="TranslateGemma size (mlx)")
    parser.add_argument("--asr-model", help="sherpa-onnx transducer model directory (captions)")
    parser.add_argument("--vad-model", help="silero_vad.onnx; downloaded on first use when omitted")
    parser.add_argument("--phrase-limit", type=float, default=8.0, help="longest phrase in seconds")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(message)s")
    logging.getLogger("websockets").setLevel(logging.WARNING)

    vad = vad_model(args.vad_model)
    log.info("loading the models, the first start downloads them")
    worker_engine: list[Engine] = []

    def build() -> None:
        if args.backend == "mlx":
            backend = MlxBackend(translator=args.translator)
        else:
            if not args.asr_model:
                parser.error("--backend captions needs --asr-model")
            backend = CaptionsBackend(args.asr_model)
        worker_engine.append(Engine(backend, vad, args.phrase_limit))

    # Load on the worker thread: the models stay with the thread that made them.
    loader = ThreadPoolExecutor(max_workers=1)
    await asyncio.get_running_loop().run_in_executor(loader, build)
    engine = worker_engine[0]
    engine.worker = loader
    async with websockets.serve(engine.serve, args.host, args.port, max_size=8 * 1024 * 1024):
        log.info("ready: %s on ws://%s:%d", engine.backend.name, args.host, args.port)
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
