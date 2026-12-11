"""
NOMAD AI — Geospatial, Routing & Weather Service (Phase 6)
Provides multi-provider geocoding (Nominatim -> Photon -> Open-Meteo),
route geometry (OSRM + Haversine fallback), and destination weather (Open-Meteo).
"""

import math
import re
import time
from typing import Any

import httpx

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
PHOTON_URL = "https://photon.komoot.io/api/"
OPEN_METEO_GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
OSRM_ROUTE_URL = "https://router.project-osrm.org/route/v1/driving"
OPEN_METEO_WEATHER_URL = "https://api.open-meteo.com/v1/forecast"

# Descriptive User-Agent with contact info per Nominatim's usage policy
HTTP_HEADERS = {
    "User-Agent": "NOMAD-AI-TravelPlanner/0.6 (contact: nomad-ai-student@example.com)",
    "Accept": "application/json",
}

# In-memory cache to avoid redundant external geocoding calls
_GEOCODE_CACHE: dict[str, dict[str, Any] | None] = {}
_last_nominatim_call: float = 0.0
_nominatim_blocked: bool = False

# Generic budget/logistics phrases that should not be geocoded as landmarks
NON_PLACE_KEYWORDS = (
    "accommodation estimate",
    "hotel estimate",
    "local transit pass",
    "transit pass",
    "airport transfer",
    "check-in",
    "check out",
    "checkout",
    "free time",
    "rest at hotel",
)

# Common action prefixes stripped from activity titles before geocoding
ACTION_PREFIX_PATTERN = re.compile(
    r"^(visit|explore|walk around|walk through|tour of|guided tour of|"
    r"dinner at|lunch at|breakfast at|coffee at|drinks at|"
    r"morning at|afternoon at|evening at|evening in|morning in|sunset at)\s+",
    flags=re.IGNORECASE,
)

# WMO Weather interpretation codes used by Open-Meteo
WMO_WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Foggy",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm",
}


# ---------------------------------------------------------------------------
# 1. GEOMETRY & TEXT HELPERS
# ---------------------------------------------------------------------------
def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculates great-circle distance in kilometers between two GPS coordinates."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(delta_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(earth_radius_km * c, 2)


def _clean_activity_place_name(title: str) -> str | None:
    """
    Extracts a searchable landmark name from an itinerary title,
    or returns None if the item is a generic cost/logistics placeholder.
    """
    lowered = title.strip().lower()
    if not lowered or any(keyword in lowered for keyword in NON_PLACE_KEYWORDS):
        return None

    without_parens = re.sub(r"\([^)]*\)", "", title).strip()
    primary_part = re.split(r"\s+[—–-]\s+", without_parens)[0].strip()
    cleaned = ACTION_PREFIX_PATTERN.sub("", primary_part).strip(" .,-")

    return cleaned if len(cleaned) >= 3 else None


# ---------------------------------------------------------------------------
# 2. MULTI-PROVIDER GEOCODING (NOMINATIM -> PHOTON -> OPEN-METEO)
# ---------------------------------------------------------------------------
def _geocode_via_nominatim(query: str) -> dict[str, Any] | None:
    """Queries OpenStreetMap Nominatim while respecting 1 req/sec pacing."""
    global _last_nominatim_call, _nominatim_blocked

    if _nominatim_blocked:
        return None

    elapsed = time.monotonic() - _last_nominatim_call
    if elapsed < 1.05:
        time.sleep(1.05 - elapsed)

    try:
        with httpx.Client(headers=HTTP_HEADERS, timeout=7.0) as client:
            response = client.get(
                NOMINATIM_URL,
                params={"q": query, "format": "jsonv2", "limit": 1},
            )
            _last_nominatim_call = time.monotonic()
            if response.status_code == 403:
                _nominatim_blocked = True
                return None
            response.raise_for_status()
            results = response.json()
    except Exception:
        return None

    if not results:
        return None

    top = results[0]
    return {
        "lat": float(top["lat"]),
        "lon": float(top["lon"]),
        "display_name": str(top.get("display_name", query)),
    }


def _geocode_via_photon(query: str) -> dict[str, Any] | None:
    """Queries Komoot Photon (OpenStreetMap-based POI & city geocoder)."""
    try:
        with httpx.Client(headers=HTTP_HEADERS, timeout=7.0) as client:
            response = client.get(
                PHOTON_URL,
                params={"q": query, "limit": 1, "lang": "en"},
            )
            response.raise_for_status()
            data = response.json()
    except Exception:
        return None

    features = data.get("features") or []
    if not features:
        return None

    first = features[0]
    coords = first.get("geometry", {}).get("coordinates", [])
    props = first.get("properties") or {}
    if len(coords) < 2:
        return None

    label_parts = [
        props.get("name"),
        props.get("city") or props.get("state"),
        props.get("country"),
    ]
    display_name = ", ".join(part for part in label_parts if part) or query

    return {
        "lat": float(coords[1]),
        "lon": float(coords[0]),
        "display_name": display_name,
    }


