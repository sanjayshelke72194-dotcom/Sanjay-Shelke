/* ==========================================================================
   LENSCARE OPTICAL — Frontend Application Logic (Vanilla JS)
   Connects to FastAPI backend at http://localhost:8000 (configurable)
   ========================================================================== */

const STORE_ADDRESS =
  "Lenscare, Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001";

const STORE_WHATSAPP_NUMBER = "919172736002";

const DEFAULT_API_BASE = "https://lenscare-optical-api.onrender.com";

function getInitialApiBase() {
  const saved = (localStorage.getItem("lenscare_api_base") || "").trim().replace(/\/+$/, "");
  const isLocalHost =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.protocol === "file:";
  // Ignore stale localhost overrides when opened on the live Firebase domain
  if (saved && !isLocalHost && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(saved)) {
    return DEFAULT_API_BASE;
  }
  return saved || DEFAULT_API_BASE;
}

const DEFAULT_LENS_OPTIONS = [
  { id: 0, name: "Single Vision", description: "Everyday distance or reading", price: 400, is_active: true, sort_order: 1 },
  { id: 0, name: "Bifocal", description: "Near + far dual zone", price: 900, is_active: true, sort_order: 2 },
  { id: 0, name: "Progressive", description: "Seamless no-line multifocal", price: 1800, is_active: true, sort_order: 3 },
  { id: 0, name: "Anti-Glare", description: "Crisp night & screen clarity", price: 600, is_active: true, sort_order: 4 },
  { id: 0, name: "Blue Cut", description: "Blocks digital blue light", price: 800, is_active: true, sort_order: 5 },
  { id: 0, name: "Frame Only", description: "Demo lenses / bring own Rx", price: 0, is_active: true, sort_order: 6 },
];

const MAX_PRODUCT_IMAGES = 5;

const state = {
  apiBase: getInitialApiBase(),
  orderDeliveryType: "Store Pickup",
  activeTab: "storefront",
  theme: localStorage.getItem("lenscare_theme_v2") || "dark",
  products: [],
  productsLoading: false,
  productsLoadMessage: "Waking up server & loading products...",
  productsLoadError: "",
  lensTypes: [],
  lensTypesAdmin: [],
  posters: [],
  postersAdmin: [],
  promoIdx: 0,
  promoTimer: null,
  modalImages: [],
  cardImageIdx: {},
  lensGalleryImages: [],
  lensGalleryIdx: 0,
  reviewRating: 5,
  bills: [],
  orders: [],
  settings: null,
  storeInfo: null,
  authToken: localStorage.getItem("lenscare_auth_token") || "",
  authUser: localStorage.getItem("lenscare_auth_user") || "",
  cart: JSON.parse(localStorage.getItem("lenscare_cart") || "[]"),
  cartGstRate: Number(localStorage.getItem("lenscare_cart_gst")) === 18 ? 18 : 12,
  selectedPaymentMethod: "UPI",
  appliedCoupon: null,
  payBreakdownOpen: false,
  codHandlingFee: 0, // Configurable nominal COD handling fee in ₹ (0 = Free)
  lensSelection: {
    productId: null,
    lensType: "Single Vision",
    qty: 1,
  },
  posItems: [],
  posDiscountMode: "₹",
  posGstRate: 12,
  currentInvoiceNo: "invoice",
  currentBill: null,
  currentOrderBill: null,
  lastSavedBill: null,
  editingBillId: null,
  editingInvoiceNo: "",
  storeCategory: "All",
  storeSearch: "",
  billSearch: "",
  billStatus: "",
  invSearch: "",
  invCategory: "",
  apiOnline: false,
};

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolveImageUrl(url, fallbackText = "Eyewear") {
  const raw = String(url || "").trim();
  if (!raw) {
    return `https://placehold.co/600x400/e2e8f0/0f172a?text=${encodeURIComponent(fallbackText)}`;
  }
  if (raw.startsWith("/uploads/")) {
    return `${state.apiBase}${raw}`;
  }
  return raw;
}

function getProductImages(product) {
  if (!product) return [];
  if (Array.isArray(product.images) && product.images.length) {
    return product.images.filter((u) => typeof u === "string" && u.trim());
  }
  if (product.image_url && String(product.image_url).trim()) {
    return [String(product.image_url).trim()];
  }
  return [];
}

function formatINR(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatINRShort(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function showToast(message, type = "info") {
  const container = $("toast-container");
  const styles = {
    success: "border-emerald-400/50 text-emerald-700 dark:text-emerald-200",
    error: "border-rose-400/50 text-rose-700 dark:text-rose-200",
    info: "border-[#E6B86A]/45 text-[#F5F0E6]",
  };
  const el = document.createElement("div");
  el.className = `toast-item pointer-events-auto glass-card-strong !rounded-2xl px-4 py-3 text-sm font-medium border ${
    styles[type] || styles.info
  }`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3400);
}

function setApiStatus(online, message = "") {
  state.apiOnline = online;
  const dot = $("api-status-dot");
  const text = $("api-status-text");
  const banner = $("api-banner");
  const bannerMsg = $("api-banner-msg");

  if (online) {
    dot.className = "w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]";
    text.textContent = "API Live";
    banner.classList.add("hidden");
  } else {
    dot.className = "w-2 h-2 rounded-full bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]";
    text.textContent = "Offline";
    bannerMsg.textContent =
      message || `Unable to reach backend API at ${state.apiBase}. Start FastAPI with "uvicorn main:app --reload".`;
    banner.classList.remove("hidden");
  }
}

function isOwnerLoggedIn() {
  return Boolean(state.authToken);
}

function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (state.authToken) {
    headers.Authorization = `Bearer ${state.authToken}`;
  }
  return headers;
}

async function apiFetch(path, options = {}) {
  const url = `${state.apiBase}${path}`;
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: getAuthHeaders({
      "Content-Type": "application/json",
      ...(options.headers || {}),
    }),
  });
  if (res.status === 401 && path !== "/api/auth/login") {
    if (isOwnerLoggedIn()) {
      clearOwnerSession();
      showToast("Session expired. Please sign in again.", "error");
    }
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
    } catch {
      /* ignore non-json error body */
    }
    throw new Error(detail);
  }
  if (res.status === 204) return null;
  return res.json();
}

function applyAuthUI() {
  const loggedIn = isOwnerLoggedIn();
  document.querySelectorAll(".owner-only").forEach((el) => {
    const isMobileNav = el.tagName === "NAV";
    if (isMobileNav) {
      el.classList.toggle("hidden", !loggedIn);
      el.classList.toggle("flex", loggedIn);
    } else {
      el.classList.toggle("hidden", !loggedIn);
    }
  });

  const label = $("auth-toggle-label");
  const btn = $("auth-toggle-btn");
  if (label && btn) {
    label.innerHTML = loggedIn
      ? "Logout"
      : `<span class="auth-prefix-desktop">Owner </span>Login`;
    btn.setAttribute("aria-label", loggedIn ? "Logout" : "Owner Login");
    btn.classList.toggle("!border-emerald-400/45", loggedIn);
    btn.classList.toggle("text-emerald-700", loggedIn);
    btn.classList.toggle("dark:text-emerald-300", loggedIn);
  }
}

function openLoginModal() {
  $("login-form").reset();
  $("login-error").classList.add("hidden");
  $("login-error").textContent = "";
  $("login-password").type = "password";
  $("login-toggle-pw").textContent = "Show";
  $("login-modal").classList.remove("hidden");
  setTimeout(() => $("login-username").focus(), 60);
}

function closeLoginModal() {
  $("login-modal").classList.add("hidden");
}

function clearOwnerSession() {
  state.authToken = "";
  state.authUser = "";
  state.bills = [];
  state.orders = [];
  state.settings = null;
  state.editingBillId = null;
  state.editingInvoiceNo = "";
  localStorage.removeItem("lenscare_auth_token");
  localStorage.removeItem("lenscare_auth_user");
  applyAuthUI();
  if (state.activeTab !== "storefront") {
    switchTab("storefront");
  }
}

function logoutOwner() {
  clearOwnerSession();
  showToast("Logged out. Returned to Customer Storefront view.", "info");
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const btn = $("login-submit-btn");
  const errBox = $("login-error");
  errBox.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Signing in...";

  try {
    const data = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: $("login-username").value.trim(),
        password: $("login-password").value,
      }),
    });
    state.authToken = data.access_token;
    state.authUser = data.username || "admin";
    localStorage.setItem("lenscare_auth_token", state.authToken);
    localStorage.setItem("lenscare_auth_user", state.authUser);

    applyAuthUI();
    closeLoginModal();
    await Promise.all([
      loadProducts(),
      loadBills(),
      loadOrders(),
      loadSettings(),
      loadLensTypes({ includeInactive: true }),
      loadPromoPosters({ includeInactive: true }),
    ]);
    renderInventory();
    renderPosProductSelect();
    showToast(`Welcome back, ${state.authUser}! Owner tools unlocked.`, "success");
  } catch (err) {
    errBox.textContent = err.message || "Invalid username or password.";
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In as Owner";
  }
}

// ---------------------------------------------------------------------------
// Theme (Light / Dark)
// ---------------------------------------------------------------------------
function applyTheme(theme) {
  state.theme = "dark";
  document.documentElement.classList.add("dark");
  localStorage.setItem("lenscare_theme_v2", "dark");
  const moon = $("icon-moon");
  const sun = $("icon-sun");
  if (moon) moon.classList.add("hidden");
  if (sun) sun.classList.remove("hidden");
}

function toggleTheme() {
  applyTheme("dark");
}

// ---------------------------------------------------------------------------
// Smooth Tab Navigation (no page reloads)
// ---------------------------------------------------------------------------
const VALID_TABS = new Set(["storefront", "pos", "bills", "inventory", "settings"]);
const OWNER_TABS = new Set(["pos", "bills", "inventory", "settings"]);

function switchTab(tab) {
  let target = VALID_TABS.has(tab) ? tab : "storefront";
  if (OWNER_TABS.has(target) && !isOwnerLoggedIn()) {
    target = "storefront";
  }
  state.activeTab = target;

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === target);
  });

  document.querySelectorAll(".view-section").forEach((section) => {
    section.classList.toggle("active", section.id === `view-${target}`);
  });

  if (location.hash !== `#${target}`) {
    history.replaceState(null, "", `#${target}`);
  }

  if (target === "bills" && isOwnerLoggedIn()) {
    loadBills();
    loadOrders();
  } else if (target === "inventory" && isOwnerLoggedIn()) {
    renderInventory();
    renderLensTypesTable();
    renderPromoPostersTable();
    loadProducts().catch((err) => showToast(`Failed to refresh inventory: ${err.message}`, "error"));
    loadLensTypes({ includeInactive: true });
    loadPromoPosters({ includeInactive: true });
  } else if (target === "pos" && isOwnerLoggedIn()) {
    renderPosProductSelect();
    loadProducts().catch((err) => showToast(`Failed to refresh products: ${err.message}`, "error"));
    updateNextInvoicePreview();
  } else if (target === "settings" && isOwnerLoggedIn()) {
    loadSettings();
  }
}

