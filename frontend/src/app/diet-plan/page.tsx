"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

type PlanType = "daily" | "weekly";

type NutritionSummary = {
  gender: string;
  age: number;
  height_cm: number | null;
  height_feet: number | null;
  height_inches: number | null;
  height_unit: string;
  weight_kg: number;
  target_weight_kg: number | null;
  primary_goal: string;
  activity_level: string;
  dietary_preferences: string[];
  allergies: string[];
  meals_per_day: string;
  weekly_grocery_budget: string;
  water_intake_goal_liters: number;
};

type MealItem = {
  type: "meal" | "snack";
  slot: string;
  time: string;
  name: string;
  description: string;
  ingredients: string[];
  prep_time_minutes: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

type DayPlan = {
  day_number: number;
  day_label: string;
  total_calories: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  meals: MealItem[];
};

type GeneratedDietPlanContent = {
  summary: string;
  estimated_daily_calories: number;
  estimated_daily_macros: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
  };
  hydration_liters: number;
  days: DayPlan[];
  notes: string[];
  disclaimer: string;
};

type SavedDietPlan = {
  id: string;
  plan_type: PlanType;
  plan_settings: Record<string, unknown>;
  diet_plan: GeneratedDietPlanContent;
  created_at: string;
};

type GenerationMeta = {
  provider: string;
  model: string;
  used_fallback: boolean;
  fallback_from?: string | null;
  latency_ms?: number;
};

