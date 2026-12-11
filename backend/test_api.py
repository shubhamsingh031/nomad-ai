"""
NOMAD AI — Automated Backend Test Suite (Phase 8)
Tests FastAPI endpoints, HTTP security headers, PostgreSQL CRUD, budget math,
validation rules, AI endpoints (mocked), and geospatial map responses.
"""

from fastapi.testclient import TestClient
import pytest

import ai_service
import geo_service
from main import app

client = TestClient(app)


@pytest.fixture
def cleanup_trips():
    """Tracks temporary test trip IDs and deletes them from PostgreSQL after each test."""
    created_ids: list[str] = []
    yield created_ids
    for trip_id in created_ids:
        client.delete(f"/api/trips/{trip_id}")


# ---------------------------------------------------------------------------
# 1. SYSTEM HEALTH & PRODUCTION SECURITY HEADERS
# ---------------------------------------------------------------------------
def test_health_and_security_headers():
    response = client.get("/api/health")
    assert response.status_code == 200

    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "NOMAD AI Backend"
    assert body["version"] == "1.0.0"

    # Verify Phase 8 HTTP security headers
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") == "DENY"
    assert response.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"


# ---------------------------------------------------------------------------
# 2. POSTGRESQL TRIP CRUD & BUDGET INTELLIGENCE MATH
# ---------------------------------------------------------------------------
def test_trip_crud_and_budget_calculations(cleanup_trips):
    create_payload = {
        "origin": "New Delhi",
        "destination": "Jaipur, India",
        "start_date": "2026-12-25",
        "duration": 3,
        "budget": 10000,
        "currency": "INR",
        "travel_style": "cultural",
        "prompt": "Automated pytest verification trip",
    }

    create_res = client.post("/api/trips", json=create_payload)
    assert create_res.status_code == 201
    trip = create_res.json()
    trip_id = trip["id"]
    cleanup_trips.append(trip_id)

    assert trip["destination"] == "Jaipur, India"
    assert trip["budget_summary"]["total_budget"] == 10000
    assert trip["budget_summary"]["planned_spend"] == 0

    # Add two activities across different categories
    act1_res = client.post(
        f"/api/trips/{trip_id}/activities",
        json={
            "day": 1,
            "time_slot": "Morning",
            "title": "Amer Fort Tour",
            "category": "activities",
            "cost": 1500,
        },
    )
    assert act1_res.status_code == 201

    act2_res = client.post(
        f"/api/trips/{trip_id}/activities",
        json={
            "day": 1,
            "time_slot": "Evening",
            "title": "Rajasthani Thali Dinner",
            "category": "food",
            "cost": 1000,
        },
    )
    assert act2_res.status_code == 201
    updated_trip = act2_res.json()

    summary = updated_trip["budget_summary"]
    assert summary["planned_spend"] == 2500
    assert summary["remaining_budget"] == 7500
    assert summary["usage_percent"] == 25
    assert summary["is_over_budget"] is False
    assert summary["categories"]["activities"] == 1500
    assert summary["categories"]["food"] == 1000

    # Delete the first activity and confirm budget recalculates
    first_act_id = updated_trip["activities"][0]["id"]
    del_act_res = client.delete(f"/api/trips/{trip_id}/activities/{first_act_id}")
    assert del_act_res.status_code == 200
    assert del_act_res.json()["budget_summary"]["planned_spend"] == 1000


# ---------------------------------------------------------------------------
# 3. INPUT VALIDATION & ERROR HANDLING
# ---------------------------------------------------------------------------
def test_validation_and_not_found_errors(cleanup_trips):
    # Blank destination should fail Pydantic validation with HTTP 422
    bad_trip = client.post(
        "/api/trips",
        json={
            "destination": "   ",
            "start_date": "2026-12-25",
            "duration": 2,
            "budget": 500,
        },
    )
    assert bad_trip.status_code == 422

    # Create valid 2-day trip, then reject an activity scheduled on Day 5
    valid_res = client.post(
        "/api/trips",
        json={
            "destination": "Kyoto, Japan",
            "start_date": "2026-12-25",
            "duration": 2,
            "budget": 600,
        },
    )
    assert valid_res.status_code == 201
    trip_id = valid_res.json()["id"]
    cleanup_trips.append(trip_id)

    invalid_day_res = client.post(
        f"/api/trips/{trip_id}/activities",
        json={
            "day": 5,
            "time_slot": "Morning",
            "title": "Fushimi Inari Shrine",
            "category": "activities",
            "cost": 0,
        },
    )
    assert invalid_day_res.status_code == 400

    # Unknown trip ID should return HTTP 404
    missing_res = client.get("/api/trips/00000000-0000-0000-0000-000000000000")
    assert missing_res.status_code == 404


