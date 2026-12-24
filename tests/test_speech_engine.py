import unittest
from pathlib import Path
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

    def test_asr_uses_onnx_logits_and_applies_postprocessing(self) -> None:
        engine = KasaASREngine()
        engine._processor = Mock()
        engine._processor.return_value = {
            "input_features": np.ones((1, 80, 20), dtype=np.float64),
            "attention_mask": np.ones((1, 20), dtype=np.int64),
        }
        engine._processor.batch_decode.return_value = [" take me to market "]
        engine._session = Mock()
        engine._session.run.return_value = [
            np.array([[[0.0, 1.0], [2.0, 0.0]]], dtype=np.float32)
        ]
        engine._postprocess_fn = Mock(return_value="Take me to market")
        engine._to_16k_mono = Mock(
            return_value=np.full(16000, 0.1, dtype=np.float32)
        )

        transcript = engine.transcribe(b"audio", "turn.webm", language="en-GH")

        self.assertEqual(transcript, "Take me to market")
        session_inputs = engine._session.run.call_args.args[1]
        self.assertEqual(session_inputs["input_features"].dtype, np.float32)
        self.assertEqual(session_inputs["attention_mask"].dtype, np.int32)
        decode_args, decode_kwargs = engine._processor.batch_decode.call_args
        np.testing.assert_array_equal(decode_args[0], np.array([[1, 0]]))
        self.assertEqual(decode_kwargs, {"skip_special_tokens": True})
        engine._postprocess_fn.assert_called_once_with("take me to market")

    def test_asr_loads_onnx_from_configured_repository(self) -> None:
        engine = KasaASREngine()
        engine.repo_id = "JOHANNES02/kasaASR-mobile"
        session = Mock()

        with (
            patch.object(
                asr_engine_module,
                "snapshot_download",
                return_value="/models/mobile",
            ) as download,
            patch.object(
                asr_engine_module.AutoProcessor, "from_pretrained"
            ) as processor_load,
            patch.object(
                asr_engine_module.ort,
                "InferenceSession",
                return_value=session,
            ) as session_load,
        ):
            engine.load()

        download.assert_called_once_with(repo_id="JOHANNES02/kasaASR-mobile")
        processor_load.assert_called_once_with("/models/mobile")
        args, kwargs = session_load.call_args
        self.assertEqual(args[0], "/models/mobile/model_quantized.onnx")
        self.assertIsInstance(kwargs["sess_options"], asr_engine_module.ort.SessionOptions)
        self.assertEqual(kwargs["providers"], ["CPUExecutionProvider"])
        self.assertIs(engine._session, session)

    def test_asr_loads_from_local_model_directory_without_hub_access(self) -> None:
        with TemporaryDirectory() as model_dir:
            engine = KasaASREngine(repo_id=model_dir)
            session = Mock()

            with (
                patch.object(asr_engine_module, "snapshot_download") as download,
                patch.object(
                    asr_engine_module.AutoProcessor, "from_pretrained"
                ) as processor_load,
                patch.object(
                    asr_engine_module.ort,
                    "InferenceSession",
                    return_value=session,
                ) as session_load,
            ):
                engine.load()

        download.assert_not_called()
        processor_load.assert_called_once_with(model_dir)
        self.assertEqual(
            session_load.call_args.args[0],
            str(Path(model_dir) / "model_quantized.onnx"),
        )
        self.assertIs(engine._session, session)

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
