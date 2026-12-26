"""Recognition and translation of one phrase.

`MlxBackend` is the measured stack for Apple Silicon: Whisper large-v3-turbo
and TranslateGemma on MLX. `CaptionsBackend` recognizes on the CPU and does
not translate; it exists to test the path on machines without an Apple GPU.
"""

from __future__ import annotations

import re
import zlib
from dataclasses import dataclass, field

import numpy as np

SAMPLE_RATE = 16000
#: Speech of one language needed before the spoken language is taken as known.
LOCK_AFTER_SECONDS = 6.0
#: Phrases in a row that sound like another language before the lock moves.
RELOCK_AFTER_PHRASES = 4


@dataclass
class SessionState:
    """What one playback remembers between its phrases."""

    source: str  # 'auto' or a language code
    target: str
    locked: str | None = None
    votes: dict[str, float] = field(default_factory=dict)
    foreign_run: list[str] = field(default_factory=list)
    context: list[tuple[str, str]] = field(default_factory=list)
    #: Counts seeks and channel changes; work begun before one is dropped.
    run: int = 0
    #: The voice-over speaks with the higher voice of its language.
    high_voice: bool = False

    def reset_context(self) -> None:
        self.context.clear()


@dataclass
class Result:
    text: str
    source_text: str
    language: str


def primary(code: str) -> str:
    return code.lower().split("-")[0].split("_")[0]


def is_junk(text: str, no_speech: float = 0.0, logprob: float = 0.0) -> bool:
    """Silence read as words, a phrase repeated in a loop, or nothing at all."""
    raw = text.encode()
    looped = len(raw) > 0 and len(raw) / len(zlib.compress(raw)) > 2.4
    return (no_speech > 0.6 and logprob < -1) or looped or len(re.sub(r"\W", "", text)) < 2


class MlxBackend:
    def __init__(self, translator: str = "12b", whisper: str = "mlx-community/whisper-large-v3-turbo"):
        import mlx.core as mx
        from mlx_lm import load
        from mlx_whisper.transcribe import ModelHolder

        self._mx = mx
        self._whisper = ModelHolder.get_model(whisper, mx.float16)
        repo = f"mlx-community/translategemma-{translator}-it-4bit"
        self._gemma, self._tokenizer = load(repo)
        self._tokenizer.add_eos_token("<end_of_turn>")
        self.name = f"Whisper large-v3-turbo + TranslateGemma {translator.upper()} (MLX)"
        # First use compiles the graphs; do it before the first viewer waits.
        state = SessionState(source="en", target="de")
        self._recognize(np.zeros(SAMPLE_RATE, np.float32), state)
        self._translate("Good evening.", "en", state)

    def process(self, audio: np.ndarray, state: SessionState) -> Result | None:
        heard = self._recognize(audio, state)
        if heard is None:
            return None
        text, language = heard
        if primary(language) == primary(state.target):
            return Result(text=text, source_text=text, language=language)
        translated = self._translate(text, language, state)
        state.context.append((text, translated))
        del state.context[:-2]
        return Result(text=translated, source_text=text, language=language)

    def _recognize(self, audio: np.ndarray, state: SessionState) -> tuple[str, str] | None:
        """One encoder pass serves both language detection and decoding."""
        from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
        from mlx_whisper.decoding import DecodingOptions, decode, detect_language

        model = self._whisper
        mel = pad_or_trim(log_mel_spectrogram(audio, n_mels=model.dims.n_mels, padding=N_SAMPLES), N_FRAMES, axis=-2)
        features = model.encoder(mel.astype(self._mx.float16)[None])[0]
        _, probabilities = detect_language(model, features)
        top = max(probabilities, key=probabilities.get)
        language = choose_language(state, top, float(probabilities[top]), len(audio) / SAMPLE_RATE)
        if language is None:
            return None
        result = decode(model, features, DecodingOptions(language=language, temperature=0.0, without_timestamps=True))
        text = result.text.strip()
        if is_junk(text, result.no_speech_prob, result.avg_logprob):
            return None
        return text, language

    def _translate(self, text: str, language: str, state: SessionState) -> str:
        from mlx_lm import generate

        def user(source: str) -> dict:
            part = {"type": "text", "source_lang_code": language, "target_lang_code": state.target, "text": source}
            return {"role": "user", "content": [part]}

        # The two phrases before this one, with their translations, as context.
        messages = [m for src, out in state.context[-2:] for m in (user(src), {"role": "assistant", "content": out})]
        messages.append(user(text))
        prompt = self._tokenizer.apply_chat_template(messages, add_generation_prompt=True)
        return " ".join(generate(self._gemma, self._tokenizer, prompt=prompt, max_tokens=200).split())


def choose_language(state: SessionState, top: str, confidence: float, seconds: float) -> str | None:
    """The language to decode this phrase in, or None to skip the phrase.

    A fixed language, or one the stream has settled on, is kept. A phrase
    that clearly sounds like another language (a quote, a song, a clip) is
    skipped instead of being decoded into nonsense: the other language wins
    with 80% or more on at least one second of sound.
    """
    known = state.locked or (None if state.source == "auto" else state.source)
    if known is None:
        state.votes[top] = state.votes.get(top, 0.0) + seconds * confidence
        leader = max(state.votes, key=state.votes.get)
        if state.votes[leader] >= LOCK_AFTER_SECONDS:
            state.locked = leader
        return top if confidence >= 0.5 else leader
    if top == known or confidence < 0.8 or seconds < 1.0:
        state.foreign_run.clear()
        return known
    state.foreign_run.append(top)
    if state.source == "auto" and state.foreign_run[-RELOCK_AFTER_PHRASES:] == [top] * RELOCK_AFTER_PHRASES:
        # The programme changed language for good.
        state.locked = top
        state.foreign_run.clear()
        state.reset_context()
        return top
    return None


class CaptionsBackend:
    """Recognition only, on the CPU, with a sherpa-onnx transducer model directory."""

    def __init__(self, model_dir: str, threads: int = 4):
        import sherpa_onnx

        self._recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=f"{model_dir}/encoder.int8.onnx",
            decoder=f"{model_dir}/decoder.int8.onnx",
            joiner=f"{model_dir}/joiner.int8.onnx",
            tokens=f"{model_dir}/tokens.txt",
            model_type="nemo_transducer",
            num_threads=threads,
        )
        self.name = "Captions without translation (sherpa-onnx)"

    def process(self, audio: np.ndarray, state: SessionState) -> Result | None:
        stream = self._recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, audio)
        self._recognizer.decode_stream(stream)
        text = stream.result.text.strip()
        if is_junk(text):
            return None
        return Result(text=text, source_text=text, language=state.source)
