import {
  type MarketplaceAdapter,
  UnavailableMarketplaceAdapter,
} from "../../integrations/gharvest/marketplace.js";
import { ToolRegistry } from "./registry.js";
import type { ToolResult } from "./schemas.js";
import { validatePublishListing } from "./validators.js";

export function createToolRegistry(
  marketplace?: MarketplaceAdapter,
): ToolRegistry {
  const adapter = marketplace ?? new UnavailableMarketplaceAdapter();
  const registry = new ToolRegistry();

  const publishListing = (argumentsObj: Record<string, unknown>): ToolResult => {
    const outcome = adapter.publishListing({
      crop: argumentsObj.crop as string,
      quantity: argumentsObj.quantity as number,
      price: argumentsObj.price as number,
    });
    if (outcome.status === "unavailable") {
      return {
        status: "unavailable",
        message: outcome.message || "The GHarvest marketplace is not connected.",
        data: {},
      };
    }
    const data: Record<string, unknown> = outcome.listingId
      ? { listing_id: outcome.listingId }
      : {};
    return {
      status: "succeeded",
      message: outcome.message || "Listing published.",
      data,
    };
  };

  registry.register({
    name: "publish_produce_listing",
    description: "Publish a farmer-confirmed produce listing on GHarvest.",
    parameters: {
      type: "object",
      properties: {
        crop: { type: "string", minLength: 1, maxLength: 80 },
        quantity: { type: "integer", minimum: 1 },
        price: { type: "number", exclusiveMinimum: 0 },
      },
      required: ["crop", "quantity", "price"],
      additionalProperties: false,
    },
    validate: validatePublishListing,
    handler: publishListing,
    requiresConfirmation: true,
  });

  return registry;
}
