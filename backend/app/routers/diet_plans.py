from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError

from app.auth import AuthenticatedContext, get_current_user_context
from app.schemas.diet_plan import (
    DietPlanCreate,
    DietPlanGenerateRequest,
    DietPlanGenerateResponse,
    DietPlanResponse,
    PlanType,
)
from app.services.ai_service import AIProviderError
from app.services.diet_plan_service import (
    DietPlanGenerationError,
    generate_diet_plan_from_assessment,
)

router = APIRouter(prefix="/api/diet-plans", tags=["Diet Plans"])

TABLE_NAME = "diet_plans"
ASSESSMENT_TABLE = "nutrition_assessments"


@router.post("/generate", response_model=DietPlanGenerateResponse, status_code=status.HTTP_201_CREATED)
async def generate_diet_plan(
    payload: DietPlanGenerateRequest,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Fetch the authenticated user's nutrition assessment, generate a diet plan via AI, and save it."""
    # 1. Fetch user's saved nutrition assessment via their RLS-scoped client
    try:
        assessment_res = (
            ctx.supabase.table(ASSESSMENT_TABLE)
            .select("*")
            .eq("user_id", ctx.user_id)
            .maybe_single()
            .execute()
        )
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to load nutrition assessment: {exc.message}",
        )

    assessment = assessment_res.data if assessment_res is not None else None
    if not assessment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Nutrition assessment not found. Please complete your Nutrition Assessment first.",
        )

    # 2. Generate and validate structured diet plan via AIService (Gemini primary, Groq fallback)
    try:
        plan_content, ai_res = await generate_diet_plan_from_assessment(assessment, payload)
    except AIProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI generation failed: {exc}",
        )
    except DietPlanGenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        )

    # 3. Persist the generated plan to public.diet_plans under the user's RLS context
    now_iso = datetime.now(timezone.utc).isoformat()
    plan_settings = {
        "meal_count": payload.meal_count,
        "include_snacks": payload.include_snacks,
        "snack_count": payload.snack_count if payload.include_snacks else 0,
        "calorie_focus": payload.calorie_focus,
        "provider": ai_res.provider,
        "model": ai_res.model,
        "used_fallback": ai_res.used_fallback,
    }
    record = {
        "user_id": ctx.user_id,
        "plan_type": payload.plan_type,
        "plan_settings": plan_settings,
        "diet_plan": plan_content.model_dump(),
        "updated_at": now_iso,
    }

    try:
        insert_res = ctx.supabase.table(TABLE_NAME).insert(record).execute()
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Diet plan was generated but failed to save: {exc.message}",
        )

    if not insert_res.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Diet plan could not be saved.",
        )

    return DietPlanGenerateResponse(
        saved_plan=insert_res.data[0],
        provider=ai_res.provider,
        model=ai_res.model,
        used_fallback=ai_res.used_fallback,
        fallback_from=ai_res.fallback_from,
        latency_ms=ai_res.latency_ms,
    )


@router.post("", response_model=DietPlanResponse, status_code=status.HTTP_201_CREATED)
def save_diet_plan(
    payload: DietPlanCreate,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Save a diet plan associated with the authenticated user."""
    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        "user_id": ctx.user_id,
        "plan_type": payload.plan_type,
        "plan_settings": payload.plan_settings.model_dump(),
        "diet_plan": payload.diet_plan,
        "updated_at": now_iso,
    }

    try:
        response = ctx.supabase.table(TABLE_NAME).insert(record).execute()
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to save diet plan: {exc.message}",
        )

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Diet plan could not be saved.",
        )

    return response.data[0]


@router.get("", response_model=list[DietPlanResponse])
def list_diet_plans(
    plan_type: Optional[PlanType] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """List saved diet plans belonging to the authenticated user (newest first)."""
    try:
        query = (
            ctx.supabase.table(TABLE_NAME)
            .select("*")
            .eq("user_id", ctx.user_id)
            .order("created_at", desc=True)
            .limit(limit)
        )
        if plan_type is not None:
            query = query.eq("plan_type", plan_type)
        response = query.execute()
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to retrieve diet plans: {exc.message}",
        )

    return response.data or []


@router.get("/{plan_id}", response_model=DietPlanResponse)
def get_diet_plan(
    plan_id: UUID,
    ctx: AuthenticatedContext = Depends(get_current_user_context),
):
    """Retrieve a single diet plan owned by the authenticated user."""
    try:
        response = (
            ctx.supabase.table(TABLE_NAME)
            .select("*")
            .eq("id", str(plan_id))
            .eq("user_id", ctx.user_id)
            .maybe_single()
            .execute()
        )
    except APIError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to retrieve diet plan: {exc.message}",
        )

    if response is None or not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Diet plan not found.",
        )

    return response.data
