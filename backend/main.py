"""
NOMAD AI — FastAPI Backend Server (Phase 8: Production Hardened)
Provides PostgreSQL-backed REST endpoints for trips, itineraries, budgets,
Gemini AI travel planning, and geospatial map/route/weather intelligence.
"""

import logging
import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session, selectinload

import ai_service
import geo_service
from database import get_db
from models import Activity, Trip
from schemas import (
    ActivityCreate,
    ActivityResponse,
    AIDestinationRecommendRequest,
    AIDestinationRecommendResponse,
    AIGenerateTripResponse,
    AIModifyItineraryRequest,
    AIModifyItineraryResponse,
    BudgetCategories,
    BudgetSummary,
    DestinationOptionResponse,
    HealthResponse,
    TripCreate,
    TripMapResponse,
    TripResponse,
)

load_dotenv()

logger = logging.getLogger("nomad_ai")


def _parse_allowed_origins() -> list[str]:
    """Reads comma-separated CORS origins from ALLOWED_ORIGINS in backend/.env."""
    raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
    if not raw_origins or raw_origins == "*":
        return ["*"]
    return [origin.strip() for origin in raw_origins.split(",") if origin.strip()]


# ---------------------------------------------------------------------------
# 1. FASTAPI APPLICATION INITIALIZATION
# ---------------------------------------------------------------------------
app = FastAPI(
    title="NOMAD AI API",
    description="Backend REST API for NOMAD AI — Plan smarter. Explore further.",
    version="1.0.0",
)

# ---------------------------------------------------------------------------
# 2. CORS & SECURITY HEADERS MIDDLEWARE
# ---------------------------------------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    """Attaches baseline HTTP security headers to every API response."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Prevents raw internal stack traces from leaking in unhandled 500 errors."""
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected internal server error occurred."},
    )


# ---------------------------------------------------------------------------
# 3. HELPER FUNCTIONS
# ---------------------------------------------------------------------------
def build_budget_summary(total_budget: float, activities: list[Activity]) -> BudgetSummary:
    """Calculates category totals, planned spend, remaining budget, and usage %."""
    category_totals = {
        "accommodation": 0.0,
        "transport": 0.0,
        "food": 0.0,
        "activities": 0.0,
    }

    for activity in activities:
        if activity.category in category_totals:
            category_totals[activity.category] += float(activity.cost)

    planned_spend = round(sum(category_totals.values()), 2)
    remaining_budget = round(total_budget - planned_spend, 2)
    usage_percent = round((planned_spend / total_budget) * 100) if total_budget > 0 else 0

    return BudgetSummary(
        total_budget=round(total_budget, 2),
        planned_spend=planned_spend,
        remaining_budget=remaining_budget,
        usage_percent=usage_percent,
        is_over_budget=remaining_budget < 0,
        categories=BudgetCategories(**category_totals),
    )


def format_trip_response(trip: Trip) -> TripResponse:
    """Converts a SQLAlchemy Trip ORM object into a validated TripResponse schema."""
    sorted_activities = sorted(trip.activities, key=lambda act: act.day)

    activities = [
        ActivityResponse(
            id=act.id,
            day=act.day,
            time_slot=act.time_slot,
            title=act.title,
            category=act.category,
            cost=act.cost,
        )
        for act in sorted_activities
    ]

    budget_summary = build_budget_summary(trip.budget, sorted_activities)

    return TripResponse(
        id=trip.id,
        created_at=trip.created_at,
        origin=trip.origin,
        destination=trip.destination,
        start_date=trip.start_date,
        duration=trip.duration,
        budget=trip.budget,
        currency=trip.currency,
        travel_style=trip.travel_style,
        prompt=trip.prompt,
        activities=activities,
        budget_summary=budget_summary,
    )


def get_trip_or_404(db: Session, trip_id: str) -> Trip:
    """Fetches a Trip (with its Activities) from PostgreSQL or raises HTTP 404."""
    stmt = (
        select(Trip)
        .options(selectinload(Trip.activities))
        .where(Trip.id == trip_id)
    )
    trip = db.scalar(stmt)
    if not trip:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Trip with id '{trip_id}' was not found.",
        )
    return trip


