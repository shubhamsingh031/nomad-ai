/* ==========================================================================
   NOMAD AI — Frontend Application Logic (Phase 7: UX Polish & Trip History)
   ========================================================================== */

"use strict";

// --------------------------------------------------------------------------
// 1. CONFIGURATION, APPLICATION STATE & STORAGE KEYS
// --------------------------------------------------------------------------
const isLocalDev =
  window.location.hostname === "127.0.0.1" ||
  window.location.hostname === "localhost" ||
  window.location.protocol === "file:";
const API_BASE_URL = isLocalDev
  ? "http://127.0.0.1:8000/api"
  : "https://nomad-ai-api.onrender.com/api";

const STORAGE_KEYS = {
  THEME: "nomad_ai_theme",
  TRIP: "nomad_ai_active_trip",
  SAVED_TRIPS: "nomad_ai_saved_trips",
  AUTH_TOKEN: "nomad_ai_auth_token",
  AUTH_USER: "nomad_ai_auth_user",
};

const appState = {
  backendOnline: false,      // Tracks whether FastAPI responded to /api/health
  user: null,                // Authenticated { id, name, email }
  authToken: null,           // JWT Bearer token
  authMode: "login",         // "login" or "register"
  trip: null,                // Active trip details (includes server `id` when synced)
  activities: [],            // List of { id, day, timeSlot, title, category, cost }
  aiInsights: null,          // { aiSource, modelUsed, overview, travelTips }
  recommendations: [],       // Latest destination options from /api/ai/recommend-destinations
  mapData: null,
  destinationGuide: null,             // Latest TripMapResponse from /api/trips/{id}/map
  dbTrips: [],               // Trips fetched from PostgreSQL via GET /api/trips
  selectedDayFilter: "all",  // "all" or a day number (1, 2, 3...)
  savedTrips: [],            // Snapshots saved for side-by-side comparison
};

// Leaflet map instance & layer references (initialized lazily when map becomes visible)
let leafletMap = null;
let mapLayerGroup = null;
let leafletMarkersByStop = new Map();

// --------------------------------------------------------------------------
// 2. DOM ELEMENT REFERENCES
// --------------------------------------------------------------------------
const elements = {
  backendStatusPill: document.getElementById("backend-status-pill"),
  openTripsBtn: document.getElementById("open-trips-btn"),
  themeToggle: document.getElementById("theme-toggle"),

  // Trip form elements
  tripForm: document.getElementById("trip-form"),
  tripPrompt: document.getElementById("trip-prompt"),
  promptChips: document.getElementById("prompt-chips"),
  origin: document.getElementById("origin"),
  destination: document.getElementById("destination"),
  startDate: document.getElementById("start-date"),
  duration: document.getElementById("duration"),
  budget: document.getElementById("budget"),
  currency: document.getElementById("currency"),
  travelStyle: document.getElementById("travel-style"),
  formStatus: document.getElementById("form-status"),
  aiGenerateBtn: document.getElementById("ai-generate-btn"),
  manualCreateBtn: document.getElementById("manual-create-btn"),
  resetFormBtn: document.getElementById("reset-form-btn"),

  // AI Destination Discovery elements
  discoverForm: document.getElementById("discover-form"),
  discoverInterests: document.getElementById("discover-interests"),
  discoverBudget: document.getElementById("discover-budget"),
  discoverCurrency: document.getElementById("discover-currency"),
  discoverDuration: document.getElementById("discover-duration"),
  discoverStyle: document.getElementById("discover-style"),
  discoverSubmitBtn: document.getElementById("discover-submit-btn"),
  discoverStatus: document.getElementById("discover-status"),
  discoverResults: document.getElementById("discover-results"),

  // Workspace header & toolbar
  workspaceSubtitle: document.getElementById("workspace-subtitle"),
  tripSummaryBadge: document.getElementById("trip-summary-badge"),
  saveCompareBtn: document.getElementById("save-compare-btn"),
  exportJsonBtn: document.getElementById("export-json-btn"),
  printTripBtn: document.getElementById("print-trip-btn"),

  // AI Assistant & Conversational Modifier elements
  aiAssistantCard: document.getElementById("ai-assistant-card"),
  aiOverviewText: document.getElementById("ai-overview-text"),
  aiSourceBadge: document.getElementById("ai-source-badge"),
  aiTipsList: document.getElementById("ai-tips-list"),
  aiModifyForm: document.getElementById("ai-modify-form"),
  aiModifyInput: document.getElementById("ai-modify-input"),
  aiModifyBtn: document.getElementById("ai-modify-btn"),
  aiModifyStatus: document.getElementById("ai-modify-status"),

  // Itinerary elements
  activityForm: document.getElementById("activity-form"),
  activityDay: document.getElementById("activity-day"),
  activityTime: document.getElementById("activity-time"),
  activityTitle: document.getElementById("activity-title"),
  activityCategory: document.getElementById("activity-category"),
  activityCost: document.getElementById("activity-cost"),
  dayFilterBar: document.getElementById("day-filter-bar"),
  itineraryEmpty: document.getElementById("itinerary-empty"),
  itineraryList: document.getElementById("itinerary-list"),

  // Budget & visual analytics elements
  statTotalBudget: document.getElementById("stat-total-budget"),
  statEstimatedSpend: document.getElementById("stat-estimated-spend"),
  statRemainingBudget: document.getElementById("stat-remaining-budget"),
  budgetUsageLabel: document.getElementById("budget-usage-label"),
  budgetProgressbar: document.getElementById("budget-progressbar"),
  budgetProgressFill: document.getElementById("budget-progress-fill"),
  catAccommodation: document.getElementById("cat-accommodation"),
  catTransport: document.getElementById("cat-transport"),
  catFood: document.getElementById("cat-food"),
  catActivities: document.getElementById("cat-activities"),
  barAccommodation: document.getElementById("bar-accommodation"),
  barTransport: document.getElementById("bar-transport"),
  barFood: document.getElementById("bar-food"),
  barActivities: document.getElementById("bar-activities"),

  // Trip comparison elements
  clearCompareBtn: document.getElementById("clear-compare-btn"),
  compareEmpty: document.getElementById("compare-empty"),
  compareTableWrapper: document.getElementById("compare-table-wrapper"),
  compareTableBody: document.getElementById("compare-table-body"),

  // Interactive Map, Route & Weather elements (Phase 6)
  refreshMapBtn: document.getElementById("refresh-map-btn"),
  mapStatus: document.getElementById("map-status"),
  mapTelemetryBar: document.getElementById("map-telemetry-bar"),
  mapOriginDistance: document.getElementById("map-origin-distance"),
  mapRouteDistance: document.getElementById("map-route-distance"),
  mapRouteDuration: document.getElementById("map-route-duration"),
  mapWeatherNow: document.getElementById("map-weather-now"),
  mapForecastStrip: document.getElementById("map-forecast-strip"),
  mapEmptyState: document.getElementById("map-empty-state"),
  mapCanvas: document.getElementById("map-canvas"),
  mapStopsList: document.getElementById("map-stops-list"),

  // PostgreSQL Saved Trips Modal & Toast Container (Phase 7)
  tripsModal: document.getElementById("trips-modal"),
  refreshTripsBtn: document.getElementById("refresh-trips-btn"),
  closeTripsBtn: document.getElementById("close-trips-btn"),
  tripsModalStatus: document.getElementById("trips-modal-status"),
  savedTripsList: document.getElementById("saved-trips-list"),
  toastContainer: document.getElementById("toast-container"),
};

// --------------------------------------------------------------------------
// 3. BACKEND API CLIENT (FETCH + JSON MAPPING)
// --------------------------------------------------------------------------

/**
 * Sends an HTTP JSON request to the FastAPI backend and parses the response.
 */
async function apiRequest(endpoint, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (appState.authToken) {
    headers["Authorization"] = `Bearer ${appState.authToken}`;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 401 && appState.authToken) {
      clearAuthSession(false);
    }
    const detail =
      data && data.detail
        ? typeof data.detail === "string"
          ? data.detail
          : JSON.stringify(data.detail)
        : `Request failed with status ${response.status}`;
    throw new Error(detail);
  }

  return data;
}

/**
 * Converts a snake_case TripResponse from Python into camelCase for JS state.
 */
function applyServerTripToState(serverTrip) {
  appState.trip = {
    id: serverTrip.id,
    origin: serverTrip.origin || "",
    destination: serverTrip.destination,
    startDate: serverTrip.start_date,
    duration: serverTrip.duration,
    budget: serverTrip.budget,
    currency: serverTrip.currency,
    travelStyle: serverTrip.travel_style,
    prompt: serverTrip.prompt || "",
  };

  appState.activities = (serverTrip.activities || []).map((act) => ({
    id: act.id,
    day: act.day,
    timeSlot: act.time_slot || "Flexible",
    title: act.title,
    category: act.category,
    cost: act.cost,
  }));
}

/**
 * Updates the top-bar connection pill to reflect live API reachability.
 */
function updateBackendStatusPill() {
  if (!elements.backendStatusPill) return;

  elements.backendStatusPill.classList.remove("is-active", "is-offline");
  if (appState.backendOnline) {
    elements.backendStatusPill.textContent = "API Online";
    elements.backendStatusPill.classList.add("is-active");
  } else {
    elements.backendStatusPill.textContent = "Local Mode";
    elements.backendStatusPill.classList.add("is-offline");
  }
}

/**
 * Checks if the FastAPI server is reachable at startup.
 */
async function checkBackendHealth() {
  const pill = document.getElementById("backend-status-pill");
  if (pill && !appState.backendOnline) {
    pill.textContent = "Checking API...";
  }

  const slowTimer = setTimeout(() => {
    if (pill && !appState.backendOnline) {
      pill.textContent = "Waking API (Render)...";
    }
  }, 6000);

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    appState.backendOnline = response.ok;
  } catch {
    appState.backendOnline = false;
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(abortTimer);
    updateBackendStatusPill();
  }

  if (!appState.backendOnline) {
    setTimeout(async () => {
      await checkBackendHealth();
      if (appState.backendOnline) {
        await verifyStoredSession();
      }
    }, 15000);
  }
}

// --------------------------------------------------------------------------
// 4. HELPER FUNCTIONS & TOAST NOTIFICATIONS
// --------------------------------------------------------------------------

/**
 * Displays a non-blocking, auto-dismissing toast notification.
 */
function showToast(message, type = "info", durationMs = 3800) {
  if (!elements.toastContainer) return;

  const toast = document.createElement("div");
  toast.className = `toast is-${type}`;
  toast.textContent = message;

  const dismiss = () => {
    if (toast.parentNode) {
      toast.parentNode.removeChild(toast);
    }
  };

  toast.addEventListener("click", dismiss);
  elements.toastContainer.appendChild(toast);

  window.setTimeout(dismiss, durationMs);
}

function formatCurrency(amount, currencyCode = "USD") {
  const numericAmount = Number(amount) || 0;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: 0,
    }).format(numericAmount);
  } catch {
    return `${currencyCode} ${numericAmount.toLocaleString()}`;
  }
}

function formatDurationMinutes(totalMinutes) {
  const mins = Math.max(1, Math.round(Number(totalMinutes) || 0));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

function getTomorrowIsoDate() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return date.toISOString().split("T")[0];
}

function calculateBudgetTotals(activities) {
  const totals = {
    accommodation: 0,
    transport: 0,
    food: 0,
    activities: 0,
  };

  activities.forEach((item) => {
    if (Object.prototype.hasOwnProperty.call(totals, item.category)) {
      totals[item.category] += Number(item.cost) || 0;
    }
  });

  const estimatedSpend =
    totals.accommodation + totals.transport + totals.food + totals.activities;

  return { totals, estimatedSpend };
}

function showFormStatus(message, type = "") {
  elements.formStatus.textContent = message;
  elements.formStatus.className = "form-status";

  if (type === "error") {
    elements.formStatus.classList.add("is-error");
  } else if (type === "success") {
    elements.formStatus.classList.add("is-success");
  }
}

function setInlineStatus(element, message, type = "") {
  element.textContent = message;
  element.className = "inline-status";

  if (type === "error") {
    element.classList.add("is-error");
  } else if (type === "success") {
    element.classList.add("is-success");
  }
}

function saveStateToStorage() {
  try {
    localStorage.setItem(
      STORAGE_KEYS.TRIP,
      JSON.stringify({
        trip: appState.trip,
        activities: appState.activities,
        aiInsights: appState.aiInsights,
      })
    );
    localStorage.setItem(
      STORAGE_KEYS.SAVED_TRIPS,
      JSON.stringify(appState.savedTrips)
    );
  } catch (error) {
    console.warn("Could not save data to localStorage:", error);
  }
}

function loadStateFromStorage() {
  try {
    const rawTrip = localStorage.getItem(STORAGE_KEYS.TRIP);
    if (rawTrip) {
      const parsed = JSON.parse(rawTrip);
      if (parsed && typeof parsed === "object") {
        appState.trip = parsed.trip || null;
        appState.activities = Array.isArray(parsed.activities)
          ? parsed.activities.map((item) => ({
              ...item,
              timeSlot: item.timeSlot || "Flexible",
            }))
          : [];
        appState.aiInsights = parsed.aiInsights || null;
      }
    }

    const rawSaved = localStorage.getItem(STORAGE_KEYS.SAVED_TRIPS);
    if (rawSaved) {
      const parsedSaved = JSON.parse(rawSaved);
      if (Array.isArray(parsedSaved)) {
        appState.savedTrips = parsedSaved;
      }
    }
  } catch (error) {
    console.warn("Saved data was invalid and has been ignored:", error);
  }
}

function populateTripFormFromState() {
  if (!appState.trip) return;

  elements.tripPrompt.value = appState.trip.prompt || "";
  elements.origin.value = appState.trip.origin || "";
  elements.destination.value = appState.trip.destination || "";
  elements.startDate.value = appState.trip.startDate || "";
  elements.duration.value = appState.trip.duration || 5;
  elements.budget.value = appState.trip.budget || "";
  elements.currency.value = appState.trip.currency || "USD";
  elements.travelStyle.value = appState.trip.travelStyle || "balanced";
  elements.activityDay.max = String(appState.trip.duration || 30);
}

// --------------------------------------------------------------------------
// 5. THEME MANAGEMENT (LIGHT / DARK MODE)
// --------------------------------------------------------------------------
function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  elements.themeToggle.textContent = isDark ? "Light Mode" : "Dark Mode";
  elements.themeToggle.setAttribute(
    "aria-label",
    isDark ? "Switch to light mode" : "Switch to dark mode"
  );
}

function initTheme() {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || "light";
  applyTheme(savedTheme);

  elements.themeToggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const nextTheme = current === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
    localStorage.setItem(STORAGE_KEYS.THEME, nextTheme);
  });
}

// --------------------------------------------------------------------------
// 6. FORM VALIDATION, QUICK-FILL CHIPS & TRIP CREATION (AI + MANUAL)
// --------------------------------------------------------------------------

/**
 * Fills the trip planner form when the user clicks a sample prompt chip.
 */
function handlePromptChipClick(event) {
  const chip = event.target.closest(".prompt-chip");
  if (!chip) return;

  elements.origin.value = chip.getAttribute("data-sample-origin") || "";
  elements.destination.value = chip.getAttribute("data-sample-dest") || "";
  elements.duration.value = chip.getAttribute("data-sample-days") || "4";
  elements.budget.value = chip.getAttribute("data-sample-budget") || "1000";
  elements.currency.value = chip.getAttribute("data-sample-currency") || "USD";
  elements.travelStyle.value = chip.getAttribute("data-sample-style") || "balanced";
  elements.tripPrompt.value = chip.getAttribute("data-sample-prompt") || "";

  if (!elements.startDate.value) {
    elements.startDate.value = getTomorrowIsoDate();
  }

  showFormStatus(
    `Loaded sample idea for ${elements.destination.value}. Click "Generate with AI" to build your itinerary!`,
    "success"
  );
  elements.aiGenerateBtn.focus();
}

function validateAndReadTripForm() {
  const destination = elements.destination.value.trim();
  const origin = elements.origin.value.trim();
  const startDate = elements.startDate.value;
  const duration = Number(elements.duration.value);
  const budget = Number(elements.budget.value);
  const currency = elements.currency.value;
  const travelStyle = elements.travelStyle.value;
  const prompt = elements.tripPrompt.value.trim();

  if (!destination) {
    showFormStatus("Please enter a destination to create your trip.", "error");
    elements.destination.focus();
    return null;
  }

  if (!startDate) {
    showFormStatus("Please select a start date for your trip.", "error");
    elements.startDate.focus();
    return null;
  }

  if (!Number.isInteger(duration) || duration < 1 || duration > 30) {
    showFormStatus("Duration must be a whole number between 1 and 30 days.", "error");
    elements.duration.focus();
    return null;
  }

  if (Number.isNaN(budget) || budget < 50) {
    showFormStatus("Please enter a total budget of at least 50.", "error");
    elements.budget.focus();
    return null;
  }

  return {
    origin,
    destination,
    start_date: startDate,
    duration,
    budget,
    currency,
    travel_style: travelStyle,
    prompt,
  };
}

function setTripButtonsLoading(isLoading, activeLabel = "Working...") {
  elements.aiGenerateBtn.disabled = isLoading;
  elements.manualCreateBtn.disabled = isLoading;
  elements.aiGenerateBtn.textContent = isLoading ? activeLabel : "Generate with AI";
}

/**
 * Generates a full itinerary via POST /api/ai/generate-trip and saves to PostgreSQL.
 */
