LINK- https://nomad-ai-yk6h.onrender.com/

# NOMAD AI — Intelligent Travel Planning Platform

**Plan smarter. Explore further.**

NOMAD AI is a full-stack travel planning web application that combines structured generative AI itineraries, PostgreSQL persistence, visual budget analytics, and interactive geospatial route mapping in a responsive, dark-mode-ready interface.

---

## Core Capabilities

- **AI Itinerary Generation (`POST /api/ai/generate-trip`):** Generates structured day-by-day travel schedules with time slots (`Morning`, `Afternoon`, `Evening`, `Flexible`), activity categories, rough cost estimates, trip overviews, and practical travel tips using the official `google-genai` SDK with automatic multi-model failover.
- **Conversational Itinerary Editing (`POST /api/trips/{trip_id}/ai-modify`):** Revises existing schedules from natural-language instructions (e.g., *"Make Day 2 slower-paced and add a local food tour"*) while preserving PostgreSQL persistence.
- **AI Destination Discovery (`POST /api/ai/recommend-destinations`):** Suggests 3 tailored destinations matched to traveler interests, budget, currency, and duration, with one-click transfer into the main planner.
- **Budget Intelligence & Trip Comparison:** Tracks planned spend vs. total budget across four categories (`Accommodation`, `Transport`, `Food`, `Activities`), highlights over-budget states, supports side-by-side trip comparison snapshots, JSON export, and print-ready itineraries.
- **Interactive Route Map & Destination Weather (`GET /api/trips/{trip_id}/map`):** Geocodes itinerary landmarks via a multi-provider chain (**Nominatim → Photon → Open-Meteo**), calculates road routes and distances via **OSRM** (with **Haversine** fallback), fetches current weather and a 3-day outlook from **Open-Meteo**, and renders interactive pins and polylines with **Leaflet.js**.
- **PostgreSQL Trip History & Offline Fallback:** Stores trips and child activities in PostgreSQL via SQLAlchemy + Alembic migrations, with a **My Trips** modal to load or delete saved plans and automatic `localStorage` fallback when offline.

---

## Architecture & Project Structure

```text
nomad-ai/
├── frontend/
│   ├── index.html          # Semantic HTML5 UI + Leaflet.js integration
│   ├── css/
│   │   └── style.css       # Design tokens, Light/Dark themes, responsive grid & print CSS
│   └── js/
│       └── script.js       # State management, Fetch API client, Leaflet rendering & toasts
├── backend/
│   ├── main.py             # FastAPI REST endpoints, CORS, security headers & error handling
│   ├── schemas.py          # Pydantic v2 request/response validation schemas
│   ├── models.py           # SQLAlchemy ORM models (Trip & Activity with CASCADE delete)
│   ├── database.py         # PostgreSQL connection engine & session management
│   ├── alembic/            # Database schema migration scripts
│   ├── ai_service.py       # Google Gemini structured JSON service & failover chain
│   ├── geo_service.py      # Geocoding, OSRM/Haversine routing & Open-Meteo weather service
│   ├── test_api.py         # Automated pytest verification suite
│   ├── requirements.txt    # Pinned Python dependencies
│   └── .env                # Local environment variables (excluded from version control)
└── README.md
