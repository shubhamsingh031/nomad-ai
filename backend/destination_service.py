"""
NOMAD AI — Destination Guide & Photo Gallery Service
Fetches structured place insights via Gemini AI and real travel photography
from Wikimedia Commons (no extra API keys required).
"""

import logging
import re
from typing import Any

import httpx
from pydantic import BaseModel, Field

from ai_service import AIServiceError, _generate_structured

logger = logging.getLogger("nomad_ai")

WIKIMEDIA_API_URL = "https://commons.wikimedia.org/w/api.php"
WIKIMEDIA_HEADERS = {
    "User-Agent": "NomadAI-TravelPlanner/1.1 (https://github.com/shubhamsingh031/nomad-ai)"
}

# In-memory cache so repeated loads of the same destination are instant
_GUIDE_CACHE: dict[str, dict[str, Any]] = {}


class AIDestinationGuide(BaseModel):
    place_title: str = Field(description="Clean destination name, e.g., Nepal or Kyoto, Japan.")
    tagline: str = Field(description="Short 1-line evocative subtitle capturing the place.")
    summary: str = Field(
        description="2-3 informative sentences describing geography, culture, and travel appeal."
    )
    best_time_to_visit: str = Field(description="Best months/seasons to visit, e.g., Oct-Nov & Mar-Apr.")
    local_currency: str = Field(description="Official currency name and code, e.g., Nepalese Rupee (NPR).")
    primary_language: str = Field(description="Main spoken language(s) and English availability.")
    visa_entry_tip: str = Field(
        description="1 concise practical entry, visa, or permit note for travelers."
    )
    must_visit_places: list[str] = Field(
        description="4 iconic landmarks, cities, or natural wonders in this destination."
    )
    cultural_etiquette: list[str] = Field(
        description="2-3 practical local etiquette or safety tips."
    )
    photo_queries: list[str] = Field(
        description="3 specific landmark/scenery search terms for Wikimedia Commons photos."
    )


def _clean_caption(raw_title: str, fallback: str) -> str:
    name = re.sub(r"^File:", "", raw_title, flags=re.IGNORECASE)
    name = re.sub(r"\.[a-z0-9]{2,5}$", "", name, flags=re.IGNORECASE)
    name = re.sub(r"[_-]+", " ", name).strip()
    return name[:90] if name else fallback


def _fetch_wikimedia_photos(queries: list[str], destination: str, max_photos: int = 4) -> list[dict[str, str]]:
    """Queries Wikimedia Commons for high-resolution bitmap travel photos."""
    photos: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    search_terms = list(dict.fromkeys([q.strip() for q in queries if q.strip()] + [destination.strip()]))

    try:
        with httpx.Client(timeout=8.0, headers=WIKIMEDIA_HEADERS) as client:
            for term in search_terms:
                if len(photos) >= max_photos:
                    break

                params = {
                    "action": "query",
                    "format": "json",
                    "generator": "search",
                    "gsrnamespace": 6,
                    "gsrsearch": f"{term} filetype:bitmap",
                    "gsrlimit": 5,
                    "prop": "imageinfo",
                    "iiprop": "url|size|extmetadata",
                    "iiurlwidth": 960,
                }
                resp = client.get(WIKIMEDIA_API_URL, params=params)
                if resp.status_code != 200:
                    continue

                pages = resp.json().get("query", {}).get("pages", {})
                sorted_pages = sorted(pages.values(), key=lambda p: p.get("index", 999))

                for page in sorted_pages:
                    if len(photos) >= max_photos:
                        break
                    info_list = page.get("imageinfo") or []
                    if not info_list:
                        continue
                    info = info_list[0]
                    thumb_url = info.get("thumburl") or info.get("url")
                    full_url = info.get("url") or thumb_url
                    width = info.get("width", 0)
                    height = info.get("height", 0)

                    if not thumb_url or thumb_url in seen_urls:
                        continue
                    # Skip tiny icons, maps, or extreme vertical banners
                    if width and height and (width < 500 or height > width * 1.6):
                        continue

                    seen_urls.add(thumb_url)
                    caption = _clean_caption(page.get("title", ""), term)
                    photos.append(
                        {
                            "thumb_url": thumb_url,
                            "full_url": full_url,
                            "caption": caption,
                        }
                    )
    except Exception as exc:
        logger.warning("Wikimedia photo lookup failed for '%s': %s", destination, exc)

    return photos


