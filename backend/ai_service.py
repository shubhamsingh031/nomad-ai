"""
NOMAD AI — Gemini AI Travel Intelligence Service (Phase 5)
Handles structured itinerary generation, conversational itinerary edits,
and destination recommendations with multi-model failover and honest fallback.
"""

import os
from typing import TypeVar

from dotenv import load_dotenv
from google import genai
from google.genai import types
from google.genai.errors import APIError
from pydantic import BaseModel, Field

# Load environment variables from backend/.env
load_dotenv()

SchemaT = TypeVar("SchemaT", bound=BaseModel)

ALLOWED_CATEGORIES = {"activities", "food", "transport", "accommodation"}
ALLOWED_TIME_SLOTS = {"Morning", "Afternoon", "Evening", "Flexible"}

# Ordered list of Gemini models tried automatically on 503 (high demand) or 429 (rate limit)
FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-4-hydrogen",
]

TRANSIENT_HTTP_CODES = {429, 500, 502, 503, 504}


class AIServiceError(Exception):
    """Custom exception raised when the AI service cannot complete a request."""


# ---------------------------------------------------------------------------
# 1. STRUCTURED OUTPUT SCHEMAS (Passed to Gemini to enforce valid JSON)
# ---------------------------------------------------------------------------
class AIActivityItem(BaseModel):
    day: int = Field(description="Trip day number starting at 1 up to trip duration.")
    time_slot: str = Field(
        description="Must be one of: Morning, Afternoon, Evening, Flexible."
    )
    title: str = Field(description="Clear, specific name of the activity or booking.")
    category: str = Field(
        description="Must be one of: activities, food, transport, accommodation."
    )
    cost: float = Field(
        description="Realistic estimated cost in the trip currency (0 if free)."
    )


class AIGeneratedPlan(BaseModel):
    overview: str = Field(
        description="2-3 sentence summary explaining the itinerary flow and pacing."
    )
    travel_tips: list[str] = Field(
        description="3 practical, destination-specific tips for the traveler."
    )
    activities: list[AIActivityItem] = Field(
        description="Chronological list of planned activities across all trip days."
    )


class AIModifiedPlan(BaseModel):
    change_summary: str = Field(
        description="1-2 sentences summarizing what was added, removed, or adjusted."
    )
    activities: list[AIActivityItem] = Field(
        description="Complete updated list of activities for the trip."
    )


class AIDestinationOption(BaseModel):
    destination: str = Field(description="City and country name, e.g., Kyoto, Japan.")
    match_reason: str = Field(
        description="Why this destination fits the user's interests, budget, and duration."
    )
    best_season_weather: str = Field(
        description="Typical seasonal climate notes (clearly general, not live forecast)."
    )
    estimated_daily_cost: float = Field(
        description="Approximate daily per-person budget estimate in the requested currency."
    )
    highlights: list[str] = Field(
        description="3 signature experiences or neighborhoods."
    )


class AIDestinationRecommendations(BaseModel):
    recommendations: list[AIDestinationOption] = Field(
        description="Exactly 3 tailored destination options."
    )