# ---------------------------------------------------------------------------
# 4. SYSTEM & TRIP CRUD ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/api/health", response_model=HealthResponse, tags=["System"])
def health_check(db: Session = Depends(get_db)) -> HealthResponse:
    """Confirms the FastAPI server and PostgreSQL database are both reachable."""
    db.execute(text("SELECT 1"))
    return HealthResponse(
        status="ok",
        service="NOMAD AI Backend",
        version="1.0.0",
        stage="Phase 8 — Production Hardened",
    )


@app.get("/api/trips", response_model=list[TripResponse], tags=["Trips"])
def list_trips(db: Session = Depends(get_db)) -> list[TripResponse]:
    """Returns all trips stored in PostgreSQL (newest first)."""
    stmt = (
        select(Trip)
        .options(selectinload(Trip.activities))
        .order_by(Trip.created_at.desc())
    )
    trips = db.scalars(stmt).all()
    return [format_trip_response(trip) for trip in trips]


@app.post(
    "/api/trips",
    response_model=TripResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Trips"],
)
def create_trip(payload: TripCreate, db: Session = Depends(get_db)) -> TripResponse:
    """Validates and permanently saves a new manual travel plan in PostgreSQL."""
    new_trip = Trip(**payload.model_dump())
    db.add(new_trip)
    db.commit()
    db.refresh(new_trip)
    return format_trip_response(new_trip)


@app.get("/api/trips/{trip_id}", response_model=TripResponse, tags=["Trips"])
def get_trip(trip_id: str, db: Session = Depends(get_db)) -> TripResponse:
    """Retrieves a single trip and its itinerary from PostgreSQL."""
    trip = get_trip_or_404(db, trip_id)
    return format_trip_response(trip)


@app.delete("/api/trips/{trip_id}", tags=["Trips"])
def delete_trip(trip_id: str, db: Session = Depends(get_db)) -> dict[str, str]:
    """Deletes a trip (and its child activities via CASCADE) from PostgreSQL."""
    trip = get_trip_or_404(db, trip_id)
    db.delete(trip)
    db.commit()
    return {"message": f"Trip '{trip_id}' deleted successfully."}


@app.post(
    "/api/trips/{trip_id}/activities",
    response_model=TripResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Itinerary"],
)
def add_activity(
    trip_id: str,
    payload: ActivityCreate,
    db: Session = Depends(get_db),
) -> TripResponse:
    """Adds a validated activity to a trip inside PostgreSQL."""
    trip = get_trip_or_404(db, trip_id)

    if payload.day > trip.duration:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Activity day ({payload.day}) cannot exceed trip duration ({trip.duration} days).",
        )

    new_activity = Activity(
        trip_id=trip.id,
        **payload.model_dump(),
    )
    db.add(new_activity)
    db.commit()

    db.expire_all()
    updated_trip = get_trip_or_404(db, trip_id)
    return format_trip_response(updated_trip)


@app.delete(
    "/api/trips/{trip_id}/activities/{activity_id}",
    response_model=TripResponse,
    tags=["Itinerary"],
)
def delete_activity(
    trip_id: str,
    activity_id: str,
    db: Session = Depends(get_db),
) -> TripResponse:
    """Removes an activity from PostgreSQL and returns the updated trip."""
    get_trip_or_404(db, trip_id)

    stmt = select(Activity).where(
        Activity.id == activity_id,
        Activity.trip_id == trip_id,
    )
    activity = db.scalar(stmt)

    if not activity:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Activity with id '{activity_id}' was not found in this trip.",
        )

    db.delete(activity)
    db.commit()

    db.expire_all()
    updated_trip = get_trip_or_404(db, trip_id)
    return format_trip_response(updated_trip)


