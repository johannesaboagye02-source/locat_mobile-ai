import unittest
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np

from speech import KasaASREngine, KasaTTSEngine


class SpeechEngineTests(unittest.TestCase):
    def test_asr_normalization_boosts_quiet_speech_and_keeps_context(self) -> None:
        engine = KasaASREngine()
        waveform = np.zeros(16000, dtype=np.float32)
        waveform[8000:9000] = 0.006

        normalized = engine._normalize_and_trim(waveform)

        self.assertEqual(len(normalized), 10599)
        self.assertGreater(float(np.max(np.abs(normalized))), 0.1)

    def test_asr_normalization_does_not_amplify_silence(self) -> None:
        engine = KasaASREngine()
        waveform = np.zeros(16000, dtype=np.float32)

        normalized = engine._normalize_and_trim(waveform)

        np.testing.assert_array_equal(normalized, waveform)

    def test_asr_uses_english_whisper_and_joins_segments(self) -> None:
        engine = KasaASREngine()
        engine._model = Mock()
        engine._model.transcribe.return_value = (
            iter(
                [
                    SimpleNamespace(text=" Take me "),
                    SimpleNamespace(text=" to market "),
                    SimpleNamespace(text=" "),
                ]
            ),
            None,
        )
        engine._to_16k_mono = Mock(
            return_value=np.full(16000, 0.1, dtype=np.float32)
        )

        transcript = engine.transcribe(b"audio", "turn.webm", language="en-GH")

        self.assertEqual(transcript, "Take me to market")
        self.assertEqual(engine._model.transcribe.call_args.kwargs["language"], "en")
        self.assertEqual(engine._model.transcribe.call_args.kwargs["beam_size"], 5)
        self.assertFalse(engine._model.transcribe.call_args.kwargs["vad_filter"])
        self.assertNotIn(
            "initial_prompt",
            engine._model.transcribe.call_args.kwargs,
        )

    def test_asr_leaves_twi_language_detection_automatic(self) -> None:
        engine = KasaASREngine()
        engine._model = Mock()
        engine._model.transcribe.return_value = (iter([]), None)
        engine._to_16k_mono = Mock(
            return_value=np.full(16000, 0.1, dtype=np.float32)
        )

        engine.transcribe(b"audio", "turn.webm")

        self.assertIsNone(engine._model.transcribe.call_args.kwargs["language"])

    def test_tts_normalizes_english_to_ghanaian_pronunciation(self) -> None:
        engine = KasaTTSEngine()

        normalized = engine.normalize_text(
            "Akwaaba. Opening the market and transport."
        )

        self.assertIn("maakɛt", normalized)
        self.assertIn("transpot", normalized)
        self.assertIn("ɔpening", normalized)


if __name__ == "__main__":
    unittest.main()