async function handleAiGenerateTrip() {
  const payload = validateAndReadTripForm();
  if (!payload) return;

  setTripButtonsLoading(true, "Generating with NOMAD AI...");
  showFormStatus("Asking NOMAD AI to design your itinerary...", "");

  try {
    const aiResponse = await apiRequest("/ai/generate-trip", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    appState.backendOnline = true;
    updateBackendStatusPill();

    applyServerTripToState(aiResponse.trip);
    appState.aiInsights = {
      aiSource: aiResponse.ai_source,
      modelUsed: aiResponse.model_used,
      overview: aiResponse.overview,
      travelTips: aiResponse.travel_tips || [],
    };
    appState.mapData = null;
    appState.selectedDayFilter = "all";

    elements.activityDay.max = String(payload.duration);
    elements.activityDay.value = "1";
    setInlineStatus(elements.aiModifyStatus, "");

    saveStateToStorage();
    initWanderlustFeed();
  renderAll();

    const sourceNote =
      aiResponse.ai_source === "NOMAD Engine"
        ? `Generated with ${aiResponse.model_used} and saved to PostgreSQL.`
        : "Created using fallback starter estimates (NOMAD Engine servers temporarily busy).";

    showFormStatus(
      `AI itinerary for ${payload.destination} (${payload.duration} days) ready! ${sourceNote}`,
      "success"
    );
    showToast(`Generated ${payload.duration}-day itinerary for ${payload.destination}.`, "success");

    document.getElementById("workspace").scrollIntoView({ behavior: "smooth" });
    await Promise.all([loadTripMap(), loadDestinationGuide(payload.destination)]);
  } catch (error) {
    showFormStatus(
      `AI generation failed: ${error.message}. Ensure FastAPI is running on port 8000.`,
      "error"
    );
    showToast(`AI generation failed: ${error.message}`, "error");
  } finally {
    setTripButtonsLoading(false);
  }
}

/**
 * Creates a blank manual trip via POST /api/trips (with localStorage fallback).
 */
async function handleTripFormSubmit(event) {
  event.preventDefault();

  const payload = validateAndReadTripForm();
  if (!payload) return;

  setTripButtonsLoading(true, "Generate with AI");
  showFormStatus("Creating blank trip workspace...", "");

  let syncedWithBackend = false;

  try {
    const serverTrip = await apiRequest("/trips", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    appState.backendOnline = true;
    syncedWithBackend = true;
    applyServerTripToState(serverTrip);
  } catch (error) {
    appState.backendOnline = false;
    appState.trip = {
      id: null,
      origin: payload.origin,
      destination: payload.destination,
      startDate: payload.start_date,
      duration: payload.duration,
      budget: payload.budget,
      currency: payload.currency,
      travelStyle: payload.travel_style,
      prompt: payload.prompt,
    };
    appState.activities = [];
    console.warn("Saved locally because backend was unreachable:", error.message);
  } finally {
    setTripButtonsLoading(false);
    updateBackendStatusPill();
  }

  appState.aiInsights = null;
  appState.mapData = null;
  appState.selectedDayFilter = "all";
  elements.activityDay.max = String(payload.duration);
  if (Number(elements.activityDay.value) > payload.duration) {
    elements.activityDay.value = String(payload.duration);
  }
  setInlineStatus(elements.aiModifyStatus, "");

  saveStateToStorage();
  initWanderlustFeed();
  renderAll();

  if (syncedWithBackend) {
    showFormStatus(
      `Blank trip to ${payload.destination} (${payload.duration} days) created and synced with PostgreSQL.`,
      "success"
    );
    showToast(`Created trip to ${payload.destination}.`, "success");
  } else {
    showFormStatus(
      `Trip to ${payload.destination} saved locally (FastAPI backend not detected on port 8000).`,
      "success"
    );
    showToast(`Saved ${payload.destination} in Local Mode.`, "info");
  }

  document.getElementById("workspace").scrollIntoView({ behavior: "smooth" });
  if (syncedWithBackend) {
    await loadTripMap();
  }
}

// --------------------------------------------------------------------------
// 7. POSTGRESQL SAVED TRIPS MODAL (PHASE 7)
// --------------------------------------------------------------------------

async function openTripsModal() {
  elements.tripsModal.hidden = false;
  elements.closeTripsBtn.focus();
  await loadSavedTripsFromDb();
}

function closeTripsModal() {
  elements.tripsModal.hidden = true;
}

async function loadSavedTripsFromDb() {
  if (!appState.user) {
    setInlineStatus(elements.tripsModalStatus, "");
    elements.savedTripsList.innerHTML = `
      <div style="padding: 1.25rem; text-align: center;">
        <p><strong>Sign in to view your private saved trips</strong></p>
        <p style="margin: 0.4rem 0 1rem; opacity: 0.8;">
          Trips created while signed in are stored privately under your account and sync across your PC and phone.
        </p>
        <button type="button" class="btn btn-primary btn-sm" id="modal-signin-prompt-btn">
          Sign In / Create Account
        </button>
      </div>
    `;
    document.getElementById("modal-signin-prompt-btn")?.addEventListener("click", () => {
      closeTripsModal();
      openAuthModal("login");
    });
    return;
  }

  elements.refreshTripsBtn.disabled = true;
  elements.refreshTripsBtn.textContent = "Loading...";
  setInlineStatus(elements.tripsModalStatus, "Fetching saved trips from PostgreSQL...");
  elements.savedTripsList.innerHTML = "";

  try {
    const trips = await apiRequest("/trips", { method: "GET" });
    appState.backendOnline = true;
    updateBackendStatusPill();

    appState.dbTrips = Array.isArray(trips) ? trips : [];
    renderSavedTripsModal();

    setInlineStatus(
      elements.tripsModalStatus,
      appState.dbTrips.length > 0
        ? `Showing ${appState.dbTrips.length} saved trip(s) in PostgreSQL.`
        : "No saved trips found in PostgreSQL yet. Generate or create a trip to store it here.",
      appState.dbTrips.length > 0 ? "success" : ""
    );
  } catch (error) {
    appState.backendOnline = false;
    updateBackendStatusPill();
    setInlineStatus(
      elements.tripsModalStatus,
      `Could not reach PostgreSQL backend: ${error.message}`,
      "error"
    );
  } finally {
    elements.refreshTripsBtn.disabled = false;
    elements.refreshTripsBtn.textContent = "Refresh";
  }
}

function renderSavedTripsModal() {
  elements.savedTripsList.innerHTML = "";
  if (appState.dbTrips.length === 0) return;

  appState.dbTrips.forEach((dbTrip) => {
    const card = document.createElement("article");
    card.className = "saved-trip-card";

    const infoDiv = document.createElement("div");

    const titleEl = document.createElement("div");
    titleEl.className = "saved-trip-title";
    const routeText = dbTrip.origin
      ? `${dbTrip.origin} → ${dbTrip.destination}`
      : dbTrip.destination;
    const isCurrent = appState.trip && appState.trip.id === dbTrip.id;
    titleEl.textContent = isCurrent ? `${routeText} (Active)` : routeText;

    const metaEl = document.createElement("div");
    metaEl.className = "saved-trip-meta";
    const actCount = Array.isArray(dbTrip.activities) ? dbTrip.activities.length : 0;
    metaEl.textContent =
      `${dbTrip.start_date} • ${dbTrip.duration}d • ${dbTrip.travel_style} • ` +
      `Budget ${formatCurrency(dbTrip.budget, dbTrip.currency)} • ${actCount} activities`;

    infoDiv.appendChild(titleEl);
    infoDiv.appendChild(metaEl);

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "saved-trip-actions";

    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "btn btn-primary btn-sm";
    loadBtn.textContent = "Load Trip";
    loadBtn.setAttribute("data-db-load-id", dbTrip.id);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.setAttribute("data-db-delete-id", dbTrip.id);

    actionsDiv.appendChild(loadBtn);
    actionsDiv.appendChild(deleteBtn);

    card.appendChild(infoDiv);
    card.appendChild(actionsDiv);
    elements.savedTripsList.appendChild(card);
  });
}

async function handleSavedTripsListClick(event) {
  const loadBtn = event.target.closest("[data-db-load-id]");
  if (loadBtn) {
    const tripId = loadBtn.getAttribute("data-db-load-id");
    loadBtn.disabled = true;
    loadBtn.textContent = "Loading...";

    try {
      const serverTrip = await apiRequest(`/trips/${tripId}`, { method: "GET" });
      applyServerTripToState(serverTrip);
      appState.aiInsights = null;
      appState.mapData = null;
      appState.selectedDayFilter = "all";

      populateTripFormFromState();
      saveStateToStorage();
      initWanderlustFeed();
  renderAll();
      closeTripsModal();

      showToast(`Loaded ${serverTrip.destination} from PostgreSQL.`, "success");
      document.getElementById("workspace").scrollIntoView({ behavior: "smooth" });
      await loadTripMap();
    } catch (error) {
      showToast(`Failed to load trip: ${error.message}`, "error");
      loadBtn.disabled = false;
      loadBtn.textContent = "Load Trip";
    }
    return;
  }

  const deleteBtn = event.target.closest("[data-db-delete-id]");
  if (deleteBtn) {
    const tripId = deleteBtn.getAttribute("data-db-delete-id");
    deleteBtn.disabled = true;
    deleteBtn.textContent = "Deleting...";

    try {
      await apiRequest(`/trips/${tripId}`, { method: "DELETE" });
      appState.dbTrips = appState.dbTrips.filter((t) => t.id !== tripId);

      // If the active trip in the workspace was deleted from PostgreSQL, convert it to local mode
      if (appState.trip && appState.trip.id === tripId) {
        appState.trip.id = null;
        appState.mapData = null;
        saveStateToStorage();
        initWanderlustFeed();
  renderAll();
      }

      renderSavedTripsModal();
      setInlineStatus(
        elements.tripsModalStatus,
        `Showing ${appState.dbTrips.length} saved trip(s) in PostgreSQL.`,
        "success"
      );
      showToast("Trip deleted from PostgreSQL.", "info");
    } catch (error) {
      showToast(`Delete failed: ${error.message}`, "error");
      deleteBtn.disabled = false;
      deleteBtn.textContent = "Delete";
    }
  }
}

// --------------------------------------------------------------------------
// 8. AI DESTINATION DISCOVERY & CONVERSATIONAL ITINERARY EDITING
// --------------------------------------------------------------------------

async function handleDiscoverSubmit(event) {
  event.preventDefault();

  const interests = elements.discoverInterests.value.trim();
  const budget = Number(elements.discoverBudget.value);
  const currency = elements.discoverCurrency.value;
  const duration = Number(elements.discoverDuration.value);
  const travelStyle = elements.discoverStyle.value;
  const origin = elements.origin.value.trim();

  if (interests.length < 2) {
    setInlineStatus(
      elements.discoverStatus,
      "Please enter a few interests (e.g., beaches, food, hiking).",
      "error"
    );
    elements.discoverInterests.focus();
    return;
  }

  if (Number.isNaN(budget) || budget < 50) {
    setInlineStatus(elements.discoverStatus, "Budget must be at least 50.", "error");
    elements.discoverBudget.focus();
    return;
  }

  if (!Number.isInteger(duration) || duration < 1 || duration > 30) {
    setInlineStatus(
      elements.discoverStatus,
      "Duration must be between 1 and 30 days.",
      "error"
    );
    elements.discoverDuration.focus();
    return;
  }

  elements.discoverSubmitBtn.disabled = true;
  elements.discoverSubmitBtn.textContent = "Finding Destinations...";
  setInlineStatus(elements.discoverStatus, "Asking NOMAD AI for tailored matches...");

  try {
    const response = await apiRequest("/ai/recommend-destinations", {
      method: "POST",
      body: JSON.stringify({
        interests,
        budget,
        currency,
        duration,
        travel_style: travelStyle,
        origin,
      }),
    });

    appState.backendOnline = true;
    updateBackendStatusPill();

    appState.recommendations = (response.recommendations || []).map((rec) => ({
      ...rec,
      requestedBudget: budget,
      requestedCurrency: currency,
      requestedDuration: duration,
      requestedStyle: travelStyle,
      requestedInterests: interests,
    }));

    renderRecommendations();
    setInlineStatus(
      elements.discoverStatus,
      `Showing 3 recommendations via ${response.model_used} (daily costs are rough estimates).`,
      "success"
    );
  } catch (error) {
    setInlineStatus(
      elements.discoverStatus,
      `Could not fetch recommendations: ${error.message}`,
      "error"
    );
  } finally {
    elements.discoverSubmitBtn.disabled = false;
    elements.discoverSubmitBtn.textContent = "Recommend Destinations";
  }
}

function handleRecommendationClick(event) {
  const selectBtn = event.target.closest("[data-rec-index]");
  if (!selectBtn) return;

  const index = Number(selectBtn.getAttribute("data-rec-index"));
  const chosen = appState.recommendations[index];
  if (!chosen) return;

  elements.destination.value = chosen.destination;
  elements.budget.value = String(chosen.requestedBudget);
  elements.currency.value = chosen.requestedCurrency;
  elements.duration.value = String(chosen.requestedDuration);
  elements.travelStyle.value = chosen.requestedStyle;

  if (!elements.startDate.value) {
    elements.startDate.value = getTomorrowIsoDate();
  }

  if (!elements.tripPrompt.value.trim()) {
    elements.tripPrompt.value = `Interested in ${chosen.requestedInterests}. Highlights: ${chosen.highlights.join(", ")}.`;
  }

  showFormStatus(
    `Selected ${chosen.destination}. Review your dates and click "Generate with AI" to build your full schedule!`,
    "success"
  );
  showToast(`Filled planner for ${chosen.destination}.`, "info");
  document.getElementById("planner").scrollIntoView({ behavior: "smooth" });
  elements.aiGenerateBtn.focus();
}

async function handleAiModifySubmit(event) {
  event.preventDefault();

  if (!appState.trip || !appState.trip.id) {
    setInlineStatus(
      elements.aiModifyStatus,
      "This trip is in offline local mode. Create or generate a synced trip first.",
      "error"
    );
    return;
  }

  const instruction = elements.aiModifyInput.value.trim();
  if (instruction.length < 3) {
    setInlineStatus(
      elements.aiModifyStatus,
      "Please enter at least 3 characters describing what to change.",
      "error"
    );
    elements.aiModifyInput.focus();
    return;
  }

  elements.aiModifyBtn.disabled = true;
  elements.aiModifyBtn.textContent = "Updating...";
  setInlineStatus(elements.aiModifyStatus, "NOMAD AI is revising your itinerary...");

  try {
    const response = await apiRequest(`/trips/${appState.trip.id}/ai-modify`, {
      method: "POST",
      body: JSON.stringify({ instruction }),
    });

    appState.backendOnline = true;
    updateBackendStatusPill();
    applyServerTripToState(response.trip);

    const previousTips = appState.aiInsights ? appState.aiInsights.travelTips : [];
    appState.aiInsights = {
      aiSource: response.ai_source,
      modelUsed: response.model_used,
      overview: response.change_summary,
      travelTips: previousTips,
    };

    elements.aiModifyInput.value = "";
    saveStateToStorage();
    initWanderlustFeed();
  renderAll();

    setInlineStatus(
      elements.aiModifyStatus,
      `Updated (${response.model_used}): ${response.change_summary}`,
      "success"
    );
    showToast("Itinerary updated with NOMAD AI.", "success");

    await loadTripMap();
  } catch (error) {
    setInlineStatus(
      elements.aiModifyStatus,
      `AI update failed: ${error.message}`,
      "error"
    );
    showToast(`AI update failed: ${error.message}`, "error");
  } finally {
    elements.aiModifyBtn.disabled = false;
    elements.aiModifyBtn.textContent = "Update with AI";
  }
}

// --------------------------------------------------------------------------
// 9. MANUAL ITINERARY & COMPARISON ACTIONS
// --------------------------------------------------------------------------

async function handleActivityFormSubmit(event) {
  event.preventDefault();

  if (!appState.trip) {
    showFormStatus("Create or generate a trip plan first before adding activities.", "error");
    showToast("Create or generate a trip first before adding activities.", "error");
    elements.destination.focus();
    document.getElementById("planner").scrollIntoView({ behavior: "smooth" });
    return;
  }

  const day = Number(elements.activityDay.value);
  const timeSlot = elements.activityTime.value;
  const title = elements.activityTitle.value.trim();
  const category = elements.activityCategory.value;
  const cost = Number(elements.activityCost.value);

  if (!Number.isInteger(day) || day < 1 || day > appState.trip.duration) {
    showToast(`Day must be between 1 and ${appState.trip.duration} for this trip.`, "error");
    elements.activityDay.focus();
    return;
  }

  if (!title) {
    showToast("Please enter an activity name.", "error");
    elements.activityTitle.focus();
    return;
  }

  if (Number.isNaN(cost) || cost < 0) {
    showToast("Estimated cost cannot be negative.", "error");
    elements.activityCost.focus();
    return;
  }

  if (appState.trip.id) {
    try {
      const updatedTrip = await apiRequest(`/trips/${appState.trip.id}/activities`, {
        method: "POST",
        body: JSON.stringify({
          day,
          time_slot: timeSlot,
          title,
          category,
          cost,
        }),
      });
      appState.backendOnline = true;
      updateBackendStatusPill();
      applyServerTripToState(updatedTrip);
      saveStateToStorage();
      initWanderlustFeed();
  renderAll();

      elements.activityTitle.value = "";
      elements.activityCost.value = "0";
      elements.activityTitle.focus();
      showToast(`Added "${title}" to Day ${day}.`, "success");

      await loadTripMap();
      return;
    } catch (error) {
      console.warn("Backend add-activity failed; falling back to local state:", error.message);
    }
  }

  const newActivity = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    day,
    timeSlot,
    title,
    category,
    cost,
  };

  appState.activities.push(newActivity);
  appState.activities.sort((a, b) => a.day - b.day);

  saveStateToStorage();
  initWanderlustFeed();
  renderAll();

  elements.activityTitle.value = "";
  elements.activityCost.value = "0";
  elements.activityTitle.focus();
  showToast(`Added "${title}" to Day ${day} (Local Mode).`, "info");
}

async function handleItineraryListClick(event) {
  const removeBtn = event.target.closest("[data-remove-id]");
  if (removeBtn) {
    const idToRemove = removeBtn.getAttribute("data-remove-id");

    if (appState.trip && appState.trip.id) {
      try {
        const updatedTrip = await apiRequest(
          `/trips/${appState.trip.id}/activities/${idToRemove}`,
          { method: "DELETE" }
        );
        appState.backendOnline = true;
        updateBackendStatusPill();
        applyServerTripToState(updatedTrip);
        saveStateToStorage();
        initWanderlustFeed();
  renderAll();
        showToast("Activity removed.", "info");
        await loadTripMap();
        return;
      } catch (error) {
        console.warn("Backend delete-activity failed; removing locally:", error.message);
      }
    }

    appState.activities = appState.activities.filter((item) => item.id !== idToRemove);
    saveStateToStorage();
    initWanderlustFeed();
  renderAll();
    showToast("Activity removed.", "info");
    return;
  }

  const moveBtn = event.target.closest("[data-move-id]");
  if (moveBtn) {
    const idToMove = moveBtn.getAttribute("data-move-id");
    const direction = moveBtn.getAttribute("data-direction");
    moveActivityWithinDay(idToMove, direction);
  }
}

function moveActivityWithinDay(activityId, direction) {
  const index = appState.activities.findIndex((item) => item.id === activityId);
  if (index === -1) return;

  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= appState.activities.length) return;

  if (appState.activities[index].day !== appState.activities[targetIndex].day) {
    return;
  }

  const temp = appState.activities[index];
  appState.activities[index] = appState.activities[targetIndex];
  appState.activities[targetIndex] = temp;

  saveStateToStorage();
  renderItinerary();
}

function handleDayFilterClick(event) {
  const pill = event.target.closest("[data-day-filter]");
  if (!pill) return;

  const value = pill.getAttribute("data-day-filter");
  appState.selectedDayFilter = value === "all" ? "all" : Number(value);

  if (appState.selectedDayFilter !== "all") {
    elements.activityDay.value = String(appState.selectedDayFilter);
  }

  renderDayFilterBar();
  renderItinerary();
}

function handleSaveForComparison() {
  if (!appState.trip) return;

  const snapshot = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    savedAt: new Date().toISOString(),
    trip: { ...appState.trip },
    activities: appState.activities.map((item) => ({ ...item })),
    aiInsights: appState.aiInsights ? { ...appState.aiInsights } : null,
  };

  appState.savedTrips.unshift(snapshot);
  saveStateToStorage();
  renderComparisonTable();
  showToast(`Saved ${appState.trip.destination} to Trip Comparison.`, "success");

  document.getElementById("compare-section").scrollIntoView({ behavior: "smooth" });
}

async function handleCompareTableClick(event) {
  const loadBtn = event.target.closest("[data-load-trip-id]");
  if (loadBtn) {
    const id = loadBtn.getAttribute("data-load-trip-id");
    const found = appState.savedTrips.find((entry) => entry.id === id);
    if (!found) return;

    appState.trip = { ...found.trip };
    appState.activities = found.activities.map((item) => ({ ...item }));
    appState.aiInsights = found.aiInsights ? { ...found.aiInsights } : null;
    appState.mapData = null;
    appState.selectedDayFilter = "all";

    populateTripFormFromState();
    saveStateToStorage();
    initWanderlustFeed();
  renderAll();
    showToast(`Loaded ${found.trip.destination} into workspace.`, "info");

    document.getElementById("workspace").scrollIntoView({ behavior: "smooth" });
    if (appState.trip.id) {
      await loadTripMap();
    }
    return;
  }

  const deleteBtn = event.target.closest("[data-delete-trip-id]");
  if (deleteBtn) {
    const id = deleteBtn.getAttribute("data-delete-trip-id");
    appState.savedTrips = appState.savedTrips.filter((entry) => entry.id !== id);
    saveStateToStorage();
    renderComparisonTable();
    showToast("Removed snapshot from comparison table.", "info");
  }
}

function handleExportJson() {
  if (!appState.trip) return;

  const { totals, estimatedSpend } = calculateBudgetTotals(appState.activities);

  const exportPayload = {
    platform: "NOMAD AI",
    exportedAt: new Date().toISOString(),
    note: "All costs are rough planning estimates, not live prices.",
    trip: appState.trip,
    aiInsights: appState.aiInsights,
    budgetSummary: {
      totalBudget: appState.trip.budget,
      plannedSpend: estimatedSpend,
      remainingBudget: appState.trip.budget - estimatedSpend,
      categories: totals,
    },
    itinerary: appState.activities,
    geospatialSummary: appState.mapData
      ? {
          originDistanceKm: appState.mapData.origin_distance_km,
          route: appState.mapData.route,
          markers: appState.mapData.markers,
          weather: appState.mapData.weather,
        }
      : null,
  };

  const jsonString = JSON.stringify(exportPayload, null, 2);
  const blob = new Blob([jsonString], { type: "application/json" });
  const downloadUrl = URL.createObjectURL(blob);

  const safeName = appState.trip.destination
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = `nomad-ai-${safeName || "trip"}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(downloadUrl);
  showToast(`Exported nomad-ai-${safeName || "trip"}.json`, "success");
}

function handlePrintTrip() {
  if (!appState.trip) return;
  window.print();
}

// --------------------------------------------------------------------------
// 10. INTERACTIVE LEAFLET MAP, ROUTING & WEATHER (PHASE 6)
// --------------------------------------------------------------------------

function ensureLeafletMap(centerLat, centerLon) {
  if (typeof window.L === "undefined") {
    return null;
  }

  if (!leafletMap) {
    leafletMap = window.L.map(elements.mapCanvas, {
      zoomControl: true,
      scrollWheelZoom: true,
    }).setView([centerLat, centerLon], 12);

    window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(leafletMap);

    mapLayerGroup = window.L.layerGroup().addTo(leafletMap);
  }

  return leafletMap;
}

function buildMarkerPopupNode(marker, currencyCode) {
  const wrapper = document.createElement("div");

  const titleEl = document.createElement("strong");
  titleEl.textContent = `Stop ${marker.stop_number}: ${marker.title}`;

  const metaEl = document.createElement("div");
  metaEl.textContent = `Day ${marker.day} • ${marker.time_slot} • ${formatCurrency(
    marker.cost,
    currencyCode
  )}`;

  const placeEl = document.createElement("small");
  placeEl.textContent = marker.display_name;

  wrapper.appendChild(titleEl);
  wrapper.appendChild(metaEl);
  wrapper.appendChild(placeEl);
  return wrapper;
}

async function loadTripMap() {
  if (!appState.trip || !appState.trip.id) {
    appState.mapData = null;
    renderMapSection();
    return;
  }

  elements.refreshMapBtn.disabled = true;
  elements.refreshMapBtn.textContent = "Loading Map...";
  setInlineStatus(
    elements.mapStatus,
    `Geocoding stops and fetching route & weather for ${appState.trip.destination}...`
  );

  try {
    const mapResponse = await apiRequest(`/trips/${appState.trip.id}/map`, {
      method: "GET",
    });

    appState.backendOnline = true;
    updateBackendStatusPill();
    appState.mapData = mapResponse;
    renderMapSection();

    if (mapResponse.found) {
      setInlineStatus(elements.mapStatus, mapResponse.message, "success");
    } else {
      setInlineStatus(elements.mapStatus, mapResponse.message, "error");
    }
  } catch (error) {
    appState.mapData = null;
    renderMapSection();
    setInlineStatus(
      elements.mapStatus,
      `Could not load map data: ${error.message}`,
      "error"
    );
  } finally {
    elements.refreshMapBtn.disabled = !Boolean(appState.trip && appState.trip.id);
    elements.refreshMapBtn.textContent = "Refresh Map";
  }
}

function renderMapSection() {
  const hasSyncedTrip = Boolean(appState.trip && appState.trip.id);
  elements.refreshMapBtn.disabled = !hasSyncedTrip;

  if (!hasSyncedTrip) {
    elements.mapTelemetryBar.hidden = true;
    elements.mapForecastStrip.hidden = true;
    elements.mapCanvas.hidden = true;
    elements.mapStopsList.innerHTML = "";
    elements.mapEmptyState.hidden = false;
    elements.mapEmptyState.querySelector("p").textContent = appState.trip
      ? "Map & routing require a PostgreSQL-synced trip. Start FastAPI on port 8000 and create or generate a trip."
      : "Generate or create a trip above to plot destination pins, routes, and weather on the interactive map.";
    return;
  }

  const data = appState.mapData;
  if (!data) {
    elements.mapTelemetryBar.hidden = true;
    elements.mapForecastStrip.hidden = true;
    elements.mapCanvas.hidden = true;
    elements.mapStopsList.innerHTML = "";
    elements.mapEmptyState.hidden = false;
    elements.mapEmptyState.querySelector("p").textContent =
      "Click 'Refresh Map' to load pins, route distance, and destination weather.";
    return;
  }

  if (!data.found || !data.center) {
    elements.mapTelemetryBar.hidden = true;
    elements.mapForecastStrip.hidden = true;
    elements.mapCanvas.hidden = true;
    elements.mapStopsList.innerHTML = "";
    elements.mapEmptyState.hidden = false;
    elements.mapEmptyState.querySelector("p").textContent =
      data.message || "Destination coordinates could not be resolved.";
    return;
  }

  elements.mapTelemetryBar.hidden = false;

  elements.mapOriginDistance.textContent =
    data.origin_distance_km !== null && data.origin_distance_km !== undefined
      ? `${data.origin_distance_km.toLocaleString()} km`
      : "Not set";

  if (data.route) {
    const sourceTag = data.route.source === "osrm" ? "OSRM" : "Direct";
    elements.mapRouteDistance.textContent = `${data.route.total_distance_km} km (${sourceTag})`;
    elements.mapRouteDuration.textContent = formatDurationMinutes(
      data.route.estimated_duration_min
    );
  } else {
    elements.mapRouteDistance.textContent = "Single pin";
    elements.mapRouteDuration.textContent = "—";
  }

  if (data.weather && data.weather.temperature_c !== null) {
    elements.mapWeatherNow.textContent = `${data.weather.temperature_c}°C • ${data.weather.condition}`;
  } else {
    elements.mapWeatherNow.textContent = "Unavailable";
  }

  elements.mapForecastStrip.innerHTML = "";
  const forecastList = (data.weather && data.weather.forecast) || [];
  if (forecastList.length > 0) {
    elements.mapForecastStrip.hidden = false;
    forecastList.forEach((dayItem) => {
      const chip = document.createElement("div");
      chip.className = "forecast-chip";

      const left = document.createElement("span");
      const dateEl = document.createElement("span");
      dateEl.className = "forecast-date";
      dateEl.textContent = `${dayItem.date} `;

      const condEl = document.createElement("span");
      condEl.className = "forecast-cond";
      condEl.textContent = dayItem.condition;

      left.appendChild(dateEl);
      left.appendChild(condEl);

      const tempEl = document.createElement("span");
      tempEl.className = "forecast-temp";
      if (dayItem.temp_min_c !== null && dayItem.temp_max_c !== null) {
        tempEl.textContent = `${dayItem.temp_min_c}° / ${dayItem.temp_max_c}°C`;
      } else {
        tempEl.textContent = "—";
      }

      chip.appendChild(left);
      chip.appendChild(tempEl);
      elements.mapForecastStrip.appendChild(chip);
    });
  } else {
    elements.mapForecastStrip.hidden = true;
  }

  elements.mapEmptyState.hidden = true;
  elements.mapCanvas.hidden = false;

  const map = ensureLeafletMap(data.center.lat, data.center.lon);
  if (!map || !mapLayerGroup) {
    setInlineStatus(
      elements.mapStatus,
      "Leaflet map library failed to load. Check your internet connection and refresh.",
      "error"
    );
    return;
  }

  mapLayerGroup.clearLayers();
  leafletMarkersByStop.clear();
  elements.mapStopsList.innerHTML = "";

  const currencyCode = appState.trip ? appState.trip.currency : "USD";
  const boundsPoints = [];

  if (data.route && Array.isArray(data.route.coordinates) && data.route.coordinates.length >= 2) {
    window.L.polyline(data.route.coordinates, {
      color: "#0f766e",
      weight: 4,
      opacity: 0.85,
    }).addTo(mapLayerGroup);
  }

  (data.markers || []).forEach((markerData) => {
    const latLng = [markerData.lat, markerData.lon];
    boundsPoints.push(latLng);

    const pinIcon = window.L.divIcon({
      className: "",
      html: `<div class="nomad-map-pin">${Number(markerData.stop_number)}</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      popupAnchor: [0, -16],
    });

    const leafletMarker = window.L.marker(latLng, { icon: pinIcon })
      .bindPopup(buildMarkerPopupNode(markerData, currencyCode))
      .addTo(mapLayerGroup);

    leafletMarkersByStop.set(markerData.stop_number, leafletMarker);

    const chipBtn = document.createElement("button");
    chipBtn.type = "button";
    chipBtn.className = "map-stop-chip";
    chipBtn.setAttribute("data-stop-number", String(markerData.stop_number));

    const numBadge = document.createElement("span");
    numBadge.className = "stop-chip-num";
    numBadge.textContent = String(markerData.stop_number);

    const labelSpan = document.createElement("span");
    labelSpan.textContent = markerData.title;

    const daySpan = document.createElement("span");
    daySpan.className = "stop-chip-day";
    daySpan.textContent = `(Day ${markerData.day})`;

    chipBtn.appendChild(numBadge);
    chipBtn.appendChild(labelSpan);
    chipBtn.appendChild(daySpan);
    elements.mapStopsList.appendChild(chipBtn);
  });

  setTimeout(() => {
    if (!leafletMap) return;
    leafletMap.invalidateSize();

    if (boundsPoints.length >= 2) {
      leafletMap.fitBounds(boundsPoints, { padding: [45, 45], maxZoom: 14 });
    } else if (boundsPoints.length === 1) {
      leafletMap.setView(boundsPoints[0], 13);
    } else {
      leafletMap.setView([data.center.lat, data.center.lon], 12);
    }
  }, 60);
}

function handleMapStopChipClick(event) {
  const chip = event.target.closest("[data-stop-number]");
  if (!chip || !leafletMap) return;

  const stopNum = Number(chip.getAttribute("data-stop-number"));
  const targetMarker = leafletMarkersByStop.get(stopNum);
  if (!targetMarker) return;

  const latLng = targetMarker.getLatLng();
  leafletMap.setView(latLng, 15, { animate: true });
  targetMarker.openPopup();
}

// --------------------------------------------------------------------------
// 11. DOM RENDERING FUNCTIONS
// --------------------------------------------------------------------------

function renderRecommendations() {
  elements.discoverResults.innerHTML = "";
  if (appState.recommendations.length === 0) return;

  appState.recommendations.forEach((rec, index) => {
    const card = document.createElement("article");
    card.className = "recommendation-card";

    const topSection = document.createElement("div");

    const headerRow = document.createElement("div");
    headerRow.className = "rec-card-top";

    const title = document.createElement("h3");
    title.className = "rec-destination";
    title.textContent = rec.destination;

    const costBadge = document.createElement("span");
    costBadge.className = "rec-cost-badge";
    costBadge.textContent = `~${formatCurrency(
      rec.estimated_daily_cost,
      rec.requestedCurrency
    )}/day`;

    headerRow.appendChild(title);
    headerRow.appendChild(costBadge);

    const reason = document.createElement("p");
    reason.className = "rec-reason";
    reason.textContent = rec.match_reason;

    const season = document.createElement("p");
    season.className = "rec-season";
    season.textContent = `Typical climate: ${rec.best_season_weather}`;

    const highlightsList = document.createElement("ul");
    highlightsList.className = "rec-highlights";
    (rec.highlights || []).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      highlightsList.appendChild(li);
    });

    topSection.appendChild(headerRow);
    topSection.appendChild(reason);
    topSection.appendChild(season);
    topSection.appendChild(highlightsList);

    const chooseBtn = document.createElement("button");
    chooseBtn.type = "button";
    chooseBtn.className = "btn btn-secondary btn-sm";
    chooseBtn.textContent = "Use This Destination";
    chooseBtn.setAttribute("data-rec-index", String(index));

    card.appendChild(topSection);
    card.appendChild(chooseBtn);
    elements.discoverResults.appendChild(card);
  });
}

function renderAiAssistant() {
  if (!appState.trip) {
    elements.aiAssistantCard.hidden = true;
    return;
  }

  elements.aiAssistantCard.hidden = false;
  elements.aiTipsList.innerHTML = "";
  elements.aiSourceBadge.classList.remove("is-active", "is-fallback");

  if (appState.aiInsights) {
    elements.aiOverviewText.textContent = appState.aiInsights.overview;

    if (appState.aiInsights.aiSource === "NOMAD Engine") {
      elements.aiSourceBadge.textContent = `NOMAD Engine (${appState.aiInsights.modelUsed})`;
      elements.aiSourceBadge.classList.add("is-active");
    } else {
      elements.aiSourceBadge.textContent = "Starter Template (503 Fallback)";
      elements.aiSourceBadge.classList.add("is-fallback");
    }

    (appState.aiInsights.travelTips || []).forEach((tip) => {
      const li = document.createElement("li");
      li.textContent = tip;
      elements.aiTipsList.appendChild(li);
    });
  } else {
    elements.aiOverviewText.textContent =
      "Manual or saved workspace active. Describe any changes below and ask NOMAD AI to build or refine your schedule.";
    elements.aiSourceBadge.textContent = appState.trip.id
      ? "AI Assistant Ready"
      : "Offline Local Mode";
    if (appState.trip.id) {
      elements.aiSourceBadge.classList.add("is-active");
    }
  }

  elements.aiModifyBtn.disabled = !appState.trip.id;
}

