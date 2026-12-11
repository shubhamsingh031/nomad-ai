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
