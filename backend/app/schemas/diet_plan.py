from datetime import datetime
from typing import Any, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

PlanType = Literal["daily", "weekly"]
CalorieFocus = Literal["light", "balanced", "protein_rich"]


class PlanSettings(BaseModel):
    """Matches the Diet Plan Selection UI settings while allowing future extensions."""

    model_config = ConfigDict(extra="allow")

    meal_count: int = Field(default=3, ge=1, le=8)
    include_snacks: bool = True
    snack_count: int = Field(default=1, ge=0, le=5)
    calorie_focus: CalorieFocus = "balanced"


class DietPlanCreate(BaseModel):
    """Request body for saving a diet plan for the authenticated user."""

    plan_type: PlanType
    plan_settings: PlanSettings = Field(default_factory=PlanSettings)
    diet_plan: dict[str, Any] = Field(default_factory=dict)


class DietPlanResponse(BaseModel):
    """Response representation of a saved diet plan."""

    id: UUID
    user_id: UUID
    plan_type: PlanType
    plan_settings: dict[str, Any]
    diet_plan: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class DietPlanGenerateRequest(BaseModel):
    """Request body for AI diet plan generation matching /diet-plan UI controls."""

    plan_type: PlanType = "weekly"
    meal_count: int = Field(default=3, ge=2, le=5)
    include_snacks: bool = True
    snack_count: int = Field(default=1, ge=0, le=3)
    calorie_focus: CalorieFocus = "balanced"


class MacroEstimate(BaseModel):
    calories: int = Field(ge=0)
    protein_g: int = Field(ge=0)
    carbs_g: int = Field(ge=0)
    fat_g: int = Field(ge=0)


class MealItem(BaseModel):
    type: Literal["meal", "snack"] = "meal"
    slot: str = Field(min_length=1)
    time: str = Field(min_length=1)
    name: str = Field(min_length=1)
    description: str = ""
    ingredients: list[str] = Field(default_factory=list)
    prep_time_minutes: int = Field(default=20, ge=0, le=240)
    calories: int = Field(ge=0)
    protein_g: int = Field(ge=0)
    carbs_g: int = Field(ge=0)
    fat_g: int = Field(ge=0)


class DayPlan(BaseModel):
    day_number: int = Field(ge=1, le=7)
    day_label: str = Field(min_length=1)
    total_calories: int = Field(ge=0)
    total_protein_g: int = Field(ge=0)
    total_carbs_g: int = Field(ge=0)
    total_fat_g: int = Field(ge=0)
    meals: list[MealItem] = Field(min_length=1)


class GeneratedDietPlanContent(BaseModel):
    summary: str = Field(min_length=1)
    estimated_daily_calories: int = Field(ge=800, le=6000)
    estimated_daily_macros: MacroEstimate
    hydration_liters: float = Field(ge=0.5, le=10.0)
    days: list[DayPlan] = Field(min_length=1, max_length=7)
    notes: list[str] = Field(default_factory=list)
    disclaimer: str = (
        "Nutrition values, calorie targets, and meal suggestions are AI-generated estimates "
        "for informational purposes only and are not medical prescriptions."
    )


class DietPlanGenerateResponse(BaseModel):
    """Response returned after generating and saving a personalized diet plan."""

    saved_plan: DietPlanResponse
    provider: str
    model: str
    used_fallback: bool = False
    fallback_from: Optional[str] = None
    latency_ms: int