// ---------------------------------------------------------------------------
// Data Loaders
// ---------------------------------------------------------------------------
function applyStartingPrice(price) {
  const el = $("hero-starting-price");
  if (!el) return;
  const num = Number(price);
  const safeVal = Number.isFinite(num) && num >= 0 ? num : 1599;
  el.textContent = `Starting ₹${safeVal.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiFetchWithRetry(
  path,
  { retries = 4, timeoutMs = 15000, onRetry = null, options = {} } = {}
) {
  const url = `${state.apiBase}${path}`;
  const retryDelays = [2000, 3500, 5000, 7000];
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        cache: "no-store",
        ...options,
        signal: controller.signal,
        headers: getAuthHeaders({
          "Content-Type": "application/json",
          ...(options.headers || {}),
        }),
      });
      clearTimeout(timer);

      if (res.ok) {
        if (res.status === 204) return null;
        return res.json();
      }

      // Retry only transient server wake-up errors (502/503/504/52x)
      const isTransient = res.status >= 502 && res.status <= 524;
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        detail = data.detail || detail;
      } catch {
        /* ignore non-json error body */
      }
      lastError = new Error(detail);

      if (!isTransient || attempt >= retries) {
        throw lastError;
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err.name === "AbortError" ? new Error("Request timed out while waking server") : err;
      // Don't retry client HTTP errors (4xx)
      if (/^HTTP 4\d\d/.test(lastError.message) || attempt >= retries) {
        throw lastError;
      }
    }

    const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)];
    if (typeof onRetry === "function") {
      onRetry(attempt + 2, retries + 1, delay);
    }
    await sleep(delay);
  }

  throw lastError || new Error("Failed to reach server");
}

function getActiveLensOptions() {
  if (Array.isArray(state.lensTypes) && state.lensTypes.length) {
    return state.lensTypes;
  }
  return DEFAULT_LENS_OPTIONS;
}

function renderStorefrontSkeletons(message = "Waking up server & loading products...") {
  const grid = $("storefront-grid");
  if (!grid) return;
  const statusBanner = `
    <div class="sm:col-span-2 lg:col-span-3 glass-card px-4 py-3 flex items-center justify-center gap-3 text-sm font-medium text-[#E6B86A]">
      <span class="btn-spinner" aria-hidden="true"></span>
      <span>${escapeHtml(message)}</span>
    </div>`;
  const cards = Array.from({ length: 6 })
    .map(
      () => `
      <div class="product-card-luxury">
        <div class="skeleton-block aspect-[4/3] !rounded-none"></div>
        <div class="p-5 space-y-3">
          <div class="flex gap-2">
            <div class="skeleton-block h-5 w-20 !rounded-full"></div>
            <div class="skeleton-block h-5 w-16 !rounded-full"></div>
          </div>
          <div class="skeleton-block h-6 w-3/4"></div>
          <div class="pt-3 border-t border-[#26211B] flex items-center justify-between">
            <div class="skeleton-block h-7 w-20"></div>
            <div class="skeleton-block h-9 w-24 !rounded-full"></div>
          </div>
        </div>
      </div>`
    )
    .join("");
  grid.innerHTML = statusBanner + cards;
}

function pingBackendHealth() {
  // Silent fire-and-forget wake-up ping so Render starts booting immediately
  fetch(`${state.apiBase}/health`, { cache: "no-store" }).catch(() => {});
}

async function loadPublicStoreInfo() {
  try {
    state.storeInfo = await apiFetchWithRetry("/api/store-info", { retries: 2, timeoutMs: 12000 });
    if (state.storeInfo && state.storeInfo.starting_price != null) {
      applyStartingPrice(state.storeInfo.starting_price);
    }
  } catch {
    state.storeInfo = null;
  }
}

async function loadLensTypes({ includeInactive = false } = {}) {
  try {
    const data = await apiFetchWithRetry("/api/lens-types", { retries: 3, timeoutMs: 12000 });
    state.lensTypes = Array.isArray(data) ? data : [];
  } catch {
    if (!state.lensTypes.length) {
      state.lensTypes = DEFAULT_LENS_OPTIONS.slice();
    }
  }
  if (includeInactive && isOwnerLoggedIn()) {
    try {
      state.lensTypesAdmin = await apiFetch("/api/lens-types?include_inactive=true");
    } catch {
      state.lensTypesAdmin = state.lensTypes.slice();
    }
    renderLensTypesTable();
  }
}

async function loadProducts({ showSkeleton = false } = {}) {
  if (showSkeleton && !state.products.length) {
    state.productsLoading = true;
    state.productsLoadError = "";
    state.productsLoadMessage = "Waking up server & loading products...";
    renderStorefrontSkeletons(state.productsLoadMessage);
  }
  try {
    const data = await apiFetchWithRetry("/api/products", {
      retries: 4,
      timeoutMs: 15000,
      onRetry: (nextAttempt, totalAttempts) => {
        state.productsLoadMessage = `Waking up server & loading products... (attempt ${nextAttempt}/${totalAttempts})`;
        if (state.productsLoading && !state.products.length) {
          renderStorefrontSkeletons(state.productsLoadMessage);
        }
      },
    });
    state.products = Array.isArray(data) ? data : [];
    state.productsLoading = false;
    state.productsLoadError = "";
    renderStorefront();
    renderInventory();
    renderPosProductSelect();
    return state.products;
  } catch (err) {
    state.productsLoading = false;
    state.productsLoadError = err.message || "Could not load products";
    renderStorefront();
    renderInventory();
    renderPosProductSelect();
    throw err;
  }
}

async function loadBills() {
  if (!isOwnerLoggedIn()) return;
  const params = new URLSearchParams();
  if (state.billSearch.trim()) params.set("search", state.billSearch.trim());
  if (state.billStatus) params.set("status", state.billStatus);
  const qs = params.toString() ? `?${params.toString()}` : "";
  state.bills = await apiFetch(`/api/bills${qs}`);
  renderBills();
  updateNextInvoicePreview();
}

async function loadOrders() {
  if (!isOwnerLoggedIn()) return;
  state.orders = await apiFetch("/api/orders");
  renderOrders();
}

async function loadSettings() {
  if (!isOwnerLoggedIn()) return;
  state.settings = await apiFetch("/api/settings");
  fillSettingsForm();
}

async function bootstrapApp() {
  $("set-api-base").value = state.apiBase;
  applyAuthUI();

  // Wake up sleeping Render backend immediately in parallel
  pingBackendHealth();

  try {
    // Load products with skeleton + cold-start retry, plus public store info, lens types & promo posters
    await Promise.all([
      loadProducts({ showSkeleton: true }),
      loadPublicStoreInfo(),
      loadLensTypes({ includeInactive: isOwnerLoggedIn() }),
      loadPromoPosters({ includeInactive: isOwnerLoggedIn() }),
    ]);

    if (state.authToken) {
      try {
        const me = await apiFetch("/api/auth/me");
        state.authUser = me.username || state.authUser || "admin";
        applyAuthUI();
        await Promise.all([
          loadBills(),
          loadOrders(),
          loadSettings(),
          loadLensTypes({ includeInactive: true }),
          loadPromoPosters({ includeInactive: true }),
        ]);
        renderInventory();
        renderPosProductSelect();
      } catch {
        clearOwnerSession();
      }
    } else {
      switchTab("storefront");
    }

    setApiStatus(true);
  } catch (err) {
    setApiStatus(
      false,
      `Could not reach ${state.apiBase} (${err.message}). Click Retry Connection in a few seconds.`
    );
    renderStorefront();
  }
}

// ---------------------------------------------------------------------------
// Tab 1: Storefront
// ---------------------------------------------------------------------------
function renderStorefront() {
  const grid = $("storefront-grid");
  if (state.productsLoading && !state.products.length) {
    renderStorefrontSkeletons(state.productsLoadMessage);
    return;
  }

  const q = state.storeSearch.trim().toLowerCase();

  const filtered = state.products.filter((p) => {
    const matchCat = state.storeCategory === "All" || p.category === state.storeCategory;
    const matchQ =
      !q ||
      p.name.toLowerCase().includes(q) ||
      (p.shape || "").toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="sm:col-span-2 lg:col-span-3 glass-card p-10 text-center space-y-3">
        <div class="font-display font-semibold text-lg">${
          state.productsLoadError ? "Still waking up the server" : "No eyewear found"
        }</div>
        <p class="text-sm text-secondary">${
          state.productsLoadError
            ? escapeHtml(state.productsLoadError)
            : state.apiOnline
            ? "Try changing the category filter or search keyword."
            : "Tap Retry below to connect to the live catalog."
        }</p>
        ${
          state.productsLoadError || !state.apiOnline
            ? `<button type="button" class="btn-primary !py-2 !px-5 !text-xs" onclick="bootstrapApp()">Retry Loading Products</button>`
            : ""
        }
      </div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((p) => {
      const imgs = getProductImages(p);
      const totalImgs = imgs.length;
      const activeIdx = Math.min(state.cardImageIdx[p.id] || 0, Math.max(0, totalImgs - 1));
      const img = resolveImageUrl(imgs[activeIdx] || p.image_url, p.name);
      const outOfStock = p.stock <= 0;
      const lowStock = p.stock > 0 && p.stock <= 5;
      const badgeClass = outOfStock ? "badge-low" : lowStock ? "badge-partial" : "badge-paid";
      const badgeText = outOfStock ? "Out of stock" : lowStock ? `Only ${p.stock} left` : `${p.stock} in stock`;

      const dotsHtml =
        totalImgs > 1
          ? `<div class="card-dots" onclick="event.stopPropagation()">
               ${imgs
                 .map(
                   (_, idx) =>
                     `<button type="button" class="card-dot ${idx === activeIdx ? "active" : ""}" onclick="setCardImageIndex(${p.id}, ${idx})" aria-label="View image ${idx + 1}"></button>`
                 )
                 .join("")}
             </div>`
          : "";

      const arrowsHtml =
        totalImgs > 1
          ? `<button type="button" class="gallery-arrow left-2.5" onclick="event.stopPropagation(); stepCardImage(${p.id}, -1)" aria-label="Previous image">‹</button>
             <button type="button" class="gallery-arrow right-2.5" onclick="event.stopPropagation(); stepCardImage(${p.id}, 1)" aria-label="Next image">›</button>`
          : "";

      return `
        <article class="product-card-luxury">
          <div
            class="card-image-wrap relative aspect-[4/3] overflow-hidden bg-[#120F0C] cursor-pointer"
            onclick="openLensModal(${p.id})"
          >
            <img
              id="card-img-${p.id}"
              src="${escapeHtml(img)}"
              alt="${escapeHtml(p.name)}"
              loading="lazy"
              class="w-full h-full object-cover transition-transform duration-700 hover:scale-105"
            />
            ${arrowsHtml}
            ${dotsHtml}
            <span class="badge ${badgeClass} absolute top-3 right-3 backdrop-blur-md z-[2]">
              ${badgeText}
            </span>
          </div>
          <div class="p-5 flex-1 flex flex-col justify-between gap-4">
            <div class="space-y-2">
              <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold tracking-[0.12em] uppercase">
                <span class="text-[#E6B86A]">
                  ${escapeHtml(p.category)}
                </span>
                ${
                  p.shape
                    ? `<span class="text-[#7F776C]">· ${escapeHtml(p.shape)}</span>`
                    : ""
                }
              </div>
              <h3 class="font-serif text-[1.38rem] font-medium leading-tight text-[#F5F0E6] cursor-pointer hover:text-[#E6B86A] transition-colors" onclick="openLensModal(${p.id})">${escapeHtml(p.name)}</h3>
              ${
                Number(p.review_count || 0) > 0 && p.average_rating != null
                  ? `<div class="card-rating-pill"><span>★</span><span>${Number(p.average_rating).toFixed(1)}</span><span class="text-[#7F776C] font-medium">(${p.review_count})</span></div>`
                  : ""
              }
            </div>
            <div class="flex items-center justify-between gap-3 pt-3 border-t border-[#26211B]">
              <div class="font-sans font-semibold text-lg tabular-nums text-[#F5F0E6]">${formatINRShort(
                p.price
              )}</div>
              <button
                type="button"
                class="btn-gold-pill !py-2 !px-4 !text-xs"
                ${outOfStock ? "disabled" : ""}
                onclick="openLensModal(${p.id})"
              >
                ${outOfStock ? "Sold Out" : "Add to Cart"}
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Storefront CTAs, Lens Selector Modal, Cart & WhatsApp Checkout
// ---------------------------------------------------------------------------
function scrollToCatalog() {
  const el = $("storefront-catalog");
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

function scrollToSection(sectionId) {
  const el = $(sectionId);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

function focusStorefrontSearch() {
  switchTab("storefront");
  scrollToCatalog();
  setTimeout(() => {
    const input = $("storefront-search");
    if (input) input.focus();
  }, 350);
}

function resetStorefrontFilters() {
  state.storeCategory = "All";
  state.storeSearch = "";
  const input = $("storefront-search");
  if (input) input.value = "";
  document.querySelectorAll("#storefront-categories .filter-pill").forEach((pill) => {
    pill.classList.toggle("active", pill.dataset.category === "All");
  });
  renderStorefront();
  scrollToCatalog();
}

function getWhatsAppBaseUrl(message) {
  return `https://wa.me/${STORE_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

function openEyeTestModal() {
  $("eyetest-form").reset();
  $("et-date").value = todayISO();
  $("eyetest-modal").classList.remove("hidden");
}

function closeEyeTestModal() {
  $("eyetest-modal").classList.add("hidden");
}

function handleEyeTestSubmit(e) {
  e.preventDefault();
  const name = $("et-name").value.trim();
  const phone = $("et-phone").value.trim();
  const date = $("et-date").value;
  const slot = $("et-slot").value;
  const note = $("et-note").value.trim();

  const lines = [
    "Hello LENSCARE Optical! I would like to book an Eye Test appointment.",
    "",
    `Name: ${name}`,
    `Phone: ${phone}`,
    `Preferred Date: ${date}`,
    `Time Slot: ${slot}`,
  ];
  if (note) lines.push(`Note: ${note}`);
  lines.push("", `Location: ${STORE_ADDRESS}`);

  window.open(
    `https://wa.me/${STORE_WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join("\n"))}`,
    "_blank",
    "noopener,noreferrer"
  );
  closeEyeTestModal();
  showToast("Opening WhatsApp to confirm your eye test slot!", "success");
}

function getCartQtyForProduct(productId) {
  return state.cart
    .filter((i) => i.product_id === productId)
    .reduce((sum, i) => sum + Number(i.qty || 0), 0);
}

function renderLensOptions() {
  const grid = $("lens-options-grid");
  const options = getActiveLensOptions();
  if (!options.some((o) => o.name === state.lensSelection.lensType) && options[0]) {
    state.lensSelection.lensType = options[0].name;
  }
  grid.innerHTML = options
    .map((opt, idx) => {
      const active = state.lensSelection.lensType === opt.name;
      const price = Number(opt.price || 0);
      return `
        <button
          type="button"
          class="lens-option-card ${active ? "active" : ""}"
          onclick="selectLensOptionByIndex(${idx})"
        >
          <div class="flex items-center justify-between gap-2 w-full">
            <span class="font-semibold text-sm">${escapeHtml(opt.name)}</span>
            <span class="text-xs font-bold tabular-nums text-[#E6B86A]">
              ${price > 0 ? `+${formatINRShort(price)}` : "Included"}
            </span>
          </div>
          <span class="text-[11px] text-muted">${escapeHtml(opt.description || "")}</span>
        </button>`;
    })
    .join("");
}

function selectLensOptionByIndex(index) {
  const options = getActiveLensOptions();
  const opt = options[index];
  if (!opt) return;
  state.lensSelection.lensType = opt.name;
  renderLensOptions();
  updateLensModalTotal();
}

function updateLensModalTotal() {
  const product = state.products.find((p) => p.id === state.lensSelection.productId);
  const options = getActiveLensOptions();
  const opt = options.find((o) => o.name === state.lensSelection.lensType) || options[0];
  if (!product || !opt) return;
  const unitTotal = Number(product.price) + Number(opt.price || 0);
  const itemTotal = unitTotal * state.lensSelection.qty;
  $("lens-qty-val").textContent = state.lensSelection.qty;
  $("lens-total-price").textContent = formatINRShort(itemTotal);
}

function setCardImageIndex(productId, idx) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const imgs = getProductImages(product);
  if (!imgs.length) return;
  const safeIdx = ((idx % imgs.length) + imgs.length) % imgs.length;
  state.cardImageIdx[productId] = safeIdx;
  renderStorefront();
}

function stepCardImage(productId, delta) {
  const current = state.cardImageIdx[productId] || 0;
  setCardImageIndex(productId, current + delta);
}

function renderLensGallery() {
  const imgs = state.lensGalleryImages;
  const idx = state.lensGalleryIdx;
  const mainImg = $("lens-prod-img");
  const prevBtn = $("lens-gallery-prev");
  const nextBtn = $("lens-gallery-next");
  const counter = $("lens-gallery-counter");
  const thumbs = $("lens-gallery-thumbs");

  const product = state.products.find((p) => p.id === state.lensSelection.productId);
  const fallbackName = product ? product.name : "Eyewear";
  mainImg.src = resolveImageUrl(imgs[idx] || "", fallbackName);
  mainImg.alt = fallbackName;

  const hasMultiple = imgs.length > 1;
  prevBtn.classList.toggle("hidden", !hasMultiple);
  nextBtn.classList.toggle("hidden", !hasMultiple);
  counter.classList.toggle("hidden", !hasMultiple);
  thumbs.classList.toggle("hidden", !hasMultiple);

  if (hasMultiple) {
    counter.textContent = `${idx + 1} / ${imgs.length}`;
    thumbs.innerHTML = imgs
      .map(
        (url, i) => `
        <button
          type="button"
          class="gallery-thumb ${i === idx ? "active" : ""}"
          onclick="selectLensGalleryImage(${i})"
          aria-label="View angle ${i + 1}"
        >
          <img src="${escapeHtml(resolveImageUrl(url, fallbackName))}" alt="Angle ${i + 1}" />
        </button>`
      )
      .join("");
  } else {
    thumbs.innerHTML = "";
  }
}

function selectLensGalleryImage(idx) {
  if (!state.lensGalleryImages.length) return;
  state.lensGalleryIdx = ((idx % state.lensGalleryImages.length) + state.lensGalleryImages.length) % state.lensGalleryImages.length;
  renderLensGallery();
}

function stepLensGallery(delta) {
  selectLensGalleryImage(state.lensGalleryIdx + delta);
}

function openLensModal(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const inCart = getCartQtyForProduct(productId);
  const available = product.stock - inCart;
  if (available <= 0) {
    showToast(`All ${product.stock} available unit(s) of "${product.name}" are already in your cart.`, "error");
    return;
  }

  state.lensSelection = {
    productId,
    lensType: "Single Vision",
    qty: 1,
  };
  state.lensGalleryImages = getProductImages(product);
  state.lensGalleryIdx = Math.min(state.cardImageIdx[productId] || 0, Math.max(0, state.lensGalleryImages.length - 1));

  $("lens-form").reset();
  $("lens-rx-toggle").checked = false;
  $("lens-rx-fields").classList.add("hidden");

  $("lens-prod-meta").textContent = [product.category, product.shape].filter(Boolean).join(" • ");
  $("lens-prod-name").textContent = product.name;
  $("lens-prod-price").textContent = formatINRShort(product.price);
  $("lens-prod-stock").textContent = `${available} left to add`;

  renderLensGallery();
  renderLensOptions();
  updateLensModalTotal();
  setReviewRating(5);
  $("review-form").reset();
  loadProductReviews(productId);
  $("lens-modal").classList.remove("hidden");
}

function setReviewRating(rating) {
  const val = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));
  state.reviewRating = val;
  document.querySelectorAll("#review-star-picker .star-pick").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.star) <= val);
  });
  const label = $("review-rating-label");
  if (label) {
    label.textContent = `${val} / 5 ${val === 1 ? "Star" : "Stars"}`;
  }
}

function renderStarsString(rating) {
  const r = Math.min(5, Math.max(0, Math.round(Number(rating) || 0)));
  return `<span class="text-[#E6B86A]">${"★".repeat(r)}</span><span class="text-[#3A3228]">${"★".repeat(5 - r)}</span>`;
}

async function loadProductReviews(productId) {
  const listEl = $("reviews-list");
  const badgeEl = $("reviews-summary-badge");
  if (!listEl || !badgeEl) return;

  listEl.innerHTML = `<div class="text-xs text-muted py-3 text-center">Loading reviews...</div>`;
  try {
    const data = await apiFetch(`/api/products/${productId}/reviews`);
    if (data.review_count > 0 && data.average_rating != null) {
      badgeEl.textContent = `★ ${Number(data.average_rating).toFixed(1)} • ${data.review_count} ${data.review_count === 1 ? "review" : "reviews"}`;
    } else {
      badgeEl.textContent = "No reviews yet";
    }

    const reviews = Array.isArray(data.reviews) ? data.reviews : [];
    if (!reviews.length) {
      listEl.innerHTML = `<div class="text-xs text-muted py-4 text-center">Be the first to review this eyewear!</div>`;
      return;
    }

    const ownerLoggedIn = isOwnerLoggedIn();
    listEl.innerHTML = reviews
      .map((r) => {
        const dateStr = r.created_at
          ? new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
          : "";
        return `
          <div class="glass-subtle p-3.5 space-y-1.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-semibold text-sm">${escapeHtml(r.customer_name)}</span>
                  <span class="text-xs tracking-wide" aria-label="${r.rating} out of 5 stars">${renderStarsString(r.rating)}</span>
                </div>
                ${dateStr ? `<div class="text-[10px] text-muted">${escapeHtml(dateStr)}</div>` : ""}
              </div>
              ${
                ownerLoggedIn
                  ? `<button type="button" class="btn-danger-soft !py-1 !px-2 !text-[11px] shrink-0" onclick="deleteProductReview(${r.id}, ${productId})">Delete</button>`
                  : ""
              }
            </div>
            ${r.comment ? `<p class="text-xs text-secondary leading-relaxed">${escapeHtml(r.comment)}</p>` : ""}
          </div>`;
      })
      .join("");
  } catch (err) {
    listEl.innerHTML = `<div class="text-xs text-rose-500 py-3 text-center">Could not load reviews: ${escapeHtml(err.message)}</div>`;
  }
}