def _geocode_via_open_meteo(query: str) -> dict[str, Any] | None:
    """Queries Open-Meteo's city/region geocoding endpoint as a final fallback."""
    # Open-Meteo works best with the primary city name before any comma
    city_name = query.split(",")[0].strip()
    if len(city_name) < 2:
        return None

    try:
        with httpx.Client(headers=HTTP_HEADERS, timeout=7.0) as client:
            response = client.get(
                OPEN_METEO_GEO_URL,
                params={"name": city_name, "count": 1, "language": "en", "format": "json"},
            )
            response.raise_for_status()
            data = response.json()
    except Exception:
        return None

    results = data.get("results") or []
    if not results:
        return None

    top = results[0]
    label_parts = [top.get("name"), top.get("admin1"), top.get("country")]
    display_name = ", ".join(part for part in label_parts if part) or query

    return {
        "lat": float(top["latitude"]),
        "lon": float(top["longitude"]),
        "display_name": display_name,
    }


def geocode_place(query: str, allow_city_fallback: bool = False) -> dict[str, Any] | None:
    """
    Converts a place name into { lat, lon, display_name } using cached
    multi-provider lookup (Nominatim -> Photon -> optional Open-Meteo city fallback).
    """
    cleaned_query = query.strip()
    normalized_key = f"{cleaned_query.lower()}|city={allow_city_fallback}"
    if not cleaned_query:
        return None

    if normalized_key in _GEOCODE_CACHE:
        return _GEOCODE_CACHE[normalized_key]

    result = _geocode_via_nominatim(cleaned_query)
    if not result:
        result = _geocode_via_photon(cleaned_query)
    if not result and allow_city_fallback:
        result = _geocode_via_open_meteo(cleaned_query)

    _GEOCODE_CACHE[normalized_key] = result
    return result


# ---------------------------------------------------------------------------
# 3. WEATHER CONTEXT (OPEN-METEO)
# ---------------------------------------------------------------------------
def fetch_destination_weather(lat: float, lon: float) -> dict[str, Any] | None:
    """
    Fetches current weather and a 3-day temperature outlook from Open-Meteo.
    Returns None gracefully if the external weather service is unreachable.
    """
    try:
        with httpx.Client(headers=HTTP_HEADERS, timeout=8.0) as client:
            response = client.get(
                OPEN_METEO_WEATHER_URL,
                params={
                    "latitude": lat,
                    "longitude": lon,
                    "current": "temperature_2m,wind_speed_10m,weather_code",
                    "daily": "temperature_2m_max,temperature_2m_min,weather_code",
                    "forecast_days": 3,
                    "timezone": "auto",
                },
            )
            response.raise_for_status()
            data = response.json()
    except Exception:
        return None

    current = data.get("current") or {}
    daily = data.get("daily") or {}
    code = int(current.get("weather_code", -1))

    forecast_days: list[dict[str, Any]] = []
    dates = daily.get("time") or []
    max_temps = daily.get("temperature_2m_max") or []
    min_temps = daily.get("temperature_2m_min") or []
    codes = daily.get("weather_code") or []

    for idx in range(min(3, len(dates))):
        day_code = int(codes[idx]) if idx < len(codes) else -1
        forecast_days.append(
            {
                "date": dates[idx],
                "temp_min_c": min_temps[idx] if idx < len(min_temps) else None,
                "temp_max_c": max_temps[idx] if idx < len(max_temps) else None,
                "condition": WMO_WEATHER_CODES.get(day_code, "Variable conditions"),
            }
        )

    return {
        "temperature_c": current.get("temperature_2m"),
        "wind_kmh": current.get("wind_speed_10m"),
        "condition": WMO_WEATHER_CODES.get(code, "Variable conditions"),
        "forecast": forecast_days,
    }


