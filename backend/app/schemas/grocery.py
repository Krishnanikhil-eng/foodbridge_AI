from datetime import date, datetime
from typing import Any, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

DateLabelType = Literal["EXP", "BEST_BEFORE", "USE_BY", "MFD", "UNKNOWN", "MANUAL"]
OcrConfidence = Literal["high", "medium", "low", "manual"]
ItemSource = Literal["barcode_scan", "manual"]
ItemStatus = Literal["active", "consumed", "expired", "discarded"]

DISCRETE_UNITS = {"pcs", "pack"}
ALLOWED_UNITS = {"pcs", "pack", "kg", "g", "L", "ml"}


def validate_quantity_for_unit(quantity: float, unit: str) -> float:
    """Validate quantity consistently across discrete (pcs/pack) and measurable units."""
    if quantity <= 0 or quantity > 10000:
        raise ValueError("Quantity must be greater than 0 and at most 10,000.")
    rounded = round(float(quantity), 2)
    if rounded <= 0:
        raise ValueError("Quantity must be greater than 0.")
    if unit in DISCRETE_UNITS:
        if abs(rounded - round(rounded)) > 1e-6 or rounded < 1:
            raise ValueError(f"Quantity for '{unit}' must be a whole number of at least 1.")
        return float(int(round(rounded)))
    return rounded


class BarcodeProductResponse(BaseModel):
    barcode: str
    found: bool
    source: str = "open_food_facts"
    product_name: Optional[str] = None
    brand: Optional[str] = None
    category: Optional[str] = None
    quantity_text: Optional[str] = None
    image_url: Optional[str] = None
    nutrition_summary: dict[str, Any] = Field(default_factory=dict)
    message: str


class ExpiryParseRequest(BaseModel):
    raw_text: str = Field(..., min_length=1, max_length=4000)


class ExpiryParseResponse(BaseModel):
    raw_text: str
    expiry_date: Optional[date] = None
    manufactured_date: Optional[date] = None
    label_type: DateLabelType = "UNKNOWN"
    confidence: Literal["high", "medium", "low", "none"] = "none"
    needs_confirmation: bool = True
    precision: Literal["day", "month", "none"] = "none"
    candidates: list[date] = Field(default_factory=list)
    message: str


class GroceryItemCreate(BaseModel):
    barcode: Optional[str] = Field(default=None, max_length=64)
    product_name: str = Field(..., min_length=1, max_length=200)
    brand: Optional[str] = Field(default=None, max_length=150)
    category: Optional[str] = Field(default=None, max_length=150)
    quantity: float = Field(default=1.0, gt=0, le=10000)
    unit: str = Field(default="pcs", min_length=1, max_length=32)
    image_url: Optional[str] = Field(default=None, max_length=500)
    nutrition_summary: dict[str, Any] = Field(default_factory=dict)
    expiry_date: Optional[date] = None
    manufactured_date: Optional[date] = None
    date_label_type: DateLabelType = "EXP"
    ocr_raw_text: Optional[str] = Field(default=None, max_length=2000)
    ocr_confidence: OcrConfidence = "manual"
    source: ItemSource = "manual"
    notify_days_before: int = Field(default=3, ge=0, le=90)
    notification_enabled: bool = True

    @field_validator("product_name")
    @classmethod
    def check_product_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Product name is required.")
        return cleaned

    @field_validator("unit")
    @classmethod
    def check_unit(cls, v: str) -> str:
        cleaned = v.strip()
        if cleaned not in ALLOWED_UNITS:
            raise ValueError(f"Unsupported unit '{cleaned}'.")
        return cleaned

    @model_validator(mode="after")
    def check_quantity_unit_match(self) -> "GroceryItemCreate":
        self.quantity = validate_quantity_for_unit(self.quantity, self.unit)
        return self


class GroceryItemUpdate(BaseModel):
    product_name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    brand: Optional[str] = Field(default=None, max_length=150)
    category: Optional[str] = Field(default=None, max_length=150)
    quantity: Optional[float] = Field(default=None, gt=0, le=10000)
    unit: Optional[str] = Field(default=None, min_length=1, max_length=32)
    expiry_date: Optional[date] = None
    manufactured_date: Optional[date] = None
    date_label_type: Optional[DateLabelType] = None
    status: Optional[ItemStatus] = None
    notify_days_before: Optional[int] = Field(default=None, ge=0, le=90)
    notification_enabled: Optional[bool] = None

    @field_validator("product_name")
    @classmethod
    def check_product_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Product name cannot be empty.")
        return cleaned

    @field_validator("unit")
    @classmethod
    def check_unit(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if cleaned not in ALLOWED_UNITS:
            raise ValueError(f"Unsupported unit '{cleaned}'.")
        return cleaned

    @model_validator(mode="after")
    def check_quantity_when_unit_given(self) -> "GroceryItemUpdate":
        if self.quantity is not None and self.unit is not None:
            self.quantity = validate_quantity_for_unit(self.quantity, self.unit)
        elif self.quantity is not None:
            rounded = round(float(self.quantity), 2)
            if rounded <= 0:
                raise ValueError("Quantity must be greater than 0.")
            self.quantity = rounded
        return self


class GroceryItemResponse(BaseModel):
    id: UUID
    user_id: UUID
    barcode: Optional[str] = None
    product_name: str
    brand: Optional[str] = None
    category: Optional[str] = None
    quantity: float
    unit: str
    image_url: Optional[str] = None
    nutrition_summary: dict[str, Any] = Field(default_factory=dict)
    expiry_date: Optional[date] = None
    manufactured_date: Optional[date] = None
    date_label_type: DateLabelType
    ocr_raw_text: Optional[str] = None
    ocr_confidence: OcrConfidence
    source: ItemSource
    status: ItemStatus
    notify_days_before: int
    notification_enabled: bool
    last_notified_at: Optional[datetime] = None
    days_until_expiry: Optional[int] = None
    expiry_status: Literal["expired", "expiring_soon", "fresh", "no_date"] = "no_date"
    created_at: datetime
    updated_at: datetime