def get_destination_guide(destination: str) -> dict[str, Any]:
    """Returns cached or freshly generated destination details and photos."""
    cleaned = destination.strip()
    cache_key = cleaned.lower()
    if cache_key in _GUIDE_CACHE:
        return _GUIDE_CACHE[cache_key]

    prompt_text = (
        f"Provide a concise, practical traveler's overview and essential facts for: {cleaned}. "
        "Keep descriptions crisp, accurate, and helpful for someone about to visit."
    )

    try:
        parsed, model_used = _generate_structured(
            prompt_text=prompt_text,
            response_schema=AIDestinationGuide,
            temperature=0.35,
        )
        guide_data = parsed.model_dump()
        guide_data["ai_source"] = "gemini"
        guide_data["model_used"] = model_used
    except AIServiceError:
        guide_data = {
            "place_title": cleaned,
            "tagline": f"Essential travel overview and highlights for {cleaned}",
            "summary": (
                f"{cleaned} offers a blend of local heritage, regional cuisine, and memorable landmarks. "
                "Explore its historic neighborhoods, scenic viewpoints, and local markets at a comfortable pace."
            ),
            "best_time_to_visit": "Spring and Autumn (mild, clear weather)",
            "local_currency": "Local currency (check current exchange rates)",
            "primary_language": "Local official language; English in major tourist areas",
            "visa_entry_tip": "Verify passport validity and local entry/permit requirements before departure.",
            "must_visit_places": [
                f"{cleaned} Historic Center",
                f"{cleaned} Cultural Quarter",
                f"{cleaned} Scenic Viewpoint",
                f"{cleaned} Local Market",
            ],
            "cultural_etiquette": [
                "Dress modestly when visiting religious or heritage sites.",
                "Ask permission before photographing locals.",
            ],
            "photo_queries": [cleaned, f"{cleaned} landmark", f"{cleaned} landscape"],
            "ai_source": "fallback",
            "model_used": "offline-fallback",
        }

    guide_data["photos"] = _fetch_wikimedia_photos(
        queries=guide_data.get("photo_queries", [cleaned]),
        destination=cleaned,
        max_photos=4,
    )

    _GUIDE_CACHE[cache_key] = guide_data
    return guide_data

import random
from concurrent.futures import ThreadPoolExecutor

_FEATURED_CACHE: dict[str, list[dict[str, Any]]] = {}


class AIFeaturedEscape(BaseModel):
    destination: str = Field(description="City/region and country, e.g., Pokhara, Nepal.")
    region: str = Field(description="Geographic region, e.g., Himalayas, South Asia.")
    mood: str = Field(description="Must be one of: peaks, culture, coastal.")
    season: str = Field(description="Best travel months, e.g., Oct - Nov & Mar - Apr.")
    budget_tag: str = Field(description="Compact estimate tag, e.g., From $850 / 5d or From ₹28,000 / 4d.")
    days: int = Field(description="Suggested trip duration between 3 and 7 days.")
    budget: float = Field(description="Numeric total budget matching budget_tag.")
    currency: str = Field(description="Must be one of: USD, INR, EUR, GBP.")
    style: str = Field(description="Must be one of: balanced, budget, cultural, adventure, luxury.")
    origin: str = Field(description="Logical major departure hub city, e.g., New Delhi, London, Tokyo.")
    hook: str = Field(description="Evocative 1-2 sentence travel hook highlighting scenery, food, and vibe.")
    prompt: str = Field(description="Detailed 1-sentence AI trip prompt ready for itinerary generation.")
    photo_query: str = Field(description="Specific iconic landmark or landscape search term for Wikimedia Commons.")


class AIFeaturedEscapesResponse(BaseModel):
    escapes: list[AIFeaturedEscape] = Field(description="Exactly 6 diverse travel destinations.")


def _attach_single_photo(escape_item: dict[str, Any]) -> dict[str, Any]:
    photos = _fetch_wikimedia_photos(
        queries=[escape_item.get("photo_query", ""), escape_item.get("destination", "")],
        destination=escape_item.get("destination", ""),
        max_photos=1,
    )
    escape_item["image"] = photos[0]["thumb_url"] if photos else ""
    return escape_item