async function handleReviewSubmit(e) {
  e.preventDefault();
  const productId = state.lensSelection.productId;
  if (!productId) return;

  const name = $("review-name").value.trim();
  const comment = $("review-comment").value.trim();
  if (!name) {
    showToast("Please enter your name.", "error");
    return;
  }

  const btn = $("review-submit-btn");
  btn.disabled = true;
  btn.textContent = "Submitting...";

  try {
    await apiFetch(`/api/products/${productId}/reviews`, {
      method: "POST",
      body: JSON.stringify({
        customer_name: name,
        rating: state.reviewRating,
        comment: comment || null,
      }),
    });

    $("review-form").reset();
    setReviewRating(5);
    await Promise.all([loadProductReviews(productId), loadProducts()]);
    showToast("Thank you! Your review has been posted.", "success");
  } catch (err) {
    showToast(`Failed to submit review: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Submit Review";
  }
}

async function deleteProductReview(reviewId, productId) {
  if (!confirm("Delete this customer review?")) return;
  try {
    await apiFetch(`/api/reviews/${reviewId}`, { method: "DELETE" });
    await Promise.all([loadProductReviews(productId), loadProducts()]);
    showToast("Review deleted.", "info");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

function closeLensModal() {
  $("lens-modal").classList.add("hidden");
}

function changeLensQty(delta) {
  const product = state.products.find((p) => p.id === state.lensSelection.productId);
  if (!product) return;
  const maxAddable = Math.max(1, product.stock - getCartQtyForProduct(product.id));
  const next = state.lensSelection.qty + delta;
  if (next < 1) return;
  if (next > maxAddable) {
    showToast(`Only ${maxAddable} more unit(s) available in stock.`, "error");
    return;
  }
  state.lensSelection.qty = next;
  updateLensModalTotal();
}

function readLensRx() {
  if (!$("lens-rx-toggle").checked) return null;
  const rx = {
    od_sph: $("lens-rx-od-sph").value.trim() || null,
    od_cyl: $("lens-rx-od-cyl").value.trim() || null,
    od_axis: $("lens-rx-od-axis").value.trim() || null,
    od_add: $("lens-rx-od-add").value.trim() || null,
    os_sph: $("lens-rx-os-sph").value.trim() || null,
    os_cyl: $("lens-rx-os-cyl").value.trim() || null,
    os_axis: $("lens-rx-os-axis").value.trim() || null,
    os_add: $("lens-rx-os-add").value.trim() || null,
    pd: $("lens-rx-pd").value.trim() || null,
  };
  return Object.values(rx).some(Boolean) ? rx : null;
}

function formatRxOneLine(rx) {
  if (!rx) return "";
  const parts = [];
  const od = [rx.od_sph, rx.od_cyl, rx.od_axis, rx.od_add].filter(Boolean).join("/");
  const os = [rx.os_sph, rx.os_cyl, rx.os_axis, rx.os_add].filter(Boolean).join("/");
  if (od) parts.push(`OD ${od}`);
  if (os) parts.push(`OS ${os}`);
  if (rx.pd) parts.push(`PD ${rx.pd}`);
  return parts.join(" • ");
}

function handleLensAddToCart(e) {
  e.preventDefault();
  const product = state.products.find((p) => p.id === state.lensSelection.productId);
  if (!product) return;

  const options = getActiveLensOptions();
  const opt = options.find((o) => o.name === state.lensSelection.lensType) || options[0];
  if (!opt) return;
  const qty = state.lensSelection.qty;
  const maxAddable = product.stock - getCartQtyForProduct(product.id);
  if (qty > maxAddable) {
    showToast(`Only ${Math.max(0, maxAddable)} more unit(s) available.`, "error");
    return;
  }

  const rx = readLensRx();
  const rxSig = rx ? JSON.stringify(rx) : "";
  const cartKey = `${product.id}::${opt.name}::${rxSig}`;
  const unitPrice = Number(product.price) + Number(opt.price || 0);

  const existing = state.cart.find((i) => i.cart_key === cartKey);
  if (existing) {
    existing.qty += qty;
  } else {
    state.cart.push({
      cart_key: cartKey,
      product_id: product.id,
      name: product.name,
      base_price: Number(product.price),
      lens_type: opt.name,
      lens_price: Number(opt.price || 0),
      price: unitPrice,
      qty,
      rx,
    });
  }

  saveCart();
  renderCart();
  closeLensModal();
  showToast(`Added "${product.name}" (${opt.name}) to cart`, "success");
  openCartDrawer();
}

function saveCart() {
  localStorage.setItem("lenscare_cart", JSON.stringify(state.cart));
  const totalQty = state.cart.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  $("cart-badge").textContent = totalQty;
}

function getCartTotals(paymentMethod = null) {
  const framesSubtotal = state.cart.reduce(
    (sum, i) => sum + Number(i.base_price != null ? i.base_price : i.price || 0) * Number(i.qty || 0),
    0
  );
  const lensCharges = state.cart.reduce(
    (sum, i) => sum + Number(i.lens_price || 0) * Number(i.qty || 0),
    0
  );
  const subtotal = state.cart.reduce((sum, i) => sum + Number(i.price || 0) * Number(i.qty || 0), 0);
  const gstRate = state.cartGstRate;
  const gstAmount = Math.round(subtotal * gstRate) / 100;
  const grandTotal = Math.round((subtotal + gstAmount) * 100) / 100;

  const activeMethod = paymentMethod || state.selectedPaymentMethod || "UPI";
  const codFee = activeMethod === "COD" ? Math.max(0, Number(state.codHandlingFee || 0)) : 0;
  const discountAmount = state.appliedCoupon
    ? Math.min(grandTotal, Math.max(0, Number(state.appliedCoupon.discount_amount || 0)))
    : 0;
  const payableTotal = Math.max(0, Math.round((grandTotal + codFee - discountAmount) * 100) / 100);

  return {
    framesSubtotal,
    lensCharges,
    subtotal,
    gstRate,
    gstAmount,
    grandTotal,
    codFee,
    discountAmount,
    payableTotal,
  };
}

function setCartGstRate(rate) {
  state.cartGstRate = rate === 18 ? 18 : 12;
  localStorage.setItem("lenscare_cart_gst", String(state.cartGstRate));
  document.querySelectorAll(".gst-toggle-btn[data-cart-gst]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.cartGst) === state.cartGstRate);
  });
  renderCartTotals();
}

function renderCartTotals() {
  const { subtotal, gstRate, gstAmount, grandTotal } = getCartTotals();
  $("cart-subtotal").textContent = formatINR(subtotal);
  $("cart-gst-rate").textContent = gstRate;
  $("cart-gst-amount").textContent = formatINR(gstAmount);
  $("cart-total").textContent = formatINR(grandTotal);
}

function updateCartItemQty(index, delta) {
  const item = state.cart[index];
  if (!item) return;
  const next = item.qty + delta;
  if (next <= 0) {
    state.cart.splice(index, 1);
  } else {
    const product = state.products.find((p) => p.id === item.product_id);
    if (product && delta > 0 && getCartQtyForProduct(item.product_id) + delta > product.stock) {
      showToast(`Only ${product.stock} unit(s) of "${product.name}" in stock.`, "error");
      return;
    }
    item.qty = next;
  }
  saveCart();
  renderCart();
}

function removeCartItem(index) {
  state.cart.splice(index, 1);
  saveCart();
  renderCart();
}

function renderCart() {
  const list = $("cart-items-list");
  document.querySelectorAll(".gst-toggle-btn[data-cart-gst]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.cartGst) === state.cartGstRate);
  });

  if (!state.cart.length) {
    list.innerHTML = `<div class="text-center text-sm text-muted py-12">Your cart is empty. Select a frame from the Storefront to choose lenses &amp; add to cart.</div>`;
    renderCartTotals();
    return;
  }

  renderCartTotals();
  list.innerHTML = state.cart
    .map((i, idx) => {
      const rxSummary = formatRxOneLine(i.rx);
      const lensLabel = i.lens_type || "Frame Only";
      return `
        <div class="glass-subtle p-3.5 space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-semibold text-sm leading-snug">${escapeHtml(i.name)}</div>
              <div class="flex flex-wrap items-center gap-1.5 mt-1">
                <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E6B86A]/15 text-[#E6B86A] border border-[#E6B86A]/30">
                  ${escapeHtml(lensLabel)}${i.lens_price ? ` (+${formatINRShort(i.lens_price)})` : ""}
                </span>
              </div>
              ${
                rxSummary
                  ? `<div class="text-[11px] text-muted font-mono mt-1 break-words">${escapeHtml(rxSummary)}</div>`
                  : ""
              }
            </div>
            <button type="button" class="text-muted hover:text-rose-500 text-xs px-1" onclick="removeCartItem(${idx})" title="Remove">✕</button>
          </div>
          <div class="flex items-center justify-between pt-2 border-t glass-divider">
            <div class="flex items-center gap-2">
              <button type="button" class="btn-glass !w-7 !h-7 !p-0" onclick="updateCartItemQty(${idx}, -1)">−</button>
              <span class="text-sm font-semibold tabular-nums w-5 text-center">${i.qty}</span>
              <button type="button" class="btn-glass !w-7 !h-7 !p-0" onclick="updateCartItemQty(${idx}, 1)">+</button>
            </div>
            <div class="text-right leading-tight">
              <div class="font-bold text-sm tabular-nums">${formatINR(Number(i.price) * i.qty)}</div>
              <div class="text-[10px] text-muted tabular-nums">${formatINRShort(i.price)} × ${i.qty}</div>
            </div>
          </div>
        </div>`;
    })
    .join("");
}

function openCartDrawer() {
  renderCart();
  $("cart-overlay").classList.remove("hidden");
  requestAnimationFrame(() => $("cart-drawer").classList.add("open"));
}

function closeCartDrawer() {
  $("cart-drawer").classList.remove("open");
  setTimeout(() => $("cart-overlay").classList.add("hidden"), 280);
}

function summarizeCartLensTypes() {
  const unique = [...new Set(state.cart.map((i) => i.lens_type || "Frame Only"))];
  return unique.join(", ");
}

function setOrderDeliveryType(type) {
  state.orderDeliveryType = type === "Home Delivery" ? "Home Delivery" : "Store Pickup";
  const isDelivery = state.orderDeliveryType === "Home Delivery";

  document.querySelectorAll("[data-delivery-type]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.deliveryType === state.orderDeliveryType);
  });
  const fields = $("order-delivery-fields");
  if (fields) fields.classList.toggle("hidden", !isDelivery);

  $("order-address").required = isDelivery;
  $("order-city").required = isDelivery;
  $("order-pincode").required = isDelivery;
}

function formatOrderAddress(order) {
  if (!order || order.delivery_type !== "Home Delivery") return "";
  const parts = [];
  if (order.address_line && order.address_line.trim()) parts.push(order.address_line.trim());
  if (order.landmark && order.landmark.trim()) parts.push(`Near ${order.landmark.trim()}`);
  const cityPin = [order.city, order.pincode].map((v) => String(v || "").trim()).filter(Boolean).join(" - ");
  if (cityPin) parts.push(cityPin);
  return parts.join(", ");
}

async function handleOrderSubmit(e) {
  e.preventDefault();
  if (!state.cart.length) {
    showToast("Add at least one item to place an order.", "error");
    return;
  }

  const deliveryType = state.orderDeliveryType;
  const addressLine = $("order-address").value.trim();
  const city = $("order-city").value.trim() || "Ahilyanagar";
  const pincode = $("order-pincode").value.replace(/\D/g, "");
  const customerName = $("order-name").value.trim();
  const customerPhone = $("order-phone").value.trim();

  if (!customerName || !customerPhone) {
    showToast("Please enter your name and phone number.", "error");
    return;
  }

  if (deliveryType === "Home Delivery") {
    if (!addressLine) {
      showToast("Please enter your full delivery address.", "error");
      return;
    }
    if (!city) {
      showToast("Please enter your city.", "error");
      return;
    }
    if (!/^\d{6}$/.test(pincode)) {
      showToast("Please enter a valid 6-digit Pincode.", "error");
      return;
    }
  }

  openPaymentsModal();
}

function openPaymentsModal() {
  const modal = $("payments-modal");
  if (!modal) return;
  closeCartDrawer();
  state.selectedPaymentMethod = state.selectedPaymentMethod === "COD" ? "COD" : "UPI";
  state.payBreakdownOpen = false;
  const bar = $("pay-summary-bar");
  const details = $("pay-summary-details");
  if (bar) bar.classList.remove("open");
  if (details) details.classList.add("hidden");

  selectPaymentAccordion(state.selectedPaymentMethod);
  renderPaymentCheckoutSummary();
  modal.classList.remove("hidden");
}

function closePaymentsModal() {
  const modal = $("payments-modal");
  if (modal) modal.classList.add("hidden");
}

function backToCartFromPayment() {
  closePaymentsModal();
  openCartDrawer();
}

function togglePaySummaryBreakdown() {
  state.payBreakdownOpen = !state.payBreakdownOpen;
  const bar = $("pay-summary-bar");
  const details = $("pay-summary-details");
  if (bar) bar.classList.toggle("open", state.payBreakdownOpen);
  if (details) details.classList.toggle("hidden", !state.payBreakdownOpen);
}

function selectPaymentAccordion(method) {
  const normalized = ["UPI", "COD", "CARD", "EMI"].includes(method) ? method : "UPI";
  if (normalized === "UPI" || normalized === "COD") {
    state.selectedPaymentMethod = normalized;
  }
  document.querySelectorAll("#payments-modal .pay-accordion-item").forEach((item) => {
    const panel = item.dataset.payPanel;
    if (panel === "COUPON") return; // keep coupon accordion independent
    item.classList.toggle("open", panel === normalized);
  });
  renderPaymentCheckoutSummary();
}

function toggleCouponAccordion() {
  const couponItem = document.querySelector('#payments-modal .pay-accordion-item[data-pay-panel="COUPON"]');
  if (couponItem) couponItem.classList.toggle("open");
}

function getCheckoutUpiConfig() {
  const source = state.storeInfo || state.settings || {};
  return {
    upiId: String(source.upi_id || "").trim(),
    payeeName: String(source.payee_name || "LENSCARE Optical").trim() || "LENSCARE Optical",
  };
}

function renderPaymentCheckoutSummary() {
  const method = state.selectedPaymentMethod || "UPI";
  const totals = getCartTotals(method);
  const formattedPayable = formatINR(totals.payableTotal);

  if ($("pay-summary-grand")) $("pay-summary-grand").textContent = formattedPayable;
  if ($("pay-bd-frames")) $("pay-bd-frames").textContent = formatINR(totals.framesSubtotal);
  if ($("pay-bd-lenses")) $("pay-bd-lenses").textContent = formatINR(totals.lensCharges);
  if ($("pay-bd-gst-rate")) $("pay-bd-gst-rate").textContent = totals.gstRate;
  if ($("pay-bd-gst")) $("pay-bd-gst").textContent = formatINR(totals.gstAmount);
  if ($("pay-bd-payable")) $("pay-bd-payable").textContent = formattedPayable;

  const codFeeVal = Number(state.codHandlingFee || 0);
  if ($("pay-cod-fee-label")) {
    $("pay-cod-fee-label").textContent = codFeeVal > 0 ? formatINR(codFeeVal) : "₹0 (Free)";
  }
  if ($("pay-cod-subtitle")) {
    $("pay-cod-subtitle").textContent =
      codFeeVal > 0
        ? `Pay on delivery/pickup (+${formatINRShort(codFeeVal)} handling fee)`
        : "Pay cash or UPI upon delivery / pickup";
  }
  if ($("pay-bd-cod-row")) {
    $("pay-bd-cod-row").classList.toggle("hidden", method !== "COD" || codFeeVal <= 0);
  }
  if ($("pay-bd-cod")) $("pay-bd-cod").textContent = formatINR(totals.codFee);

  const hasDiscount = Boolean(state.appliedCoupon && totals.discountAmount > 0);
  if ($("pay-bd-discount-row")) $("pay-bd-discount-row").classList.toggle("hidden", !hasDiscount);
  if (hasDiscount) {
    if ($("pay-bd-coupon-label")) $("pay-bd-coupon-label").textContent = state.appliedCoupon.code;
    if ($("pay-bd-discount")) $("pay-bd-discount").textContent = `−${formatINR(totals.discountAmount)}`;
  }

  document.querySelectorAll("#payments-modal .pay-btn-amt").forEach((el) => {
    el.textContent = formatINRShort(totals.payableTotal);
  });

  // Customer snapshot line
  const snap = $("pay-customer-snapshot");
  if (snap) {
    const name = $("order-name").value.trim() || "Customer";
    const phone = $("order-phone").value.trim() || "";
    const fulfillment = state.orderDeliveryType || "Store Pickup";
    snap.innerHTML = `
      <span>Delivering to <strong class="text-[#F5F0E6]">${escapeHtml(name)}</strong>${phone ? ` · ${escapeHtml(phone)}` : ""}</span>
      <span class="px-2 py-0.5 rounded-full bg-[#161310] border border-[#26211B] text-[#E6B86A] font-medium">${escapeHtml(fulfillment)}</span>`;
  }

  // Coupon applied pill
  const appliedBox = $("pay-coupon-applied");
  const couponSub = $("pay-coupon-subtitle");
  if (appliedBox) {
    appliedBox.classList.toggle("hidden", !state.appliedCoupon);
    if (state.appliedCoupon && $("pay-coupon-applied-text")) {
      $("pay-coupon-applied-text").textContent = `${state.appliedCoupon.code} applied — saved ${formatINR(totals.discountAmount)}`;
    }
  }
  if (couponSub) {
    couponSub.textContent = state.appliedCoupon
      ? `${state.appliedCoupon.code} applied (−${formatINRShort(totals.discountAmount)})`
      : "Apply a coupon or store credit before paying";
  }

  // UPI ID, Deep Link & QR Code
  const { upiId, payeeName } = getCheckoutUpiConfig();
  const upiTotals = getCartTotals("UPI");
  const upiIdEl = $("checkout-upi-id");
  const upiLinkEl = $("checkout-upi-deeplink");
  const qrBox = $("checkout-upi-qr");
  const missingNote = $("checkout-upi-missing-note");

  if (upiId) {
    const amt = upiTotals.payableTotal.toFixed(2);
    const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
      payeeName
    )}&am=${encodeURIComponent(amt)}&cu=INR&tn=${encodeURIComponent("LENSCARE Optical Order")}`;
    if (upiIdEl) upiIdEl.textContent = upiId;
    if (upiLinkEl) {
      upiLinkEl.href = upiUri;
      upiLinkEl.classList.remove("opacity-50", "pointer-events-none");
    }
    if (missingNote) missingNote.classList.add("hidden");
    if (qrBox && typeof window.QRCode === "function") {
      qrBox.innerHTML = "";
      new window.QRCode(qrBox, {
        text: upiUri,
        width: 132,
        height: 132,
        colorDark: "#0C0A09",
        colorLight: "#FFFFFF",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
    }
  } else {
    if (upiIdEl) upiIdEl.textContent = "Not configured";
    if (upiLinkEl) {
      upiLinkEl.href = "#";
      upiLinkEl.classList.add("opacity-50", "pointer-events-none");
    }
    if (missingNote) missingNote.classList.remove("hidden");
    if (qrBox) {
      qrBox.innerHTML = `<div class="text-[10px] text-slate-600 text-center font-medium px-2">UPI QR will appear once Owner adds UPI ID</div>`;
    }
  }
}

function copyCheckoutUpiId() {
  const { upiId } = getCheckoutUpiConfig();
  if (!upiId) {
    showToast("Store UPI ID is not configured yet.", "error");
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(upiId)
      .then(() => showToast("UPI ID copied!", "success"))
      .catch(() => showToast(`UPI ID: ${upiId}`, "info"));
  } else {
    showToast(`UPI ID: ${upiId}`, "info");
  }
}

async function applyCheckoutCoupon() {
  const input = $("pay-coupon-input");
  const feedback = $("pay-coupon-feedback");
  const btn = $("pay-apply-coupon-btn");
  const code = (input.value || "").trim().toUpperCase();
  if (!code) {
    showToast("Please enter a promo or gift code.", "error");
    return;
  }

  const { subtotal } = getCartTotals("UPI");
  if (btn) btn.disabled = true;
  if (feedback) {
    feedback.className = "text-xs text-[#A8A095]";
    feedback.textContent = "Validating code...";
  }
  try {
    const res = await apiFetch("/api/orders/validate-coupon", {
      method: "POST",
      body: JSON.stringify({ code, subtotal }),
    });
    state.appliedCoupon = {
      code: res.code,
      label: res.label,
      discount_amount: Number(res.discount_amount || 0),
    };
    if (feedback) feedback.className = "hidden";
    renderPaymentCheckoutSummary();
    showToast(`Coupon ${res.code} applied! Saved ${formatINR(res.discount_amount)}.`, "success");
  } catch (err) {
    state.appliedCoupon = null;
    if (feedback) {
      feedback.className = "text-xs text-rose-300";
      feedback.textContent = err.message || "Invalid promo code.";
    }
    renderPaymentCheckoutSummary();
  } finally {
    if (btn) btn.disabled = false;
  }
}

function removeCheckoutCoupon() {
  state.appliedCoupon = null;
  if ($("pay-coupon-input")) $("pay-coupon-input").value = "";
  if ($("pay-coupon-feedback")) $("pay-coupon-feedback").className = "hidden";
  renderPaymentCheckoutSummary();
  showToast("Promo code removed.", "info");
}

async function submitCheckoutOrder(paymentMethod) {
  if (!state.cart.length) {
    showToast("Add at least one item to place an order.", "error");
    closePaymentsModal();
    return;
  }

  const method = paymentMethod === "UPI" ? "UPI" : "COD";
  const utrNumber = method === "UPI" ? ($("pay-utr-input")?.value || "").trim() || null : null;
  const paymentStatus = method === "UPI" && utrNumber ? "verification_pending" : "pending";

  const deliveryType = state.orderDeliveryType;
  const addressLine = $("order-address").value.trim();
  const landmark = $("order-landmark").value.trim();
  const city = $("order-city").value.trim() || "Ahilyanagar";
  const pincode = $("order-pincode").value.replace(/\D/g, "");

  const btn = method === "UPI" ? $("pay-confirm-upi-btn") : $("pay-confirm-cod-btn");
  if (btn) btn.disabled = true;

  try {
    const totals = getCartTotals(method);
    const rxEntries = state.cart
      .filter((i) => i.rx)
      .map((i) => ({ item: i.name, lens_type: i.lens_type, rx: i.rx }));
    const payload = {
      customer_name: $("order-name").value.trim(),
      phone: $("order-phone").value.trim(),
      cart_items_json: JSON.stringify(state.cart),
      lens_type: summarizeCartLensTypes(),
      rx_details_json: JSON.stringify({
        gst_percent: totals.gstRate,
        subtotal: totals.subtotal,
        frames_subtotal: totals.framesSubtotal,
        lens_charges: totals.lensCharges,
        gst_amount: totals.gstAmount,
        cod_fee: totals.codFee,
        coupon_code: state.appliedCoupon ? state.appliedCoupon.code : null,
        discount_amount: totals.discountAmount,
        payment_method: method,
        payment_status: paymentStatus,
        utr_number: utrNumber,
        prescriptions: rxEntries,
      }),
      total_amount: totals.payableTotal,
      status: "Pending",
      delivery_type: deliveryType,
      address_line: deliveryType === "Home Delivery" ? addressLine : null,
      landmark: deliveryType === "Home Delivery" ? landmark || null : null,
      city: deliveryType === "Home Delivery" ? city : null,
      pincode: deliveryType === "Home Delivery" ? pincode : null,
      payment_method: method,
      payment_status: paymentStatus,
      utr_number: utrNumber,
      cod_fee: totals.codFee,
      coupon_code: state.appliedCoupon ? state.appliedCoupon.code : null,
      discount_amount: totals.discountAmount,
    };

    const createdOrder = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    state.cart = [];
    state.appliedCoupon = null;
    if ($("pay-utr-input")) $("pay-utr-input").value = "";
    if ($("pay-coupon-input")) $("pay-coupon-input").value = "";
    if ($("pay-coupon-feedback")) $("pay-coupon-feedback").className = "hidden";
    saveCart();
    renderCart();
    $("order-checkout-form").reset();
    $("order-city").value = "Ahilyanagar";
    setOrderDeliveryType("Store Pickup");
    closePaymentsModal();
    showToast(`Order #ORD-${createdOrder.id} placed via ${method}!`, "success");

    if (isOwnerLoggedIn()) {
      await loadOrders();
    }
    openOrderBillModal(createdOrder, { isNewOrder: true });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await sendOrderPdfToWhatsApp(createdOrder.id, $("order-bill-wa-btn"), { isAuto: true });
  } catch (err) {
    showToast(`Order failed: ${err.message}`, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function handleWhatsAppOrder() {
  if (!state.cart.length) {
    showToast("Your cart is empty. Add eyewear before ordering on WhatsApp.", "error");
    return;
  }
  const customerName = $("order-name").value.trim() || "Walk-in / Online Customer";
  const customerPhone = $("order-phone").value.trim() || "Not provided";
  const { subtotal, gstRate, gstAmount, grandTotal } = getCartTotals();
  const deliveryType = state.orderDeliveryType;

  const lines = [
    "Hello *LENSCARE Optical*! I'd like to place an order:",
    "",
    `*Customer:* ${customerName}`,
    `*Phone:* ${customerPhone}`,
    `*Fulfillment:* ${deliveryType}`,
  ];

  if (deliveryType === "Home Delivery") {
    const addr = formatOrderAddress({
      delivery_type: deliveryType,
      address_line: $("order-address").value.trim(),
      landmark: $("order-landmark").value.trim(),
      city: $("order-city").value.trim() || "Ahilyanagar",
      pincode: $("order-pincode").value.replace(/\D/g, ""),
    });
    if (addr) lines.push(`*Delivery Address:* ${addr}`);
  } else {
    lines.push(`*Pickup Store:* ${STORE_ADDRESS}`);
  }

  lines.push("", "*Order Items:*");

  state.cart.forEach((item, i) => {
    const lineTotal = formatINR(Number(item.price) * item.qty);
    lines.push(`${i + 1}. ${item.name} × ${item.qty} — ${lineTotal}`);
    lines.push(`   Lens: ${item.lens_type || "Frame Only"}${item.lens_price ? ` (+${formatINRShort(item.lens_price)})` : ""}`);
    const rxText = formatRxOneLine(item.rx);
    if (rxText) lines.push(`   Rx: ${rxText}`);
  });

  lines.push(
    "",
    `Subtotal: ${formatINR(subtotal)}`,
    `GST (${gstRate}%): ${formatINR(gstAmount)}`,
    `*Grand Total: ${formatINR(grandTotal)}*`
  );

  window.open(getWhatsAppBaseUrl(lines.join("\n")), "_blank", "noopener,noreferrer");
  showToast("Opening WhatsApp with your order summary!", "success");
}

// ---------------------------------------------------------------------------
// Tab 2: Billing / POS
// ---------------------------------------------------------------------------
function renderPosProductSelect() {
  const select = $("pos-product-select");
  if (!select) return;
  if (!state.products.length) {
    select.innerHTML = `<option value="">No products available</option>`;
    return;
  }
  select.innerHTML = state.products
    .map(
      (p) =>
        `<option value="${p.id}" ${p.stock <= 0 ? "disabled" : ""}>${escapeHtml(
          p.name
        )} — ${formatINRShort(p.price)} (${p.stock} in stock)</option>`
    )
    .join("");
}

function updateNextInvoicePreview() {
  const el = $("pos-next-invoice");
  if (!el) return;
  if (state.editingBillId && state.editingInvoiceNo) {
    el.textContent = `${state.editingInvoiceNo} (Editing)`;
    return;
  }
  const year = new Date().getFullYear();
  let maxSeq = 0;
  const prefix = `#LC-${year}-`;
  state.bills.forEach((b) => {
    if (b.invoice_no && b.invoice_no.startsWith(prefix)) {
      const n = parseInt(b.invoice_no.slice(prefix.length), 10);
      if (!Number.isNaN(n)) maxSeq = Math.max(maxSeq, n);
    }
  });
  el.textContent = `${prefix}${String(maxSeq + 1).padStart(3, "0")}`;
}

function addPosProductItem() {
  const productId = parseInt($("pos-product-select").value, 10);
  const qty = parseInt($("pos-product-qty").value, 10) || 1;
  const product = state.products.find((p) => p.id === productId);
  if (!product) {
    showToast("Select a product from inventory.", "error");
    return;
  }
  if (qty <= 0) {
    showToast("Quantity must be at least 1.", "error");
    return;
  }
  const existing = state.posItems.find((i) => i.product_id === productId);
  const nextQty = (existing ? existing.qty : 0) + qty;
  if (nextQty > product.stock) {
    showToast(`Only ${product.stock} unit(s) available for "${product.name}".`, "error");
    return;
  }
  if (existing) {
    existing.qty = nextQty;
  } else {
    state.posItems.push({
      product_id: product.id,
      name: product.name,
      price: Number(product.price),
      qty,
    });
  }
  $("pos-product-qty").value = 1;
  renderPosItems();
}

function addPosCustomItem() {
  const name = $("pos-custom-name").value.trim();
  const qty = parseInt($("pos-custom-qty").value, 10) || 1;
  const price = parseFloat($("pos-custom-price").value);
  if (!name || Number.isNaN(price) || price < 0) {
    showToast("Enter a valid custom item name and price.", "error");
    return;
  }
  state.posItems.push({ name, qty: Math.max(1, qty), price });
  $("pos-custom-name").value = "";
  $("pos-custom-qty").value = 1;
  $("pos-custom-price").value = "";
  renderPosItems();
}

function removePosItem(index) {
  state.posItems.splice(index, 1);
  renderPosItems();
}

function updatePosItemQty(index, delta) {
  const item = state.posItems[index];
  if (!item) return;
  const next = item.qty + delta;
  if (next <= 0) {
    state.posItems.splice(index, 1);
  } else {
    if (item.product_id) {
      const product = state.products.find((p) => p.id === item.product_id);
      if (product && next > product.stock) {
        showToast(`Only ${product.stock} in stock.`, "error");
        return;
      }
    }
    item.qty = next;
  }
  renderPosItems();
}

function setPosDiscountMode(mode) {
  state.posDiscountMode = mode === "%" ? "%" : "₹";
  document.querySelectorAll("[data-discount-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.discountMode === state.posDiscountMode);
  });
  recalculatePosTotals();
}

const ALLOWED_GST_RATES = [0, 5, 12, 18];

function setPosGstRate(rate) {
  const num = Number(rate);
  state.posGstRate = ALLOWED_GST_RATES.includes(num) ? num : 12;
  document.querySelectorAll("[data-pos-gst]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.posGst) === state.posGstRate);
  });
  recalculatePosTotals();
}

function updatePosItemPrice(index, value) {
  const item = state.posItems[index];
  if (!item) return;
  const price = Math.max(0, parseFloat(value) || 0);
  item.price = price;
  const rowTotal = document.getElementById(`pos-row-total-${index}`);
  if (rowTotal) rowTotal.textContent = formatINR(price * item.qty);
  recalculatePosTotals();
}

function renderPosItems() {
  const tbody = $("pos-items-body");
  if (!state.posItems.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-6">No items added yet. Pick a frame or add a custom lens/service above.</td></tr>`;
  } else {
    tbody.innerHTML = state.posItems
      .map(
        (item, idx) => `
        <tr>
          <td>
            <div class="font-medium">${escapeHtml(item.name)}</div>
            <div class="text-[11px] text-muted">${
              item.product_id ? `Inventory #${item.product_id} • auto-deducts stock` : "Custom / service item"
            }</div>
          </td>
          <td>
            <div class="inline-flex items-center gap-1.5">
              <button type="button" class="btn-glass !w-6 !h-6 !p-0 text-xs" onclick="updatePosItemQty(${idx}, -1)">−</button>
              <span class="tabular-nums w-5 text-center font-semibold">${item.qty}</span>
              <button type="button" class="btn-glass !w-6 !h-6 !p-0 text-xs" onclick="updatePosItemQty(${idx}, 1)">+</button>
            </div>
          </td>
          <td>
            <input
              type="number"
              min="0"
              step="1"
              value="${item.price}"
              aria-label="Unit Price"
              class="glass-input glass-input-sm !w-24 tabular-nums"
              oninput="updatePosItemPrice(${idx}, this.value)"
            />
          </td>
          <td id="pos-row-total-${idx}" class="tabular-nums font-semibold">${formatINR(item.price * item.qty)}</td>
          <td class="text-right">
            <button type="button" class="btn-danger-soft !py-1 !px-2" onclick="removePosItem(${idx})">✕</button>
          </td>
        </tr>`
      )
      .join("");
  }
  recalculatePosTotals();
}

function recalculatePosTotals() {
  const subtotal = state.posItems.reduce((sum, i) => sum + Number(i.price || 0) * Number(i.qty || 0), 0);
  const rawDiscount = Math.max(0, parseFloat($("pos-discount").value) || 0);
  const discount =
    state.posDiscountMode === "%"
      ? Math.min(subtotal, Math.round(subtotal * Math.min(100, rawDiscount)) / 100)
      : Math.min(subtotal, Math.round(rawDiscount * 100) / 100);
  const gstPercent = state.posGstRate;
  const advance = Math.max(0, parseFloat($("pos-advance").value) || 0);

  const taxable = Math.max(0, subtotal - discount);
  const halfRate = gstPercent / 2;
  const cgst = gstPercent <= 0 ? 0 : Math.round(taxable * halfRate) / 100;
  const sgst = gstPercent <= 0 ? 0 : Math.round(taxable * halfRate) / 100;
  const grand = Math.round((taxable + cgst + sgst) * 100) / 100;
  const balance = Math.round(Math.max(0, grand - advance) * 100) / 100;

  $("sum-subtotal").textContent = formatINR(subtotal);
  $("sum-discount-inr").textContent = `−${formatINR(discount)}`;

  const isZeroGst = gstPercent <= 0;
  $("sum-gst-zero-row").classList.toggle("hidden", !isZeroGst);
  $("sum-cgst-row").classList.toggle("hidden", isZeroGst);
  $("sum-sgst-row").classList.toggle("hidden", isZeroGst);

  $("sum-cgst-rate").textContent = halfRate;
  $("sum-sgst-rate").textContent = halfRate;
  $("sum-cgst").textContent = formatINR(cgst);
  $("sum-sgst").textContent = formatINR(sgst);
  $("sum-grand").textContent = formatINR(grand);
  $("sum-balance").textContent = formatINR(balance);

  return { subtotal, discount, gstPercent, advance, grand, balance };
}

function clearEditModeUI() {
  state.editingBillId = null;
  state.editingInvoiceNo = "";
  const banner = $("pos-editing-banner");
  if (banner) banner.classList.add("hidden");
  const submitBtn = $("pos-submit-btn");
  if (submitBtn) submitBtn.textContent = "Save Bill";
  updateNextInvoicePreview();
}

function resetPosForm() {
  clearEditModeUI();
  $("pos-form").reset();
  $("pos-date").value = todayISO();
  $("pos-discount").value = 0;
  $("pos-advance").value = 0;
  state.posItems = [];
  setPosDiscountMode("₹");
  setPosGstRate(12);
  renderPosItems();
}

function startEditBill(billId) {
  const bill = state.bills.find((b) => b.id === billId);
  if (!bill) {
    showToast("Bill not found.", "error");
    return;
  }

  state.editingBillId = bill.id;
  state.editingInvoiceNo = bill.invoice_no;

  dismissPosConfirmBanner();
  switchTab("pos");

  // Populate customer & order details
  $("pos-name").value = bill.customer_name || "";
  $("pos-phone").value = bill.phone || "";
  $("pos-age").value = bill.age !== null && bill.age !== undefined ? bill.age : "";
  $("pos-date").value = bill.date || todayISO();
  $("pos-delivery").value = bill.delivery_date || "";
  $("pos-payment-mode").value = bill.payment_mode || "UPI";
  $("pos-status").value = bill.status || "";

  // Populate OD / OS Prescription
  const rx = bill.prescription || {};
  $("rx-od-sph").value = rx.od_sph || "";
  $("rx-od-cyl").value = rx.od_cyl || "";
  $("rx-od-axis").value = rx.od_axis || "";
  $("rx-od-add").value = rx.od_add || "";
  $("rx-os-sph").value = rx.os_sph || "";
  $("rx-os-cyl").value = rx.os_cyl || "";
  $("rx-os-axis").value = rx.os_axis || "";
  $("rx-os-add").value = rx.os_add || "";
  $("rx-pd").value = rx.pd || "";

  // Populate line items
  try {
    const parsed = JSON.parse(bill.items_json || "[]");
    state.posItems = Array.isArray(parsed)
      ? parsed.map((i) => ({
          ...(i.product_id != null ? { product_id: i.product_id } : {}),
          name: i.name || "Item",
          qty: Number(i.qty ?? i.quantity ?? 1) || 1,
          price: Number(i.price || 0),
        }))
      : [];
  } catch {
    state.posItems = [];
  }

  // Populate discount, GST rate (preserving 0%, 5%, 12%, 18%), advance
  setPosDiscountMode("₹");
  $("pos-discount").value = Number(bill.discount || 0);
  setPosGstRate(Number(bill.gst_percent ?? 12));
  $("pos-advance").value = Number(bill.advance_paid || 0);

  // Show Editing banner & switch submit button text
  $("pos-editing-inv").textContent = bill.invoice_no;
  $("pos-editing-banner").classList.remove("hidden");
  $("pos-submit-btn").textContent = "Update Bill";
  updateNextInvoicePreview();
  renderPosItems();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function cancelEditBill() {
  resetPosForm();
  showToast("Edit cancelled.", "info");
}

async function handlePosSubmit(e) {
  e.preventDefault();
  if (!state.posItems.length) {
    showToast("Add at least one item before saving a bill.", "error");
    return;
  }

  const btn = $("pos-submit-btn");
  const isEditing = Boolean(state.editingBillId);
  const editingId = state.editingBillId;
  const editingInv = state.editingInvoiceNo;
  btn.disabled = true;
  btn.textContent = isEditing ? "Updating..." : "Saving...";

  try {
    const totals = recalculatePosTotals();
    const ageRaw = $("pos-age").value.trim();
    const deliveryRaw = $("pos-delivery").value.trim();
    const statusRaw = $("pos-status").value;

    const rx = {
      od_sph: $("rx-od-sph").value.trim() || null,
      od_cyl: $("rx-od-cyl").value.trim() || null,
      od_axis: $("rx-od-axis").value.trim() || null,
      od_add: $("rx-od-add").value.trim() || null,
      os_sph: $("rx-os-sph").value.trim() || null,
      os_cyl: $("rx-os-cyl").value.trim() || null,
      os_axis: $("rx-os-axis").value.trim() || null,
      os_add: $("rx-os-add").value.trim() || null,
      pd: $("rx-pd").value.trim() || null,
    };
    const hasRx = Object.values(rx).some(Boolean);

    if (isEditing) {
      const updatePayload = {
        customer_name: $("pos-name").value.trim(),
        phone: $("pos-phone").value.trim(),
        age: ageRaw ? parseInt(ageRaw, 10) : null,
        date: $("pos-date").value || todayISO(),
        delivery_date: deliveryRaw || null,
        status: statusRaw || (totals.balance <= 0 ? "Paid" : "Partial"),
        payment_mode: $("pos-payment-mode").value,
        discount: Math.round(totals.discount * 100) / 100,
        gst_percent: totals.gstPercent,
        advance_paid: Math.round(totals.advance * 100) / 100,
        items: state.posItems,
        prescription: hasRx ? rx : rx,
      };

      const updated = await apiFetch(`/api/bills/${editingId}`, {
        method: "PUT",
        body: JSON.stringify(updatePayload),
      });

      resetPosForm();
      await Promise.all([loadProducts(), loadBills()]);
      showToast(`Invoice ${updated.invoice_no || editingInv} updated!`, "success");
      switchTab("bills");
      return;
    }

    const createPayload = {
      customer_name: $("pos-name").value.trim(),
      phone: $("pos-phone").value.trim(),
      age: ageRaw ? parseInt(ageRaw, 10) : null,
      date: $("pos-date").value || todayISO(),
      delivery_date: deliveryRaw || null,
      status: statusRaw || null,
      payment_mode: $("pos-payment-mode").value,
      subtotal: Math.round(totals.subtotal * 100) / 100,
      discount: Math.round(totals.discount * 100) / 100,
      gst_percent: totals.gstPercent,
      advance_paid: Math.round(totals.advance * 100) / 100,
      items_json: JSON.stringify(state.posItems),
      prescription: hasRx ? rx : null,
    };

    const created = await apiFetch("/api/bills", {
      method: "POST",
      body: JSON.stringify(createPayload),
    });

    state.lastSavedBill = created;
    showPosConfirmBanner(created);
    showToast(`Saved ${created.invoice_no} & deducted stock!`, "success");
    resetPosForm();
    await Promise.all([loadProducts(), loadBills()]);
    openInvoiceModal(created);
  } catch (err) {
    showToast(`Failed to ${isEditing ? "update" : "save"} bill: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = state.editingBillId ? "Update Bill" : "Save Bill";
  }
}

// ---------------------------------------------------------------------------
// WhatsApp Bill Sharing & Confirmation Banner
// ---------------------------------------------------------------------------
function formatIndianWhatsAppPhone(rawPhone) {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  return digits;
}

function buildInvoicePdfFilename(invoiceNo) {
  const safeInv = String(invoiceNo || "invoice").replace(/[^a-zA-Z0-9_-]/g, "") || "invoice";
  return `LENSCARE_${safeInv}.pdf`;
}

function getInvoicePdfOptions(invoiceNo) {
  return {
    margin: 8,
    filename: buildInvoicePdfFilename(invoiceNo),
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function buildBillWhatsAppSummary(bill) {
  const s = state.settings || state.storeInfo || {};
  let items = [];
  try {
    items = JSON.parse(bill.items_json || "[]");
  } catch {
    items = [];
  }

  const lines = [
    "*LENSCARE OPTICAL*",
    "Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001",
    "",
    `*Invoice #:* ${bill.invoice_no}`,
    `*Date:* ${bill.date}`,
    `*Customer:* ${bill.customer_name}`,
    `*Phone:* ${bill.phone}`,
  ];

  const rx = bill.prescription;
  if (rx) {
    const od = [
      rx.od_sph ? `SPH ${rx.od_sph}` : "",
      rx.od_cyl ? `CYL ${rx.od_cyl}` : "",
      rx.od_axis ? `AXIS ${rx.od_axis}` : "",
      rx.od_add ? `ADD ${rx.od_add}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    const os = [
      rx.os_sph ? `SPH ${rx.os_sph}` : "",
      rx.os_cyl ? `CYL ${rx.os_cyl}` : "",
      rx.os_axis ? `AXIS ${rx.os_axis}` : "",
      rx.os_add ? `ADD ${rx.os_add}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    if (od || os || rx.pd) {
      lines.push("", "*Prescription (Rx):*");
      if (od) lines.push(`OD (R): ${od}`);
      if (os) lines.push(`OS (L): ${os}`);
      if (rx.pd) lines.push(`PD: ${rx.pd} mm`);
    }
  }

  lines.push("", "*Items:*");
  if (items.length) {
    items.forEach((item, idx) => {
      const qty = item.qty ?? 1;
      const amt = Number(item.price || 0) * qty;
      lines.push(`${idx + 1}. ${item.name || "Item"} × ${qty} — ${formatINR(amt)}`);
    });
  } else {
    lines.push("—");
  }

  const totalGst = Number(bill.cgst || 0) + Number(bill.sgst || 0);
  lines.push(
    "",
    `Subtotal: ${formatINR(bill.subtotal)}`,
    `Discount: − ${formatINR(bill.discount)}`,
    `GST (${bill.gst_percent}%): ${formatINR(totalGst)}`,
    `*Grand Total:* ${formatINR(bill.grand_total)}`,
    `Advance Paid: ${formatINR(bill.advance_paid)}`,
    `*Balance Due:* ${formatINR(bill.balance_due)}`,
    "",
    `*Status:* ${bill.status}`,
    `*Expected Delivery:* ${bill.delivery_date || "To be confirmed"}`
  );

  if (s.google_review_link) {
    lines.push("", `Rate us on Google ⭐: ${s.google_review_link}`);
  }
  lines.push("", "Thank you for choosing LENSCARE Optical!");
  return lines.join("\n");
}

function buildOrderWhatsAppSummary(order) {
  const s = state.settings || state.storeInfo || {};
  let items = [];
  try {
    items = JSON.parse(order.cart_items_json || "[]");
  } catch {
    items = [];
  }

  const statusLabel = order.status === "Completed" ? "Order Complete ✓" : order.status || "Pending";
  const lines = [
    "*LENSCARE OPTICAL*",
    "Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001",
    "",
    `*Order #:* #ORD-${order.id}`,
    `*Customer:* ${order.customer_name}`,
    `*Phone:* ${order.phone}`,
    `*Fulfillment:* ${order.delivery_type || "Store Pickup"}`,
  ];

  const addr = formatOrderAddress(order);
  if (addr) {
    lines.push(`*Delivery Address:* ${addr}`);
  }

  lines.push("", "*Items:*");
  if (items.length) {
    items.forEach((item, idx) => {
      const qty = item.qty ?? 1;
      const amt = Number(item.price || 0) * qty;
      lines.push(`${idx + 1}. ${item.name || "Eyewear"} × ${qty} — ${formatINR(amt)}`);
    });
  } else {
    lines.push("—");
  }

  const payMethod = order.payment_method || "COD";
  const payStatus = order.payment_status || "pending";
  lines.push(
    "",
    `*Lens Type:* ${order.lens_type || "Frame Only"}`,
    `*Payment:* ${payMethod} (${payStatus.replace(/_/g, " ")})`,
    ...(order.utr_number ? [`*UTR Ref:* ${order.utr_number}`] : []),
    ...(Number(order.cod_fee || 0) > 0 ? [`*COD Fee:* ${formatINR(order.cod_fee)}`] : []),
    ...(Number(order.discount_amount || 0) > 0
      ? [`*Promo Discount${order.coupon_code ? ` (${order.coupon_code})` : ""}:* −${formatINR(order.discount_amount)}`]
      : []),
    `*Grand Total:* ${formatINR(order.total_amount)}`,
    `*Status:* ${statusLabel}`
  );

  if (s.google_review_link) {
    lines.push("", `Rate us on Google ⭐: ${s.google_review_link}`);
  }
  lines.push("", "Thank you for choosing LENSCARE Optical!");
  return lines.join("\n");
}

function normalizeCustomerWhatsAppNumber(rawPhone) {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length < 10) return null;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function openFreeWhatsAppWithPdf(targetPhone, message, pdfBlob = null, filename = "invoice.pdf") {
  const waPhone = normalizeCustomerWhatsAppNumber(targetPhone);
  if (!waPhone) {
    showToast("Customer phone number is missing or invalid", "error");
    return false;
  }
  if (pdfBlob) {
    downloadBlob(pdfBlob, filename);
  }
  const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`;
  window.open(waUrl, "_blank", "noopener,noreferrer");
  return true;
}

async function sendInvoicePdfToWhatsApp(billId, invoiceNo, invoiceElementId = "printable-invoice", btn = null) {
  if (!billId) {
    showToast("No bill selected to share.", "error");
    return;
  }

  const bill =
    (state.currentBill && state.currentBill.id === billId ? state.currentBill : null) ||
    state.bills.find((b) => b.id === billId) ||
    null;

  if (!bill) {
    showToast("Could not load invoice details.", "error");
    return;
  }

  if (!normalizeCustomerWhatsAppNumber(bill.phone)) {
    showToast("Customer phone number is missing or invalid", "error");
    return;
  }

  const originalHtml = btn ? btn.innerHTML : null;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>Preparing...</span>`;
  }

  let pdfBlob = null;
  const filename = buildInvoicePdfFilename(invoiceNo);

  try {
    const el = $(invoiceElementId);
    if (typeof window.html2pdf === "function" && el && el.innerHTML.trim()) {
      pdfBlob = await window
        .html2pdf()
        .set(getInvoicePdfOptions(invoiceNo))
        .from(el)
        .outputPdf("blob");
    }
  } catch {
    pdfBlob = null;
  } finally {
    if (btn && originalHtml !== null) {
      btn.innerHTML = originalHtml;
      btn.disabled = false;
    }
  }

  // Open free wa.me link directly to the customer's number (no Meta WhatsApp Cloud API call)
  if (openFreeWhatsAppWithPdf(bill.phone, buildBillWhatsAppSummary(bill), pdfBlob, filename)) {
    showToast(
      pdfBlob ? "PDF downloaded — attach it in WhatsApp!" : "Opened WhatsApp with invoice summary!",
      "success"
    );
  }
}

async function prepareAndSendBillPdf(bill, btn = null) {
  if (!bill) {
    showToast("No bill selected to send.", "error");
    return;
  }
  if (!state.currentBill || state.currentBill.id !== bill.id) {
    openInvoiceModal(bill);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  await sendInvoicePdfToWhatsApp(bill.id, bill.invoice_no, "printable-invoice", btn);
}

function shareCurrentBillOnWhatsApp(triggerBtn = null) {
  if (!state.currentBill) {
    showToast("No bill selected to send.", "error");
    return;
  }
  sendInvoicePdfToWhatsApp(
    state.currentBill.id,
    state.currentBill.invoice_no,
    "printable-invoice",
    triggerBtn || $("share-whatsapp-btn")
  );
}

function shareBillById(billId, triggerBtn = null) {
  const bill = state.bills.find((b) => b.id === billId);
  if (bill) prepareAndSendBillPdf(bill, triggerBtn);
}

function showPosConfirmBanner(bill) {
  $("pos-confirm-inv").textContent = bill.invoice_no;
  $("pos-confirm-meta").textContent = `${bill.customer_name} • Total ${formatINR(bill.grand_total)} • Balance ${formatINR(bill.balance_due)}`;
  $("pos-confirm-banner").classList.remove("hidden");
}

function dismissPosConfirmBanner() {
  $("pos-confirm-banner").classList.add("hidden");
}

// ---------------------------------------------------------------------------
// Tab 3: Rx Records, Bills & Storefront Orders
// ---------------------------------------------------------------------------
function statusBadgeClass(status) {
  if (status === "Paid") return "badge-paid";
  if (status === "Ready for Pickup") return "badge-ready";
  return "badge-partial";
}

function renderBills() {
  const tbody = $("bills-table-body");
  const totalBilled = state.bills.reduce((s, b) => s + Number(b.grand_total || 0), 0);
  const totalDue = state.bills.reduce((s, b) => s + Number(b.balance_due || 0), 0);

  $("kpi-bills-count").textContent = state.bills.length;
  $("kpi-bills-total").textContent = formatINRShort(totalBilled);
  $("kpi-bills-due").textContent = formatINRShort(totalDue);

  if (!state.bills.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-10">No bills found. Create one in Billing / POS.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.bills
    .map(
      (b) => `
      <tr>
        <td class="font-mono font-semibold text-[#E6B86A] whitespace-nowrap">${escapeHtml(
          b.invoice_no
        )}</td>
        <td>
          <div class="font-medium">${escapeHtml(b.customer_name)}</div>
          <div class="text-xs text-muted tabular-nums">${escapeHtml(b.phone)}${
            b.age !== null && b.age !== undefined ? ` • Age ${b.age}` : ""
          }</div>
        </td>
        <td class="text-xs tabular-nums whitespace-nowrap">
          <div>${escapeHtml(b.date)}</div>
          ${b.delivery_date ? `<div class="text-muted">Due: ${escapeHtml(b.delivery_date)}</div>` : ""}
        </td>
        <td class="font-semibold tabular-nums whitespace-nowrap">${formatINR(b.grand_total)}</td>
        <td class="tabular-nums whitespace-nowrap ${
          b.balance_due > 0 ? "text-amber-600 dark:text-amber-300 font-semibold" : "text-muted"
        }">${formatINR(b.balance_due)}</td>
        <td>
          <span class="badge ${statusBadgeClass(b.status)}">${escapeHtml(b.status)}</span>
        </td>
        <td>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs whitespace-nowrap" onclick="viewBillById(${b.id})">View Invoice</button>
            <button type="button" class="btn-edit-bill" onclick="startEditBill(${b.id})">Edit</button>
            <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs whitespace-nowrap ${
              Number(b.balance_due) > 0 ? "!border-emerald-400/45 text-emerald-700 dark:text-emerald-300" : ""
            }" onclick="openAddPaymentModal(${b.id})">${Number(b.balance_due) > 0 ? "+ Pay" : "Payments"}</button>
            <button type="button" class="btn-whatsapp !py-1.5 !px-2.5 !text-xs whitespace-nowrap" onclick="shareBillById(${b.id}, this)">WhatsApp</button>
            <button type="button" class="btn-danger-soft !py-1.5 !px-2.5 !text-xs whitespace-nowrap" onclick="deleteBill(${b.id}, '${escapeHtml(
              b.invoice_no
            )}')">Delete</button>
          </div>
        </td>
      </tr>`
    )
    .join("");
}

function openAddPaymentModal(billId) {
  const bill = state.bills.find((b) => b.id === billId);
  if (!bill) {
    showToast("Save the bill first before adding payments.", "error");
    return;
  }
  $("add-payment-form").reset();
  $("pay-bill-id").value = bill.id;
  $("pay-modal-inv").textContent = bill.invoice_no;
  $("pay-modal-customer").textContent = bill.customer_name;
  $("pay-modal-grand").textContent = formatINR(bill.grand_total);
  $("pay-modal-paid").textContent = formatINR(bill.advance_paid);
  $("pay-modal-due").textContent = formatINR(bill.balance_due);
  $("pay-date").value = todayISO();
  $("pay-mode").value = bill.payment_mode || "UPI";
  $("pay-amount").value = Number(bill.balance_due) > 0 ? Number(bill.balance_due).toFixed(2) : "";

  $("pay-full-btn").classList.toggle("hidden", Number(bill.balance_due) <= 0);
  $("pay-full-btn").onclick = () => {
    $("pay-amount").value = Number(bill.balance_due).toFixed(2);
  };

  const payments = Array.isArray(bill.payments) ? bill.payments : [];
  const hist = $("pay-history-list");
  if (!payments.length) {
    hist.innerHTML = `<div class="text-muted py-2">No separate installment records yet. Total paid so far: ${formatINR(bill.advance_paid)}.</div>`;
  } else {
    hist.innerHTML = payments
      .map(
        (p) => `
        <div class="glass-subtle px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <span class="font-semibold">${escapeHtml(p.payment_mode)}</span>
            <span class="text-muted"> • ${escapeHtml(p.payment_date)}</span>
            ${p.note ? `<div class="text-[10px] text-muted">${escapeHtml(p.note)}</div>` : ""}
          </div>
          <span class="font-bold tabular-nums text-emerald-600 dark:text-emerald-300">${formatINR(p.amount)}</span>
        </div>`
      )
      .join("");
  }

  $("add-payment-modal").classList.remove("hidden");
  setTimeout(() => $("pay-amount").focus(), 60);
}

function closeAddPaymentModal() {
  $("add-payment-modal").classList.add("hidden");
}

async function handleAddPaymentSubmit(e) {
  e.preventDefault();
  const billId = parseInt($("pay-bill-id").value, 10);
  const amount = parseFloat($("pay-amount").value);
  if (!billId || Number.isNaN(amount) || amount <= 0) {
    showToast("Enter a valid payment amount greater than 0.", "error");
    return;
  }

  const btn = $("pay-submit-btn");
  btn.disabled = true;
  btn.textContent = "Saving...";
  try {
    const updated = await apiFetch(`/api/bills/${billId}/payments`, {
      method: "POST",
      body: JSON.stringify({
        amount,
        payment_date: $("pay-date").value || todayISO(),
        payment_mode: $("pay-mode").value,
        note: $("pay-note").value.trim() || null,
      }),
    });

    // Always reload straight from backend SQLite DB so UI matches persisted state
    await loadBills();

    // If currently editing this same bill in POS, keep its advance/status synced!
    if (state.editingBillId === billId) {
      $("pos-advance").value = Number(updated.advance_paid || 0);
      $("pos-status").value = updated.status || "";
      $("pos-payment-mode").value = updated.payment_mode || "UPI";
      recalculatePosTotals();
    }

    closeAddPaymentModal();
    showToast(
      `Payment of ${formatINR(amount)} recorded for ${updated.invoice_no}! Status: ${updated.status}`,
      "success"
    );
  } catch (err) {
    showToast(`Payment failed: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Record Payment";
  }
}

function viewBillById(billId) {
  const bill = state.bills.find((b) => b.id === billId);
  if (bill) openInvoiceModal(bill);
}

async function deleteBill(billId, invoiceNo) {
  if (!confirm(`Delete invoice ${invoiceNo}? This also removes its linked prescription.`)) return;
  try {
    await apiFetch(`/api/bills/${billId}`, { method: "DELETE" });
    showToast(`Deleted ${invoiceNo}`, "info");
    await loadBills();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

function buildUpiUri(upiId, payeeName, amount, invoiceNo) {
  const cleanPa = String(upiId || "").trim().replace(/\s+/g, "");
  const cleanPn = encodeURIComponent(String(payeeName || "LENSCARE OPTICAL").trim());
  const cleanAm = Number(amount || 0).toFixed(2);
  const cleanTn = encodeURIComponent(`Invoice ${invoiceNo || ""}`.trim());
  return `upi://pay?pa=${cleanPa}&pn=${cleanPn}&am=${cleanAm}&cu=INR&tn=${cleanTn}`;
}

function renderQrCode(container, text, size = 95, fallbackText = "QR Unavailable") {
  if (!container) return;
  container.innerHTML = "";
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    container.innerHTML = `<span style="font-size:9px; color:#64748b; text-align:center; padding:6px;">${escapeHtml(fallbackText)}</span>`;
    return;
  }
  if (typeof window.QRCode !== "function") {
    container.innerHTML = `<span style="font-size:9px; color:#64748b; text-align:center; padding:6px;">QR lib offline</span>`;
    return;
  }
  // Render into a detached div and convert canvas to a crisp PNG <img> for reliable html2pdf + print
  const temp = document.createElement("div");
  temp.style.position = "fixed";
  temp.style.left = "-9999px";
  temp.style.top = "-9999px";
  document.body.appendChild(temp);
  try {
    new window.QRCode(temp, {
      text: cleanText,
      width: size,
      height: size,
      colorDark: "#000000",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.M,
    });
    const canvas = temp.querySelector("canvas");
    if (canvas) {
      // Bake white quiet-zone padding around the QR code for reliable scanning on paper/PDF
      const quiet = 6;
      const padded = document.createElement("canvas");
      padded.width = size + quiet * 2;
      padded.height = size + quiet * 2;
      const ctx = padded.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, padded.width, padded.height);
      ctx.drawImage(canvas, quiet, quiet, size, size);

      const img = document.createElement("img");
      img.src = padded.toDataURL("image/png");
      img.width = size;
      img.height = size;
      img.alt = fallbackText;
      img.style.cssText = `display:block; width:${size}px; height:${size}px; background:#ffffff; image-rendering:pixelated;`;
      container.appendChild(img);
    } else {
      const existingImg = temp.querySelector("img");
      if (existingImg) {
        existingImg.width = size;
        existingImg.height = size;
        existingImg.style.cssText = `display:block; width:${size}px; height:${size}px; background:#ffffff;`;
        container.appendChild(existingImg.cloneNode(true));
      }
    }
  } finally {
    temp.remove();
  }
}

function openInvoiceModal(bill) {
  state.currentBill = bill;
  state.currentInvoiceNo = bill.invoice_no || `bill-${bill.id}`;

  let items = [];
  try {
    items = JSON.parse(bill.items_json || "[]");
  } catch {
    items = [];
  }
  const rx = bill.prescription || {};
  const s = state.settings || {};

  const itemsRows = items
    .map(
      (i, idx) => `
      <tr>
        <td style="text-align:center; width:38px;" class="tabular-nums">${idx + 1}</td>
        <td>
          <div style="font-weight:600;">${escapeHtml(i.name || "Item")}</div>
          ${i.lens_type ? `<div style="font-size:10px; color:#475569;">Lens: ${escapeHtml(i.lens_type)}</div>` : ""}
        </td>
        <td style="text-align:center; width:56px;" class="tabular-nums">${i.qty ?? 1}</td>
        <td style="text-align:right; width:100px;" class="tabular-nums">${formatINR(i.price || 0)}</td>
        <td style="text-align:right; width:112px; font-weight:600;" class="tabular-nums">${formatINR(
          (i.price || 0) * (i.qty ?? 1)
        )}</td>
      </tr>`
    )
    .join("");

  const halfGst = Number(bill.gst_percent || 0) / 2;

  $("printable-invoice").innerHTML = `
    <!-- Header -->
    <div class="a4-header">
      <div style="display:flex; gap:14px; align-items:flex-start;">
        <div class="a4-logo-box" aria-label="LENSCARE Optical Logo">
          <img
            src="assets/lenscarelogo.png"
            alt="LENSCARE Optical"
            style="width:100%; height:100%; object-fit:contain; display:block;"
          />
        </div>
        <div>
          <div style="font-size:20px; font-weight:800; letter-spacing:-0.02em; line-height:1.15;">LENSCARE OPTICAL</div>
          <div style="font-size:11px; color:#334155; margin-top:3px; max-width:300px; line-height:1.35;">
            Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001
          </div>
          <div style="font-size:11px; color:#334155; margin-top:2px;">
            ${s.shop_phone ? `<strong>Phone:</strong> ${escapeHtml(s.shop_phone)}` : ""}
            ${s.shop_phone && s.gstin ? " &nbsp;|&nbsp; " : ""}
            ${s.gstin ? `<strong>GSTIN:</strong> <span style="font-family:monospace;">${escapeHtml(s.gstin)}</span>` : ""}
          </div>
        </div>
      </div>

      <div style="text-align:right; flex-shrink:0;">
        <div style="font-size:11px; font-weight:800; letter-spacing:0.14em; color:#334155; text-transform:uppercase;">Tax Invoice</div>
        <div style="font-family:monospace; font-size:16px; font-weight:800; margin-top:3px;">${escapeHtml(bill.invoice_no)}</div>
        <div style="font-size:11px; color:#334155; margin-top:2px;" class="tabular-nums"><strong>Date:</strong> ${escapeHtml(bill.date)}</div>
      </div>
    </div>

    <!-- Bill To & Status -->
    <div style="display:grid; grid-template-columns:1.4fr 1fr; gap:12px; margin-top:14px;">
      <div class="a4-box">
        <div class="a4-section-title">Bill To</div>
        <div style="font-size:14px; font-weight:700;">${escapeHtml(bill.customer_name)}</div>
        <div style="font-size:12px; color:#334155; margin-top:2px;" class="tabular-nums">
          Phone: ${escapeHtml(bill.phone)}${bill.age !== null && bill.age !== undefined ? ` &nbsp;•&nbsp; Age: ${bill.age} yrs` : ""}
        </div>
      </div>
      <div class="a4-box" style="text-align:right;">
        <div class="a4-section-title">Order Status</div>
        <div><span class="a4-badge">${escapeHtml(bill.status)}</span></div>
        <div style="font-size:11px; color:#334155; margin-top:6px;" class="tabular-nums">
          <strong>Expected Delivery:</strong> ${escapeHtml(bill.delivery_date || "To be confirmed")}
        </div>
      </div>
    </div>

    <!-- Rx Table (OD / OS) -->
    <div style="margin-top:16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
        <div class="a4-section-title" style="margin:0;">Prescription (Rx) Details</div>
        <div style="font-size:11px; font-weight:600; color:#334155;" class="tabular-nums">
          PD (Pupillary Distance): <strong>${escapeHtml(rx.pd || "—")} mm</strong>
        </div>
      </div>
      <table class="a4-table a4-rx-table tabular-nums">
        <thead>
          <tr>
            <th style="text-align:left; width:110px;">Eye</th>
            <th style="text-align:center;">SPH</th>
            <th style="text-align:center;">CYL</th>
            <th style="text-align:center;">AXIS</th>
            <th style="text-align:center;">ADD</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="font-weight:700;">OD (Right Eye)</td>
            <td style="text-align:center;">${escapeHtml(rx.od_sph || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.od_cyl || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.od_axis || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.od_add || "—")}</td>
          </tr>
          <tr>
            <td style="font-weight:700;">OS (Left Eye)</td>
            <td style="text-align:center;">${escapeHtml(rx.os_sph || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.os_cyl || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.os_axis || "—")}</td>
            <td style="text-align:center;">${escapeHtml(rx.os_add || "—")}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Itemized Table -->
    <div style="margin-top:16px;">
      <div class="a4-section-title">Itemized Particulars</div>
      <table class="a4-table">
        <thead>
          <tr>
            <th style="text-align:center; width:38px;">#</th>
            <th style="text-align:left;">Item Description</th>
            <th style="text-align:center; width:56px;">Qty</th>
            <th style="text-align:right; width:100px;">Rate (₹)</th>
            <th style="text-align:right; width:112px;">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows || `<tr><td colspan="5" style="text-align:center; color:#64748b; padding:16px;">No line items recorded</td></tr>`}
        </tbody>
      </table>
    </div>

    <!-- Payment Info & Totals -->
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:16px; margin-top:16px;">
      <div class="a4-box" style="flex:1; min-width:200px; font-size:11px; line-height:1.5;">
        <div class="a4-section-title">Payment Mode</div>
        <div style="font-size:13px; font-weight:700;">${escapeHtml(bill.payment_mode || "—")}</div>
        ${
          s.upi_id
            ? `<div style="margin-top:4px; color:#334155;">UPI ID: <strong style="font-family:monospace;">${escapeHtml(
                s.upi_id
              )}</strong></div>`
            : ""
        }
        ${
          s.payee_name
            ? `<div style="color:#475569;">Payee: ${escapeHtml(s.payee_name)}</div>`
            : ""
        }
        ${
          Array.isArray(bill.payments) && bill.payments.length > 0
            ? `<div style="margin-top:8px; padding-top:6px; border-top:1px dashed #94a3b8; font-size:10px;">
                 <div style="font-weight:700; color:#0f172a; margin-bottom:2px;">Payment History</div>
                 ${bill.payments
                   .map(
                     (p) =>
                       `<div style="display:flex; justify-content:space-between; gap:8px;" class="tabular-nums">
                          <span>${escapeHtml(p.payment_date)} • ${escapeHtml(p.payment_mode)}</span>
                          <strong>${formatINR(p.amount)}</strong>
                        </div>`
                   )
                   .join("")}
               </div>`
            : ""
        }
      </div>

      <table class="a4-totals-table tabular-nums">
        <tr>
          <td style="color:#334155;">Subtotal</td>
          <td style="text-align:right;">${formatINR(bill.subtotal)}</td>
        </tr>
        <tr>
          <td style="color:#334155;">Discount</td>
          <td style="text-align:right;">− ${formatINR(bill.discount)}</td>
        </tr>
        ${
          Number(bill.gst_percent || 0) <= 0
            ? `<tr>
                 <td style="color:#334155;">GST (0%)</td>
                 <td style="text-align:right;">₹0.00</td>
               </tr>`
            : `<tr>
                 <td style="color:#334155;">CGST (${halfGst}%)</td>
                 <td style="text-align:right;">${formatINR(bill.cgst)}</td>
               </tr>
               <tr>
                 <td style="color:#334155;">SGST (${halfGst}%)</td>
                 <td style="text-align:right;">${formatINR(bill.sgst)}</td>
               </tr>`
        }
        <tr class="a4-grand">
          <td>Grand Total</td>
          <td style="text-align:right;">${formatINR(bill.grand_total)}</td>
        </tr>
        <tr>
          <td style="color:#334155;">Advance Paid</td>
          <td style="text-align:right;">${formatINR(bill.advance_paid)}</td>
        </tr>
        <tr>
          <td style="font-weight:700;">Balance Due</td>
          <td style="text-align:right; font-weight:800;">${formatINR(bill.balance_due)}</td>
        </tr>
      </table>
    </div>

    <!-- Footer: Pickup Note, Terms, QR Placeholders & Signatory -->
    <div style="margin-top:22px; padding-top:14px; border-top:1.5px solid #94a3b8; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:16px;">
      <div style="flex:1; min-width:210px; font-size:10.5px; color:#334155; line-height:1.5;">
        <div style="font-weight:700; color:#0f172a; margin-bottom:2px;">Pickup Note</div>
        <div>Please bring this invoice when collecting your eyewear.</div>
        <div style="font-weight:700; color:#0f172a; margin-top:8px; margin-bottom:2px;">Terms &amp; Conditions</div>
        <div>Frames/lenses once fitted cannot be returned.</div>
        <div>Warranty applies as per manufacturer policy.</div>
      </div>

      <div style="display:flex; gap:10px; flex-shrink:0; align-items:stretch;">
        <div class="a4-qr-box">
          ${
            Number(bill.balance_due) <= 0
              ? `<div class="a4-paid-badge"><span>PAID</span><span>IN FULL</span></div>
                 <span style="font-weight:700; font-size:8.5px; margin-top:4px; color:#0f172a;">Thank You!</span>`
              : `<div class="a4-qr-canvas" id="invoice-upi-qr"></div>
                 <span style="font-weight:700; font-size:8.5px; margin-top:4px; color:#0f172a;">Scan to Pay</span>
                 <span style="font-weight:600; font-size:8px; color:#334155;" class="tabular-nums">${formatINR(bill.balance_due)}</span>`
          }
        </div>
        <div class="a4-qr-box">
          <div class="a4-qr-canvas" id="invoice-review-qr"></div>
          <span style="font-weight:700; font-size:8px; margin-top:4px; color:#0f172a; line-height:1.25; max-width:98px;">Scan to Rate Us on Google ⭐</span>
        </div>
      </div>

      <div style="text-align:right; min-width:190px; padding-top:28px;">
        <div style="border-top:1px solid #0f172a; padding-top:5px; font-size:11px; font-weight:700;">
          For LENSCARE OPTICAL
        </div>
        <div style="font-size:10px; color:#475569;">(Authorized Signatory)</div>
      </div>
    </div>
  `;

  // Render dynamic 95x95px scannable QR codes (UPI payment + Google Review)
  if (Number(bill.balance_due) > 0) {
    const upiUri = s.upi_id
      ? buildUpiUri(s.upi_id, s.payee_name || "LENSCARE OPTICAL", bill.balance_due, bill.invoice_no)
      : "";
    renderQrCode($("invoice-upi-qr"), upiUri, 95, "Set UPI ID in Settings");
  }
  renderQrCode($("invoice-review-qr"), s.google_review_link || "", 95, "Set Review Link");

  $("invoice-modal").classList.remove("hidden");
}

function downloadInvoicePDF() {
  const el = $("printable-invoice");
  if (!el || !el.innerHTML.trim()) return;
  if (typeof window.html2pdf !== "function") {
    showToast("PDF library not loaded yet. Check internet connection or use Print Invoice.", "error");
    return;
  }
  const btn = $("download-pdf-btn");
  const filename = buildInvoicePdfFilename(state.currentInvoiceNo);
  btn.disabled = true;
  const opt = getInvoicePdfOptions(state.currentInvoiceNo);
  window
    .html2pdf()
    .set(opt)
    .from(el)
    .save()
    .then(() => showToast(`Downloaded ${filename}`, "success"))
    .catch((err) => showToast(`PDF export failed: ${err.message}`, "error"))
    .finally(() => {
      btn.disabled = false;
    });
}

function closeInvoiceModal() {
  $("invoice-modal").classList.add("hidden");
}

function renderOrderStatusBadge(status) {
  if (status === "Completed") {
    return `<span class="badge badge-order-completed">Order Complete ✓</span>`;
  }
  if (status === "Shipped") {
    return `<span class="badge badge-order-shipped">Shipped</span>`;
  }
  return `<span class="badge badge-order-pending">${escapeHtml(status || "Pending")}</span>`;
}

function renderOrderTransitionButton(order) {
  if (order.status === "Completed") {
    return "";
  }
  if (order.status === "Shipped") {
    return `<button type="button" class="btn-status-deliver" onclick="updateOrderStatus(${order.id}, 'Completed', this)">Mark Delivered</button>`;
  }
  return `<button type="button" class="btn-status-ship" onclick="updateOrderStatus(${order.id}, 'Shipped', this)">Mark Shipped</button>`;
}

function renderOrders() {
  const tbody = $("orders-table-body");
  if (!state.orders.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-10">No storefront orders received yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.orders
    .map((o) => {
      let count = 0;
      try {
        count = JSON.parse(o.cart_items_json || "[]").reduce((s, i) => s + (i.qty || 1), 0);
      } catch {
        count = 0;
      }
      const deliveryType = o.delivery_type || "Store Pickup";
      const fullAddr = formatOrderAddress(o);
      const payMethod = o.payment_method || "COD";
      const payStatus = (o.payment_status || "pending").replace(/_/g, " ");
      const deliveryBadge =
        deliveryType === "Home Delivery"
          ? `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E6B86A]/15 text-[#E6B86A] border border-[#E6B86A]/30">Home Delivery</span>`
          : `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#26211B]/80 text-secondary border glass-divider">Store Pickup</span>`;
      const payBadge = `<span class="inline-block mt-1 ml-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#120F0C] text-[#F5F0E6] border border-[#3A3228]">${escapeHtml(payMethod)}</span>`;
      return `
        <tr>
          <td class="font-mono font-semibold">#ORD-${o.id}</td>
          <td>
            <div class="font-medium">${escapeHtml(o.customer_name)}</div>
            <div class="text-xs text-muted tabular-nums">${escapeHtml(o.phone)}</div>
            <div class="flex flex-wrap items-center">${deliveryBadge}${payBadge}</div>
            ${o.utr_number ? `<div class="text-[10px] font-mono text-[#E6B86A] mt-0.5">UTR: ${escapeHtml(o.utr_number)}</div>` : ""}
            <div class="text-[10px] text-muted capitalize mt-0.5">Payment: ${escapeHtml(payStatus)}</div>
            ${fullAddr ? `<div class="text-[11px] text-secondary mt-1 max-w-[230px] leading-snug">${escapeHtml(fullAddr)}</div>` : ""}
          </td>
          <td class="text-xs">${escapeHtml(o.lens_type || "Frame Only")}</td>
          <td class="tabular-nums">${count} item(s)</td>
          <td class="font-semibold tabular-nums">${formatINR(o.total_amount)}</td>
          <td>${renderOrderStatusBadge(o.status)}</td>
          <td>
            <div class="flex flex-wrap items-center gap-1.5">
              ${renderOrderTransitionButton(o)}
              <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs whitespace-nowrap" onclick="viewOrderBillById(${o.id})">PDF / WA</button>
              <button type="button" class="btn-danger-soft !py-1.5 !px-2.5 !text-xs whitespace-nowrap" onclick="deleteOrder(${o.id})">
                <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 6h18"/>
                  <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                  <path d="M10 11v6M14 11v6"/>
                </svg>
                <span>Delete</span>
              </button>
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

async function updateOrderStatus(orderId, newStatus, btn = null) {
  const existingOrder = state.orders.find((o) => o.id === orderId);
  if (btn) btn.disabled = true;
  try {
    const updated = await apiFetch(`/api/orders/${orderId}/status`, {
      method: "PUT",
      body: JSON.stringify({ status: newStatus }),
    });
    await loadOrders();
    showOrderStatusAlertToast(updated || existingOrder, newStatus);
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast(`Status update failed: ${err.message}`, "error");
  }
}

function showOrderStatusAlertToast(order, newStatus) {
  const label = newStatus === "Completed" ? "Order Complete ✓" : newStatus;
  if (!order) {
    showToast(`Order status updated to ${label}`, "success");
    return;
  }

  const lines = [
    `*LENSCARE Optical — Order Update*`,
    `Order: #ORD-${order.id}`,
    `Customer: ${order.customer_name}`,
    `Phone: ${order.phone || "N/A"}`,
    `Status: ${label}`,
    "",
    newStatus === "Completed"
      ? `Your LENSCARE Optical order #ORD-${order.id} has been delivered and marked Order Complete ✓!`
      : `Your LENSCARE Optical order #ORD-${order.id} has been Shipped!`,
  ];
  const waPhone = normalizeCustomerWhatsAppNumber(order.phone);
  if (!waPhone) {
    showToast(`Order #ORD-${order.id} updated to ${label}`, "success");
    showToast("Customer phone number is missing or invalid", "error");
    return;
  }

  const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(lines.join("\n"))}`;

  const container = $("toast-container");
  const el = document.createElement("div");
  el.className =
    "toast-item pointer-events-auto glass-card-strong !rounded-2xl px-4 py-3 text-sm border border-emerald-400/50 space-y-2.5";
  el.innerHTML = `
    <div class="flex items-start justify-between gap-2">
      <div class="font-medium text-emerald-700 dark:text-emerald-200">
        #ORD-${order.id} updated to <strong>${escapeHtml(label)}</strong>
      </div>
      <button type="button" class="text-xs text-muted hover:text-slate-900 dark:hover:text-white" aria-label="Close">✕</button>
    </div>
    <a
      href="${waUrl}"
      target="_blank"
      rel="noopener noreferrer"
      class="btn-whatsapp w-full !py-1.5 !px-3 !text-xs"
    >
      Notify Customer on WhatsApp
    </a>`;

  el.querySelector("button").addEventListener("click", () => el.remove());
  container.appendChild(el);
  setTimeout(() => {
    if (!el.isConnected) return;
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 8000);
}

// ---------------------------------------------------------------------------
// Storefront Order Bill PDF Preview & WhatsApp Delivery
// ---------------------------------------------------------------------------
function buildOrderPdfFilename(orderId) {
  return `LENSCARE_ORD-${orderId}.pdf`;
}

function getOrderPdfOptions(orderId) {
  return {
    margin: 8,
    filename: buildOrderPdfFilename(orderId),
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  };
}

function viewOrderBillById(orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (order) openOrderBillModal(order, { isNewOrder: false });
}

function openOrderBillModal(order, { isNewOrder = false } = {}) {
  state.currentOrderBill = order;
  const titleEl = $("order-bill-modal-title");
  if (titleEl) {
    titleEl.textContent = isNewOrder
      ? `Order Confirmed — #ORD-${order.id}`
      : `Order Bill Preview — #ORD-${order.id}`;
  }

  const info = state.settings || state.storeInfo || {};
  let items = [];
  try {
    items = JSON.parse(order.cart_items_json || "[]");
  } catch {
    items = [];
  }
  let meta = {};
  try {
    meta = JSON.parse(order.rx_details_json || "{}");
  } catch {
    meta = {};
  }

  const createdDate = order.created_at
    ? new Date(order.created_at).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : todayISO();

  const statusLabel = order.status === "Completed" ? "Order Complete ✓" : order.status || "Pending";

  const itemsRows = items
    .map((item, idx) => {
      const qty = item.qty ?? 1;
      const rate = Number(item.price || 0);
      return `
        <tr>
          <td style="text-align:center; width:38px;" class="tabular-nums">${idx + 1}</td>
          <td style="font-weight:600;">${escapeHtml(item.name || "Eyewear Item")}</td>
          <td style="font-size:11px; color:#334155;">${escapeHtml(item.lens_type || order.lens_type || "Frame Only")}</td>
          <td style="text-align:center; width:54px;" class="tabular-nums">${qty}</td>
          <td style="text-align:right; width:96px;" class="tabular-nums">${formatINR(rate)}</td>
          <td style="text-align:right; width:108px; font-weight:600;" class="tabular-nums">${formatINR(rate * qty)}</td>
        </tr>`;
    })
    .join("");

  const rxEntries = Array.isArray(meta.prescriptions) ? meta.prescriptions : [];
  const rxSection = rxEntries.length
    ? `
      <div style="margin-top:16px;">
        <div class="a4-section-title">Prescription (Rx) Details</div>
        <table class="a4-table a4-rx-table tabular-nums">
          <thead>
            <tr>
              <th style="text-align:left;">Item / Lens</th>
              <th style="text-align:center;">OD (Right)</th>
              <th style="text-align:center;">OS (Left)</th>
              <th style="text-align:center; width:70px;">PD</th>
            </tr>
          </thead>
          <tbody>
            ${rxEntries
              .map((entry) => {
                const r = entry.rx || {};
                const od = [r.od_sph, r.od_cyl, r.od_axis, r.od_add].filter(Boolean).join(" / ") || "—";
                const os = [r.os_sph, r.os_cyl, r.os_axis, r.os_add].filter(Boolean).join(" / ") || "—";
                return `
                  <tr>
                    <td style="font-weight:600;">${escapeHtml(entry.item || "Eyewear")} <span style="font-weight:400; color:#475569;">(${escapeHtml(entry.lens_type || "")})</span></td>
                    <td style="text-align:center;">${escapeHtml(od)}</td>
                    <td style="text-align:center;">${escapeHtml(os)}</td>
                    <td style="text-align:center;">${escapeHtml(r.pd || "—")}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : "";

  const subtotalVal = meta.subtotal != null ? Number(meta.subtotal) : items.reduce((s, i) => s + Number(i.price || 0) * (i.qty ?? 1), 0);
  const gstPct = meta.gst_percent != null ? Number(meta.gst_percent) : null;
  const gstAmt = meta.gst_amount != null ? Number(meta.gst_amount) : null;

  $("printable-order-bill").innerHTML = `
    <div class="a4-header">
      <div style="display:flex; gap:14px; align-items:flex-start;">
        <div class="a4-logo-box" aria-label="LENSCARE Optical Logo">
          <img src="assets/lenscarelogo.png" alt="LENSCARE Optical" style="width:100%; height:100%; object-fit:contain; display:block;" />
        </div>
        <div>
          <div style="font-size:20px; font-weight:800; letter-spacing:-0.02em; line-height:1.15;">LENSCARE OPTICAL</div>
          <div style="font-size:11px; color:#334155; margin-top:3px; max-width:300px; line-height:1.35;">
            Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001
          </div>
          <div style="font-size:11px; color:#334155; margin-top:2px;">
            ${info.shop_phone ? `<strong>Phone:</strong> ${escapeHtml(info.shop_phone)}` : ""}
            ${info.shop_phone && info.gstin ? " &nbsp;|&nbsp; " : ""}
            ${info.gstin ? `<strong>GSTIN:</strong> <span style="font-family:monospace;">${escapeHtml(info.gstin)}</span>` : ""}
          </div>
        </div>
      </div>

      <div style="text-align:right; flex-shrink:0;">
        <div style="font-size:11px; font-weight:800; letter-spacing:0.14em; color:#334155; text-transform:uppercase;">Order Receipt</div>
        <div style="font-family:monospace; font-size:16px; font-weight:800; margin-top:3px;">#ORD-${order.id}</div>
        <div style="font-size:11px; color:#334155; margin-top:2px;" class="tabular-nums"><strong>Date:</strong> ${escapeHtml(createdDate)}</div>
      </div>
    </div>

    <div style="display:grid; grid-template-columns:1.4fr 1fr; gap:12px; margin-top:14px;">
      <div class="a4-box">
        <div class="a4-section-title">Customer &amp; Fulfillment</div>
        <div style="font-size:14px; font-weight:700;">${escapeHtml(order.customer_name)}</div>
        <div style="font-size:12px; color:#334155; margin-top:2px;" class="tabular-nums">Phone: ${escapeHtml(order.phone)}</div>
        <div style="font-size:11px; color:#0f172a; margin-top:6px;">
          <strong>${escapeHtml(order.delivery_type || "Store Pickup")}</strong>${
            order.delivery_type === "Home Delivery" && formatOrderAddress(order)
              ? `<div style="color:#334155; margin-top:2px; line-height:1.35;">${escapeHtml(formatOrderAddress(order))}</div>`
              : `<div style="color:#475569; margin-top:2px;">Balikashram Road, Ahilyanagar - 414001</div>`
          }
        </div>
      </div>
      <div class="a4-box" style="text-align:right;">
        <div class="a4-section-title">Order Status</div>
        <div><span class="a4-badge">${escapeHtml(statusLabel)}</span></div>
        <div style="font-size:11px; color:#334155; margin-top:6px;">
          <strong>Lens Type:</strong> ${escapeHtml(order.lens_type || "Frame Only")}
        </div>
        <div style="font-size:11px; color:#334155; margin-top:3px;">
          <strong>Payment:</strong> ${escapeHtml(order.payment_method || meta.payment_method || "COD")} (${escapeHtml(String(order.payment_status || meta.payment_status || "pending").replace(/_/g, " "))})
        </div>
        ${
          order.utr_number || meta.utr_number
            ? `<div style="font-size:10.5px; color:#0f172a; font-family:monospace; margin-top:2px;">UTR: ${escapeHtml(order.utr_number || meta.utr_number)}</div>`
            : ""
        }
      </div>
    </div>

    ${rxSection}

    <div style="margin-top:16px;">
      <div class="a4-section-title">Ordered Items</div>
      <table class="a4-table">
        <thead>
          <tr>
            <th style="text-align:center; width:38px;">#</th>
            <th style="text-align:left;">Item Description</th>
            <th style="text-align:left;">Lens</th>
            <th style="text-align:center; width:54px;">Qty</th>
            <th style="text-align:right; width:96px;">Rate (₹)</th>
            <th style="text-align:right; width:108px;">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows || `<tr><td colspan="6" style="text-align:center; color:#64748b; padding:16px;">No items recorded</td></tr>`}
        </tbody>
      </table>
    </div>

    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:16px; margin-top:16px;">
      <div class="a4-box" style="flex:1; min-width:200px; font-size:11px; line-height:1.5;">
        <div class="a4-section-title">Thank You!</div>
        <div>Your online order has been received by LENSCARE Optical, Ahilyanagar. We will notify you once it is ready or shipped.</div>
      </div>

      <table class="a4-totals-table tabular-nums">
        <tr>
          <td style="color:#334155;">Subtotal</td>
          <td style="text-align:right;">${formatINR(subtotalVal)}</td>
        </tr>
        ${
          gstPct != null && gstAmt != null
            ? `<tr><td style="color:#334155;">GST (${gstPct}%)</td><td style="text-align:right;">${formatINR(gstAmt)}</td></tr>`
            : ""
        }
        ${
          Number(order.cod_fee || meta.cod_fee || 0) > 0
            ? `<tr><td style="color:#334155;">COD Handling Fee</td><td style="text-align:right;">${formatINR(order.cod_fee || meta.cod_fee)}</td></tr>`
            : ""
        }
        ${
          Number(order.discount_amount || meta.discount_amount || 0) > 0
            ? `<tr><td style="color:#047857;">Promo Discount${order.coupon_code || meta.coupon_code ? ` (${escapeHtml(order.coupon_code || meta.coupon_code)})` : ""}</td><td style="text-align:right; color:#047857;">−${formatINR(order.discount_amount || meta.discount_amount)}</td></tr>`
            : ""
        }
        <tr class="a4-grand">
          <td>Total Amount</td>
          <td style="text-align:right;">${formatINR(order.total_amount)}</td>
        </tr>
      </table>
    </div>

    <div style="margin-top:22px; padding-top:14px; border-top:1.5px solid #94a3b8; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:16px;">
      <div style="flex:1; min-width:210px; font-size:10.5px; color:#334155; line-height:1.5;">
        <div style="font-weight:700; color:#0f172a; margin-bottom:2px;">Terms &amp; Conditions</div>
        <div>Frames/lenses once fitted cannot be returned.</div>
        <div>Use Order ID <strong>#ORD-${order.id}</strong> to track status on our Storefront.</div>
      </div>

      <div class="a4-qr-box">
        <div class="a4-qr-canvas" id="order-bill-review-qr"></div>
        <span style="font-weight:700; font-size:8px; margin-top:4px; color:#0f172a; line-height:1.25; max-width:98px;">Scan to Rate Us on Google ⭐</span>
      </div>

      <div style="text-align:right; min-width:190px; padding-top:28px;">
        <div style="border-top:1px solid #0f172a; padding-top:5px; font-size:11px; font-weight:700;">
          For LENSCARE OPTICAL
        </div>
        <div style="font-size:10px; color:#475569;">(Authorized Signatory)</div>
      </div>
    </div>
  `;

  renderQrCode($("order-bill-review-qr"), info.google_review_link || "", 95, "Google Review");
  $("order-bill-modal").classList.remove("hidden");
}

function closeOrderBillModal() {
  $("order-bill-modal").classList.add("hidden");
}

function downloadOrderBillPDF() {
  const order = state.currentOrderBill;
  const el = $("printable-order-bill");
  if (!order || !el || !el.innerHTML.trim()) return;
  if (typeof window.html2pdf !== "function") {
    showToast("PDF library not loaded yet. Check your internet connection.", "error");
    return;
  }
  const btn = $("order-bill-pdf-btn");
  const filename = buildOrderPdfFilename(order.id);
  btn.disabled = true;
  window
    .html2pdf()
    .set(getOrderPdfOptions(order.id))
    .from(el)
    .save()
    .then(() => showToast(`Downloaded ${filename}`, "success"))
    .catch((err) => showToast(`PDF export failed: ${err.message}`, "error"))
    .finally(() => {
      btn.disabled = false;
    });
}

async function sendOrderPdfToWhatsApp(orderId, btn = null, { isAuto = false } = {}) {
  if (!orderId) return;
  const order =
    (state.currentOrderBill && state.currentOrderBill.id === orderId ? state.currentOrderBill : null) ||
    state.orders.find((o) => o.id === orderId) ||
    null;

  if (isAuto) {
    showToast(`Order #ORD-${orderId} confirmed! Tap Download PDF or Send on WhatsApp.`, "success");
    return;
  }

  if (!order) {
    showToast("Could not load order details.", "error");
    return;
  }

  if (!normalizeCustomerWhatsAppNumber(order.phone)) {
    showToast("Customer phone number is missing or invalid", "error");
    return;
  }

  const targetBtn = btn || $("order-bill-wa-btn");
  const originalHtml = targetBtn ? targetBtn.innerHTML : null;
  if (targetBtn) {
    targetBtn.disabled = true;
    targetBtn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>Preparing...</span>`;
  }

  let pdfBlob = null;
  const filename = buildOrderPdfFilename(orderId);

  try {
    const el = $("printable-order-bill");
    if (typeof window.html2pdf === "function" && el && el.innerHTML.trim()) {
      pdfBlob = await window
        .html2pdf()
        .set(getOrderPdfOptions(orderId))
        .from(el)
        .outputPdf("blob");
    }
  } catch {
    pdfBlob = null;
  } finally {
    if (targetBtn && originalHtml !== null) {
      targetBtn.innerHTML = originalHtml;
      targetBtn.disabled = false;
    }
  }

  // Open free wa.me link directly to the customer's number (no Meta WhatsApp Cloud API call)
  if (openFreeWhatsAppWithPdf(order.phone, buildOrderWhatsAppSummary(order), pdfBlob, filename)) {
    showToast(
      pdfBlob ? "PDF downloaded — attach it in WhatsApp!" : "Opened WhatsApp with order summary!",
      "success"
    );
  }
}

function sendCurrentOrderPdfToWhatsApp() {
  if (state.currentOrderBill) {
    sendOrderPdfToWhatsApp(state.currentOrderBill.id, $("order-bill-wa-btn"));
  }
}

// ---------------------------------------------------------------------------
// Customer "Track Order" Modal
// ---------------------------------------------------------------------------
function openTrackOrderModal() {
  $("track-order-form").reset();
  $("track-results").innerHTML = `
    <div class="text-center text-xs text-muted py-6">
      Enter your 10-digit phone number or Order ID above to view your order progress.
    </div>`;
  $("track-order-modal").classList.remove("hidden");
  setTimeout(() => $("track-query-input").focus(), 60);
}

function closeTrackOrderModal() {
  $("track-order-modal").classList.add("hidden");
}

function renderTrackProgress(status) {
  const isShipped = status === "Shipped" || status === "Completed";
  const isCompleted = status === "Completed";

  const step1Class = isShipped ? "done line-active" : "active";
  const step2Class = isCompleted ? "done line-active" : isShipped ? "active" : "";
  const step3Class = isCompleted ? "done" : "";

  return `
    <div class="track-steps" aria-label="Order progress">
      <div class="track-step ${step1Class}">
        <div class="track-dot">${isShipped ? "✓" : "1"}</div>
        <div class="track-label">Order Placed</div>
      </div>
      <div class="track-step ${step2Class}">
        <div class="track-dot">${isCompleted ? "✓" : "2"}</div>
        <div class="track-label">Shipped</div>
      </div>
      <div class="track-step ${step3Class}">
        <div class="track-dot">${isCompleted ? "✓" : "3"}</div>
        <div class="track-label">Order Complete ✓</div>
      </div>
    </div>`;
}

function renderTrackResults(orders, queryText) {
  const container = $("track-results");
  if (!orders || !orders.length) {
    container.innerHTML = `
      <div class="glass-subtle p-6 text-center space-y-1.5">
        <div class="font-display font-semibold text-sm">No matching order found</div>
        <p class="text-xs text-muted">
          We couldn't find any order matching "${escapeHtml(queryText)}". Double-check your phone number or Order ID (e.g. #ORD-1).
        </p>
      </div>`;
    return;
  }

  container.innerHTML = orders
    .map((o) => {
      const dateStr = o.created_at
        ? new Date(o.created_at).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })
        : "";
      const itemsHtml = (o.items || [])
        .map(
          (i) => `
          <div class="flex justify-between gap-2 text-xs">
            <span class="text-secondary">${escapeHtml(i.name)} × ${i.qty || 1}${
              i.lens_type ? ` <span class="text-muted">(${escapeHtml(i.lens_type)})</span>` : ""
            }</span>
            ${i.price != null ? `<span class="tabular-nums font-medium">${formatINR(i.price * (i.qty || 1))}</span>` : ""}
          </div>`
        )
        .join("");

      return `
        <div class="glass-subtle p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="font-mono font-bold text-sm text-[#E6B86A]">#ORD-${o.id}</div>
              <div class="text-xs text-secondary">${escapeHtml(o.customer_name)}${dateStr ? ` • ${escapeHtml(dateStr)}` : ""}</div>
            </div>
            ${renderOrderStatusBadge(o.status)}
          </div>

          ${renderTrackProgress(o.status)}

          ${
            itemsHtml
              ? `<div class="pt-3 border-t glass-divider space-y-1.5">${itemsHtml}</div>`
              : o.lens_type
              ? `<div class="pt-3 border-t glass-divider text-xs text-secondary">Lens: ${escapeHtml(o.lens_type)}</div>`
              : ""
          }

          <div class="pt-2 border-t glass-divider flex justify-between items-center text-sm">
            <span class="text-xs text-muted">Order Total</span>
            <span class="font-display font-bold tabular-nums">${formatINR(o.total_amount)}</span>
          </div>
        </div>`;
    })
    .join("");
}

async function handleTrackOrderSubmit(e) {
  e.preventDefault();
  const query = $("track-query-input").value.trim();
  if (!query) return;

  const btn = $("track-submit-btn");
  btn.disabled = true;
  btn.textContent = "Checking...";

  try {
    const orders = await apiFetch(`/api/orders/track?query=${encodeURIComponent(query)}`);
    renderTrackResults(orders, query);
  } catch (err) {
    $("track-results").innerHTML = `
      <div class="glass-subtle !border-rose-400/40 p-4 text-xs text-rose-600 dark:text-rose-300 text-center">
        Could not check order status: ${escapeHtml(err.message)}
      </div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Check Status";
  }
}

async function deleteOrder(orderId) {
  if (!confirm(`Delete order #ORD-${orderId}?`)) return;
  try {
    await apiFetch(`/api/orders/${orderId}`, { method: "DELETE" });
    await loadOrders();
    showToast(`Deleted order #ORD-${orderId}`, "success");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Tab 4: Inventory
// ---------------------------------------------------------------------------
function renderInventory() {
  const totalUnits = state.products.reduce((s, p) => s + Number(p.stock || 0), 0);
  const lowCount = state.products.filter((p) => p.stock <= 5).length;

  $("kpi-inv-skus").textContent = state.products.length;
  $("kpi-inv-units").textContent = totalUnits;
  $("kpi-inv-low").textContent = lowCount;

  const q = state.invSearch.trim().toLowerCase();
  const filtered = state.products.filter((p) => {
    const matchCat = !state.invCategory || p.category === state.invCategory;
    const matchQ = !q || p.name.toLowerCase().includes(q) || (p.shape || "").toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  const tbody = $("inventory-table-body");
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-10">No inventory items match your filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((p) => {
      const badgeClass = p.stock <= 0 ? "badge-low" : p.stock <= 5 ? "badge-partial" : "badge-paid";
      return `
        <tr>
          <td>
            <div class="flex items-center gap-3">
              <img
                src="${escapeHtml(resolveImageUrl(p.image_url, p.category))}"
                alt="${escapeHtml(p.name)}"
                class="w-12 h-9 rounded-lg object-cover border glass-divider shrink-0"
              />
              <div class="font-medium">${escapeHtml(p.name)}</div>
            </div>
          </td>
          <td class="text-xs">${escapeHtml(p.category)}</td>
          <td class="text-xs text-secondary">${escapeHtml(p.shape || "—")}</td>
          <td class="font-semibold tabular-nums">${formatINR(p.price)}</td>
          <td><span class="badge ${badgeClass} tabular-nums">${p.stock} units</span></td>
          <td>
            <div class="flex items-center gap-1.5">
              <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs" onclick="openProductModal(${p.id})">Edit</button>
              <button type="button" class="btn-danger-soft !py-1.5 !px-2.5 !text-xs" onclick="deleteProduct(${p.id})">Delete</button>
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

function renderModalImagesGrid() {
  const grid = $("prod-images-grid");
  const countEl = $("prod-images-count");
  const uploadLabel = $("prod-upload-label");
  const fileInput = $("prod-image-file");

  const count = state.modalImages.length;
  if (countEl) {
    countEl.textContent = `${count} / ${MAX_PRODUCT_IMAGES} images uploaded`;
  }
  const full = count >= MAX_PRODUCT_IMAGES;
  if (fileInput) fileInput.disabled = full;
  if (uploadLabel) {
    uploadLabel.classList.toggle("opacity-50", full);
    uploadLabel.classList.toggle("pointer-events-none", full);
  }

  if (!grid) return;
  const tiles = [];
  for (let i = 0; i < MAX_PRODUCT_IMAGES; i++) {
    const url = state.modalImages[i];
    if (url) {
      tiles.push(`
        <div class="owner-img-tile">
          <img src="${escapeHtml(resolveImageUrl(url, "Product"))}" alt="Image ${i + 1}" />
          ${i === 0 ? `<span class="owner-img-main-badge">Main</span>` : ""}
          <button
            type="button"
            class="owner-img-remove"
            onclick="removeModalProductImage(${i})"
            title="Remove image"
            aria-label="Remove image ${i + 1}"
          >×</button>
        </div>`);
    } else {
      tiles.push(`<div class="owner-img-tile empty">${i === 0 ? "Main" : i + 1}</div>`);
    }
  }
  grid.innerHTML = tiles.join("");
}

function removeModalProductImage(index) {
  state.modalImages.splice(index, 1);
  renderModalImagesGrid();
}

function addModalProductImageUrl() {
  const input = $("prod-image-url-input");
  const url = (input.value || "").trim();
  if (!url) return;
  if (state.modalImages.length >= MAX_PRODUCT_IMAGES) {
    showToast(`Maximum ${MAX_PRODUCT_IMAGES} images allowed per product.`, "error");
    return;
  }
  if (!state.modalImages.includes(url)) {
    state.modalImages.push(url);
  }
  input.value = "";
  renderModalImagesGrid();
}

async function handleProductImagesUpload(e) {
  const fileInput = e.target;
  const files = Array.from(fileInput.files || []);
  if (!files.length) return;

  if (!isOwnerLoggedIn()) {
    showToast("Owner login required to upload product images.", "error");
    fileInput.value = "";
    return;
  }

  const remaining = MAX_PRODUCT_IMAGES - state.modalImages.length;
  if (remaining <= 0) {
    showToast(`Maximum ${MAX_PRODUCT_IMAGES} images already added.`, "error");
    fileInput.value = "";
    return;
  }
  if (files.length > remaining) {
    showToast(`You can only add ${remaining} more image(s) (max ${MAX_PRODUCT_IMAGES} per product).`, "error");
    fileInput.value = "";
    return;
  }

  const statusEl = $("prod-upload-status");
  if (statusEl) statusEl.textContent = `Uploading ${files.length} image(s)...`;

  try {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));

    const res = await fetch(`${state.apiBase}/api/products/upload-images`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: formData,
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.status === 401) {
      clearOwnerSession();
      closeProductModal();
      throw new Error("Session expired. Please log in as Owner again.");
    }
    if (!res.ok) {
      throw new Error((data && data.detail) || `Upload failed (HTTP ${res.status})`);
    }

    const uploadedUrls = Array.isArray(data.image_urls) ? data.image_urls : [];
    const totalBytes = Array.isArray(data.sizes_bytes)
      ? data.sizes_bytes.reduce((sum, n) => sum + Number(n || 0), 0)
      : 0;
    const sizeNote = totalBytes > 0 ? ` (${Math.max(1, Math.round(totalBytes / 1024))} KB optimized)` : "";
    uploadedUrls.forEach((u) => {
      if (state.modalImages.length < MAX_PRODUCT_IMAGES && !state.modalImages.includes(u)) {
        state.modalImages.push(u);
      }
    });

    renderModalImagesGrid();
    if (statusEl) statusEl.textContent = `Uploaded ${uploadedUrls.length} image(s)${sizeNote}`;
    showToast(`Uploaded ${uploadedUrls.length} image(s)${sizeNote}!`, "success");
  } catch (err) {
    if (statusEl) statusEl.textContent = "Upload failed";
    showToast(`Image upload failed: ${err.message}`, "error");
  } finally {
    fileInput.value = "";
  }
}

function openProductModal(productId = null) {
  if (!isOwnerLoggedIn()) {
    showToast("Owner login required to manage inventory.", "error");
    return;
  }
  $("product-form").reset();
  const statusEl = $("prod-upload-status");
  if (statusEl) statusEl.textContent = "JPG, PNG, WEBP (auto-compressed, saved permanently)";

  if (productId) {
    const p = state.products.find((item) => item.id === productId);
    if (!p) return;
    $("product-modal-title").textContent = "Edit Product";
    $("prod-id").value = p.id;
    $("prod-name").value = p.name;
    $("prod-category").value = p.category;
    $("prod-shape").value = p.shape || "";
    $("prod-price").value = p.price;
    $("prod-stock").value = p.stock;
    state.modalImages = getProductImages(p).slice(0, MAX_PRODUCT_IMAGES);
  } else {
    $("product-modal-title").textContent = "Add Product";
    $("prod-id").value = "";
    state.modalImages = [];
  }
  renderModalImagesGrid();
  $("product-modal").classList.remove("hidden");
}

function closeProductModal() {
  $("product-modal").classList.add("hidden");
}

async function handleProductSubmit(e) {
  e.preventDefault();
  const id = $("prod-id").value;
  const payload = {
    name: $("prod-name").value.trim(),
    category: $("prod-category").value,
    shape: $("prod-shape").value.trim() || null,
    price: parseFloat($("prod-price").value),
    stock: parseInt($("prod-stock").value, 10),
    images: state.modalImages.slice(0, MAX_PRODUCT_IMAGES),
    image_url: state.modalImages[0] || null,
  };
  try {
    if (id) {
      await apiFetch(`/api/products/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Product updated!", "success");
    } else {
      await apiFetch("/api/products", { method: "POST", body: JSON.stringify(payload) });
      showToast("Product added to inventory!", "success");
    }
    closeProductModal();
    await loadProducts();
  } catch (err) {
    showToast(`Save failed: ${err.message}`, "error");
  }
}

async function deleteProduct(productId) {
  const product = state.products.find((p) => p.id === productId);
  const label = product ? product.name : `Product #${productId}`;
  if (!confirm(`Delete "${label}" from inventory?`)) return;
  try {
    await apiFetch(`/api/products/${productId}`, { method: "DELETE" });
    showToast(`Deleted "${label}"`, "info");
    await loadProducts();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Owner Lens Types Management
// ---------------------------------------------------------------------------
function renderLensTypesTable() {
  const tbody = $("lens-types-table-body");
  if (!tbody) return;
  const list = Array.isArray(state.lensTypesAdmin) && state.lensTypesAdmin.length
    ? state.lensTypesAdmin
    : state.lensTypes;

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-8">No lens types found. Click "+ Add Lens Type" to create one.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(
      (lt) => `
      <tr>
        <td class="tabular-nums text-xs text-muted">${lt.sort_order ?? 0}</td>
        <td class="font-semibold">${escapeHtml(lt.name)}</td>
        <td class="text-xs text-secondary">${escapeHtml(lt.description || "—")}</td>
        <td class="font-semibold tabular-nums">${Number(lt.price) > 0 ? `+${formatINRShort(lt.price)}` : "Included"}</td>
        <td>
          <span class="badge ${lt.is_active ? "badge-paid" : "badge-low"}">
            ${lt.is_active ? "Active" : "Hidden"}
          </span>
        </td>
        <td>
          <div class="flex items-center gap-1.5">
            <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs" onclick="openLensTypeModal(${lt.id})">Edit</button>
            <button type="button" class="btn-danger-soft !py-1.5 !px-2.5 !text-xs" onclick="deleteLensType(${lt.id})">Delete</button>
          </div>
        </td>
      </tr>`
    )
    .join("");
}

function openLensTypeModal(lensTypeId = null) {
  if (!isOwnerLoggedIn()) {
    showToast("Owner login required to manage lens types.", "error");
    return;
  }
  $("lens-type-form").reset();
  if (lensTypeId) {
    const source = state.lensTypesAdmin.length ? state.lensTypesAdmin : state.lensTypes;
    const lt = source.find((item) => item.id === lensTypeId);
    if (!lt) return;
    $("lens-type-modal-title").textContent = "Edit Lens Type";
    $("lt-id").value = lt.id;
    $("lt-name").value = lt.name;
    $("lt-desc").value = lt.description || "";
    $("lt-price").value = lt.price;
    $("lt-order").value = lt.sort_order ?? 0;
    $("lt-active").checked = Boolean(lt.is_active);
  } else {
    $("lens-type-modal-title").textContent = "Add Lens Type";
    $("lt-id").value = "";
    $("lt-order").value = (state.lensTypesAdmin.length || state.lensTypes.length) + 1;
    $("lt-active").checked = true;
  }
  $("lens-type-modal").classList.remove("hidden");
}

function closeLensTypeModal() {
  $("lens-type-modal").classList.add("hidden");
}

async function handleLensTypeSubmit(e) {
  e.preventDefault();
  const id = $("lt-id").value;
  const payload = {
    name: $("lt-name").value.trim(),
    description: $("lt-desc").value.trim() || null,
    price: Math.max(0, parseFloat($("lt-price").value) || 0),
    sort_order: parseInt($("lt-order").value, 10) || 0,
    is_active: $("lt-active").checked,
  };
  const btn = $("lt-submit-btn");
  btn.disabled = true;
  try {
    if (id) {
      await apiFetch(`/api/lens-types/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast(`Updated lens type "${payload.name}"!`, "success");
    } else {
      await apiFetch("/api/lens-types", { method: "POST", body: JSON.stringify(payload) });
      showToast(`Added lens type "${payload.name}"!`, "success");
    }
    closeLensTypeModal();
    await loadLensTypes({ includeInactive: true });
  } catch (err) {
    showToast(`Save failed: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
}

async function deleteLensType(lensTypeId) {
  const source = state.lensTypesAdmin.length ? state.lensTypesAdmin : state.lensTypes;
  const lt = source.find((item) => item.id === lensTypeId);
  const label = lt ? lt.name : `Lens #${lensTypeId}`;
  if (!confirm(`Delete lens type "${label}"?`)) return;
  try {
    await apiFetch(`/api/lens-types/${lensTypeId}`, { method: "DELETE" });
    await loadLensTypes({ includeInactive: true });
    showToast(`Deleted lens type "${label}".`, "info");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Dynamic Promo Posters (Storefront Carousel + Lightbox + Owner CRUD)
// ---------------------------------------------------------------------------
async function loadPromoPosters({ includeInactive = false } = {}) {
  try {
    const data = await apiFetchWithRetry("/api/posters", { retries: 3, timeoutMs: 12000 });
    state.posters = Array.isArray(data) ? data : [];
  } catch {
    state.posters = state.posters || [];
  }
  renderPromoPostersCarousel();

  if (includeInactive && isOwnerLoggedIn()) {
    try {
      state.postersAdmin = await apiFetch("/api/posters?include_inactive=true");
    } catch {
      state.postersAdmin = state.posters.slice();
    }
    renderPromoPostersTable();
  }
}

function stopPromoAutoSlide() {
  if (state.promoTimer) {
    clearInterval(state.promoTimer);
    state.promoTimer = null;
  }
}

function startPromoAutoSlide() {
  stopPromoAutoSlide();
  if (state.posters.length <= 1) return;
  state.promoTimer = setInterval(() => {
    stepPromoPoster(1);
  }, 5500);
}

function renderPromoPostersCarousel() {
  const section = $("promo-posters-section");
  const track = $("promo-track");
  const prevBtn = $("promo-prev-btn");
  const nextBtn = $("promo-next-btn");
  const dotsEl = $("promo-dots");
  if (!section || !track) return;

  stopPromoAutoSlide();
  if (!state.posters.length) {
    section.classList.add("hidden");
    track.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  state.promoIdx = Math.min(state.promoIdx, state.posters.length - 1);

  track.innerHTML = state.posters
    .map((p, idx) => {
      const img = resolveImageUrl(p.image_url, p.title || "Offer");
      const hasOverlay = Boolean(p.title || p.subtitle);
      return `
        <div class="promo-slide" onclick="openPosterLightbox(${idx})">
          <img src="${escapeHtml(img)}" alt="${escapeHtml(p.title || "LENSCARE Optical Offer")}" loading="lazy" />
          ${p.badge_text ? `<span class="promo-badge">${escapeHtml(p.badge_text)}</span>` : ""}
          ${
            hasOverlay
              ? `<div class="promo-overlay">
                   ${p.title ? `<div class="font-display font-bold text-base sm:text-xl leading-snug">${escapeHtml(p.title)}</div>` : ""}
                   ${p.subtitle ? `<div class="text-xs sm:text-sm text-white/90 mt-0.5 line-clamp-2">${escapeHtml(p.subtitle)}</div>` : ""}
                 </div>`
              : ""
          }
        </div>`;
    })
    .join("");

  const hasMultiple = state.posters.length > 1;
  prevBtn.classList.toggle("hidden", !hasMultiple);
  nextBtn.classList.toggle("hidden", !hasMultiple);
  dotsEl.classList.toggle("hidden", !hasMultiple);

  if (hasMultiple) {
    dotsEl.innerHTML = state.posters
      .map(
        (_, i) =>
          `<button type="button" class="card-dot ${i === state.promoIdx ? "active" : ""}" onclick="goToPromoPoster(${i})" aria-label="Show poster ${i + 1}"></button>`
      )
      .join("");
  } else {
    dotsEl.innerHTML = "";
  }

  applyPromoTransform();
  startPromoAutoSlide();
}

function applyPromoTransform() {
  const track = $("promo-track");
  if (!track) return;
  track.style.transform = `translateX(-${state.promoIdx * 100}%)`;
  document.querySelectorAll("#promo-dots .card-dot").forEach((dot, i) => {
    dot.classList.toggle("active", i === state.promoIdx);
  });
}

function goToPromoPoster(index) {
  if (!state.posters.length) return;
  state.promoIdx = ((index % state.posters.length) + state.posters.length) % state.posters.length;
  applyPromoTransform();
  startPromoAutoSlide();
}

function stepPromoPoster(delta) {
  goToPromoPoster(state.promoIdx + delta);
}

function openPosterLightbox(index) {
  const poster = state.posters[index];
  if (!poster) return;
  const badge = $("lightbox-badge");
  const title = $("lightbox-title");
  const subtitle = $("lightbox-subtitle");

  if (poster.badge_text) {
    badge.textContent = poster.badge_text;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
  title.textContent = poster.title || "LENSCARE Optical Offer";
  subtitle.textContent = poster.subtitle || "";
  $("lightbox-img").src = resolveImageUrl(poster.image_url, poster.title || "Offer");
  $("poster-lightbox-modal").classList.remove("hidden");
  stopPromoAutoSlide();
}

function closePosterLightbox() {
  $("poster-lightbox-modal").classList.add("hidden");
  startPromoAutoSlide();
}

function renderPromoPostersTable() {
  const tbody = $("promo-posters-table-body");
  if (!tbody) return;
  const list = Array.isArray(state.postersAdmin) && state.postersAdmin.length
    ? state.postersAdmin
    : state.posters;

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-8">No promo posters uploaded yet. Click "+ Add Poster" to showcase an offer!</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(
      (p) => `
      <tr>
        <td class="tabular-nums text-xs text-muted">${p.sort_order ?? 0}</td>
        <td>
          <div class="flex items-center gap-3">
            <img
              src="${escapeHtml(resolveImageUrl(p.image_url, p.title || "Poster"))}"
              alt="${escapeHtml(p.title || "Poster")}"
              class="w-20 h-10 rounded-lg object-cover border glass-divider shrink-0"
            />
            <div class="font-medium text-sm">${escapeHtml(p.title || "Untitled Poster")}</div>
          </div>
        </td>
        <td class="text-xs">
          ${p.badge_text ? `<span class="badge badge-ready mb-1">${escapeHtml(p.badge_text)}</span>` : ""}
          ${p.subtitle ? `<div class="text-secondary max-w-[220px] truncate">${escapeHtml(p.subtitle)}</div>` : (!p.badge_text ? "—" : "")}
        </td>
        <td>
          <button
            type="button"
            class="badge ${p.is_active ? "badge-paid" : "badge-low"} cursor-pointer"
            onclick="togglePromoPosterActive(${p.id}, ${p.is_active ? "false" : "true"})"
            title="Click to toggle visibility"
          >
            ${p.is_active ? "Active" : "Hidden"}
          </button>
        </td>
        <td>
          <div class="flex items-center gap-1.5">
            <button type="button" class="btn-glass !py-1.5 !px-2.5 !text-xs" onclick="openPromoPosterModal(${p.id})">Edit</button>
            <button type="button" class="btn-danger-soft !py-1.5 !px-2.5 !text-xs" onclick="deletePromoPoster(${p.id})">Delete</button>
          </div>
        </td>
      </tr>`
    )
    .join("");
}

function openPromoPosterModal(posterId = null) {
  if (!isOwnerLoggedIn()) {
    showToast("Owner login required to manage promo posters.", "error");
    return;
  }
  $("promo-poster-form").reset();
  $("pp-file-name").textContent = "JPG, PNG, WEBP (max 4 MB)";

  if (posterId) {
    const source = state.postersAdmin.length ? state.postersAdmin : state.posters;
    const p = source.find((item) => item.id === posterId);
    if (!p) return;
    $("promo-poster-modal-title").textContent = "Edit Promo Poster";
    $("pp-id").value = p.id;
    $("pp-title").value = p.title || "";
    $("pp-badge").value = p.badge_text || "";
    $("pp-subtitle").value = p.subtitle || "";
    $("pp-order").value = p.sort_order ?? 0;
    $("pp-active").checked = Boolean(p.is_active);
    $("pp-image-url").value = p.image_url.startsWith("data:") ? "" : p.image_url;
    $("pp-preview").src = resolveImageUrl(p.image_url, p.title || "Poster");
  } else {
    $("promo-poster-modal-title").textContent = "Add Promo Poster";
    $("pp-id").value = "";
    $("pp-order").value = (state.postersAdmin.length || state.posters.length) + 1;
    $("pp-active").checked = true;
    $("pp-preview").src = "https://placehold.co/800x350/e0f2fe/0f172a?text=Poster+Preview";
  }
  $("promo-poster-modal").classList.remove("hidden");
}

function closePromoPosterModal() {
  $("promo-poster-modal").classList.add("hidden");
}

function handlePromoPosterFileChange(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) {
    showToast("Poster image exceeds 4 MB limit.", "error");
    e.target.value = "";
    return;
  }
  $("pp-file-name").textContent = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    $("pp-preview").src = reader.result;
  };
  reader.readAsDataURL(file);
}

async function handlePromoPosterSubmit(e) {
  e.preventDefault();
  const id = $("pp-id").value;
  const file = $("pp-file").files && $("pp-file").files[0];
  const urlVal = $("pp-image-url").value.trim();
  const btn = $("pp-submit-btn");

  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
    if (id) {
      let updatedImageUrl = urlVal || undefined;
      if (file) {
        // Convert uploaded replacement file to data URI safely on client for PUT JSON
        updatedImageUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Could not read image file."));
          reader.readAsDataURL(file);
        });
      }
      const payload = {
        title: $("pp-title").value.trim() || null,
        badge_text: $("pp-badge").value.trim() || null,
        subtitle: $("pp-subtitle").value.trim() || null,
        sort_order: parseInt($("pp-order").value, 10) || 0,
        is_active: $("pp-active").checked,
      };
      if (updatedImageUrl) payload.image_url = updatedImageUrl;

      await apiFetch(`/api/posters/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Promo poster updated!", "success");
    } else {
      if (!file && !urlVal) {
        throw new Error("Please upload a poster image file or paste an image URL.");
      }
      const formData = new FormData();
      if (file) formData.append("file", file);
      if (urlVal) formData.append("image_url", urlVal);
      formData.append("title", $("pp-title").value.trim());
      formData.append("badge_text", $("pp-badge").value.trim());
      formData.append("subtitle", $("pp-subtitle").value.trim());
      formData.append("sort_order", String(parseInt($("pp-order").value, 10) || 0));
      formData.append("is_active", $("pp-active").checked ? "true" : "false");

      const res = await fetch(`${state.apiBase}/api/posters`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && data.detail) || `HTTP ${res.status}`);
      showToast("Promo poster published to Storefront!", "success");
    }
    closePromoPosterModal();
    await loadPromoPosters({ includeInactive: true });
  } catch (err) {
    showToast(`Save failed: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save Poster";
  }
}

async function togglePromoPosterActive(posterId, nextActive) {
  try {
    await apiFetch(`/api/posters/${posterId}`, {
      method: "PUT",
      body: JSON.stringify({ is_active: Boolean(nextActive) }),
    });
    await loadPromoPosters({ includeInactive: true });
    showToast(nextActive ? "Poster is now visible on Storefront." : "Poster hidden from Storefront.", "info");
  } catch (err) {
    showToast(`Update failed: ${err.message}`, "error");
  }
}

async function deletePromoPoster(posterId) {
  if (!confirm("Delete this promo poster permanently?")) return;
  try {
    await apiFetch(`/api/posters/${posterId}`, { method: "DELETE" });
    await loadPromoPosters({ includeInactive: true });
    showToast("Promo poster deleted.", "info");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Tab 5: Store Settings
// ---------------------------------------------------------------------------
function fillSettingsForm() {
  const s = state.settings || {};
  $("set-payee").value = s.payee_name || "";
  $("set-upi").value = s.upi_id || "";
  $("set-phone").value = s.shop_phone || "";
  $("set-gstin").value = s.gstin || "";
  $("setting-starting-price").value = s.starting_price != null ? s.starting_price : 1599;
  $("set-review").value = s.google_review_link || "";
  applyStartingPrice(s.starting_price != null ? s.starting_price : 1599);
  updateSettingsPreview();
}

function updateSettingsPreview() {
  const payee = $("set-payee").value.trim() || "LENSCARE OPTICAL";
  const upi = $("set-upi").value.trim();
  const gstin = $("set-gstin").value.trim().toUpperCase();
  const link = $("set-review").value.trim();

  $("preview-payee").textContent = payee;
  $("preview-upi").textContent = upi || "—";
  $("preview-gstin").textContent = gstin || "—";

  const anchor = $("preview-review-link");
  if (link) {
    anchor.href = link;
    anchor.classList.remove("opacity-50", "pointer-events-none");
  } else {
    anchor.href = "#";
    anchor.classList.add("opacity-50", "pointer-events-none");
  }

  renderQrCode(
    $("settings-upi-qr"),
    upi ? buildUpiUri(upi, payee, 100, "PREVIEW") : "",
    95,
    "Enter UPI ID"
  );
  renderQrCode($("settings-review-qr"), link, 95, "Enter Review Link");
}

async function handleSettingsSubmit(e) {
  e.preventDefault();
  const rawStartPrice = $("setting-starting-price").value.trim();
  const startingPrice = rawStartPrice === "" ? 1599 : Math.max(0, Number(rawStartPrice));
  const payload = {
    payee_name: $("set-payee").value.trim(),
    upi_id: $("set-upi").value.trim() || null,
    shop_phone: $("set-phone").value.trim() || null,
    gstin: $("set-gstin").value.trim().toUpperCase() || null,
    google_review_link: $("set-review").value.trim() || null,
    starting_price: Number.isFinite(startingPrice) ? startingPrice : 1599,
  };
  try {
    state.settings = await apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    if (state.storeInfo) {
      state.storeInfo.starting_price = state.settings.starting_price;
      state.storeInfo.upi_id = state.settings.upi_id;
      state.storeInfo.payee_name = state.settings.payee_name;
    }
    fillSettingsForm();
    showToast("Store settings saved!", "success");
  } catch (err) {
    showToast(`Failed to save settings: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Event Wiring & Init
// ---------------------------------------------------------------------------
function initEvents() {
  // Tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Auth (Owner Login / Logout)
  $("auth-toggle-btn").addEventListener("click", () => {
    if (isOwnerLoggedIn()) {
      logoutOwner();
    } else {
      openLoginModal();
    }
  });
  $("login-form").addEventListener("submit", handleLoginSubmit);
  $("login-toggle-pw").addEventListener("click", () => {
    const pw = $("login-password");
    const isHidden = pw.type === "password";
    pw.type = isHidden ? "text" : "password";
    $("login-toggle-pw").textContent = isHidden ? "Hide" : "Show";
  });

  // Theme & Cart
  $("theme-toggle-btn").addEventListener("click", toggleTheme);
  $("cart-toggle-btn").addEventListener("click", openCartDrawer);
  $("order-checkout-form").addEventListener("submit", handleOrderSubmit);
  $("order-whatsapp-btn").addEventListener("click", handleWhatsAppOrder);
  document.querySelectorAll(".gst-toggle-btn[data-cart-gst]").forEach((btn) => {
    btn.addEventListener("click", () => setCartGstRate(Number(btn.dataset.cartGst)));
  });
  document.querySelectorAll("[data-delivery-type]").forEach((btn) => {
    btn.addEventListener("click", () => setOrderDeliveryType(btn.dataset.deliveryType));
  });

  // Lens selector & Reviews modal events
  $("lens-form").addEventListener("submit", handleLensAddToCart);
  $("review-form").addEventListener("submit", handleReviewSubmit);
  document.querySelectorAll("#review-star-picker .star-pick").forEach((btn) => {
    btn.addEventListener("click", () => setReviewRating(Number(btn.dataset.star)));
  });
  $("lens-qty-minus").addEventListener("click", () => changeLensQty(-1));
  $("lens-qty-plus").addEventListener("click", () => changeLensQty(1));
  $("lens-rx-toggle").addEventListener("change", (e) => {
    $("lens-rx-fields").classList.toggle("hidden", !e.target.checked);
  });

  // Eye Test booking, Track Order & Add Payment modals
  $("eyetest-form").addEventListener("submit", handleEyeTestSubmit);
  $("track-order-form").addEventListener("submit", handleTrackOrderSubmit);
  $("add-payment-form").addEventListener("submit", handleAddPaymentSubmit);

  // Storefront filters
  document.querySelectorAll("#storefront-categories .filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document
        .querySelectorAll("#storefront-categories .filter-pill")
        .forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      state.storeCategory = pill.dataset.category;
      renderStorefront();
    });
  });
  $("storefront-search").addEventListener("input", (e) => {
    state.storeSearch = e.target.value;
    renderStorefront();
  });

  // POS events
  $("pos-add-product-btn").addEventListener("click", addPosProductItem);
  $("pos-add-custom-btn").addEventListener("click", addPosCustomItem);
  $("pos-reset-btn").addEventListener("click", resetPosForm);
  $("pos-form").addEventListener("submit", handlePosSubmit);
  ["pos-discount", "pos-advance"].forEach((id) => {
    $(id).addEventListener("input", recalculatePosTotals);
  });
  document.querySelectorAll("[data-discount-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setPosDiscountMode(btn.dataset.discountMode));
  });
  document.querySelectorAll("[data-pos-gst]").forEach((btn) => {
    btn.addEventListener("click", () => setPosGstRate(Number(btn.dataset.posGst)));
  });

  // POS confirmation banner buttons
  $("pos-confirm-view-btn").addEventListener("click", () => {
    if (state.lastSavedBill) openInvoiceModal(state.lastSavedBill);
  });
  $("pos-confirm-wa-btn").addEventListener("click", (e) => {
    if (state.lastSavedBill) prepareAndSendBillPdf(state.lastSavedBill, e.currentTarget);
  });

  // Bills & Orders sub-tabs
  $("subtab-bills-btn").addEventListener("click", () => {
    $("subtab-bills-btn").classList.add("active");
    $("subtab-orders-btn").classList.remove("active");
    $("panel-bills").classList.remove("hidden");
    $("panel-orders").classList.add("hidden");
  });
  $("subtab-orders-btn").addEventListener("click", () => {
    $("subtab-orders-btn").classList.add("active");
    $("subtab-bills-btn").classList.remove("active");
    $("panel-orders").classList.remove("hidden");
    $("panel-bills").classList.add("hidden");
    loadOrders().catch((err) => showToast(err.message, "error"));
  });

  const debouncedBillSearch = debounce(() => {
    loadBills().catch((err) => showToast(err.message, "error"));
  }, 240);
  $("bills-search").addEventListener("input", (e) => {
    state.billSearch = e.target.value;
    debouncedBillSearch();
  });
  document.querySelectorAll("[data-bill-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-bill-status]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.billStatus = btn.dataset.billStatus;
      loadBills().catch((err) => showToast(err.message, "error"));
    });
  });

  // Inventory events
  $("inventory-search").addEventListener("input", (e) => {
    state.invSearch = e.target.value;
    renderInventory();
  });
  $("inventory-category-filter").addEventListener("change", (e) => {
    state.invCategory = e.target.value;
    renderInventory();
  });
  $("product-form").addEventListener("submit", handleProductSubmit);
  $("prod-image-file").addEventListener("change", handleProductImagesUpload);
  $("prod-add-url-btn").addEventListener("click", addModalProductImageUrl);
  $("lens-type-form").addEventListener("submit", handleLensTypeSubmit);
  $("promo-poster-form").addEventListener("submit", handlePromoPosterSubmit);
  $("pp-file").addEventListener("change", handlePromoPosterFileChange);
  $("pp-image-url").addEventListener("input", (e) => {
    const val = e.target.value.trim();
    if (val) $("pp-preview").src = val;
  });
  const promoCarousel = $("promo-carousel");
  if (promoCarousel) {
    promoCarousel.addEventListener("mouseenter", stopPromoAutoSlide);
    promoCarousel.addEventListener("mouseleave", startPromoAutoSlide);
  }

  // Settings events
  $("settings-form").addEventListener("submit", handleSettingsSubmit);
  ["set-payee", "set-upi", "set-gstin", "set-review"].forEach((id) => {
    $(id).addEventListener("input", updateSettingsPreview);
  });
  $("save-api-base-btn").addEventListener("click", () => {
    const val = $("set-api-base").value.trim().replace(/\/+$/, "");
    if (!val) return;
    state.apiBase = val;
    localStorage.setItem("lenscare_api_base", val);
    bootstrapApp();
  });

  // Close overlays with Escape key
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCartDrawer();
      closeLensModal();
      closeEyeTestModal();
      closeProductModal();
      closeInvoiceModal();
      closeLoginModal();
      closeTrackOrderModal();
      closeOrderBillModal();
      closeAddPaymentModal();
      closeLensTypeModal();
      closePromoPosterModal();
      closePosterLightbox();
      closePaymentsModal();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(state.theme);
  applyAuthUI();
  $("pos-date").value = todayISO();
  saveCart();
  renderPosItems();
  initEvents();

  const initialHash = location.hash.replace("#", "");
  if (VALID_TABS.has(initialHash)) {
    switchTab(initialHash);
  }

  bootstrapApp();
});