function renderWorkspaceHeader() {
  const hasTrip = Boolean(appState.trip);

  elements.saveCompareBtn.disabled = !hasTrip;
  elements.exportJsonBtn.disabled = !hasTrip;
  elements.printTripBtn.disabled = !hasTrip;

  if (!hasTrip) {
    elements.workspaceSubtitle.textContent = appState.backendOnline
      ? "FastAPI + NOMAD AI ready. Create a trip above or open My Trips to load a saved plan."
      : "Create a trip above to unlock your itinerary and budget tracker.";
    elements.tripSummaryBadge.textContent = "No Active Trip";
    elements.tripSummaryBadge.classList.remove("is-active");
    return;
  }

  const { origin, destination, startDate, duration, travelStyle, id } = appState.trip;
  const routeLabel = origin ? `${origin} → ${destination}` : destination;
  const syncLabel = id && appState.backendOnline ? "Synced with PostgreSQL" : "Local Mode";

  elements.workspaceSubtitle.textContent =
    `${routeLabel} • Starts ${startDate} • Style: ${travelStyle} • ${syncLabel}`;
  elements.tripSummaryBadge.textContent = `${destination} (${duration}d)`;
  elements.tripSummaryBadge.classList.add("is-active");
}

function renderDayFilterBar() {
  elements.dayFilterBar.innerHTML = "";
  if (!appState.trip) return;

  const createPill = (label, value) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "day-pill";
    btn.setAttribute("role", "tab");
    btn.setAttribute("data-day-filter", String(value));

    const isActive = appState.selectedDayFilter === value;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
    btn.textContent = label;
    return btn;
  };

  elements.dayFilterBar.appendChild(createPill("All Days", "all"));

  for (let day = 1; day <= appState.trip.duration; day += 1) {
    elements.dayFilterBar.appendChild(createPill(`Day ${day}`, day));
  }
}

function renderItinerary() {
  elements.itineraryList.innerHTML = "";

  const visibleActivities =
    appState.selectedDayFilter === "all"
      ? appState.activities
      : appState.activities.filter((item) => item.day === appState.selectedDayFilter);

  if (visibleActivities.length === 0) {
    elements.itineraryEmpty.style.display = "block";
    elements.itineraryEmpty.querySelector("p").textContent =
      appState.selectedDayFilter === "all"
        ? "No activities scheduled yet. Generate a plan with AI or add your first activity above."
        : `No activities scheduled for Day ${appState.selectedDayFilter} yet.`;
    return;
  }

  elements.itineraryEmpty.style.display = "none";
  const currency = appState.trip ? appState.trip.currency : "USD";

  visibleActivities.forEach((item) => {
    const fullIndex = appState.activities.findIndex((a) => a.id === item.id);
    const canMoveUp =
      fullIndex > 0 && appState.activities[fullIndex - 1].day === item.day;
    const canMoveDown =
      fullIndex < appState.activities.length - 1 &&
      appState.activities[fullIndex + 1].day === item.day;

    const li = document.createElement("li");
    li.className = "itinerary-item";

    const mainDiv = document.createElement("div");
    mainDiv.className = "itinerary-main";

    const dayBadge = document.createElement("span");
    dayBadge.className = "itinerary-day-badge";
    dayBadge.textContent = `Day ${item.day}`;

    const infoDiv = document.createElement("div");

    const titleDiv = document.createElement("div");
    titleDiv.className = "itinerary-title";
    titleDiv.textContent = item.title;

    const metaDiv = document.createElement("div");
    metaDiv.className = "itinerary-meta";

    const timeTag = document.createElement("span");
    timeTag.className = "itinerary-time-tag";
    timeTag.textContent = item.timeSlot || "Flexible";

    const catText = document.createElement("span");
    catText.textContent = item.category;

    metaDiv.appendChild(timeTag);
    metaDiv.appendChild(catText);

    infoDiv.appendChild(titleDiv);
    infoDiv.appendChild(metaDiv);
    mainDiv.appendChild(dayBadge);
    mainDiv.appendChild(infoDiv);

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "itinerary-actions";

    const costSpan = document.createElement("span");
    costSpan.className = "itinerary-cost";
    costSpan.textContent = formatCurrency(item.cost, currency);

    const orderControls = document.createElement("div");
    orderControls.className = "itinerary-order-controls";

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "btn btn-icon";
    upBtn.textContent = "↑";
    upBtn.disabled = !canMoveUp;
    upBtn.setAttribute("aria-label", `Move ${item.title} up`);
    upBtn.setAttribute("data-move-id", item.id);
    upBtn.setAttribute("data-direction", "up");

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "btn btn-icon";
    downBtn.textContent = "↓";
    downBtn.disabled = !canMoveDown;
    downBtn.setAttribute("aria-label", `Move ${item.title} down`);
    downBtn.setAttribute("data-move-id", item.id);
    downBtn.setAttribute("data-direction", "down");

    orderControls.appendChild(upBtn);
    orderControls.appendChild(downBtn);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-danger";
    removeBtn.setAttribute("data-remove-id", item.id);
    removeBtn.textContent = "Remove";

    actionsDiv.appendChild(costSpan);
    actionsDiv.appendChild(orderControls);
    actionsDiv.appendChild(removeBtn);

    li.appendChild(mainDiv);
    li.appendChild(actionsDiv);
    elements.itineraryList.appendChild(li);
  });
}

function renderBudget() {
  if (!appState.trip) {
    elements.statTotalBudget.textContent = "—";
    elements.statEstimatedSpend.textContent = "—";
    elements.statRemainingBudget.textContent = "—";
    elements.statRemainingBudget.classList.remove("is-over-budget");

    elements.budgetUsageLabel.textContent = "0%";
    elements.budgetProgressbar.setAttribute("aria-valuenow", "0");
    elements.budgetProgressFill.style.width = "0%";
    elements.budgetProgressFill.classList.remove("is-warning", "is-danger");

    elements.catAccommodation.textContent = "0";
    elements.catTransport.textContent = "0";
    elements.catFood.textContent = "0";
    elements.catActivities.textContent = "0";

    elements.barAccommodation.style.width = "0%";
    elements.barTransport.style.width = "0%";
    elements.barFood.style.width = "0%";
    elements.barActivities.style.width = "0%";
    return;
  }

  const { budget, currency } = appState.trip;
  const { totals, estimatedSpend } = calculateBudgetTotals(appState.activities);
  const remaining = budget - estimatedSpend;

  elements.statTotalBudget.textContent = formatCurrency(budget, currency);
  elements.statEstimatedSpend.textContent = formatCurrency(estimatedSpend, currency);
  elements.statRemainingBudget.textContent = formatCurrency(remaining, currency);
  elements.statRemainingBudget.classList.toggle("is-over-budget", remaining < 0);

  const usagePercent = budget > 0 ? Math.round((estimatedSpend / budget) * 100) : 0;
  const clampedPercent = Math.min(usagePercent, 100);

  elements.budgetUsageLabel.textContent =
    usagePercent > 100 ? `${usagePercent}% (Over Budget)` : `${usagePercent}%`;
  elements.budgetProgressbar.setAttribute("aria-valuenow", String(clampedPercent));
  elements.budgetProgressFill.style.width = `${clampedPercent}%`;

  elements.budgetProgressFill.classList.toggle("is-danger", usagePercent > 100);
  elements.budgetProgressFill.classList.toggle(
    "is-warning",
    usagePercent >= 80 && usagePercent <= 100
  );

  const getShare = (amount) =>
    estimatedSpend > 0 ? Math.round((amount / estimatedSpend) * 100) : 0;

  elements.catAccommodation.textContent = formatCurrency(totals.accommodation, currency);
  elements.catTransport.textContent = formatCurrency(totals.transport, currency);
  elements.catFood.textContent = formatCurrency(totals.food, currency);
  elements.catActivities.textContent = formatCurrency(totals.activities, currency);

  elements.barAccommodation.style.width = `${getShare(totals.accommodation)}%`;
  elements.barTransport.style.width = `${getShare(totals.transport)}%`;
  elements.barFood.style.width = `${getShare(totals.food)}%`;
  elements.barActivities.style.width = `${getShare(totals.activities)}%`;
}

function renderComparisonTable() {
  elements.compareTableBody.innerHTML = "";
  const hasSaved = appState.savedTrips.length > 0;

  elements.clearCompareBtn.disabled = !hasSaved;
  elements.compareEmpty.style.display = hasSaved ? "none" : "block";
  elements.compareTableWrapper.hidden = !hasSaved;

  if (!hasSaved) return;

  appState.savedTrips.forEach((entry) => {
    const { trip, activities } = entry;
    const { estimatedSpend } = calculateBudgetTotals(activities);
    const avgPerDay = trip.duration > 0 ? estimatedSpend / trip.duration : 0;

    const tr = document.createElement("tr");

    const addCell = (text, className = "") => {
      const td = document.createElement("td");
      if (className) td.className = className;
      td.textContent = text;
      tr.appendChild(td);
    };

    addCell(trip.destination);
    addCell(`${trip.duration} ${trip.duration === 1 ? "day" : "days"}`);
    addCell(trip.travelStyle, "compare-style-cell");
    addCell(formatCurrency(trip.budget, trip.currency));
    addCell(formatCurrency(estimatedSpend, trip.currency));
    addCell(formatCurrency(avgPerDay, trip.currency));
    addCell(String(activities.length));

    const actionTd = document.createElement("td");

    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "btn btn-secondary btn-sm";
    loadBtn.textContent = "Load";
    loadBtn.setAttribute("data-load-trip-id", entry.id);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-danger";
    deleteBtn.textContent = "Remove";
    deleteBtn.setAttribute("data-delete-trip-id", entry.id);

    actionTd.appendChild(loadBtn);
    actionTd.appendChild(deleteBtn);
    tr.appendChild(actionTd);

    elements.compareTableBody.appendChild(tr);
  });
}

function renderAll() {
  renderWorkspaceHeader();
  renderAiAssistant();
  renderDayFilterBar();
  renderItinerary();
  renderBudget();
  renderComparisonTable();
  renderMapSection();
}

// --------------------------------------------------------------------------
// 11B. AUTHENTICATION & SESSION MANAGEMENT (PHASE 9)
// --------------------------------------------------------------------------
function loadAuthFromStorage() {
  try {
    const token = localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    const rawUser = localStorage.getItem(STORAGE_KEYS.AUTH_USER);
    if (token && rawUser) {
      appState.authToken = token;
      appState.user = JSON.parse(rawUser);
    }
  } catch {
    clearAuthSession(false);
  }
}

function saveAuthSession(token, user) {
  appState.authToken = token;
  appState.user = user;
  localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
  localStorage.setItem(STORAGE_KEYS.AUTH_USER, JSON.stringify(user));
  updateAuthUI();
}

function clearAuthSession(notify = true) {
  appState.authToken = null;
  appState.user = null;
  appState.dbTrips = [];
  localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
  updateAuthUI();
  if (notify) {
    showToast("Signed out. Guest trips are not synced to an account.", "info");
  }
}

function updateAuthUI() {
  const userBadge = document.getElementById("user-badge");
  const authNavBtn = document.getElementById("auth-nav-btn");
  if (!userBadge || !authNavBtn) return;

  if (appState.user) {
    userBadge.textContent = appState.user.name;
    userBadge.hidden = false;
    authNavBtn.textContent = "Sign Out";
    authNavBtn.classList.remove("btn-primary");
    authNavBtn.classList.add("btn-ghost");
  } else {
    userBadge.hidden = true;
    userBadge.textContent = "";
    authNavBtn.textContent = "Sign In";
    authNavBtn.classList.remove("btn-ghost");
    authNavBtn.classList.add("btn-primary");
  }
}

function setAuthModalMode(mode) {
  appState.authMode = mode;
  const isRegister = mode === "register";
  const titleEl = document.getElementById("auth-modal-title");
  const subtitleEl = document.getElementById("auth-modal-subtitle");
  const nameGroup = document.getElementById("auth-name-group");
  const submitBtn = document.getElementById("auth-submit-btn");
  const loginTab = document.getElementById("auth-tab-login");
  const registerTab = document.getElementById("auth-tab-register");
  const statusEl = document.getElementById("auth-status");

  if (titleEl) titleEl.textContent = isRegister ? "Create your NOMAD AI account" : "Sign in to NOMAD AI";
  if (subtitleEl) {
    subtitleEl.textContent = isRegister
      ? "Save private itineraries to your account and access them on any device."
      : "Sync your private itineraries across your PC and phone.";
  }
  if (nameGroup) nameGroup.hidden = !isRegister;
  if (submitBtn) submitBtn.textContent = isRegister ? "Create Account" : "Sign In";
  if (loginTab) loginTab.classList.toggle("is-active", !isRegister);
  if (registerTab) registerTab.classList.toggle("is-active", isRegister);
  if (statusEl) {
    statusEl.textContent = "";
    statusEl.className = "inline-status";
  }
}

function openAuthModal(mode = "login") {
  const modal = document.getElementById("auth-modal");
  if (!modal) return;
  setAuthModalMode(mode);
  modal.hidden = false;
  const firstInput = document.getElementById(mode === "register" ? "auth-name" : "auth-email");
  if (firstInput) firstInput.focus();
}

function closeAuthModal() {
  const modal = document.getElementById("auth-modal");
  if (modal) modal.hidden = true;
}

async function handleAuthFormSubmit(event) {
  event.preventDefault();
  const isRegister = appState.authMode === "register";
  const name = (document.getElementById("auth-name")?.value || "").trim();
  const email = (document.getElementById("auth-email")?.value || "").trim();
  const password = document.getElementById("auth-password")?.value || "";
  const statusEl = document.getElementById("auth-status");
  const submitBtn = document.getElementById("auth-submit-btn");

  if (isRegister && name.length < 2) {
    statusEl.textContent = "Please enter your name (at least 2 characters).";
    statusEl.className = "inline-status is-error";
    return;
  }
  if (!email || password.length < 8) {
    statusEl.textContent = "Please enter a valid email and a password of at least 8 characters.";
    statusEl.className = "inline-status is-error";
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = isRegister ? "Creating account..." : "Signing in...";
  statusEl.textContent = "";

  try {
    const endpoint = isRegister ? "/auth/register" : "/auth/login";
    const body = isRegister ? { name, email, password } : { email, password };
    const authData = await apiRequest(endpoint, {
      method: "POST",
      body: JSON.stringify(body),
    });

    saveAuthSession(authData.access_token, authData.user);

    if (appState.trip && appState.trip.id && !String(appState.trip.id).startsWith("local_")) {
      await apiRequest("/auth/claim-trips", {
        method: "POST",
        body: JSON.stringify({ trip_ids: [appState.trip.id] }),
      }).catch(() => null);
    }

    closeAuthModal();
    document.getElementById("auth-form")?.reset();
    showToast(`Welcome, ${authData.user.name}! Your trips are now private to your account.`, "success");
  } catch (error) {
    statusEl.textContent = error.message;
    statusEl.className = "inline-status is-error";
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = isRegister ? "Create Account" : "Sign In";
  }
}

async function verifyStoredSession() {
  if (!appState.authToken || !appState.backendOnline) return;
  try {
    const user = await apiRequest("/auth/me", { method: "GET" });
    saveAuthSession(appState.authToken, user);
  } catch {
    clearAuthSession(false);
  }
}

// --------------------------------------------------------------------------
// 12. INITIALIZATION
// --------------------------------------------------------------------------
async function initApp() {
  initTheme();
  loadStateFromStorage();
  loadAuthFromStorage();
  updateAuthUI();
  populateTripFormFromState();

  document.getElementById("auth-nav-btn")?.addEventListener("click", () => {
    if (appState.user) {
      clearAuthSession(true);
    } else {
      openAuthModal("login");
    }
  });
  document.getElementById("close-auth-btn")?.addEventListener("click", closeAuthModal);
  document.getElementById("auth-tab-login")?.addEventListener("click", () => setAuthModalMode("login"));
  document.getElementById("auth-tab-register")?.addEventListener("click", () => setAuthModalMode("register"));
  document.getElementById("auth-form")?.addEventListener("submit", handleAuthFormSubmit);
  document.getElementById("auth-modal")?.addEventListener("click", (event) => {
    if (event.target.id === "auth-modal") closeAuthModal();
  });
  document.addEventListener("keydown", (event) => {
    const authModal = document.getElementById("auth-modal");
    if (event.key === "Escape" && authModal && !authModal.hidden) {
      closeAuthModal();
    }
  });

  // Trip creation & quick-fill sample chips
  elements.promptChips.addEventListener("click", handlePromptChipClick);
  elements.aiGenerateBtn.addEventListener("click", handleAiGenerateTrip);
  elements.tripForm.addEventListener("submit", handleTripFormSubmit);

  // PostgreSQL Saved Trips Modal (Phase 7)
  elements.openTripsBtn.addEventListener("click", openTripsModal);
  elements.refreshTripsBtn.addEventListener("click", loadSavedTripsFromDb);
  elements.closeTripsBtn.addEventListener("click", closeTripsModal);
  elements.savedTripsList.addEventListener("click", handleSavedTripsListClick);
  elements.tripsModal.addEventListener("click", (event) => {
    if (event.target === elements.tripsModal) {
      closeTripsModal();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !elements.tripsModal.hidden) {
      closeTripsModal();
    }
  });

  // AI Destination Discovery & Conversational Itinerary Modification
  elements.discoverForm.addEventListener("submit", handleDiscoverSubmit);
  elements.discoverResults.addEventListener("click", handleRecommendationClick);
  elements.aiModifyForm.addEventListener("submit", handleAiModifySubmit);

  // Manual Itinerary & Workspace Controls
  elements.activityForm.addEventListener("submit", handleActivityFormSubmit);
  elements.itineraryList.addEventListener("click", handleItineraryListClick);
  elements.dayFilterBar.addEventListener("click", handleDayFilterClick);

  elements.saveCompareBtn.addEventListener("click", handleSaveForComparison);
  elements.exportJsonBtn.addEventListener("click", handleExportJson);
  elements.printTripBtn.addEventListener("click", handlePrintTrip);

  elements.compareTableBody.addEventListener("click", handleCompareTableClick);
  elements.clearCompareBtn.addEventListener("click", () => {
    appState.savedTrips = [];
    saveStateToStorage();
    renderComparisonTable();
    showToast("Cleared all saved comparison snapshots.", "info");
  });

  // Interactive Map Controls (Phase 6)
  elements.refreshMapBtn.addEventListener("click", loadTripMap);
  elements.mapStopsList.addEventListener("click", handleMapStopChipClick);

  elements.resetFormBtn.addEventListener("click", () => {
    showFormStatus("");
  });

  initWanderlustFeed();
  renderAll();

  await checkBackendHealth();
  await verifyStoredSession();
  renderWorkspaceHeader();

  if (appState.backendOnline && appState.trip && appState.trip.id) {
    await Promise.all([loadTripMap(), loadDestinationGuide(appState.trip.destination)]);
  }
}

initApp();



// --------------------------------------------------------------------------
// 13. DESTINATION GUIDE & PHOTO GALLERY (PHASE 10)
// --------------------------------------------------------------------------
function escapeGuideHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderDestinationGuide(guide) {
  const card = document.getElementById("destination-guide-card");
  if (!card || !guide) return;

  card.hidden = false;
  document.getElementById("dest-guide-title").textContent = guide.place_title || "Destination Overview";
  document.getElementById("dest-guide-tagline").textContent = guide.tagline || "";
  document.getElementById("dest-guide-summary").textContent = guide.summary || "";
  document.getElementById("dest-fact-season").textContent = guide.best_time_to_visit || "—";
  document.getElementById("dest-fact-currency").textContent = guide.local_currency || "—";
  document.getElementById("dest-fact-language").textContent = guide.primary_language || "—";
  document.getElementById("dest-fact-visa").textContent = guide.visa_entry_tip || "—";

  const badge = document.getElementById("dest-guide-badge");
  if (badge) {
    badge.textContent = guide.ai_source === "NOMAD Engine" ? "NOMAD Engine Place Guide" : "Place Guide";
  }

  const photosEl = document.getElementById("dest-guide-photos");
  const photos = Array.isArray(guide.photos) ? guide.photos : [];
  if (photosEl) {
    if (photos.length > 0) {
      photosEl.hidden = false;
      photosEl.innerHTML = photos
        .map(
          (photo) => `
          <figure class="dest-photo-card">
            <a href="${escapeGuideHtml(photo.full_url || photo.thumb_url)}" target="_blank" rel="noopener noreferrer" title="Open full photo">
              <img src="${escapeGuideHtml(photo.thumb_url)}" alt="${escapeGuideHtml(photo.caption)}" loading="lazy" onerror="this.closest('.dest-photo-card').style.display='none'" />
              <figcaption>${escapeGuideHtml(photo.caption)}</figcaption>
            </a>
          </figure>
        `
        )
        .join("");
    } else {
      photosEl.hidden = true;
      photosEl.innerHTML = "";
    }
  }

  const placesEl = document.getElementById("dest-guide-places");
  if (placesEl) {
    placesEl.innerHTML = (guide.must_visit_places || [])
      .map((place) => `<li>${escapeGuideHtml(place)}</li>`)
      .join("");
  }

  const etiquetteEl = document.getElementById("dest-guide-etiquette");
  if (etiquetteEl) {
    etiquetteEl.innerHTML = (guide.cultural_etiquette || [])
      .map((tip) => `<li>${escapeGuideHtml(tip)}</li>`)
      .join("");
  }
}

async function loadDestinationGuide(destination) {
  const cleaned = (destination || "").trim();
  const card = document.getElementById("destination-guide-card");
  const statusEl = document.getElementById("dest-guide-status");
  if (!cleaned || !card) return;

  if (
    appState.destinationGuide &&
    appState.destinationGuide._query === cleaned.toLowerCase()
  ) {
    renderDestinationGuide(appState.destinationGuide);
    return;
  }

  card.hidden = false;
  document.getElementById("dest-guide-title").textContent = `Exploring ${cleaned}...`;
  document.getElementById("dest-guide-tagline").textContent = "";
  document.getElementById("dest-guide-summary").textContent = "";
  document.getElementById("dest-guide-photos").innerHTML = "";
  if (statusEl) {
    statusEl.textContent = `Fetching place details and photos for ${cleaned}...`;
    statusEl.className = "inline-status";
  }

  try {
    const guide = await apiRequest(`/destinations/guide?destination=${encodeURIComponent(cleaned)}`, {
      method: "GET",
    });
    guide._query = cleaned.toLowerCase();
    appState.destinationGuide = guide;
    if (statusEl) statusEl.textContent = "";
    renderDestinationGuide(guide);
  } catch (error) {
    if (statusEl) {
      statusEl.textContent = `Could not load destination guide: ${error.message}`;
      statusEl.className = "inline-status is-error";
    }
  }
}

// --------------------------------------------------------------------------
// 14. AI-POWERED WANDERLUST POSTCARD FEED (DYNAMIC NOMAD Engine DISCOVERY)
// --------------------------------------------------------------------------
let currentWanderlustMood = "all";
let currentWanderlustItems = [];

function renderWanderlustSkeletons(count = 6) {
  const grid = document.getElementById("wanderlust-grid");
  if (!grid) return;
  grid.innerHTML = Array.from({ length: count })
    .map(() => `<div class="postcard-skeleton" aria-hidden="true"></div>`)
    .join("");
}

function renderWanderlustCards(escapes) {
  const grid = document.getElementById("wanderlust-grid");
  if (!grid) return;
  currentWanderlustItems = Array.isArray(escapes) ? escapes : [];

  if (currentWanderlustItems.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;"><p>Click <strong>Refresh AI Picks</strong> to load live NOMAD Engine destination recommendations.</p></div>`;
    return;
  }

  grid.innerHTML = currentWanderlustItems
    .map(
      (item, idx) => `
      <article class="postcard">
        <div class="postcard-media">
          <span class="postcard-region-pill">${escapeGuideHtml(item.region || "Featured")}</span>
          <span class="postcard-season-pill">Best: ${escapeGuideHtml(item.season || "Year-round")}</span>
          ${item.image ? `<img src="${escapeGuideHtml(item.image)}" alt="${escapeGuideHtml(item.destination)}" loading="lazy" onerror="this.style.display='none'" />` : ""}
        </div>
        <div class="postcard-body">
          <div class="postcard-title-row">
            <h3>${escapeGuideHtml(item.destination)}</h3>
            <span class="postcard-budget-tag">${escapeGuideHtml(item.budget_tag || "")}</span>
          </div>
          <p class="postcard-hook">${escapeGuideHtml(item.hook || "")}</p>
          <div class="postcard-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-explore-dest="${escapeGuideHtml(item.destination)}">Explore Guide</button>
            <button type="button" class="btn btn-primary btn-sm" data-plan-idx="${idx}">Plan Trip</button>
          </div>
        </div>
      </article>
    `
    )
    .join("");
}

async function loadFeaturedEscapes(mood = "all", forceRefresh = false) {
  currentWanderlustMood = mood;
  const refreshBtn = document.getElementById("refresh-escapes-btn");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = "Curating AI Picks...";
  }
  renderWanderlustSkeletons(6);

  try {
    const query = `/destinations/featured?mood=${encodeURIComponent(mood)}&refresh=${forceRefresh ? "true" : "false"}`;
    const data = await apiRequest(query, { method: "GET" });
    appState.backendOnline = true;
    updateBackendStatusPill();
    renderWanderlustCards(data.escapes || []);
    if (forceRefresh) showToast("Generated fresh AI travel escapes!", "success");
  } catch {
    renderWanderlustCards([]);
  } finally {
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.textContent = "Refresh AI Picks";
    }
  }
}

function initWanderlustFeed() {
  const filtersEl = document.getElementById("wanderlust-filters");
  const gridEl = document.getElementById("wanderlust-grid");
  const refreshBtn = document.getElementById("refresh-escapes-btn");
  if (!gridEl) return;

  loadFeaturedEscapes("all", false);

  filtersEl?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-mood]");
    if (!btn) return;
    filtersEl.querySelectorAll(".mood-pill").forEach((pill) => pill.classList.remove("is-active"));
    btn.classList.add("is-active");
    loadFeaturedEscapes(btn.dataset.mood || "all", false);
  });

  refreshBtn?.addEventListener("click", () => {
    loadFeaturedEscapes(currentWanderlustMood, true);
  });

  gridEl.addEventListener("click", async (event) => {
    const exploreBtn = event.target.closest("[data-explore-dest]");
    if (exploreBtn) {
      const dest = exploreBtn.dataset.exploreDest;
      document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" });
      await loadDestinationGuide(dest);
      return;
    }

    const planBtn = event.target.closest("[data-plan-idx]");
    if (planBtn) {
      const item = currentWanderlustItems[Number(planBtn.dataset.planIdx)];
      if (!item) return;
      if (elements.origin && item.origin) elements.origin.value = item.origin;
      if (elements.destination) elements.destination.value = item.destination;
      if (elements.duration && item.days) elements.duration.value = String(item.days);
      if (elements.budget && item.budget) elements.budget.value = String(item.budget);
      if (elements.currency && item.currency) elements.currency.value = item.currency;
      if (elements.travelStyle && item.style) elements.travelStyle.value = item.style;
      if (elements.tripPrompt && item.prompt) elements.tripPrompt.value = item.prompt;
      showFormStatus(`Loaded ${item.destination} into the Trip Architect — click "Generate with AI"!`, "success");
      document.getElementById("planner")?.scrollIntoView({ behavior: "smooth" });
    }
  });
}

