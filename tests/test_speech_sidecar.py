import base64
import unittest
from unittest.mock import Mock, patch

import numpy as np

from speech import worker
from speech.asr_engine import KasaASREngine
from speech.tts_engine import KasaTTSEngine


class SpeechWorkerTests(unittest.TestCase):
    def test_transcribe_request_decodes_audio_and_forwards_options(self) -> None:
        engine = Mock()
        engine.transcribe.return_value = "take me to market"
        request = {
            "operation": "transcribe",
            "audio_base64": base64.b64encode(b"audio").decode("ascii"),
            "filename": "turn.wav",
            "language": "en-GH",
        }

        with patch.object(worker, "asr", engine):
            transcript = worker._handle(request)

        self.assertEqual(transcript, "take me to market")
        engine.transcribe.assert_called_once_with(b"audio", "turn.wav", "en-GH")

    def test_audio_metrics_request_returns_decoded_metrics(self) -> None:
        engine = Mock()
        engine.audio_metrics.return_value = {
            "duration_seconds": 1.0,
            "peak": 0.5,
            "rms": 0.2,
        }
        request = {
            "operation": "audio_metrics",
            "audio_base64": base64.b64encode(b"audio").decode("ascii"),
            "filename": "turn.wav",
        }

        with patch.object(worker, "asr", engine):
            metrics = worker._handle(request)

        self.assertEqual(metrics["duration_seconds"], 1.0)
        engine.audio_metrics.assert_called_once_with(b"audio", "turn.wav")

    def test_synthesize_request_encodes_wav_bytes(self) -> None:
        engine = Mock()
        engine.synthesize.return_value = b"RIFF"

        with patch.object(worker, "tts", engine):
            result = worker._handle({"operation": "synthesize", "text": "hello"})

        self.assertEqual(result, base64.b64encode(b"RIFF").decode("ascii"))

    def test_invalid_audio_base64_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "Invalid base64"):
            worker._handle(
                {"operation": "transcribe", "audio_base64": "not-base64!"}
            )


class SpeechEngineTests(unittest.TestCase):
    def test_asr_maps_ghanaian_english_and_twi_language_hints(self) -> None:
        engine = KasaASREngine()
        engine._model = Mock()
        engine._model.transcribe.return_value = ([], None)
        engine._to_16k_mono = Mock(
            return_value=np.full(16000, 0.2, dtype=np.float32)
        )

        self.assertEqual(engine.transcribe(b"audio", language="en-GH"), "")
        self.assertEqual(engine.transcribe(b"audio", language="tw"), "")

        calls = engine._model.transcribe.call_args_list
        self.assertEqual(calls[0].kwargs["language"], "en")
        self.assertIsNone(calls[1].kwargs["language"])

    def test_tts_preserves_ghanaian_pronunciation_and_numbers(self) -> None:
        normalized = KasaTTSEngine().normalize_text("Market 45")

        self.assertEqual(normalized, "maakɛt aduanan nnum")


if __name__ == "__main__":
    unittest.main()
