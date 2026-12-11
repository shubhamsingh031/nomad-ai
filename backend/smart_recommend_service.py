from typing import Any
from pydantic import BaseModel, Field
from ai_service import AIServiceError, _generate_structured


class SmartDestinationPick(BaseModel):
    destination: str = Field(description="City/region and country, e.g., Pokhara, Nepal.")
    region: str = Field(description="Geographic region, e.g., Himalayas, South Asia.")
    match_score: int = Field(description="Personalized fit score between 82 and 99.")
    season_fit: str = Field(description="Weather and crowd outlook for the chosen travel month.")
    transit_estimate: str = Field(description="Estimated travel time from origin, e.g., ~2h direct flight.")
    estimated_budget: float = Field(description="Realistic total trip cost in the requested currency.")
    currency: str = Field(description="Currency code matching request.")
    days: int = Field(description="Recommended trip duration in days.")
    style: str = Field(description="Best matching style: balanced, budget, cultural, adventure, or luxury.")
    why_it_fits: list[str] = Field(description="3 concise, personalized reasons why this destination fits.")
    top_experiences: list[str] = Field(description="3 standout local experiences.")
    itinerary_prompt: str = Field(description="Ready-to-use 1-sentence prompt for the Trip Architect.")


class SmartRecommendResponse(BaseModel):
    recommendations: list[SmartDestinationPick] = Field(
        description="Exactly 4 ranked, personalized destination recommendations."
    )


def recommend_smart_destinations(
    origin: str,
    budget: float,
    currency: str,
    days: int,
    travel_style: str,
    interests: str,
    travel_month: str = "Flexible",
    reference_place: str = "",
    avoid_destinations: list[str] | None = None,
) -> dict[str, Any]:
    orig = origin.strip() or "New Delhi"
    avoid_list = [d.strip() for d in (avoid_destinations or []) if d and d.strip()]
    avoid_clause = (
        f"Do NOT recommend any of these already-visited or planned places: {', '.join(avoid_list[:12])}. "
        if avoid_list
        else ""
    )
    similar_clause = (
        f"The traveler loved '{reference_place}' and wants fresh destinations with a similar spirit, scenery, or cultural depth. "
        if reference_place.strip()
        else ""
    )

    prompt_text = (
        f"Act as an expert travel matchmaker. Recommend 4 distinct destinations departing from '{orig}' "
        f"for {days} days with a total budget of {budget} {currency}. "
        f"Preferred travel style: {travel_style}. Travel month/season: {travel_month}. "
        f"Interests & vibes: {interests or 'scenic views, local food, culture'}. "
        f"{similar_clause}{avoid_clause}"
        "Rank them from highest match_score to lowest, ensuring realistic costs within budget and accurate seasonal weather."
    )

    try:
        parsed, model_used = _generate_structured(
            prompt_text=prompt_text,
            response_schema=SmartRecommendResponse,
            temperature=0.65,
        )
        picks = [p.model_dump() for p in parsed.recommendations[:4]]
        picks.sort(key=lambda x: x.get("match_score", 0), reverse=True)
        return {
            "ai_source": "gemini",
            "model_used": model_used,
            "excluded_count": len(avoid_list),
            "recommendations": picks,
        }
    except AIServiceError:
        mult = 82.0 if currency == "INR" else (0.92 if currency == "EUR" else (0.79 if currency == "GBP" else 1.0))
        fallback = [
            {
                "destination": "Pokhara & Annapurna Foothills, Nepal",
                "region": "Himalayas, South Asia",
                "match_score": 96,
                "season_fit": f"Crisp mountain visibility for {travel_month}",
                "transit_estimate": f"~2h flight from {orig}",
                "estimated_budget": round(min(budget, 420 * mult), 2),
                "currency": currency,
                "days": days,
                "style": travel_style,
                "why_it_fits": [
                    "Fits comfortably inside your target budget with high value stays",
                    "Combines serene lakeside mornings with dramatic Himalayan panoramas",
                    "Easy visa-free/on-arrival access and short transit time",
                ],
                "top_experiences": ["Sarangkot sunrise", "Phewa Lake boat ride", "Old Bazaar momo walk"],
                "itinerary_prompt": f"{days}-day scenic mountain and lakeside escape in Pokhara with sunrise viewpoints and local food.",
            },
            {
                "destination": "Udaipur & Kumbhalgarh, India",
                "region": "Rajasthan, India",
                "match_score": 93,
                "season_fit": f"Pleasant heritage sightseeing weather in {travel_month}",
                "transit_estimate": f"~1.5h flight or overnight rail from {orig}",
                "estimated_budget": round(min(budget, 340 * mult), 2),
                "currency": currency,
                "days": days,
                "style": travel_style,
                "why_it_fits": [
                    "Rich lakeside palaces and hilltop fort architecture",
                    "Strong culinary and rooftop dining culture",
                    "Short travel leg maximizes actual exploration days",
                ],
                "top_experiences": ["Lake Pichola sunset cruise", "City Palace walk", "Kumbhalgarh fort wall"],
                "itinerary_prompt": f"{days}-day lakeside palace, heritage walk, and rooftop culinary itinerary in Udaipur.",
            },
            {
                "destination": "Hanoi & Ninh Binh, Vietnam",
                "region": "Northern Vietnam",
                "match_score": 90,
                "season_fit": f"Lush limestone karsts and mild temperatures in {travel_month}",
                "transit_estimate": f"~4.5h flight from {orig}",
                "estimated_budget": round(min(budget, 680 * mult), 2),
                "currency": currency,
                "days": days,
                "style": travel_style,
                "why_it_fits": [
                    "World-famous street food and cafe culture at budget-friendly prices",
                    "Dramatic river boat rides through Trang An caves",
                    "High variety of culture, nature, and night markets",
                ],
                "top_experiences": ["Old Quarter food tour", "Trang An sampan boat", "Mua Cave viewpoint"],
                "itinerary_prompt": f"{days}-day cultural and karst landscape journey across Hanoi Old Quarter and Ninh Binh.",
            },
        ]
        return {
            "ai_source": "fallback",
            "model_used": "fallback",
            "excluded_count": len(avoid_list),
            "recommendations": fallback,
        }