# ---------------------------------------------------------------------------
# 4. ROUTE & DISTANCE ENGINE (OSRM + HAVERSINE FALLBACK)
# ---------------------------------------------------------------------------
def compute_route(waypoints: list[dict[str, Any]]) -> dict[str, Any] | None:
    """
    Computes road distance, estimated duration, and Leaflet polyline coordinates
    across 2 or more waypoints using OSRM, with Haversine fallback.
    """
    if len(waypoints) < 2:
        return None

    deduped: list[dict[str, Any]] = [waypoints[0]]
    for wp in waypoints[1:]:
        prev = deduped[-1]
        if haversine_km(prev["lat"], prev["lon"], wp["lat"], wp["lon"]) >= 0.05:
            deduped.append(wp)

    if len(deduped) < 2:
        return None

    coord_string = ";".join(f"{wp['lon']},{wp['lat']}" for wp in deduped)

    try:
        with httpx.Client(headers=HTTP_HEADERS, timeout=8.0) as client:
            response = client.get(
                f"{OSRM_ROUTE_URL}/{coord_string}",
                params={
                    "overview": "full",
                    "geometries": "geojson",
                },
            )
            response.raise_for_status()
            payload = response.json()

        routes = payload.get("routes") or []
        if payload.get("code") == "Ok" and routes:
            best = routes[0]
            raw_coords = best.get("geometry", {}).get("coordinates", [])
            leaflet_coords = [[pt[1], pt[0]] for pt in raw_coords]

            return {
                "source": "osrm",
                "total_distance_km": round(float(best["distance"]) / 1000.0, 2),
                "estimated_duration_min": max(1, round(float(best["duration"]) / 60.0)),
                "stop_count": len(deduped),
                "coordinates": leaflet_coords,
            }
    except Exception:
        pass

    # Fallback: direct Haversine segments between stops (~35 km/h urban average)
    total_km = 0.0
    for idx in range(len(deduped) - 1):
        total_km += haversine_km(
            deduped[idx]["lat"],
            deduped[idx]["lon"],
            deduped[idx + 1]["lat"],
            deduped[idx + 1]["lon"],
        )

    total_km = round(total_km, 2)
    est_minutes = max(1, round((total_km / 35.0) * 60.0))

    return {
        "source": "haversine",
        "total_distance_km": total_km,
        "estimated_duration_min": est_minutes,
        "stop_count": len(deduped),
        "coordinates": [[wp["lat"], wp["lon"]] for wp in deduped],
    }


# ---------------------------------------------------------------------------
# 5. MAIN TRIP MAP AGGREGATOR
# ---------------------------------------------------------------------------
def build_trip_map_data(
    *,
    origin: str,
    destination: str,
    activities: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Builds complete map markers, route geometry, origin distance, and destination
    weather for a saved trip.
    """
    dest_geo = geocode_place(destination, allow_city_fallback=True)
    if not dest_geo:
        return {
            "destination": destination,
            "found": False,
            "message": f"Could not locate '{destination}' on map providers.",
            "center": None,
            "origin_distance_km": None,
            "weather": None,
            "markers": [],
            "route": None,
        }

    origin_distance_km: float | None = None
    if origin and origin.strip().lower() != destination.strip().lower():
        origin_geo = geocode_place(origin, allow_city_fallback=True)
        if origin_geo:
            origin_distance_km = haversine_km(
                origin_geo["lat"],
                origin_geo["lon"],
                dest_geo["lat"],
                dest_geo["lon"],
            )

    weather = fetch_destination_weather(dest_geo["lat"], dest_geo["lon"])

    markers: list[dict[str, Any]] = []
    sorted_activities = sorted(activities, key=lambda a: a.get("day", 1))

    geocoded_attempts = 0
    for act in sorted_activities:
        if geocoded_attempts >= 12:
            break

        place_name = _clean_activity_place_name(act.get("title", ""))
        if not place_name:
            continue

        geocoded_attempts += 1
        geo = geocode_place(f"{place_name}, {destination}", allow_city_fallback=False)
        if not geo:
            continue

        if haversine_km(dest_geo["lat"], dest_geo["lon"], geo["lat"], geo["lon"]) > 120.0:
            continue

        markers.append(
            {
                "stop_number": len(markers) + 1,
                "day": int(act.get("day", 1)),
                "time_slot": str(act.get("time_slot", "Flexible")),
                "title": str(act.get("title", place_name)),
                "category": str(act.get("category", "activities")),
                "cost": float(act.get("cost", 0.0)),
                "lat": geo["lat"],
                "lon": geo["lon"],
                "display_name": geo["display_name"],
            }
        )

    if not markers:
        markers.append(
            {
                "stop_number": 1,
                "day": 1,
                "time_slot": "Overview",
                "title": destination,
                "category": "destination",
                "cost": 0.0,
                "lat": dest_geo["lat"],
                "lon": dest_geo["lon"],
                "display_name": dest_geo["display_name"],
            }
        )

    route = compute_route(markers)

    return {
        "destination": destination,
        "found": True,
        "message": f"Loaded {len(markers)} map stop(s) for {destination}.",
        "center": {
            "lat": dest_geo["lat"],
            "lon": dest_geo["lon"],
            "display_name": dest_geo["display_name"],
        },
        "origin_distance_km": origin_distance_km,
        "weather": weather,
        "markers": markers,
        "route": route,
    }
