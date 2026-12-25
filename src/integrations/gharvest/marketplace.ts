export interface PublishListingResult {
  status: "published" | "unavailable";
  listingId?: string | null;
  message?: string | null;
}

export interface PublishListingArgs {
  crop: string;
  quantity: number;
  price: number;
}

export interface MarketplaceAdapter {
  publishListing(args: PublishListingArgs): PublishListingResult;
}

/**
 * Default adapter until a real GHarvest marketplace API is provided.
 */
export class UnavailableMarketplaceAdapter implements MarketplaceAdapter {
  publishListing(_args: PublishListingArgs): PublishListingResult {
    return {
      status: "unavailable",
      message: "The GHarvest marketplace is not connected.",
    };
  }
}
