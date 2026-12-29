/* ==========================================================================
   TripSplit Matrix v6 — Client-Side Engine + Cross-Device Cloud Sync
   - Integer minor units (paise/cents) prevent floating-point drift.
   - Equal split distributes remainder units across included people so
     sum(shares) always equals the column bill total exactly.
   - Optional Firebase Realtime Database REST + EventSource sync keeps edits
     updated across your laptop and phone with zero build tools or backend.
   - Falls back cleanly to localStorage when offline or in local-only mode.
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "tripsplit_matrix_v1";
  const CLOUD_OVERRIDE_KEY = "tripsplit_cloud_cfg_v1";
  const BUILTIN_CLOUD_CONFIG = {
    firebaseDatabaseUrl: "https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app",
    workspaceId: "default",
  };
  const CLIENT_ID = `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  // -------- Utilities --------
  const uid = (prefix) =>
    `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const toPaise = (val) => {
    const num = Number.parseFloat(val);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.round(num * 100);
  };

  const fromPaise = (paise) => paise / 100;

  const formatMoney = (paise, currency, showSign = false) => {
    const abs = Math.abs(paise) / 100;
    const locale = currency === "₹" ? "en-IN" : "en-US";
    const formatted = abs.toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (showSign) {
      if (paise > 0) return `+${currency}${formatted}`;
      if (paise < 0) return `-${currency}${formatted}`;
    }
    return `${paise < 0 ? "-" : ""}${currency}${formatted}`;
  };

  const escapeAttr = (str) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const escapeHtml = escapeAttr;

  const csvCell = (val) => {
    let s = String(val ?? "");
    const isPlainNumber = /^-?\d+(\.\d+)?$/.test(s);
    if (!isPlainNumber && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };

  const sanitizeKey = (raw, fallback = "default") => {
    const cleaned = String(raw || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60);
    return cleaned.length >= 2 ? cleaned : fallback;
  };

  const normalizeDbUrl = (raw) => {
    let url = String(raw || "").trim();
    if (!url) return "";
    url = url.replace(/\/+$/, "");
    // Remove accidental trailing .json if pasted from console
    url = url.replace(/\.json$/i, "");
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        return "";
      }
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
    } catch (_) {
      return "";
    }
  };

  // UTF-8 safe base64 helpers for legacy/local shareable URL hash
  const encodeTripToHash = (trip) => {
    const json = JSON.stringify(trip);
    const bytes = new TextEncoder().encode(json);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };

  const decodeTripFromHash = (b64url) => {
    let b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  };

  // -------- Sample Trip Data --------
  function createSampleTrip() {
    const p1 = { id: "p_rahul", name: "Rahul" };
    const p2 = { id: "p_priya", name: "Priya" };
    const p3 = { id: "p_kiran", name: "Kiran" };
    const p4 = { id: "p_sneha", name: "Sneha" };

    return {
      id: uid("trip"),
      name: "Bangalore Weekend Trip",
      currency: "₹",
      people: [p1, p2, p3, p4],
      expenses: [
        {
          id: "e_bus",
          name: "Bus to Bangalore",
          mode: "equal",
          totalPaise: 240000,
          paidBy: p1.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: true,
            [p4.id]: false,
          },
          customPaise: {},
        },
        {
          id: "e_food",
          name: "Food",
          mode: "custom",
          totalPaise: 112000,
          paidBy: p2.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: false,
            [p4.id]: true,
          },
          customPaise: {
            [p1.id]: 42000,
            [p2.id]: 32000,
            [p3.id]: 0,
            [p4.id]: 38000,
          },
        },
        {
          id: "e_hotel",
          name: "Hotel Stay",
          mode: "equal",
          totalPaise: 400000,
          paidBy: p3.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: true,
            [p4.id]: true,
          },
          customPaise: {},
        },
      ],
    };
  }

  function createEmptyTrip(name = "New Trip", currency = "₹", fixedId = "") {
    return {
      id: fixedId || uid("trip"),
      name,
      currency,
      people: [
        { id: uid("p"), name: "Person 1" },
        { id: uid("p"), name: "Person 2" },
      ],
      expenses: [
        {
          id: uid("e"),
          name: "Bus to Bangalore",
          mode: "equal",
          totalPaise: 0,
          paidBy: "",
          included: {},
          customPaise: {},
        },
      ],
    };
  }

  // Guards against missing arrays/objects (Firebase RTDB strips empty {} and [])
  function normalizeTrip(trip) {
    if (!trip || typeof trip !== "object") trip = createEmptyTrip();
    trip.id = typeof trip.id === "string" && trip.id ? trip.id : uid("trip");
    trip.currency = trip.currency || "₹";
    trip.name = typeof trip.name === "string" && trip.name.trim() ? trip.name : "Untitled Trip";
    trip.people = Array.isArray(trip.people)
      ? trip.people.filter(Boolean)
      : trip.people && typeof trip.people === "object"
        ? Object.values(trip.people).filter(Boolean)
        : [];
    trip.expenses = Array.isArray(trip.expenses)
      ? trip.expenses.filter(Boolean)
      : trip.expenses && typeof trip.expenses === "object"
        ? Object.values(trip.expenses).filter(Boolean)
        : [];

    trip.expenses.forEach((exp) => {
      exp.id = typeof exp.id === "string" && exp.id ? exp.id : uid("e");
      exp.name = typeof exp.name === "string" ? exp.name : "Expense";
      exp.mode = exp.mode === "custom" ? "custom" : "equal";
      const parsedTotal = Number(exp.totalPaise);
      exp.totalPaise = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? Math.round(parsedTotal) : 0;
      exp.paidBy = trip.people.some((p) => p.id === exp.paidBy) ? exp.paidBy : "";
      exp.included = exp.included && typeof exp.included === "object" ? exp.included : {};
      exp.customPaise = exp.customPaise && typeof exp.customPaise === "object" ? exp.customPaise : {};

      trip.people.forEach((p) => {
        if (typeof exp.included[p.id] !== "boolean") exp.included[p.id] = true;
        const parsedCustom = Number(exp.customPaise[p.id]);
        exp.customPaise[p.id] = Number.isFinite(parsedCustom) && parsedCustom >= 0 ? Math.round(parsedCustom) : 0;
      });
    });

    return trip;
  }

  function normalizeWorkspace(raw) {
    if (!raw || typeof raw !== "object") return null;
    const rawTrips = Array.isArray(raw.trips)
      ? raw.trips
      : raw.trips && typeof raw.trips === "object"
        ? Object.values(raw.trips)
        : [];
    const trips = rawTrips.filter(Boolean).map(normalizeTrip);
    if (trips.length === 0) return null;
    const activeTripId = trips.some((t) => t.id === raw.activeTripId)
      ? raw.activeTripId
      : trips[0].id;
    return {
      activeTripId,
      trips,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
      updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : "",
    };
  }

  // -------- State & Cloud Configuration --------
  let state = {
    activeTripId: "",
    trips: [],
    updatedAt: 0,
  };

  const urlParams = new URLSearchParams(window.location.search);
  const rawRoomParam = urlParams.get("trip");
  const ROOM_TRIP_ID = rawRoomParam ? sanitizeKey(rawRoomParam, "") : "";

  const cloud = {
    dbUrl: "",
    workspaceId: "default",
    source: "none", // "config" | "browser" | "none"
    enabled: false,
    eventSource: null,
    pushTimer: null,
    isPushing: false,
    hasPendingPush: false,
    pendingRemote: null,
    lastStatus: "local",
    lastError: "",
  };

  function resolveCloudConfig() {
    const fileCfg = window.TRIPSPLIT_CONFIG || {};
    const fileUrl = normalizeDbUrl(fileCfg.firebaseDatabaseUrl);
    if (fileUrl) {
      cloud.dbUrl = fileUrl;
      cloud.workspaceId = sanitizeKey(fileCfg.workspaceId, "default");
      cloud.source = "config";
      cloud.enabled = true;
      return;
    }

    // Fallback built-in URL protects against stale cached or missing config.js
    const builtinUrl = normalizeDbUrl(BUILTIN_CLOUD_CONFIG.firebaseDatabaseUrl);
    if (builtinUrl) {
      cloud.dbUrl = builtinUrl;
      cloud.workspaceId = sanitizeKey(fileCfg.workspaceId || BUILTIN_CLOUD_CONFIG.workspaceId, "default");
      cloud.source = "config";
      cloud.enabled = true;
      return;
    }

    try {
      const browserCfg = JSON.parse(localStorage.getItem(CLOUD_OVERRIDE_KEY) || "null");
      const browserUrl = browserCfg ? normalizeDbUrl(browserCfg.firebaseDatabaseUrl) : "";
      if (browserUrl) {
        cloud.dbUrl = browserUrl;
        cloud.workspaceId = sanitizeKey(browserCfg.workspaceId, "default");
        cloud.source = "browser";
        cloud.enabled = true;
        return;
      }
    } catch (_) {
      // ignore
    }

    cloud.dbUrl = "";
    cloud.workspaceId = sanitizeKey(fileCfg.workspaceId, "default");
    cloud.source = "none";
    cloud.enabled = false;
  }

  function cloudEndpointUrl() {
    if (!cloud.enabled) return "";
    if (ROOM_TRIP_ID) {
      return `${cloud.dbUrl}/trips/${encodeURIComponent(ROOM_TRIP_ID)}.json`;
    }
    return `${cloud.dbUrl}/workspaces/${encodeURIComponent(cloud.workspaceId)}.json`;
  }

  function setSyncBadge(kind, text, title) {
    cloud.lastStatus = kind;
    const badge = document.getElementById("saveIndicator");
    if (!badge) return;
    badge.className = `save-badge is-${kind}`;
    badge.textContent = text;
    if (title) badge.title = title;
  }

  function updateCloudChrome() {
    const syncBtn = document.getElementById("syncNowBtn");
    const footerNote = document.getElementById("footerStorageNote");
    const roomBanner = document.getElementById("roomBanner");
    const switcherWrap = document.getElementById("tripSwitcherWrap");

    if (ROOM_TRIP_ID) {
      roomBanner.classList.remove("hidden");
      switcherWrap.classList.add("hidden");
    } else {
      roomBanner.classList.add("hidden");
      switcherWrap.classList.remove("hidden");
    }

    if (cloud.enabled) {
      syncBtn.classList.remove("hidden");
      footerNote.innerHTML = ROOM_TRIP_ID
        ? `Live-synced to cloud for trip room <code>${escapeHtml(ROOM_TRIP_ID)}</code> (with local offline cache).`
        : `Live-synced to cloud workspace <code>${escapeHtml(cloud.workspaceId)}</code> (with local offline cache). Any laptop or phone opening this link gets the latest saved trips.`;
    } else {
      syncBtn.classList.add("hidden");
      footerNote.innerHTML = `Data is currently saved only in this browser (<code>localStorage</code>). Click <strong>Cloud Sync</strong> or set <code>config.js</code> to sync across your laptop and phone.`;
    }
  }

  // -------- Local Storage --------
  function loadLocalState() {
    // Check legacy hash share link first
    if (window.location.hash && window.location.hash.startsWith("#trip=")) {
      try {
        const raw = window.location.hash.slice(6);
        const shared = normalizeTrip(decodeTripFromHash(raw));
        shared.id = uid("trip");
        try {
          const existing = normalizeWorkspace(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"));
          if (existing) state.trips = existing.trips;
        } catch (_) {
          // ignore
        }
        state.trips.unshift(shared);
        state.activeTripId = shared.id;
        state.updatedAt = Date.now();
        saveLocalImmediate();
        history.replaceState(null, "", window.location.pathname + window.location.search);
        setTimeout(() => showToast(`Loaded shared trip: "${shared.name}"`), 200);
        return;
      } catch (err) {
        console.warn("Could not parse shared link:", err);
      }
    }

    try {
      const saved = normalizeWorkspace(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"));
      if (saved) {
        state = saved;
        return;
      }
    } catch (_) {
      // fall through
    }

    const sample = ROOM_TRIP_ID
      ? normalizeTrip(createEmptyTrip("Shared Trip", "₹", ROOM_TRIP_ID))
      : normalizeTrip(createSampleTrip());
    state = {
      activeTripId: sample.id,
      trips: [sample],
      updatedAt: 0,
    };
    saveLocalImmediate();
  }

  function saveLocalImmediate() {
    if (ROOM_TRIP_ID) return; // Don't overwrite the user's main local trip list with a single shared room
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      setSyncBadge("error", "Storage full", "Browser localStorage is full");
    }
  }

  let localSaveTimer = null;
  function saveState({ immediate = false, skipCloud = false } = {}) {
    if (!skipCloud) {
      state.updatedAt = Date.now();
      cloud.hasPendingPush = cloud.enabled;
    }

    const commitLocal = () => {
      saveLocalImmediate();
      if (!cloud.enabled) {
        setSyncBadge("local", "Saved locally", `Saved in this browser at ${new Date().toLocaleTimeString()}`);
      }
    };

    if (immediate) {
      commitLocal();
    } else {
      if (!cloud.enabled) setSyncBadge("syncing", "Saving…");
      clearTimeout(localSaveTimer);
      localSaveTimer = setTimeout(commitLocal, 150);
    }

    if (cloud.enabled && !skipCloud) {
      setSyncBadge("syncing", "Syncing…", "Waiting to save edits to cloud");
      scheduleCloudPush(immediate ? 0 : 450);
    }
  }

  // -------- Cloud Sync Engine (Firebase RTDB REST + EventSource SSE) --------
  function buildCloudPayload() {
    if (ROOM_TRIP_ID) {
      const trip = activeTrip();
      return {
        ...trip,
        id: ROOM_TRIP_ID,
        updatedAt: state.updatedAt || Date.now(),
        updatedBy: CLIENT_ID,
      };
    }
    return {
      activeTripId: state.activeTripId,
      trips: state.trips,
      updatedAt: state.updatedAt || Date.now(),
      updatedBy: CLIENT_ID,
    };
  }

  function scheduleCloudPush(delayMs = 450) {
    if (!cloud.enabled) return;
    clearTimeout(cloud.pushTimer);
    if (delayMs === 0) {
      pushToCloud();
    } else {
      cloud.pushTimer = setTimeout(pushToCloud, delayMs);
    }
  }

  async function pushToCloud({ silent = false } = {}) {
    if (!cloud.enabled) return false;
    if (cloud.isPushing) {
      cloud.hasPendingPush = true;
      return false;
    }

    const url = cloudEndpointUrl();
    const payload = buildCloudPayload();
    cloud.isPushing = true;
    cloud.hasPendingPush = false;
    setSyncBadge("syncing", "Syncing…", "Saving changes to cloud database");

    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const hint = res.status === 401 || res.status === 403
          ? " — check Firebase Realtime Database Rules"
          : "";
        throw new Error(`HTTP ${res.status} (${res.statusText || "Request failed"})${hint}`);
      }
      cloud.lastError = "";
      state.updatedAt = payload.updatedAt;
      saveLocalImmediate();
      setSyncBadge(
        "cloud",
        "Synced",
        `Synced to cloud at ${new Date().toLocaleTimeString()}`
      );
      if (!silent) showToast("Saved & synced across devices");
      return true;
    } catch (err) {
      cloud.hasPendingPush = true;
      cloud.lastError = err && err.message ? err.message : "Network error";
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      setSyncBadge(
        isOffline ? "offline" : "error",
        isOffline ? "Offline (local)" : "Sync error",
        `Could not reach cloud: ${cloud.lastError}`
      );
      if (!silent) showToast(`Sync failed: ${cloud.lastError}`);
      return false;
    } finally {
      cloud.isPushing = false;
      if (cloud.hasPendingPush && navigator.onLine !== false && !cloud.lastError) {
        scheduleCloudPush(400);
      }
    }
  }

  function isMatrixFieldFocused() {
    const active = document.activeElement;
    if (!active) return false;
    if (active.id === "tripNameInput") return true;
    return Boolean(
      active.closest &&
        active.closest("#splitMatrix") &&
        (active.tagName === "INPUT" || active.tagName === "SELECT" || active.tagName === "TEXTAREA")
    );
  }

  function applyRemoteData(rawData, { forceSwitchTrip = false, fromBoot = false } = {}) {
    if (!rawData || typeof rawData !== "object") return false;
    if (!fromBoot && rawData.updatedBy === CLIENT_ID) return false;

    const remoteUpdatedAt = Number.isFinite(rawData.updatedAt) ? rawData.updatedAt : 0;
    if (!fromBoot && !forceSwitchTrip && remoteUpdatedAt > 0 && remoteUpdatedAt < state.updatedAt) {
      return false;
    }

    if (cloud.hasPendingPush && !fromBoot) {
      // Preserve unsaved local edits while offline
      return false;
    }

    if (!fromBoot && isMatrixFieldFocused()) {
      cloud.pendingRemote = rawData;
      return false;
    }

    if (ROOM_TRIP_ID) {
      const trip = normalizeTrip({ ...rawData, id: ROOM_TRIP_ID });
      state = {
        activeTripId: ROOM_TRIP_ID,
        trips: [trip],
        updatedAt: remoteUpdatedAt || Date.now(),
      };
    } else {
      const ws = normalizeWorkspace(rawData);
      if (!ws) return false;
      const prevActive = state.activeTripId;
      const keepLocalActive =
        !forceSwitchTrip && !fromBoot && ws.trips.some((t) => t.id === prevActive);
      state = {
        activeTripId: keepLocalActive ? prevActive : ws.activeTripId,
        trips: ws.trips,
        updatedAt: ws.updatedAt || Date.now(),
      };
      saveLocalImmediate();
    }

    renderTripSelector();
    renderMatrixFull();
    setSyncBadge("cloud", "Synced", `Updated from cloud at ${new Date().toLocaleTimeString()}`);
    return true;
  }

  async function pullFromCloud({ fromBoot = false, forceSwitchTrip = false, seedIfEmpty = true } = {}) {
    if (!cloud.enabled) return false;
    const url = cloudEndpointUrl();
    setSyncBadge("syncing", fromBoot ? "Loading…" : "Checking…", "Fetching latest saved data from cloud");

    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        const hint = res.status === 401 || res.status === 403
          ? " — check Firebase Realtime Database Rules"
          : "";
        throw new Error(`HTTP ${res.status} (${res.statusText || "Request failed"})${hint}`);
      }
      const data = await res.json();
      cloud.lastError = "";

      if (data === null) {
        // Brand-new empty cloud path — seed it with current local state
        if (seedIfEmpty) {
          return await pushToCloud({ silent: true });
        }
        setSyncBadge("cloud", "Synced", "Connected to cloud (empty path)");
        return true;
      }

      const applied = applyRemoteData(data, { forceSwitchTrip, fromBoot });
      if (applied || (!cloud.hasPendingPush && !cloud.pendingRemote)) {
        setSyncBadge("cloud", "Synced", `Synced with cloud at ${new Date().toLocaleTimeString()}`);
      }
      return true;
    } catch (err) {
      cloud.lastError = err && err.message ? err.message : "Network error";
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      setSyncBadge(
        isOffline ? "offline" : "error",
        isOffline ? "Offline (local)" : "Sync error",
        `Could not reach cloud: ${cloud.lastError}`
      );
      return false;
    }
  }

  function disconnectRealtimeStream() {
    if (cloud.eventSource) {
      cloud.eventSource.close();
      cloud.eventSource = null;
    }
  }

  function connectRealtimeStream() {
    disconnectRealtimeStream();
    if (!cloud.enabled || typeof EventSource === "undefined") return;

    try {
      const es = new EventSource(cloudEndpointUrl());
      cloud.eventSource = es;

      const handleEvent = (ev) => {
        if (!ev || !ev.data) return;
        try {
          const msg = JSON.parse(ev.data);
          if (!msg) return;
          if (msg.path === "/") {
            if (msg.data && typeof msg.data === "object") {
              applyRemoteData(msg.data);
            }
          } else {
            // Partial update on a sub-path — fetch full object safely
            pullFromCloud({ fromBoot: false, seedIfEmpty: false });
          }
        } catch (_) {
          // ignore malformed keep-alive payloads
        }
      };

      es.addEventListener("put", handleEvent);
      es.addEventListener("patch", handleEvent);
      es.onerror = () => {
        // EventSource auto-reconnects; reflect warning only if offline
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setSyncBadge("offline", "Offline (local)", "Waiting for internet connection");
        }
      };
    } catch (_) {
      // Fallback relies on manual/focus pull
    }
  }

  async function initCloudSync({ isInitialBoot = false } = {}) {
    updateCloudChrome();
    if (!cloud.enabled) {
      disconnectRealtimeStream();
      setSyncBadge("local", "Local only", "Saved only in this browser");
      return;
    }

    await pullFromCloud({
      fromBoot: isInitialBoot,
      forceSwitchTrip: isInitialBoot,
      seedIfEmpty: true,
    });
    connectRealtimeStream();
  }

  function activeTrip() {
    return state.trips.find((t) => t.id === state.activeTripId) || state.trips[0];
  }

  // -------- Core Calculation Engine --------
  function computeTripMath(trip) {
    const personShares = {};
    const personPaid = {};
    trip.people.forEach((p) => {
      personShares[p.id] = 0;
      personPaid[p.id] = 0;
    });

    const columnResults = {};
    let grandTotalPaise = 0;
    let totalPaidPaise = 0;
    const unassignedExpenses = [];
    const mismatchExpenses = [];
    const emptyIncludedExpenses = [];

    trip.expenses.forEach((exp) => {
      const includedPeople = trip.people.filter((p) => exp.included[p.id] !== false);
      const cellShares = {};
      let colTotalPaise = 0;
      const expectedBillPaise = exp.totalPaise || 0;
      let diffPaise = 0;

      if (exp.mode === "equal") {
        if (includedPeople.length > 0 && expectedBillPaise > 0) {
          const base = Math.floor(expectedBillPaise / includedPeople.length);
          const rem = expectedBillPaise - base * includedPeople.length;
          includedPeople.forEach((p, idx) => {
            const share = base + (idx < rem ? 1 : 0);
            cellShares[p.id] = share;
            personShares[p.id] += share;
            colTotalPaise += share;
          });
        } else if (includedPeople.length === 0 && expectedBillPaise > 0) {
          emptyIncludedExpenses.push(exp.name);
        }
        trip.people.forEach((p) => {
          if (cellShares[p.id] === undefined) cellShares[p.id] = 0;
        });
      } else {
        trip.people.forEach((p) => {
          if (exp.included[p.id] !== false) {
            const val = exp.customPaise[p.id] || 0;
            cellShares[p.id] = val;
            personShares[p.id] += val;
            colTotalPaise += val;
          } else {
            cellShares[p.id] = 0;
          }
        });
        if (expectedBillPaise > 0) {
          diffPaise = colTotalPaise - expectedBillPaise;
          if (diffPaise !== 0) {
            mismatchExpenses.push({ name: exp.name, diffPaise });
          }
        }
        if (includedPeople.length === 0 && expectedBillPaise > 0) {
          emptyIncludedExpenses.push(exp.name);
        }
      }

      if (colTotalPaise > 0) {
        if (exp.paidBy && personPaid[exp.paidBy] !== undefined) {
          personPaid[exp.paidBy] += colTotalPaise;
          totalPaidPaise += colTotalPaise;
        } else {
          unassignedExpenses.push(exp.name);
        }
      }

      grandTotalPaise += colTotalPaise;

      columnResults[exp.id] = {
        cellShares,
        colTotalPaise,
        expectedBillPaise,
        diffPaise,
        includedCount: includedPeople.length,
      };
    });

    const sumRowTotals = trip.people.reduce((acc, p) => acc + personShares[p.id], 0);
    const personNet = {};
    trip.people.forEach((p) => {
      personNet[p.id] = personPaid[p.id] - personShares[p.id];
    });

    const settlements = [];
    const canSettle =
      unassignedExpenses.length === 0 &&
      emptyIncludedExpenses.length === 0 &&
      grandTotalPaise === totalPaidPaise;

    if (canSettle && grandTotalPaise > 0) {
      const debtors = [];
      const creditors = [];
      trip.people.forEach((p) => {
        const net = personNet[p.id];
        if (net < 0) debtors.push({ id: p.id, name: p.name, amount: -net });
        else if (net > 0) creditors.push({ id: p.id, name: p.name, amount: net });
      });
      debtors.sort((a, b) => b.amount - a.amount);
      creditors.sort((a, b) => b.amount - a.amount);

      let i = 0;
      let j = 0;
      while (i < debtors.length && j < creditors.length) {
        const pay = Math.min(debtors[i].amount, creditors[j].amount);
        if (pay > 0) {
          settlements.push({
            from: debtors[i].name,
            to: creditors[j].name,
            amountPaise: pay,
          });
        }
        debtors[i].amount -= pay;
        creditors[j].amount -= pay;
        if (debtors[i].amount === 0) i++;
        if (creditors[j].amount === 0) j++;
      }
    }

    return {
      columnResults,
      personShares,
      personPaid,
      personNet,
      grandTotalPaise,
      totalPaidPaise,
      sumRowTotals,
      isReconciled: sumRowTotals === grandTotalPaise,
      unassignedExpenses,
      mismatchExpenses,
      emptyIncludedExpenses,
      canSettle,
      settlements,
    };
  }

  // -------- Rendering --------
  function renderTripSelector() {
    const select = document.getElementById("tripSelect");
    select.innerHTML = state.trips
      .map(
        (t) =>
          `<option value="${escapeAttr(t.id)}" ${
            t.id === state.activeTripId ? "selected" : ""
          }>${escapeHtml(t.name)}</option>`
      )
      .join("");

    const trip = activeTrip();
    document.getElementById("tripNameInput").value = trip.name;
    document.getElementById("currencySelect").value = trip.currency;
    document.getElementById("deleteTripBtn").disabled = state.trips.length <= 1;
  }

  function renderMatrixFull() {
    const trip = activeTrip();
    const cur = trip.currency;
    const thead = document.getElementById("matrixHead");
    const tbody = document.getElementById("matrixBody");
    const tfoot = document.getElementById("matrixFoot");
    const emptyState = document.getElementById("emptyState");
    const emptyStateText = document.getElementById("emptyStateText");
    const tableWrap = document.getElementById("tableScrollWrap");

    if (trip.people.length === 0 || trip.expenses.length === 0) {
      tableWrap.classList.add("hidden");
      emptyState.classList.remove("hidden");
      emptyStateText.textContent =
        trip.people.length === 0
          ? "No people added yet. Click “+ Add Person” to add travelers."
          : "No expenses added yet. Click “+ Add Expense” to add a column like Bus to Bangalore or Food.";
      thead.innerHTML = "";
      tbody.innerHTML = "";
      tfoot.innerHTML = "";
      updateCalculatedDom();
      return;
    }

    tableWrap.classList.remove("hidden");
    emptyState.classList.add("hidden");

    const payerOptionsHtml = (selectedId) =>
      `<option value="">Unassigned</option>` +
      trip.people
        .map(
          (p) =>
            `<option value="${escapeAttr(p.id)}" ${
              p.id === selectedId ? "selected" : ""
            }>${escapeHtml(p.name)}</option>`
        )
        .join("");

    // HEAD
    let headHtml = `<tr>
      <th class="col-person">Person / Expense &rarr;</th>`;

    trip.expenses.forEach((exp) => {
      const billVal = exp.totalPaise > 0 ? fromPaise(exp.totalPaise).toFixed(2) : "";
      const isEqual = exp.mode === "equal";
      headHtml += `
        <th class="col-expense" data-exp-col="${escapeAttr(exp.id)}">
          <div class="exp-header-top">
            <input
              type="text"
              class="exp-name-input"
              data-action="rename-expense"
              data-exp-id="${escapeAttr(exp.id)}"
              value="${escapeAttr(exp.name)}"
              aria-label="Expense name"
            />
            <button
              type="button"
              class="icon-btn"
              data-action="delete-expense"
              data-exp-id="${escapeAttr(exp.id)}"
              title="Remove expense column"
              aria-label="Remove ${escapeAttr(exp.name)}"
            >&times;</button>
          </div>

          <div class="exp-controls">
            <div class="mode-toggle" role="group" aria-label="Split mode for ${escapeAttr(exp.name)}">
              <button
                type="button"
                class="mode-btn ${isEqual ? "active" : ""}"
                data-action="set-mode"
                data-mode="equal"
                data-exp-id="${escapeAttr(exp.id)}"
              >Equal</button>
              <button
                type="button"
                class="mode-btn ${!isEqual ? "active" : ""}"
                data-action="set-mode"
                data-mode="custom"
                data-exp-id="${escapeAttr(exp.id)}"
              >Custom</button>
            </div>

            <div class="exp-input-row">
              <label for="bill_${escapeAttr(exp.id)}">${isEqual ? "Total bill" : "Bill (check)"}</label>
              <input
                id="bill_${escapeAttr(exp.id)}"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                class="header-num-input"
                data-action="edit-bill"
                data-exp-id="${escapeAttr(exp.id)}"
                value="${billVal}"
              />
            </div>

            <div class="exp-input-row">
              <label for="payer_${escapeAttr(exp.id)}">Paid by</label>
              <select
                id="payer_${escapeAttr(exp.id)}"
                class="header-select"
                data-action="edit-payer"
                data-exp-id="${escapeAttr(exp.id)}"
              >${payerOptionsHtml(exp.paidBy)}</select>
            </div>

            <div class="exp-mini-actions">
              <button type="button" class="link-btn-dark" data-action="include-all" data-exp-id="${escapeAttr(exp.id)}">All</button>
              <button type="button" class="link-btn-dark" data-action="exclude-all" data-exp-id="${escapeAttr(exp.id)}">None</button>
              ${
                !isEqual
                  ? `<button type="button" class="link-btn-dark" data-action="fill-equal-custom" data-exp-id="${escapeAttr(exp.id)}" title="Split the bill total equally into the custom boxes">Fill equal</button>`
                  : `<span style="font-size:0.71rem;color:#94a3b8;">Default split</span>`
              }
            </div>
          </div>
        </th>`;
    });

    headHtml += `
      <th class="col-total-share">Person Share<br/><small style="font-weight:400;opacity:0.8;">Row Total</small></th>
      <th class="col-paid">Paid</th>
      <th class="col-net">Net Balance<br/><small style="font-weight:400;opacity:0.8;">Paid &minus; Share</small></th>
    </tr>`;
    thead.innerHTML = headHtml;

    // BODY
    let bodyHtml = "";
    trip.people.forEach((person) => {
      bodyHtml += `<tr class="person-row" data-person-row="${escapeAttr(person.id)}">
        <td class="col-person">
          <div class="person-cell-inner">
            <input
              type="text"
              class="person-name-input"
              data-action="rename-person"
              data-person-id="${escapeAttr(person.id)}"
              value="${escapeAttr(person.name)}"
              aria-label="Person name"
            />
            <button
              type="button"
              class="icon-btn"
              data-action="delete-person"
              data-person-id="${escapeAttr(person.id)}"
              title="Remove person"
              aria-label="Remove ${escapeAttr(person.name)}"
            >&times;</button>
          </div>
        </td>`;

      trip.expenses.forEach((exp) => {
        const isInc = exp.included[person.id] !== false;
        const cellKey = `${exp.id}__${person.id}`;
        if (exp.mode === "equal") {
          bodyHtml += `
            <td class="${isInc ? "" : "cell-excluded"}" data-cell-td="${escapeAttr(cellKey)}">
              <div class="cell-inner">
                <input
                  type="checkbox"
                  class="cell-check"
                  data-action="toggle-include"
                  data-exp-id="${escapeAttr(exp.id)}"
                  data-person-id="${escapeAttr(person.id)}"
                  ${isInc ? "checked" : ""}
                  title="${isInc ? "Included — uncheck to exclude" : "Excluded — check to include"}"
                  aria-label="Include ${escapeAttr(person.name)} in ${escapeAttr(exp.name)}"
                />
                <span class="cell-share-text" data-cell-share="${escapeAttr(cellKey)}">
                  ${isInc ? `${escapeHtml(cur)}0.00` : "Excluded"}
                </span>
              </div>
            </td>`;
        } else {
          const customVal =
            exp.customPaise[person.id] > 0 ? fromPaise(exp.customPaise[person.id]).toFixed(2) : "";
          bodyHtml += `
            <td class="${isInc ? "" : "cell-excluded"}" data-cell-td="${escapeAttr(cellKey)}">
              <div class="cell-inner">
                <input
                  type="checkbox"
                  class="cell-check"
                  data-action="toggle-include"
                  data-exp-id="${escapeAttr(exp.id)}"
                  data-person-id="${escapeAttr(person.id)}"
                  ${isInc ? "checked" : ""}
                  title="${isInc ? "Included — uncheck to exclude" : "Excluded — check to include"}"
                  aria-label="Include ${escapeAttr(person.name)} in ${escapeAttr(exp.name)}"
                />
                <div class="custom-amount-wrap">
                  <span class="currency-prefix">${escapeHtml(cur)}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    class="cell-num-input"
                    data-action="edit-custom"
                    data-exp-id="${escapeAttr(exp.id)}"
                    data-person-id="${escapeAttr(person.id)}"
                    value="${customVal}"
                    ${isInc ? "" : "disabled"}
                    aria-label="${escapeAttr(person.name)} share for ${escapeAttr(exp.name)}"
                  />
                </div>
              </div>
            </td>`;
        }
      });

      bodyHtml += `
        <td class="col-total-share" data-row-share="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
        <td class="col-paid" data-row-paid="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
        <td class="col-net" data-row-net="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
      </tr>`;
    });
    tbody.innerHTML = bodyHtml;

    // FOOT
    let footHtml = `<tr>
      <td class="col-person">Expense Total<div class="foot-meta">Column Total</div></td>`;

    trip.expenses.forEach((exp) => {
      footHtml += `
        <td class="foot-expense-cell" data-col-foot="${escapeAttr(exp.id)}">
          <div class="foot-total-main" data-col-total="${escapeAttr(exp.id)}">${escapeHtml(cur)}0.00</div>
          <div class="foot-meta" data-col-meta="${escapeAttr(exp.id)}">0 people</div>
          <div data-col-badge="${escapeAttr(exp.id)}"></div>
        </td>`;
    });

    footHtml += `
      <td class="foot-grand-total" id="footGrandShare">${escapeHtml(cur)}0.00</td>
      <td class="col-paid" id="footGrandPaid">${escapeHtml(cur)}0.00</td>
      <td class="col-net" id="footGrandNet">${escapeHtml(cur)}0.00</td>
    </tr>`;
    tfoot.innerHTML = footHtml;

    updateCalculatedDom();
  }

  function updateCalculatedDom() {
    const trip = activeTrip();
    const cur = trip.currency;
    const calc = computeTripMath(trip);

    document.getElementById("statGrandTotal").textContent = formatMoney(calc.grandTotalPaise, cur);
    document.getElementById("statPeopleCount").textContent = String(trip.people.length);
    document.getElementById("statExpenseCount").textContent = String(trip.expenses.length);

    const balEl = document.getElementById("statBalanceCheck");
    if (calc.emptyIncludedExpenses.length > 0) {
      balEl.textContent = "⚠ No one checked";
      balEl.className = "stat-value status-danger";
    } else if (calc.mismatchExpenses.length > 0) {
      balEl.textContent = `⚠ ${calc.mismatchExpenses.length} bill mismatch`;
      balEl.className = "stat-value status-warn";
    } else if (calc.isReconciled) {
      balEl.textContent = "✓ Balanced";
      balEl.className = "stat-value status-ok";
    } else {
      balEl.textContent = "Check totals";
      balEl.className = "stat-value status-danger";
    }

    trip.expenses.forEach((exp) => {
      const col = calc.columnResults[exp.id];
      if (!col) return;

      if (exp.mode === "equal") {
        trip.people.forEach((p) => {
          const span = document.querySelector(
            `[data-cell-share="${CSS.escape(`${exp.id}__${p.id}`)}"]`
          );
          if (!span) return;
          span.textContent =
            exp.included[p.id] === false ? "Excluded" : formatMoney(col.cellShares[p.id] || 0, cur);
        });
      }

      const colTotalEl = document.querySelector(`[data-col-total="${CSS.escape(exp.id)}"]`);
      const colMetaEl = document.querySelector(`[data-col-meta="${CSS.escape(exp.id)}"]`);
      const colBadgeEl = document.querySelector(`[data-col-badge="${CSS.escape(exp.id)}"]`);

      if (colTotalEl) colTotalEl.textContent = formatMoney(col.colTotalPaise, cur);
      if (colMetaEl) colMetaEl.textContent = `${col.includedCount} of ${trip.people.length} included`;
      if (colBadgeEl) {
        if (col.includedCount === 0 && col.expectedBillPaise > 0) {
          colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-danger">Bill ${escapeHtml(formatMoney(col.expectedBillPaise, cur))} unassigned</span>`;
        } else if (exp.mode === "custom" && col.expectedBillPaise > 0) {
          if (col.diffPaise === 0) {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-ok">✓ Matches bill</span>`;
          } else if (col.diffPaise < 0) {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-warn">Short by ${escapeHtml(formatMoney(-col.diffPaise, cur))}</span>`;
          } else {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-danger">Over by ${escapeHtml(formatMoney(col.diffPaise, cur))}</span>`;
          }
        } else {
          colBadgeEl.innerHTML = "";
        }
      }
    });

    trip.people.forEach((p) => {
      const shareEl = document.querySelector(`[data-row-share="${CSS.escape(p.id)}"]`);
      const paidEl = document.querySelector(`[data-row-paid="${CSS.escape(p.id)}"]`);
      const netEl = document.querySelector(`[data-row-net="${CSS.escape(p.id)}"]`);
      if (shareEl) shareEl.textContent = formatMoney(calc.personShares[p.id] || 0, cur);
      if (paidEl) paidEl.textContent = formatMoney(calc.personPaid[p.id] || 0, cur);
      if (netEl) {
        const net = calc.personNet[p.id] || 0;
        netEl.textContent = formatMoney(net, cur, true);
        netEl.className = `col-net ${net > 0 ? "net-positive" : net < 0 ? "net-negative" : "net-zero"}`;
      }
    });

    const footShare = document.getElementById("footGrandShare");
    const footPaid = document.getElementById("footGrandPaid");
    const footNet = document.getElementById("footGrandNet");
    if (footShare) footShare.textContent = formatMoney(calc.grandTotalPaise, cur);
    if (footPaid) footPaid.textContent = formatMoney(calc.totalPaidPaise, cur);
    if (footNet) {
      const netSum = calc.totalPaidPaise - calc.sumRowTotals;
      footNet.textContent = formatMoney(netSum, cur, netSum !== 0);
      footNet.className = `col-net ${netSum === 0 ? "status-ok" : "status-warn"}`;
    }

    renderSettlementPanel(trip, calc);
  }

  function renderSettlementPanel(trip, calc) {
    const cur = trip.currency;
    const warnEl = document.getElementById("settlementWarning");
    const listEl = document.getElementById("settlementList");
    const gridEl = document.getElementById("personSummaryGrid");

    const notes = [];
    if (calc.unassignedExpenses.length > 0) {
      notes.push(
        `Assign <strong>Paid by</strong> for: ${calc.unassignedExpenses.map(escapeHtml).join(", ")}.`
      );
    }
    if (calc.emptyIncludedExpenses.length > 0) {
      notes.push(
        `Check at least one person for: ${calc.emptyIncludedExpenses.map(escapeHtml).join(", ")}.`
      );
    }
    if (calc.mismatchExpenses.length > 0) {
      notes.push(
        `Custom shares differ from bill total on: ${calc.mismatchExpenses
          .map((m) => `${escapeHtml(m.name)} (${m.diffPaise < 0 ? "short" : "over"} ${escapeHtml(formatMoney(Math.abs(m.diffPaise), cur))})`)
          .join(", ")}. Settlements use the custom share totals entered.`
      );
    }

    if (notes.length > 0) {
      warnEl.classList.remove("hidden");
      warnEl.innerHTML = notes.join(" ");
    } else {
      warnEl.classList.add("hidden");
      warnEl.innerHTML = "";
    }

    if (calc.grandTotalPaise === 0) {
      listEl.innerHTML = `<div class="settlement-empty" style="color:var(--text-muted);background:var(--surface-muted);border-color:var(--border);">Enter expense amounts to generate the settlement plan.</div>`;
    } else if (!calc.canSettle) {
      listEl.innerHTML = `<div class="settlement-empty" style="color:var(--warn);background:var(--warn-soft);border-color:#fcd34d;">Complete the missing assignments above to see exact transfers.</div>`;
    } else if (calc.settlements.length === 0) {
      listEl.innerHTML = `<div class="settlement-empty">✓ Everyone is already settled up!</div>`;
    } else {
      listEl.innerHTML = calc.settlements
        .map(
          (s) => `
          <div class="settlement-item">
            <div class="settlement-route">
              <strong>${escapeHtml(s.from)}</strong>
              <span class="settlement-arrow">pays &rarr;</span>
              <strong>${escapeHtml(s.to)}</strong>
            </div>
            <span class="settlement-amount">${escapeHtml(formatMoney(s.amountPaise, cur))}</span>
          </div>`
        )
        .join("");
    }

    gridEl.innerHTML = trip.people
      .map((p) => {
        const share = calc.personShares[p.id] || 0;
        const paid = calc.personPaid[p.id] || 0;
        const net = calc.personNet[p.id] || 0;
        const netCls = net > 0 ? "net-positive" : net < 0 ? "net-negative" : "net-zero";
        const netLabel = net > 0 ? "Gets back" : net < 0 ? "Owes" : "Settled";
        return `
          <div class="person-mini-card">
            <div class="person-mini-name">${escapeHtml(p.name)}</div>
            <div class="person-mini-row"><span>Share</span><span>${escapeHtml(formatMoney(share, cur))}</span></div>
            <div class="person-mini-row"><span>Paid</span><span>${escapeHtml(formatMoney(paid, cur))}</span></div>
            <div class="person-mini-row person-mini-net">
              <span>${netLabel}</span>
              <span class="${netCls}">${escapeHtml(formatMoney(Math.abs(net), cur))}</span>
            </div>
          </div>`;
      })
      .join("");
  }

  // -------- Actions & Modals --------
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  let confirmCallback = null;
  function showConfirm(title, message, okLabel, onConfirm) {
    document.getElementById("confirmModalTitle").textContent = title;
    document.getElementById("confirmModalMessage").textContent = message;
    document.getElementById("confirmOkBtn").textContent = okLabel || "Confirm";
    confirmCallback = typeof onConfirm === "function" ? onConfirm : null;
    openModal("confirmModal");
    setTimeout(() => document.getElementById("confirmOkBtn").focus(), 40);
  }

  function showCopyFallback(title, text) {
    document.getElementById("copyModalTitle").textContent = title;
    const area = document.getElementById("copyModalText");
    area.value = text;
    openModal("copyModal");
    setTimeout(() => {
      area.focus();
      area.select();
    }, 40);
  }

  async function copyTextWithFallback(text, successMsg, modalTitle) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return;
      } catch (_) {
        // fall through
      }
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(ta);
      if (copied) {
        showToast(successMsg);
        return;
      }
    } catch (_) {
      // fall through
    }
    showCopyFallback(modalTitle, text);
  }

  function openCloudModal() {
    const statusLine = document.getElementById("cloudModalStatus");
    const sourceNote = document.getElementById("cloudConfigSourceNote");
    const urlInput = document.getElementById("cloudDbUrlInput");
    const wsInput = document.getElementById("cloudWorkspaceInput");
    const errBox = document.getElementById("cloudModalError");
    const disconnectBtn = document.getElementById("cloudDisconnectBtn");
    const saveBtn = document.getElementById("cloudSaveBtn");
    const isConfigManaged = cloud.source === "config";

    errBox.classList.add("hidden");
    urlInput.value = cloud.dbUrl || "";
    wsInput.value = cloud.workspaceId || "default";
    urlInput.readOnly = isConfigManaged;
    wsInput.readOnly = isConfigManaged;
    saveBtn.disabled = isConfigManaged;

    if (cloud.enabled) {
      statusLine.textContent = cloud.lastError
        ? `Connected with error: ${cloud.lastError}`
        : `✓ Cloud sync active (${ROOM_TRIP_ID ? `trip room: ${ROOM_TRIP_ID}` : `workspace: ${cloud.workspaceId}`})`;
      sourceNote.textContent = isConfigManaged
        ? "Pre-configured in this project (v6) — all phones and laptops visiting this link sync automatically. Edit config.js (and BUILTIN_CLOUD_CONFIG in app.js) to change."
        : "Loaded from this browser's local override. Copy these values into config.js and push to GitHub so other devices connect automatically.";
      disconnectBtn.disabled = isConfigManaged;
      disconnectBtn.title = isConfigManaged
        ? "Clear firebaseDatabaseUrl in config.js and BUILTIN_CLOUD_CONFIG in app.js to disable globally"
        : "Switch back to localStorage only";
    } else {
      statusLine.textContent = "Currently in Local Only mode (changes stay in this browser).";
      sourceNote.textContent = "Connect a Firebase Realtime Database URL below to sync edits across your laptop and phone.";
      disconnectBtn.disabled = true;
    }

    openModal("cloudModal");
  }

  function buildWhatsAppSummary(trip, calc) {
    const cur = trip.currency;
    const lines = [];
    lines.push(`*${trip.name} — Bill Split Summary*`);
    lines.push(`Total Trip Cost: ${formatMoney(calc.grandTotalPaise, cur)}`);
    lines.push("");
    lines.push("*Expenses:*");
    trip.expenses.forEach((exp) => {
      const col = calc.columnResults[exp.id];
      const payer = trip.people.find((p) => p.id === exp.paidBy)?.name || "Unassigned";
      const excludedNames = trip.people
        .filter((p) => exp.included[p.id] === false)
        .map((p) => p.name);
      const exText = excludedNames.length > 0 ? ` (excl. ${excludedNames.join(", ")})` : "";
      lines.push(
        `• ${exp.name}: ${formatMoney(col.colTotalPaise, cur)} [${exp.mode}, paid by ${payer}]${exText}`
      );
    });
    lines.push("");
    lines.push("*Each Person's Total Share:*");
    trip.people.forEach((p) => {
      lines.push(
        `• ${p.name}: ${formatMoney(calc.personShares[p.id], cur)} (Paid: ${formatMoney(
          calc.personPaid[p.id],
          cur
        )})`
      );
    });
    if (calc.canSettle && calc.settlements.length > 0) {
      lines.push("");
      lines.push("*Settlements:*");
      calc.settlements.forEach((s) => {
        lines.push(`→ ${s.from} pays ${s.to}: ${formatMoney(s.amountPaise, cur)}`);
      });
    } else if (calc.canSettle && calc.grandTotalPaise > 0) {
      lines.push("");
      lines.push("Everyone is already settled up!");
    }
    return lines.join("\n");
  }

  function exportCsv() {
    const trip = activeTrip();
    const calc = computeTripMath(trip);
    const rows = [];

    rows.push([
      "Person",
      ...trip.expenses.map((e) => `${e.name} (${e.mode})`),
      "Total Share",
      "Total Paid",
      "Net Balance",
    ]);

    trip.people.forEach((p) => {
      const expCells = trip.expenses.map((e) => {
        if (e.included[p.id] === false) return "Excluded";
        return fromPaise(calc.columnResults[e.id].cellShares[p.id] || 0).toFixed(2);
      });
      rows.push([
        p.name,
        ...expCells,
        fromPaise(calc.personShares[p.id] || 0).toFixed(2),
        fromPaise(calc.personPaid[p.id] || 0).toFixed(2),
        fromPaise(calc.personNet[p.id] || 0).toFixed(2),
      ]);
    });

    rows.push([
      "Column Total",
      ...trip.expenses.map((e) => fromPaise(calc.columnResults[e.id].colTotalPaise).toFixed(2)),
      fromPaise(calc.grandTotalPaise).toFixed(2),
      fromPaise(calc.totalPaidPaise).toFixed(2),
      fromPaise(calc.totalPaidPaise - calc.sumRowTotals).toFixed(2),
    ]);

    rows.push([
      "Paid By",
      ...trip.expenses.map(
        (e) => trip.people.find((p) => p.id === e.paidBy)?.name || "Unassigned"
      ),
      "",
      "",
      "",
    ]);

    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
    a.href = url;
    a.download = `${slug}-split.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV exported!");
  }

  function exportJson() {
    const trip = activeTrip();
    const blob = new Blob([JSON.stringify(trip, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
    a.href = url;
    a.download = `${slug}-backup.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("JSON backup downloaded!");
  }

  async function shareCurrentTrip() {
    const trip = activeTrip();
    const baseUrl = window.location.href.split("#")[0].split("?")[0];
    if (cloud.enabled) {
      const roomId = ROOM_TRIP_ID || sanitizeKey(trip.id, uid("trip"));
      const roomUrl = `${cloud.dbUrl}/trips/${encodeURIComponent(roomId)}.json`;
      const shareUrl = `${baseUrl}?trip=${encodeURIComponent(roomId)}`;
      // Ensure this trip is also published as a live single-trip room
      try {
        await fetch(roomUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...trip,
            id: roomId,
            updatedAt: Date.now(),
            updatedBy: CLIENT_ID,
          }),
        });
      } catch (_) {
        // Still copy link; user can retry Save & Sync
      }
      copyTextWithFallback(shareUrl, "Live trip link copied!", "Copy Live Trip Link");
      return;
    }

    const url = `${baseUrl}#trip=${encodeTripToHash(trip)}`;
    copyTextWithFallback(url, "Snapshot link copied!", "Copy Snapshot Trip Link");
  }

  function bindEvents() {
    // Cloud Sync controls
    document.getElementById("cloudSettingsBtn").addEventListener("click", openCloudModal);

    document.getElementById("syncNowBtn").addEventListener("click", async () => {
      if (!cloud.enabled) return;
      if (cloud.hasPendingPush) {
        await pushToCloud({ silent: false });
      } else {
        const ok = await pullFromCloud({ fromBoot: false, seedIfEmpty: false });
        if (ok) showToast("Synced with latest cloud version");
        else showToast(`Sync failed: ${cloud.lastError || "Check connection"}`);
      }
    });

    document.getElementById("exitRoomBtn").addEventListener("click", () => {
      window.location.href = window.location.href.split("?")[0].split("#")[0];
    });

    document.getElementById("cloudForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (cloud.source === "config") return;
      const errBox = document.getElementById("cloudModalError");
      const saveBtn = document.getElementById("cloudSaveBtn");
      const rawUrl = document.getElementById("cloudDbUrlInput").value;
      const rawWs = document.getElementById("cloudWorkspaceInput").value;
      const cleanUrl = normalizeDbUrl(rawUrl);

      if (!cleanUrl) {
        errBox.textContent = "Please enter a valid https:// Firebase Realtime Database URL.";
        errBox.classList.remove("hidden");
        return;
      }

      errBox.classList.add("hidden");
      const wsId = sanitizeKey(rawWs, "default");
      const prev = {
        dbUrl: cloud.dbUrl,
        workspaceId: cloud.workspaceId,
        source: cloud.source,
        enabled: cloud.enabled,
        hasPendingPush: cloud.hasPendingPush,
        lastError: cloud.lastError,
      };

      cloud.dbUrl = cleanUrl;
      cloud.workspaceId = wsId;
      cloud.source = "browser";
      cloud.enabled = true;
      cloud.hasPendingPush = false;
      saveBtn.disabled = true;

      const ok = await pullFromCloud({ fromBoot: true, forceSwitchTrip: true, seedIfEmpty: true });
      saveBtn.disabled = false;

      if (ok) {
        try {
          localStorage.setItem(
            CLOUD_OVERRIDE_KEY,
            JSON.stringify({ firebaseDatabaseUrl: cleanUrl, workspaceId: wsId })
          );
        } catch (_) {
          // ignore storage error
        }
        updateCloudChrome();
        connectRealtimeStream();
        closeModal("cloudModal");
        showToast("Connected to cloud sync!");
      } else {
        const failMsg = cloud.lastError || "check URL and Firebase rules";
        Object.assign(cloud, prev);
        updateCloudChrome();
        if (!cloud.enabled) {
          setSyncBadge("local", "Local only", "Saved only in this browser");
        }
        errBox.textContent = `Could not connect (${failMsg}).`;
        errBox.classList.remove("hidden");
      }
    });

    document.getElementById("cloudDisconnectBtn").addEventListener("click", () => {
      if (cloud.source === "config") return;
      try {
        localStorage.removeItem(CLOUD_OVERRIDE_KEY);
      } catch (_) {
        // ignore
      }
      cloud.enabled = false;
      cloud.dbUrl = "";
      cloud.source = "none";
      cloud.hasPendingPush = false;
      disconnectRealtimeStream();
      updateCloudChrome();
      setSyncBadge("local", "Local only", "Saved only in this browser");
      closeModal("cloudModal");
      showToast("Switched to local-only mode");
    });

    // Apply deferred remote update once user finishes editing an input
    document.addEventListener("focusout", () => {
      setTimeout(() => {
        if (cloud.pendingRemote && !isMatrixFieldFocused()) {
          const data = cloud.pendingRemote;
          cloud.pendingRemote = null;
          applyRemoteData(data);
        }
      }, 60);
    });

    // Re-check cloud when mobile browser wakes up or reconnects
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && cloud.enabled) {
        if (cloud.hasPendingPush) {
          pushToCloud({ silent: true });
        } else {
          pullFromCloud({ fromBoot: false, seedIfEmpty: false });
        }
        connectRealtimeStream();
      }
    });

    window.addEventListener("online", () => {
      if (!cloud.enabled) return;
      if (cloud.hasPendingPush) {
        pushToCloud({ silent: true });
      } else {
        pullFromCloud({ fromBoot: false, seedIfEmpty: false });
      }
      connectRealtimeStream();
    });

    // Trip name & currency
    document.getElementById("tripNameInput").addEventListener("input", (e) => {
      const trip = activeTrip();
      trip.name = e.target.value;
      const opt = document.querySelector(`#tripSelect option[value="${CSS.escape(trip.id)}"]`);
      if (opt) opt.textContent = trip.name || "Untitled Trip";
      saveState();
    });

    document.getElementById("currencySelect").addEventListener("change", (e) => {
      activeTrip().currency = e.target.value;
      saveState({ immediate: true });
      renderMatrixFull();
    });

    // Trip switching
    document.getElementById("tripSelect").addEventListener("change", (e) => {
      state.activeTripId = e.target.value;
      saveState({ immediate: true });
      renderTripSelector();
      renderMatrixFull();
    });

    document.getElementById("newTripBtn").addEventListener("click", () => {
      const t = normalizeTrip(createEmptyTrip(`Trip ${state.trips.length + 1}`, activeTrip().currency));
      state.trips.unshift(t);
      state.activeTripId = t.id;
      saveState({ immediate: true });
      renderTripSelector();
      renderMatrixFull();
      showToast("Created new trip");
    });

    document.getElementById("deleteTripBtn").addEventListener("click", () => {
      if (state.trips.length <= 1) return;
      const trip = activeTrip();
      showConfirm(
        "Delete Trip",
        `Delete "${trip.name}"? This cannot be undone.`,
        "Delete Trip",
        () => {
          state.trips = state.trips.filter((t) => t.id !== trip.id);
          state.activeTripId = state.trips[0].id;
          saveState({ immediate: true });
          renderTripSelector();
          renderMatrixFull();
          showToast("Trip deleted");
        }
      );
    });

    document.getElementById("loadSampleBtn").addEventListener("click", () => {
      const sample = normalizeTrip(createSampleTrip());
      if (ROOM_TRIP_ID) {
        sample.id = ROOM_TRIP_ID;
        state.trips = [sample];
        state.activeTripId = ROOM_TRIP_ID;
      } else {
        state.trips.unshift(sample);
        state.activeTripId = sample.id;
      }
      saveState({ immediate: true });
      renderTripSelector();
      renderMatrixFull();
      showToast("Loaded sample Bangalore Weekend Trip");
    });

    // Modals close
    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () => {
        if (el.dataset.close === "confirmModal") confirmCallback = null;
        closeModal(el.dataset.close);
      });
    });

    document.getElementById("confirmOkBtn").addEventListener("click", () => {
      const cb = confirmCallback;
      confirmCallback = null;
      closeModal("confirmModal");
      if (cb) cb();
    });

    document.getElementById("copyModalSelectBtn").addEventListener("click", () => {
      const area = document.getElementById("copyModalText");
      area.focus();
      area.select();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal("personModal");
        closeModal("expenseModal");
        closeModal("cloudModal");
        closeModal("confirmModal");
        closeModal("copyModal");
        confirmCallback = null;
      }
    });

    // Add Person modal
    document.getElementById("addPersonBtn").addEventListener("click", () => {
      document.getElementById("personNameInput").value = "";
      openModal("personModal");
      setTimeout(() => document.getElementById("personNameInput").focus(), 40);
    });

    document.getElementById("personForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = document.getElementById("personNameInput").value.trim();
      if (!raw) return;
      const names = raw
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const trip = activeTrip();
      names.forEach((name) => {
        const p = { id: uid("p"), name };
        trip.people.push(p);
        trip.expenses.forEach((exp) => {
          exp.included[p.id] = true;
          exp.customPaise[p.id] = 0;
        });
      });
      saveState({ immediate: true });
      closeModal("personModal");
      renderMatrixFull();
      showToast(`Added ${names.length} ${names.length === 1 ? "person" : "people"}`);
    });

    // Add Expense modal
    document.getElementById("addExpenseBtn").addEventListener("click", () => {
      const trip = activeTrip();
      document.getElementById("expenseNameInput").value = "";
      document.getElementById("expenseModeSelect").value = "equal";
      document.getElementById("expenseTotalInput").value = "";
      const payerSel = document.getElementById("expensePaidBySelect");
      payerSel.innerHTML =
        `<option value="">Unassigned</option>` +
        trip.people
          .map((p) => `<option value="${escapeAttr(p.id)}">${escapeHtml(p.name)}</option>`)
          .join("");
      openModal("expenseModal");
      setTimeout(() => document.getElementById("expenseNameInput").focus(), 40);
    });

    document.getElementById("expenseForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("expenseNameInput").value.trim();
      if (!name) return;
      const mode = document.getElementById("expenseModeSelect").value === "custom" ? "custom" : "equal";
      const totalPaise = toPaise(document.getElementById("expenseTotalInput").value);
      const paidBy = document.getElementById("expensePaidBySelect").value;
      const trip = activeTrip();
      const included = {};
      const customPaise = {};
      trip.people.forEach((p) => {
        included[p.id] = true;
        customPaise[p.id] = 0;
      });
      trip.expenses.push({
        id: uid("e"),
        name,
        mode,
        totalPaise,
        paidBy,
        included,
        customPaise,
      });
      saveState({ immediate: true });
      closeModal("expenseModal");
      renderMatrixFull();
      showToast(`Added "${name}"`);
    });

    // Matrix event delegation
    const table = document.getElementById("splitMatrix");

    table.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      const trip = activeTrip();
      const expId = btn.dataset.expId;
      const personId = btn.dataset.personId;
      const exp = trip.expenses.find((x) => x.id === expId);

      if (action === "delete-expense" && exp) {
        showConfirm(
          "Delete Expense",
          `Delete expense column "${exp.name}"?`,
          "Delete Expense",
          () => {
            trip.expenses = trip.expenses.filter((x) => x.id !== expId);
            saveState({ immediate: true });
            renderMatrixFull();
            showToast(`Removed "${exp.name}"`);
          }
        );
      } else if (action === "delete-person") {
        const p = trip.people.find((x) => x.id === personId);
        if (!p) return;
        showConfirm(
          "Remove Person",
          `Remove "${p.name}" from this trip?`,
          "Remove",
          () => {
            trip.people = trip.people.filter((x) => x.id !== personId);
            trip.expenses.forEach((ex) => {
              delete ex.included[personId];
              delete ex.customPaise[personId];
              if (ex.paidBy === personId) ex.paidBy = "";
            });
            saveState({ immediate: true });
            renderMatrixFull();
            showToast(`Removed "${p.name}"`);
          }
        );
      } else if (action === "set-mode" && exp) {
        const nextMode = btn.dataset.mode === "custom" ? "custom" : "equal";
        if (exp.mode === nextMode) return;
        if (nextMode === "custom") {
          const hasAnyCustom = trip.people.some(
            (p) => exp.included[p.id] !== false && (exp.customPaise[p.id] || 0) > 0
          );
          if (!hasAnyCustom && exp.totalPaise > 0) {
            const inc = trip.people.filter((p) => exp.included[p.id] !== false);
            if (inc.length > 0) {
              const base = Math.floor(exp.totalPaise / inc.length);
              const rem = exp.totalPaise - base * inc.length;
              inc.forEach((p, idx) => {
                exp.customPaise[p.id] = base + (idx < rem ? 1 : 0);
              });
            }
          }
        } else {
          const customSum = trip.people.reduce(
            (acc, p) => acc + (exp.included[p.id] !== false ? exp.customPaise[p.id] || 0 : 0),
            0
          );
          if (exp.totalPaise === 0 && customSum > 0) {
            exp.totalPaise = customSum;
          }
        }
        exp.mode = nextMode;
        saveState({ immediate: true });
        renderMatrixFull();
      } else if (action === "include-all" && exp) {
        trip.people.forEach((p) => (exp.included[p.id] = true));
        saveState({ immediate: true });
        renderMatrixFull();
      } else if (action === "exclude-all" && exp) {
        trip.people.forEach((p) => (exp.included[p.id] = false));
        saveState({ immediate: true });
        renderMatrixFull();
      } else if (action === "fill-equal-custom" && exp) {
        const inc = trip.people.filter((p) => exp.included[p.id] !== false);
        if (inc.length === 0) {
          showToast("Check at least one person first.");
          return;
        }
        if (exp.totalPaise <= 0) {
          showToast("Enter a Bill (check) total first.");
          return;
        }
        const base = Math.floor(exp.totalPaise / inc.length);
        const rem = exp.totalPaise - base * inc.length;
        inc.forEach((p, idx) => {
          exp.customPaise[p.id] = base + (idx < rem ? 1 : 0);
        });
        saveState({ immediate: true });
        renderMatrixFull();
        showToast("Filled custom boxes equally");
      }
    });

    table.addEventListener("change", (e) => {
      const el = e.target;
      const action = el.dataset.action;
      if (!action) return;
      const trip = activeTrip();
      const exp = trip.expenses.find((x) => x.id === el.dataset.expId);

      if (action === "toggle-include" && exp) {
        exp.included[el.dataset.personId] = el.checked;
        saveState({ immediate: true });
        renderMatrixFull();
      } else if (action === "edit-payer" && exp) {
        exp.paidBy = el.value;
        saveState({ immediate: true });
        updateCalculatedDom();
      }
    });

    table.addEventListener("input", (e) => {
      const el = e.target;
      const action = el.dataset.action;
      if (!action) return;
      const trip = activeTrip();

      if (action === "rename-person") {
        const person = trip.people.find((p) => p.id === el.dataset.personId);
        if (person) {
          person.name = el.value;
          document.querySelectorAll(`select[data-action="edit-payer"] option`).forEach((opt) => {
            if (opt.value === person.id) opt.textContent = person.name;
          });
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "rename-expense") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.name = el.value;
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "edit-bill") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.totalPaise = toPaise(el.value);
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "edit-custom") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.customPaise[el.dataset.personId] = toPaise(el.value);
          saveState();
          updateCalculatedDom();
        }
      }
    });

    // Share / Copy / Export / Import / Print
    document.getElementById("shareLinkBtn").addEventListener("click", shareCurrentTrip);

    document.getElementById("copySummaryBtn").addEventListener("click", () => {
      const trip = activeTrip();
      const text = buildWhatsAppSummary(trip, computeTripMath(trip));
      copyTextWithFallback(text, "Summary copied for WhatsApp!", "Copy Summary for WhatsApp");
    });

    document.getElementById("exportCsvBtn").addEventListener("click", exportCsv);
    document.getElementById("exportJsonBtn").addEventListener("click", exportJson);

    document.getElementById("importJsonBtn").addEventListener("click", () => {
      document.getElementById("importJsonInput").click();
    });

    document.getElementById("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = normalizeTrip(JSON.parse(String(reader.result)));
          if (ROOM_TRIP_ID) {
            parsed.id = ROOM_TRIP_ID;
            state.trips = [parsed];
            state.activeTripId = ROOM_TRIP_ID;
          } else {
            parsed.id = uid("trip");
            state.trips.unshift(parsed);
            state.activeTripId = parsed.id;
          }
          saveState({ immediate: true });
          renderTripSelector();
          renderMatrixFull();
          showToast(`Imported "${parsed.name}"`);
        } catch (_) {
          showToast("Invalid JSON backup file.");
        } finally {
          e.target.value = "";
        }
      };
      reader.readAsText(file);
    });

    document.getElementById("printBtn").addEventListener("click", () => window.print());
  }

  // -------- Boot --------
  resolveCloudConfig();
  loadLocalState();
  renderTripSelector();
  renderMatrixFull();
  bindEvents();
  initCloudSync({ isInitialBoot: true });
})();
