"""
NOMAD AI — Visa, Entry & Health Advisory Engine
Evaluates passport-to-destination entry requirements, document checklists,
health guidance, and customs notes via NOMAD Intelligence with curated fallbacks.
"""

from typing import Any
from urllib.parse import quote_plus
from pydantic import BaseModel, Field
from ai_service import AIServiceError, _generate_structured


class VisaAdvisorySchema(BaseModel):
    entry_status: str = Field(
        description="Must be one of: Visa-Free, e-Visa / eTA, Visa on Arrival, Embassy Visa Required, or Domestic / Treaty Access."
    )
    max_stay: str = Field(
        description="Typical permitted stay duration, e.g., 'Up to 30 days' or 'Up to 90 days'."
    )
    passport_validity: str = Field(
        description="Minimum passport validity and blank page requirement, e.g., '6+ months beyond arrival · 2 blank pages'."
    )
    processing_and_fee: str = Field(
        description="Estimated processing window and approximate consular/e-Visa fee range."
    )
    summary: str = Field(
        description="Concise 2-sentence overview of entry rules and arrival procedures for this passport and destination."
    )
    required_documents: list[str] = Field(
        description="4-5 essential entry documents (e.g., return flight, hotel confirmation, bank statement, digital photo)."
    )
    health_and_vaccines: list[str] = Field(
        description="2-3 practical vaccination, health certificate, or medical insurance advisories."
    )
    customs_and_currency: list[str] = Field(
        description="2-3 customs rules, currency declaration thresholds, or restricted item reminders."
    )


