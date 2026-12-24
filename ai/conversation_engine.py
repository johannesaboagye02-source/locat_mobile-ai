from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable

from ai.tools import ToolCall, ToolRegistry
from ai.tools.defaults import create_tool_registry
from ai.tools.schemas import ToolResult
from integrations.gharvest.marketplace import MarketplaceAdapter


@dataclass
class AIActionResponse:
    """Structured output for voice playback and app navigation."""

    spoken_reply: str
    language: str = "tw"
    intent: str = "general"
    nav_target: str | None = None
    slots: dict[str, Any] = field(default_factory=dict)
    expects_followup: bool = False


class KofiConversationEngine:
    """Rule-based voice navigation with an optional in-process model adapter."""

    COMMAND_ALIASES = {
        "cancel": ("cancel", "stop", "gyae", "forget it", "leave it"),
        "sell": ("sell", "tɔn", "metɔn", "list produce", "put on market", "sell crop"),
        "market": ("market", "price", "prices", "gua", "boɔ", "how much", "check cost"),
        "transport": ("transport", "truck", "rider", "lorry", "lɔre", "okada", "aboboyaa", "find ride"),
        "map": ("map", "location", "where am i", "show me", "asase mfonyin"),
        "profile": ("profile", "account", "my details", "my name"),
        "settings": ("settings", "options", "nhyehyɛe", "preferences"),
        "home": ("home", "fie", "dashboard", "go back", "main screen"),
        "greeting": ("akwaaba", "hello", "hi", "good morning", "good afternoon", "meda wo akye"),
    }

    TWI_NUMBER_WORDS = {
        "zero": 0,
        "hwee": 0,
        "one": 1,
        "baako": 1,
        "two": 2,
        "mmienu": 2,
        "three": 3,
        "mmiɛnsa": 3,
        "four": 4,
        "nnan": 4,
        "five": 5,
        "nnum": 5,
        "six": 6,
        "nsia": 6,
        "seven": 7,
        "nson": 7,
        "eight": 8,
        "nwɔtwe": 8,
        "nine": 9,
        "nkron": 9,
        "ten": 10,
        "edu": 10,
    }

    TWI_MARKERS = (
        "ɛ",
        "ɔ",
        "akwaaba",
        "me pɛ",
        "mepe",
        "boɔ",
        "gua",
        "lɔre",
        "fie",
        "nnɔbae",
        "medaase",
        "meda wo ase",
        "anaa",
        "hwan",
        "sɛn",
        "mmoawa",
        "ɔyare",
        "bankye",
        "aburo",
        "ntoosi",
        "bayerɛ",
        "mako",
    )

    CROP_MAP = {
        "tomato": "Tomato",
        "tomatoes": "Tomato",
        "ntoosi": "Tomato",
        "maize": "Maize",
        "corn": "Maize",
        "aburo": "Maize",
        "yam": "Yam",
        "yams": "Yam",
        "bayere": "Yam",
        "bayerɛ": "Yam",
        "cassava": "Cassava",
        "bankye": "Cassava",
        "plantain": "Plantain",
        "plantains": "Plantain",
        "boodee": "Plantain",
        "bɔɔdeɛ": "Plantain",
        "pepper": "Pepper",
        "peppers": "Pepper",
        "mako": "Pepper",
        "onion": "Onion",
        "onions": "Onion",
        "gyeene": "Onion",
        "rice": "Rice",
        "emo": "Rice",
        "ɛmo": "Rice",
        "cowpea": "Cowpea",
        "beans": "Cowpea",
        "adua": "Cowpea",
        "cocoa": "Cocoa",
        "kookoo": "Cocoa",
    }

    def __init__(
        self,
        max_history: int = 12,
        llm_fn: Callable[[str, str, list[dict[str, str]]], str] | None = None,
        tool_registry: ToolRegistry | None = None,
        marketplace_adapter: MarketplaceAdapter | None = None,
    ) -> None:
        if max_history < 1:
            raise ValueError("max_history must be at least 1")
        if tool_registry is not None and marketplace_adapter is not None:
            raise ValueError("Pass either tool_registry or marketplace_adapter, not both.")
        self.max_history = max_history
        self.llm_fn = llm_fn
        self.tool_registry = tool_registry or create_tool_registry(marketplace_adapter)
        self._sessions: dict[str, list[dict[str, str]]] = {}
        self._pending_flow: dict[str, dict[str, Any]] = {}

    def detect_language(self, text: str, hint: str = "tw") -> str:
        lower = (text or "").lower()
        if any(marker in lower for marker in self.TWI_MARKERS):
            return "tw"
        return "tw" if hint.lower().startswith("tw") else "en-GH"

    def classify_intent(self, text: str) -> tuple[str, float, dict[str, Any]]:
        """Classify a user command and extract common navigation slots."""
        lower = (text or "").lower()
        scores: dict[str, float] = {}
        for intent, aliases in self.COMMAND_ALIASES.items():
            score = sum(
                1.0 if re.search(rf"\b{re.escape(alias)}\b", lower) else 0.0
                for alias in aliases
            )
            if score:
                scores[intent] = score

        if not scores:
            return "fallback", 0.0, {}

        intent = max(scores, key=scores.get)
        confidence = min(1.0, scores[intent] / 2.0)
        slots: dict[str, Any] = {}
        crop = self._extract_crop(lower)
        if crop:
            slots["crop"] = crop
        number = self._extract_number(lower)
        if number is not None:
            slots["number"] = number
        return intent, confidence, slots

    def _code_switch(self, text: str, intent: str) -> str:
        if not text:
            return text

        prefixes = {
            "open_qa": "Mereboa wo",
            "cancel": "Yoo",
            "sell": "Mereboa wo",
            "sell_produce": "Mereboa wo",
            "sell_produce_flow": "Yoo",
            "sell_produce_confirmation": "Yoo",
            "sell_produce_complete": "Awie",
            "sell_produce_unavailable": "Mereboa wo",
            "check_market": "Hwehwɛ gua",
            "find_transport": "Merehwehwɛ",
            "open_map": "Hwɛ map no",
            "open_profile": "Wo profile",
            "open_settings": "Nhyehyɛe",
            "go_home": "San kɔ fie",
            "greeting": "Akwaaba",
            "empty": "Mesrɛ wo",
            "fallback": "Mete wo",
        }
        prefix = prefixes.get(intent)
        if prefix and not text.lower().startswith(prefix.lower()):
            return f"{prefix} {text}"
        return text

    def _extract_crop(self, text: str) -> str | None:
        lower = text.lower()
        for alias, canonical in sorted(
            self.CROP_MAP.items(), key=lambda item: len(item[0]), reverse=True
        ):
            if re.search(rf"\b{re.escape(alias)}\b", lower):
                return canonical
        return None

    def _extract_number(self, text: str) -> int | None:
        match = re.search(r"\b(\d+)\b", text)
        if match:
            return int(match.group(1))
        lower = text.lower()
        for word, number in sorted(
            self.TWI_NUMBER_WORDS.items(), key=lambda item: len(item[0]), reverse=True
        ):
            if re.search(rf"\b{re.escape(word)}\b", lower):
                return number
        return None

    def _record_turn(self, session_id: str, role: str, text: str) -> None:
        history = self._sessions.setdefault(session_id, [])
        history.append({"role": role, "text": text})
        if len(history) > self.max_history:
            del history[:-self.max_history]

    def _reply(
        self,
        session_id: str,
        text: str,
        language: str,
        intent: str,
        nav_target: str | None = None,
        slots: dict[str, Any] | None = None,
        expects_followup: bool = False,
    ) -> AIActionResponse:
        if language == "en-GH":
            text = self._code_switch(text, intent)
        self._record_turn(session_id, "assistant", text)
        return AIActionResponse(
            spoken_reply=text,
            language=language,
            intent=intent,
            nav_target=nav_target,
            slots=slots or {},
            expects_followup=expects_followup,
        )

    def get_history(self, session_id: str = "default") -> list[dict[str, str]]:
        return [turn.copy() for turn in self._sessions.get(session_id, [])]

    def reset_session(self, session_id: str = "default") -> None:
        self._sessions.pop(session_id, None)
        self._pending_flow.pop(session_id, None)

    def execute_tool_call(self, call: ToolCall) -> ToolResult:
        return self.tool_registry.execute(call)

    def _confirmation_choice(self, text: str) -> bool | None:
        normalized = re.sub(r"[.!?,']", "", text.lower()).strip()
        first_word = normalized.split(maxsplit=1)[0] if normalized else ""
        if normalized in {"go ahead", "do it", "publish it"} or first_word in {
            "yes",
            "yeah",
            "yep",
            "okay",
            "ok",
            "sure",
            "aane",
            "yɛ",
            "yoo",
        }:
            return True
        if normalized in {"not now", "no, thanks"} or first_word in {
            "no",
            "nope",
            "daabi",
        }:
            return False
        return None

    def _ask_open_llm(
        self, user_text: str, language: str, session_id: str
    ) -> str | None:
        if self.llm_fn is None:
            return None

        answer = self.llm_fn(
            user_text,
            language,
            self.get_history(session_id),
        ).strip()
        return answer or None

    def respond(
        self,
        user_text: str,
        session_id: str = "default",
        language_hint: str = "tw",
    ) -> AIActionResponse:
        """Return a spoken response and an optional navigation action."""
        cleaned = (user_text or "").strip()
        language = self.detect_language(cleaned, language_hint)
        is_twi = language == "tw"

        if not cleaned:
            reply = (
                "Mante wo yie. Mesrɛ wo san ka bio."
                if is_twi
                else "I did not catch that. Please say it again."
            )
            return AIActionResponse(spoken_reply=reply, language=language, intent="empty")

        self._record_turn(session_id, "user", cleaned)
        lower = cleaned.lower()

        if any(word in lower for word in ("cancel", "stop", "gyae", "forget it")):
            self._pending_flow.pop(session_id, None)
            reply = (
                "Yoo, magyae. Ka biribi foforɔ a wopɛ."
                if is_twi
                else "Okay, cancelled. Tell me what you want to do next."
            )
            return self._reply(session_id, reply, language, "cancel")

        flow = self._pending_flow.get(session_id)
        if flow is not None:
            language = self.detect_language(cleaned, flow.get("language", language))
            is_twi = language == "tw"

        if flow is not None:
            if flow["step"] == "confirm_listing":
                decision = self._confirmation_choice(cleaned)
                slots = {
                    "crop": flow["crop"],
                    "quantity": flow["quantity"],
                    "price": flow["price"],
                }
                if decision is None:
                    reply = (
                        "Mesrɛ wo, ka sɛ aane sɛ wopɛ sɛ mepublish listing no, anaa daabi."
                        if is_twi
                        else "Please say yes to publish this listing, or no to cancel."
                    )
                    return self._reply(
                        session_id,
                        reply,
                        language,
                        "sell_produce_confirmation",
                        "sell",
                        slots,
                        True,
                    )
                if not decision:
                    self._pending_flow.pop(session_id, None)
                    reply = (
                        "Yoo, merempublish. Wɔamfa listing biara anto gua."
                        if is_twi
                        else "Okay, I will not publish it. No listing was created."
                    )
                    return self._reply(
                        session_id,
                        reply,
                        language,
                        "sell_produce_cancelled",
                        "sell",
                        slots,
                    )

                result = self.execute_tool_call(
                    ToolCall(
                        "publish_produce_listing",
                        slots,
                        confirmed_by_user=True,
                    )
                )
                self._pending_flow.pop(session_id, None)
                if result.status == "succeeded":
                    reply = (
                        f"Yoo, wɔatɔn {flow['quantity']} {flow['crop']} ato gua."
                        if is_twi
                        else f"Your listing for {flow['quantity']} units of {flow['crop']} at {flow['price']} cedis each has been published."
                    )
                    return self._reply(
                        session_id,
                        reply,
                        language,
                        "sell_produce_complete",
                        "market",
                        {**slots, **result.data},
                    )

                reply = (
                    "GHarvest gua no nni connection seesei, enti wɔamfa listing no anto gua."
                    if is_twi
                    else "I could not publish the listing because the GHarvest marketplace is not connected. Nothing was published."
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce_unavailable",
                    "sell",
                    slots,
                )

            if flow["step"] == "ask_crop":
                crop = self._extract_crop(cleaned) or cleaned.title()
                flow["crop"] = crop
                flow["step"] = "ask_quantity"
                reply = (
                    f"Yoo, {crop}. Nkotokuo anaa adaka sɛn na wopɛ sɛ wotɔn?"
                    if is_twi
                    else f"Got it, {crop}. How many bags or crates are you selling?"
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce_flow",
                    "sell",
                    {"crop": crop},
                    True,
                )

            if flow["step"] == "ask_quantity":
                quantity = self._extract_number(cleaned)
                if quantity is None or quantity <= 0:
                    reply = (
                        "Mesrɛ wo ka dodow no, te sɛ nkotokuo edu."
                        if is_twi
                        else "Please say the number of bags or crates, like 10."
                    )
                    return self._reply(
                        session_id,
                        reply,
                        language,
                        "sell_produce_flow",
                        "sell",
                        {"crop": flow.get("crop")},
                        True,
                    )
                flow["quantity"] = quantity
                flow["step"] = "ask_price"
                crop = flow.get("crop", "Produce")
                reply = (
                    f"Yoo, {crop} {quantity}. Sika sɛn na wopɛ sɛ wotɔn baako?"
                    if is_twi
                    else f"Okay, {quantity} units of {crop}. How many cedis do you want for each one?"
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce_flow",
                    "sell",
                    {"crop": crop, "quantity": quantity},
                    True,
                )

            if flow["step"] == "ask_price":
                price = self._extract_number(cleaned)
                if price is None or price <= 0:
                    reply = (
                        "Mesrɛ wo ka boɔ a wopɛ sɛ wode tɔn baako."
                        if is_twi
                        else "Please say a price greater than zero in cedis."
                    )
                    return self._reply(
                        session_id,
                        reply,
                        language,
                        "sell_produce_flow",
                        "sell",
                        {
                            "crop": flow.get("crop"),
                            "quantity": flow.get("quantity"),
                        },
                        True,
                    )
                crop = flow.get("crop", "Produce")
                quantity = flow.get("quantity", 1)
                flow["price"] = price
                flow["step"] = "confirm_listing"
                reply = (
                    f"Wopɛ sɛ mepublish {crop} {quantity} a baako yɛ cedis {price} ato gua no so? Ka aane anaa daabi."
                    if is_twi
                    else f"You want to list {quantity} units of {crop} at {price} cedis each. Should I publish it?"
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce_confirmation",
                    "sell",
                    {"crop": crop, "quantity": quantity, "price": price},
                    True,
                )

        crop = self._extract_crop(cleaned)
        if any(word in lower for word in ("sell", "tɔn", "metɔn", "list produce")):
            if crop:
                self._pending_flow[session_id] = {
                    "step": "ask_quantity",
                    "crop": crop,
                    "language": language,
                }
                reply = (
                    f"Merebue baabi a wobɛtɔn wo {crop}. Nkotokuo sɛn na wowɔ?"
                    if is_twi
                    else f"Opening the sell screen for {crop}. How many bags or crates do you have?"
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce",
                    "sell",
                    {"crop": crop},
                    True,
                )
            self._pending_flow[session_id] = {"step": "ask_crop", "language": language}
            reply = (
                "Merebue baabi a wode bɛtɔn wo nnɔbae. Nnɔbae bɛn na wopɛ sɛ wotɔn?"
                if is_twi
                else "Opening the sell screen. What crop do you want to sell?"
            )
            return self._reply(
                session_id, reply, language, "sell_produce", "sell", expects_followup=True
            )

        if any(word in lower for word in ("price", "market", "gua", "boɔ", "how much")):
            reply = (
                f"Merebue gua no so ama woahwɛ {crop or 'nnɔbae'} boɔ."
                if is_twi
                else f"Opening the market so you can check {crop or 'crop'} prices."
            )
            return self._reply(
                session_id,
                reply,
                language,
                "check_market",
                "market",
                {"crop": crop} if crop else {},
            )

        if any(
            word in lower
            for word in (
                "transport",
                "truck",
                "rider",
                "lorry",
                "lɔre",
                "okada",
                "aboboyaa",
            )
        ):
            reply = (
                "Merebue akwantuo faako ama woanya lɔre anaa okada."
                if is_twi
                else "Opening transport so we can find a truck or rider near you."
            )
            return self._reply(session_id, reply, language, "find_transport", "transport")

        if any(
            word in lower
            for word in ("map", "location", "where am i", "asase mfonyin")
        ):
            reply = (
                "Merebue map no so ama woahwɛ baabi a wowɔ."
                if is_twi
                else "Opening the map to show your location."
            )
            return self._reply(session_id, reply, language, "open_map", "map")

        if any(word in lower for word in ("profile", "account")):
            reply = (
                "Merebue wo profile ne wo din ho nsɛm."
                if is_twi
                else "Opening your profile."
            )
            return self._reply(session_id, reply, language, "open_profile", "profile")

        if "settings" in lower:
            reply = (
                "Merebue nhyehyɛe no."
                if is_twi
                else "Opening your settings."
            )
            return self._reply(session_id, reply, language, "open_settings", "settings")

        if any(word in lower for word in ("home", "fie", "dashboard", "go back")):
            reply = (
                "Meresan akɔ fie. Ka sɛ gua, tɔn, anaa lɔre sɛ wohia mmoa."
                if is_twi
                else "Going back to Home. Say market, sell, or transport anytime."
            )
            return self._reply(session_id, reply, language, "go_home", "home")

        if any(
            word in lower
            for word in ("akwaaba", "hello", "hi", "good morning", "meda wo akye")
        ):
            reply = (
                "Akwaaba! Ka sɛ bue gua, tɔn nnɔbae, anaa hwehwɛ lɔre na mɛboa wo."
                if is_twi
                else "Welcome! Say open market, sell crops, or find transport and I will take you there."
            )
            return self._reply(session_id, reply, language, "greeting")

        llm_reply = self._ask_open_llm(cleaned, language, session_id)
        if llm_reply:
            return self._reply(session_id, llm_reply, language, "open_qa")

        reply = (
            "Mete wo. Ka sɛ bue gua, tɔn nnɔbae, hwehwɛ lɔre, anaa kɔ fie."
            if is_twi
            else "I am listening. You can say open market, sell crops, find transport, or go home."
        )
        return self._reply(session_id, reply, language, "fallback")
