from __future__ import annotations

from typing import Any

from ai.tools.registry import ToolRegistry
from ai.tools.schemas import ToolDefinition, ToolResult
from ai.tools.validators import validate_publish_listing
from integrations.gharvest.marketplace import (
    MarketplaceAdapter,
    UnavailableMarketplaceAdapter,
)


def create_tool_registry(
    marketplace: MarketplaceAdapter | None = None,
) -> ToolRegistry:
    adapter = (
        marketplace if marketplace is not None else UnavailableMarketplaceAdapter()
    )
    registry = ToolRegistry()

    def publish_listing(arguments: dict[str, Any]) -> ToolResult:
        outcome = adapter.publish_listing(**arguments)
        if outcome.status == "unavailable":
            return ToolResult(
                "unavailable",
                outcome.message or "The GHarvest marketplace is not connected.",
            )
        data = {"listing_id": outcome.listing_id} if outcome.listing_id else {}
        return ToolResult("succeeded", outcome.message or "Listing published.", data)

    registry.register(
        ToolDefinition(
            name="publish_produce_listing",
            description="Publish a farmer-confirmed produce listing on GHarvest.",
            parameters={
                "type": "object",
                "properties": {
                    "crop": {"type": "string", "minLength": 1, "maxLength": 80},
                    "quantity": {"type": "integer", "minimum": 1},
                    "price": {"type": "number", "exclusiveMinimum": 0},
                },
                "required": ["crop", "quantity", "price"],
                "additionalProperties": False,
            },
            validate=validate_publish_listing,
            handler=publish_listing,
            requires_confirmation=True,
        )
    )
    return registry
