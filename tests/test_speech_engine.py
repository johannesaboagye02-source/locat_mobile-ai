import unittest
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np

import speech.asr_engine as asr_engine_module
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

    def test_asr_uses_faster_whisper_and_maps_ghanaian_english(self) -> None:
        engine = KasaASREngine()
        engine._model = Mock()
        engine._model.transcribe.return_value = (
            [Mock(text=" take me "), Mock(text=" market ")],
            Mock(language="en"),
        )
        engine._to_16k_mono = Mock(
            return_value=np.full(16000, 0.1, dtype=np.float32)
        )

        transcript = engine.transcribe(b"audio", "turn.webm", language="en-GH")

        self.assertEqual(transcript, "take me market")
        engine._model.transcribe.assert_called_once()
        self.assertEqual(
            engine._model.transcribe.call_args.kwargs,
            {"language": "en", "beam_size": 1, "vad_filter": True},
        )

    def test_asr_loads_configured_model_as_cpu_int8(self) -> None:
        engine = KasaASREngine(repo_id="JOHANNES02/kasaASR-mobile-tiny")
        model = Mock()

        with patch.object(asr_engine_module, "WhisperModel", return_value=model) as load:
            engine.load()

        load.assert_called_once_with(
            "JOHANNES02/kasaASR-mobile-tiny",
            device="cpu",
            compute_type="int8",
            cpu_threads=min(asr_engine_module.os.cpu_count() or 4, 8),
        )
        self.assertIs(engine._model, model)

    def test_asr_warmup_runs_model_inference(self) -> None:
        engine = KasaASREngine()
        engine._model = Mock()
        engine._model.transcribe.return_value = (iter(()), Mock())

        engine.warmup()

        engine._model.transcribe.assert_called_once()
        self.assertEqual(engine._model.transcribe.call_args.kwargs, {"beam_size": 1})

    def test_asr_passes_local_model_directory_to_loader(self) -> None:
        with TemporaryDirectory() as model_dir:
            engine = KasaASREngine(repo_id=model_dir)
            model = Mock()

            with patch.object(
                asr_engine_module, "WhisperModel", return_value=model
            ) as load:
                engine.load()

        self.assertEqual(load.call_args.args[0], model_dir)
        self.assertIs(engine._model, model)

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
