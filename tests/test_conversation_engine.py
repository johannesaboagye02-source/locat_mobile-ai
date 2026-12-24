import json
import unittest
from unittest.mock import patch

from ai import KofiConversationEngine


class ConversationEngineTests(unittest.TestCase):
    def test_guided_sale_collects_crop_quantity_and_price(self) -> None:
        engine = KofiConversationEngine()

        start = engine.respond("I want to sell tomato")
        quantity = engine.respond("45")
        price = engine.respond("50")

        self.assertEqual(start.nav_target, "sell")
        self.assertTrue(start.expects_followup)
        self.assertEqual(quantity.language, "en-GH")
        self.assertEqual(price.intent, "sell_produce_complete")
        self.assertEqual(
            price.slots, {"crop": "Tomato", "quantity": 45, "price": 50}
        )
        self.assertEqual(price.nav_target, "market")

    def test_incomplete_quantity_prompts_again_without_clearing_flow(self) -> None:
        engine = KofiConversationEngine()
        engine.respond("Sell tomatoes")

        invalid_quantity = engine.respond("a lot")
        valid_quantity = engine.respond("12")

        self.assertTrue(invalid_quantity.expects_followup)
        self.assertEqual(valid_quantity.slots, {"crop": "Tomato", "quantity": 12})
        self.assertTrue(valid_quantity.expects_followup)

    def test_twi_language_is_kept_for_numeric_flow_answers(self) -> None:
        engine = KofiConversationEngine()
        engine.respond("Me pɛ sɛ metɔn tomato")

        quantity = engine.respond("45")

        self.assertEqual(quantity.language, "tw")
        self.assertIn("Yoo", quantity.spoken_reply)

    def test_open_question_uses_configured_llm_callback(self) -> None:
        received: list[tuple[str, str, list[dict[str, str]]]] = []

        def answer(text: str, language: str, history: list[dict[str, str]]) -> str:
            received.append((text, language, history))
            return "Check the soil moisture first."

        engine = KofiConversationEngine(llm_fn=answer)
        response = engine.respond("Why are my tomato leaves yellow?")

        self.assertEqual(response.intent, "open_qa")
        self.assertEqual(response.spoken_reply, "Check the soil moisture first.")
        self.assertEqual(received[0][0], "Why are my tomato leaves yellow?")
        self.assertEqual(received[0][2][-1]["role"], "user")

    def test_open_question_uses_configured_ollama_endpoint(self) -> None:
        with patch.dict(
            "os.environ",
            {
                "OLLAMA_URL": "http://localhost:11434",
                "OLLAMA_MODEL": "test-model",
            },
        ):
            engine = KofiConversationEngine()

        with patch("ai.conversation_engine.urlopen") as urlopen:
            response = urlopen.return_value.__enter__.return_value
            response.read.return_value = (
                b'{"message":{"content":"Check the soil moisture first."}}'
            )
            result = engine.respond("Why are my tomato leaves yellow?")

        request = urlopen.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(result.intent, "open_qa")
        self.assertEqual(result.spoken_reply, "Check the soil moisture first.")
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 8)
        self.assertEqual(payload["model"], "test-model")


if __name__ == "__main__":
    unittest.main()