// --------------------------------------------------------------------------
// 15. PHASE 13: PHOTO LIGHTBOX, SCROLL-SPY & MICRO-INTERACTIONS
// --------------------------------------------------------------------------
(function initPhase13Polish() {
  // A. In-App Destination Photo Lightbox
  const lightbox = document.getElementById("photo-lightbox");
  const lbImg = document.getElementById("lightbox-img");
  const lbCaption = document.getElementById("lightbox-caption");
  const lbCounter = document.getElementById("lightbox-counter");
  const lbOrigLink = document.getElementById("lightbox-original-link");
  const lbCloseBtn = document.getElementById("lightbox-close-btn");
  const lbPrevBtn = document.getElementById("lightbox-prev-btn");
  const lbNextBtn = document.getElementById("lightbox-next-btn");
  const photosGrid = document.getElementById("dest-guide-photos");

  let lbPhotos = [];
  let lbIndex = 0;

  function showLightboxAt(index) {
    if (!lightbox || !lbPhotos.length) return;
    lbIndex = (index + lbPhotos.length) % lbPhotos.length;
    const item = lbPhotos[lbIndex];
    if (lbImg) {
      lbImg.src = item.full_url || item.thumb_url;
      lbImg.alt = item.caption || "Destination photo";
    }
    if (lbCaption) lbCaption.textContent = item.caption || "";
    if (lbCounter) lbCounter.textContent = `${lbIndex + 1} / ${lbPhotos.length}`;
    if (lbOrigLink) lbOrigLink.href = item.full_url || item.thumb_url || "#";
    lightbox.hidden = false;
  }

  function closeLightbox() {
    if (lightbox) lightbox.hidden = true;
  }

  photosGrid?.addEventListener("click", (event) => {
    const anchor = event.target.closest(".dest-photo-card a");
    if (!anchor) return;
    const guides = appState?.destinationGuide?.photos;
    if (!Array.isArray(guides) || !guides.length) return;

    event.preventDefault();
    lbPhotos = guides;
    const allCards = Array.from(photosGrid.querySelectorAll(".dest-photo-card a"));
    const clickedIdx = Math.max(0, allCards.indexOf(anchor));
    showLightboxAt(clickedIdx);
  });

  lbPrevBtn?.addEventListener("click", () => showLightboxAt(lbIndex - 1));
  lbNextBtn?.addEventListener("click", () => showLightboxAt(lbIndex + 1));
  lbCloseBtn?.addEventListener("click", closeLightbox);
  lightbox?.addEventListener("click", (event) => {
    if (event.target === lightbox) closeLightbox();
  });

  document.addEventListener("keydown", (event) => {
    if (!lightbox || lightbox.hidden) return;
    if (event.key === "Escape") closeLightbox();
    if (event.key === "ArrowLeft") showLightboxAt(lbIndex - 1);
    if (event.key === "ArrowRight") showLightboxAt(lbIndex + 1);
  });

  // B. Active Scroll-Spy for Desktop Nav & Mobile Floating Dock
  const sectionIds = [
    "wanderlust-section",
    "planner",
    "discover-section",
    "workspace",
    "compare-section",
    "map-section",
  ];
  const navLinks = Array.from(
    document.querySelectorAll(".main-nav .nav-link, .mobile-bottom-nav .mobile-nav-item")
  );

  function setActiveNavHash(hash) {
    navLinks.forEach((link) => {
      const href = link.getAttribute("href");
      const matches =
        href === hash ||
        (hash === "#compare-section" && href === "#workspace");
      link.classList.toggle("is-active", Boolean(matches));
    });
  }

  if ("IntersectionObserver" in window) {
    const spyObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target?.id) {
          setActiveNavHash(`#${visible.target.id}`);
        }
      },
      { rootMargin: "-25% 0px -55% 0px", threshold: [0.1, 0.35] }
    );
    sectionIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) spyObserver.observe(el);
    });

    // Subtle Scroll-Reveal for Cards
    const revealObserver = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            obs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );
    document.querySelectorAll(".card, .hero-mini-card").forEach((el) => {
      el.classList.add("reveal-ready");
      revealObserver.observe(el);
    });
  }

  // C. Floating Back-to-Top Button
  const topBtn = document.getElementById("back-to-top-btn");
  if (topBtn) {
    window.addEventListener(
      "scroll",
      () => {
        topBtn.hidden = window.scrollY < 520;
      },
      { passive: true }
    );
    topBtn.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  // D. Color-Code Itinerary Items by Category Automatically
  const itineraryList = document.getElementById("itinerary-list");
  if (itineraryList && "MutationObserver" in window) {
    const tagCategories = () => {
      itineraryList.querySelectorAll(".itinerary-item").forEach((li) => {
        const txt = li.textContent.toLowerCase();
        if (txt.includes("accommodation")) li.dataset.cat = "accommodation";
        else if (txt.includes("transport")) li.dataset.cat = "transport";
        else if (txt.includes("food")) li.dataset.cat = "food";
        else li.dataset.cat = "activities";
      });
    };
    tagCategories();
    new MutationObserver(tagCategories).observe(itineraryList, { childList: true });
  }
})();

// --------------------------------------------------------------------------
// 16. PHASE 14: SIMULATED BOOKING HUB & DIGITAL E-TICKET WALLET
// --------------------------------------------------------------------------
(function initBookingHub() {
  const tabsEl = document.getElementById("booking-tabs");
  const searchForm = document.getElementById("booking-search-form");
  const resultsGrid = document.getElementById("booking-results-grid");
  const walletGrid = document.getElementById("booking-wallet-grid");
  const walletEmpty = document.getElementById("booking-wallet-empty");
  const syncTripBtn = document.getElementById("book-sync-trip-btn");
  const refreshWalletBtn = document.getElementById("refresh-wallet-btn");

  const checkoutModal = document.getElementById("booking-checkout-modal");
  const checkoutForm = document.getElementById("booking-checkout-form");
  const closeCheckoutBtn = document.getElementById("close-checkout-btn");

  if (!searchForm || !resultsGrid) return;

  let activeBookingType = "flight";
  let lastSearchOptions = [];
  let selectedOption = null;
  let savedTickets = [];

  function syncBookingInputsFromPlanner() {
    const trip = appState?.trip;
    const origEl = document.getElementById("book-origin");
    const destEl = document.getElementById("book-destination");
    const dateEl = document.getElementById("book-date");
    const currEl = document.getElementById("book-currency");

    if (origEl) origEl.value = trip?.origin || elements?.origin?.value || "New Delhi";
    if (destEl) destEl.value = trip?.destination || elements?.destination?.value || "Nepal";
    if (dateEl) dateEl.value = trip?.startDate || elements?.startDate?.value || new Date().toISOString().slice(0, 10);
    if (currEl) currEl.value = trip?.currency || elements?.currency?.value || "USD";
  }

  function renderBookingOptions(options, currency) {
    lastSearchOptions = Array.isArray(options) ? options : [];
    if (!lastSearchOptions.length) {
      resultsGrid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;"><p>No options returned. Enter a destination above and click <strong>Search AI Options</strong>.</p></div>`;
      return;
    }

    resultsGrid.innerHTML = lastSearchOptions
      .map(
        (opt, idx) => `
        <article class="booking-option-card">
          <div>
            <div class="booking-opt-top">
              <span class="booking-provider">${escapeGuideHtml(opt.provider)}</span>
              <span class="booking-opt-badge">${escapeGuideHtml(opt.badge || "Available")}</span>
            </div>
            <h4>${escapeGuideHtml(opt.title)}</h4>
            <p class="booking-opt-time">${escapeGuideHtml(opt.time_window || "")}</p>
            <p class="booking-opt-sub">${escapeGuideHtml(opt.subtitle || "")}</p>
            <p class="booking-opt-sub"><strong>Class / Room:</strong> ${escapeGuideHtml(opt.cabin_or_room || "")}</p>
            <div class="booking-perks">
              ${(opt.highlights || [])
                .map((h) => `<span class="booking-perk-pill">${escapeGuideHtml(h)}</span>`)
                .join("")}
            </div>
          </div>
          <div class="booking-opt-footer">
            <span class="booking-price-tag">${escapeGuideHtml(currency)} ${Number(opt.price || 0).toLocaleString()}</span>
            <div class="booking-opt-btns">
              <a href="${escapeGuideHtml(opt.external_url || "#")}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" title="Compare on live travel site">Live ↗</a>
              <button type="button" class="btn btn-primary btn-sm" data-book-idx="${idx}">Instant Book</button>
            </div>
          </div>
        </article>
      `
      )
      .join("");
  }

  async function runBookingSearch(event) {
    if (event) event.preventDefault();
    const origin = (document.getElementById("book-origin")?.value || "New Delhi").trim();
    const destination = (document.getElementById("book-destination")?.value || "").trim();
    const travelDate = document.getElementById("book-date")?.value || new Date().toISOString().slice(0, 10);
    const guests = Number(document.getElementById("book-guests")?.value || 1);
    const currency = document.getElementById("book-currency")?.value || "USD";
    const statusEl = document.getElementById("booking-search-status");
    const searchBtn = document.getElementById("book-search-btn");

    if (!destination) {
      if (statusEl) {
        statusEl.textContent = "Enter a destination city first.";
        statusEl.className = "inline-status is-error";
      }
      return;
    }

    if (searchBtn) {
      searchBtn.disabled = true;
      searchBtn.textContent = "Searching AI...";
    }
    if (statusEl) {
      statusEl.textContent = `Finding ${activeBookingType} options for ${destination}...`;
      statusEl.className = "inline-status";
    }
    resultsGrid.innerHTML = Array.from({ length: 4 })
      .map(() => `<div class="postcard-skeleton" style="height: 250px;" aria-hidden="true"></div>`)
      .join("");

    try {
      const params = new URLSearchParams({
        booking_type: activeBookingType,
        origin,
        destination,
        travel_date: travelDate,
        guests: String(guests),
        budget: String(appState?.trip?.budget || 1200),
        currency,
        travel_style: appState?.trip?.travelStyle || "balanced",
      });
      const data = await apiRequest(`/bookings/search?${params.toString()}`, { method: "GET" });
      renderBookingOptions(data.options || [], data.currency || currency);
      if (statusEl) {
        statusEl.textContent = `Showing ${(data.options || []).length} simulated ${activeBookingType} options.`;
        statusEl.className = "inline-status is-success";
      }
    } catch (error) {
      resultsGrid.innerHTML = "";
      if (statusEl) {
        statusEl.textContent = `Search failed: ${error.message}`;
        statusEl.className = "inline-status is-error";
      }
    } finally {
      if (searchBtn) {
        searchBtn.disabled = false;
        searchBtn.textContent = "Search AI Options";
      }
    }
  }

  function openCheckoutForOption(idx) {
    const opt = lastSearchOptions[idx];
    if (!opt || !checkoutModal) return;

    const currency = document.getElementById("book-currency")?.value || "USD";
    const origin = (document.getElementById("book-origin")?.value || "").trim();
    const destination = (document.getElementById("book-destination")?.value || "").trim();
    const travelDate = document.getElementById("book-date")?.value || new Date().toISOString().slice(0, 10);
    const guests = Number(document.getElementById("book-guests")?.value || 1);

    selectedOption = {
      ...opt,
      booking_type: activeBookingType,
      origin,
      destination,
      travel_date: travelDate,
      guests,
      currency,
    };

    document.getElementById("checkout-summary-subtitle").textContent = `${opt.provider} · ${travelDate} · ${guests} Traveler(s)`;
    document.getElementById("checkout-preview-box").innerHTML = `
      <strong>${escapeGuideHtml(opt.title)}</strong><br />
      <span>${escapeGuideHtml(opt.time_window || "")} · ${escapeGuideHtml(opt.subtitle || "")}</span><br />
      <strong>Total Sandbox Fare: ${escapeGuideHtml(currency)} ${Number(opt.price || 0).toLocaleString()}</strong>
    `;

    const passengerInput = document.getElementById("checkout-passenger");
    if (passengerInput && !passengerInput.value) {
      passengerInput.value = appState?.user?.name || "Shubham Singh";
    }
    const seatInput = document.getElementById("checkout-seat");
    if (seatInput) seatInput.value = opt.cabin_or_room || "Standard";

    const st = document.getElementById("checkout-status");
    if (st) st.textContent = "";
    checkoutModal.hidden = false;
  }

  function renderWalletTickets(tickets) {
    savedTickets = Array.isArray(tickets) ? tickets : [];
    if (!walletGrid || !walletEmpty) return;

    if (!savedTickets.length) {
      walletEmpty.hidden = false;
      walletGrid.innerHTML = "";
      return;
    }

    walletEmpty.hidden = true;
    const typeLabels = {
      flight: "✈ BOARDING PASS",
      train: "🚆 RAIL E-TICKET",
      hotel: "🏨 HOTEL VOUCHER",
      experience: "🎟 EXPERIENCE PASS",
    };

    walletGrid.innerHTML = savedTickets
      .map(
        (t, idx) => `
        <article class="eticket-card">
          <div class="eticket-stub-top">
            <strong>${typeLabels[t.booking_type] || "🎟 RESERVATION"}</strong>
            <span class="eticket-pnr">PNR: ${escapeGuideHtml(t.pnr_code)}</span>
          </div>
          <div class="eticket-body">
            <h4>${escapeGuideHtml(t.title)}</h4>
            <p class="eticket-meta">${escapeGuideHtml(t.provider)} · ${escapeGuideHtml(t.travel_date)}</p>
            <div class="eticket-grid-info">
              <div><strong>Traveler:</strong><br />${escapeGuideHtml(t.passenger_name)} (${t.guests})</div>
              <div><strong>Class / Room:</strong><br />${escapeGuideHtml(t.cabin_or_room)}</div>
              <div><strong>Schedule:</strong><br />${escapeGuideHtml(t.time_window || "Confirmed")}</div>
              <div><strong>Paid (Sandbox):</strong><br />${escapeGuideHtml(t.currency)} ${Number(t.price || 0).toLocaleString()}</div>
            </div>
            <div class="eticket-barcode" aria-hidden="true"></div>
            <div class="eticket-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-sync-ticket-idx="${idx}">
                + Add to Trip Budget
              </button>
              <button type="button" class="btn btn-ghost btn-sm" data-cancel-ticket-id="${escapeGuideHtml(t.id)}">
                Cancel
              </button>
            </div>
          </div>
        </article>
      `
      )
      .join("");
  }

  async function loadBookingWallet() {
    try {
      const tripParam = appState?.trip?.id ? `?trip_id=${encodeURIComponent(appState.trip.id)}` : "";
      const data = await apiRequest(`/bookings${tripParam}`, { method: "GET" });
      renderWalletTickets(data.bookings || []);
    } catch {
      renderWalletTickets([]);
    }
  }

  // Event Listeners
  tabsEl?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-btype]");
    if (!tab) return;
    tabsEl.querySelectorAll(".booking-tab").forEach((t) => t.classList.remove("is-active"));
    tab.classList.add("is-active");
    activeBookingType = tab.dataset.btype || "flight";
    runBookingSearch();
  });

  searchForm.addEventListener("submit", runBookingSearch);

  syncTripBtn?.addEventListener("click", () => {
    syncBookingInputsFromPlanner();
    runBookingSearch();
  });

  resultsGrid.addEventListener("click", (event) => {
    const bookBtn = event.target.closest("[data-book-idx]");
    if (!bookBtn) return;
    openCheckoutForOption(Number(bookBtn.dataset.bookIdx));
  });

  closeCheckoutBtn?.addEventListener("click", () => {
    if (checkoutModal) checkoutModal.hidden = true;
  });

  checkoutModal?.addEventListener("click", (event) => {
    if (event.target === checkoutModal) checkoutModal.hidden = true;
  });

  checkoutForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selectedOption) return;

    const confirmBtn = document.getElementById("confirm-booking-btn");
    const statusEl = document.getElementById("checkout-status");
    const passengerName = (document.getElementById("checkout-passenger")?.value || "Guest Traveler").trim();
    const cabinOrRoom = (document.getElementById("checkout-seat")?.value || selectedOption.cabin_or_room || "Standard").trim();

    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Processing Sandbox Payment...";
    }
    if (statusEl) {
      statusEl.textContent = "Authorizing demo payment & generating PNR...";
      statusEl.className = "inline-status";
    }

    try {
      const payload = {
        trip_id: appState?.trip?.id || null,
        booking_type: selectedOption.booking_type,
        provider: selectedOption.provider,
        title: selectedOption.title,
        subtitle: selectedOption.subtitle || "",
        origin: selectedOption.origin || "",
        destination: selectedOption.destination,
        travel_date: selectedOption.travel_date,
        time_window: selectedOption.time_window || "",
        guests: selectedOption.guests || 1,
        passenger_name: passengerName,
        cabin_or_room: cabinOrRoom,
        price: Number(selectedOption.price || 0),
        currency: selectedOption.currency || "USD",
      };

      const res = await apiRequest("/bookings/confirm", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (checkoutModal) checkoutModal.hidden = true;
      showToast(`Confirmed! PNR ${res.booking.pnr_code} added to your E-Ticket Wallet.`, "success");
      await loadBookingWallet();
    } catch (error) {
      if (statusEl) {
        statusEl.textContent = `Booking failed: ${error.message}`;
        statusEl.className = "inline-status is-error";
      }
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Issue Simulated E-Ticket";
      }
    }
  });

  walletGrid?.addEventListener("click", async (event) => {
    const cancelBtn = event.target.closest("[data-cancel-ticket-id]");
    if (cancelBtn) {
      const id = cancelBtn.dataset.cancelTicketId;
      try {
        await apiRequest(`/bookings/${encodeURIComponent(id)}`, { method: "DELETE" });
        showToast("Reservation cancelled and removed from wallet.", "success");
        await loadBookingWallet();
      } catch (error) {
        showToast(`Could not cancel: ${error.message}`, "error");
      }
      return;
    }

    const syncBtn = event.target.closest("[data-sync-ticket-idx]");
    if (syncBtn) {
      const ticket = savedTickets[Number(syncBtn.dataset.syncTicketIdx)];
      if (!ticket) return;
      if (!appState?.trip) {
        showToast("Create or generate a trip in the Trip Architect first to sync expenses.", "error");
        return;
      }

      const catMap = {
        flight: "transport",
        train: "transport",
        hotel: "accommodation",
        experience: "activities",
      };

      if (elements?.activityDay) elements.activityDay.value = "1";
      if (elements?.activityTime) elements.activityTime.value = "Flexible";
      if (elements?.activityTitle) elements.activityTitle.value = `[Booked · ${ticket.pnr_code}] ${ticket.title}`;
      if (elements?.activityCategory) elements.activityCategory.value = catMap[ticket.booking_type] || "activities";
      if (elements?.activityCost) elements.activityCost.value = String(ticket.price || 0);

      document.getElementById("activity-form")?.requestSubmit();
      showToast(`Added ${ticket.title} to your active trip itinerary & budget!`, "success");
    }
  });

  refreshWalletBtn?.addEventListener("click", loadBookingWallet);

  // Initialize inputs & load existing wallet tickets on page start
  syncBookingInputsFromPlanner();
  loadBookingWallet();
})();

