from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

ToolStatus = Literal[
    "succeeded", "unavailable", "rejected", "confirmation_required"
]
ToolValidator = Callable[[Mapping[str, Any]], dict[str, Any]]
ToolHandler = Callable[[dict[str, Any]], "ToolResult"]


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: Mapping[str, Any]
    confirmed_by_user: bool = False


@dataclass(frozen=True)
class ToolResult:
    status: ToolStatus
    message: str
    data: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    parameters: dict[str, Any]
    validate: ToolValidator
    handler: ToolHandler
    requires_confirmation: bool = False
