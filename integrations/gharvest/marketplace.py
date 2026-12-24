from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Protocol


@dataclass(frozen=True)
class PublishListingResult:
    status: Literal["published", "unavailable"]
    listing_id: str | None = None
    message: str | None = None


class MarketplaceAdapter(Protocol):
    def publish_listing(
        self, *, crop: str, quantity: int, price: int | float
    ) -> PublishListingResult: ...


class UnavailableMarketplaceAdapter:
    """Default adapter until a real GHarvest marketplace API is provided."""

    def publish_listing(
        self, *, crop: str, quantity: int, price: int | float
    ) -> PublishListingResult:
        return PublishListingResult(
            status="unavailable",
            message="The GHarvest marketplace is not connected.",
        )