def _fallback_advisory(passport: str, destination: str, days: int) -> dict[str, Any]:
    p_low = passport.strip().lower()
    d_low = destination.strip().lower()

    if "india" in p_low and ("nepal" in d_low or "kathmandu" in d_low or "pokhara" in d_low):
        return {
            "entry_status": "Domestic / Treaty Access",
            "max_stay": "Unlimited stay (Indo-Nepal Treaty)",
            "passport_validity": "Valid Indian Passport or Voter ID Card",
            "processing_and_fee": "No visa or fee required for Indian citizens",
            "summary": "Indian citizens generally do not need a visa to enter Nepal and can travel by air or land using a valid Indian passport or original Voter ID card. Keep printed hotel and return flight details handy at airport immigration.",
            "required_documents": [
                "Valid Indian Passport (6+ months validity) or original Voter ID",
                "Confirmed return or onward flight/bus itinerary",
                "Hotel reservation or host address in Nepal",
                "Travel medical insurance covering high-altitude trekking (if applicable)",
            ],
            "health_and_vaccines": [
                "Routine vaccinations up to date; Hepatitis A and Typhoid are commonly recommended",
                "Carry altitude sickness medication if ascending above 2,500m",
            ],
            "customs_and_currency": [
                "Carrying INR 500 and INR 2,000 denomination notes into Nepal faces strict restrictions; prefer INR 100 notes or USD",
                "Declare foreign currency exceeding $5,000 USD equivalent on arrival",
            ],
        }

    if "india" in p_low and any(k in d_low for k in ("thailand", "bangkok", "phuket", "chiang mai", "malaysia", "kuala lumpur")):
        return {
            "entry_status": "Visa-Free",
            "max_stay": "Typically up to 30 days per visit",
            "passport_validity": "Minimum 6 months beyond arrival · 2 blank pages",
            "processing_and_fee": "No visa fee · Digital arrival card required before landing",
            "summary": f"Indian passport holders usually qualify for short-term visa-free tourism entry to {destination}, subject to completing the mandatory online arrival card prior to departure. Immigration officers commonly verify return tickets and proof of funds.",
            "required_documents": [
                "Passport valid for at least 6 months from arrival date",
                "Completed Digital Arrival Card (submitted 1–3 days before flight)",
                "Confirmed return flight ticket within permitted stay window",
                "Confirmed hotel bookings and proof of sufficient funds (~$500–$700 USD equivalent)",
            ],
            "health_and_vaccines": [
                "Yellow Fever vaccination certificate required only if arriving from an endemic country",
                "Comprehensive travel health insurance recommended for medical emergencies",
            ],
            "customs_and_currency": [
                "E-cigarettes and vaping devices are strictly prohibited in Thailand",
                "Declare cash exceeding local customs thresholds upon arrival",
            ],
        }

    if "india" in p_low and any(k in d_low for k in ("vietnam", "hanoi", "ho chi minh", "dubai", "uae", "abu dhabi", "singapore", "sri lanka", "japan", "tokyo", "kyoto", "uk", "london")):
        return {
            "entry_status": "e-Visa / eTA",
            "max_stay": "Typically 14 to 90 days depending on visa tier",
            "passport_validity": "Minimum 6 months beyond arrival · 2 blank pages",
            "processing_and_fee": "About 3–7 business days online · ~$25–$60 USD",
            "summary": f"Travelers holding an {passport} passport typically apply online for an electronic visa (e-Visa) before boarding flights to {destination}. Submit your application at least 1–2 weeks ahead of travel to allow for consular review.",
            "required_documents": [
                "Passport bio-page scan valid for 6+ months beyond return date",
                "Recent passport-sized digital photograph on a plain white background",
                "Confirmed round-trip flight reservation and hotel vouchers",
                "Recent 3-month bank statement showing sufficient travel balance",
            ],
            "health_and_vaccines": [
                "Ensure routine immunizations are current; check seasonal advisories before departure",
                "Carry digital and printed copies of travel medical insurance",
            ],
            "customs_and_currency": [
                "Carry a printed copy of your approved e-Visa grant notice for airline check-in",
                "Declare currency exceeding $5,000–$10,000 USD equivalent at customs",
            ],
        }

    return {
        "entry_status": "e-Visa / eTA",
        "max_stay": f"Typically 30 to 90 days (covers your {days}-day trip)",
        "passport_validity": "Minimum 6 months beyond arrival · 2 blank pages",
        "processing_and_fee": "About 3–10 business days · Varies by nationality",
        "summary": f"Entry rules for {destination} depend on your {passport} passport nationality and trip purpose. Most international corridors require a passport valid for at least 6 months, onward travel proof, and either an electronic authorization or consular visa.",
        "required_documents": [
            "Valid passport with at least 6 months remaining validity",
            "Confirmed return or onward flight reservation",
            "Confirmed hotel or accommodation booking for full stay",
            "Proof of financial means and travel medical insurance policy",
        ],
        "health_and_vaccines": [
            "Verify routine vaccines and any destination-specific health certificates before flying",
            "Keep prescription medications in original labeled packaging with a doctor's note",
        ],
        "customs_and_currency": [
            "Declare cash or monetary instruments above local customs limits (commonly ~$10,000 USD equivalent)",
            "Check local restrictions on drones, medications, and agricultural goods before packing",
        ],
    }


def check_visa_and_entry_advisory(
    passport: str,
    destination: str,
    days: int = 5,
    purpose: str = "tourism",
) -> dict[str, Any]:
    clean_passport = passport.strip() or "India"
    clean_dest = destination.strip() or "Nepal"
    clean_days = max(1, min(90, int(days or 5)))

    prompt = (
        f"Provide a structured, accurate travel entry, visa, health, and customs advisory for a citizen holding a "
        f"'{clean_passport}' passport traveling to '{clean_dest}' for {clean_days} days for {purpose}. "
        "Use realistic ranges for fees and processing times, note the 6-month passport validity rule where applicable, "
        "and keep guidance concise and practical."
    )

    try:
        parsed, _ = _generate_structured(
            prompt_text=prompt,
            response_schema=VisaAdvisorySchema,
            temperature=0.35,
        )
        advisory = parsed.model_dump()
        source = "nomad-engine"
    except AIServiceError:
        advisory = _fallback_advisory(clean_passport, clean_dest, clean_days)
        source = "reference"

    iata_url = "https://www.iata.org/en/services/compliance/timatic/travel-documentation/"
    official_search_url = f"https://www.google.com/search?q={quote_plus(clean_dest + ' official government evisa immigration portal for ' + clean_passport)}"

    return {
        "passport": clean_passport,
        "destination": clean_dest,
        "days": clean_days,
        "purpose": purpose,
        "source": source,
        "iata_url": iata_url,
        "official_search_url": official_search_url,
        **advisory,
    }