# ---------------------------------------------------------------------------
# 2. CLIENT, FAILOVER & SANITIZATION HELPERS
# ---------------------------------------------------------------------------
def _get_client_and_models() -> tuple[genai.Client, list[str]]:
    """Builds a Gemini client (20s timeout) and ordered primary + fallback models."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "paste_your_real_api_key_here":
        raise AIServiceError(
            "GEMINI_API_KEY is missing. Add your real key to E:\\nomad-ai\\backend\\.env."
        )

    primary_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    models_to_try = [primary_model] + [
        m for m in FALLBACK_MODELS if m != primary_model
    ]

    # Timeout is specified in milliseconds (20000 ms = 20 seconds)
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=20000),
    )
    return client, models_to_try


SYSTEM_INSTRUCTION = (
    "You are NOMAD AI, a senior travel planner and itinerary architect. "
    "Create practical, geographically logical schedules with realistic pacing. "
    "All monetary figures are rough planning estimates—never claim they are live prices. "
    "Keep total planned activity costs reasonable relative to the user's stated budget."
)


def _generate_structured(
    prompt_text: str,
    response_schema: type[SchemaT],
    temperature: float = 0.4,
) -> tuple[SchemaT, str]:
    """
    Calls Gemini with structured JSON output and automatically fails over
    across backup models if a temporary 503/429 overload occurs.
    Returns (parsed_schema, model_used).
    """
    client, models_to_try = _get_client_and_models()
    last_error: Exception | None = None

    for model_name in models_to_try:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt_text,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_INSTRUCTION,
                    response_mime_type="application/json",
                    response_schema=response_schema,
                    temperature=temperature,
                ),
            )
            if not response.text:
                raise AIServiceError(f"Model '{model_name}' returned an empty response.")

            parsed = response_schema.model_validate_json(response.text)
            return parsed, model_name

        except APIError as exc:
            last_error = exc
            if exc.code in TRANSIENT_HTTP_CODES:
                continue
            raise AIServiceError(f"Gemini API error ({exc.code}): {exc.message}") from exc

        except AIServiceError as exc:
            last_error = exc
            continue

        except Exception as exc:
            last_error = exc
            continue

    raise AIServiceError(
        f"All Gemini models are temporarily unavailable. Last error: {last_error}"
    )


def _sanitize_activities(
    raw_activities: list[AIActivityItem],
    max_duration: int,
) -> list[dict]:
    """Validates and normalizes AI-generated activities so they match our DB rules."""
    cleaned: list[dict] = []

    for item in raw_activities:
        safe_day = max(1, min(int(item.day), max_duration))

        raw_slot = item.time_slot.strip().title()
        safe_slot = raw_slot if raw_slot in ALLOWED_TIME_SLOTS else "Flexible"

        raw_cat = item.category.strip().lower()
        safe_cat = raw_cat if raw_cat in ALLOWED_CATEGORIES else "activities"

        safe_cost = round(max(0.0, float(item.cost)), 2)
        safe_title = item.title.strip()[:150]
        if not safe_title:
            continue

        cleaned.append(
            {
                "day": safe_day,
                "time_slot": safe_slot,
                "title": safe_title,
                "category": safe_cat,
                "cost": safe_cost,
            }
        )

    cleaned.sort(key=lambda act: act["day"])
    return cleaned


def _build_offline_starter_plan(
    destination: str,
    duration: int,
    budget: float,
    currency: str,
) -> dict:
    """
    Transparent rule-based starter schedule used ONLY when every live Gemini
    endpoint returns 503/429. Explicitly labeled so it is never mistaken for live AI.
    """
    daily_budget = round((budget * 0.85) / max(duration, 1), 2)
    stay_cost = round(daily_budget * 0.45, 2)
    food_cost = round(daily_budget * 0.25, 2)
    activity_cost = round(daily_budget * 0.20, 2)
    transport_cost = round(daily_budget * 0.10, 2)

    activities: list[dict] = []
    for day in range(1, duration + 1):
        activities.extend(
            [
                {
                    "day": day,
                    "time_slot": "Morning",
                    "title": f"{destination} — Historic District & Landmark Walk (Day {day})",
                    "category": "activities",
                    "cost": activity_cost,
                },
                {
                    "day": day,
                    "time_slot": "Afternoon",
                    "title": f"Local Transit & Neighborhood Lunch in {destination}",
                    "category": "food",
                    "cost": food_cost,
                },
                {
                    "day": day,
                    "time_slot": "Evening",
                    "title": f"Local Transit Pass — Day {day}",
                    "category": "transport",
                    "cost": transport_cost,
                },
                {
                    "day": day,
                    "time_slot": "Flexible",
                    "title": f"Accommodation Estimate — Night {day} ({currency})",
                    "category": "accommodation",
                    "cost": stay_cost,
                },
            ]
        )

    return {
        "ai_source": "fallback_503",
        "model_used": "rule-based-fallback",
        "overview": (
            f"Gemini API is currently experiencing high traffic (503 UNAVAILABLE). "
            f"A structured {duration}-day starter template for {destination} has been "
            "created using proportional budget estimates—click 'Generate with AI' again later for live AI suggestions."
        ),
        "travel_tips": [
            "All figures shown are proportional budget placeholders, not live prices.",
            "Replace placeholder titles with your preferred attractions or retry AI generation once server load clears.",
            "Keep 10–15% of your total budget unallocated as a contingency buffer.",
        ],
        "activities": activities,
    }


# ---------------------------------------------------------------------------
# 3. CORE AI CAPABILITIES
# ---------------------------------------------------------------------------
def generate_itinerary_plan(
    *,
    destination: str,
    origin: str,
    duration: int,
    budget: float,
    currency: str,
    travel_style: str,
    prompt: str = "",
) -> dict:
    """Generates a structured day-by-day itinerary for a trip."""
    user_request = (
        f"Create a {duration}-day travel itinerary for {destination}.\n"
        f"- Starting city: {origin or 'Not specified'}\n"
        f"- Total budget: {budget} {currency} (keep total estimated costs within or near this budget)\n"
        f"- Travel style: {travel_style}\n"
        f"- Traveler preferences: {prompt or 'Balanced sightseeing, local food, and smooth logistics'}\n\n"
        "Include 3 to 4 realistic items per day across Morning, Afternoon, and Evening, "
        "plus reasonable accommodation and local transport estimates."
    )

    try:
        parsed, model_used = _generate_structured(
            prompt_text=user_request,
            response_schema=AIGeneratedPlan,
            temperature=0.4,
        )
        activities = _sanitize_activities(parsed.activities, max_duration=duration)
        return {
            "ai_source": "gemini",
            "model_used": model_used,
            "overview": parsed.overview.strip(),
            "travel_tips": [tip.strip() for tip in parsed.travel_tips if tip.strip()],
            "activities": activities,
        }
    except AIServiceError as exc:
        # Fail fast if the API key itself is missing or invalid; degrade gracefully on 503/429
        if "GEMINI_API_KEY is missing" in str(exc) or "(400)" in str(exc) or "(401)" in str(exc) or "(403)" in str(exc):
            raise
        return _build_offline_starter_plan(destination, duration, budget, currency)


def modify_itinerary_plan(
    *,
    destination: str,
    duration: int,
    budget: float,
    currency: str,
    travel_style: str,
    current_activities: list[dict],
    instruction: str,
) -> dict:
    """Modifies an existing itinerary based on natural-language user instructions."""
    formatted_current = "\n".join(
        f"- Day {a['day']} ({a['time_slot']}): {a['title']} [{a['category']}, {a['cost']} {currency}]"
        for a in current_activities
    ) or "(No activities scheduled yet)"

    user_request = (
        f"Modify the itinerary for a {duration}-day trip to {destination} "
        f"(Budget: {budget} {currency}, Style: {travel_style}).\n\n"
        f"Current itinerary:\n{formatted_current}\n\n"
        f"Traveler instruction: {instruction}\n\n"
        "Return the complete updated list of activities across days 1 to "
        f"{duration}, preserving unaffected items unless the instruction asks to change them."
    )

    parsed, model_used = _generate_structured(
        prompt_text=user_request,
        response_schema=AIModifiedPlan,
        temperature=0.3,
    )
    activities = _sanitize_activities(parsed.activities, max_duration=duration)

    return {
        "ai_source": "gemini",
        "model_used": model_used,
        "change_summary": parsed.change_summary.strip(),
        "activities": activities,
    }


def recommend_destinations(
    *,
    interests: str,
    budget: float,
    currency: str,
    duration: int,
    travel_style: str = "balanced",
    origin: str = "",
) -> dict:
    """Recommends 3 destinations based on user interests, budget, and duration."""
    user_request = (
        f"Recommend 3 travel destinations for a {duration}-day trip.\n"
        f"- Starting city: {origin or 'Not specified'}\n"
        f"- Total budget: {budget} {currency}\n"
        f"- Travel style: {travel_style}\n"
        f"- Interests: {interests}\n\n"
        "Provide realistic daily cost estimates in the requested currency and explain "
        "why each destination fits the traveler's budget and interests."
    )

    parsed, model_used = _generate_structured(
        prompt_text=user_request,
        response_schema=AIDestinationRecommendations,
        temperature=0.5,
    )
    return {
        "ai_source": "gemini",
        "model_used": model_used,
        "recommendations": [option.model_dump() for option in parsed.recommendations],
    }
