import json
import random
import urllib.parse
import urllib.request
from typing import Any, Optional
from pydantic import BaseModel, Field
from ai_service import AIServiceError, _generate_structured

VERIFIED_PHOTOS = {
    "kyoto": "https://upload.wikimedia.org/wikipedia/commons/thumb/4/42/Fushimi_Inari_Taisha_shrine_in_Kyoto%2C_Japan.jpg/960px-Fushimi_Inari_Taisha_shrine_in_Kyoto%2C_Japan.jpg",
    "pokhara": "https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Phewa_lake%2C_Pokhara.jpg/960px-Phewa_lake%2C_Pokhara.jpg",
    "amalfi": "https://upload.wikimedia.org/wikipedia/commons/thumb/e/e7/Positano_panorama.jpg/960px-Positano_panorama.jpg",
    "zermatt": "https://upload.wikimedia.org/wikipedia/commons/thumb/6/60/Matterhorn_from_Domh%C3%BCtte_-_2.jpg/960px-Matterhorn_from_Domh%C3%BCtte_-_2.jpg",
    "bali": "https://upload.wikimedia.org/wikipedia/commons/thumb/8/82/Pura_Ulun_Danu_Bratan%2C_2022.jpg/960px-Pura_Ulun_Danu_Bratan%2C_2022.jpg",
    "santorini": "https://upload.wikimedia.org/wikipedia/commons/thumb/6/6d/Oia_Santorini_HDR_sunset.jpg/960px-Oia_Santorini_HDR_sunset.jpg",
    "paris": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a8/Tour_Eiffel_Wikimedia_Commons.jpg/960px-Tour_Eiffel_Wikimedia_Commons.jpg",
    "iceland": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Polarlicht_2.jpg/960px-Polarlicht_2.jpg",
    "morocco": "https://upload.wikimedia.org/wikipedia/commons/thumb/9/96/Erg_Chebbi_Morocco.jpg/960px-Erg_Chebbi_Morocco.jpg",
    "himalayas": "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f6/Mount_Everest_as_seen_from_Drukair2_PLW_edit.jpg/960px-Mount_Everest_as_seen_from_Drukair2_PLW_edit.jpg",
    "lagoon": "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5d/Bora_Bora_from_air.jpg/960px-Bora_Bora_from_air.jpg",
    "petra": "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2f/Treasury_petra_crop.jpeg/960px-Treasury_petra_crop.jpeg",
    "machu": "https://upload.wikimedia.org/wikipedia/commons/thumb/e/eb/Machu_Picchu%2C_Peru.jpg/960px-Machu_Picchu%2C_Peru.jpg",
    "banff": "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c5/Moraine_Lake_17092005.jpg/960px-Moraine_Lake_17092005.jpg",
    "queenstown": "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c9/Queenstown_1_%288168013172%29.jpg/960px-Queenstown_1_%288168013172%29.jpg",
    "cappadocia": "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d8/Cappadocia_balloons.jpg/960px-Cappadocia_balloons.jpg",
}

_PHOTO_CACHE: dict[str, str] = {}