// SMART HISTORY & SEASON AWARE RECOMMENDATION ENGINE
(function initSmartMatchmaker() {
  const form = document.getElementById("smart-match-form");
  const grid = document.getElementById("smart-match-grid");
  if (!form || !grid) return;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let currentPicks = [];

  function renderPicks(picks) {
    currentPicks = Array.isArray(picks) ? picks : [];
    if (!currentPicks.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>Click <strong>Find Best Matches</strong> to get seasonally scored destinations.</p></div>`;
      return;
    }
    grid.innerHTML = currentPicks.map((p, idx) => `
      <article class="booking-option-card">
        <div>
          <div class="booking-opt-top">
            <span class="booking-provider">${esc(p.region || "Curated")}</span>
            <span class="smart-score-pill">${esc(p.match_score)}% Match</span>
          </div>
          <h4>${esc(p.destination)}</h4>
          <p class="booking-opt-time">${esc(p.transit_estimate || "")}</p>
          <p class="booking-opt-sub">${esc(p.season_fit || "")}</p>
          <ul class="smart-reasons-list">
            ${(p.why_it_fits || []).map((r) => `<li>${esc(r)}</li>`).join("")}
          </ul>
          <div class="booking-perks">
            ${(p.top_experiences || []).map((ex) => `<span class="booking-perk-pill">${esc(ex)}</span>`).join("")}
          </div>
        </div>
        <div class="booking-opt-footer">
          <span class="booking-price-tag">~${esc(p.currency)} ${Number(p.estimated_budget || 0).toLocaleString()} / ${p.days}d</span>
          <div class="booking-opt-btns">
            <button type="button" class="btn btn-ghost btn-sm" data-similar-idx="${idx}">More Like This</button>
            <button type="button" class="btn btn-secondary btn-sm" data-smart-guide="${esc(p.destination)}">Guide</button>
            <button type="button" class="btn btn-primary btn-sm" data-smart-plan="${idx}">Plan</button>
          </div>
        </div>
      </article>`).join("");
  }

  async function runSmartMatch(referencePlace = "") {
    const btn = document.getElementById("smart-match-btn");
    const statusEl = document.getElementById("smart-match-status");
    const badgeEl = document.getElementById("smart-history-badge");
    if (btn) { btn.disabled = true; btn.textContent = "Scoring Matches..."; }
    if (statusEl) {
      statusEl.textContent = referencePlace ? `Finding places similar to ${referencePlace}...` : "Analyzing season, budget, and travel history...";
      statusEl.className = "inline-status";
    }
    grid.innerHTML = Array.from({ length: 4 }).map(() => `<div class="postcard-skeleton" style="height:280px;"></div>`).join("");

    try {
      const data = await apiRequest("/destinations/smart-match", {
        method: "POST",
        body: JSON.stringify({
          origin: (document.getElementById("smart-origin")?.value || "New Delhi").trim(),
          travel_month: document.getElementById("smart-month")?.value || "Flexible",
          budget: Number(document.getElementById("smart-budget")?.value || 1000),
          days: Number(document.getElementById("smart-days")?.value || 5),
          currency: document.getElementById("smart-currency")?.value || "USD",
          travel_style: document.getElementById("smart-style")?.value || "balanced",
          interests: (document.getElementById("smart-interests")?.value || "").trim(),
          reference_place: referencePlace,
          exclude_saved: Boolean(document.getElementById("smart-exclude-saved")?.checked),
        }),
      });
      renderPicks(data.recommendations || []);
      if (badgeEl && data.excluded_count > 0) {
        badgeEl.textContent = `Filtered ${data.excluded_count} Saved Trip(s)`;
      }
      if (statusEl) {
        statusEl.textContent = referencePlace ? `Showing matches inspired by ${referencePlace}.` : "Ranked by seasonal fit & budget compatibility.";
        statusEl.className = "inline-status is-success";
      }
    } catch (err) {
      grid.innerHTML = "";
      if (statusEl) { statusEl.textContent = err.message; statusEl.className = "inline-status is-error"; }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Find Best Matches"; }
    }
  }

  form.addEventListener("submit", (e) => { e.preventDefault(); runSmartMatch(""); });
  grid.addEventListener("click", async (e) => {
    const simBtn = e.target.closest("[data-similar-idx]");
    if (simBtn) {
      const item = currentPicks[Number(simBtn.dataset.similarIdx)];
      if (item) runSmartMatch(item.destination);
      return;
    }
    const guideBtn = e.target.closest("[data-smart-guide]");
    if (guideBtn && typeof loadDestinationGuide === "function") {
      document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" });
      await loadDestinationGuide(guideBtn.dataset.smartGuide);
      return;
    }
    const planBtn = e.target.closest("[data-smart-plan]");
    if (planBtn) {
      const item = currentPicks[Number(planBtn.dataset.smartPlan)];
      if (!item) return;
      if (elements?.origin) elements.origin.value = document.getElementById("smart-origin")?.value || "New Delhi";
      if (elements?.destination) elements.destination.value = item.destination;
      if (elements?.duration) elements.duration.value = String(item.days || 5);
      if (elements?.budget) elements.budget.value = String(item.estimated_budget || 1000);
      if (elements?.currency) elements.currency.value = item.currency || "USD";
      if (elements?.travelStyle) elements.travelStyle.value = item.style || "balanced";
      if (elements?.tripPrompt) elements.tripPrompt.value = item.itinerary_prompt || "";
      document.getElementById("planner")?.scrollIntoView({ behavior: "smooth" });
    }
  });

  renderPicks([]);
})();

// --------------------------------------------------------------------------
// INTERACTIVE MAP STUDIO (NUMBERED PINS, ROUTE TOUR, TILE THEMES & PIN DROP)
// --------------------------------------------------------------------------
(function initInteractiveMapStudio() {
  const mapSection = document.getElementById("map-section");
  const oldCanvas = mapSection?.querySelector(".leaflet-map-canvas");
  if (!mapSection || !oldCanvas || typeof L === "undefined") return;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // Replace canvas with clean node so Leaflet attaches cleanly without duplicate container errors
  const canvas = oldCanvas.cloneNode(false);
  if (!canvas.id) canvas.id = "nomad-map-studio-canvas";
  oldCanvas.replaceWith(canvas);

  // Build Map Studio Toolbar & Stop Cards Strip around canvas
  const toolbar = document.createElement("div");
  toolbar.className = "map-studio-toolbar";
  toolbar.innerHTML = `
    <div id="studio-day-filters" class="map-studio-days">
      <button type="button" class="day-filter-btn is-active" data-sday="all">All Days</button>
    </div>
    <div class="map-studio-controls">
      <select id="studio-tile-select" aria-label="Map style">
        <option value="voyager">Street Map</option>
        <option value="satellite">Satellite View</option>
        <option value="dark">Midnight Dark</option>
        <option value="topo">Terrain / Topo</option>
      </select>
      <button type="button" id="studio-play-btn" class="btn btn-primary btn-sm">&#9654; Play Route</button>
      <button type="button" id="studio-fit-btn" class="btn btn-secondary btn-sm">Fit Route</button>
      <a id="studio-gmaps-link" href="https://www.google.com/maps" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Google Maps &nearr;</a>
    </div>
  `;

  const pinForm = document.createElement("form");
  pinForm.className = "map-pin-search-row";
  pinForm.innerHTML = `
    <input type="text" id="studio-pin-input" placeholder="Drop a custom pin on map (e.g., Boudhanath Stupa, Cafe, Hotel)..." />
    <button type="submit" id="studio-pin-btn" class="btn btn-secondary btn-sm">+ Drop Pin</button>
  `;

  const stopsStrip = document.createElement("div");
  stopsStrip.id = "studio-stops-strip";
  stopsStrip.className = "map-stops-strip";

  canvas.parentNode.insertBefore(toolbar, canvas);
  canvas.parentNode.insertBefore(pinForm, canvas);
  canvas.parentNode.insertBefore(stopsStrip, canvas.nextSibling);

  const tiles = {
    voyager: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }),
    dark: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
      className: "nomad-dark-map-tiles",
    }),
    satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Tiles &copy; Esri",
      maxZoom: 18,
    }),
    topo: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap &copy; OpenTopoMap",
      maxZoom: 17,
    }),
  };

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  let activeTileKey = isDark ? "dark" : "voyager";
  document.getElementById("studio-tile-select").value = activeTileKey;

  const map = L.map(canvas, { zoomControl: true }).setView([27.7172, 85.324], 6);
  tiles[activeTileKey].addTo(map);
  setTimeout(() => map.invalidateSize(), 250);
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => map.invalidateSize()).observe(canvas);
  }

  const routeLayer = L.layerGroup().addTo(map);
  const customPinsLayer = L.layerGroup().addTo(map);

  let latestMapData = null;
  let activeDayFilter = "all";
  let renderedMarkers = [];
  let tourTimer = null;

  const catColors = {
    origin: "#334155",
    destination: "#7c3aed",
    activities: "#0d5c54",
    food: "#d95d39",
    transport: "#0284c7",
    accommodation: "#d97706",
  };

  function makePinIcon(label, category) {
    const bg = catColors[category] || "#0d5c54";
    return L.divIcon({
      className: "",
      html: `<div class="nomad-pin-badge" style="background:${bg};">${esc(label)}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      popupAnchor: [0, -14],
    });
  }

  function stopTour() {
    if (tourTimer) {
      clearInterval(tourTimer);
      tourTimer = null;
    }
    const playBtn = document.getElementById("studio-play-btn");
    if (playBtn) playBtn.innerHTML = "&#9654; Play Route";
  }

  function renderStudioMap(data) {
    if (!data) return;
    latestMapData = data;
    stopTour();
    routeLayer.clearLayers();
    renderedMarkers = [];

    const rawStops = Array.isArray(data.markers)
      ? data.markers
      : Array.isArray(data.stops)
      ? data.stops
      : Array.isArray(data.waypoints)
      ? data.waypoints
      : [];

    // Populate Day Filter Pills
    const daysSet = new Set(rawStops.map((s) => s.day).filter((d) => d !== undefined && d !== null && Number(d) > 0));
    const dayFiltersEl = document.getElementById("studio-day-filters");
    if (dayFiltersEl) {
      const sortedDays = Array.from(daysSet).sort((a, b) => Number(a) - Number(b));
      dayFiltersEl.innerHTML =
        `<button type="button" class="day-filter-btn ${activeDayFilter === "all" ? "is-active" : ""}" data-sday="all">All Days (${rawStops.length})</button>` +
        sortedDays
          .map(
            (d) =>
              `<button type="button" class="day-filter-btn ${String(activeDayFilter) === String(d) ? "is-active" : ""}" data-sday="${d}">Day ${d}</button>`
          )
          .join("");
    }

    const filtered =
      activeDayFilter === "all"
        ? rawStops
        : rawStops.filter((s) => String(s.day) === String(activeDayFilter) || s.type === "destination" || s.category === "destination");

    const coords = [];
    filtered.forEach((stop, idx) => {
      const lat = Number(stop.lat ?? stop.latitude);
      const lon = Number(stop.lon ?? stop.lng ?? stop.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

      const cat = String(stop.category || stop.type || "activities").toLowerCase();
      const title = stop.title || stop.name || stop.label || `Stop ${idx + 1}`;
      const dayText = stop.day ? `Day ${stop.day}` : "Hub";
      const timeText = stop.time_slot || stop.time || "";
      const costText = stop.cost ? ` · ${appState?.trip?.currency || ""} ${stop.cost}` : "";

      const marker = L.marker([lat, lon], { icon: makePinIcon(idx + 1, cat) }).addTo(routeLayer);
      marker.bindPopup(
        `<strong>#${idx + 1} ${esc(title)}</strong><br/><small>${esc(dayText)} ${esc(timeText)}${esc(costText)}</small>`
      );

      coords.push([lat, lon]);
      renderedMarkers.push({ marker, lat, lon, title, dayText, timeText, cat, idx });
    });

    if (coords.length > 1) {
      L.polyline(coords, {
        color: "#0d5c54",
        weight: 4,
        opacity: 0.85,
        dashArray: "8, 6",
      }).addTo(routeLayer);
    }

    if (coords.length > 0) {
      map.fitBounds(L.latLngBounds(coords), { padding: [42, 42], maxZoom: 14 });
    }

    // Update Google Maps Directions URL
    const gmapsLink = document.getElementById("studio-gmaps-link");
    if (gmapsLink && coords.length > 0) {
      const destCoord = coords[coords.length - 1];
      const origCoord = coords[0];
      gmapsLink.href =
        coords.length > 1
          ? `https://www.google.com/maps/dir/?api=1&origin=${origCoord[0]},${origCoord[1]}&destination=${destCoord[0]},${destCoord[1]}`
          : `https://www.google.com/maps/search/?api=1&query=${destCoord[0]},${destCoord[1]}`;
    }

    // Render Clickable Stop Strip
    stopsStrip.innerHTML = renderedMarkers
      .map(
        (m, i) => `
        <button type="button" class="map-stop-chip" data-fly-idx="${i}">
          <div class="map-stop-chip-top">
            <span>#${i + 1} · ${esc(m.dayText)}</span>
            <span>${esc(m.cat.toUpperCase())}</span>
          </div>
          <div class="map-stop-chip-title">${esc(m.title)}</div>
        </button>
      `
      )
      .join("");
  }

  // Intercept /api/trips/{id}/map responses automatically
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const response = await nativeFetch(...args);
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (reqUrl.includes("/api/trips/") && reqUrl.includes("/map") && response.ok) {
        response
          .clone()
          .json()
          .then((data) => renderStudioMap(data))
          .catch(() => {});
      }
    } catch {}
    return response;
  };

  // Controls & Events
  document.getElementById("studio-day-filters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sday]");
    if (!btn) return;
    activeDayFilter = btn.dataset.sday || "all";
    if (latestMapData) renderStudioMap(latestMapData);
  });

  document.getElementById("studio-tile-select")?.addEventListener("change", (e) => {
    const key = e.target.value;
    if (!tiles[key]) return;
    map.removeLayer(tiles[activeTileKey]);
    activeTileKey = key;
    tiles[activeTileKey].addTo(map);
  setTimeout(() => map.invalidateSize(), 250);
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => map.invalidateSize()).observe(canvas);
  }
  });

  document.getElementById("studio-fit-btn")?.addEventListener("click", () => {
    stopTour();
    if (renderedMarkers.length > 0) {
      map.fitBounds(L.latLngBounds(renderedMarkers.map((m) => [m.lat, m.lon])), { padding: [42, 42], maxZoom: 14 });
    }
  });

  document.getElementById("studio-play-btn")?.addEventListener("click", () => {
    if (tourTimer) {
      stopTour();
      return;
    }
    if (!renderedMarkers.length) {
      showToast("Generate or load a trip first to play its route.", "error");
      return;
    }
    const playBtn = document.getElementById("studio-play-btn");
    if (playBtn) playBtn.textContent = "Stop Tour";
    let step = 0;

    const visitStep = () => {
      const item = renderedMarkers[step];
      if (!item) return;
      map.flyTo([item.lat, item.lon], 14, { duration: 1.1 });
      item.marker.openPopup();
      stopsStrip.querySelectorAll(".map-stop-chip").forEach((c, idx) => c.classList.toggle("is-active", idx === step));
      step = (step + 1) % renderedMarkers.length;
    };

    visitStep();
    tourTimer = setInterval(visitStep, 2600);
  });

  stopsStrip.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-fly-idx]");
    if (!chip) return;
    stopTour();
    const item = renderedMarkers[Number(chip.dataset.flyIdx)];
    if (!item) return;
    map.flyTo([item.lat, item.lon], 15, { duration: 1.0 });
    item.marker.openPopup();
  });

  pinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("studio-pin-input");
    const btn = document.getElementById("studio-pin-btn");
    const query = (input?.value || "").trim();
    if (!query) return;

    const destContext = appState?.trip?.destination ? `${query}, ${appState.trip.destination}` : query;
    if (btn) { btn.disabled = true; btn.textContent = "Pinning..."; }
    try {
      const res = await apiRequest(`/map/geocode?q=${encodeURIComponent(destContext)}`, { method: "GET" });
      const pin = L.marker([res.lat, res.lon], { icon: makePinIcon("★", "destination") }).addTo(customPinsLayer);
      pin.bindPopup(`<strong>Custom Pin: ${esc(res.name)}</strong><br/><small>${esc(res.display_name)}</small>`).openPopup();
      map.flyTo([res.lat, res.lon], 14, { duration: 1.0 });
      if (input) input.value = "";
      showToast(`Pinned ${res.name} on your map!`, "success");
    } catch (err) {
      showToast(err.message || "Place not found.", "error");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "+ Drop Pin"; }
    }
  });

  // Load map immediately if a trip is already active
  if (appState?.trip?.id) {
    apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/map`, { method: "GET" }).catch(() => {});
  }
})();

// --------------------------------------------------------------------------
// PHASE 15: AI COPILOT, PACKING, PHRASEBOOK, SPLITTER, PASSPORT & OFFLINE
// --------------------------------------------------------------------------
(function initPhase15Companion() {
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // 1. Companion Tab Switcher
  const tabsEl = document.getElementById("companion-tabs");
  tabsEl?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ctab]");
    if (!btn) return;
    tabsEl.querySelectorAll(".booking-tab").forEach((t) => t.classList.remove("is-active"));
    btn.classList.add("is-active");
    const target = btn.dataset.ctab;
    document.querySelectorAll(".ctab-panel").forEach((p) => { p.hidden = p.id !== `ctab-${target}`; });
    if (target === "passport") renderNomadPassport();
    if (target === "splitter") loadGroupSplits();
    if (target === "phrasebook" && !document.getElementById("phrasebook-grid")?.children.length) loadSurvivalKit();
  });

  // 2. Weather & Activity Packing Checklist
  async function loadPackingChecklist(regenerate = false) {
    const grid = document.getElementById("packing-grid");
    const prog = document.getElementById("packing-progress-text");
    if (!grid) return;
    if (!appState?.trip?.id) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>Generate or load a trip first to build its weather-aware packing list.</p></div>`;
      return;
    }
    grid.innerHTML = `<div class="postcard-skeleton" style="height:180px;grid-column:1/-1;"></div>`;
    try {
      const data = await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/checklist?regenerate=${regenerate}`, { method: "GET" });
      const items = data.items || [];
      const doneCount = items.filter((i) => i.is_checked).length;
      if (prog) prog.textContent = `${doneCount} / ${items.length} packed`;

      const groups = {};
      items.forEach((it) => { (groups[it.category] ||= []).push(it); });
      grid.innerHTML = Object.entries(groups).map(([cat, list]) => `
        <article class="booking-option-card">
          <div>
            <span class="booking-provider">${esc(cat)}</span>
            <div style="margin-top:0.5rem;">
              ${list.map((it) => `
                <label class="checklist-row ${it.is_checked ? "is-done" : ""}">
                  <input type="checkbox" data-check-id="${esc(it.id)}" ${it.is_checked ? "checked" : ""} />
                  <span>${esc(it.item_text)}</span>
                </label>`).join("")}
            </div>
          </div>
        </article>`).join("");
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>${esc(err.message)}</p></div>`;
    }
  }

  document.getElementById("gen-packing-btn")?.addEventListener("click", () => loadPackingChecklist(false));
  document.getElementById("regen-packing-btn")?.addEventListener("click", () => loadPackingChecklist(true));
  document.getElementById("packing-grid")?.addEventListener("change", async (e) => {
    const cb = e.target.closest("[data-check-id]");
    if (!cb) return;
    cb.closest(".checklist-row")?.classList.toggle("is-done", cb.checked);
    await apiRequest(`/checklist/${encodeURIComponent(cb.dataset.checkId)}/toggle`, { method: "PATCH" }).catch(() => {});
  });

  // 3. Talking Phrasebook & Local Survival Kit
  async function loadSurvivalKit() {
    const input = document.getElementById("survival-dest-input");
    const dest = (input?.value || appState?.trip?.destination || "Nepal").trim();
    if (input && !input.value) input.value = dest;
    const factsBar = document.getElementById("survival-facts-bar");
    const grid = document.getElementById("phrasebook-grid");
    if (!grid) return;
    grid.innerHTML = `<div class="postcard-skeleton" style="height:180px;grid-column:1/-1;"></div>`;
    try {
      const data = await apiRequest(`/destinations/survival-kit?destination=${encodeURIComponent(dest)}`, { method: "GET" });
      if (factsBar) {
        factsBar.innerHTML = `
          <div class="fact-tile"><strong>Language</strong><span>${esc(data.language_name)}</span></div>
          <div class="fact-tile"><strong>Emergency</strong><span>${esc(data.emergency_number)}</span></div>
          <div class="fact-tile"><strong>Power Plug</strong><span>${esc(data.power_plug)}</span></div>
          <div class="fact-tile"><strong>Tipping &amp; Safety</strong><span>${esc(data.tipping_rule)} ${esc(data.scam_alert)}</span></div>`;
      }
      grid.innerHTML = (data.phrases || []).map((p) => `
        <article class="booking-option-card">
          <div>
            <span class="booking-provider">${esc(p.english)}</span>
            <h4 style="margin-top:0.3rem;">${esc(p.local_script)}</h4>
            <p class="booking-opt-sub">Say: <strong>"${esc(p.phonetic)}"</strong></p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-speak-text="${esc(p.local_script)}" data-speak-lang="${esc(p.lang_code || "en-US")}">Speak Out Loud</button>
        </article>`).join("");
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>${esc(err.message)}</p></div>`;
    }
  }

  document.getElementById("load-survival-btn")?.addEventListener("click", loadSurvivalKit);
  document.getElementById("phrasebook-grid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-speak-text]");
    if (!btn || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(btn.dataset.speakText);
    utter.lang = btn.dataset.speakLang || "en-US";
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  });

  // 4. Group Expense Splitter
  async function loadGroupSplits() {
    const grid = document.getElementById("split-list-grid");
    const box = document.getElementById("split-settlement-box");
    if (!grid || !box) return;
    if (!appState?.trip?.id) {
      box.innerHTML = "Load or generate a trip first to track group expense splits.";
      grid.innerHTML = "";
      return;
    }
    try {
      const data = await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/splits`, { method: "GET" });
      const splits = data.splits || [];
      const balances = {};
      let total = 0;
      splits.forEach((s) => {
        const amt = Number(s.amount || 0);
        const people = s.participants?.length ? s.participants : [s.paid_by];
        const share = amt / people.length;
        total += amt;
        balances[s.paid_by] = (balances[s.paid_by] || 0) + amt;
        people.forEach((p) => { balances[p] = (balances[p] || 0) - share; });
      });
      const curr = appState.trip.currency || "USD";
      const summaryLines = Object.entries(balances).map(([person, bal]) =>
        `${esc(person)}: <strong>${bal >= 0 ? `gets back ${curr} ${bal.toFixed(2)}` : `owes ${curr} ${Math.abs(bal).toFixed(2)}`}</strong>`
      );
      box.innerHTML = splits.length
        ? `<strong>Total Group Spend: ${curr} ${total.toFixed(2)}</strong><br/>${summaryLines.join(" &middot; ")}`
        : "No group expenses added yet. Add a shared hotel, cab, or meal above.";
      grid.innerHTML = splits.map((s) => `
        <article class="booking-option-card">
          <div>
            <span class="booking-provider">Paid by ${esc(s.paid_by)}</span>
            <h4>${esc(s.title)}</h4>
            <p class="booking-opt-sub">Split between: ${esc(s.participants.join(", "))}</p>
          </div>
          <div class="booking-opt-footer">
            <span class="booking-price-tag">${esc(s.currency)} ${Number(s.amount).toFixed(2)}</span>
            <button type="button" class="btn btn-ghost btn-sm" data-del-split="${esc(s.id)}">Remove</button>
          </div>
        </article>`).join("");
    } catch {}
  }

  document.getElementById("split-expense-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!appState?.trip?.id) { showToast("Generate or load a trip first.", "error"); return; }
    const title = document.getElementById("split-title").value.trim();
    const paidBy = document.getElementById("split-paid-by").value.trim();
    const amount = Number(document.getElementById("split-amount").value || 0);
    const members = document.getElementById("split-members").value.split(",").map((m) => m.trim()).filter(Boolean);
    if (!title || amount <= 0) return;
    await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/splits`, {
      method: "POST",
      body: JSON.stringify({ title, paid_by: paidBy, amount, currency: appState.trip.currency || "USD", participants: members }),
    });
    document.getElementById("split-title").value = "";
    document.getElementById("split-amount").value = "";
    loadGroupSplits();
  });

  document.getElementById("split-list-grid")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-del-split]");
    if (!btn) return;
    await apiRequest(`/splits/${encodeURIComponent(btn.dataset.delSplit)}`, { method: "DELETE" });
    loadGroupSplits();
  });

  // 5. Gamified Nomad Passport
  async function renderNomadPassport() {
    const bar = document.getElementById("passport-summary-bar");
    const grid = document.getElementById("passport-stamps-grid");
    if (!bar || !grid) return;
    try {
      const [tripsRes, bookRes] = await Promise.all([
        apiRequest("/trips", { method: "GET" }).catch(() => ({ trips: [] })),
        apiRequest("/bookings", { method: "GET" }).catch(() => ({ bookings: [] })),
      ]);
      const trips = tripsRes.trips || (appState?.trip ? [appState.trip] : []);
      const bookings = bookRes.bookings || [];
      const places = Array.from(new Set([...trips.map((t) => t.destination), ...bookings.map((b) => b.destination)].filter(Boolean)));
      const rank = places.length >= 6 ? "Global Pathfinder" : places.length >= 3 ? "Horizon Explorer" : "First-Stamp Voyager";

      bar.innerHTML = `
        <div class="fact-tile"><strong>Traveler Rank</strong><span>${rank}</span></div>
        <div class="fact-tile"><strong>Passport Stamps</strong><span>${places.length} Destination(s)</span></div>
        <div class="fact-tile"><strong>Planned Trips</strong><span>${trips.length}</span></div>
        <div class="fact-tile"><strong>E-Tickets Issued</strong><span>${bookings.length}</span></div>`;

      grid.innerHTML = places.length
        ? places.map((pl) => `<div class="passport-stamp"><h4>IMMIGRATION APPROVED</h4><strong>${esc(pl)}</strong><p style="font-size:0.78rem;margin:0.25rem 0 0;">NOMAD AI VERIFIED STAMP</p></div>`).join("")
        : `<div class="empty-state" style="grid-column:1/-1;"><p>Plan a trip or book a ticket to earn your first digital Passport Stamp!</p></div>`;
    } catch {}
  }

  // 6. Floating AI Trip Copilot Drawer
  const fab = document.getElementById("copilot-fab");
  const drawer = document.getElementById("copilot-drawer");
  const closeDrawer = document.getElementById("close-copilot-btn");
  const chatLog = document.getElementById("copilot-chat-log");

  fab?.addEventListener("click", () => { if (drawer) drawer.hidden = !drawer.hidden; });
  closeDrawer?.addEventListener("click", () => { if (drawer) drawer.hidden = true; });

  document.getElementById("copilot-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("copilot-input");
    const btn = document.getElementById("copilot-send-btn");
    const msg = (input?.value || "").trim();
    if (!msg) return;
    if (!appState?.trip?.id) { showToast("Generate or load a trip first so the Copilot can edit it.", "error"); return; }

    if (chatLog) chatLog.innerHTML += `<div class="copilot-msg is-user">${esc(msg)}</div>`;
    input.value = "";
    btn.disabled = true;
    btn.textContent = "Re-planning...";

    try {
      const res = await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/copilot`, {
        method: "POST",
        body: JSON.stringify({ instruction: msg }),
      });
      if (chatLog) {
        chatLog.innerHTML += `<div class="copilot-msg">${esc(res.reply)}</div>`;
        chatLog.scrollTop = chatLog.scrollHeight;
      }
      if (typeof loadTripIntoWorkspace === "function") {
        await loadTripIntoWorkspace(appState.trip.id);
      } else {
        location.reload();
      }
      showToast("AI Copilot updated your itinerary & map!", "success");
    } catch (err) {
      if (chatLog) chatLog.innerHTML += `<div class="copilot-msg">${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Apply";
    }
  });

  // 7. Offline Pocket Mode & Printable Dossier
  document.getElementById("save-offline-pocket-btn")?.addEventListener("click", () => {
    if (!appState?.trip) { showToast("Load or generate a trip first.", "error"); return; }
    localStorage.setItem("nomad_offline_pocket_trip", JSON.stringify(appState.trip));
    showToast(`Saved ${appState.trip.destination} to Offline Pocket storage!`, "success");
  });

  document.getElementById("print-dossier-btn")?.addEventListener("click", () => {
    window.print();
  });
})();

// --------------------------------------------------------------------------
// SHAREABLE READ-ONLY TRIP LINKS & PUBLIC ITINERARY PRESENTATION VIEW
// --------------------------------------------------------------------------
(function initShareableTripLinks() {
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // Inject "Share Trip" button into Workspace Toolbar
  const toolbar = document.querySelector(".workspace-toolbar");
  if (toolbar && !document.getElementById("open-share-trip-btn")) {
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.id = "open-share-trip-btn";
    shareBtn.className = "btn btn-secondary btn-sm";
    shareBtn.textContent = "Share Trip";
    toolbar.appendChild(shareBtn);
  }

  const shareModal = document.getElementById("share-trip-modal");
  const shareForm = document.getElementById("share-trip-form");
  const resultBox = document.getElementById("share-link-result-box");
  const urlOutput = document.getElementById("share-url-output");
  const waLink = document.getElementById("whatsapp-share-link");

  function buildShareUrl(token) {
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?share=${encodeURIComponent(token)}`;
  }

  async function publishShareLink(e) {
    if (e) e.preventDefault();
    if (!appState?.trip?.id) {
      showToast("Generate or load a trip first before sharing.", "error");
      return;
    }

    const genBtn = document.getElementById("generate-share-link-btn");
    const hostName = (document.getElementById("share-host-name")?.value || appState?.user?.name || "NOMAD Traveler").trim();
    const note = (document.getElementById("share-host-note")?.value || "").trim();

    if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Creating Link..."; }
    try {
      const res = await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/share`, {
        method: "POST",
        body: JSON.stringify({ shared_by: hostName, note }),
      });
      const fullUrl = buildShareUrl(res.share_token);
      if (urlOutput) urlOutput.value = fullUrl;
      if (resultBox) resultBox.hidden = false;
      if (waLink) {
        const msg = `Check out my ${res.destination} travel itinerary on NOMAD AI: ${fullUrl}`;
        waLink.href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
      }
      showToast("Public share link ready!", "success");
    } catch (err) {
      showToast(err.message || "Could not create share link.", "error");
    } finally {
      if (genBtn) { genBtn.disabled = false; genBtn.textContent = "Generate / Update Public Link"; }
    }
  }

  document.getElementById("open-share-trip-btn")?.addEventListener("click", () => {
    if (!appState?.trip?.id) {
      showToast("Generate or load a trip first to get a shareable link.", "error");
      return;
    }
    const hostInput = document.getElementById("share-host-name");
    if (hostInput && !hostInput.value) {
      hostInput.value = appState?.user?.name || "Shubham Singh";
    }
    document.getElementById("share-modal-subtitle").textContent =
      `Share your ${appState.trip.duration}-day ${appState.trip.destination} plan with a read-only link.`;
    if (shareModal) shareModal.hidden = false;
    publishShareLink();
  });

  shareForm?.addEventListener("submit", publishShareLink);

  document.getElementById("close-share-modal-btn")?.addEventListener("click", () => {
    if (shareModal) shareModal.hidden = true;
  });

  document.getElementById("copy-share-url-btn")?.addEventListener("click", async () => {
    if (!urlOutput?.value) return;
    try {
      await navigator.clipboard.writeText(urlOutput.value);
      showToast("Shareable link copied to clipboard!", "success");
    } catch {
      urlOutput.select();
      document.execCommand("copy");
      showToast("Link copied!", "success");
    }
  });

  // Public Read-Only Viewer when ?share=<token> is present in URL
  const publicModal = document.getElementById("public-shared-modal");
  let activePublicToken = null;

  async function openPublicSharedTrip(token) {
    if (!publicModal || !token) return;
    activePublicToken = token;
    publicModal.hidden = false;

    try {
      const data = await apiRequest(`/shared/${encodeURIComponent(token)}`, { method: "GET" });
      const t = data.trip;
      const acts = data.activities || [];
      const books = data.bookings || [];
      const totalCost = acts.reduce((sum, a) => sum + Number(a.cost || 0), 0);

      document.getElementById("public-shared-badge").textContent = `Shared by ${data.shared_by || "NOMAD Traveler"}`;
      document.getElementById("public-shared-title").textContent = `${t.destination} · ${t.duration}-Day Itinerary`;
      document.getElementById("public-shared-meta").textContent =
        `${t.origin ? `From ${t.origin} · ` : ""}Starts ${t.start_date} · ${t.travel_style.toUpperCase()} Style`;

      const noteBox = document.getElementById("public-shared-note-box");
      if (noteBox) {
        if (data.note) {
          noteBox.hidden = false;
          noteBox.innerHTML = `<strong>Host Note:</strong> "${esc(data.note)}"`;
        } else {
          noteBox.hidden = true;
        }
      }

      document.getElementById("public-shared-stats").innerHTML = `
        <div class="fact-tile"><strong>Duration</strong><span>${t.duration} Days</span></div>
        <div class="fact-tile"><strong>Target Budget</strong><span>${esc(t.currency)} ${Number(t.budget).toLocaleString()}</span></div>
        <div class="fact-tile"><strong>Planned Spend</strong><span>${esc(t.currency)} ${totalCost.toLocaleString()}</span></div>
        <div class="fact-tile"><strong>Activities</strong><span>${acts.length} Stops</span></div>
      `;

      const booksEl = document.getElementById("public-shared-bookings");
      if (booksEl) {
        booksEl.innerHTML = books.length
          ? `<h4 style="margin-bottom:0.45rem;">Confirmed Tickets &amp; Stays (${books.length})</h4>` +
            books.map((b) => `<div class="checkout-preview-box" style="margin-bottom:0.45rem;"><strong>${esc(b.title)}</strong> (${esc(b.provider)}) · ${esc(b.travel_date)} · PNR <code>${esc(b.pnr_code)}</code></div>`).join("")
          : "";
      }

      const itinEl = document.getElementById("public-shared-itinerary");
      if (itinEl) {
        itinEl.innerHTML = acts.length
          ? acts.map((a) => `
              <div class="itinerary-item" data-cat="${esc(a.category)}" style="padding:0.75rem 0.9rem;border-radius:12px;border:1px solid var(--border-color);background:var(--bg-page);">
                <div style="display:flex;justify-content:space-between;gap:0.5rem;font-size:0.78rem;font-weight:700;color:var(--brand-primary);">
                  <span>Day ${a.day} · ${esc(a.time_slot)} · ${esc(a.category.toUpperCase())}</span>
                  <span>${esc(t.currency)} ${Number(a.cost || 0).toLocaleString()}</span>
                </div>
                <div style="font-weight:700;margin-top:0.2rem;">${esc(a.title)}</div>
              </div>`).join("")
          : `<div class="empty-state"><p>No activities listed in this shared plan yet.</p></div>`;
      }
    } catch (err) {
      document.getElementById("public-shared-title").textContent = "Shared Link Unavailable";
      document.getElementById("public-shared-meta").textContent = err.message || "This link may have expired.";
    }
  }

  document.getElementById("close-public-shared-btn")?.addEventListener("click", () => {
    if (publicModal) publicModal.hidden = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("share");
    window.history.replaceState({}, "", url.toString());
  });

  document.getElementById("clone-shared-trip-btn")?.addEventListener("click", async () => {
    if (!activePublicToken) return;
    const btn = document.getElementById("clone-shared-trip-btn");
    if (btn) { btn.disabled = true; btn.textContent = "Cloning..."; }
    try {
      const res = await apiRequest(`/shared/${encodeURIComponent(activePublicToken)}/clone`, { method: "POST" });
      if (publicModal) publicModal.hidden = true;
      const url = new URL(window.location.href);
      url.searchParams.delete("share");
      window.history.replaceState({}, "", url.toString());

      if (typeof loadTripIntoWorkspace === "function") {
        await loadTripIntoWorkspace(res.trip_id);
      }
      document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" });
      showToast(`Cloned ${res.destination} into your workspace!`, "success");
    } catch (err) {
      showToast(err.message || "Could not clone trip.", "error");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Clone to My Workspace"; }
    }
  });

  // Auto-open read-only presentation modal if ?share=<token> is in the URL
  const initialToken = new URLSearchParams(window.location.search).get("share");
  if (initialToken) {
    openPublicSharedTrip(initialToken);
  }
})();

// --------------------------------------------------------------------------
// PHASE 18: VISUAL DAY-BY-DAY TIMELINE & DRAG-AND-DROP REORDERING
// --------------------------------------------------------------------------
(function initVisualTimeline() {
  const listEl = document.getElementById("itinerary-list");
  if (!listEl) return;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let isEnhancing = false;
  let draggedEl = null;
  let timelineObserver = null;

  function parseDayFromItem(li, idx) {
    if (li.dataset.tlDay) return Number(li.dataset.tlDay);
    const act = appState?.trip?.activities?.[idx];
    if (act && act.day) return Number(act.day);
    const match = li.textContent.match(/Day\s+(\d+)/i);
    return match ? Number(match[1]) : 1;
  }

  function resolveActivityId(li, idx) {
    if (li.dataset.activityId) return li.dataset.activityId;
    const btnWithId = li.querySelector("[data-id], [data-activity-id]");
    if (btnWithId) {
      return btnWithId.dataset.activityId || btnWithId.dataset.id;
    }
    const act = appState?.trip?.activities?.[idx];
    return act?.id || null;
  }

  function decorateTimeline() {
    if (isEnhancing) return;
    isEnhancing = true;
    if (timelineObserver) timelineObserver.disconnect();
    try {
      // Remove previously injected headers/connectors before re-evaluating
      listEl.querySelectorAll(".timeline-day-header, .timeline-connector-note").forEach((n) => n.remove());

      const items = Array.from(listEl.querySelectorAll(".itinerary-item"));
      if (!items.length) {
        listEl.classList.remove("timeline-enhanced");
        return;
      }

      listEl.classList.add("timeline-enhanced");
      const totalDays = Math.max(
        Number(appState?.trip?.duration || 1),
        ...items.map((li, i) => parseDayFromItem(li, i))
      );
      const currency = appState?.trip?.currency || "USD";

      // Compute daily cost subtotals
      const dayTotals = {};
      items.forEach((li, i) => {
        const d = parseDayFromItem(li, i);
        const act = appState?.trip?.activities?.[i];
        const cost = act ? Number(act.cost || 0) : 0;
        dayTotals[d] = (dayTotals[d] || 0) + cost;
      });

      let lastDay = null;
      items.forEach((li, idx) => {
        const dayNum = parseDayFromItem(li, idx);
        const actId = resolveActivityId(li, idx);
        li.dataset.tlDay = String(dayNum);
        if (actId) li.dataset.activityId = actId;
        li.setAttribute("draggable", "true");

        // Insert Day Header Divider when day changes
        if (dayNum !== lastDay) {
          const header = document.createElement("li");
          header.className = "timeline-day-header";
          const sub = dayTotals[dayNum] > 0 ? `${esc(currency)} ${dayTotals[dayNum].toLocaleString()}` : "Scheduled";
          header.innerHTML = `<span>DAY ${dayNum} TIMELINE</span><span class="timeline-day-subtotal">Est. Day Spend: ${sub}</span>`;
          listEl.insertBefore(header, li);
          lastDay = dayNum;
        } else {
          const conn = document.createElement("li");
          conn.className = "timeline-connector-note";
          conn.innerHTML = `<span>&darr; Next stop on Day ${dayNum}</span>`;
          listEl.insertBefore(conn, li);
        }

        // Inject Drag Handle + Up/Down + Day Switcher once per card
        if (!li.querySelector(".timeline-item-controls")) {
          const ctrl = document.createElement("div");
          ctrl.className = "timeline-item-controls";

          const dayOptions = Array.from({ length: totalDays }, (_, dIdx) => {
            const dVal = dIdx + 1;
            return `<option value="${dVal}" ${dVal === dayNum ? "selected" : ""}>Day ${dVal}</option>`;
          }).join("");

          ctrl.innerHTML = `
            <span class="timeline-drag-grip" title="Drag to reorder">&#8942;&#8942;</span>
            <button type="button" class="tl-move-btn" data-tl-move="up" title="Move earlier">&#8593;</button>
            <button type="button" class="tl-move-btn" data-tl-move="down" title="Move later">&#8595;</button>
            <select class="tl-day-select" aria-label="Move to day">${dayOptions}</select>
          `;
          li.appendChild(ctrl);
        } else {
          const sel = li.querySelector(".tl-day-select");
          if (sel) sel.value = String(dayNum);
        }
      });
    } finally {
      isEnhancing = false;
      if (timelineObserver) timelineObserver.observe(listEl, { childList: true });
    }
  }

  async function persistTimelineOrder() {
    const items = Array.from(listEl.querySelectorAll(".itinerary-item"));
    const payloadItems = [];
    const newActivitiesOrder = [];

    items.forEach((li, idx) => {
      const id = li.dataset.activityId;
      const day = Number(li.dataset.tlDay || 1);
      if (id) {
        payloadItems.push({ id, day, sort_order: idx });
        const existing = (appState?.trip?.activities || []).find((a) => a.id === id);
        if (existing) {
          existing.day = day;
          existing.sort_order = idx;
          newActivitiesOrder.push(existing);
        }
      }
    });

    if (appState?.trip && newActivitiesOrder.length === (appState.trip.activities || []).length) {
      appState.trip.activities = newActivitiesOrder;
    }

    decorateTimeline();

    if (!appState?.trip?.id || !payloadItems.length) return;
    try {
      await apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/activities/reorder`, {
        method: "PUT",
        body: JSON.stringify({ items: payloadItems }),
      });
      // Refresh Route Map pins so numbering reflects new timeline sequence
      apiRequest(`/trips/${encodeURIComponent(appState.trip.id)}/map`, { method: "GET" }).catch(() => {});
      showToast("Timeline order saved & map updated!", "success");
    } catch (err) {
      showToast(err.message || "Could not save timeline order.", "error");
    }
  }

  // HTML5 Drag & Drop Handlers
  listEl.addEventListener("dragstart", (e) => {
    const li = e.target.closest(".itinerary-item");
    if (!li) return;
    draggedEl = li;
    li.classList.add("is-dragging");
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", li.dataset.activityId || "item");
    }
  });

  listEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    const targetLi = e.target.closest(".itinerary-item");
    listEl.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    if (targetLi && targetLi !== draggedEl) {
      targetLi.classList.add("is-drop-target");
    }
  });

  listEl.addEventListener("drop", (e) => {
    e.preventDefault();
    listEl.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    const targetLi = e.target.closest(".itinerary-item");
    if (!draggedEl || !targetLi || draggedEl === targetLi) return;

    // Inherit target's day if dropped onto another day's block
    if (targetLi.dataset.tlDay) {
      draggedEl.dataset.tlDay = targetLi.dataset.tlDay;
      const badge = draggedEl.querySelector(".day-badge, strong");
      if (badge && /Day\s+\d+/i.test(badge.textContent)) {
        badge.textContent = badge.textContent.replace(/Day\s+\d+/i, `Day ${targetLi.dataset.tlDay}`);
      }
    }

    const rect = targetLi.getBoundingClientRect();
    const insertAfter = e.clientY > rect.top + rect.height / 2;
    listEl.insertBefore(draggedEl, insertAfter ? targetLi.nextSibling : targetLi);
    persistTimelineOrder();
  });

  listEl.addEventListener("dragend", () => {
    if (draggedEl) draggedEl.classList.remove("is-dragging");
    listEl.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    draggedEl = null;
  });

  // Touch & Click Controls: Move Up, Move Down, or Change Day
  listEl.addEventListener("click", (e) => {
    const moveBtn = e.target.closest("[data-tl-move]");
    if (!moveBtn) return;
    e.stopPropagation();
    const li = moveBtn.closest(".itinerary-item");
    if (!li) return;

    const items = Array.from(listEl.querySelectorAll(".itinerary-item"));
    const idx = items.indexOf(li);
    if (moveBtn.dataset.tlMove === "up" && idx > 0) {
      const prev = items[idx - 1];
      li.dataset.tlDay = prev.dataset.tlDay || li.dataset.tlDay;
      listEl.insertBefore(li, prev);
      persistTimelineOrder();
    } else if (moveBtn.dataset.tlMove === "down" && idx < items.length - 1) {
      const next = items[idx + 1];
      li.dataset.tlDay = next.dataset.tlDay || li.dataset.tlDay;
      listEl.insertBefore(li, next.nextSibling);
      persistTimelineOrder();
    }
  });

  listEl.addEventListener("change", (e) => {
    const daySel = e.target.closest(".tl-day-select");
    if (!daySel) return;
    const li = daySel.closest(".itinerary-item");
    if (!li) return;
    const newDay = Number(daySel.value || 1);
    li.dataset.tlDay = String(newDay);

    // Move item to end of chosen day group
    const items = Array.from(listEl.querySelectorAll(".itinerary-item")).filter((el) => el !== li);
    const insertBeforeEl = items.find((el) => Number(el.dataset.tlDay || 1) > newDay) || null;
    listEl.insertBefore(li, insertBeforeEl);
    persistTimelineOrder();
  });

  // Observe itinerary updates safely without self-triggering loops
  timelineObserver = new MutationObserver(() => {
    if (!isEnhancing) decorateTimeline();
  });
  decorateTimeline();
})();

