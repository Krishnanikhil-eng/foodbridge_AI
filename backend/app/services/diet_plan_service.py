from __future__ import annotations

import json
import re
from typing import Any

from pydantic import ValidationError

from app.schemas.diet_plan import DietPlanGenerateRequest, GeneratedDietPlanContent
from app.services.ai_service import AIResponse, get_ai_service

_DISCLAIMER = (
    "Nutrition values, calorie targets, and meal suggestions are AI-generated estimates "
    "for informational purposes only and are not medical prescriptions. Consult a registered "
    "dietitian or physician for medical conditions."
)

_SYSTEM_PROMPT = (
    "You are FoodBridge AI, a nutrition planning assistant. "
    "Generate practical, balanced meal plans strictly matching the requested JSON schema. "
    "Return ONLY valid JSON with no markdown fences and no extra commentary. "
    "SAFETY RULES: "
    "(1) Strictly EXCLUDE every reported allergy and common derivative ingredients. "
    "(2) Strictly FOLLOW all dietary preferences (e.g., Vegetarian, Vegan, Eggetarian, Halal, Gluten-Free, Dairy-Free). "
    "(3) Avoid disliked foods. "
    "(4) Adapt ingredients thoughtfully for any reported health conditions or medication notes. "
    "(5) Frame all nutrition numbers as approximate estimates, never medical prescriptions."
)


def _estimate_daily_calories(assessment: dict[str, Any]) -> int:
    """Rough Mifflin-St Jeor estimate to ground the AI prompt (not a medical prescription)."""
    weight_kg = float(assessment.get("weight_kg") or 70)
    age = int(assessment.get("age") or 28)
    gender = str(assessment.get("gender") or "").lower()

    height_cm = assessment.get("height_cm")
    if not height_cm:
        feet = float(assessment.get("height_feet") or 5)
        inches = float(assessment.get("height_inches") or 7)
        height_cm = (feet * 12 + inches) * 2.54
    height_cm = float(height_cm)

    if gender == "male":
        bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age + 5
    elif gender == "female":
        bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age - 161
    else:
        bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age - 78

    activity_multipliers = {
        "sedentary": 1.2,
        "lightly_active": 1.375,
        "moderately_active": 1.55,
        "very_active": 1.725,
    }
    mult = activity_multipliers.get(str(assessment.get("activity_level") or ""), 1.375)
    tdee = bmr * mult

    goal = str(assessment.get("primary_goal") or "").lower()
    if goal == "weight_loss":
        target = tdee - 400
    elif goal == "muscle_gain":
        target = tdee + 300
    elif goal == "athletic_perf":
        target = tdee + 200
    else:
        target = tdee

    return int(max(1200, min(4200, round(target / 10) * 10)))


