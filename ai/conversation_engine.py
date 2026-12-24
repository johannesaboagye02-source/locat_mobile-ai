from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable
from urllib.request import Request, urlopen


@dataclass
class AIActionResponse:
    """Structured output for voice playback and app navigation."""

    spoken_reply: str
    language: str = "en-GH"
    intent: str = "general"
    nav_target: str | None = None
    slots: dict[str, Any] = field(default_factory=dict)
    expects_followup: bool = False


class KofiConversationEngine:
    """Rule-based voice navigation with optional LLM answers for open questions."""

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
    ) -> None:
        if max_history < 1:
            raise ValueError("max_history must be at least 1")
        self.max_history = max_history
        self.llm_fn = llm_fn
        self.ollama_url = os.getenv("OLLAMA_URL", "").strip()
        self.ollama_model = os.getenv("OLLAMA_MODEL", "qwen2.5:3b").strip()
        self._sessions: dict[str, list[dict[str, str]]] = {}
        self._pending_flow: dict[str, dict[str, Any]] = {}

    def detect_language(self, text: str, hint: str = "en-GH") -> str:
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
            "sell_produce_complete": "Awie",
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

    def _ask_open_llm(
        self, user_text: str, language: str, session_id: str
    ) -> str | None:
        history = self.get_history(session_id)
        if self.llm_fn is not None:
            answer = self.llm_fn(user_text, language, history).strip()
            if answer:
                return answer

        if not self.ollama_url:
            return None

        system_prompt = (
            "You are Kofi, a helpful Ghanaian farming and market voice assistant "
            "for users who may not read or write. Keep your answer under two short, "
            "clear spoken sentences. For Ghanaian English, naturally mix in short "
            "Asante Twi phrases such as 'Mereboa wo', 'Yoo', or 'Medaase'. "
            + (
                "Respond in natural Asante Twi."
                if language == "tw"
                else "Respond in simple, clear Ghanaian English."
            )
        )
        request_body = {
            "model": self.ollama_model,
            "stream": False,
            "messages": [
                {"role": "system", "content": system_prompt},
                *[
                    {
                        "role": "assistant" if turn["role"] == "assistant" else "user",
                        "content": turn["text"],
                    }
                    for turn in history[-6:]
                ],
            ],
        }
        request = Request(
            f"{self.ollama_url.rstrip('/')}/api/chat",
            data=json.dumps(request_body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(request, timeout=8) as response:
            result = json.loads(response.read().decode("utf-8"))
        answer = result.get("message", {}).get("content", "").strip()
        if not answer:
            raise ValueError("Ollama returned an empty chat response")
        return answer

    def respond(
        self,
        user_text: str,
        session_id: str = "default",
        language_hint: str = "en-GH",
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
                self._pending_flow.pop(session_id, None)
                reply = (
                    f"Mawie! Mayɛ {crop} {quantity} a baako yɛ cedis {price} ato gua no so."
                    if is_twi
                    else f"Done! I listed {quantity} units of {crop} at {price} cedis each on the market."
                )
                return self._reply(
                    session_id,
                    reply,
                    language,
                    "sell_produce_complete",
                    "market",
                    {"crop": crop, "quantity": quantity, "price": price},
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
