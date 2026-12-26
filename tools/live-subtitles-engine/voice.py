"""The voice-over: a translated line spoken aloud.

Piper voices through sherpa-onnx, on the CPU, so the voice does not compete
with recognition and translation for the GPU. A language has a lower and,
where one exists, a higher voice; the pitch of the phrase that was heard
picks between them. Voices are fetched on first use of their language.
"""

from __future__ import annotations

import logging
import shutil
import tarfile
import threading
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from backends import primary

SAMPLE_RATE = 16000
VOICE_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-{name}.tar.bz2"
#: Language → (lower voice, higher voice). Each voice has its own licence,
#: see the MODEL_CARD inside its folder.
VOICES: dict[str, tuple[str, str | None]] = {
    "ar": ("ar_JO-kareem-medium", None),
    "cs": ("cs_CZ-jirka-medium", None),
    "da": ("da_DK-talesyntese-medium", None),
    "de": ("de_DE-thorsten-medium", "de_DE-kerstin-low"),
    "el": ("el_GR-rapunzelina-low", None),
    "en": ("en_US-ryan-medium", "en_US-amy-medium"),
    "es": ("es_ES-davefx-medium", None),
    "fi": ("fi_FI-harri-medium", None),
    "fr": ("fr_FR-tom-medium", "fr_FR-siwis-medium"),
    "hi": ("hi_IN-pratham-medium", "hi_IN-priyamvada-medium"),
    "hu": ("hu_HU-imre-medium", "hu_HU-anna-medium"),
    "id": ("id_ID-news_tts-medium", None),
    "it": ("it_IT-riccardo-x_low", "it_IT-paola-medium"),
    "nl": ("nl_NL-ronnie-medium", "nl_BE-nathalie-medium"),
    "no": ("no_NO-talesyntese-medium", None),
    "pl": ("pl_PL-darkman-medium", "pl_PL-gosia-medium"),
    "pt": ("pt_BR-faber-medium", None),
    "ro": ("ro_RO-mihai-medium", None),
    "ru": ("ru_RU-denis-medium", "ru_RU-irina-medium"),
    "sk": ("sk_SK-lili-medium", None),
    "sr": ("sr_RS-serbski_institut-medium", None),
    "sv": ("sv_SE-nst-medium", None),
    "tr": ("tr_TR-dfki-medium", None),
    "uk": ("uk_UA-ukrainian_tts-medium", None),
    "vi": ("vi_VN-vais1000-medium", None),
    "zh": ("zh_CN-huayan-medium", None),
}
#: A phrase whose voice is pitched above this gets the higher voice.
PITCH_SPLIT_HZ = 175.0
#: Voiced frames needed before the pitch of a phrase counts.
MIN_VOICED_FRAMES = 6
#: A line longer than its phrase is spoken faster, up to this.
FASTEST = 1.4
#: Longer than its phrase by less than this is left alone.
TOLERANCE = 1.1
PEAK = 0.85

log = logging.getLogger("engine.voice")


@dataclass
class Clip:
    """A spoken line: 16-bit mono PCM."""

    pcm: np.ndarray
    sample_rate: int
    voice: str


def pitch(audio: np.ndarray) -> float | None:
    """Median pitch of the voiced part of a 16 kHz phrase, in Hz."""
    found = []
    window = np.hanning(1024).astype(np.float32)
    low, high = SAMPLE_RATE // 350, SAMPLE_RATE // 70
    for index in range(0, len(audio) - 1024, 512):
        frame = audio[index : index + 1024] * window
        if np.sqrt(np.mean(frame**2)) < 0.02:
            continue
        correlation = np.correlate(frame, frame, "full")[1023:]
        lag = low + int(np.argmax(correlation[low:high]))
        if correlation[lag] > 0.4 * correlation[0]:
            found.append(SAMPLE_RATE / lag)
    return float(np.median(found)) if len(found) >= MIN_VOICED_FRAMES else None


