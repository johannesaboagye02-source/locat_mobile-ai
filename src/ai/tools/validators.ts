export function validatePublishListing(
  argumentsObj: Record<string, unknown>,
): { crop: string; quantity: number; price: number } {
  const keys = Object.keys(argumentsObj);
  if (
    keys.length !== 3 ||
    !keys.includes("crop") ||
    !keys.includes("quantity") ||
    !keys.includes("price")
  ) {
    throw new Error("Provide only crop, quantity, and price.");
  }

  const { crop, quantity, price } = argumentsObj;
  if (
    typeof crop !== "string" ||
    !crop.trim() ||
    crop.trim().length > 80
  ) {
    throw new Error("Crop must be a non-empty name under 80 characters.");
  }
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity <= 0
  ) {
    throw new Error("Quantity must be a positive whole number.");
  }
  if (
    typeof price !== "number" ||
    !Number.isFinite(price) ||
    price <= 0
  ) {
    throw new Error("Price must be a positive finite amount.");
  }

  return { crop: crop.trim(), quantity, price };
}
