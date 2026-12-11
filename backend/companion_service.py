from typing import Any
from pydantic import BaseModel, Field
from ai_service import AIServiceError, _generate_structured


class CopilotActivityEdit(BaseModel):
    day: int = Field(description="Day number starting at 1.")
    time_slot: str = Field(description="Morning, Afternoon, Evening, or Flexible.")
    title: str = Field(description="Concise activity title.")
    category: str = Field(description="Must be: activities, food, transport, or accommodation.")
    cost: float = Field(description="Estimated cost in the trip currency.")


class CopilotPlanResponse(BaseModel):
    reply: str = Field(description="Friendly 1-2 sentence explanation of how the itinerary was updated.")
    activities: list[CopilotActivityEdit] = Field(description="Full updated list of itinerary activities.")


class PackingEntry(BaseModel):
    category: str = Field(description="Clothing, Documents & Money, Tech & Gear, or Health & Toiletries.")
    item_text: str = Field(description="Specific item tailored to destination weather and activities.")


class PackingResponse(BaseModel):
    items: list[PackingEntry] = Field(description="14 practical packing items.")


class PhraseEntry(BaseModel):
    english: str = Field(description="English phrase.")
    local_script: str = Field(description="Phrase in local language.")
    phonetic: str = Field(description="Easy English phonetic pronunciation.")
    lang_code: str = Field(description="BCP-47 speech code like ja-JP, hi-IN, ne-NP, fr-FR, es-ES, it-IT, th-TH, vi-VN.")


class SurvivalKitResponse(BaseModel):
    language_name: str = Field(description="Primary local language.")
    emergency_number: str = Field(description="Local police/ambulance emergency number.")
    power_plug: str = Field(description="Plug types and voltage, e.g., Type C/D · 230V.")
    tipping_rule: str = Field(description="Concise tipping etiquette.")
    scam_alert: str = Field(description="One practical local safety or tourist-trap tip.")
    phrases: list[PhraseEntry] = Field(description="6 essential travel phrases.")


def run_trip_copilot(destination: str, duration: int, budget: float, currency: str, activities: list[dict], instruction: str) -> dict[str, Any]:
    prompt = (
        f"You are NOMAD AI Travel Copilot for a {duration}-day trip to '{destination}' (budget {budget} {currency}). "
        f"Current itinerary: {activities}. User request: '{instruction}'. "
        "Update the itinerary to satisfy the request while keeping realistic timing, categories (activities, food, transport, accommodation), and costs."
    )
    try:
        parsed, model_used = _generate_structured(prompt_text=prompt, response_schema=CopilotPlanResponse, temperature=0.5)
        return {"reply": parsed.reply, "activities": [a.model_dump() for a in parsed.activities], "model_used": model_used}
    except AIServiceError:
        return {"reply": "Kept your current schedule intact (AI offline fallback).", "activities": activities, "model_used": "fallback"}


def generate_packing_list(destination: str, duration: int, travel_style: str, activities: list[str]) -> list[dict[str, str]]:
    prompt = (
        f"Create a 14-item packing checklist for a {duration}-day {travel_style} trip to '{destination}'. "
        f"Planned activities include: {', '.join(activities[:10]) or 'sightseeing, walking, local dining'}. "
        "Group into Clothing, Documents & Money, Tech & Gear, and Health & Toiletries."
    )
    try:
        parsed, _ = _generate_structured(prompt_text=prompt, response_schema=PackingResponse, temperature=0.5)
        return [i.model_dump() for i in parsed.items[:16]]
    except AIServiceError:
        return [
            {"category": "Documents & Money", "item_text": "Passport / Govt ID & digital backup"},
            {"category": "Documents & Money", "item_text": "Local currency cash + travel card"},
            {"category": "Tech & Gear", "item_text": "Universal travel adapter & 10,000mAh power bank"},
            {"category": "Tech & Gear", "item_text": "Offline maps downloaded on phone"},
            {"category": "Clothing", "item_text": "Broken-in walking shoes & breathable socks"},
            {"category": "Clothing", "item_text": "Packable rain shell / windbreaker"},
            {"category": "Clothing", "item_text": "Modest outfit for temples or heritage sites"},
            {"category": "Health & Toiletries", "item_text": "Personal prescriptions, pain relief & electrolytes"},
            {"category": "Health & Toiletries", "item_text": "SPF 50 sunscreen & lip balm"},
        ]


def generate_survival_kit(destination: str) -> dict[str, Any]:
    prompt = f"Generate a compact local survival kit and 6 essential spoken phrases for travelers visiting '{destination}'."
    try:
        parsed, _ = _generate_structured(prompt_text=prompt, response_schema=SurvivalKitResponse, temperature=0.4)
        return parsed.model_dump()
    except AIServiceError:
        return {
            "language_name": "Local / English",
            "emergency_number": "112 (International Emergency)",
            "power_plug": "Type C / D / G · 220-240V",
            "tipping_rule": "5-10% at sit-down restaurants if service charge is not included.",
            "scam_alert": "Confirm meter usage or agree on taxi fare before departure at hubs.",
            "phrases": [
                {"english": "Hello / Greetings", "local_script": "Namaste / Hello", "phonetic": "Nah-mah-stay", "lang_code": "hi-IN"},
                {"english": "Thank you very much", "local_script": "Dhanyavaad", "phonetic": "Dhan-yah-vaad", "lang_code": "hi-IN"},
                {"english": "How much does this cost?", "local_script": "Iska kitna hai?", "phonetic": "Iss-kah kit-nah hai", "lang_code": "hi-IN"},
                {"english": "Where is the nearest station?", "local_script": "Station kahan hai?", "phonetic": "Stay-shun kah-haan hai", "lang_code": "hi-IN"},
                {"english": "Delicious food!", "local_script": "Khana bahut accha hai", "phonetic": "Khaa-nah bah-hut ach-chaa hai", "lang_code": "hi-IN"},
                {"english": "Please help me", "local_script": "Kripya madad karein", "phonetic": "Krip-yah mah-dad kah-rein", "lang_code": "hi-IN"},
            ],
        }