export default function DietPlanSelectionPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<NutritionSummary | null>(null);

  // Plan configuration state
  const [planType, setPlanType] = useState<PlanType>("weekly");
  const [mealCount, setMealCount] = useState<number>(3);
  const [includeSnacks, setIncludeSnacks] = useState<boolean>(true);
  const [snackCount, setSnackCount] = useState<number>(1);
  const [calorieFocus, setCalorieFocus] = useState<string>("balanced");

  // Generation & display state
  const [isGenerating, setIsGenerating] = useState(false);
  const [activePlan, setActivePlan] = useState<SavedDietPlan | null>(null);
  const [generationMeta, setGenerationMeta] = useState<GenerationMeta | null>(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  useEffect(() => {
    async function loadInitialData() {
      setLoading(true);
      setErrorMessage(null);

      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.user) {
        router.replace("/login");
        return;
      }

      const uid = session.user.id;
      const token = session.access_token;
      setAccessToken(token);

      // Fetch saved nutrition assessment
      const { data: assessmentData, error: assessmentError } = await supabase
        .from("nutrition_assessments")
        .select("*")
        .eq("user_id", uid)
        .maybeSingle();

      if (assessmentError) {
        setErrorMessage(`Could not load nutrition assessment: ${assessmentError.message}`);
      } else if (assessmentData) {
        setAssessment(assessmentData);
        if (assessmentData.meals_per_day) {
          const parsedMeals = parseInt(assessmentData.meals_per_day, 10);
          if (!isNaN(parsedMeals) && parsedMeals >= 2 && parsedMeals <= 5) {
            setMealCount(parsedMeals);
          }
        }
      }

      // Best-effort load of the user's most recently saved diet plan
      try {
        const latestRes = await fetch(`${apiUrl}/api/diet-plans?limit=1`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (latestRes.ok) {
          const plans: SavedDietPlan[] = await latestRes.json();
          if (plans.length > 0 && plans[0].diet_plan?.days?.length) {
            setActivePlan(plans[0]);
            setSelectedDayIndex(0);
          }
        }
      } catch {
        // Backend may be stopped while viewing saved assessment; do not block initial load.
      }

      setLoading(false);
    }

    loadInitialData();
  }, [router, apiUrl]);

  const handleGenerate = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!assessment) {
      setErrorMessage(
        "Please complete your Nutrition Assessment before generating a personalized diet plan."
      );
      return;
    }

    // Refresh token cleanly before calling the backend
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const token = session?.access_token || accessToken;
    if (!token) {
      router.replace("/login");
      return;
    }

    setIsGenerating(true);
    try {
      const response = await fetch(`${apiUrl}/api/diet-plans/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          plan_type: planType,
          meal_count: mealCount,
          include_snacks: includeSnacks,
          snack_count: includeSnacks ? snackCount : 0,
          calorie_focus: calorieFocus,
        }),
      });

      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const detail =
          body && typeof body.detail === "string"
            ? body.detail
            : `Failed to generate diet plan (HTTP ${response.status}).`;
        throw new Error(detail);
      }

      const saved: SavedDietPlan = body.saved_plan;
      setActivePlan(saved);
      setSelectedDayIndex(0);
      setGenerationMeta({
        provider: body.provider,
        model: body.model,
        used_fallback: Boolean(body.used_fallback),
        fallback_from: body.fallback_from,
        latency_ms: body.latency_ms,
      });
      setSuccessMessage(
        `Your personalized ${saved.plan_type} diet plan has been generated and saved to your account.`
      );
      setTimeout(() => {
        document.getElementById("generated-plan")?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to reach the FoodBridge AI backend. Please try again.";
      setErrorMessage(msg);
    } finally {
      setIsGenerating(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center font-sans text-slate-600">
        <div className="flex items-center gap-2 text-sm">
          <span className="h-4 w-4 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
          Loading diet plan preferences...
        </div>
      </div>
    );
  }

  const formatHeight = () => {
    if (!assessment) return "Not set";
    if (assessment.height_unit === "ft_in") {
      return `${assessment.height_feet ?? 0} ft ${assessment.height_inches ?? 0} in`;
    }
    return assessment.height_cm ? `${assessment.height_cm} cm` : "Not set";
  };

  const activeDays = activePlan?.diet_plan?.days || [];
  const currentDay = activeDays[selectedDayIndex] || activeDays[0] || null;

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 pb-16">
      {/* Top Navigation */}
      <header className="h-16 border-b border-slate-200 bg-white px-6 sm:px-8 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white font-bold text-lg shadow-xs">
              F
            </div>
            <span className="text-lg font-bold tracking-tight text-slate-900">FoodBridge AI</span>
          </Link>
          <span className="text-slate-300">/</span>
          <span className="text-sm font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
            Diet Plan Configuration
          </span>
        </div>

        <Link
          href="/"
          className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
        >
          Back to Dashboard
        </Link>
      </header>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-8 space-y-6">
        {/* Header Title Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Personalized Diet Plan Selection
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Select your planning horizon, meal cadence, and dietary schedule tailored to your health assessment.
            </p>
          </div>
          <Link
            href="/nutrition"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 bg-white border border-emerald-200 px-3.5 py-2 rounded-lg shadow-2xs hover:bg-emerald-50/50 transition-colors self-start sm:self-auto"
          >
            <span>⚙</span> Edit Nutrition Assessment
          </Link>
        </div>

        {/* Status Banners */}
        {errorMessage && (
          <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-xs font-medium text-rose-800 flex items-start justify-between gap-3">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {successMessage && (
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800 flex items-start justify-between gap-3">
            <span>{successMessage}</span>
            <button
              type="button"
              onClick={() => setSuccessMessage(null)}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* Nutrition Assessment Summary Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${assessment ? "bg-emerald-500" : "bg-amber-400"}`}
              />
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                Active Nutrition Profile Snapshot
              </h2>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                assessment
                  ? "text-emerald-700 bg-emerald-50"
                  : "text-amber-700 bg-amber-50"
              }`}
            >
              {assessment ? "Loaded from Supabase" : "Assessment Required"}
            </span>
          </div>

          {!assessment ? (
            <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
              <p>No saved nutrition assessment found yet. Complete it once so AI can personalize your meals safely.</p>
              <Link
                href="/nutrition"
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shrink-0 text-center"
              >
                Complete Assessment →
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 block text-[11px] font-medium uppercase">Goal</span>
                <span className="font-bold text-slate-900 text-sm capitalize mt-0.5 block truncate">
                  {assessment.primary_goal ? assessment.primary_goal.replace(/_/g, " ") : "General Vitality"}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 block text-[11px] font-medium uppercase">Biometrics</span>
                <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                  {assessment.weight_kg} kg • {formatHeight()}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 block text-[11px] font-medium uppercase">Diet Pattern</span>
                <span className="font-bold text-slate-900 text-sm mt-0.5 block truncate">
                  {assessment.dietary_preferences?.length
                    ? assessment.dietary_preferences.join(", ")
                    : "Balanced"}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-400 block text-[11px] font-medium uppercase">Allergies</span>
                <span className="font-bold text-slate-900 text-sm mt-0.5 block truncate">
                  {assessment.allergies?.length ? assessment.allergies.join(", ") : "None reported"}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Plan Configuration Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Card 1: Horizon Selection (Daily vs Weekly) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">1. Choose Plan Horizon</h3>
            <p className="text-xs text-slate-500">
              Select whether you want a single focused daily schedule or a complete multi-day weekly rotation.
            </p>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div
                onClick={() => setPlanType("daily")}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  planType === "daily"
                    ? "border-emerald-600 bg-emerald-50/80 shadow-xs ring-1 ring-emerald-600"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-lg">☀️</span>
                  <span
                    className={`h-4 w-4 rounded-full border flex items-center justify-center text-[10px] ${
                      planType === "daily" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"
                    }`}
                  >
                    {planType === "daily" ? "✓" : ""}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 mt-2">Daily Plan</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Single day with hourly timing, macros, and prep guide.
                </div>
              </div>

              <div
                onClick={() => setPlanType("weekly")}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  planType === "weekly"
                    ? "border-emerald-600 bg-emerald-50/80 shadow-xs ring-1 ring-emerald-600"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-lg">📅</span>
                  <span
                    className={`h-4 w-4 rounded-full border flex items-center justify-center text-[10px] ${
                      planType === "weekly" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"
                    }`}
                  >
                    {planType === "weekly" ? "✓" : ""}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 mt-2">Weekly Plan</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  7-day diverse rotation tailored to your preferences.
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Meal Count & Cadence */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">2. Main Meals Frequency</h3>
            <p className="text-xs text-slate-500">
              How many primary meals would you like scheduled throughout the day?
            </p>

            <div className="grid grid-cols-4 gap-2 pt-1">
              {[2, 3, 4, 5].map((count) => {
                const isSelected = mealCount === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setMealCount(count)}
                    className={`py-3 px-2 rounded-xl text-center border transition-all ${
                      isSelected
                        ? "border-emerald-600 bg-emerald-600 text-white font-bold shadow-xs"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-semibold"
                    }`}
                  >
                    <div className="text-sm">{count}</div>
                    <div className="text-[10px] opacity-80 font-normal">Meals</div>
                  </button>
                );
              })}
            </div>

            <div className="text-[11px] text-slate-400">
              {mealCount === 2 && "• Brunch & Dinner focus (ideal for intermittent fasting)."}
              {mealCount === 3 && "• Traditional Breakfast, Lunch, and Dinner distribution."}
              {mealCount === 4 && "• Breakfast, Lunch, Post-workout meal, and Dinner."}
              {mealCount === 5 && "• Grazing style smaller meals every 3-4 hours."}
            </div>
          </div>
        </div>

        {/* Snacks & Nutritional Nuances */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">3. Snacks & Mid-Day Boosters</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Include healthy snacks between meals to sustain metabolism and focus.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={includeSnacks}
                onChange={(e) => setIncludeSnacks(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>

          {includeSnacks && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-700">Snacks per day:</span>
                <div className="flex gap-2">
                  {[1, 2, 3].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSnackCount(s)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        snackCount === s
                          ? "bg-emerald-600 border-emerald-600 text-white shadow-2xs"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {s} {s === 1 ? "Snack" : "Snacks"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-700">Calorie Focus:</span>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "light", label: "Light (< 150 kcal)" },
                    { id: "balanced", label: "Balanced (150-250 kcal)" },
                    { id: "protein_rich", label: "Protein Heavy (15g+ protein)" },
                  ].map((cf) => (
                    <button
                      key={cf.id}
                      type="button"
                      onClick={() => setCalorieFocus(cf.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        calorieFocus === cf.id
                          ? "bg-emerald-600 border-emerald-600 text-white shadow-2xs"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {cf.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Action Button */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4 bg-emerald-900 text-white p-6 rounded-2xl shadow-md">
          <div className="space-y-0.5">
            <h4 className="text-sm font-bold">Ready to generate your personalized plan?</h4>
            <p className="text-xs text-emerald-200">
              Generating a {planType} plan with {mealCount} meals {includeSnacks ? `+ ${snackCount} snack(s)` : ""} using AI and your saved assessment.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating || !assessment}
            className="w-full sm:w-auto px-7 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-lg transition-all focus:outline-none focus:ring-2 focus:ring-emerald-300 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 shrink-0"
          >
            {isGenerating ? (
              <>
                <span className="h-4 w-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                Generating {planType === "weekly" ? "7-Day" : "Daily"} Plan...
              </>
            ) : (
              <>
                <span>✨</span> Generate {planType === "daily" ? "Daily" : "Weekly"} Diet Plan
              </>
            )}
          </button>
        </div>

        {/* Real Generated / Saved Plan View */}
        {activePlan && activePlan.diet_plan && currentDay && (
          <div
            id="generated-plan"
            className="bg-white rounded-2xl border-2 border-emerald-500 shadow-md p-6 space-y-5 transition-all"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-2.5">
                <span className="text-emerald-600 text-lg mt-0.5">🥗</span>
                <div>
                  <h3 className="text-base font-bold text-slate-900 capitalize">
                    Your Saved {activePlan.plan_type} Diet Plan
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{activePlan.diet_plan.summary}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                  Saved to Supabase
                </span>
                {(generationMeta?.provider || typeof activePlan.plan_settings?.provider === "string") && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium">
                    {(generationMeta?.provider || String(activePlan.plan_settings?.provider)).toUpperCase()}
                    {(generationMeta?.used_fallback || Boolean(activePlan.plan_settings?.used_fallback))
                      ? " (fallback)"
                      : ""}
                  </span>
                )}
              </div>
            </div>

            {/* Daily Macro Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-100">
                <span className="text-emerald-700 text-[10px] font-semibold uppercase block">Est. Calories</span>
                <span className="text-base font-bold text-slate-900">{currentDay.total_calories} kcal</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-500 text-[10px] font-semibold uppercase block">Protein</span>
                <span className="text-base font-bold text-slate-900">{currentDay.total_protein_g} g</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-500 text-[10px] font-semibold uppercase block">Carbs</span>
                <span className="text-base font-bold text-slate-900">{currentDay.total_carbs_g} g</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-slate-500 text-[10px] font-semibold uppercase block">Fat</span>
                <span className="text-base font-bold text-slate-900">{currentDay.total_fat_g} g</span>
              </div>
            </div>

            {/* Day Tabs for Weekly Plans */}
            {activeDays.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {activeDays.map((day, idx) => (
                  <button
                    key={day.day_number}
                    type="button"
                    onClick={() => setSelectedDayIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      idx === selectedDayIndex
                        ? "bg-emerald-600 border-emerald-600 text-white shadow-2xs"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    Day {day.day_number}
                  </button>
                ))}
              </div>
            )}

            {/* Meals List */}
            <div className="space-y-3">
              {currentDay.meals.map((item, idx) => {
                const isSnack = item.type === "snack";
                return (
                  <div
                    key={`${item.slot}-${idx}`}
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                      isSnack
                        ? "border-dashed border-emerald-200 bg-emerald-50/30"
                        : "border-slate-100 bg-slate-50/70"
                    }`}
                  >
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">
                        {item.slot} • {item.time} • {item.prep_time_minutes} min
                      </span>
                      <div className="text-sm font-semibold text-slate-900">{item.name}</div>
                      {item.description && (
                        <p className="text-xs text-slate-600">{item.description}</p>
                      )}
                      {item.ingredients?.length > 0 && (
                        <p className="text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-600">Ingredients:</span>{" "}
                          {item.ingredients.join(", ")}
                        </p>
                      )}
                      <div className="text-xs text-slate-500 pt-0.5 font-medium">
                        {item.calories} kcal • {item.protein_g}g Protein • {item.carbs_g}g Carbs • {item.fat_g}g Fat
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full self-start shrink-0 ${
                        isSnack
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-slate-200/70 text-slate-600"
                      }`}
                    >
                      {isSnack ? "Snack" : "Meal"}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Notes */}
            {activePlan.diet_plan.notes?.length > 0 && (
              <div className="rounded-xl bg-slate-50 border border-slate-100 p-4 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Helpful Notes
                </div>
                <ul className="list-disc list-inside text-xs text-slate-600 space-y-1">
                  {activePlan.diet_plan.notes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Footer & Disclaimer */}
            <div className="pt-3 border-t border-slate-100 space-y-2 text-[11px] text-slate-500">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Est. Daily Target: ~{activePlan.diet_plan.estimated_daily_calories} kcal • Hydration:{" "}
                  {activePlan.diet_plan.hydration_liters} L/day
                </span>
                <span>
                  Generated: {new Date(activePlan.created_at).toLocaleString()}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 italic">
                {activePlan.diet_plan.disclaimer}
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