def get_featured_escapes(mood: str = "all", refresh: bool = False) -> dict[str, Any]:
    normalized_mood = mood.strip().lower() if mood else "all"
    if normalized_mood not in {"all", "peaks", "culture", "coastal"}:
        normalized_mood = "all"

    if not refresh and normalized_mood in _FEATURED_CACHE:
        return {"mood": normalized_mood, "ai_source": "gemini-cached", "escapes": _FEATURED_CACHE[normalized_mood]}

    mood_directives = {
        "all": "Include a balanced global mix: 2 mountain/nature escapes (mood='peaks'), 2 historic/culinary cities (mood='culture'), and 2 coastal/island getaways (mood='coastal').",
        "peaks": "Focus exclusively on dramatic mountain ranges, alpine valleys, highland treks, or fjords. Set mood='peaks' for all 6.",
        "culture": "Focus exclusively on historic cities, ancient architecture, street-food capitals, and heritage hubs. Set mood='culture' for all 6.",
        "coastal": "Focus exclusively on dramatic coastlines, turquoise islands, and cliffside seaside towns. Set mood='coastal' for all 6.",
    }
    angle = random.choice([
        "Mix iconic bucket-list wonders with underrated regional gems across Asia, Europe, and the Americas.",
        "Highlight photogenic seasonal escapes, scenic rail journeys, and unforgettable local food scenes.",
        "Include destinations across South Asia, East Asia, the Mediterranean, Northern Europe, and Latin America.",
    ])

    prompt_text = (
        "Curate 6 inspiring, distinct travel destinations for a travel discovery feed. "
        f"{mood_directives[normalized_mood]} {angle} "
        "Ensure all 6 destinations are different countries or distinct regions with realistic budgets."
    )

    try:
        parsed, model_used = _generate_structured(
            prompt_text=prompt_text,
            response_schema=AIFeaturedEscapesResponse,
            temperature=0.85,
        )
        raw_items = [item.model_dump() for item in parsed.escapes[:6]]
        ai_source = "gemini"
    except AIServiceError:
        model_used = "fallback"
        ai_source = "fallback"
        raw_items = [
            {
                "destination": "Pokhara & Kathmandu, Nepal",
                "region": "Himalayas, South Asia",
                "mood": "peaks",
                "season": "Oct – Nov & Mar – Apr",
                "budget_tag": "From ₹35,000 / 5d",
                "days": 5,
                "budget": 35000,
                "currency": "INR",
                "style": "adventure",
                "origin": "New Delhi",
                "hook": "Golden stupas in Kathmandu, tranquil Phewa Lake reflections, and sunrise panoramas over the Annapurna range.",
                "prompt": "Kathmandu heritage squares, Pokhara lakeside sunrise, Sarangkot Himalayan viewpoint, and local momo walks.",
                "photo_query": "Phewa Lake Pokhara Annapurna Nepal",
            },
            {
                "destination": "Kyoto, Japan",
                "region": "Kansai, Japan",
                "mood": "culture",
                "season": "Mar – May & Oct – Nov",
                "budget_tag": "From $950 / 4d",
                "days": 4,
                "budget": 950,
                "currency": "USD",
                "style": "cultural",
                "origin": "Tokyo",
                "hook": "Vermilion torii gates at dawn, mossy Zen gardens in Arashiyama, and lantern-lit alleyways in historic Gion.",
                "prompt": "Fushimi Inari sunrise walk, Arashiyama bamboo grove, Nishiki Market tasting tour, and Gion evening stroll.",
                "photo_query": "Fushimi Inari Taisha Kyoto",
            },
            {
                "destination": "Amalfi Coast, Italy",
                "region": "Campania, Italy",
                "mood": "coastal",
                "season": "May – Jun & Sep – Oct",
                "budget_tag": "From €1,350 / 4d",
                "days": 4,
                "budget": 1350,
                "currency": "EUR",
                "style": "luxury",
                "origin": "Rome",
                "hook": "Pastel cliffside villages tumbling into sapphire Tyrrhenian coves, terraced lemon groves, and sunset coastal ferries.",
                "prompt": "Positano cliffside walks, Ravello villa gardens, coastal ferry hop, and fresh Mediterranean seafood.",
                "photo_query": "Positano Amalfi Coast panorama",
            },
        ]

    with ThreadPoolExecutor(max_workers=6) as executor:
        enriched = list(executor.map(_attach_single_photo, raw_items))

    _FEATURED_CACHE[normalized_mood] = enriched
    return {"mood": normalized_mood, "ai_source": ai_source, "model_used": model_used, "escapes": enriched}
