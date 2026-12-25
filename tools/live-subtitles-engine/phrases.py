"""Cuts a live 16 kHz stream into phrases: voice activity detection plus a forced cut.

A phrase ends at a pause. Speech that runs on without one is cut at its
quietest point between two thirds and the whole of the limit, so that no
phrase is longer than the limit and the delay to the picture stays bounded.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import sherpa_onnx

SAMPLE_RATE = 16000
#: Silence that ends a phrase, in seconds.
PAUSE = 0.3
#: Sound kept in front of and after what the detector marks as speech. Without
#: the lead the recognizer loses the first word.
LEAD = 0.3
TAIL = 0.1
#: A step in the incoming media time larger than this starts a new run.
GAP = 0.3
#: Shorter pieces are not worth recognizing.
MIN_PHRASE = 0.25


@dataclass
class Phrase:
    """A piece of speech with its place on the media timeline, in seconds."""

    start: float
    end: float
    audio: np.ndarray
    forced: bool = False


class PhraseCutter:
    def __init__(self, vad_model: str, limit: float = 8.0):
        config = sherpa_onnx.VadModelConfig()
        config.silero_vad.model = vad_model
        config.silero_vad.min_silence_duration = PAUSE
        config.silero_vad.min_speech_duration = 0.25
        # The detector's own limit lets pieces through that are far longer;
        # the forced cut below is what bounds a phrase.
        config.silero_vad.max_speech_duration = 1000
        config.sample_rate = SAMPLE_RATE
        self._config = config
        self._window = config.silero_vad.window_size
        self._limit = int(limit * SAMPLE_RATE)
        self._vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=120)
        self._reset(None)

    def _reset(self, origin: float | None) -> None:
        self._vad.reset()
        self._origin = origin  # media time of sample 0 of this run
        self._total = 0  # samples received in this run
        self._fed = 0  # samples handed to the detector
        self._buffer = np.zeros(0, np.float32)
        self._buffer_start = 0  # index of _buffer[0] in this run
        self._previous_end = 0  # end of the last phrase given out
        self._open_from: int | None = None  # start of speech not given out yet

    def feed(self, media_time: float, samples: np.ndarray) -> tuple[list[Phrase], bool]:
        """Adds audio. Returns the finished phrases and whether a new run began."""
        phrases: list[Phrase] = []
        restarted = False
        expected = None if self._origin is None else self._origin + self._total / SAMPLE_RATE
        if expected is None or abs(media_time - expected) > GAP:
            if expected is not None:
                phrases += self.flush()
                restarted = True
            self._reset(media_time)
        self._buffer = np.concatenate([self._buffer, samples.astype(np.float32, copy=False)])
        self._total += len(samples)

        while self._fed + self._window <= self._total:
            offset = self._fed - self._buffer_start
            self._vad.accept_waveform(self._buffer[offset : offset + self._window])
            self._fed += self._window
            phrases += self._collect()
        self._trim()
        return phrases, restarted

    def flush(self) -> list[Phrase]:
        """Gives out speech that is still open, e.g. at the end of the stream."""
        if self._origin is None:
            return []
        self._vad.flush()
        phrases = self._collect()
        self._open_from = None
        return phrases

    def _collect(self) -> list[Phrase]:
        phrases: list[Phrase] = []
        while not self._vad.empty():
            segment = self._vad.front
            start = segment.start
            end = min(self._total, start + len(segment.samples) + int(TAIL * SAMPLE_RATE))
            self._vad.pop()
            if self._open_from is not None and self._open_from > start:
                start = self._open_from  # the front of this speech was cut off earlier
            else:
                start = max(self._previous_end, start - int(LEAD * SAMPLE_RATE))
            self._open_from = None
            phrases += self._cut(start, end, final=True)
        if self._vad.is_speech_detected():
            if self._open_from is None:
                begun = self._vad.current_segment.start
                self._open_from = max(self._previous_end, begun - int(LEAD * SAMPLE_RATE))
            if self._fed - self._open_from > self._limit:
                phrases += self._cut(self._open_from, self._fed, final=False)
        return phrases

    def _cut(self, start: int, end: int, final: bool) -> list[Phrase]:
        """Splits [start, end) so that no piece exceeds the limit."""
        phrases: list[Phrase] = []
        window = int(0.15 * SAMPLE_RATE)
        while end - start > self._limit:
            low = start + self._limit * 2 // 3
            piece = self._slice(low, start + self._limit) ** 2
            quietest = int(np.argmin(np.convolve(piece, np.ones(window) / window, "valid")))
            cut = low + quietest + window // 2
            phrases.append(self._phrase(start, cut, forced=True))
            start = cut
        if final:
            if end - start >= int(MIN_PHRASE * SAMPLE_RATE):
                phrases.append(self._phrase(start, end, forced=False))
            self._previous_end = max(self._previous_end, end)
        else:
            self._open_from = start
            self._previous_end = max(self._previous_end, start)
        return phrases

    def _slice(self, start: int, end: int) -> np.ndarray:
        start = max(start, self._buffer_start)
        return self._buffer[start - self._buffer_start : end - self._buffer_start]

    def _phrase(self, start: int, end: int, forced: bool) -> Phrase:
        assert self._origin is not None
        return Phrase(
            start=self._origin + start / SAMPLE_RATE,
            end=self._origin + end / SAMPLE_RATE,
            audio=self._slice(start, end).copy(),
            forced=forced,
        )

    def _trim(self) -> None:
        """Drops audio no phrase can still need: everything before open speech, or the last seconds."""
        keep_from = self._open_from if self._open_from is not None else self._fed - 3 * SAMPLE_RATE
        keep_from = max(self._buffer_start, min(keep_from, self._fed))
        if keep_from - self._buffer_start > 5 * SAMPLE_RATE:
            self._buffer = self._buffer[keep_from - self._buffer_start :]
            self._buffer_start = keep_from