GLOBAL_CATALOG: list[dict[str, Any]] = [
    {"destination": "Kyoto, Japan", "wiki": "Kyoto", "country": "Japan", "mood": "culture", "vibe": "Zen Temples & Lantern Alleys", "best_season": "Mar-May · Oct-Nov", "est_daily_usd": 145, "photo_key": "kyoto", "highlights": ["Fushimi Inari torii gates at dawn", "Arashiyama bamboo & tea ceremony", "Gion evening lantern walk"], "reason": "Ideal balance of heritage shrines, bullet-train ease, and culinary craft."},
    {"destination": "Pokhara, Nepal", "wiki": "Pokhara", "country": "Nepal", "mood": "adventure", "vibe": "Himalayan Lakes & Paragliding", "best_season": "Oct-Apr", "est_daily_usd": 55, "photo_key": "pokhara", "highlights": ["Sarangkot Annapurna sunrise", "Phewa Lake wooden boat crossing", "World Peace Pagoda ridge trail"], "reason": "High-value mountain adventure with serene lakeside cafes and crisp Himalayan views."},
    {"destination": "Amalfi Coast, Italy", "wiki": "Amalfi Coast", "country": "Italy", "mood": "luxury", "vibe": "Cliffside Villas & Lemon Groves", "best_season": "May-Jun · Sep-Oct", "est_daily_usd": 240, "photo_key": "amalfi", "highlights": ["Positano cliffside sunset terrace", "Ravello Villa Cimbrone gardens", "Private boat hop to Capri"], "reason": "Iconic Mediterranean coastline pairing dramatic cliffs with coastal gastronomy."},
    {"destination": "Zermatt, Switzerland", "wiki": "Zermatt", "country": "Switzerland", "mood": "adventure", "vibe": "Car-Free Alpine Peak Village", "best_season": "Dec-Mar · Jun-Sep", "est_daily_usd": 290, "photo_key": "zermatt", "highlights": ["Gornergrat cogwheel railway", "Matterhorn Glacier Paradise", "Alpine fondue chalet evening"], "reason": "World-class mountain rail network and panoramic glacier trails."},
    {"destination": "Ubud & Nusa Penida, Bali", "wiki": "Ubud", "country": "Indonesia", "mood": "relaxation", "vibe": "Emerald Rice Terraces & Cliffs", "best_season": "Apr-Oct", "est_daily_usd": 85, "photo_key": "bali", "highlights": ["Tegallalang jungle swing & terraces", "Tirta Empul sacred water temple", "Kelingking coastal cliff viewpoint"], "reason": "Lush tropical sanctuary blending wellness retreats with dramatic island coves."},
    {"destination": "Santorini, Greece", "wiki": "Santorini", "country": "Greece", "mood": "luxury", "vibe": "Caldera Sunsets & White Domes", "best_season": "May-Oct", "est_daily_usd": 220, "photo_key": "santorini", "highlights": ["Oia blue-dome golden hour walk", "Fira-to-Oia caldera cliff trail", "Volcanic hot springs catamaran cruise"], "reason": "Unmatched Aegean caldera views and boutique cave-suite hospitality."},
    {"destination": "Banff & Lake Louise, Canada", "wiki": "Banff National Park", "country": "Canada", "mood": "nature", "vibe": "Glacial Turquoise Lakes & Pines", "best_season": "Jun-Sep · Dec-Mar", "est_daily_usd": 210, "photo_key": "banff", "highlights": ["Moraine Lake sunrise canoeing", "Icefields Parkway scenic drive", "Banff Upper Hot Springs soak"], "reason": "Jaw-dropping Rocky Mountain peaks and crystal-clear glacial waters."},
    {"destination": "Cappadocia, Turkey", "wiki": "Cappadocia", "country": "Turkey", "mood": "culture", "vibe": "Hot Air Balloons & Cave Hotels", "best_season": "Apr-Jun · Sep-Oct", "est_daily_usd": 115, "photo_key": "cappadocia", "highlights": ["Sunrise balloon flight over Goreme", "Derinkuyu underground city tour", "Red Valley sunset horseback ride"], "reason": "Surreal fairy-chimney geology and unforgettable dawn sky panoramas."},
    {"destination": "Queenstown, New Zealand", "wiki": "Queenstown, New Zealand", "country": "New Zealand", "mood": "adventure", "vibe": "Fjords, Thrills & Alpine Lakes", "best_season": "Nov-Apr", "est_daily_usd": 195, "photo_key": "queenstown", "highlights": ["Milford Sound scenic cruise", "Skyline gondola & luge ride", "Glenorchy Paradise valley drive"], "reason": "Southern Hemisphere adventure capital surrounded by dramatic fjords."},
    {"destination": "Cusco & Machu Picchu, Peru", "wiki": "Machu Picchu", "country": "Peru", "mood": "culture", "vibe": "Inca Citadels & Cloud Forests", "best_season": "May-Oct", "est_daily_usd": 110, "photo_key": "machu", "highlights": ["Sunrise entry at Machu Picchu", "Sacred Valley Maras salt mines", "San Blas artisan streets in Cusco"], "reason": "Bucket-list archaeological wonder paired with vibrant Andean cuisine."},
    {"destination": "Tromso & Lofoten, Norway", "wiki": "Tromsø", "country": "Norway", "mood": "nature", "vibe": "Arctic Fjords & Northern Lights", "best_season": "Sep-Mar · Jun-Aug", "est_daily_usd": 250, "photo_key": "iceland", "highlights": ["Aurora Borealis fjord expedition", "Fjellheisen cable car panorama", "Reinebringen arctic ridge vista"], "reason": "Pristine Arctic wilderness with dramatic sea-to-summit fjords."},
    {"destination": "Marrakech & Erg Chebbi, Morocco", "wiki": "Marrakech", "country": "Morocco", "mood": "culture", "vibe": "Spice Souks & Sahara Star Dunes", "best_season": "Mar-May · Sep-Nov", "est_daily_usd": 95, "photo_key": "morocco", "highlights": ["Jemaa el-Fnaa lantern night market", "Sahara desert camel sunset camp", "Jardin Majorelle cobalt courtyard"], "reason": "Sensory-rich riad architecture, desert stargazing, and vibrant craft markets."},
    {"destination": "Petra & Wadi Rum, Jordan", "wiki": "Petra", "country": "Jordan", "mood": "adventure", "vibe": "Rose-Red Canyons & Mars Desert", "best_season": "Mar-May · Sep-Nov", "est_daily_usd": 130, "photo_key": "petra", "highlights": ["Walk through the Siq to Al-Khazneh", "Wadi Rum 4x4 red-sand safari", "Bedouin camp stargazing dinner"], "reason": "Ancient Nabataean rock-cut monuments paired with dramatic desert landscapes."},
    {"destination": "Bora Bora & Moorea, Polynesia", "wiki": "Bora Bora", "country": "French Polynesia", "mood": "relaxation", "vibe": "Overwater Bungalows & Coral Reefs", "best_season": "May-Oct", "est_daily_usd": 340, "photo_key": "lagoon", "highlights": ["Mount Otemanu lagoon snorkel", "Motu private sandbar picnic", "Belvedere lookout ridge drive"], "reason": "Crystal turquoise lagoons and tranquil South Pacific island pace."},
    {"destination": "Leh & Nubra Valley, Ladakh", "wiki": "Leh", "country": "India", "mood": "adventure", "vibe": "High-Altitude Monasteries & Passes", "best_season": "May-Sep", "est_daily_usd": 65, "photo_key": "himalayas", "highlights": ["Pangong Tso color-shifting lake", "Thiksey Monastery morning chants", "Hunder white sand dunes & camels"], "reason": "Dramatic trans-Himalayan landscapes, ancient gompas, and crisp mountain skies."},
    {"destination": "Hoi An & Da Nang, Vietnam", "wiki": "Hoi An", "country": "Vietnam", "mood": "food", "vibe": "Silk Lanterns & Street-Food Cafes", "best_season": "Feb-May", "est_daily_usd": 60, "photo_key": "bali", "highlights": ["Thu Bon River lantern boat ride", "Banh Mi & Cao Lau tasting tour", "Ba Na Hills Golden Bridge"], "reason": "Unbeatable culinary value, riverside heritage architecture, and coastal beaches."},
    {"destination": "Reykjavik & South Coast, Iceland", "wiki": "Reykjavík", "country": "Iceland", "mood": "nature", "vibe": "Waterfalls, Black Sand & Geysers", "best_season": "Jun-Aug · Sep-Mar", "est_daily_usd": 265, "photo_key": "iceland", "highlights": ["Skogafoss & Seljalandsfoss falls", "Reynisfjara basalt black beach", "Sky Lagoon geothermal ocean soak"], "reason": "Otherworldly volcanic terrain and effortless Ring Road waterfall hopping."},
    {"destination": "Paris & Loire Valley, France", "wiki": "Paris", "country": "France", "mood": "luxury", "vibe": "Haute Culture, Bistros & Chateaux", "best_season": "Apr-Jun · Sep-Oct", "est_daily_usd": 230, "photo_key": "paris", "highlights": ["Montmartre sunrise & Sacre-Coeur", "Seine twilight river cruise", "Chateau de Chambord day excursion"], "reason": "Timeless art museums, patisserie culture, and romantic boulevard strolls."},
    {"destination": "Chiang Mai & Pai, Thailand", "wiki": "Chiang Mai", "country": "Thailand", "mood": "food", "vibe": "Misty Mountains & Night Bazaars", "best_season": "Nov-Feb", "est_daily_usd": 55, "photo_key": "kyoto", "highlights": ["Doi Suthep golden temple overlook", "Khao Soi northern noodle crawl", "Ethical elephant forest sanctuary"], "reason": "Laid-back northern Thai temple culture, night markets, and misty hills."},
    {"destination": "Luang Prabang, Laos", "wiki": "Luang Prabang", "country": "Laos", "mood": "relaxation", "vibe": "Turquoise Cascades & Saffron Monks", "best_season": "Nov-Mar", "est_daily_usd": 62, "photo_key": "pokhara", "highlights": ["Kuang Si multi-tier turquoise falls", "Mekong River sunset slow boat", "Mount Phousi panoramic stupa"], "reason": "Peaceful UNESCO peninsula town with cascading jungle pools and French-Lao cafes."},
    {"destination": "Seville & Granada, Spain", "wiki": "Seville", "country": "Spain", "mood": "food", "vibe": "Moorish Palaces & Tapas Plazas", "best_season": "Mar-May · Sep-Nov", "est_daily_usd": 140, "photo_key": "amalfi", "highlights": ["Alhambra Nasrid Palaces in Granada", "Plaza de Espana & Flamenco night", "Triana market tapas & sherry tour"], "reason": "Sun-drenched Andalusian architecture, late-night tapas culture, and rich history."},
    {"destination": "Edinburgh & Isle of Skye, Scotland", "wiki": "Isle of Skye", "country": "United Kingdom", "mood": "nature", "vibe": "Misty Highlands & Medieval Castles", "best_season": "May-Sep", "est_daily_usd": 185, "photo_key": "banff", "highlights": ["Old Man of Storr sunrise hike", "Royal Mile & Edinburgh Castle", "Fairy Pools crystal glen walk"], "reason": "Dramatic sea cliffs, cozy highland inns, and storied Celtic heritage."},
    {"destination": "Kotor Bay, Montenegro", "wiki": "Bay of Kotor", "country": "Montenegro", "mood": "relaxation", "vibe": "Adriatic Fjord & Walled Old Town", "best_season": "May-Jun · Sep-Oct", "est_daily_usd": 110, "photo_key": "santorini", "highlights": ["San Giovanni fortress switchbacks", "Perast boat ride to Our Lady of the Rocks", "Waterfront seafood konoba dinner"], "reason": "Adriatic beauty with far fewer crowds and gentler prices than neighboring coasts."},
    {"destination": "Seoul & Jeju Island, South Korea", "wiki": "Seoul", "country": "South Korea", "mood": "food", "vibe": "Neon Night Markets & Volcanic Coast", "best_season": "Apr-Jun · Sep-Nov", "est_daily_usd": 135, "photo_key": "kyoto", "highlights": ["Gyeongbokgung Palace in Hanbok", "Gwangjang Market street-food feast", "Seongsan Ilchulbong crater sunrise"], "reason": "High-energy modern culture, late-night street food, and volcanic island trails."},
]