# ---------------------------------------------------------------------------
# 5. PHASE 5: AI TRAVEL INTELLIGENCE ENDPOINTS
# ---------------------------------------------------------------------------
@app.post(
    "/api/ai/generate-trip",
    response_model=AIGenerateTripResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["AI Travel Assistant"],
)
def ai_generate_trip(
    payload: TripCreate,
    db: Session = Depends(get_db),
) -> AIGenerateTripResponse:
    """
    Uses Gemini AI to generate a complete day-by-day itinerary, saves the trip
    and generated activities in PostgreSQL, and returns the structured result.
    """
    try:
        ai_result = ai_service.generate_itinerary_plan(
            destination=payload.destination,
            origin=payload.origin,
            duration=payload.duration,
            budget=payload.budget,
            currency=payload.currency,
            travel_style=payload.travel_style,
            prompt=payload.prompt,
        )
    except ai_service.AIServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    new_trip = Trip(**payload.model_dump())
    db.add(new_trip)
    db.flush()

    for item in ai_result["activities"]:
        db.add(Activity(trip_id=new_trip.id, **item))

    db.commit()
    db.expire_all()
    saved_trip = get_trip_or_404(db, new_trip.id)

    return AIGenerateTripResponse(
        ai_source=ai_result["ai_source"],
        model_used=ai_result["model_used"],
        overview=ai_result["overview"],
        travel_tips=ai_result["travel_tips"],
        trip=format_trip_response(saved_trip),
    )


@app.post(
    "/api/trips/{trip_id}/ai-modify",
    response_model=AIModifyItineraryResponse,
    tags=["AI Travel Assistant"],
)
def ai_modify_trip_itinerary(
    trip_id: str,
    payload: AIModifyItineraryRequest,
    db: Session = Depends(get_db),
) -> AIModifyItineraryResponse:
    """
    Modifies an existing trip's itinerary using natural-language instructions
    and saves the updated schedule in PostgreSQL.
    """
    trip = get_trip_or_404(db, trip_id)

    current_activities = [
        {
            "day": act.day,
            "time_slot": act.time_slot,
            "title": act.title,
            "category": act.category,
            "cost": act.cost,
        }
        for act in sorted(trip.activities, key=lambda a: a.day)
    ]

    try:
        ai_result = ai_service.modify_itinerary_plan(
            destination=trip.destination,
            duration=trip.duration,
            budget=trip.budget,
            currency=trip.currency,
            travel_style=trip.travel_style,
            current_activities=current_activities,
            instruction=payload.instruction,
        )
    except ai_service.AIServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    trip.activities.clear()
    db.flush()

    for item in ai_result["activities"]:
        db.add(Activity(trip_id=trip.id, **item))

    db.commit()
    db.expire_all()
    updated_trip = get_trip_or_404(db, trip_id)

    return AIModifyItineraryResponse(
        ai_source=ai_result["ai_source"],
        model_used=ai_result["model_used"],
        change_summary=ai_result["change_summary"],
        trip=format_trip_response(updated_trip),
    )


@app.post(
    "/api/ai/recommend-destinations",
    response_model=AIDestinationRecommendResponse,
    tags=["AI Travel Assistant"],
)
def ai_recommend_destinations(
    payload: AIDestinationRecommendRequest,
) -> AIDestinationRecommendResponse:
    """Recommends 3 tailored destinations based on interests, budget, and duration."""
    try:
        ai_result = ai_service.recommend_destinations(
            interests=payload.interests,
            budget=payload.budget,
            currency=payload.currency,
            duration=payload.duration,
            travel_style=payload.travel_style,
            origin=payload.origin,
        )
    except ai_service.AIServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    options = [
        DestinationOptionResponse(**opt) for opt in ai_result["recommendations"]
    ]

    return AIDestinationRecommendResponse(
        ai_source=ai_result["ai_source"],
        model_used=ai_result["model_used"],
        recommendations=options,
    )


# ---------------------------------------------------------------------------
# 6. PHASE 6: GEOSPATIAL MAP, ROUTING & WEATHER ENDPOINT
# ---------------------------------------------------------------------------
@app.get(
    "/api/trips/{trip_id}/map",
    response_model=TripMapResponse,
    tags=["Map & Routing"],
)
def get_trip_map(trip_id: str, db: Session = Depends(get_db)) -> TripMapResponse:
    """
    Geocodes a trip's destination and itinerary stops, computes route geometry
    and distance, and fetches destination weather context.
    """
    trip = get_trip_or_404(db, trip_id)

    activities_payload = [
        {
            "day": act.day,
            "time_slot": act.time_slot,
            "title": act.title,
            "category": act.category,
            "cost": act.cost,
        }
        for act in sorted(trip.activities, key=lambda a: a.day)
    ]

    map_data = geo_service.build_trip_map_data(
        origin=trip.origin,
        destination=trip.destination,
        activities=activities_payload,
    )

    return TripMapResponse(
        trip_id=trip.id,
        **map_data,
    )
