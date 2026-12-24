from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ai.tools.schemas import ToolCall, ToolDefinition, ToolResult


class ToolRegistry:
    """Allowlisted tool definitions with validation before execution."""

    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}

    def register(self, definition: ToolDefinition) -> None:
        if not definition.name or definition.name in self._tools:
            raise ValueError(f"Invalid or duplicate tool name: {definition.name!r}")
        self._tools[definition.name] = definition

    def schemas(self) -> list[dict[str, Any]]:
        return [
            {
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters,
                },
            }
            for tool in self._tools.values()
        ]

    def execute(self, call: ToolCall) -> ToolResult:
        tool = self._tools.get(call.name)
        if tool is None:
            return ToolResult("rejected", f"Tool {call.name!r} is not available.")
        if not isinstance(call.arguments, Mapping):
            return ToolResult("rejected", "Tool arguments must be an object.")
        try:
            arguments = tool.validate(call.arguments)
        except ValueError as error:
            return ToolResult("rejected", str(error))
        if tool.requires_confirmation and not call.confirmed_by_user:
            return ToolResult(
                "confirmation_required",
                "Explicit user confirmation is required before this operation.",
            )
        return tool.handler(arguments)
