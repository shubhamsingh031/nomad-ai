"""
NOMAD AI — SQLAlchemy ORM Models (Phase 4 + Auth)
Defines the PostgreSQL tables (users, trips, and activities) and their relationships.
"""

from datetime import date, datetime, timezone
from typing import Optional
from uuid import uuid4

from sqlalchemy import Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database import Base


def generate_uuid() -> str:
    """Generates a unique string UUID for primary keys."""
    return str(uuid4())


def utc_now() -> datetime:
    """Returns the current timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class User(Base):
    """Represents a registered user stored in the 'users' PostgreSQL table."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )

    trips: Mapped[list["Trip"]] = relationship(
        "Trip",
        back_populates="owner",
        cascade="all, delete-orphan",
    )


class Trip(Base):
    """Represents a travel plan stored in the 'trips' PostgreSQL table."""

    __tablename__ = "trips"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    origin: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    destination: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    duration: Mapped[int] = mapped_column(Integer, nullable=False)
    budget: Mapped[float] = mapped_column(Float, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="USD")
    travel_style: Mapped[str] = mapped_column(String(50), nullable=False, default="balanced")
    prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )

    owner: Mapped[Optional["User"]] = relationship("User", back_populates="trips")

    activities: Mapped[list["Activity"]] = relationship(
        "Activity",
        back_populates="trip",
        cascade="all, delete-orphan",
        order_by="Activity.day, Activity.sort_order",
    )


class Activity(Base):
    """Represents a single itinerary item stored in the 'activities' PostgreSQL table."""

    __tablename__ = "activities"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    trip_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("trips.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    day: Mapped[int] = mapped_column(Integer, nullable=False)
    time_slot: Mapped[str] = mapped_column(String(30), nullable=False, default="Flexible")
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    category: Mapped[str] = mapped_column(String(30), nullable=False, default="activities")
    cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    trip: Mapped["Trip"] = relationship("Trip", back_populates="activities")


class Booking(Base):
    """Represents a simulated flight, train, hotel, or experience reservation."""

    __tablename__ = "bookings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    trip_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("trips.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    booking_type: Mapped[str] = mapped_column(String(30), nullable=False, default="flight")
    provider: Mapped[str] = mapped_column(String(120), nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    subtitle: Mapped[str] = mapped_column(String(220), nullable=False, default="")
    origin: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    destination: Mapped[str] = mapped_column(String(120), nullable=False)
    travel_date: Mapped[str] = mapped_column(String(30), nullable=False)
    time_window: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    guests: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    passenger_name: Mapped[str] = mapped_column(String(120), nullable=False, default="Guest Traveler")
    cabin_or_room: Mapped[str] = mapped_column(String(120), nullable=False, default="Standard")
    price: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="USD")
    pnr_code: Mapped[str] = mapped_column(String(24), unique=True, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="CONFIRMED")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )

class ChecklistItem(Base):
    __tablename__ = "checklist_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    trip_id: Mapped[str] = mapped_column(String(36), ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(60), nullable=False, default="Essentials")
    item_text: Mapped[str] = mapped_column(String(200), nullable=False)
    is_checked: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class TripSplitExpense(Base):
    __tablename__ = "trip_split_expenses"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    trip_id: Mapped[str] = mapped_column(String(36), ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    paid_by: Mapped[str] = mapped_column(String(100), nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="USD")
    participants: Mapped[str] = mapped_column(Text, nullable=False, default="")

class SharedTrip(Base):
    """Maps a public share token to a saved trip for read-only viewing and cloning."""

    __tablename__ = "shared_trips"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    share_token: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    trip_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("trips.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    shared_by: Mapped[str] = mapped_column(String(120), nullable=False, default="NOMAD Traveler")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )


class TripNote(Base):
    """Stores persistent travel memos, check-in codes, and reflections per trip."""

    __tablename__ = "trip_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    trip_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("trips.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )
