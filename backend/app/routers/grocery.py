from datetime import date, datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError

from app.auth import AuthenticatedContext, get_current_user_context
from app.schemas.grocery import (
    BarcodeProductResponse,
    ExpiryParseRequest,
    ExpiryParseResponse,
    GroceryItemCreate,
    GroceryItemResponse,
    GroceryItemUpdate,
    validate_quantity_for_unit,
)
from app.services.barcode_service import BarcodeLookupError, lookup_barcode_open_food_facts
from app.services.expiry_parser import parse_expiry_text

router = APIRouter(prefix="/api/grocery", tags=["Smart Grocery"])

TABLE_NAME = "grocery_items"


def _enrich_item(row: dict) -> dict:
    """Compute days_until_expiry and expiry_status for UI display and future alerts."""
    enriched = dict(row)
    raw_expiry = row.get("expiry_date")
    notify_days = int(row.get("notify_days_before") or 3)

    if not raw_expiry:
        enriched["days_until_expiry"] = None
        enriched["expiry_status"] = "no_date"
        return enriched

    exp_date = date.fromisoformat(raw_expiry) if isinstance(raw_expiry, str) else raw_expiry
    today = datetime.now(timezone.utc).date()
    delta = (exp_date - today).days
    enriched["days_until_expiry"] = delta

    if delta < 0:
        enriched["expiry_status"] = "expired"
    elif delta <= notify_days:
        enriched["expiry_status"] = "expiring_soon"
    else:
        enriched["expiry_status"] = "fresh"

    return enriched


@router.get("/barcode/{barcode}", response_model=BarcodeProductResponse)
async def lookup_barcode(
    barcode: str,
    _ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Look up product details from Open Food Facts using a scanned barcode."""
    try:
        return await lookup_barcode_open_food_facts(barcode)
    except BarcodeLookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        )


@router.post("/parse-expiry", response_model=ExpiryParseResponse)
def parse_expiry(
    payload: ExpiryParseRequest,
    _ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Parse OCR package label text for EXP, Best Before, Use By, or MFD dates."""
    return parse_expiry_text(payload.raw_text)


@router.post("/items", response_model=GroceryItemResponse, status_code=status.HTTP_201_CREATED)
def create_grocery_item(
    payload: GroceryItemCreate,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Save a confirmed grocery item into the authenticated user's inventory."""
    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        "user_id": ctx.user_id,
        "barcode": payload.barcode.strip() if payload.barcode else None,
        "product_name": payload.product_name.strip(),
        "brand": payload.brand.strip() if payload.brand else None,
        "category": payload.category.strip() if payload.category else None,
        "quantity": payload.quantity,
        "unit": payload.unit.strip(),
        "image_url": payload.image_url,
        "nutrition_summary": payload.nutrition_summary,
        "expiry_date": payload.expiry_date.isoformat() if payload.expiry_date else None,
        "manufactured_date": payload.manufactured_date.isoformat() if payload.manufactured_date else None,
        "date_label_type": payload.date_label_type,
        "ocr_raw_text": payload.ocr_raw_text,
        "ocr_confidence": payload.ocr_confidence,
        "source": payload.source,
        "status": "active",
        "notify_days_before": payload.notify_days_before,
        "notification_enabled": payload.notification_enabled,
        "updated_at": now_iso,
    }

    try:
        response = ctx.supabase.table(TABLE_NAME).insert(record).execute()
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to save grocery item: {exc.message}",
        )

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Grocery item could not be saved.",
        )

    return _enrich_item(response.data[0])


@router.get("/items", response_model=list[GroceryItemResponse])
def list_grocery_items(
    status_filter: Optional[Literal["active", "consumed", "expired", "discarded"]] = Query(
        default=None, alias="status"
    ),
    limit: int = Query(default=100, ge=1, le=200),
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """List authenticated user's grocery items sorted by earliest expiry date."""
    try:
        query = (
            ctx.supabase.table(TABLE_NAME)
            .select("*")
            .eq("user_id", ctx.user_id)
            .order("expiry_date", desc=False, nullsfirst=False)
            .order("created_at", desc=True)
            .limit(limit)
        )
        if status_filter is not None:
            query = query.eq("status", status_filter)
        response = query.execute()
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch grocery inventory: {exc.message}",
        )

    return [_enrich_item(row) for row in (response.data or [])]


@router.patch("/items/{item_id}", response_model=GroceryItemResponse)
def update_grocery_item(
    item_id: UUID,
    payload: GroceryItemUpdate,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Update an existing grocery item owned by the authenticated user."""
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No update fields provided.",
        )

    # Validate quantity against existing unit if only quantity (without unit) was supplied
    if "quantity" in updates and "unit" not in updates:
        try:
            existing = (
                ctx.supabase.table(TABLE_NAME)
                .select("unit")
                .eq("id", str(item_id))
                .eq("user_id", ctx.user_id)
                .maybe_single()
                .execute()
            )
        except APIError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to verify grocery item: {exc.message}",
            )
        existing_row = existing.data if existing is not None else None
        if not existing_row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Grocery item not found.",
            )
        try:
            updates["quantity"] = validate_quantity_for_unit(
                updates["quantity"], existing_row.get("unit") or "pcs"
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    if "expiry_date" in updates and updates["expiry_date"] is not None:
        updates["expiry_date"] = updates["expiry_date"].isoformat()
    if "manufactured_date" in updates and updates["manufactured_date"] is not None:
        updates["manufactured_date"] = updates["manufactured_date"].isoformat()
    if "product_name" in updates and updates["product_name"] is not None:
        updates["product_name"] = updates["product_name"].strip()
    if "brand" in updates and updates["brand"] is not None:
        updates["brand"] = updates["brand"].strip() or None
    if "category" in updates and updates["category"] is not None:
        updates["category"] = updates["category"].strip() or None

    updates["updated_at"] = datetime.now(timezone.utc).isoformat()

    try:
        response = (
            ctx.supabase.table(TABLE_NAME)
            .update(updates)
            .eq("id", str(item_id))
            .eq("user_id", ctx.user_id)
            .execute()
        )
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to update grocery item: {exc.message}",
        )

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Grocery item not found.",
        )

    return _enrich_item(response.data[0])


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_grocery_item(
    item_id: UUID,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Delete a grocery item owned by the authenticated user."""
    try:
        response = (
            ctx.supabase.table(TABLE_NAME)
            .delete()
            .eq("id", str(item_id))
            .eq("user_id", ctx.user_id)
            .execute()
        )
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to delete grocery item: {exc.message}",
        )

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Grocery item not found.",
        )
    return None