# ---------------------------------------------------------------------------
# 4. AI ENDPOINTS (DETERMINISTIC MOCKS + POSTGRESQL PERSISTENCE)
# ---------------------------------------------------------------------------
def test_ai_generate_modify_and_recommend(monkeypatch, cleanup_trips):
    def fake_generate(**kwargs):
        return {
            "ai_source": "gemini",
            "model_used": "gemini-test-mock",
            "overview": "A balanced cultural itinerary in Kyoto.",
            "travel_tips": ["Start early at major shrines.", "Carry a reloadable IC transit card."],
            "activities": [
                {
                    "day": 1,
                    "time_slot": "Morning",
                    "title": "Visit Fushimi Inari Taisha",
                    "category": "activities",
                    "cost": 0.0,
                },
                {
                    "day": 1,
                    "time_slot": "Evening",
                    "title": "Dinner at Nishiki Market",
                    "category": "food",
                    "cost": 35.0,
                },
            ],
        }

    def fake_modify(**kwargs):
        return {
            "ai_source": "gemini",
            "model_used": "gemini-test-mock",
            "change_summary": "Added afternoon tea ceremony on Day 1.",
            "activities": [
                {
                    "day": 1,
                    "time_slot": "Morning",
                    "title": "Visit Fushimi Inari Taisha",
                    "category": "activities",
                    "cost": 0.0,
                },
                {
                    "day": 1,
                    "time_slot": "Afternoon",
                    "title": "Traditional Uji Matcha Ceremony",
                    "category": "activities",
                    "cost": 40.0,
                },
            ],
        }

    def fake_recommend(**kwargs):
        return {
            "ai_source": "gemini",
            "model_used": "gemini-test-mock",
            "recommendations": [
                {
                    "destination": "Kyoto, Japan",
                    "match_reason": "Ideal for historic temples and culinary walks.",
                    "best_season_weather": "Crisp autumn days (12°C–20°C)",
                    "estimated_daily_cost": 140.0,
                    "highlights": ["Fushimi Inari", "Arashiyama", "Nishiki Market"],
                }
            ],
        }

    monkeypatch.setattr(ai_service, "generate_itinerary_plan", fake_generate)
    monkeypatch.setattr(ai_service, "modify_itinerary_plan", fake_modify)
    monkeypatch.setattr(ai_service, "recommend_destinations", fake_recommend)

    # 1. Test AI trip generation + PostgreSQL persistence
    gen_res = client.post(
        "/api/ai/generate-trip",
        json={
            "origin": "Tokyo",
            "destination": "Kyoto, Japan",
            "start_date": "2026-12-28",
            "duration": 2,
            "budget": 500,
            "currency": "USD",
            "travel_style": "cultural",
            "prompt": "Temples and food",
        },
    )
    assert gen_res.status_code == 201
    gen_body = gen_res.json()
    trip_id = gen_body["trip"]["id"]
    cleanup_trips.append(trip_id)

    assert gen_body["ai_source"] == "gemini"
    assert len(gen_body["trip"]["activities"]) == 2

    # 2. Test conversational AI itinerary edit
    mod_res = client.post(
        f"/api/trips/{trip_id}/ai-modify",
        json={"instruction": "Add an afternoon tea ceremony on Day 1"},
    )
    assert mod_res.status_code == 200
    mod_body = mod_res.json()
    assert mod_body["change_summary"] == "Added afternoon tea ceremony on Day 1."
    assert mod_body["trip"]["budget_summary"]["planned_spend"] == 40.0

    # 3. Test AI destination recommendations
    rec_res = client.post(
        "/api/ai/recommend-destinations",
        json={
            "interests": "temples and street food",
            "budget": 1000,
            "currency": "USD",
            "duration": 4,
            "travel_style": "cultural",
        },
    )
    assert rec_res.status_code == 200
    assert rec_res.json()["recommendations"][0]["destination"] == "Kyoto, Japan"


# ---------------------------------------------------------------------------
# 5. GEOSPATIAL MAP, ROUTING & WEATHER ENDPOINT
# ---------------------------------------------------------------------------
def test_trip_map_endpoint(monkeypatch, cleanup_trips):
    create_res = client.post(
        "/api/trips",
        json={
            "origin": "Tokyo",
            "destination": "Kyoto, Japan",
            "start_date": "2026-12-28",
            "duration": 2,
            "budget": 600,
        },
    )
    trip_id = create_res.json()["id"]
    cleanup_trips.append(trip_id)

    def fake_map_data(**kwargs):
        return {
            "destination": "Kyoto, Japan",
            "found": True,
            "message": "Loaded 2 map stop(s) for Kyoto, Japan.",
            "center": {"lat": 35.0116, "lon": 135.7681, "display_name": "Kyoto, Japan"},
            "origin_distance_km": 364.5,
            "weather": {
                "temperature_c": 11.2,
                "wind_kmh": 8.5,
                "condition": "Mainly clear",
                "forecast": [
                    {
                        "date": "2026-12-28",
                        "temp_min_c": 4.0,
                        "temp_max_c": 12.0,
                        "condition": "Clear sky",
                    }
                ],
            },
            "markers": [
                {
                    "stop_number": 1,
                    "day": 1,
                    "time_slot": "Morning",
                    "title": "Fushimi Inari Taisha",
                    "category": "activities",
                    "cost": 0.0,
                    "lat": 34.9671,
                    "lon": 135.7727,
                    "display_name": "Fushimi Inari Taisha, Kyoto",
                }
            ],
            "route": {
                "source": "osrm",
                "total_distance_km": 13.25,
                "estimated_duration_min": 24,
                "stop_count": 2,
                "coordinates": [[34.9671, 135.7727], [35.0394, 135.7292]],
            },
        }

    monkeypatch.setattr(geo_service, "build_trip_map_data", fake_map_data)

    map_res = client.get(f"/api/trips/{trip_id}/map")
    assert map_res.status_code == 200
    map_body = map_res.json()
    assert map_body["found"] is True
    assert map_body["origin_distance_km"] == 364.5
    assert map_body["weather"]["temperature_c"] == 11.2
    assert map_body["route"]["source"] == "osrm"