def resolve_destination_photo(place_name: str, fallback_key: str = "himalayas") -> str:
    clean = place_name.strip()
    cache_key = clean.lower()
    if cache_key in _PHOTO_CACHE:
        return _PHOTO_CACHE[cache_key]
    search_title = clean.split(",")[0].strip()
    api_url = (
        "https://en.wikipedia.org/w/api.php?action=query&format=json&prop=pageimages"
        f"&piprop=thumbnail&pithumbsize=960&redirects=1&titles={urllib.parse.quote(search_title)}"
    )
    try:
        req = urllib.request.Request(api_url, headers={"User-Agent": "NOMAD-AI-Travel-Studio/2.0"})
        with urllib.request.urlopen(req, timeout=4) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        for page in payload.get("query", {}).get("pages", {}).values():
            src = page.get("thumbnail", {}).get("source")
            if src and src.startswith("https://"):
                _PHOTO_CACHE[cache_key] = src
                return src
    except Exception:
        pass
    fallback_url = VERIFIED_PHOTOS.get(fallback_key, VERIFIED_PHOTOS["himalayas"])
    _PHOTO_CACHE[cache_key] = fallback_url
    return fallback_url

class RecommendationItemSchema(BaseModel):
    destination: str = Field(description="City and Country.")
    country: str = Field(description="Country name.")
    mood: str = Field(description="adventure, culture, relaxation, food, nature, or luxury.")
    vibe: str = Field(description="Short 3-5 word editorial tagline.")
    match_score: int = Field(description="Score 88-99.")
    best_season: str = Field(description="Best months to visit.")
    est_daily_usd: int = Field(description="Estimated daily spend in USD.")
    photo_keyword: str = Field(description="kyoto, pokhara, amalfi, zermatt, bali, santorini, paris, iceland, morocco, himalayas, lagoon, petra, machu, banff, queenstown, or cappadocia.")
    highlights: list[str] = Field(description="3 specific must-do experiences.")
    reason: str = Field(description="1 concise sentence explaining fit.")

