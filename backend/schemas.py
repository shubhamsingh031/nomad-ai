from typing import List
"""
NOMAD AI — Pydantic Data Schemas (Phase 6)
Defines strict validation rules for trips, activities, budgets, AI endpoints,
and geospatial map/route/weather responses.
"""

from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, Field, field_validator


# ---------------------------------------------------------------------------
# Allowed Option Types (matches Frontend dropdowns and Database rules)
# ---------------------------------------------------------------------------
CurrencyType = Literal["USD", "INR", "EUR", "GBP"]
TravelStyleType = Literal["balanced", "budget", "cultural", "adventure", "luxury"]
ActivityCategoryType = Literal["activities", "food", "transport", "accommodation"]
TimeSlotType = Literal["Morning", "Afternoon", "Evening", "Flexible"]


# ---------------------------------------------------------------------------
# Health Check Schema
# ---------------------------------------------------------------------------
class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    stage: str


# ---------------------------------------------------------------------------
# Activity Schemas
# ---------------------------------------------------------------------------
class ActivityCreate(BaseModel):
    day: int = Field(..., ge=1, le=30, description="Trip day number (1 to 30)")
    time_slot: TimeSlotType = Field(default="Flexible")
    title: str = Field(..., min_length=1, max_length=150)
    category: ActivityCategoryType = Field(default="activities")
    cost: float = Field(default=0.0, ge=0.0, description="Estimated activity cost")

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Activity title cannot be empty or spaces only.")
        return cleaned


class ActivityResponse(ActivityCreate):
    id: str


# ---------------------------------------------------------------------------
# Budget Intelligence Schemas
# ---------------------------------------------------------------------------
class BudgetCategories(BaseModel):
    accommodation: float = 0.0
    transport: float = 0.0
    food: float = 0.0
    activities: float = 0.0


class BudgetSummary(BaseModel):
    total_budget: float
    planned_spend: float
    remaining_budget: float
    usage_percent: int
    is_over_budget: bool
    categories: BudgetCategories
    note: str = "Estimates only — verify live booking prices before purchase."


# ---------------------------------------------------------------------------
# Trip Schemas
# ---------------------------------------------------------------------------
class TripCreate(BaseModel):
    origin: str = Field(default="", max_length=120)
    destination: str = Field(..., min_length=1, max_length=120)
    start_date: date
    duration: int = Field(..., ge=1, le=30, description="Trip duration in days")
    budget: float = Field(..., ge=50.0, description="Total planned budget")
    currency: CurrencyType = Field(default="USD")
    travel_style: TravelStyleType = Field(default="balanced")
    prompt: str = Field(default="", max_length=1000)

    @field_validator("destination")
    @classmethod
    def destination_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Destination cannot be empty or spaces only.")
        return cleaned

    @field_validator("origin", "prompt")
    @classmethod
    def strip_optional_text(cls, value: str) -> str:
        return value.strip()


class TripResponse(TripCreate):
    id: str
    created_at: datetime
    activities: list[ActivityResponse] = Field(default_factory=list)
    budget_summary: BudgetSummary


# ---------------------------------------------------------------------------
# Phase 5: AI Feature Schemas
# ---------------------------------------------------------------------------
class AIGenerateTripResponse(BaseModel):
    ai_source: str
    model_used: str
    overview: str
    travel_tips: list[str] = Field(default_factory=list)
    trip: TripResponse


class AIModifyItineraryRequest(BaseModel):
    instruction: str = Field(
        ...,
        min_length=3,
        max_length=600,
        description="Natural-language instruction to modify the existing itinerary.",
    )

    @field_validator("instruction")
    @classmethod
    def instruction_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Instruction must contain at least 3 non-space characters.")
        return cleaned


class AIModifyItineraryResponse(BaseModel):
    ai_source: str
    model_used: str
    change_summary: str
    trip: TripResponse


class AIDestinationRecommendRequest(BaseModel):
    interests: str = Field(
        ...,
        min_length=2,
        max_length=500,
        description="Traveler interests, e.g., mountain trekking, street food, museums.",
    )
    budget: float = Field(..., ge=50.0, description="Total trip budget")
    currency: CurrencyType = Field(default="USD")
    duration: int = Field(..., ge=1, le=30, description="Trip duration in days")
    travel_style: TravelStyleType = Field(default="balanced")
    origin: str = Field(default="", max_length=120)

    @field_validator("interests")
    @classmethod
    def interests_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter at least 2 characters describing your interests.")
        return cleaned

    @field_validator("origin")
    @classmethod
    def strip_origin(cls, value: str) -> str:
        return value.strip()


class DestinationOptionResponse(BaseModel):
    destination: str
    match_reason: str
    best_season_weather: str
    estimated_daily_cost: float
    highlights: list[str] = Field(default_factory=list)


class AIDestinationRecommendResponse(BaseModel):
    ai_source: str
    model_used: str
    recommendations: list[DestinationOptionResponse]


# ---------------------------------------------------------------------------
# Phase 6: Geospatial Map, Route & Weather Schemas
# ---------------------------------------------------------------------------
class MapCenter(BaseModel):
    lat: float
    lon: float
    display_name: str


class WeatherForecastDay(BaseModel):
    date: str
    temp_min_c: float | None = None
    temp_max_c: float | None = None
    condition: str


class DestinationWeather(BaseModel):
    temperature_c: float | None = None
    wind_kmh: float | None = None
    condition: str
    forecast: list[WeatherForecastDay] = Field(default_factory=list)


class MapMarker(BaseModel):
    stop_number: int
    day: int
    time_slot: str
    title: str
    category: str
    cost: float
    lat: float
    lon: float
    display_name: str


class MapRoute(BaseModel):
    source: str
    total_distance_km: float
    estimated_duration_min: int
    stop_count: int
    coordinates: list[list[float]] = Field(default_factory=list)


class TripMapResponse(BaseModel):
    trip_id: str
    destination: str
    found: bool
    message: str
    center: MapCenter | None = None
    origin_distance_km: float | None = None
    weather: DestinationWeather | None = None
    markers: list[MapMarker] = Field(default_factory=list)
    route: MapRoute | None = None




# ==========================================
# Authentication Schemas
# ==========================================
import re


class UserRegister(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not re.fullmatch(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned):
            raise ValueError("Please enter a valid email address.")
        return cleaned


class UserLogin(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class UserResponse(BaseModel):
    id: str
    name: str
    email: str

    class Config:
        from_attributes = True


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class ClaimTripsRequest(BaseModel):
    trip_ids: List[str] = Field(default_factory=list)

ClaimTripsRequest.model_rebuild()