def _build_prompt(
    assessment: dict[str, Any],
    request: DietPlanGenerateRequest,
    estimated_calories: int,
) -> str:
    day_count = 1 if request.plan_type == "daily" else 7
    effective_snacks = request.snack_count if request.include_snacks else 0
    snack_focus_map = {
        "light": "light snacks (< 150 kcal each)",
        "balanced": "balanced snacks (150-250 kcal each)",
        "protein_rich": "protein-rich snacks (15g+ protein each)",
    }

    diets = ", ".join(assessment.get("dietary_preferences") or []) or "No specific restriction"
    allergies = ", ".join(assessment.get("allergies") or []) or "None"
    conditions = ", ".join(assessment.get("health_conditions") or []) or "None"
    cuisines = ", ".join(assessment.get("preferred_cuisines") or []) or "Any"
    disliked = assessment.get("disliked_foods") or "None"
    med_notes = assessment.get("medications_notes") or "None"
    water_l = float(assessment.get("water_intake_goal_liters") or 2.5)
    budget = assessment.get("weekly_grocery_budget") or "moderate"
    cook_time = assessment.get("cooking_time_available") or "30_mins"
    goal = str(assessment.get("primary_goal") or "maintenance").replace("_", " ")

    return f"""Create a personalized {request.plan_type} diet plan as strict JSON.

USER NUTRITION ASSESSMENT:
- Goal: {goal}
- Estimated Daily Calorie Target (approximate): {estimated_calories} kcal
- Activity Level: {assessment.get("activity_level") or "lightly_active"}
- Dietary Preferences (MUST follow): {diets}
- Allergies (STRICTLY exclude): {allergies}
- Disliked Foods (avoid): {disliked}
- Health Conditions: {conditions}
- Medication / Doctor Notes: {med_notes}
- Hydration Target: {water_l} L/day
- Grocery Budget: {budget}
- Max Cooking Time per Meal: {cook_time}
- Preferred Cuisines: {cuisines}

PLAN REQUIREMENTS:
- Total days: {day_count} (day_number 1..{day_count})
- Per day: EXACTLY {request.meal_count} main meals (type: "meal") and EXACTLY {effective_snacks} snacks (type: "snack").
- Snack guidance: {snack_focus_map.get(request.calorie_focus, "balanced snacks (150-250 kcal each)") if effective_snacks > 0 else "No snacks"}.
- Keep ingredient lists concise (3-6 practical items per meal) and vary meals across days for weekly plans.

EXACT JSON SCHEMA:
{{
  "summary": "Brief 1-2 sentence overview tailored to the user's goal and preferences.",
  "estimated_daily_calories": {estimated_calories},
  "estimated_daily_macros": {{
    "calories": {estimated_calories},
    "protein_g": 120,
    "carbs_g": 180,
    "fat_g": 60
  }},
  "hydration_liters": {water_l},
  "days": [
    {{
      "day_number": 1,
      "day_label": "Day 1",
      "total_calories": {estimated_calories},
      "total_protein_g": 120,
      "total_carbs_g": 180,
      "total_fat_g": 60,
      "meals": [
        {{
          "type": "meal",
          "slot": "Breakfast",
          "time": "8:00 AM",
          "name": "Meal Name",
          "description": "One short sentence describing the meal.",
          "ingredients": ["item 1", "item 2", "item 3"],
          "prep_time_minutes": 15,
          "calories": 450,
          "protein_g": 28,
          "carbs_g": 50,
          "fat_g": 14
        }}
      ]
    }}
  ],
  "notes": ["1-3 concise prep or dietary tips"],
  "disclaimer": "{_DISCLAIMER}"
}}"""


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse JSON directly or strip optional markdown fences if returned by a model."""
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if not match:
            raise ValueError("AI response did not contain valid JSON.")
        parsed = json.loads(match.group(0))
    if not isinstance(parsed, dict):
        raise ValueError("AI response JSON must be an object.")
    return parsed


class DietPlanGenerationError(Exception):
    """Raised when AI output fails parsing or schema validation."""


async def generate_diet_plan_from_assessment(
    assessment: dict[str, Any],
    request: DietPlanGenerateRequest,
) -> tuple[GeneratedDietPlanContent, AIResponse]:
    """Generate and validate a structured diet plan using Gemini (with Groq fallback)."""
    estimated_calories = _estimate_daily_calories(assessment)
    prompt = _build_prompt(assessment, request, estimated_calories)

    # Weekly 7-day plans generate larger JSON, so allow extra time.
    timeout = 60.0 if request.plan_type == "weekly" else 35.0
    ai_response = await get_ai_service().generate_nutrition(
        prompt=prompt,
        system_prompt=_SYSTEM_PROMPT,
        json_mode=True,
        timeout=timeout,
    )

    try:
        parsed = _extract_json_object(ai_response.text)
        validated = GeneratedDietPlanContent.model_validate(parsed)
    except (ValueError, ValidationError) as exc:
        raise DietPlanGenerationError(f"Generated diet plan failed validation: {exc}") from exc

    expected_days = 1 if request.plan_type == "daily" else 7
    if len(validated.days) != expected_days:
        raise DietPlanGenerationError(
            f"Expected {expected_days} day(s) for a {request.plan_type} plan, "
            f"but received {len(validated.days)}."
        )

    # Always ensure non-medical estimate disclaimer is present.
    validated.disclaimer = _DISCLAIMER
    return validated, ai_response
