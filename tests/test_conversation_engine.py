import unittest
from typing import Any

from ai import KofiConversationEngine
from ai.tools import ToolCall
from integrations.gharvest.marketplace import PublishListingResult


class FakeMarketplace:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def publish_listing(
        self, *, crop: str, quantity: int, price: int | float
    ) -> PublishListingResult:
        self.calls.append({"crop": crop, "quantity": quantity, "price": price})
        return PublishListingResult(status="published", listing_id="listing-123")


class ConversationEngineTests(unittest.TestCase):
    def test_guided_sale_requires_confirmation_and_never_fakes_publication(self) -> None:
        engine = KofiConversationEngine()

        start = engine.respond("I want to sell tomato", language_hint="en-GH")
        quantity = engine.respond("45", language_hint="en-GH")
        price = engine.respond("50", language_hint="en-GH")
        publication = engine.respond("yes", language_hint="en-GH")

        self.assertEqual(start.nav_target, "sell")
        self.assertTrue(start.expects_followup)
        self.assertEqual(quantity.language, "en-GH")
        self.assertEqual(price.intent, "sell_produce_confirmation")
        self.assertTrue(price.expects_followup)
        self.assertEqual(
            price.slots, {"crop": "Tomato", "quantity": 45, "price": 50}
        )
        self.assertEqual(price.nav_target, "sell")
        self.assertEqual(publication.intent, "sell_produce_unavailable")
        self.assertIn("Nothing was published", publication.spoken_reply)
        self.assertNotEqual(publication.intent, "sell_produce_complete")
        self.assertEqual(publication.nav_target, "sell")

    def test_confirmed_listing_calls_only_the_injected_marketplace_adapter(self) -> None:
        marketplace = FakeMarketplace()
        engine = KofiConversationEngine(marketplace_adapter=marketplace)
        engine.respond("I want to sell maize", language_hint="en-GH")
        engine.respond("20", language_hint="en-GH")
        confirmation = engine.respond("50", language_hint="en-GH")

        self.assertEqual(marketplace.calls, [])
        self.assertEqual(confirmation.intent, "sell_produce_confirmation")

        result = engine.respond("yes", language_hint="en-GH")

        self.assertEqual(
            marketplace.calls,
            [{"crop": "Maize", "quantity": 20, "price": 50}],
        )
        self.assertEqual(result.intent, "sell_produce_complete")
        self.assertEqual(result.nav_target, "market")
        self.assertIn("published", result.spoken_reply.lower())
        self.assertEqual(result.slots["listing_id"], "listing-123")

    def test_declined_listing_does_not_call_marketplace(self) -> None:
        marketplace = FakeMarketplace()
        engine = KofiConversationEngine(marketplace_adapter=marketplace)
        engine.respond("I want to sell maize", language_hint="en-GH")
        engine.respond("20", language_hint="en-GH")
        engine.respond("50", language_hint="en-GH")

        result = engine.respond("no", language_hint="en-GH")

        self.assertEqual(marketplace.calls, [])
        self.assertEqual(result.intent, "sell_produce_cancelled")
        self.assertIn("No listing was created", result.spoken_reply)

    def test_tool_registry_rejects_invalid_listing_arguments(self) -> None:
        marketplace = FakeMarketplace()
        engine = KofiConversationEngine(marketplace_adapter=marketplace)

        result = engine.execute_tool_call(
            ToolCall(
                "publish_produce_listing",
                {"crop": "Maize", "quantity": 0, "price": 50},
            )
        )

        self.assertEqual(result.status, "rejected")
        self.assertEqual(marketplace.calls, [])

    def test_tool_registry_requires_confirmation_for_publish(self) -> None:
        marketplace = FakeMarketplace()
        engine = KofiConversationEngine(marketplace_adapter=marketplace)

        result = engine.execute_tool_call(
            ToolCall(
                "publish_produce_listing",
                {"crop": "Maize", "quantity": 20, "price": 50},
            )
        )

        self.assertEqual(result.status, "confirmation_required")
        self.assertEqual(marketplace.calls, [])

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

    def test_open_question_uses_in_process_model_adapter(self) -> None:
        received: list[tuple[str, str, list[dict[str, str]]]] = []

        def answer(text: str, language: str, history: list[dict[str, str]]) -> str:
            received.append((text, language, history))
            return "Check the soil moisture first."

        engine = KofiConversationEngine(llm_fn=answer)
        response = engine.respond(
            "Why are my tomato leaves yellow?",
            language_hint="en-GH",
        )

        self.assertEqual(response.intent, "open_qa")
        self.assertIn("Check the soil moisture first.", response.spoken_reply)
        self.assertEqual(received[0][0], "Why are my tomato leaves yellow?")
        self.assertEqual(received[0][2][-1]["role"], "user")

    def test_open_question_without_model_uses_offline_fallback(self) -> None:
        response = KofiConversationEngine().respond(
            "Why are my tomato leaves yellow?",
            language_hint="en-GH",
        )

        self.assertEqual(response.intent, "fallback")
        self.assertIn("market", response.spoken_reply.lower())

    def test_command_classifier_extracts_intent_and_crop(self) -> None:
        engine = KofiConversationEngine()

        intent, confidence, slots = engine.classify_intent(
            "Please take me to the market and check tomato prices"
        )

        self.assertEqual(intent, "market")
        self.assertGreater(confidence, 0.0)
        self.assertEqual(slots["crop"], "Tomato")

    def test_en_gh_answers_use_a_twi_english_code_switch(self) -> None:
        engine = KofiConversationEngine()

        response = engine.respond("Open the market", language_hint="en-GH")

        self.assertEqual(response.intent, "check_market")
        self.assertTrue(response.spoken_reply.startswith("Hwehwɛ gua"))


if __name__ == "__main__":
    unittest.main()
