"""
NOMAD AI — SQLAlchemy ORM Models (Phase 4)
Defines the PostgreSQL tables (trips and activities) and their one-to-many relationship.
"""

from datetime import date, datetime, timezone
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


class Trip(Base):
    """Represents a travel plan stored in the 'trips' PostgreSQL table."""

    __tablename__ = "trips"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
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

    # One-to-many relationship: One Trip can have many Activities.
    # Deleting a Trip automatically deletes all of its child Activities.
    activities: Mapped[list["Activity"]] = relationship(
        "Activity",
        back_populates="trip",
        cascade="all, delete-orphan",
        order_by="Activity.day",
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

    # Links each Activity back to its parent Trip object
    trip: Mapped["Trip"] = relationship("Trip", back_populates="activities")