// --------------------------------------------------------------------------
// PART 3: LIVE CURRENCY CONVERTER & BUDGET BURN-RATE ANALYTICS
// --------------------------------------------------------------------------
(function initFinanceAndFxStudio() {
  const amtInput = document.getElementById("fx-amount-input");
  const fromSel = document.getElementById("fx-from-select");
  const toSel = document.getElementById("fx-to-select");
  const swapBtn = document.getElementById("fx-swap-btn");
  const outEl = document.getElementById("fx-converted-output");
  const rateCapEl = document.getElementById("fx-unit-rate-text");
  const badgeEl = document.getElementById("fx-rate-source-badge");
  if (!amtInput || !fromSel || !toSel) return;

  const ratesCache = {};

  async function fetchRatesFor(base) {
    const code = (base || "USD").toUpperCase();
    if (ratesCache[code]) return ratesCache[code];
    try {
      const res = await apiRequest(`/finance/rates?base=${encodeURIComponent(code)}`, { method: "GET" });
      ratesCache[code] = res;
      return res;
    } catch {
      return { base: code, source: "reference", rates: { USD: 1, INR: 84.5, EUR: 0.92, GBP: 0.79, JPY: 153.5, NPR: 135.2, THB: 34.4, AED: 3.67, SGD: 1.34, AUD: 1.54 } };
    }
  }

  async function updateFxCalculation() {
    const amount = Math.max(0, Number(amtInput.value || 0));
    const fromCode = fromSel.value || "USD";
    const toCode = toSel.value || "INR";

    const data = await fetchRatesFor(fromCode);
    const rate = fromCode === toCode ? 1.0 : Number(data?.rates?.[toCode] || 1.0);
    const converted = amount * rate;

    if (outEl) {
      outEl.textContent = `${converted.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${toCode}`;
    }
    if (rateCapEl) {
      rateCapEl.textContent = `1 ${fromCode} = ${rate.toFixed(4)} ${toCode}`;
    }
    if (badgeEl) {
      badgeEl.textContent = data?.source === "live" ? "Live Market FX" : "Reference FX";
    }
  }

  async function refreshBudgetBurnChart() {
    const tripId = appState?.trip?.id;
    if (!tripId) return;
    try {
      const s = await apiRequest(`/trips/${encodeURIComponent(tripId)}/finance-summary`, { method: "GET" });
      const curr = s.currency || "USD";
      const cats = s.categories || {};
      const total = Math.max(0, Number(s.planned_total || 0));

      document.getElementById("fin-target-budget").textContent = `${curr} ${Number(s.budget || 0).toLocaleString()}`;
      document.getElementById("fin-planned-spend").textContent = `${curr} ${total.toLocaleString()}`;
      document.getElementById("fin-booked-spend").textContent = `${curr} ${Number(s.booked_total || 0).toLocaleString()} (${s.booked_count || 0})`;
      document.getElementById("fin-daily-burn").textContent = `${curr} ${Number(s.daily_burn || 0).toLocaleString()} / ${Number(s.daily_allowance || 0).toLocaleString()}`;

      document.getElementById("leg-accommodation").textContent = `${curr} ${Number(cats.accommodation || 0).toLocaleString()}`;
      document.getElementById("leg-transport").textContent = `${curr} ${Number(cats.transport || 0).toLocaleString()}`;
      document.getElementById("leg-food").textContent = `${curr} ${Number(cats.food || 0).toLocaleString()}`;
      document.getElementById("leg-activities").textContent = `${curr} ${Number(cats.activities || 0).toLocaleString()}`;

      const pctEl = document.getElementById("donut-center-pct");
      if (pctEl) pctEl.textContent = `${s.utilization_pct || 0}%`;

      // Build conic-gradient segments
      const ringEl = document.getElementById("budget-donut-ring");
      if (ringEl) {
        if (total <= 0) {
          ringEl.style.background = "conic-gradient(var(--bg-subtle) 0deg 360deg)";
        } else {
          const degAcc = (Number(cats.accommodation || 0) / total) * 360;
          const degTrn = (Number(cats.transport || 0) / total) * 360;
          const degFod = (Number(cats.food || 0) / total) * 360;
          const d1 = degAcc;
          const d2 = d1 + degTrn;
          const d3 = d2 + degFod;
          ringEl.style.background = `conic-gradient(#d97706 0deg ${d1}deg, #0284c7 ${d1}deg ${d2}deg, #d95d39 ${d2}deg ${d3}deg, #0f766e ${d3}deg 360deg)`;
        }
      }

      // Overspend / Warning Alert Banner
      const alertEl = document.getElementById("budget-alert-banner");
      if (alertEl) {
        if (s.status === "overspent") {
          alertEl.hidden = false;
          alertEl.className = "budget-alert-banner";
          alertEl.textContent = `Overspend Alert: Planned itinerary exceeds your target budget by ${curr} ${Math.abs(Number(s.remaining || 0)).toLocaleString()}.`;
        } else if (s.status === "warning") {
          alertEl.hidden = false;
          alertEl.className = "budget-alert-banner is-warning";
          alertEl.textContent = `Budget Watch: ${s.utilization_pct}% of your target budget is allocated (${curr} ${Number(s.remaining || 0).toLocaleString()} buffer left).`;
        } else {
          alertEl.hidden = true;
        }
      }
    } catch {}
  }

  amtInput.addEventListener("input", updateFxCalculation);
  fromSel.addEventListener("change", updateFxCalculation);
  toSel.addEventListener("change", updateFxCalculation);

  swapBtn?.addEventListener("click", () => {
    const tmp = fromSel.value;
    fromSel.value = toSel.value;
    toSel.value = tmp;
    updateFxCalculation();
  });

  document.getElementById("fx-preset-pills")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-fx-amt]");
    if (!chip) return;
    amtInput.value = chip.dataset.fxAmt;
    updateFxCalculation();
  });

  document.getElementById("fx-sync-budget-btn")?.addEventListener("click", () => {
    if (!appState?.trip) {
      showToast("Generate or load a trip first to convert its budget.", "error");
      return;
    }
    amtInput.value = String(appState.trip.budget || 1000);
    if (Array.from(fromSel.options).some((o) => o.value === appState.trip.currency)) {
      fromSel.value = appState.trip.currency;
    }
    toSel.value = appState.trip.currency === "INR" ? "USD" : "INR";
    updateFxCalculation();
  });

  // Auto-refresh Burn-Rate Chart when trip data or bookings change via API
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (
        res.ok &&
        !url.includes("/finance-summary") &&
        !url.includes("/finance/rates") &&
        (url.includes("/api/trips/") || url.includes("/api/bookings"))
      ) {
        setTimeout(refreshBudgetBurnChart, 180);
      }
    } catch {}
    return res;
  };

  updateFxCalculation();
  refreshBudgetBurnChart();
})();

// --------------------------------------------------------------------------
// PART 4: VISA, ENTRY & HEALTH ADVISORY CHECKER
// --------------------------------------------------------------------------
(function initVisaAdvisoryChecker() {
  const form = document.getElementById("visa-advisory-form");
  const resultsBox = document.getElementById("visa-results-container");
  if (!form || !resultsBox) return;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let latestRequiredDocs = [];

  function syncVisaFromTrip() {
    const t = appState?.trip;
    const destEl = document.getElementById("visa-dest-input");
    const daysEl = document.getElementById("visa-days-input");
    if (destEl) destEl.value = t?.destination || elements?.destination?.value || "Thailand";
    if (daysEl) daysEl.value = String(t?.duration || elements?.duration?.value || 5);
  }

  async function runVisaCheck(e) {
    if (e) e.preventDefault();
    const passport = (document.getElementById("visa-passport-input")?.value || "India").trim();
    const destination = (document.getElementById("visa-dest-input")?.value || "").trim();
    const days = Number(document.getElementById("visa-days-input")?.value || 5);
    const purpose = document.getElementById("visa-purpose-select")?.value || "tourism";
    const statusEl = document.getElementById("visa-inline-status");
    const btn = document.getElementById("visa-check-btn");

    if (!destination) {
      if (statusEl) {
        statusEl.textContent = "Enter a destination country or city first.";
        statusEl.className = "inline-status is-error";
      }
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = "Checking..."; }
    if (statusEl) { statusEl.textContent = `Checking entry rules for ${passport} -> ${destination}...`; statusEl.className = "inline-status"; }

    try {
      const q = new URLSearchParams({ passport, destination, days: String(days), purpose });
      const data = await apiRequest(`/advisory/visa?${q.toString()}`, { method: "GET" });

      const entryText = data.entry_status || "Check Rules";
      const pill = document.getElementById("visa-status-pill");
      if (pill) {
        pill.textContent = entryText;
        const low = entryText.toLowerCase();
        pill.className = "visa-pill " + (
          low.includes("free") || low.includes("treaty") ? "is-free" :
          low.includes("embassy") ? "is-embassy" : "is-evisa"
        );
      }

      document.getElementById("visa-summary-banner").innerHTML =
        `<strong>${esc(data.passport)} Passport &rarr; ${esc(data.destination)} (${esc(entryText)})</strong><br/><span>${esc(data.summary || "")}</span>`;

      document.getElementById("visa-metric-type").textContent = entryText;
      document.getElementById("visa-metric-stay").textContent = data.max_stay || "--";
      document.getElementById("visa-metric-passport").textContent = data.passport_validity || "--";
      document.getElementById("visa-metric-fee").textContent = data.processing_and_fee || "--";

      latestRequiredDocs = Array.isArray(data.required_documents) ? data.required_documents : [];
      document.getElementById("visa-docs-list").innerHTML = latestRequiredDocs.map((d) => `<li>${esc(d)}</li>`).join("");
      document.getElementById("visa-health-list").innerHTML = (data.health_and_vaccines || []).map((h) => `<li>${esc(h)}</li>`).join("");
      document.getElementById("visa-customs-list").innerHTML = (data.customs_and_currency || []).map((c) => `<li>${esc(c)}</li>`).join("");

      const pushBtn = document.getElementById("visa-push-checklist-btn");
      if (pushBtn) pushBtn.hidden = latestRequiredDocs.length === 0;

      resultsBox.hidden = false;
      if (statusEl) {
        statusEl.textContent = `Advisory loaded for ${data.destination}.`;
        statusEl.className = "inline-status is-success";
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message || "Could not load visa advisory.";
        statusEl.className = "inline-status is-error";
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Check Rules"; }
    }
  }

  form.addEventListener("submit", runVisaCheck);

  document.getElementById("visa-sync-trip-btn")?.addEventListener("click", () => {
    syncVisaFromTrip();
    runVisaCheck();
  });

  document.getElementById("visa-push-checklist-btn")?.addEventListener("click", () => {
    if (!latestRequiredDocs.length) return;
    const packingGrid = document.getElementById("packing-grid");
    if (!packingGrid) return;

    const card = document.createElement("article");
    card.className = "booking-option-card";
    card.innerHTML = `
      <div>
        <span class="booking-provider">Visa &amp; Border Documents</span>
        <div style="margin-top:0.5rem;">
          ${latestRequiredDocs.map((doc) => `
            <label class="checklist-row">
              <input type="checkbox" />
              <span>${esc(doc)}</span>
            </label>`).join("")}
        </div>
      </div>`;
    packingGrid.prepend(card);
    document.getElementById("companion-hub-section")?.scrollIntoView({ behavior: "smooth" });
    showToast("Added border & visa documents to your Packing Checklist!", "success");
  });

  syncVisaFromTrip();
})();

// --------------------------------------------------------------------------
// PART 5: INSTALLABLE PWA & OFFLINE SERVICE WORKER CONTROLLER
// --------------------------------------------------------------------------
(function initPwaAndOfflineSupport() {
  const installBtn = document.getElementById("pwa-install-btn");
  const offlineBanner = document.getElementById("offline-status-banner");
  const loadPocketBtn = document.getElementById("load-pocket-offline-btn");
  let deferredInstallPrompt = null;

  // 1. Register Offline Service Worker
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // 2. Capture Browser Install Prompt (Chrome, Edge, Android)
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (installBtn) {
      installBtn.hidden = false;
      installBtn.textContent = "Install App";
    }
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (installBtn) installBtn.hidden = true;
    showToast("NOMAD AI installed to your device!", "success");
  });

  installBtn?.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") {
        deferredInstallPrompt = null;
      }
      return;
    }

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) {
      showToast("On iPhone/iPad: tap Share in Safari, then choose 'Add to Home Screen'.", "info");
    } else {
      showToast("Open browser menu (⋮) and choose 'Install NOMAD AI' or 'Add to Home Screen'.", "info");
    }
  });

  // 3. Live Online / Offline Airplane-Mode Detection
  function syncNetworkBanner() {
    if (!offlineBanner) return;
    offlineBanner.hidden = navigator.onLine;
  }

  window.addEventListener("online", () => {
    syncNetworkBanner();
    showToast("Back online — cloud sync restored.", "success");
  });

  window.addEventListener("offline", () => {
    syncNetworkBanner();
    showToast("You are offline. Cached trips & E-Tickets remain available.", "info");
  });

  loadPocketBtn?.addEventListener("click", () => {
    try {
      const raw = localStorage.getItem("nomad_offline_pocket_trip");
      if (!raw) {
        showToast("No Offline Pocket trip saved yet. Click 'Save Offline Pocket' while online.", "error");
        return;
      }
      const savedTrip = JSON.parse(raw);
      if (typeof renderTripWorkspace === "function") {
        renderTripWorkspace(savedTrip);
      } else if (appState) {
        appState.trip = savedTrip;
      }
      document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" });
      showToast(`Loaded ${savedTrip.destination || "saved trip"} from Offline Pocket!`, "success");
    } catch {
      showToast("Could not read Offline Pocket storage.", "error");
    }
  });

  syncNetworkBanner();
})();

