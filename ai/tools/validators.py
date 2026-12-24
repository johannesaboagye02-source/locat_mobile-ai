from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any


def validate_publish_listing(arguments: Mapping[str, Any]) -> dict[str, Any]:
    if set(arguments) != {"crop", "quantity", "price"}:
        raise ValueError("Provide only crop, quantity, and price.")

    crop = arguments["crop"]
    quantity = arguments["quantity"]
    price = arguments["price"]
    if not isinstance(crop, str) or not crop.strip() or len(crop.strip()) > 80:
        raise ValueError("Crop must be a non-empty name under 80 characters.")
    if type(quantity) is not int or quantity <= 0:
        raise ValueError("Quantity must be a positive whole number.")
    if (
        isinstance(price, bool)
        or not isinstance(price, (int, float))
        or not math.isfinite(price)
        or price <= 0
    ):
        raise ValueError("Price must be a positive finite amount.")

    return {"crop": crop.strip(), "quantity": quantity, "price": price}
