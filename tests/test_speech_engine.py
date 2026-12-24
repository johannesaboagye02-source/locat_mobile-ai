import unittest

from speech import KasaTTSEngine


class SpeechEngineTests(unittest.TestCase):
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