// --------------------------------------------------------------------------
// PART 6: QUICK-COMMAND PALETTE (CTRL+K) & CUSTOM TRIP COVER STUDIO
// --------------------------------------------------------------------------
(function initCommandPaletteAndCoverStudio() {
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // =========================================================================
  // A. SPOTLIGHT COMMAND PALETTE (CTRL+K / CMD+K)
  // =========================================================================
  const modal = document.getElementById("command-palette-modal");
  const input = document.getElementById("cmd-palette-input");
  const resultsEl = document.getElementById("cmd-palette-results");
  const openBtn = document.getElementById("open-cmd-palette-btn");
  const closeBtn = document.getElementById("close-cmd-palette-btn");

  let dynamicItems = [];
  let filteredItems = [];
  let selectedIdx = 0;

  const baseCommands = [
    { title: "Trip Architect & Generator", sub: "Create or customize an AI travel itinerary", tag: "Section", run: () => document.getElementById("planner")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Explore Live Escapes", sub: "Browse curated destinations by travel mood", tag: "Section", run: () => document.getElementById("wanderlust-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Smart Destination Matchmaker", sub: "Season & history-aware destination scoring", tag: "Section", run: () => document.getElementById("smart-match-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Bookings & Digital E-Ticket Wallet", sub: "Search flights, trains, hotels & view PNRs", tag: "Section", run: () => document.getElementById("booking-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Budget Burn-Rate & Live FX Converter", sub: "Check category donut chart & currency rates", tag: "Section", run: () => document.getElementById("finance-command-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Visa, Entry & Health Advisory", sub: "Check passport entry rules & border documents", tag: "Section", run: () => document.getElementById("visa-advisory-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Interactive Route Map Studio", sub: "View numbered pins, play route tour & drop pins", tag: "Section", run: () => document.getElementById("map-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Travel Companion Toolkit", sub: "Packing checklist, talking phrasebook & group split", tag: "Section", run: () => document.getElementById("companion-hub-section")?.scrollIntoView({ behavior: "smooth" }) },
    { title: "Open AI Trip Copilot", sub: "Reshape your active schedule with natural language", tag: "Action", run: () => { const d = document.getElementById("copilot-drawer"); if (d) d.hidden = false; } },
    { title: "Share Active Trip Link", sub: "Generate a read-only public URL or WhatsApp link", tag: "Action", run: () => document.getElementById("open-share-trip-btn")?.click() },
    { title: "Customize Trip Cover Banner", sub: "Change the editorial cover photo for your active trip", tag: "Action", run: () => { document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" }); const p = document.getElementById("cover-picker-drawer"); if (p) p.hidden = false; } },
    { title: "Toggle Dark / Light Theme", sub: "Switch between Obsidian Dark and Daylight Editorial", tag: "Action", run: () => document.getElementById("theme-toggle")?.click() },
    { title: "Open My Saved Trips Library", sub: "Load or delete trips stored in PostgreSQL", tag: "Action", run: () => document.getElementById("open-saved-trips-btn")?.click() },
    { title: "Print Travel Dossier / PDF", sub: "Export clean print-ready itinerary & vouchers", tag: "Action", run: () => window.print() },
  ];

  async function refreshDynamicCommands() {
    const extra = [];
    if (appState?.trip?.destination) {
      extra.push({
        title: `Active Trip: ${appState.trip.destination}`,
        sub: `${appState.trip.duration} days · ${appState.trip.currency} ${Number(appState.trip.budget || 0).toLocaleString()}`,
        tag: "Active",
        run: () => document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" }),
      });
    }
    try {
      const [tripsRes, bookRes] = await Promise.all([
        apiRequest("/trips", { method: "GET" }).catch(() => ({ trips: [] })),
        apiRequest("/bookings", { method: "GET" }).catch(() => ({ bookings: [] })),
      ]);
      (tripsRes.trips || []).slice(0, 8).forEach((t) => {
        extra.push({
          title: `Load Trip: ${t.destination}`,
          sub: `${t.duration} days · Starts ${t.start_date}`,
          tag: "Saved Trip",
          run: async () => {
            if (typeof loadTripIntoWorkspace === "function") await loadTripIntoWorkspace(t.id);
            document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" });
          },
        });
      });
      (bookRes.bookings || []).slice(0, 8).forEach((b) => {
        extra.push({
          title: `Ticket ${b.pnr_code}: ${b.title}`,
          sub: `${b.provider} · ${b.travel_date}`,
          tag: "E-Ticket",
          run: () => document.getElementById("booking-section")?.scrollIntoView({ behavior: "smooth" }),
        });
      });
    } catch {}
    dynamicItems = [...extra, ...baseCommands];
  }

  function renderPaletteList(queryText = "") {
    if (!resultsEl) return;
    const q = queryText.trim().toLowerCase();
    const pool = dynamicItems.length ? dynamicItems : baseCommands;
    filteredItems = q
      ? pool.filter((item) => item.title.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q) || item.tag.toLowerCase().includes(q))
      : pool;

    selectedIdx = 0;
    if (!filteredItems.length) {
      resultsEl.innerHTML = `<div class="empty-state"><p>No matching commands, trips, or tickets for "${esc(queryText)}".</p></div>`;
      return;
    }

    resultsEl.innerHTML = filteredItems
      .map(
        (item, idx) => `
        <button type="button" class="cmd-item ${idx === 0 ? "is-selected" : ""}" data-cmd-idx="${idx}" role="option">
          <div>
            <div class="cmd-item-title">${esc(item.title)}</div>
            <div class="cmd-item-sub">${esc(item.sub)}</div>
          </div>
          <span class="cmd-item-tag">${esc(item.tag)}</span>
        </button>`
      )
      .join("");
  }

  function highlightCmdIndex(newIdx) {
    if (!filteredItems.length || !resultsEl) return;
    selectedIdx = (newIdx + filteredItems.length) % filteredItems.length;
    const nodes = resultsEl.querySelectorAll(".cmd-item");
    nodes.forEach((n, i) => n.classList.toggle("is-selected", i === selectedIdx));
    nodes[selectedIdx]?.scrollIntoView({ block: "nearest" });
  }

  function executeCmdIndex(idx) {
    const item = filteredItems[idx];
    if (!item) return;
    closePalette();
    item.run();
  }

  async function openPalette() {
    if (!modal) return;
    modal.hidden = false;
    if (input) {
      input.value = "";
      input.focus();
    }
    renderPaletteList("");
    await refreshDynamicCommands();
    renderPaletteList(input?.value || "");
  }

  function closePalette() {
    if (modal) modal.hidden = true;
  }

  openBtn?.addEventListener("click", openPalette);
  closeBtn?.addEventListener("click", closePalette);
  modal?.addEventListener("click", (e) => { if (e.target === modal) closePalette(); });

  input?.addEventListener("input", () => renderPaletteList(input.value));
  input?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); highlightCmdIndex(selectedIdx + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); highlightCmdIndex(selectedIdx - 1); }
    else if (e.key === "Enter") { e.preventDefault(); executeCmdIndex(selectedIdx); }
    else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  });

  resultsEl?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cmd-idx]");
    if (btn) executeCmdIndex(Number(btn.dataset.cmdIdx));
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (modal && !modal.hidden) closePalette();
      else openPalette();
    }
  });

  // =========================================================================
  // B. CUSTOM TRIP COVER STUDIO
  // =========================================================================
  const COVER_STORAGE_KEY = "nomad_trip_covers_v1";
  const COVER_PRESETS = [
    { id: "himalayas", label: "Himalayan Peaks", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Mount_Everest_as_seen_from_Drukair2_PLW_edit.jpg?width=1400" },
    { id: "kyoto", label: "Kyoto Torii", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Fushimi_Inari_Taisha_shrine_in_Kyoto,_Japan.jpg?width=1400" },
    { id: "amalfi", label: "Amalfi Coast", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Positano_panorama.jpg?width=1400" },
    { id: "alps", label: "Swiss Alps", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Matterhorn_from_Domh%C3%BCtte_-_2.jpg?width=1400" },
    { id: "desert", label: "Desert Dunes", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Erg_Chebbi_Morocco.jpg?width=1400" },
    { id: "lagoon", label: "Island Lagoon", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Bora_Bora_from_air.jpg?width=1400" },
    { id: "aurora", label: "Midnight Aurora", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Polarlicht_2.jpg?width=1400" },
    { id: "paris", label: "Paris Twilight", url: "https://commons.wikimedia.org/wiki/Special:FilePath/Tour_Eiffel_Wikimedia_Commons_(cropped).jpg?width=1400" },
  ];

  function getSavedCovers() {
    try { return JSON.parse(localStorage.getItem(COVER_STORAGE_KEY) || "{}"); }
    catch { return {}; }
  }

  function saveCoverForKey(key, url) {
    const all = getSavedCovers();
    all[key] = url;
    localStorage.setItem(COVER_STORAGE_KEY, JSON.stringify(all));
  }

  const workspaceContainer = document.querySelector("#workspace .container");
  if (workspaceContainer && !document.getElementById("workspace-cover-banner")) {
    const banner = document.createElement("div");
    banner.id = "workspace-cover-banner";
    banner.className = "workspace-cover-banner";
    banner.innerHTML = `
      <img id="workspace-cover-img" src="${COVER_PRESETS[0].url}" alt="Trip editorial cover" />
      <div class="workspace-cover-scrim">
        <div class="workspace-cover-top">
          <span class="status-badge is-active" style="background:rgba(7,11,20,0.65);color:#5eead4;border:1px solid rgba(94,234,212,0.35);">Editorial Edition</span>
          <button type="button" id="toggle-cover-picker-btn" class="btn btn-secondary btn-sm">Customize Cover</button>
        </div>
        <div class="workspace-cover-caption">
          <span id="workspace-cover-eyebrow">Active Journey Dossier</span>
          <h3 id="workspace-cover-title">Your Custom Travel Workspace</h3>
        </div>
      </div>
    `;

    const picker = document.createElement("div");
    picker.id = "cover-picker-drawer";
    picker.className = "cover-picker-drawer";
    picker.hidden = true;
    picker.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
        <strong style="font-size:0.86rem;">Choose Editorial Cover Backdrop</strong>
        <button type="button" id="close-cover-picker-btn" class="btn btn-ghost btn-sm">Done</button>
      </div>
      <div class="cover-presets-grid" id="cover-presets-grid">
        ${COVER_PRESETS.map((p) => `
          <button type="button" class="cover-preset-btn" data-cover-url="${esc(p.url)}" title="${esc(p.label)}">
            <img src="${esc(p.url)}" alt="${esc(p.label)}" loading="lazy" />
            <span>${esc(p.label)}</span>
          </button>`).join("")}
      </div>
      <form id="custom-cover-url-form" style="display:flex;gap:0.45rem;margin-top:0.45rem;">
        <input type="url" id="custom-cover-url-input" placeholder="Or paste any custom cover image URL (https://...)" style="flex:1;font-size:0.82rem;" />
        <button type="submit" class="btn btn-primary btn-sm">Apply URL</button>
      </form>
    `;

    workspaceContainer.prepend(picker);
    workspaceContainer.prepend(banner);

    function syncWorkspaceCover() {
      const trip = appState?.trip;
      const key = trip?.id || trip?.destination || "default";
      const saved = getSavedCovers();
      const destLow = (trip?.destination || "").toLowerCase();

      let chosenUrl = saved[key];
      if (!chosenUrl) {
        if (destLow.includes("japan") || destLow.includes("kyoto") || destLow.includes("tokyo")) chosenUrl = COVER_PRESETS[1].url;
        else if (destLow.includes("italy") || destLow.includes("amalfi") || destLow.includes("rome")) chosenUrl = COVER_PRESETS[2].url;
        else if (destLow.includes("swiss") || destLow.includes("zermatt") || destLow.includes("alps")) chosenUrl = COVER_PRESETS[3].url;
        else if (destLow.includes("paris") || destLow.includes("france")) chosenUrl = COVER_PRESETS[7].url;
        else chosenUrl = COVER_PRESETS[0].url;
      }

      const imgEl = document.getElementById("workspace-cover-img");
      if (imgEl) imgEl.src = chosenUrl;

      const titleEl = document.getElementById("workspace-cover-title");
      const eyeEl = document.getElementById("workspace-cover-eyebrow");
      if (trip?.destination) {
        if (eyeEl) eyeEl.textContent = `${trip.duration}-Day ${trip.travelStyle || "Curated"} Journey`;
        if (titleEl) titleEl.textContent = trip.destination;
      }

      picker.querySelectorAll(".cover-preset-btn").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.coverUrl === chosenUrl);
      });
    }

    document.getElementById("toggle-cover-picker-btn")?.addEventListener("click", () => {
      picker.hidden = !picker.hidden;
    });
    document.getElementById("close-cover-picker-btn")?.addEventListener("click", () => {
      picker.hidden = true;
    });

    picker.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cover-url]");
      if (!btn) return;
      const key = appState?.trip?.id || appState?.trip?.destination || "default";
      saveCoverForKey(key, btn.dataset.coverUrl);
      syncWorkspaceCover();
      showToast("Trip cover backdrop updated!", "success");
    });

    document.getElementById("custom-cover-url-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const urlVal = (document.getElementById("custom-cover-url-input")?.value || "").trim();
      if (!urlVal) return;
      const key = appState?.trip?.id || appState?.trip?.destination || "default";
      saveCoverForKey(key, urlVal);
      syncWorkspaceCover();
      showToast("Custom trip cover applied!", "success");
    });

    // Update cover automatically when trip API calls complete
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (...args) {
      const res = await origFetch(...args);
      try {
        const u = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        if (res.ok && u.includes("/api/trips")) {
          setTimeout(syncWorkspaceCover, 150);
        }
      } catch {}
      return res;
    };

    syncWorkspaceCover();
  }
})();

// PHASE 19: DYNAMIC ANTI-REPEAT RECOMMENDATIONS & ZERO-BROKEN-IMAGE SHIELD
(function initAdvancedRecommendationsAndImageShield() {
  if (window.__nomadRecV2Loaded) return;
  window.__nomadRecV2Loaded = true;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const SAFE_FALLBACK_PHOTOS = [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f6/Mount_Everest_as_seen_from_Drukair2_PLW_edit.jpg/960px-Mount_Everest_as_seen_from_Drukair2_PLW_edit.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Phewa_lake%2C_Pokhara.jpg/960px-Phewa_lake%2C_Pokhara.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/4/42/Fushimi_Inari_Taisha_shrine_in_Kyoto%2C_Japan.jpg/960px-Fushimi_Inari_Taisha_shrine_in_Kyoto%2C_Japan.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/6/60/Matterhorn_from_Domh%C3%BCtte_-_2.jpg/960px-Matterhorn_from_Domh%C3%BCtte_-_2.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/e/e7/Positano_panorama.jpg/960px-Positano_panorama.jpg",
  ];
  const INLINE_SVG_ARTWORK = "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f766e"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="800" height="450" fill="url(#s)"/><circle cx="620" cy="115" r="46" fill="#f59e0b" opacity="0.85"/><polygon points="0,450 230,190 450,450" fill="#1e293b"/><polygon points="270,450 520,160 800,450" fill="#0f172a"/></svg>`
  );

  window.addEventListener("error", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    const attempt = Number(target.dataset.imgRetry || 0);
    if (attempt < SAFE_FALLBACK_PHOTOS.length) {
      target.dataset.imgRetry = String(attempt + 1);
      const nextUrl = SAFE_FALLBACK_PHOTOS[attempt % SAFE_FALLBACK_PHOTOS.length];
      if (target.src !== nextUrl) { target.src = nextUrl; return; }
    }
    if (target.src !== INLINE_SVG_ARTWORK) target.src = INLINE_SVG_ARTWORK;
  }, true);

  const heroImg = document.querySelector(".hero-cinema-bg img");
  if (heroImg && heroImg.src.includes("Special:FilePath")) heroImg.src = SAFE_FALLBACK_PHOTOS[0];

  const SEEN_KEY = "nomad_seen_destinations_v2";
  const getSeenList = () => { try { const a = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };
  const recordSeen = (items) => {
    const merged = Array.from(new Set([...(items || []).map((i) => i.destination).filter(Boolean), ...getSeenList()])).slice(0, 20);
    localStorage.setItem(SEEN_KEY, JSON.stringify(merged));
  };
  const makeSeed = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  function buildCard(item, idx) {
    const dest = item.destination || "Kyoto, Japan";
    const imgUrl = item.image_url || SAFE_FALLBACK_PHOTOS[idx % SAFE_FALLBACK_PHOTOS.length];
    const highlights = Array.isArray(item.highlights) ? item.highlights.slice(0, 3) : [];
    return `
      <article class="rec-card-v2">
        <div class="rec-card-media">
          <img src="${esc(imgUrl)}" alt="${esc(dest)}" loading="lazy" />
          <div class="rec-card-scrim">
            <div class="rec-badges-top">
              <span class="rec-match-pill">${Number(item.match_score || 95)}% Match</span>
              <span class="rec-season-pill">${esc(item.best_season || "Year-Round")}</span>
            </div>
            <div class="rec-media-title">
              <small>${esc(item.vibe || item.mood || "Curated Escape")}</small>
              <h3>${esc(dest)}</h3>
            </div>
          </div>
        </div>
        <div class="rec-card-body">
          <p class="rec-reason-text">${esc(item.reason || "")}</p>
          ${highlights.length ? `<ul class="rec-highlights-list">${highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
          <div class="rec-card-footer">
            <span class="rec-cost-tag">~$${Number(item.est_daily_usd || 110)}/day</span>
            <div class="rec-card-actions">
              <button type="button" class="btn btn-primary btn-sm" data-plan-rec="${esc(dest)}">Plan Trip</button>
              <button type="button" class="btn btn-secondary btn-sm" data-like-rec="${esc(dest)}">More Like This</button>
              <button type="button" class="btn btn-ghost btn-sm" data-swap-rec="${esc(dest)}">Swap</button>
            </div>
          </div>
        </div>
      </article>`;
  }

  const wanderGrid = document.getElementById("wanderlust-grid");
  let currentMood = "all";

  async function loadFreshExplore({ mood = currentMood, like = "", reset = false } = {}) {
    if (!wanderGrid) return;
    currentMood = mood;
    if (reset) localStorage.removeItem(SEEN_KEY);

    if (!document.getElementById("rec-fresh-bar")) {
      const bar = document.createElement("div");
      bar.id = "rec-fresh-bar";
      bar.className = "rec-fresh-bar";
      bar.innerHTML = `<span id="rec-fresh-meta" class="rec-fresh-meta">Loading fresh destinations...</span><div style="display:flex;gap:0.45rem;flex-wrap:wrap;"><button type="button" id="shuffle-fresh-recs-btn" class="btn btn-primary btn-sm">&#8635; Shuffle Fresh Picks</button><button type="button" id="reset-seen-recs-btn" class="btn btn-ghost btn-sm">Reset History</button></div>`;
      wanderGrid.parentNode.insertBefore(bar, wanderGrid);
    }

    const meta = document.getElementById("rec-fresh-meta");
    if (meta) meta.textContent = like ? `Finding destinations similar to ${like}...` : "Curating brand-new destinations...";
    wanderGrid.innerHTML = Array.from({ length: 6 }, () => `<div class="postcard-skeleton" style="height:340px;"></div>`).join("");

    try {
      const qs = new URLSearchParams({ mood, exclude: getSeenList().join(","), like, seed: makeSeed(), limit: "6" });
      const data = await apiRequest(`/recommendations/fresh?${qs.toString()}`, { method: "GET" });
      const items = data.recommendations || [];
      recordSeen(items);
      wanderGrid.innerHTML = items.map((it, i) => buildCard(it, i)).join("");
      if (meta) meta.textContent = like ? `Showing ${items.length} escapes inspired by ${like}` : `Showing ${items.length} fresh picks (${getSeenList().length} recent places rotated)`;
    } catch (err) {
      if (meta) meta.textContent = err.message || "Could not load recommendations.";
    }
  }

  const smartGrid = document.getElementById("smart-match-grid");
  async function runSmartMatch() {
    if (!smartGrid) return;
    smartGrid.innerHTML = Array.from({ length: 3 }, () => `<div class="postcard-skeleton" style="height:330px;"></div>`).join("");
    try {
      const data = await apiRequest("/recommendations/smart-match", {
        method: "POST",
        body: JSON.stringify({
          mood: "all",
          budget: Number(document.getElementById("smart-budget-input")?.value || appState?.trip?.budget || 1500),
          currency: document.getElementById("smart-currency-select")?.value || appState?.trip?.currency || "USD",
          travel_style: document.getElementById("smart-style-select")?.value || appState?.trip?.travel_style || "balanced",
          history: appState?.trip?.destination ? [appState.trip.destination] : [],
          exclude: getSeenList(),
          seed: makeSeed(),
          limit: 6,
        }),
      });
      const items = data.recommendations || [];
      recordSeen(items);
      smartGrid.innerHTML = items.map((it, i) => buildCard(it, i)).join("");
    } catch {}
  }

  document.getElementById("wanderlust-section")?.addEventListener("click", (e) => {
    const moodBtn = e.target.closest("[data-mood]");
    if (moodBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      document.querySelectorAll("#wanderlust-section [data-mood]").forEach((b) => b.classList.remove("is-active"));
      moodBtn.classList.add("is-active");
      loadFreshExplore({ mood: moodBtn.dataset.mood || "all" });
      return;
    }
    if (e.target.closest("#shuffle-fresh-recs-btn")) loadFreshExplore({ mood: currentMood });
    if (e.target.closest("#reset-seen-recs-btn")) {
      loadFreshExplore({ mood: currentMood, reset: true });
      showToast("Recommendation history reset!", "info");
    }
  }, true);

  document.addEventListener("click", async (e) => {
    const planBtn = e.target.closest("[data-plan-rec]");
    if (planBtn) {
      const dest = planBtn.dataset.planRec;
      const destInput = document.getElementById("destination-input") || document.querySelector('input[name="destination"]');
      if (destInput) { destInput.value = dest; destInput.dispatchEvent(new Event("input", { bubbles: true })); }
      document.getElementById("planner")?.scrollIntoView({ behavior: "smooth" });
      showToast(`Selected ${dest} — click Generate Trip!`, "success");
      return;
    }
    const likeBtn = e.target.closest("[data-like-rec]");
    if (likeBtn) {
      loadFreshExplore({ mood: "all", like: likeBtn.dataset.likeRec });
      document.getElementById("wanderlust-section")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const swapBtn = e.target.closest("[data-swap-rec]");
    if (swapBtn) {
      const card = swapBtn.closest(".rec-card-v2");
      if (!card) return;
      swapBtn.disabled = true;
      swapBtn.textContent = "...";
      try {
        const qs = new URLSearchParams({ mood: currentMood, exclude: Array.from(new Set([swapBtn.dataset.swapRec, ...getSeenList()])).join(","), seed: makeSeed(), limit: "1" });
        const data = await apiRequest(`/recommendations/fresh?${qs.toString()}`, { method: "GET" });
        const next = data.recommendations?.[0];
        if (next) { recordSeen([next]); card.outerHTML = buildCard(next, Math.floor(Math.random() * 5)); }
      } catch { swapBtn.disabled = false; swapBtn.textContent = "Swap"; }
    }
  });

  document.getElementById("run-smart-match-btn")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    runSmartMatch();
  }, true);

  loadFreshExplore({ mood: "all" });
  runSmartMatch();
})();

// PHASE 20: STUDIO VIEW ROUTER & SPATIAL WORKSPACE CONTROLLER
(function initStudioStageArchitecture() {
  if (window.__nomadStudioArchitectureLoaded) return;
  window.__nomadStudioArchitectureLoaded = true;

  const stageHints = {
    studio: "Trip Architect, Day-by-Day Timeline & Full-Width Route Map Studio",
    discover: "Explore Fresh Escapes, Smart Matchmaker & Side-by-Side Comparison",
    bookings: "Simulated Flight, Rail & Hotel Search + Digital E-Ticket Wallet",
    toolkit: "Budget Burn-Rate, Live FX, Visa Advisory, Packing, Phrasebook & Group Split",
    all: "Showing all NOMAD AI modules in continuous scroll mode",
  };

  function setStudioStage(stageName, scrollTargetId = null) {
    const valid = stageHints[stageName] ? stageName : "studio";
    document.body.setAttribute("data-studio-view", valid);

    document.querySelectorAll(".studio-stage-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.stage === valid);
    });

    const hintEl = document.getElementById("studio-stage-hint");
    if (hintEl) hintEl.textContent = stageHints[valid];

    if (valid === "studio" || valid === "all") {
      setTimeout(() => window.dispatchEvent(new Event("resize")), 120);
    }

    if (scrollTargetId) {
      setTimeout(() => {
        document.getElementById(scrollTargetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  }

  // Click handler for Studio Stage Bar pills
  document.getElementById("studio-stage-bar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-stage]");
    if (!btn) return;
    setStudioStage(btn.dataset.stage, "studio-stage-bar");
  });

  // Automatically switch to the right Studio View when user clicks any anchor link or mobile dock icon
  document.addEventListener("click", (e) => {
    const link = e.target.closest('a[href^="#"], [data-target]');
    if (!link) return;
    const raw = (link.getAttribute("href") || link.dataset.target || "").replace("#", "");
    if (!raw) return;

    if (["workspace", "map-section"].includes(raw)) {
      setStudioStage("studio", raw);
    } else if (["wanderlust-section", "smart-match-section", "compare-section", "comparison-section"].includes(raw)) {
      setStudioStage("discover", raw);
    } else if (["booking-section", "bookings-section"].includes(raw)) {
      setStudioStage("bookings", raw);
    } else if (["finance-command-section", "visa-advisory-section", "companion-hub-section"].includes(raw)) {
      setStudioStage("toolkit", raw);
    }
  }, true);

  // Switch automatically to Trip & Map Studio whenever a new trip is generated or loaded
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (res.ok && url.includes("/api/trips") && !url.includes("/map") && !url.includes("/finance-summary")) {
        const current = document.body.getAttribute("data-studio-view");
        if (current && current !== "studio" && current !== "all") {
          setStudioStage("studio", "workspace");
        } else {
          setTimeout(() => window.dispatchEvent(new Event("resize")), 150);
        }
      }
    } catch {}
    return res;
  };

  // Start in clean, uncluttered Trip & Map Studio view
  setStudioStage("studio");
})();

// UPGRADE 1: LIVE DESTINATION WEATHER & GOLDEN-HOUR STRIP
(function initDestinationWeatherStrip() {
  if (window.__nomadWeatherStripLoaded) return;
  window.__nomadWeatherStripLoaded = true;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const workspaceContainer = document.querySelector("#workspace .container");
  if (!workspaceContainer) return;

  const stripEl = document.createElement("div");
  stripEl.id = "workspace-weather-strip";
  stripEl.className = "workspace-weather-strip";
  stripEl.innerHTML = `<div class="weather-strip-top"><div class="weather-strip-title"><strong>Loading destination forecast &amp; golden-hour telemetry...</strong></div></div>`;

  const coverBanner = document.getElementById("workspace-cover-banner");
  const coverDrawer = document.getElementById("cover-picker-drawer");
  if (coverDrawer && coverDrawer.nextSibling) {
    workspaceContainer.insertBefore(stripEl, coverDrawer.nextSibling);
  } else if (coverBanner && coverBanner.nextSibling) {
    workspaceContainer.insertBefore(stripEl, coverBanner.nextSibling);
  } else {
    workspaceContainer.prepend(stripEl);
  }

  let lastLoadedKey = "";

  async function refreshWeatherStrip(force = false) {
    const dest = (
      appState?.trip?.destination ||
      document.getElementById("destination-input")?.value ||
      "Kathmandu, Nepal"
    ).trim();
    const days = Math.min(5, Math.max(1, Number(appState?.trip?.duration || 5)));
    const key = `${dest.toLowerCase()}:${days}`;
    if (!force && key === lastLoadedKey) return;
    lastLoadedKey = key;

    try {
      const qs = new URLSearchParams({ destination: dest, days: String(days) });
      const data = await apiRequest(`/weather/forecast?${qs.toString()}`, { method: "GET" });
      const dayItems = Array.isArray(data.days) ? data.days : [];
      const rainyDay = dayItems.find((d) => d.is_rainy);

      const rainActionBtn = rainyDay
        ? `<button type="button" class="btn btn-secondary btn-sm" data-copilot-rain-day="${rainyDay.trip_day}">Re-Plan Day ${rainyDay.trip_day} for Rain</button>`
        : "";

      stripEl.innerHTML = `
        <div class="weather-strip-top">
          <div class="weather-strip-title">
            <span class="status-badge is-active">${data.source === "live-meteo" ? "Live Weather" : "Seasonal Forecast"}</span>
            <strong>${esc(data.resolved_name || dest)}</strong>
          </div>
          <div class="weather-astro-pills">
            <span class="astro-pill">Sunrise ${esc(data.sunrise || "06:15")}</span>
            <span class="astro-pill">Sunset ${esc(data.sunset || "18:05")}</span>
            <span class="astro-pill">Golden Hour ${esc(data.golden_hour || "17:15–18:05")}</span>
            ${rainActionBtn}
          </div>
        </div>
        <div class="weather-days-row">
          ${dayItems
            .map(
              (d) => `
              <div class="weather-day-tile ${d.is_rainy ? "is-rainy" : ""}">
                <div class="weather-day-head">
                  <span>Day ${d.trip_day} · ${esc(d.day_name)}</span>
                  <span class="weather-badge-code">${esc(d.badge || "SUN")}</span>
                </div>
                <div class="weather-temp-row">${d.temp_max_c}&deg;C <small>/ ${d.temp_min_c}&deg;C</small></div>
                <div class="weather-cond-row">
                  <span>${esc(d.condition)}</span>
                  <span>Rain ${d.rain_prob}%</span>
                </div>
              </div>`
            )
            .join("")}
        </div>
      `;
    } catch {
      stripEl.innerHTML = `<div class="weather-strip-top"><div class="weather-strip-title"><strong>Weather telemetry ready — generate or select a trip to view local forecast.</strong></div></div>`;
    }
  }

  // Bridge Rainy-Day button directly into the AI Trip Copilot drawer
  stripEl.addEventListener("click", (e) => {
    const rainBtn = e.target.closest("[data-copilot-rain-day]");
    if (!rainBtn) return;
    const dayNum = rainBtn.dataset.copilotRainDay;
    const drawer = document.getElementById("copilot-drawer");
    const input = document.getElementById("copilot-input");
    if (drawer) drawer.hidden = false;
    if (input) {
      input.value = `Day ${dayNum} has high rain probability — replace outdoor activities on Day ${dayNum} with indoor museums, cafes, and covered cultural spots.`;
      input.focus();
    }
    showToast(`AI Copilot pre-loaded for rainy Day ${dayNum} — click Apply!`, "info");
  });

  // Refresh weather automatically when a trip is generated or loaded
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (res.ok && url.includes("/api/trips") && !url.includes("/weather")) {
        setTimeout(() => refreshWeatherStrip(false), 200);
      }
    } catch {}
    return res;
  };

  refreshWeatherStrip(true);
})();

// UPGRADE 2: CALENDAR SYNC (.ICS EXPORT) & 1-CLICK STARTER BLUEPRINTS
(function initCalendarSyncAndBlueprints() {
  if (window.__nomadUpgrade2Loaded) return;
  window.__nomadUpgrade2Loaded = true;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // =========================================================================
  // 1. RFC 5545 CALENDAR SYNC (.ICS FILE GENERATOR)
  // =========================================================================
  const toolbar = document.querySelector(".workspace-toolbar");
  if (toolbar && !document.getElementById("export-ics-calendar-btn")) {
    const icsBtn = document.createElement("button");
    icsBtn.type = "button";
    icsBtn.id = "export-ics-calendar-btn";
    icsBtn.className = "btn btn-secondary btn-sm";
    icsBtn.textContent = "Add to Calendar (.ics)";
    toolbar.appendChild(icsBtn);
  }

  function escapeIcsText(str) {
    return String(str ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  function resolveTimeWindow(slotText) {
    const low = String(slotText || "").toLowerCase();
    if (low.includes("morning")) return ["090000", "113000"];
    if (low.includes("afternoon")) return ["133000", "160000"];
    if (low.includes("evening") || low.includes("night")) return ["183000", "210000"];
    return ["100000", "120000"];
  }

  function formatIcsDateOffset(baseDateStr, dayOffset) {
    const base = baseDateStr ? new Date(`${baseDateStr}T00:00:00`) : new Date();
    if (Number.isNaN(base.getTime())) {
      const fallback = new Date();
      fallback.setDate(fallback.getDate() + dayOffset);
      return fallback.toISOString().slice(0, 10).replace(/-/g, "");
    }
    base.setDate(base.getDate() + Math.max(0, dayOffset));
    const y = base.getFullYear();
    const m = String(base.getMonth() + 1).padStart(2, "0");
    const d = String(base.getDate()).padStart(2, "0");
    return `${y}${m}${d}`;
  }

  function downloadTripIcsFile() {
    const trip = appState?.trip;
    if (!trip || !trip.destination) {
      showToast("Generate or load a trip first to export its calendar.", "error");
      return;
    }

    const activities = Array.isArray(trip.activities) ? trip.activities : [];
    if (!activities.length) {
      showToast("Add at least one activity to your itinerary before exporting.", "error");
      return;
    }

    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//NOMAD AI//Editorial Travel Studio//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${escapeIcsText(`${trip.destination} — NOMAD AI Itinerary`)}`,
    ];

    activities.forEach((act, idx) => {
      const dayNum = Math.max(1, Number(act.day || 1));
      const dateCompact = formatIcsDateOffset(trip.start_date, dayNum - 1);
      const [startHHMMSS, endHHMMSS] = resolveTimeWindow(act.time_slot);
      const uid = `nomad-${trip.id || "trip"}-${act.id || idx}-${idx}@nomad-ai.app`;
      const summary = `[Day ${dayNum}] ${act.title || "Planned Stop"}`;
      const desc = `Category: ${(act.category || "activities").toUpperCase()} | Time Block: ${act.time_slot || "Flexible"} | Est. Cost: ${trip.currency || "USD"} ${Number(act.cost || 0).toLocaleString()} | Planned with NOMAD AI`;

      lines.push(
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${dateCompact}T${startHHMMSS}`,
        `DTEND:${dateCompact}T${endHHMMSS}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(trip.destination)}`,
        `DESCRIPTION:${escapeIcsText(desc)}`,
        "END:VEVENT"
      );
    });

    lines.push("END:VCALENDAR");

    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug = String(trip.destination)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "itinerary";

    const a = document.createElement("a");
    a.href = url;
    a.download = `nomad-ai-${slug}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showToast(`Exported ${activities.length} calendar events for ${trip.destination}!`, "success");
  }

  document.getElementById("export-ics-calendar-btn")?.addEventListener("click", downloadTripIcsFile);

  // =========================================================================
  // 2. 1-CLICK STARTER BLUEPRINTS IN TRIP ARCHITECT
  // =========================================================================
  const STARTER_BLUEPRINTS = [
    {
      label: "Kyoto Heritage & Tea",
      tag: "5D · Culture",
      origin: "New Delhi",
      destination: "Kyoto, Japan",
      duration: 5,
      budget: 1350,
      currency: "USD",
      style: "culture",
      prompt: "Dawn shrine walks in Fushimi Inari, Arashiyama bamboo grove, traditional matcha tea ceremony, and Nishiki Market street food.",
    },
    {
      label: "Pokhara Himalayan Escape",
      tag: "4D · Adventure",
      origin: "Patna",
      destination: "Pokhara, Nepal",
      duration: 4,
      budget: 32000,
      currency: "INR",
      style: "adventure",
      prompt: "Sarangkot Annapurna sunrise viewpoint, Phewa Lake boating, World Peace Pagoda hike, and lakeside cafes.",
    },
    {
      label: "Swiss Scenic Rail",
      tag: "5D · Nature",
      origin: "London",
      destination: "Zermatt, Switzerland",
      duration: 5,
      budget: 2400,
      currency: "USD",
      style: "nature",
      prompt: "Gornergrat mountain railway, Matterhorn Glacier Paradise, alpine lake reflection trail, and Swiss fondue evening.",
    },
    {
      label: "Bali Coastal & Temples",
      tag: "6D · Relax",
      origin: "Bengaluru",
      destination: "Ubud & Nusa Penida, Bali",
      duration: 6,
      budget: 78000,
      currency: "INR",
      style: "relaxation",
      prompt: "Tegallalang rice terraces, Tirta Empul water temple, Uluwatu cliff sunset, and Nusa Penida coastal viewpoints.",
    },
  ];

  const plannerForm = document.querySelector("#planner form");
  if (plannerForm && !document.getElementById("planner-blueprints-bar")) {
    const bpBar = document.createElement("div");
    bpBar.id = "planner-blueprints-bar";
    bpBar.className = "planner-blueprints-bar";
    bpBar.innerHTML = `
      <span class="planner-blueprints-label">1-Click Starter Blueprints</span>
      <div class="planner-blueprints-pills">
        ${STARTER_BLUEPRINTS.map(
          (bp, idx) => `
          <button type="button" class="blueprint-chip" data-bp-idx="${idx}">
            <span>${esc(bp.label)}</span>
            <small>${esc(bp.tag)}</small>
          </button>`
        ).join("")}
      </div>
    `;
    plannerForm.appendChild(bpBar);

    bpBar.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-bp-idx]");
      if (!chip) return;
      const bp = STARTER_BLUEPRINTS[Number(chip.dataset.bpIdx)];
      if (!bp) return;

      const setField = (selector, val) => {
        const el = plannerForm.querySelector(selector);
        if (!el) return;
        if (el.tagName === "SELECT") {
          const hasOpt = Array.from(el.options).some((o) => o.value.toLowerCase() === String(val).toLowerCase());
          if (hasOpt) el.value = val;
        } else {
          el.value = String(val);
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };

      setField('#origin-input, [name="origin"]', bp.origin);
      setField('#destination-input, [name="destination"]', bp.destination);
      setField('#duration-input, [name="duration"]', bp.duration);
      setField('#budget-input, [name="budget"]', bp.budget);
      setField('#currency-select, [name="currency"]', bp.currency);
      setField('#travel-style-select, [name="travel_style"]', bp.style);
      setField('#prompt-input, [name="prompt"]', bp.prompt);

      const startEl = plannerForm.querySelector('#start-date-input, [name="start_date"]');
      if (startEl && !startEl.value) {
        const nextWeek = new Date();
        nextWeek.setDate(nextWeek.getDate() + 7);
        startEl.value = nextWeek.toISOString().slice(0, 10);
      }

      showToast(`Launching ${bp.label} blueprint...`, "info");
      if (typeof plannerForm.requestSubmit === "function") {
        plannerForm.requestSubmit();
      } else {
        plannerForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      }
    });
  }
})();

// UPGRADE 3: INLINE ACTIVITY EDITOR & DAILY PACING INDICATOR
(function initInlineEditorAndDailyPacing() {
  if (window.__nomadUpgrade3Loaded) return;
  window.__nomadUpgrade3Loaded = true;

  const listEl = document.getElementById("itinerary-list");
  if (!listEl) return;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function getPacingMeta(stopCount) {
    if (stopCount >= 5) return { label: `Packed Day (${stopCount} stops)`, cls: "is-packed" };
    if (stopCount >= 3) return { label: `Balanced Pace (${stopCount} stops)`, cls: "is-balanced" };
    return { label: `Relaxed Pace (${stopCount} stop${stopCount === 1 ? "" : "s"})`, cls: "is-relaxed" };
  }

  function applyPacingAndEditControls() {
    const items = Array.from(listEl.querySelectorAll(".itinerary-item"));
    if (!items.length) return;

    // Count stops per day
    const countsByDay = {};
    items.forEach((li, idx) => {
      const act = appState?.trip?.activities?.[idx];
      const dayNum = Number(li.dataset.tlDay || act?.day || 1);
      li.dataset.tlDay = String(dayNum);
      if (act?.id && !li.dataset.activityId) {
        li.dataset.activityId = act.id;
      }
      countsByDay[dayNum] = (countsByDay[dayNum] || 0) + 1;
    });

    // Attach Pacing Pill to each Day Header
    listEl.querySelectorAll(".timeline-day-header").forEach((header) => {
      const match = header.textContent.match(/DAY\s+(\d+)/i);
      const dayNum = match ? Number(match[1]) : 1;
      const meta = getPacingMeta(countsByDay[dayNum] || 1);

      let pill = header.querySelector(".pacing-pill");
      if (!pill) {
        pill = document.createElement("span");
        const subEl = header.querySelector(".timeline-day-subtotal");
        if (subEl) header.insertBefore(pill, subEl);
        else header.appendChild(pill);
      }
      pill.className = `pacing-pill ${meta.cls}`;
      pill.textContent = meta.label;
    });

    // Ensure every timeline item has an Edit button
    items.forEach((li) => {
      const ctrl = li.querySelector(".timeline-item-controls");
      if (ctrl && !ctrl.querySelector("[data-tl-edit]")) {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "tl-move-btn";
        editBtn.setAttribute("data-tl-edit", "1");
        editBtn.title = "Edit activity inline";
        editBtn.textContent = "Edit";
        ctrl.prepend(editBtn);
      }
    });
  }

  function openInlineEditor(li) {
    const existingForm = li.querySelector(".inline-act-editor");
    if (existingForm) {
      existingForm.remove();
      return;
    }

    const items = Array.from(listEl.querySelectorAll(".itinerary-item"));
    const idx = items.indexOf(li);
    const actId = li.dataset.activityId;
    const actObj =
      (appState?.trip?.activities || []).find((a) => a.id === actId) ||
      appState?.trip?.activities?.[idx] || {
        id: actId,
        day: Number(li.dataset.tlDay || 1),
        title: li.querySelector("h4, .activity-title, strong")?.textContent?.trim() || "Planned Stop",
        time_slot: "Flexible",
        category: li.dataset.cat || "activities",
        cost: 0,
      };

    const slots = ["Morning", "Afternoon", "Evening", "Flexible"];
    const cats = [
      { val: "activities", label: "Activities" },
      { val: "food", label: "Food & Dining" },
      { val: "transport", label: "Transport" },
      { val: "accommodation", label: "Accommodation" },
    ];

    const form = document.createElement("form");
    form.className = "inline-act-editor";
    form.innerHTML = `
      <input type="text" name="edit_title" value="${esc(actObj.title)}" placeholder="Activity title" required />
      <select name="edit_slot" aria-label="Time slot">
        ${slots.map((s) => `<option value="${s}" ${String(actObj.time_slot).toLowerCase() === s.toLowerCase() ? "selected" : ""}>${s}</option>`).join("")}
      </select>
      <select name="edit_cat" aria-label="Category">
        ${cats.map((c) => `<option value="${c.val}" ${String(actObj.category).toLowerCase() === c.val ? "selected" : ""}>${c.label}</option>`).join("")}
      </select>
      <input type="number" name="edit_cost" min="0" step="any" value="${Number(actObj.cost || 0)}" placeholder="Cost" />
      <div class="inline-act-editor-actions">
        <button type="submit" class="btn btn-primary btn-sm">Save</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cancel-inline-edit="1">Cancel</button>
      </div>
    `;

    form.addEventListener("click", (ev) => ev.stopPropagation());
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();

      const newTitle = form.elements.edit_title.value.trim();
      const newSlot = form.elements.edit_slot.value;
      const newCat = form.elements.edit_cat.value;
      const newCost = Math.max(0, Number(form.elements.edit_cost.value || 0));
      if (!newTitle) return;

      const saveBtn = form.querySelector('button[type="submit"]');
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "..."; }

      try {
        if (actObj.id) {
          await apiRequest(`/activities/${encodeURIComponent(actObj.id)}`, {
            method: "PATCH",
            body: JSON.stringify({
              title: newTitle,
              time_slot: newSlot,
              category: newCat,
              cost: newCost,
            }),
          });
        }

        if (appState?.trip?.id && typeof loadTripIntoWorkspace === "function") {
          await loadTripIntoWorkspace(appState.trip.id);
        } else {
          if (actObj) {
            actObj.title = newTitle;
            actObj.time_slot = newSlot;
            actObj.category = newCat;
            actObj.cost = newCost;
          }
          form.remove();
        }

        setTimeout(applyPacingAndEditControls, 140);
        showToast("Activity updated!", "success");
      } catch (err) {
        showToast(err.message || "Could not update activity.", "error");
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Save"; }
      }
    });

    li.appendChild(form);
    form.elements.edit_title.focus();
  }

  listEl.addEventListener("click", (e) => {
    const cancelBtn = e.target.closest("[data-cancel-inline-edit]");
    if (cancelBtn) {
      e.stopPropagation();
      cancelBtn.closest(".inline-act-editor")?.remove();
      return;
    }

    const editBtn = e.target.closest("[data-tl-edit]");
    if (editBtn) {
      e.stopPropagation();
      const li = editBtn.closest(".itinerary-item");
      if (li) openInlineEditor(li);
      return;
    }

    if (e.target.closest("[data-tl-move]")) {
      setTimeout(applyPacingAndEditControls, 120);
    }
  });

  listEl.addEventListener("change", (e) => {
    if (e.target.closest(".tl-day-select")) {
      setTimeout(applyPacingAndEditControls, 120);
    }
  });

  // Refresh badges & Edit buttons safely after trip/activity API calls
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (res.ok && (url.includes("/api/trips") || url.includes("/api/activities"))) {
        setTimeout(applyPacingAndEditControls, 180);
      }
    } catch {}
    return res;
  };

  setTimeout(applyPacingAndEditControls, 220);
})();

