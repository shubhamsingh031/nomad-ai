import random
import string
from typing import Any
from urllib.parse import quote_plus

from pydantic import BaseModel, Field

from ai_service import AIServiceError, _generate_structured


class AIBookingOption(BaseModel):
    provider: str = Field(description="Realistic airline, rail operator, hotel, or tour operator.")
    title: str = Field(description="Clear route or property title.")
    subtitle: str = Field(description="Short summary of stops, duration, or neighborhood.")
    time_window: str = Field(description="Departure/arrival time or check-in/out window.")
    cabin_or_room: str = Field(description="Default fare class, coach, or room type.")
    highlights: list[str] = Field(description="2-3 short perks.")
    price: float = Field(description="Realistic simulated price in the requested currency.")
    badge: str = Field(description="Short tag like 'Fastest', 'Best Value', or 'Top Rated'.")


class AIBookingSearchResponse(BaseModel):
    options: list[AIBookingOption] = Field(description="Exactly 4 diverse booking options.")


def generate_pnr(booking_type: str) -> str:
    prefix = {"flight": "NMD", "train": "IRN", "hotel": "HTL", "experience": "EXP"}.get(booking_type, "NMD")
    code = "".join(random.choices(string.ascii_uppercase + string.digits, k=6))
    return f"{prefix}-{code}"


def _build_external_search_url(booking_type: str, origin: str, destination: str, travel_date: str) -> str:
    orig_q = quote_plus(origin or "New Delhi")
    dest_q = quote_plus(destination)
    if booking_type == "flight":
        return f"https://www.google.com/travel/flights?q=Flights+from+{orig_q}+to+{dest_q}+on+{quote_plus(travel_date)}"
    if booking_type == "train":
        return f"https://www.rome2rio.com/map/{orig_q}/{dest_q}"
    if booking_type == "hotel":
        return f"https://www.booking.com/searchresults.html?ss={dest_q}&checkin={quote_plus(travel_date)}"
    return f"https://www.getyourguide.com/s/?q={dest_q}"


