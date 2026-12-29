from __future__ import annotations

import logging
import re

import httpx

from app.schemas.grocery import BarcodeProductResponse

logger = logging.getLogger(__name__)

_OPEN_FOOD_FACTS_URL = "https://world.openfoodfacts.org/api/v2/product/{barcode}.json"
_REQUEST_HEADERS = {
    "User-Agent": "FoodBridgeAI/1.0 (Smart Grocery Management; +https://foodbridge.ai)"
}


class BarcodeLookupError(Exception):
    """Raised when the external barcode lookup service fails."""


def normalize_barcode(raw_barcode: str) -> str:
    """Strip whitespace and keep alphanumeric barcode characters."""
    cleaned = re.sub(r"[^0-9A-Za-z]", "", raw_barcode.strip())
    return cleaned


async def lookup_barcode_open_food_facts(raw_barcode: str) -> BarcodeProductResponse:
    """Fetch product metadata from Open Food Facts by barcode."""
    barcode = normalize_barcode(raw_barcode)
    if not barcode or len(barcode) < 4:
        return BarcodeProductResponse(
            barcode=raw_barcode.strip(),
            found=False,
            message="Invalid barcode format. Please rescan or enter a valid barcode.",
        )

    url = _OPEN_FOOD_FACTS_URL.format(barcode=barcode)
    fields = (
        "product_name,product_name_en,brands,categories,categories_tags,"
        "quantity,image_front_small_url,image_front_url,nutriments,allergens_tags"
    )
    try:
        async with httpx.AsyncClient(timeout=10.0, headers=_REQUEST_HEADERS) as client:
            response = await client.get(url, params={"fields": fields})
    except httpx.TimeoutException:
        raise BarcodeLookupError("Barcode lookup timed out. You can still enter product details manually.")
    except httpx.RequestError as exc:
        logger.warning("Barcode lookup network error: %s", type(exc).__name__)
        raise BarcodeLookupError("Could not reach product database. You can still enter details manually.")

    if response.status_code == 404:
        return BarcodeProductResponse(
            barcode=barcode,
            found=False,
            message="Product not found in Open Food Facts. You can continue and enter its name manually.",
        )

    if response.status_code >= 400:
        raise BarcodeLookupError(f"Product lookup service returned HTTP {response.status_code}.")

    try:
        data = response.json()
    except ValueError as exc:
        raise BarcodeLookupError("Invalid response from product database.") from exc

    if data.get("status") != 1 or not data.get("product"):
        return BarcodeProductResponse(
            barcode=barcode,
            found=False,
            message="Unknown barcode — not listed in Open Food Facts yet. Enter product details manually.",
        )

    product = data["product"]
    name = (
        product.get("product_name")
        or product.get("product_name_en")
        or ""
    ).strip()
    brand = (product.get("brands") or "").split(",")[0].strip() or None

    raw_categories = (product.get("categories") or "").split(",")
    category = next((c.strip() for c in raw_categories if c.strip()), None)

    quantity_text = (product.get("quantity") or "").strip() or None
    image_url = (
        product.get("image_front_small_url")
        or product.get("image_front_url")
        or None
    )

    nutriments = product.get("nutriments") or {}
    nutrition_summary = {}
    for key, out_key in [
        ("energy-kcal_100g", "calories_100g"),
        ("proteins_100g", "protein_100g"),
        ("carbohydrates_100g", "carbs_100g"),
        ("fat_100g", "fat_100g"),
    ]:
        val = nutriments.get(key)
        if isinstance(val, (int, float)):
            nutrition_summary[out_key] = round(float(val), 1)

    allergens = [
        tag.replace("en:", "")
        for tag in (product.get("allergens_tags") or [])
        if isinstance(tag, str)
    ]
    if allergens:
        nutrition_summary["allergens"] = allergens

    if not name:
        return BarcodeProductResponse(
            barcode=barcode,
            found=False,
            brand=brand,
            category=category,
            quantity_text=quantity_text,
            image_url=image_url,
            nutrition_summary=nutrition_summary,
            message="Product barcode matched, but its name is missing. Please fill in the product name.",
        )

    return BarcodeProductResponse(
        barcode=barcode,
        found=True,
        product_name=name,
        brand=brand,
        category=category,
        quantity_text=quantity_text,
        image_url=image_url,
        nutrition_summary=nutrition_summary,
        message="Product details found automatically.",
    )
