import json
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from typing import Any

_WEATHER_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}

WMO_LABELS: dict[int, tuple[str, str, bool]] = {
    0: ("Clear Sky", "SUN", False),
    1: ("Mainly Clear", "SUN", False),
    2: ("Partly Cloudy", "CLD", False),
    3: ("Overcast", "CLD", False),
    45: ("Mist & Fog", "FOG", False),
    48: ("Rime Fog", "FOG", False),
    51: ("Light Drizzle", "RAIN", True),
    53: ("Moderate Drizzle", "RAIN", True),
    55: ("Dense Drizzle", "RAIN", True),
    61: ("Light Rain", "RAIN", True),
    63: ("Steady Rain", "RAIN", True),
    65: ("Heavy Rain", "RAIN", True),
    71: ("Light Snow", "SNOW", False),
    73: ("Snowfall", "SNOW", False),
    75: ("Heavy Snow", "SNOW", False),
    80: ("Rain Showers", "RAIN", True),
    81: ("Passing Showers", "RAIN", True),
    82: ("Heavy Showers", "RAIN", True),
    95: ("Thunderstorm", "STRM", True),
    96: ("Storm & Hail", "STRM", True),
    99: ("Severe Storm", "STRM", True),
}


def _compute_golden_hour(sunset_iso: str) -> str:
    try:
        dt = datetime.fromisoformat(sunset_iso)
        start_gh = (dt - timedelta(minutes=50)).strftime("%H:%M")
        end_gh = dt.strftime("%H:%M")
        return f"{start_gh}–{end_gh}"
    except Exception:
        return "17:15–18:05"


def _format_hhmm(iso_str: str) -> str:
    try:
        return datetime.fromisoformat(iso_str).strftime("%H:%M")
    except Exception:
        return "--:--"


def _fallback_forecast(destination: str, days: int) -> dict[str, Any]:
    today = datetime.utcnow().date()
    daily_list = []
    sample_pattern = [
        ("Mainly Clear", "SUN", 24, 14, 10, False),
        ("Partly Cloudy", "CLD", 23, 13, 20, False),
        ("Light Showers", "RAIN", 20, 12, 65, True),
        ("Clear Sky", "SUN", 25, 14, 5, False),
        ("Partly Cloudy", "CLD", 24, 13, 15, False),
    ]
    for i in range(min(5, max(1, days))):
        cond, badge, tmax, tmin, pop, is_wet = sample_pattern[i % len(sample_pattern)]
        d_obj = today + timedelta(days=i)
        daily_list.append({
            "trip_day": i + 1,
            "date": d_obj.isoformat(),
            "day_name": d_obj.strftime("%a"),
            "condition": cond,
            "badge": badge,
            "temp_max_c": tmax,
            "temp_min_c": tmin,
            "rain_prob": pop,
            "is_rainy": is_wet,
        })
    return {
        "destination": destination,
        "resolved_name": destination,
        "source": "seasonal-estimate",
        "sunrise": "06:15",
        "sunset": "18:05",
        "golden_hour": "17:15–18:05",
        "days": daily_list,
    }


def get_destination_weather(destination: str, days: int = 5) -> dict[str, Any]:
    clean_dest = (destination or "Kathmandu").strip()
    num_days = max(1, min(7, int(days or 5)))
    cache_key = f"{clean_dest.lower()}:{num_days}"
    now_ts = datetime.utcnow().timestamp()

    if cache_key in _WEATHER_CACHE:
        cached_ts, cached_val = _WEATHER_CACHE[cache_key]
        if now_ts - cached_ts < 1800:
            return cached_val

    query_city = clean_dest.split(",")[0].strip()
    geo_url = (
        "https://geocoding-api.open-meteo.com/v1/search"
        f"?name={urllib.parse.quote(query_city)}&count=1&language=en&format=json"
    )
    try:
        geo_req = urllib.request.Request(geo_url, headers={"User-Agent": "NOMAD-AI-Weather/1.0"})
        with urllib.request.urlopen(geo_req, timeout=5) as resp:
            geo_data = json.loads(resp.read().decode("utf-8"))
        results = geo_data.get("results") or []
        if not results:
            raise ValueError("Location not geocoded")

        loc = results[0]
        lat = float(loc["latitude"])
        lon = float(loc["longitude"])
        resolved_label = f"{loc.get('name', query_city)}, {loc.get('country', '')}".strip(", ")

        fc_url = (
            "https://api.open-meteo.com/v1/forecast"
            f"?latitude={lat}&longitude={lon}"
            "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset"
            f"&timezone=auto&forecast_days={num_days}"
        )
        fc_req = urllib.request.Request(fc_url, headers={"User-Agent": "NOMAD-AI-Weather/1.0"})
        with urllib.request.urlopen(fc_req, timeout=6) as resp:
            fc_data = json.loads(resp.read().decode("utf-8"))

        daily = fc_data.get("daily") or {}
        dates = daily.get("time") or []
        codes = daily.get("weather_code") or []
        tmaxs = daily.get("temperature_2m_max") or []
        tmins = daily.get("temperature_2m_min") or []
        pops = daily.get("precipitation_probability_max") or []
        sunrises = daily.get("sunrise") or []
        sunsets = daily.get("sunset") or []

        forecast_days = []
        for idx, d_str in enumerate(dates[:num_days]):
            w_code = int(codes[idx]) if idx < len(codes) and codes[idx] is not None else 1
            cond_label, badge_code, code_wet = WMO_LABELS.get(w_code, ("Partly Cloudy", "CLD", False))
            pop_val = int(pops[idx]) if idx < len(pops) and pops[idx] is not None else 15
            t_hi = round(float(tmaxs[idx])) if idx < len(tmaxs) and tmaxs[idx] is not None else 22
            t_lo = round(float(tmins[idx])) if idx < len(tmins) and tmins[idx] is not None else 12
            try:
                day_abbr = datetime.fromisoformat(d_str).strftime("%a")
            except Exception:
                day_abbr = f"D{idx + 1}"

            forecast_days.append({
                "trip_day": idx + 1,
                "date": d_str,
                "day_name": day_abbr,
                "condition": cond_label,
                "badge": badge_code,
                "temp_max_c": t_hi,
                "temp_min_c": t_lo,
                "rain_prob": pop_val,
                "is_rainy": bool(code_wet or pop_val >= 50),
            })

        first_sunrise = _format_hhmm(sunrises[0]) if sunrises else "06:15"
        first_sunset = _format_hhmm(sunsets[0]) if sunsets else "18:05"
        golden_window = _compute_golden_hour(sunsets[0]) if sunsets else "17:15–18:05"

        result = {
            "destination": clean_dest,
            "resolved_name": resolved_label,
            "source": "live-meteo",
            "sunrise": first_sunrise,
            "sunset": first_sunset,
            "golden_hour": golden_window,
            "days": forecast_days,
        }
        _WEATHER_CACHE[cache_key] = (now_ts, result)
        return result
    except Exception:
        return _fallback_forecast(clean_dest, num_days)