"""
NOMAD AI — FastAPI Backend Server (Phase 8 + User Authentication)
Provides PostgreSQL-backed REST endpoints for user accounts, trips, itineraries,
budgets, NOMAD Intelligence travel planning, and geospatial map/route/weather intelligence.
"""

import logging
import os
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session, selectinload

import ai_service
import booking_service
import smart_recommend_service
import companion_service
import visa_service
import destination_service
import geo_service
from auth import (
    create_access_token,
    get_current_user,
    get_optional_user,
    hash_password,
    verify_password,
)
from database import get_db
from models import Activity, Trip, User
from schemas import (
    ActivityCreate,
    ActivityResponse,
    AIDestinationRecommendRequest,
    AIDestinationRecommendResponse,
    AIGenerateTripResponse,
    AIModifyItineraryRequest,
    AIModifyItineraryResponse,
    AuthResponse,
    BudgetCategories,
    BudgetSummary,
    ClaimTripsRequest,
    DestinationOptionResponse,
    HealthResponse,
    TripCreate,
    TripMapResponse,
    TripResponse,
    UserLogin,
    UserRegister,
    UserResponse,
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
import database
import models
models.Base.metadata.create_all(bind=database.engine)
try:
    from sqlalchemy import text as _sql_text
    with database.engine.begin() as _conn:
        _conn.execute(_sql_text("ALTER TABLE activities ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0"))
except Exception:
    pass

app = FastAPI(
    title="NOMAD AI API",
    description="Backend REST API for NOMAD AI — Plan smarter. Explore further.",
    version="1.1.0",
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


def get_trip_or_404(
    db: Session,
    trip_id: str,
    current_user: Optional[User] = None,
) -> Trip:
    """Fetches a Trip (with its Activities) from PostgreSQL or raises HTTP 404/403."""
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
    if trip.user_id and (not current_user or trip.user_id != current_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this trip.",
        )
    return trip


# ---------------------------------------------------------------------------
# 4. SYSTEM & AUTHENTICATION ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/api/health", response_model=HealthResponse, tags=["System"])
def health_check(db: Session = Depends(get_db)) -> HealthResponse:
    """Confirms the FastAPI server and PostgreSQL database are both reachable."""
    db.execute(text("SELECT 1"))
    return HealthResponse(
        status="ok",
        service="NOMAD AI Backend",
        version="1.1.0",
        stage="Phase 9 — User Authentication & Cloud Sync",
    )


@app.post(
    "/api/auth/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Authentication"],
)
def register_user(payload: UserRegister, db: Session = Depends(get_db)) -> AuthResponse:
    """Creates a new user account with Argon2 password hashing and returns a JWT."""
    existing = db.scalar(select(User).where(User.email == payload.email))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        name=payload.name.strip(),
        email=payload.email,
        hashed_password=hash_password(payload.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@app.post("/api/auth/login", response_model=AuthResponse, tags=["Authentication"])
def login_user(payload: UserLogin, db: Session = Depends(get_db)) -> AuthResponse:
    """Authenticates an existing user and returns a signed JWT session token."""
    user = db.scalar(select(User).where(User.email == payload.email))
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@app.get("/api/auth/me", response_model=UserResponse, tags=["Authentication"])
def get_me(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Returns the currently authenticated user's profile."""
    return UserResponse.model_validate(current_user)


@app.post("/api/auth/claim-trips", tags=["Authentication"])
def claim_guest_trips(
    payload: ClaimTripsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Attaches unowned guest trips created before sign-in to the user's account."""
    if not payload.trip_ids:
        return {"claimed": 0}

    stmt = (
        update(Trip)
        .where(Trip.id.in_(payload.trip_ids), Trip.user_id.is_(None))
        .values(user_id=current_user.id)
    )
    result = db.execute(stmt)
    db.commit()
    return {"claimed": result.rowcount or 0}


# ---------------------------------------------------------------------------
# 5. TRIP CRUD ENDPOINTS (USER-SCOPED)
# ---------------------------------------------------------------------------
@app.get("/api/trips", response_model=list[TripResponse], tags=["Trips"])
def list_trips(
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> list[TripResponse]:
    """Returns all trips belonging to the authenticated user (newest first)."""
    if not current_user:
        return []
    stmt = (
        select(Trip)
        .options(selectinload(Trip.activities))
        .where(Trip.user_id == current_user.id)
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
def create_trip(
    payload: TripCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> TripResponse:
    """Validates and permanently saves a new manual travel plan in PostgreSQL."""
    new_trip = Trip(
        user_id=current_user.id if current_user else None,
        **payload.model_dump(),
    )
    db.add(new_trip)
    db.commit()
    db.refresh(new_trip)
    return format_trip_response(new_trip)


@app.get("/api/trips/{trip_id}", response_model=TripResponse, tags=["Trips"])
def get_trip(
    trip_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> TripResponse:
    """Retrieves a single trip and its itinerary from PostgreSQL."""
    trip = get_trip_or_404(db, trip_id, current_user)
    return format_trip_response(trip)


@app.delete("/api/trips/{trip_id}", tags=["Trips"])
def delete_trip(
    trip_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict[str, str]:
    """Deletes a trip (and its child activities via CASCADE) from PostgreSQL."""
    trip = get_trip_or_404(db, trip_id, current_user)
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
    current_user: Optional[User] = Depends(get_optional_user),
) -> TripResponse:
    """Adds a validated activity to a trip inside PostgreSQL."""
    trip = get_trip_or_404(db, trip_id, current_user)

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
    updated_trip = get_trip_or_404(db, trip_id, current_user)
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
    current_user: Optional[User] = Depends(get_optional_user),
) -> TripResponse:
    """Removes an activity from PostgreSQL and returns the updated trip."""
    get_trip_or_404(db, trip_id, current_user)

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
    updated_trip = get_trip_or_404(db, trip_id, current_user)
    return format_trip_response(updated_trip)


# ---------------------------------------------------------------------------
# 6. PHASE 5: AI TRAVEL INTELLIGENCE ENDPOINTS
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
    current_user: Optional[User] = Depends(get_optional_user),
) -> AIGenerateTripResponse:
    """
    Uses NOMAD Intelligence to generate a complete day-by-day itinerary, saves the trip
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

    new_trip = Trip(
        user_id=current_user.id if current_user else None,
        **payload.model_dump(),
    )
    db.add(new_trip)
    db.flush()

    for item in ai_result["activities"]:
        db.add(Activity(trip_id=new_trip.id, **item))

    db.commit()
    db.expire_all()
    saved_trip = get_trip_or_404(db, new_trip.id, current_user)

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
    current_user: Optional[User] = Depends(get_optional_user),
) -> AIModifyItineraryResponse:
    """
    Modifies an existing trip's itinerary using natural-language instructions
    and saves the updated schedule in PostgreSQL.
    """
    trip = get_trip_or_404(db, trip_id, current_user)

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
    updated_trip = get_trip_or_404(db, trip_id, current_user)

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
# 7. PHASE 6: GEOSPATIAL MAP, ROUTING & WEATHER ENDPOINT
# ---------------------------------------------------------------------------
@app.get(
    "/api/trips/{trip_id}/map",
    response_model=TripMapResponse,
    tags=["Map & Routing"],
)
def get_trip_map(
    trip_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> TripMapResponse:
    """
    Geocodes a trip's destination and itinerary stops, computes route geometry
    and distance, and fetches destination weather context.
    """
    trip = get_trip_or_404(db, trip_id, current_user)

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


# ---------------------------------------------------------------------------
# 8. DESTINATION GUIDE & PHOTO GALLERY ENDPOINT
# ---------------------------------------------------------------------------
@app.get("/api/destinations/guide", tags=["Destination Guide"])
def get_destination_guide_endpoint(destination: str) -> dict:
    """Returns place overview, essential travel facts, and Wikimedia Commons photos."""
    cleaned = destination.strip()
    if len(cleaned) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Destination query must be at least 2 characters.",
        )
    return destination_service.get_destination_guide(cleaned)

@app.get("/api/destinations/featured", tags=["Destination Guide"])
def get_featured_escapes_endpoint(mood: str = "all", refresh: bool = False) -> dict:
    """Returns 6 AI-curated travel escape postcards with live Wikimedia photos."""
    return destination_service.get_featured_escapes(mood=mood, refresh=refresh)


# ---------------------------------------------------------------------------
# 9. SIMULATED BOOKING HUB & DIGITAL E-TICKET WALLET ENDPOINTS
# ---------------------------------------------------------------------------
from pydantic import BaseModel, Field

class ConfirmBookingRequest(BaseModel):
    trip_id: Optional[str] = None
    booking_type: str = Field(default="flight", max_length=30)
    provider: str = Field(..., min_length=1, max_length=120)
    title: str = Field(..., min_length=1, max_length=180)
    subtitle: str = Field(default="", max_length=220)
    origin: str = Field(default="", max_length=120)
    destination: str = Field(..., min_length=1, max_length=120)
    travel_date: str = Field(..., min_length=4, max_length=30)
    time_window: str = Field(default="", max_length=60)
    guests: int = Field(default=1, ge=1, le=20)
    passenger_name: str = Field(default="Guest Traveler", min_length=1, max_length=120)
    cabin_or_room: str = Field(default="Standard", max_length=120)
    price: float = Field(default=0.0, ge=0.0)
    currency: str = Field(default="USD", max_length=10)


ConfirmBookingRequest.model_rebuild()


def _serialize_booking(b: models.Booking) -> dict:
    return {
        "id": b.id,
        "trip_id": b.trip_id,
        "booking_type": b.booking_type,
        "provider": b.provider,
        "title": b.title,
        "subtitle": b.subtitle,
        "origin": b.origin,
        "destination": b.destination,
        "travel_date": b.travel_date,
        "time_window": b.time_window,
        "guests": b.guests,
        "passenger_name": b.passenger_name,
        "cabin_or_room": b.cabin_or_room,
        "price": b.price,
        "currency": b.currency,
        "pnr_code": b.pnr_code,
        "status": b.status,
        "created_at": b.created_at.isoformat() if b.created_at else None,
    }


@app.get("/api/bookings/search", tags=["Bookings"])
def search_bookings_endpoint(
    booking_type: str = "flight",
    origin: str = "New Delhi",
    destination: str = "Nepal",
    travel_date: str = "2026-12-20",
    guests: int = 1,
    budget: float = 1000.0,
    currency: str = "USD",
    travel_style: str = "balanced",
) -> dict:
    """Generates 4 AI-tailored flight, train, hotel, or experience options."""
    if len(destination.strip()) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a destination to search bookings.",
        )
    return booking_service.search_booking_options(
        booking_type=booking_type,
        origin=origin,
        destination=destination,
        travel_date=travel_date,
        guests=guests,
        budget=budget,
        currency=currency,
        travel_style=travel_style,
    )


@app.post("/api/bookings/confirm", status_code=status.HTTP_201_CREATED, tags=["Bookings"])
def confirm_booking_endpoint(
    payload: ConfirmBookingRequest,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Issues a simulated e-ticket / hotel voucher and saves it to PostgreSQL."""
    pnr = booking_service.generate_pnr(payload.booking_type)
    record = models.Booking(
        user_id=current_user.id if current_user else None,
        trip_id=payload.trip_id or None,
        booking_type=payload.booking_type.strip().lower(),
        provider=payload.provider.strip(),
        title=payload.title.strip(),
        subtitle=payload.subtitle.strip(),
        origin=payload.origin.strip(),
        destination=payload.destination.strip(),
        travel_date=payload.travel_date.strip(),
        time_window=payload.time_window.strip(),
        guests=payload.guests,
        passenger_name=payload.passenger_name.strip() or (current_user.name if current_user else "Guest Traveler"),
        cabin_or_room=payload.cabin_or_room.strip(),
        price=float(payload.price),
        currency=payload.currency.strip().upper(),
        pnr_code=pnr,
        status="CONFIRMED",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return {"booking": _serialize_booking(record)}


@app.get("/api/bookings", tags=["Bookings"])
def list_bookings_endpoint(
    trip_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Lists confirmed e-tickets and vouchers from PostgreSQL."""
    query = db.query(models.Booking)
    if current_user:
        query = query.filter(models.Booking.user_id == current_user.id)
    elif trip_id:
        query = query.filter(models.Booking.trip_id == trip_id)
    else:
        query = query.filter(models.Booking.user_id.is_(None))

    rows = query.order_by(models.Booking.created_at.desc()).limit(30).all()
    return {"bookings": [_serialize_booking(r) for r in rows]}


@app.delete("/api/bookings/{booking_id}", tags=["Bookings"])
def delete_booking_endpoint(
    booking_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Cancels and removes a simulated booking from the wallet."""
    record = db.query(models.Booking).filter(models.Booking.id == booking_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if record.user_id and (not current_user or record.user_id != current_user.id):
        raise HTTPException(status_code=403, detail="Not authorized to cancel this booking.")
    db.delete(record)
    db.commit()
    return {"deleted": True, "id": booking_id}

from pydantic import BaseModel as _SmartBase, Field as _SmartField


class SmartMatchRequest(_SmartBase):
    origin: str = _SmartField(default="New Delhi", max_length=120)
    budget: float = _SmartField(default=1000.0, gt=0)
    currency: str = _SmartField(default="USD", max_length=10)
    days: int = _SmartField(default=5, ge=1, le=30)
    travel_style: str = _SmartField(default="balanced", max_length=50)
    interests: str = _SmartField(default="", max_length=400)
    travel_month: str = _SmartField(default="Flexible", max_length=40)
    reference_place: str = _SmartField(default="", max_length=120)
    exclude_saved: bool = _SmartField(default=True)


SmartMatchRequest.model_rebuild()


@app.post("/api/destinations/smart-match", tags=["Destination Guide"])
def smart_match_destinations_endpoint(
    payload: SmartMatchRequest,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Generates history-aware, seasonally scored destination recommendations."""
    avoid_places: list[str] = []
    if payload.exclude_saved and current_user:
        user_trips = db.query(models.Trip.destination).filter(models.Trip.user_id == current_user.id).all()
        user_bookings = db.query(models.Booking.destination).filter(models.Booking.user_id == current_user.id).all()
        avoid_places = list({row[0] for row in (user_trips + user_bookings) if row and row[0]})

    return smart_recommend_service.recommend_smart_destinations(
        origin=payload.origin,
        budget=payload.budget,
        currency=payload.currency,
        days=payload.days,
        travel_style=payload.travel_style,
        interests=payload.interests,
        travel_month=payload.travel_month,
        reference_place=payload.reference_place,
        avoid_destinations=avoid_places,
    )


@app.get("/api/map/geocode", tags=["Map & Routing"])
def geocode_place_endpoint(q: str) -> dict:
    """Geocodes a custom landmark, hotel, or cafe query via OpenStreetMap Nominatim."""
    import json as _json
    import urllib.parse as _parse
    import urllib.request as _req

    cleaned = q.strip()
    if len(cleaned) < 2:
        raise HTTPException(status_code=400, detail="Enter at least 2 characters to search a place.")

    url = f"https://nominatim.openstreetmap.org/search?format=json&limit=1&q={_parse.quote_plus(cleaned)}"
    request = _req.Request(url, headers={"User-Agent": "NOMAD-AI-Travel-Studio/1.0"})
    try:
        with _req.urlopen(request, timeout=8) as resp:
            items = _json.loads(resp.read().decode("utf-8"))
    except Exception:
        items = []

    if not items:
        raise HTTPException(status_code=404, detail=f"Could not find coordinates for '{cleaned}'.")

    top = items[0]
    return {
        "name": cleaned,
        "display_name": top.get("display_name", cleaned),
        "lat": float(top["lat"]),
        "lon": float(top["lon"]),
    }

from pydantic import BaseModel as _CompBase, Field as _CompField


class CopilotPromptBody(_CompBase):
    instruction: str = _CompField(..., min_length=2, max_length=500)


class SplitExpenseBody(_CompBase):
    title: str = _CompField(..., min_length=1, max_length=180)
    paid_by: str = _CompField(..., min_length=1, max_length=100)
    amount: float = _CompField(..., gt=0)
    currency: str = _CompField(default="USD", max_length=10)
    participants: list[str] = _CompField(default_factory=list)


CopilotPromptBody.model_rebuild()
SplitExpenseBody.model_rebuild()


@app.post("/api/trips/{trip_id}/copilot", tags=["Companion"])
def trip_copilot_endpoint(
    trip_id: str,
    payload: CopilotPromptBody,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    trip = get_trip_or_404(db, trip_id, current_user)
    current_acts = [
        {"day": a.day, "time_slot": a.time_slot, "title": a.title, "category": a.category, "cost": a.cost}
        for a in sorted(trip.activities, key=lambda x: x.day)
    ]
    res = companion_service.run_trip_copilot(
        destination=trip.destination,
        duration=trip.duration,
        budget=trip.budget,
        currency=trip.currency,
        activities=current_acts,
        instruction=payload.instruction,
    )
    if res.get("activities"):
        db.query(models.Activity).filter(models.Activity.trip_id == trip.id).delete()
        for item in res["activities"]:
            db.add(models.Activity(
                trip_id=trip.id,
                day=max(1, min(trip.duration, int(item.get("day", 1)))),
                time_slot=str(item.get("time_slot", "Flexible"))[:30],
                title=str(item.get("title", "Activity"))[:150],
                category=str(item.get("category", "activities"))[:30],
                cost=float(item.get("cost", 0.0)),
            ))
        db.commit()
        db.refresh(trip)
    return {
        "reply": res["reply"],
        "activities": [
            {"id": a.id, "day": a.day, "time_slot": a.time_slot, "title": a.title, "category": a.category, "cost": a.cost}
            for a in sorted(trip.activities, key=lambda x: x.day)
        ],
    }


@app.get("/api/trips/{trip_id}/checklist", tags=["Companion"])
def get_trip_checklist(trip_id: str, regenerate: bool = False, db: Session = Depends(get_db), current_user: Optional[User] = Depends(get_optional_user)) -> dict:
    trip = get_trip_or_404(db, trip_id, current_user)
    if regenerate:
        db.query(models.ChecklistItem).filter(models.ChecklistItem.trip_id == trip.id).delete()
        db.commit()
    rows = db.query(models.ChecklistItem).filter(models.ChecklistItem.trip_id == trip.id).all()
    if not rows:
        generated = companion_service.generate_packing_list(trip.destination, trip.duration, trip.travel_style, [a.title for a in trip.activities])
        for g in generated:
            db.add(models.ChecklistItem(trip_id=trip.id, category=g["category"], item_text=g["item_text"], is_checked=0))
        db.commit()
        rows = db.query(models.ChecklistItem).filter(models.ChecklistItem.trip_id == trip.id).all()
    return {"items": [{"id": r.id, "category": r.category, "item_text": r.item_text, "is_checked": bool(r.is_checked)} for r in rows]}


@app.patch("/api/checklist/{item_id}/toggle", tags=["Companion"])
def toggle_checklist_item(item_id: str, db: Session = Depends(get_db)) -> dict:
    row = db.query(models.ChecklistItem).filter(models.ChecklistItem.id == item_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Checklist item not found.")
    row.is_checked = 0 if row.is_checked else 1
    db.commit()
    return {"id": row.id, "is_checked": bool(row.is_checked)}


@app.get("/api/destinations/survival-kit", tags=["Companion"])
def survival_kit_endpoint(destination: str) -> dict:
    return companion_service.generate_survival_kit(destination.strip() or "Nepal")


@app.get("/api/trips/{trip_id}/splits", tags=["Companion"])
def list_trip_splits(trip_id: str, db: Session = Depends(get_db), current_user: Optional[User] = Depends(get_optional_user)) -> dict:
    trip = get_trip_or_404(db, trip_id, current_user)
    rows = db.query(models.TripSplitExpense).filter(models.TripSplitExpense.trip_id == trip.id).all()
    return {"splits": [{"id": r.id, "title": r.title, "paid_by": r.paid_by, "amount": r.amount, "currency": r.currency, "participants": [p for p in r.participants.split(",") if p]} for r in rows]}


@app.post("/api/trips/{trip_id}/splits", status_code=201, tags=["Companion"])
def create_trip_split(trip_id: str, payload: SplitExpenseBody, db: Session = Depends(get_db), current_user: Optional[User] = Depends(get_optional_user)) -> dict:
    trip = get_trip_or_404(db, trip_id, current_user)
    people = [p.strip() for p in payload.participants if p.strip()] or [payload.paid_by.strip()]
    row = models.TripSplitExpense(trip_id=trip.id, title=payload.title.strip(), paid_by=payload.paid_by.strip(), amount=float(payload.amount), currency=payload.currency.strip().upper(), participants=",".join(people))
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "title": row.title, "paid_by": row.paid_by, "amount": row.amount, "currency": row.currency, "participants": people}


@app.delete("/api/splits/{split_id}", tags=["Companion"])
def delete_trip_split(split_id: str, db: Session = Depends(get_db)) -> dict:
    row = db.query(models.TripSplitExpense).filter(models.TripSplitExpense.id == split_id).first()
    if row:
        db.delete(row)
        db.commit()
    return {"deleted": True}

import secrets as _share_secrets
from pydantic import BaseModel as _ShareBase, Field as _ShareField


class CreateShareLinkRequest(_ShareBase):
    shared_by: str = _ShareField(default="", max_length=120)
    note: str = _ShareField(default="", max_length=400)


CreateShareLinkRequest.model_rebuild()


@app.post("/api/trips/{trip_id}/share", tags=["Sharing"])
def create_or_update_share_link(
    trip_id: str,
    payload: Optional[CreateShareLinkRequest] = None,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Generates or updates a public read-only share link for a saved trip."""
    trip = get_trip_or_404(db, trip_id, current_user)
    host_name = (
        (payload.shared_by.strip() if payload and payload.shared_by else "")
        or (current_user.name if current_user else "NOMAD Traveler")
    )
    host_note = payload.note.strip() if payload and payload.note else ""

    existing = db.query(models.SharedTrip).filter(models.SharedTrip.trip_id == trip.id).first()
    if existing:
        existing.shared_by = host_name
        existing.note = host_note
        db.commit()
        db.refresh(existing)
        record = existing
    else:
        token = f"nmd-{_share_secrets.token_urlsafe(6).lower()}"
        record = models.SharedTrip(
            share_token=token,
            trip_id=trip.id,
            shared_by=host_name,
            note=host_note,
        )
        db.add(record)
        db.commit()
        db.refresh(record)

    return {
        "share_token": record.share_token,
        "trip_id": trip.id,
        "destination": trip.destination,
        "shared_by": record.shared_by,
        "note": record.note,
    }


@app.get("/api/shared/{share_token}", tags=["Sharing"])
def get_shared_trip_public(
    share_token: str,
    db: Session = Depends(get_db),
) -> dict:
    """Public read-only endpoint returning a shared trip, its itinerary, and linked tickets."""
    record = (
        db.query(models.SharedTrip)
        .filter(models.SharedTrip.share_token == share_token.strip())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Shared trip link not found or expired.")

    trip = db.query(models.Trip).filter(models.Trip.id == record.trip_id).first()
    if not trip:
        raise HTTPException(status_code=404, detail="The underlying trip no longer exists.")

    activities = [
        {
            "id": a.id,
            "day": a.day,
            "time_slot": a.time_slot,
            "title": a.title,
            "category": a.category,
            "cost": a.cost,
        }
        for a in sorted(trip.activities, key=lambda x: (x.day, x.time_slot))
    ]

    linked_bookings = (
        db.query(models.Booking)
        .filter(models.Booking.trip_id == trip.id)
        .order_by(models.Booking.created_at.desc())
        .all()
    )
    bookings_payload = [
        {
            "booking_type": b.booking_type,
            "provider": b.provider,
            "title": b.title,
            "travel_date": b.travel_date,
            "time_window": b.time_window,
            "cabin_or_room": b.cabin_or_room,
            "price": b.price,
            "currency": b.currency,
            "pnr_code": b.pnr_code,
        }
        for b in linked_bookings
    ]

    return {
        "share_token": record.share_token,
        "shared_by": record.shared_by,
        "note": record.note,
        "shared_at": record.created_at.isoformat() if record.created_at else None,
        "trip": {
            "id": trip.id,
            "origin": trip.origin,
            "destination": trip.destination,
            "start_date": trip.start_date.isoformat(),
            "duration": trip.duration,
            "budget": trip.budget,
            "currency": trip.currency,
            "travel_style": trip.travel_style,
            "prompt": trip.prompt,
        },
        "activities": activities,
        "bookings": bookings_payload,
    }


@app.post("/api/shared/{share_token}/clone", status_code=status.HTTP_201_CREATED, tags=["Sharing"])
def clone_shared_trip_endpoint(
    share_token: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Duplicates a shared public trip into the recipient's own workspace."""
    record = (
        db.query(models.SharedTrip)
        .filter(models.SharedTrip.share_token == share_token.strip())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Shared trip link not found.")

    source_trip = db.query(models.Trip).filter(models.Trip.id == record.trip_id).first()
    if not source_trip:
        raise HTTPException(status_code=404, detail="Source trip no longer exists.")

    cloned = models.Trip(
        user_id=current_user.id if current_user else None,
        origin=source_trip.origin,
        destination=source_trip.destination,
        start_date=source_trip.start_date,
        duration=source_trip.duration,
        budget=source_trip.budget,
        currency=source_trip.currency,
        travel_style=source_trip.travel_style,
        prompt=source_trip.prompt,
    )
    db.add(cloned)
    db.flush()

    for act in source_trip.activities:
        db.add(
            models.Activity(
                trip_id=cloned.id,
                day=act.day,
                time_slot=act.time_slot,
                title=act.title,
                category=act.category,
                cost=act.cost,
            )
        )

    db.commit()
    db.refresh(cloned)
    return {"trip_id": cloned.id, "destination": cloned.destination}

from pydantic import BaseModel as _OrderBase, Field as _OrderField


class ActivityOrderItem(_OrderBase):
    id: str = _OrderField(..., min_length=1, max_length=64)
    day: int = _OrderField(..., ge=1, le=60)
    sort_order: int = _OrderField(..., ge=0)


class ReorderActivitiesRequest(_OrderBase):
    items: list[ActivityOrderItem] = _OrderField(default_factory=list)


ActivityOrderItem.model_rebuild()
ReorderActivitiesRequest.model_rebuild()


@app.put("/api/trips/{trip_id}/activities/reorder", tags=["Activities"])
def reorder_trip_activities(
    trip_id: str,
    payload: ReorderActivitiesRequest,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Persists drag-and-drop sequence and cross-day moves in PostgreSQL."""
    trip = get_trip_or_404(db, trip_id, current_user)
    by_id = {act.id: act for act in trip.activities}

    for entry in payload.items:
        target = by_id.get(entry.id)
        if target:
            target.day = max(1, min(trip.duration, int(entry.day)))
            target.sort_order = int(entry.sort_order)

    db.commit()
    db.refresh(trip)

    ordered = sorted(trip.activities, key=lambda a: (a.day, a.sort_order))
    return {
        "trip_id": trip.id,
        "activities": [
            {
                "id": a.id,
                "day": a.day,
                "time_slot": a.time_slot,
                "title": a.title,
                "category": a.category,
                "cost": a.cost,
                "sort_order": a.sort_order,
            }
            for a in ordered
        ],
    }


# ---------------------------------------------------------------------------
# PART 3: LIVE CURRENCY CONVERTER & BUDGET BURN-RATE ANALYTICS
# ---------------------------------------------------------------------------
_USD_REFERENCE_RATES = {
    "USD": 1.0,
    "INR": 84.50,
    "EUR": 0.92,
    "GBP": 0.79,
    "JPY": 153.50,
    "NPR": 135.20,
    "THB": 34.40,
    "AED": 3.67,
    "SGD": 1.34,
    "AUD": 1.54,
    "CAD": 1.40,
    "CHF": 0.88,
}


def _get_rates_for_base(base_currency: str) -> tuple[dict[str, float], str]:
    import json as _fx_json
    import urllib.request as _fx_req

    base = base_currency.strip().upper() or "USD"
    if base not in _USD_REFERENCE_RATES:
        base = "USD"

    url = f"https://open.er-api.com/v6/latest/{base}"
    try:
        req = _fx_req.Request(url, headers={"User-Agent": "NOMAD-AI-Finance/1.0"})
        with _fx_req.urlopen(req, timeout=5) as resp:
            data = _fx_json.loads(resp.read().decode("utf-8"))
        if data.get("result") == "success" and isinstance(data.get("rates"), dict):
            rates = {k: float(data["rates"][k]) for k in _USD_REFERENCE_RATES if k in data["rates"]}
            if len(rates) >= 5:
                return rates, "live"
    except Exception:
        pass

    base_in_usd = _USD_REFERENCE_RATES.get(base, 1.0)
    fallback_rates = {
        code: round(rate / base_in_usd, 6)
        for code, rate in _USD_REFERENCE_RATES.items()
    }
    return fallback_rates, "reference"


@app.get("/api/finance/rates", tags=["Finance"])
def get_exchange_rates_endpoint(base: str = "USD") -> dict:
    """Returns live or cached reference exchange rates for major travel currencies."""
    clean_base = base.strip().upper() if base else "USD"
    if clean_base not in _USD_REFERENCE_RATES:
        clean_base = "USD"
    rates, source = _get_rates_for_base(clean_base)
    return {
        "base": clean_base,
        "source": source,
        "rates": rates,
    }


@app.get("/api/trips/{trip_id}/finance-summary", tags=["Finance"])
def get_trip_finance_summary(
    trip_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Computes category breakdown, daily burn rate, and confirmed booking totals."""
    trip = get_trip_or_404(db, trip_id, current_user)
    curr = (trip.currency or "USD").upper()
    rates, _ = _get_rates_for_base(curr)

    category_totals = {
        "accommodation": 0.0,
        "transport": 0.0,
        "food": 0.0,
        "activities": 0.0,
    }
    for act in trip.activities:
        cat = (act.category or "activities").strip().lower()
        if cat not in category_totals:
            cat = "activities"
        category_totals[cat] += float(act.cost or 0.0)

    planned_total = round(sum(category_totals.values()), 2)

    bookings = (
        db.query(models.Booking)
        .filter(models.Booking.trip_id == trip.id)
        .all()
    )
    booked_total = 0.0
    for b in bookings:
        b_curr = (b.currency or curr).upper()
        b_amt = float(b.price or 0.0)
        if b_curr == curr:
            booked_total += b_amt
        elif b_curr in rates and rates[b_curr] > 0:
            booked_total += b_amt / rates[b_curr]
        else:
            booked_total += b_amt
    booked_total = round(booked_total, 2)

    days = max(1, int(trip.duration or 1))
    budget = max(0.0, float(trip.budget or 0.0))
    daily_allowance = round(budget / days, 2)
    daily_burn = round(planned_total / days, 2)
    remaining = round(budget - planned_total, 2)
    utilization_pct = round((planned_total / budget) * 100, 1) if budget > 0 else 0.0

    status_flag = "healthy"
    if budget > 0 and planned_total > budget:
        status_flag = "overspent"
    elif budget > 0 and utilization_pct >= 85.0:
        status_flag = "warning"

    return {
        "trip_id": trip.id,
        "destination": trip.destination,
        "currency": curr,
        "duration": days,
        "budget": budget,
        "planned_total": planned_total,
        "booked_total": booked_total,
        "booked_count": len(bookings),
        "remaining": remaining,
        "daily_allowance": daily_allowance,
        "daily_burn": daily_burn,
        "utilization_pct": utilization_pct,
        "status": status_flag,
        "categories": {k: round(v, 2) for k, v in category_totals.items()},
    }


# ---------------------------------------------------------------------------
# PART 4: VISA, ENTRY & HEALTH ADVISORY ENDPOINT
# ---------------------------------------------------------------------------
@app.get("/api/advisory/visa", tags=["Advisory"])
def get_visa_advisory_endpoint(
    passport: str = "India",
    destination: str = "Nepal",
    days: int = 5,
    purpose: str = "tourism",
) -> dict:
    """Returns visa status, document checklist, health tips, and customs guidance."""
    if len(destination.strip()) < 2:
        raise HTTPException(status_code=400, detail="Enter a destination to check visa rules.")
    return visa_service.check_visa_and_entry_advisory(
        passport=passport,
        destination=destination,
        days=days,
        purpose=purpose,
    )


import smart_recommend_service
from typing import Optional as _RecOptional
from pydantic import BaseModel as _RecBase, Field as _RecField


class SmartMatchBody(_RecBase):
    mood: str = _RecField(default="all", max_length=40)
    budget: _RecOptional[float] = _RecField(default=None)
    currency: str = _RecField(default="USD", max_length=10)
    travel_style: str = _RecField(default="balanced", max_length=40)
    history: list[str] = _RecField(default_factory=list)
    exclude: list[str] = _RecField(default_factory=list)
    like_destination: _RecOptional[str] = _RecField(default=None, max_length=120)
    seed: _RecOptional[str] = _RecField(default=None, max_length=64)
    limit: int = _RecField(default=6, ge=1, le=12)


SmartMatchBody.model_rebuild()


@app.get("/api/recommendations/fresh", tags=["Recommendations"])
def get_fresh_recommendations_endpoint(
    mood: str = "all",
    exclude: str = "",
    like: str = "",
    seed: str = "",
    limit: int = 6,
) -> dict:
    excluded_list = [x.strip() for x in exclude.split(",") if x.strip()]
    return smart_recommend_service.get_dynamic_recommendations(
        mood=mood,
        exclude_destinations=excluded_list,
        like_destination=like.strip() or None,
        seed=seed.strip() or None,
        limit=max(1, min(12, limit)),
    )


@app.post("/api/recommendations/smart-match", tags=["Recommendations"])
def post_smart_match_endpoint(
    payload: SmartMatchBody,
    db: Session = Depends(get_db),
    current_user: _RecOptional[User] = Depends(get_optional_user),
) -> dict:
    db_history: list[str] = list(payload.history)
    try:
        query = db.query(models.Trip)
        if current_user:
            query = query.filter(models.Trip.user_id == current_user.id)
        for t in query.order_by(models.Trip.created_at.desc()).limit(6).all():
            if t.destination and t.destination not in db_history:
                db_history.append(t.destination)
    except Exception:
        pass

    return smart_recommend_service.get_dynamic_recommendations(
        mood=payload.mood,
        budget=payload.budget,
        currency=payload.currency,
        travel_style=payload.travel_style,
        history_destinations=db_history,
        exclude_destinations=payload.exclude,
        like_destination=payload.like_destination,
        seed=payload.seed,
        limit=payload.limit,
    )


# ---------------------------------------------------------------------------
# UPGRADE 1: LIVE DESTINATION WEATHER & GOLDEN-HOUR ENDPOINT
# ---------------------------------------------------------------------------
import weather_service


@app.get("/api/weather/forecast", tags=["Weather"])
def get_weather_forecast_endpoint(
    destination: str = "Kathmandu, Nepal",
    days: int = 5,
) -> dict:
    """Returns 5-day live forecast, rain probability, and golden-hour windows."""
    return weather_service.get_destination_weather(destination=destination, days=days)


# ---------------------------------------------------------------------------
# UPGRADE 3: INLINE ACTIVITY UPDATE ENDPOINT
# ---------------------------------------------------------------------------
from typing import Optional as _ActOpt
from pydantic import BaseModel as _ActBase, Field as _ActField


class UpdateActivityRequest(_ActBase):
    title: _ActOpt[str] = _ActField(default=None, min_length=1, max_length=150)
    time_slot: _ActOpt[str] = _ActField(default=None, max_length=30)
    category: _ActOpt[str] = _ActField(default=None, max_length=30)
    cost: _ActOpt[float] = _ActField(default=None, ge=0)
    day: _ActOpt[int] = _ActField(default=None, ge=1, le=60)


UpdateActivityRequest.model_rebuild()


@app.patch("/api/activities/{activity_id}", tags=["Activities"])
def update_activity_inline_endpoint(
    activity_id: str,
    payload: UpdateActivityRequest,
    db: Session = Depends(get_db),
) -> dict:
    """Updates an existing itinerary activity's title, time slot, category, cost, or day."""
    act = db.query(models.Activity).filter(models.Activity.id == activity_id).first()
    if not act:
        raise HTTPException(status_code=404, detail="Activity not found.")

    if payload.title is not None:
        act.title = payload.title.strip()[:150]
    if payload.time_slot is not None:
        act.time_slot = payload.time_slot.strip()[:30] or "Flexible"
    if payload.category is not None:
        clean_cat = payload.category.strip().lower()
        if clean_cat in {"activities", "food", "transport", "accommodation"}:
            act.category = clean_cat
    if payload.cost is not None:
        act.cost = round(float(payload.cost), 2)
    if payload.day is not None:
        act.day = int(payload.day)

    db.commit()
    db.refresh(act)
    return {
        "id": act.id,
        "trip_id": act.trip_id,
        "day": act.day,
        "time_slot": act.time_slot,
        "title": act.title,
        "category": act.category,
        "cost": act.cost,
    }


# ---------------------------------------------------------------------------
# UPGRADE 4: PERSISTENT TRIP NOTES & MEMO PAD ENDPOINTS
# ---------------------------------------------------------------------------
from pydantic import BaseModel as _NoteBase, Field as _NoteField


class TripNotePayload(_NoteBase):
    content: str = _NoteField(default="", max_length=10000)


TripNotePayload.model_rebuild()


@app.get("/api/trips/{trip_id}/notes", tags=["Notes"])
def get_trip_notes_endpoint(
    trip_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Fetches saved travel notes for the specified trip."""
    trip = get_trip_or_404(db, trip_id, current_user)
    row = db.query(models.TripNote).filter(models.TripNote.trip_id == trip.id).first()
    return {
        "trip_id": trip.id,
        "content": row.content if row else "",
        "updated_at": row.updated_at.isoformat() if row and row.updated_at else None,
    }


@app.put("/api/trips/{trip_id}/notes", tags=["Notes"])
def save_trip_notes_endpoint(
    trip_id: str,
    payload: TripNotePayload,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
) -> dict:
    """Creates or updates travel notes for the specified trip in PostgreSQL."""
    trip = get_trip_or_404(db, trip_id, current_user)
    row = db.query(models.TripNote).filter(models.TripNote.trip_id == trip.id).first()
    if row:
        row.content = payload.content
    else:
        row = models.TripNote(trip_id=trip.id, content=payload.content)
        db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "trip_id": trip.id,
        "content": row.content,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


# ---------------------------------------------------------------------------
# PERFORMANCE & RELIABILITY PATCH: GZIP COMPRESSION & FULL TABLE SYNC
# ---------------------------------------------------------------------------
from fastapi.middleware.gzip import GZipMiddleware as _NomadGZip

if not any(m.cls is _NomadGZip for m in app.user_middleware):
    app.add_middleware(_NomadGZip, minimum_size=800)

models.Base.metadata.create_all(bind=database.engine)