def trim(samples: np.ndarray, rate: int) -> np.ndarray:
    """Cuts the silence around a spoken line, leaving a short tail."""
    loud = np.nonzero(np.abs(samples) > 0.01)[0]
    if len(loud) == 0:
        return samples[:0]
    return samples[max(0, loud[0] - rate // 50) : loud[-1] + rate // 12]


class Voices:
    def __init__(self, cache: Path, threads: int = 2):
        self._cache = cache / "voices"
        self._threads = threads
        self._loaded: dict[str, object] = {}
        self._missing: set[str] = set()
        self._lock = threading.Lock()

    @staticmethod
    def speaks(language: str) -> bool:
        return primary(language) in VOICES

    def prepare(self, language: str) -> None:
        """Fetches and loads the voices of a language before its first line."""
        for name in VOICES.get(primary(language), ()):
            if name:
                self._voice(name)

    def speak(self, text: str, language: str, heard: np.ndarray, state) -> Clip | None:
        """`text` in the voice that suits the phrase `heard`, fitted to its length."""
        lower, higher = VOICES.get(primary(language), (None, None))
        if lower is None:
            return None
        measured = pitch(heard)
        if measured is not None:
            state.high_voice = measured > PITCH_SPLIT_HZ
        name = higher if higher and state.high_voice else lower
        voice = self._voice(name) or self._voice(lower)
        if voice is None:
            return None
        room = max(1.0, len(heard) / SAMPLE_RATE)
        samples, rate = self._generate(voice, text, 1.0)
        seconds = len(samples) / rate
        if seconds > room * TOLERANCE:
            samples, rate = self._generate(voice, text, min(FASTEST, seconds / room))
        if len(samples) == 0:
            return None
        samples = samples / max(1e-6, float(np.abs(samples).max())) * PEAK
        return Clip(pcm=(samples * 32767).astype("<i2"), sample_rate=rate, voice=name)

    @staticmethod
    def _generate(voice, text: str, speed: float) -> tuple[np.ndarray, int]:
        spoken = voice.generate(text, sid=0, speed=speed)
        return trim(np.asarray(spoken.samples, dtype=np.float32), spoken.sample_rate), spoken.sample_rate

    def _voice(self, name: str):
        with self._lock:
            if name in self._loaded or name in self._missing:
                return self._loaded.get(name)
            try:
                self._loaded[name] = self._load(name)
            except Exception:  # no network, a broken download: lines stay silent
                log.exception("voice %s is not available", name)
                self._missing.add(name)
            return self._loaded.get(name)

    def _load(self, name: str):
        import sherpa_onnx

        folder = self._cache / f"vits-piper-{name}"
        if not (folder / "tokens.txt").exists():
            self._fetch(name)
        vits = sherpa_onnx.OfflineTtsVitsModelConfig(
            model=str(folder / f"{name}.onnx"),
            tokens=str(folder / "tokens.txt"),
            data_dir=str(folder / "espeak-ng-data"),
        )
        model = sherpa_onnx.OfflineTtsModelConfig(vits=vits, num_threads=self._threads, provider="cpu")
        voice = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=model, max_num_sentences=1))
        voice.generate("a", sid=0, speed=1.0)  # the first call is the slow one
        return voice

    def _fetch(self, name: str) -> None:
        self._cache.mkdir(parents=True, exist_ok=True)
        archive = self._cache / f"{name}.tar.bz2"
        unpacked = self._cache / f"{name}.unpacking"
        log.info("downloading the voice %s", name)
        urllib.request.urlretrieve(VOICE_URL.format(name=name), archive)
        shutil.rmtree(unpacked, ignore_errors=True)
        with tarfile.open(archive) as tar:
            tar.extractall(unpacked, filter="data")
        archive.unlink()
        target = self._cache / f"vits-piper-{name}"
        shutil.rmtree(target, ignore_errors=True)
        (unpacked / f"vits-piper-{name}").rename(target)
        shutil.rmtree(unpacked, ignore_errors=True)