class RecommendationListSchema(BaseModel):
    recommendations: list[RecommendationItemSchema]

def get_dynamic_recommendations(
    mood: str = "all",
    budget: Optional[float] = None,
    currency: str = "USD",
    travel_style: str = "balanced",
    history_destinations: Optional[list[str]] = None,
    exclude_destinations: Optional[list[str]] = None,
    like_destination: Optional[str] = None,
    seed: Optional[str] = None,
    limit: int = 6,
) -> dict[str, Any]:
    clean_mood = (mood or "all").strip().lower()
    excluded = {d.strip().lower() for d in (exclude_destinations or []) if d and d.strip()}
    history = [d.strip() for d in (history_destinations or []) if d and d.strip()]
    rng = random.SystemRandom()

    try:
        exclude_clause = f"Do NOT recommend any of these previously shown places: {', '.join(list(excluded)[:24])}. " if excluded else ""
        like_clause = f"Find places similar in appeal to '{like_destination}', without repeating it. " if like_destination else ""
        history_clause = f"Past user destinations: {', '.join(history[:6])}. " if history else ""
        mood_clause = f"Theme: '{clean_mood}'. " if clean_mood != "all" else "Mix diverse themes across continents. "
        budget_clause = f"Budget context: {budget} {currency} ({travel_style}). " if budget else ""
        prompt = f"Curate {limit} completely fresh global travel recommendations. {exclude_clause}{like_clause}{history_clause}{mood_clause}{budget_clause}Seed: {seed or rng.randint(10000, 999999)}."

        parsed, _ = _generate_structured(prompt_text=prompt, response_schema=RecommendationListSchema, temperature=0.88)
        fresh_items = []
        seen_batch = set(excluded)
        for rec in parsed.recommendations:
            norm = rec.destination.strip().lower()
            if norm in seen_batch:
                continue
            seen_batch.add(norm)
            item = rec.model_dump()
            item["image_url"] = resolve_destination_photo(rec.destination, rec.photo_keyword)
            fresh_items.append(item)
            if len(fresh_items) >= limit:
                break
        if len(fresh_items) >= min(4, limit):
            return {"source": "nomad-engine", "seed": seed or str(rng.randint(1000, 99999)), "recommendations": fresh_items}
    except AIServiceError:
        pass

    pool = list(GLOBAL_CATALOG)
    if clean_mood != "all":
        filtered = [c for c in pool if c["mood"] == clean_mood]
        if len(filtered) >= 3:
            pool = filtered

    unseen = [c for c in pool if c["destination"].lower() not in excluded]
    seen_pool = [c for c in pool if c["destination"].lower() in excluded]
    rng.shuffle(unseen)
    rng.shuffle(seen_pool)
    selected = (unseen + seen_pool)[:limit]

    results = []
    for entry in selected:
        results.append({
            "destination": entry["destination"],
            "country": entry["country"],
            "mood": entry["mood"],
            "vibe": entry["vibe"],
            "match_score": rng.randint(92, 99),
            "best_season": entry["best_season"],
            "est_daily_usd": entry["est_daily_usd"],
            "image_url": resolve_destination_photo(entry["wiki"], entry["photo_key"]),
            "highlights": entry["highlights"],
            "reason": f"Inspired by {like_destination}: {entry['reason']}" if like_destination else entry["reason"],
        })
    return {"source": "nomad-curated", "seed": seed or str(rng.randint(1000, 99999)), "recommendations": results}