def _fallback_options(booking_type: str, origin: str, destination: str, guests: int, currency: str) -> list[dict[str, Any]]:
    orig = origin.strip() or "Origin Hub"
    dest = destination.strip()
    mult = 82.0 if currency == "INR" else (0.92 if currency == "EUR" else (0.79 if currency == "GBP" else 1.0))
    g = max(1, guests)

    if booking_type == "train":
        base = [
            ("Vande Bharat / Express Rail", f"{orig} to {dest} Superfast", "Direct rail corridor - Reserved seating", "06:15 - 12:40 (6h 25m)", "Executive Chair Car (EC)", ["Meals onboard", "Power outlets"], 38),
            ("Regional Intercity Express", f"{orig} to {dest} Day Express", "1 major junction stop - Scenic route", "09:30 - 17:10 (7h 40m)", "AC 2-Tier Sleeper (2A)", ["Confirmed berth", "Bedding included"], 24),
            ("Overnight Mail Express", f"{orig} to {dest} Nightliner", "Overnight transit - Save a hotel night", "21:45 - 06:30 (8h 45m)", "AC 3-Tier (3A)", ["Upper/Lower berth", "Blanket kit"], 16),
            ("VistaDome Panorama Coach", f"{orig} to {dest} Scenic Rail", "Glass-roof observation carriage", "08:00 - 15:15 (7h 15m)", "Panorama First Class", ["360 glass windows", "Welcome drink"], 48),
        ]
    elif booking_type == "hotel":
        base = [
            ("Nomad Heritage Boutique", f"{dest} Old Quarter Courtyard Hotel", "Walkable to landmarks - Rooftop terrace", "Check-in 14:00 - Check-out 11:00", "Deluxe King Room", ["Breakfast included", "Free Wi-Fi"], 85),
            ("Grand Horizon Resort & Spa", f"{dest} Panoramic View Suites", "Skyline views - Pool & spa", "Check-in 15:00 - Check-out 12:00", "Executive Suite", ["Spa access", "Airport pickup"], 165),
            ("The Travelers Commons", f"{dest} Central Social Hostel & Lofts", "Co-working lounge - Nightly walking tours", "Check-in 13:00 - Check-out 11:00", "Private Twin Studio", ["Central transit", "24h front desk"], 42),
            ("Artisan Residence", f"{dest} Cultural District Suites", "Locally crafted interiors - Quiet garden", "Check-in 14:00 - Check-out 11:00", "Garden Balcony Room", ["Local breakfast", "Late checkout"], 110),
        ]
    elif booking_type == "experience":
        base = [
            ("Nomad Local Walkers", f"{dest} Heritage & Street Food Safari", "4-hour guided small-group tasting walk", "16:30 - 20:30 (4h)", "Small Group Pass (Max 8)", ["8+ tastings", "Local historian"], 32),
            ("Summit & Horizon Expeditions", f"{dest} Sunrise Viewpoint & Photo Tour", "Early-access golden hour excursion", "05:15 - 10:30 (5h 15m)", "All-Inclusive Day Pass", ["Hotel pickup", "Hot breakfast"], 55),
            ("Artisan Guild Workshops", f"{dest} Traditional Craft & Cooking Class", "Hands-on market visit and studio session", "10:00 - 14:00 (4h)", "Studio Workshop Ticket", ["Take-home craft", "Lunch included"], 45),
            ("Nomad City Pass", f"{dest} All-Access Museum & Transit Bundle", "Skip-the-line entry to top 5 landmarks", "Valid 48 Hours", "Digital QR Explorer Pass", ["Skip-the-line", "Audio guide"], 39),
        ]
    else:
        base = [
            ("Skyward Express", f"{orig} to {dest} Non-Stop", "Direct flight - High on-time record", "08:20 - 10:15 (1h 55m)", "Economy Flex - 15kg Bag", ["Free seat choice", "Snack included"], 125),
            ("Meridian Airlines", f"{orig} to {dest} Morning Direct", "Full-service carrier - Extra legroom", "11:10 - 13:10 (2h 00m)", "Premium Economy - 25kg Bag", ["Priority boarding", "Hot meal"], 185),
            ("AeroLite Hopper", f"{orig} to {dest} Saver", "Best budget fare - Carry-on friendly", "15:45 - 17:45 (2h 00m)", "Light Fare - 7kg Cabin", ["Mobile boarding", "Low fare"], 88),
            ("Starlight Airways", f"{orig} to {dest} Evening Flight", "Convenient evening departure", "19:30 - 21:25 (1h 55m)", "Economy Standard - 15kg Bag", ["Evening arrival", "Flexible change"], 115),
        ]

    badges = ["Best Value", "Top Rated", "Budget Pick", "Premium"]
    return [
        {
            "provider": prov,
            "title": title,
            "subtitle": sub,
            "time_window": tw,
            "cabin_or_room": cabin,
            "highlights": hi,
            "price": round(usd_price * mult * (1 if booking_type == "hotel" else g), 2),
            "badge": badges[idx % len(badges)],
        }
        for idx, (prov, title, sub, tw, cabin, hi, usd_price) in enumerate(base)
    ]


def search_booking_options(
    booking_type: str,
    origin: str,
    destination: str,
    travel_date: str,
    guests: int = 1,
    budget: float = 1000.0,
    currency: str = "USD",
    travel_style: str = "balanced",
) -> dict[str, Any]:
    b_type = booking_type.strip().lower()
    if b_type not in {"flight", "train", "hotel", "experience"}:
        b_type = "flight"

    orig = origin.strip() or "New Delhi"
    dest = destination.strip()
    g = max(1, min(12, guests))

    prompt_text = (
        f"Generate 4 realistic {b_type} booking options for a trip from '{orig}' to '{dest}' "
        f"on date '{travel_date}' for {g} traveler(s). Currency: {currency}. "
        f"Overall trip budget: {budget} {currency}. Travel style: {travel_style}. "
        "Use realistic airlines, rail operators, neighborhoods, or local tour styles for this destination."
    )

    try:
        parsed, model_used = _generate_structured(
            prompt_text=prompt_text,
            response_schema=AIBookingSearchResponse,
            temperature=0.55,
        )
        options = [opt.model_dump() for opt in parsed.options[:4]]
        ai_source = "gemini"
    except AIServiceError:
        options = _fallback_options(b_type, orig, dest, g, currency)
        model_used = "fallback"
        ai_source = "fallback"

    ext_url = _build_external_search_url(b_type, orig, dest, travel_date)
    for opt in options:
        opt["external_url"] = ext_url

    return {
        "booking_type": b_type,
        "origin": orig,
        "destination": dest,
        "travel_date": travel_date,
        "guests": g,
        "currency": currency,
        "ai_source": ai_source,
        "model_used": model_used,
        "options": options,
    }