// UPGRADE 4: PERSISTENT ACTIVE-TRIP SWITCHER & DAILY TRAVEL NOTES
(function initActiveTripSwitcherAndNotes() {
  if (window.__nomadUpgrade4Loaded) return;
  window.__nomadUpgrade4Loaded = true;

  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // =========================================================================
  // 1. PERSISTENT ACTIVE-TRIP SWITCHER IN STUDIO WORKSPACE BAR
  // =========================================================================
  const stageInner = document.querySelector("#studio-stage-bar .studio-stage-inner");
  let tripSelectEl = null;

  if (stageInner && !document.getElementById("studio-trip-switcher")) {
    const hintEl = document.getElementById("studio-stage-hint");
    if (hintEl) hintEl.style.display = "none";

    const switcher = document.createElement("div");
    switcher.id = "studio-trip-switcher";
    switcher.className = "studio-trip-switcher";
    switcher.innerHTML = `
      <span class="studio-trip-dot" aria-hidden="true"></span>
      <label for="studio-active-trip-select">Active Trip</label>
      <select id="studio-active-trip-select" aria-label="Switch active saved trip">
        <option value="">No trip selected</option>
      </select>
    `;
    stageInner.appendChild(switcher);
    tripSelectEl = document.getElementById("studio-active-trip-select");
  }

  async function refreshSwitcherOptions() {
    if (!tripSelectEl) return;
    try {
      const res = await apiRequest("/trips", { method: "GET" });
      const trips = Array.isArray(res.trips) ? res.trips : [];
      const activeId = appState?.trip?.id || "";

      if (!trips.length && !activeId) {
        tripSelectEl.innerHTML = `<option value="">Generate or load a trip</option>`;
        return;
      }

      const list = [...trips];
      if (activeId && !list.some((t) => t.id === activeId) && appState?.trip) {
        list.unshift(appState.trip);
      }

      tripSelectEl.innerHTML = list
        .map((t) => {
          const label = `${t.destination} (${t.duration}d · ${t.start_date || ""})`;
          return `<option value="${esc(t.id)}" ${t.id === activeId ? "selected" : ""}>${esc(label)}</option>`;
        })
        .join("");
    } catch {
      if (appState?.trip?.id) {
        tripSelectEl.innerHTML = `<option value="${esc(appState.trip.id)}" selected>${esc(appState.trip.destination)}</option>`;
      }
    }
  }

  tripSelectEl?.addEventListener("change", async (e) => {
    const chosenId = e.target.value;
    if (!chosenId || chosenId === appState?.trip?.id) return;
    try {
      if (typeof loadTripIntoWorkspace === "function") {
        await loadTripIntoWorkspace(chosenId);
      }
      await loadNotesForActiveTrip();
      showToast(`Switched active trip to ${appState?.trip?.destination || "selected trip"}!`, "success");
    } catch (err) {
      showToast(err.message || "Could not switch trip.", "error");
    }
  });

  // =========================================================================
  // 2. AUTO-SAVING TRIP NOTES & QUICK MEMO PAD
  // =========================================================================
  const workspaceGrid = document.querySelector("#workspace .workspace-grid");
  const targetParent = workspaceGrid?.children?.[1] || workspaceGrid || document.querySelector("#workspace .container");

  let notesTextarea = null;
  let notesStatusEl = null;
  let saveDebounceTimer = null;
  let loadedNotesTripId = null;

  if (targetParent && !document.getElementById("workspace-notes-card")) {
    const notesCard = document.createElement("div");
    notesCard.id = "workspace-notes-card";
    notesCard.className = "workspace-notes-card";
    notesCard.innerHTML = `
      <div class="notes-card-header">
        <div>
          <span class="eyebrow" style="margin-bottom:0.25rem;">Travel Scratchpad</span>
          <h3>Trip Notes, Gate &amp; Check-In Codes</h3>
        </div>
        <span id="notes-save-badge" class="notes-save-badge">Synced</span>
      </div>
      <div class="notes-quick-chips" id="notes-quick-chips">
        <button type="button" class="mood-pill" data-note-snippet="Flight / Gate: ">+ Gate / PNR</button>
        <button type="button" class="mood-pill" data-note-snippet="Hotel Check-In &amp; Wi-Fi: ">+ Hotel Code</button>
        <button type="button" class="mood-pill" data-note-snippet="Local Driver / Guide Contact: ">+ Local Contact</button>
        <button type="button" class="mood-pill" data-note-snippet="Must-Try Dish / Cafe: ">+ Food Memo</button>
      </div>
      <textarea id="workspace-notes-textarea" class="notes-textarea" placeholder="Jot down flight gate numbers, hotel lockbox codes, emergency contacts, or daily travel notes..."></textarea>
    `;
    targetParent.appendChild(notesCard);

    notesTextarea = document.getElementById("workspace-notes-textarea");
    notesStatusEl = document.getElementById("notes-save-badge");
  }

  function localNoteKey(tripId) {
    return `nomad_trip_note_${tripId || "draft"}`;
  }

  async function loadNotesForActiveTrip() {
    if (!notesTextarea) return;
    const tripId = appState?.trip?.id || "draft";
    if (tripId === loadedNotesTripId) return;
    loadedNotesTripId = tripId;

    const cachedLocal = localStorage.getItem(localNoteKey(tripId)) || "";
    notesTextarea.value = cachedLocal;

    if (tripId === "draft") {
      if (notesStatusEl) notesStatusEl.textContent = "Saved locally";
      return;
    }

    if (notesStatusEl) notesStatusEl.textContent = "Loading...";
    try {
      const res = await apiRequest(`/trips/${encodeURIComponent(tripId)}/notes`, { method: "GET" });
      const cloudText = res.content ?? "";
      notesTextarea.value = cloudText || cachedLocal;
      localStorage.setItem(localNoteKey(tripId), notesTextarea.value);
      if (notesStatusEl) notesStatusEl.textContent = "Cloud Synced";
    } catch {
      if (notesStatusEl) notesStatusEl.textContent = "Offline Backup Ready";
    }
  }

  async function persistCurrentNotes() {
    if (!notesTextarea) return;
    const tripId = appState?.trip?.id || "draft";
    const textVal = notesTextarea.value;
    localStorage.setItem(localNoteKey(tripId), textVal);

    if (tripId === "draft") {
      if (notesStatusEl) notesStatusEl.textContent = "Saved locally";
      return;
    }

    if (notesStatusEl) notesStatusEl.textContent = "Saving...";
    try {
      await apiRequest(`/trips/${encodeURIComponent(tripId)}/notes`, {
        method: "PUT",
        body: JSON.stringify({ content: textVal }),
      });
      if (notesStatusEl) notesStatusEl.textContent = "Cloud Synced";
    } catch {
      if (notesStatusEl) notesStatusEl.textContent = "Saved locally";
    }
  }

  notesTextarea?.addEventListener("input", () => {
    if (notesStatusEl) notesStatusEl.textContent = "Typing...";
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(persistCurrentNotes, 700);
  });

  document.getElementById("notes-quick-chips")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-note-snippet]");
    if (!chip || !notesTextarea) return;
    const snippet = chip.dataset.noteSnippet || "";
    const prefix = notesTextarea.value && !notesTextarea.value.endsWith("\n") ? "\n" : "";
    notesTextarea.value += `${prefix}${snippet}`;
    notesTextarea.focus();
    notesTextarea.dispatchEvent(new Event("input", { bubbles: true }));
  });

  // Keep switcher & notes synced whenever trips are created, loaded, or deleted
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args) {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (res.ok && url.includes("/api/trips") && !url.includes("/notes") && !url.includes("/weather") && !url.includes("/map") && !url.includes("/finance-summary")) {
        setTimeout(() => {
          refreshSwitcherOptions();
          loadNotesForActiveTrip();
        }, 200);
      }
    } catch {}
    return res;
  };

  refreshSwitcherOptions();
  loadNotesForActiveTrip();
})();

// PERFORMANCE & GLITCH FIXES: REQUEST COALESCER, ASYNC IMAGES & MAP RECOVERY
(function initNomadPerformanceAndGlitchFixes() {
  if (window.__nomadPerfPatchLoaded) return;
  window.__nomadPerfPatchLoaded = true;

  // 1. In-Flight GET Request Coalescer (eliminates duplicate concurrent /api/trips calls)
  const inFlightGets = new Map();
  const recentGetCache = new Map();
  const baseFetch = window.fetch.bind(window);

  window.fetch = function (input, init) {
    const method = (init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
    const url = typeof input === "string" ? input : input?.url || "";

    const isCoalesceTarget =
      method === "GET" &&
      url.includes("/api/") &&
      !url.includes("/recommendations/fresh") &&
      !url.includes("/map/geocode");

    if (!isCoalesceTarget) {
      return baseFetch(input, init);
    }

    const now = Date.now();
    const cached = recentGetCache.get(url);
    if (cached && now - cached.ts < 450) {
      return Promise.resolve(cached.res.clone());
    }

    if (inFlightGets.has(url)) {
      return inFlightGets.get(url).then((res) => res.clone());
    }

    const reqPromise = baseFetch(input, init)
      .then((res) => {
        if (res.ok) {
          recentGetCache.set(url, { ts: Date.now(), res: res.clone() });
        }
        return res;
      })
      .finally(() => {
        inFlightGets.delete(url);
      });

    inFlightGets.set(url, reqPromise);
    return reqPromise.then((res) => res.clone());
  };

  // 2. Fix Leaflet Map Gray/Blank Tiles When Switching Back to Trip & Map Studio
  function refreshMapViewport() {
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      setTimeout(() => window.dispatchEvent(new Event("resize")), 180);
    });
  }

  new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.attributeName === "data-studio-view") {
        const view = document.body.getAttribute("data-studio-view");
        if (view === "studio" || view === "all") {
          refreshMapViewport();
        }
      }
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["data-studio-view"] });

  // 3. Enforce Non-Blocking Async Image Decoding Across Existing & New Images
  function optimizeImages(root = document) {
    root.querySelectorAll("img:not([decoding])").forEach((img) => {
      img.decoding = "async";
    });
  }
  optimizeImages();
  setInterval(() => optimizeImages(), 3000);
})();
