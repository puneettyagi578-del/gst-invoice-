// GST Invoice Manager — Frontend Application Logic & Cloud Sync

const STATES = [
  ["01", "Jammu and Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"],
  ["05", "Uttarakhand"], ["06", "Haryana"], ["07", "Delhi"], ["08", "Rajasthan"],
  ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"],
  ["13", "Nagaland"], ["14", "Manipur"], ["15", "Mizoram"], ["16", "Tripura"],
  ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"], ["20", "Jharkhand"],
  ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"], ["27", "Maharashtra"], ["29", "Karnataka"],
  ["30", "Goa"], ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"],
  ["34", "Puducherry"], ["35", "Andaman and Nicobar Islands"], ["36", "Telangana"],
  ["37", "Andhra Pradesh"], ["38", "Ladakh"]
];

const TEMPLATE_PALETTES = [
  { name: "Classic Blue", color: "#1f4e79" },
  { name: "Modern Navy", color: "#14233b" },
  { name: "Emerald", color: "#087f5b" },
  { name: "Corporate Teal", color: "#087e8b" },
  { name: "Royal Purple", color: "#6941c6" },
  { name: "Minimal Grey", color: "#475569" },
  { name: "Bold Red", color: "#b42318" },
  { name: "Sunrise Orange", color: "#c65d13" },
  { name: "Elegant Burgundy", color: "#8f2942" },
  { name: "Clean Black", color: "#111827" }
];

const VARIANT_NAMES = [
  "Classic Tally", "Modern Accent", "Clean Minimal", "Corporate Striped", "Bold Header",
  "Executive Framed", "Compact Ledger", "Soft Tint", "Double Rule", "Sharp Mono"
];

const INVOICE_TEMPLATES = TEMPLATE_PALETTES.flatMap((p, i) =>
  Array.from({ length: 10 }, (_, j) => ({
    id: `T${String(i * 10 + j + 1).padStart(3, "0")}`,
    name: `${p.name} · ${VARIANT_NAMES[j]}`,
    color: p.color,
    variant: j + 1
  }))
);

const $ = (id) => document.getElementById(id);
const fmt = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const round = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

let currentSession = null;
let loadedUserId = null;
let loadingUserId = null;
let loadingPromise = null;
let recoveryMode = false;
let pendingVerifyEmail = "";
let business = null;
let customers = [];
let hsn = [];
let invoices = [];
let notes = [];
let items = [];
let activeInvoiceTemplate = "T001";

let editingInvoiceId = null;
let selectedCustomerId = null;
let invoiceFormActive = false;
let invoiceFormDirty = false;
let invoiceNoManual = false;
let autoSavingDraft = false;
let toastTimer = null;

// --- Helpers ---

function fy(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "2026-27";
  const y = d.getFullYear();
  return d.getMonth() >= 3 ? `${y}-${String(y + 1).slice(-2)}` : `${y - 1}-${String(y).slice(-2)}`;
}

function stateName(code) {
  return STATES.find((s) => s[0] === code)?.[1] || code || "—";
}

function stateSelect(id, selected = "") {
  const el = $(id);
  if (!el) return;
  el.innerHTML =
    '<option value="">Select state</option>' +
    STATES.map(([c, n]) => `<option value="${c}" ${c === selected ? "selected" : ""}>${c} – ${n}</option>`).join("");
}

function gstValid(g) {
  const val = (g || "").trim().toUpperCase();
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(val) && STATES.some((s) => s[0] === val.slice(0, 2));
}

function toast(msg, isError = false) {
  const root = $("toastRoot");
  if (!root) return;
  root.innerHTML = `<div class="toast" style="${isError ? "border-left-color:#ef4444" : ""}">${esc(msg)}</div>`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    root.innerHTML = "";
  }, 3400);
}

function setSyncState(state, label) {
  const badge = $("syncStatus");
  if (!badge) return;
  badge.className = "sync-badge" + (state === "syncing" ? " syncing" : state === "error" ? " error" : "");
  badge.textContent = label || (state === "syncing" ? "↻ Syncing..." : state === "error" ? "✕ Sync error" : "● Cloud Synced");
}

function setBusy(btnId, busy, busyText) {
  const btn = typeof btnId === "string" ? $(btnId) : btnId;
  if (!btn) return;
  if (busy) {
    btn.dataset.origText = btn.textContent;
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
  } else {
    btn.disabled = false;
    if (btn.dataset.origText) btn.textContent = btn.dataset.origText;
  }
}

function templateById(id) {
  return INVOICE_TEMPLATES.find((t) => t.id === id) || INVOICE_TEMPLATES[0];
}

function toggleMobileMenu(force) {
  const sidebar = $("sidebar");
  const overlay = $("sidebarOverlay");
  if (!sidebar || !overlay) return;
  const open = typeof force === "boolean" ? force : !sidebar.classList.contains("open");
  sidebar.classList.toggle("open", open);
  overlay.classList.toggle("open", open);
}

function showView(viewId) {
  ["loadingView", "authView", "setupView", "appView"].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle("hidden", id !== viewId);
  });
}

// --- Auth UI & Handlers ---

function setAuthMessages(errorMsg = "", noticeMsg = "") {
  const errEl = $("authError");
  const okEl = $("authNotice");
  if (errEl) {
    errEl.textContent = errorMsg;
    errEl.classList.toggle("hidden", !errorMsg);
  }
  if (okEl) {
    okEl.textContent = noticeMsg;
    okEl.classList.toggle("hidden", !noticeMsg);
  }
}

function switchAuthTab(tab) {
  setAuthMessages("", "");
  const isAuthTab = tab === "login" || tab === "signup";
  $("authTabs").classList.toggle("hidden", !isAuthTab);
  $("authTabLogin").classList.toggle("active", tab === "login");
  $("authTabSignup").classList.toggle("active", tab === "signup");
  $("loginForm").classList.toggle("hidden", tab !== "login");
  $("signupForm").classList.toggle("hidden", tab !== "signup");
  $("forgotForm").classList.toggle("hidden", tab !== "forgot");
  $("resetPasswordForm").classList.toggle("hidden", tab !== "recovery");
  $("verifyEmailCard").classList.toggle("hidden", tab !== "verify");
}

function togglePass(inputId, btn) {
  const input = $(inputId);
  if (!input) return;
  const isPass = input.type === "password";
  input.type = isPass ? "text" : "password";
  btn.textContent = isPass ? "Hide" : "Show";
}

async function handleLogin(e) {
  e.preventDefault();
  setAuthMessages("", "");
  const email = $("loginEmail").value.trim();
  const pass = $("loginPass").value;
  if (!email || !pass) return setAuthMessages("Please enter both email and password.");

  setBusy("loginSubmitBtn", true, "Signing in...");
  try {
    const data = await DB.signIn(email, pass);
    if (data.session) {
      await onAuthenticated(data.session);
    }
  } catch (err) {
    setAuthMessages(err.message || "Could not sign in. Please verify your email and password.");
  } finally {
    setBusy("loginSubmitBtn", false);
  }
}

async function handleSignup(e) {
  e.preventDefault();
  setAuthMessages("", "");
  const name = $("signupName").value.trim();
  const email = $("signupEmail").value.trim();
  const pass = $("signupPass").value;
  const confirmPass = $("signupConfirm").value;

  if (!name || !email || pass.length < 6) {
    return setAuthMessages("Enter your name, a valid email, and a password of at least 6 characters.");
  }
  if (pass !== confirmPass) {
    return setAuthMessages("Passwords do not match.");
  }

  setBusy("signupSubmitBtn", true, "Creating account...");
  try {
    const data = await DB.signUp(email, pass, name);
    if (data.session) {
      await onAuthenticated(data.session);
    } else {
      pendingVerifyEmail = email;
      $("verifyEmailAddr").textContent = email;
      switchAuthTab("verify");
    }
  } catch (err) {
    setAuthMessages(err.message || "Could not create account.");
  } finally {
    setBusy("signupSubmitBtn", false);
  }
}

async function handleResendVerification() {
  if (!pendingVerifyEmail) return;
  setAuthMessages("", "");
  setBusy("resendVerifyBtn", true, "Sending...");
  try {
    await DB.resendConfirmation(pendingVerifyEmail);
    setAuthMessages("", `Verification email resent to ${pendingVerifyEmail}.`);
  } catch (err) {
    setAuthMessages(err.message || "Could not resend confirmation email.");
  } finally {
    setBusy("resendVerifyBtn", false);
  }
}

async function handleForgotPassword(e) {
  e.preventDefault();
  setAuthMessages("", "");
  const email = $("forgotEmail").value.trim();
  if (!email) return setAuthMessages("Enter your account email address.");
  setBusy("forgotSubmitBtn", true, "Sending link...");
  try {
    await DB.resetPassword(email);
    setAuthMessages("", "If an account exists for that email, a password reset link has been sent.");
  } catch (err) {
    setAuthMessages(err.message || "Could not send password reset email.");
  } finally {
    setBusy("forgotSubmitBtn", false);
  }
}

async function handleUpdateRecoveryPassword(e) {
  e.preventDefault();
  setAuthMessages("", "");
  const p1 = $("newPassword").value;
  const p2 = $("newPasswordConfirm").value;
  if (p1.length < 6) return setAuthMessages("Password must be at least 6 characters.");
  if (p1 !== p2) return setAuthMessages("Passwords do not match.");
  setBusy("resetSubmitBtn", true, "Updating...");
  try {
    await DB.updatePassword(p1);
    recoveryMode = false;
    toast("Password updated successfully");
    const session = currentSession;
    if (session) await onAuthenticated(session);
    else switchAuthTab("login");
  } catch (err) {
    setAuthMessages(err.message || "Could not update password.");
  } finally {
    setBusy("resetSubmitBtn", false);
  }
}

async function handleChangePassword() {
  const p1 = $("accountNewPass").value;
  const p2 = $("accountNewPassConfirm").value;
  if (!p1) return toast("Enter a new password first", true);
  if (p1.length < 6) return toast("Password must be at least 6 characters", true);
  if (p1 !== p2) return toast("Passwords do not match", true);
  try {
    await DB.updatePassword(p1);
    $("accountNewPass").value = "";
    $("accountNewPassConfirm").value = "";
    toast("Account password updated");
  } catch (err) {
    toast(err.message || "Failed to update password", true);
  }
}

async function handleSignOut() {
  try {
    await DB.signOut();
  } catch (err) {
    toast(err.message || "Error signing out", true);
  }
  resetClientState();
  showView("authView");
  switchAuthTab("login");
}

function resetClientState() {
  currentSession = null;
  loadedUserId = null;
  loadingUserId = null;
  loadingPromise = null;
  recoveryMode = false;
  business = null;
  customers = [];
  hsn = [];
  invoices = [];
  notes = [];
  items = [];
  editingInvoiceId = null;
  selectedCustomerId = null;
  invoiceFormActive = false;
  invoiceFormDirty = false;
}

// --- App Initialization & Cloud Loading ---

async function init() {
  ["sState", "bState", "iState", "iShipState", "iPos"].forEach((id) => stateSelect(id));

  // Detect any Supabase auth error fragments in URL
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const urlError = hashParams.get("error_description");
  if (urlError) {
    setTimeout(() => setAuthMessages(urlError.replace(/\+/g, " ")), 100);
  }

  try {
    const session = await DB.init(async (event, sess) => {
      if (event === "PASSWORD_RECOVERY") {
        recoveryMode = true;
        currentSession = sess;
        showView("authView");
        switchAuthTab("recovery");
        return;
      }
      if (event === "SIGNED_OUT") {
        resetClientState();
        showView("authView");
        switchAuthTab("login");
        return;
      }
      if (event === "SIGNED_IN" && sess && !recoveryMode && loadedUserId !== sess.user.id) {
        await onAuthenticated(sess);
      }
    });

    if (recoveryMode) return;
    if (session && loadedUserId !== session.user.id) {
      await onAuthenticated(session);
    } else if (!session) {
      showView("authView");
      switchAuthTab("login");
    }
  } catch (err) {
    showView("authView");
    switchAuthTab("login");
    setAuthMessages(err.message || "Failed to initialize Supabase connection.");
  }
}

async function onAuthenticated(session) {
  currentSession = session;
  if (loadedUserId === session.user.id && business) {
    showView("appView");
    return;
  }
  if (loadingPromise && loadingUserId === session.user.id) {
    return loadingPromise;
  }

  loadingUserId = session.user.id;
  loadingPromise = (async () => {
    showView("loadingView");
    setSyncState("syncing", "↻ Loading cloud data...");

    try {
      const data = await DB.fetchAllUserData();
      loadedUserId = session.user.id;
      business = data.business;
      customers = data.customers;
      hsn = data.hsn;
      invoices = data.invoices;
      notes = data.notes;
      activeInvoiceTemplate = business?.activeTemplate || "T001";
      if (!INVOICE_TEMPLATES.some((t) => t.id === activeInvoiceTemplate)) {
        activeInvoiceTemplate = "T001";
      }

      $("userEmailSide").textContent = session.user.email || "Signed in";
      $("accountEmailReadonly").value = session.user.email || "";
      setSyncState("synced");

      const hasLegacy = detectLegacyLocalData();

      if (!business) {
        $("setupLocalBanner").classList.toggle("hidden", !hasLegacy);
        showView("setupView");
        return;
      }

      $("localMigrateBanner").classList.toggle("hidden", !hasLegacy || !!localStorage.getItem("gst_cloud_migrated_dismissed"));
      showView("appView");
      refresh();
      restoreEmergencyDraftPrompt();
    } catch (err) {
      setSyncState("error");
      showView("authView");
      setAuthMessages(err.message || "Could not load your database records.");
    } finally {
      loadingUserId = null;
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}

// --- Legacy LocalStorage Migration ---

function detectLegacyLocalData() {
  try {
    const b = JSON.parse(localStorage.getItem("gst_business") || "null");
    const inv = JSON.parse(localStorage.getItem("gst_invoices") || "null");
    const cust = JSON.parse(localStorage.getItem("gst_customers") || "null");
    return !!(b || (Array.isArray(inv) && inv.length) || (Array.isArray(cust) && cust.length));
  } catch (_) {
    return false;
  }
}

function dismissLocalMigration() {
  localStorage.setItem("gst_cloud_migrated_dismissed", "1");
  $("localMigrateBanner").classList.add("hidden");
}

async function migrateLocalStorageToCloud() {
  try {
    const payload = {
      business: JSON.parse(localStorage.getItem("gst_business") || "null"),
      customers: JSON.parse(localStorage.getItem("gst_customers") || "[]"),
      hsn: JSON.parse(localStorage.getItem("gst_hsn") || "[]"),
      invoices: JSON.parse(localStorage.getItem("gst_invoices") || "[]"),
      creditDebitNotes: JSON.parse(localStorage.getItem("gst_notes") || "[]"),
      activeInvoiceTemplate: JSON.parse(localStorage.getItem("gst_activeInvoiceTemplate") || '"T001"')
    };
    if (!payload.business && !payload.invoices.length && !payload.customers.length) {
      return toast("No legacy local data found in this browser", true);
    }
    setSyncState("syncing", "↻ Importing local data...");
    await DB.importFullDataset(payload, { customers, hsn, invoices, notes });
    localStorage.setItem("gst_cloud_migrated_dismissed", "1");
    loadedUserId = null;
    await onAuthenticated(currentSession);
    toast("Previous browser records imported into your cloud account!");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Failed to import local data", true);
  }
}

// --- GSTIN Auto-fill & Page Navigation ---

document.addEventListener("input", (e) => {
  if (e.target && ["sGstin", "bGstin", "cGstin", "iGstin", "iConsigneeGstin"].includes(e.target.id)) {
    const p = e.target.selectionStart;
    e.target.value = e.target.value.toUpperCase();
    try {
      e.target.setSelectionRange(p, p);
    } catch (_) {}
    const code = e.target.value.slice(0, 2);
    if (STATES.some((x) => x[0] === code)) {
      const target = {
        sGstin: "sState",
        bGstin: "bState",
        cGstin: "cState",
        iGstin: "iState",
        iConsigneeGstin: "iShipState"
      }[e.target.id];
      if (target && $(target)) $(target).value = code;
      if (e.target.id === "iConsigneeGstin") {
        $("iPos").value = code;
        renderTotals();
      }
      if (e.target.id === "iGstin") {
        $("iState").value = code;
        syncConsigneeFromBuyer();
      }
    }
  }
  if (invoiceFormActive && e.target && e.target.closest("#invoiceFormPage")) {
    invoiceFormDirty = true;
    saveEmergencyDraftSession();
  }
});

document.addEventListener("change", (e) => {
  if (e.target && e.target.id === "iShipState") {
    $("iPos").value = e.target.value;
    renderTotals();
  }
  if (invoiceFormActive && e.target && e.target.closest("#invoiceFormPage")) {
    invoiceFormDirty = true;
    saveEmergencyDraftSession();
  }
});

document.querySelectorAll(".nav button").forEach((b) => {
  b.onclick = () => {
    toggleMobileMenu(false);
    showPage(b.dataset.page);
  };
});

async function saveSetup() {
  const gstin = $("sGstin").value.trim().toUpperCase();
  const b = {
    name: $("sName").value.trim(),
    gstin,
    address: $("sAddress").value.trim(),
    state: $("sState").value,
    phone: $("sPhone").value.trim(),
    email: $("sEmail").value.trim(),
    pan: $("sPan").value.trim().toUpperCase(),
    prefix: $("sPrefix").value.trim() || "INV",
    activeTemplate: activeInvoiceTemplate || "T001"
  };

  if (!b.name) return toast("Enter your business / legal name", true);
  if (gstin && !gstValid(gstin)) return toast("Enter a valid GSTIN or leave it blank", true);
  if (gstin && b.state && gstin.slice(0, 2) !== b.state) return toast("GSTIN state code does not match selected state", true);
  if (gstin && !b.state) b.state = gstin.slice(0, 2);
  if (!b.state) return toast("Select your business state", true);

  setBusy("saveSetupBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    business = await DB.saveBusiness(b);
    setSyncState("synced");
    showView("appView");
    refresh();
    toast("Business profile saved to cloud");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not save business profile", true);
  } finally {
    setBusy("saveSetupBtn", false);
  }
}

function refresh() {
  if (!business) return;
  $("businessTop").textContent = business.name;
  $("fyTop").textContent = fy(new Date().toISOString().slice(0, 10)).replace("-", "–");
  fillBusiness();
  renderDashboard();
  renderInvoices();
  renderCustomers();
  renderHsn();
  renderReports();
  renderNotes();
  populateDashFY();
  renderMonthlySummary();
  renderDesignGallery();
}

function fillBusiness() {
  if (!business) return;
  ["Name", "Gstin", "Address", "State", "Phone", "Email", "Pan", "Prefix"].forEach((k) => {
    const id = "b" + k;
    const key = k[0].toLowerCase() + k.slice(1);
    if ($(id)) $(id).value = business[key] || "";
  });
  stateSelect("bState", business.state);
}

async function updateBusiness() {
  const b = {
    ...business,
    name: $("bName").value.trim(),
    gstin: $("bGstin").value.trim().toUpperCase(),
    address: $("bAddress").value.trim(),
    state: $("bState").value,
    phone: $("bPhone").value.trim(),
    email: $("bEmail").value.trim(),
    pan: $("bPan").value.trim().toUpperCase(),
    prefix: $("bPrefix").value.trim() || "INV",
    activeTemplate: activeInvoiceTemplate || "T001"
  };

  if (!b.name || !b.state) return toast("Enter business name and state", true);
  if (b.gstin && !gstValid(b.gstin)) return toast("Enter a valid GSTIN or leave it blank", true);
  if (b.gstin && b.gstin.slice(0, 2) !== b.state) return toast("GSTIN state code does not match selected state", true);

  setBusy("updateBusinessBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    business = await DB.saveBusiness(b);
    setSyncState("synced");
    refresh();
    toast("Business profile updated");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Failed to update business profile", true);
  } finally {
    setBusy("updateBusinessBtn", false);
  }
}

// --- Emergency Session Draft Backup + Partial Auto-Save ---

function draftSessionKey() {
  return currentSession ? `gst_emergency_draft_${currentSession.user.id}` : "gst_emergency_draft";
}

function saveEmergencyDraftSession() {
  if (!invoiceFormActive || !invoiceFormDirty) return;
  try {
    sessionStorage.setItem(
      draftSessionKey(),
      JSON.stringify({
        editingInvoiceId,
        selectedCustomerId,
        number: $("iNumber")?.value || "",
        date: $("iDate")?.value || "",
        pos: $("iPos")?.value || "",
        template: $("iTemplate")?.value || activeInvoiceTemplate,
        reverse: $("iReverse")?.value || "no",
        category: $("iCategory")?.value || "domestic",
        gstin: $("iGstin")?.value || "",
        name: $("iName")?.value || "",
        address: $("iAddress")?.value || "",
        state: $("iState")?.value || "",
        phone: $("iPhone")?.value || "",
        email: $("iEmail")?.value || "",
        sameAsBuyer: !!$("iSameAsBuyer")?.checked,
        trade: $("iTrade")?.value || "",
        consigneeGstin: $("iConsigneeGstin")?.value || "",
        shipAddress: $("iShipAddress")?.value || "",
        shipState: $("iShipState")?.value || "",
        irn: $("iIrn")?.value || "",
        notes: $("iNotes")?.value || "",
        items
      })
    );
  } catch (_) {}
}

function clearEmergencyDraftSession() {
  try {
    sessionStorage.removeItem(draftSessionKey());
  } catch (_) {}
}

function restoreEmergencyDraftPrompt() {
  try {
    const raw = sessionStorage.getItem(draftSessionKey());
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || (!d.name && !(d.items || []).some((it) => it.desc || Number(it.rate) > 0))) {
      clearEmergencyDraftSession();
      return;
    }
    editingInvoiceId = d.editingInvoiceId || null;
    selectedCustomerId = d.selectedCustomerId || null;
    items = Array.isArray(d.items) && d.items.length ? d.items : [newItem()];
    $("invoiceFormTitle").textContent = editingInvoiceId ? "Resume editing invoice" : "Resume unsaved invoice";
    $("iNumber").value = d.number || nextNo(d.date || new Date().toISOString().slice(0, 10));
    $("iDate").value = d.date || new Date().toISOString().slice(0, 10);
    fillInvoiceTemplates(d.template || activeInvoiceTemplate);
    $("iReverse").value = d.reverse || "no";
    $("iCategory").value = d.category || "domestic";
    $("iGstin").value = d.gstin || "";
    $("iName").value = d.name || "";
    $("iAddress").value = d.address || "";
    stateSelect("iState", d.state || "");
    $("iPhone").value = d.phone || "";
    $("iEmail").value = d.email || "";
    $("iTrade").value = d.trade || "";
    $("iConsigneeGstin").value = d.consigneeGstin || "";
    $("iShipAddress").value = d.shipAddress || "";
    stateSelect("iShipState", d.shipState || "");
    stateSelect("iPos", d.pos || business.state);
    $("iSameAsBuyer").checked = !!d.sameAsBuyer;
    toggleSameAsBuyer(true);
    $("iIrn").value = d.irn || "";
    $("iNotes").value = d.notes || "";
    populateCustomerDropdown();
    renderItems();
    invoiceFormDirty = true;
    showPage("invoiceForm");
    toast("Restored your unsaved invoice draft from this tab session");
  } catch (_) {}
}

function hasPartialInvoiceData() {
  const fields = ["iGstin", "iConsigneeGstin", "iName", "iTrade", "iAddress", "iShipAddress", "iPhone", "iEmail", "iIrn", "iNotes"];
  if (fields.some((id) => ($(id)?.value || "").trim() !== "")) return true;
  return items.some((it) => (it.code || "").trim() !== "" || (it.desc || "").trim() !== "" || (it.narr || "").trim() !== "" || Number(it.rate) > 0);
}

async function autoSavePartialDraft() {
  if (!invoiceFormActive || !invoiceFormDirty || !business || autoSavingDraft) return;
  if (!hasPartialInvoiceData()) return;
  const wasEditingId = editingInvoiceId;
  if (wasEditingId) {
    const existing = invoices.find((v) => v.id === wasEditingId);
    if (existing && existing.status === "Issued") return;
  }

  autoSavingDraft = true;
  try {
    const date = $("iDate")?.value || new Date().toISOString().slice(0, 10);
    const name = ($("iName")?.value || "").trim();
    const address = ($("iAddress")?.value || "").trim();
    const shipAddress = ($("iShipAddress")?.value || "").trim() || address;
    const state = $("iState")?.value || "";
    const shipState = $("iShipState")?.value || state;
    const pos = $("iPos")?.value || shipState || business.state || "";
    const gstin = ($("iGstin")?.value || "").trim().toUpperCase();
    const consigneeGstin = ($("iConsigneeGstin")?.value || "").trim().toUpperCase();

    const t = calcInvoice();
    const c = {
      id: selectedCustomerId || DB.safeUuid(),
      name: name || "Untitled Draft",
      gstin,
      consigneeGstin,
      address,
      state,
      shipAddress,
      shipState,
      trade: ($("iTrade")?.value || "").trim(),
      sameAsBuyer: !!$("iSameAsBuyer")?.checked,
      phone: $("iPhone")?.value || "",
      email: $("iEmail")?.value || ""
    };

    const invId = wasEditingId || DB.safeUuid();
    let invNumber = ($("iNumber")?.value || "").trim() || nextNo(date);
    if (!wasEditingId && invoices.some((v) => (v.number || "").toLowerCase() === invNumber.toLowerCase())) {
      invNumber = nextNo(date);
    }

    const inv = {
      id: invId,
      customerId: selectedCustomerId || null,
      number: invNumber,
      date,
      fy: fy(date),
      pos,
      reverse: $("iReverse")?.value === "yes",
      category: $("iCategory")?.value || "domestic",
      template: $("iTemplate")?.value || activeInvoiceTemplate || "T001",
      payments: [],
      paidAmount: 0,
      customer: c,
      items: items.map((it) => {
        const lt = lineTax(it);
        return {
          ...it,
          gstRate: Number(it.gst) || 0,
          cessRate: Number(it.cess) || 0,
          taxable: lt.taxable,
          taxAmount: lt.taxAmount,
          cess: lt.cess
        };
      }),
      ...t,
      irn: $("iIrn")?.value || "",
      notes: $("iNotes")?.value || "",
      status: "Draft"
    };

    await DB.saveInvoice(inv);
    const idx = invoices.findIndex((v) => v.id === invId);
    if (idx >= 0) {
      inv.payments = invoices[idx].payments || [];
      inv.paidAmount = invoices[idx].paidAmount || 0;
      invoices[idx] = inv;
    } else {
      invoices.push(inv);
    }
    if (editingInvoiceId === wasEditingId) {
      editingInvoiceId = invId;
    }
    invoiceFormDirty = false;
    clearEmergencyDraftSession();
    renderDashboard();
    renderInvoices();
    renderReports();
    toast("Partial invoice auto-saved as Draft");
  } catch (err) {
    toast(err.message || "Could not auto-save draft", true);
  } finally {
    autoSavingDraft = false;
  }
}

function showPage(p) {
  if (invoiceFormActive && p !== "invoiceForm") {
    autoSavePartialDraft();
    invoiceFormActive = false;
  }
  document.querySelectorAll(".content > section").forEach((x) => x.classList.add("hidden"));
  const pageEl = $(p + "Page");
  if (pageEl) pageEl.classList.remove("hidden");
  document.querySelectorAll(".nav button").forEach((b) => b.classList.toggle("active", b.dataset.page === p));
  if (p === "invoiceForm") invoiceFormActive = true;
  if (p === "business") fillBusiness();
  if (p === "reports") renderReports();
  if (p === "designs") renderDesignGallery();
  if (p === "invoices") renderInvoices();
  if (p === "dashboard") renderDashboard();
}

// --- Invoice Templates ---

function fillInvoiceTemplates(selected) {
  const el = $("iTemplate");
  if (!el) return;
  el.innerHTML = INVOICE_TEMPLATES.map((t) => `<option value="${t.id}">${t.id} · ${esc(t.name)}</option>`).join("");
  el.value = selected || activeInvoiceTemplate || "T001";
}

async function setInvoiceTemplate(id) {
  if (!INVOICE_TEMPLATES.some((t) => t.id === id)) return;
  activeInvoiceTemplate = id;
  const label = $("activeDesignLabel");
  if (label) label.textContent = `Selected: ${templateById(id).id} · ${templateById(id).name}`;
  renderDesignGallery();
  try {
    if (business?.id) {
      await DB.saveActiveTemplate(business.id, id);
      business.activeTemplate = id;
    }
  } catch (_) {}
}

function designPreviewMarkup(t) {
  const headerStyles = [
    `background:${t.color};height:12px;width:48%;border-radius:2px`,
    `background:${t.color}22;border-left:4px solid ${t.color};height:14px;width:62%;border-radius:2px`,
    `border-bottom:2px solid ${t.color};height:10px;width:54%`,
    `background:${t.color};height:16px;width:100%;border-radius:3px`,
    `background:${t.color};height:18px;width:100%`,
    `border:2px solid ${t.color};height:14px;width:56%;border-radius:2px`,
    `background:${t.color};height:8px;width:42%;border-radius:2px`,
    `background:${t.color}18;border-bottom:2px solid ${t.color};height:16px;width:100%`,
    `border-top:3px double ${t.color};border-bottom:1px solid ${t.color};height:12px;width:100%`,
    `background:#111827;height:12px;width:46%;border-radius:0`
  ];
  const barStyle = headerStyles[(t.variant - 1) % headerStyles.length];
  return `<div class="design-preview" style="--swatch:${t.color};${t.variant === 6 ? `border:2px solid ${t.color};` : ""}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
      <div style="${barStyle}"></div>
      <div style="font-size:8px;font-weight:800;color:${t.color};white-space:nowrap">TAX INVOICE</div>
    </div>
    <div class="line"></div>
    <div class="line short"></div>
    <div class="mini-table" style="border-color:${t.color};${t.variant === 4 || t.variant === 8 ? `background:repeating-linear-gradient(to bottom,${t.color}12 0 9px,#fff 9px 18px);` : ""}"></div>
    <div style="margin-top:auto;height:7px;background:${t.color};opacity:${0.3 + (t.variant % 5) * 0.12};border-radius:2px"></div>
  </div>`;
}

function renderDesignGallery() {
  const root = $("designGallery");
  if (!root) return;
  const q = ($("designSearch")?.value || "").toLowerCase();
  const chosen = activeInvoiceTemplate;
  $("activeDesignLabel").textContent = `Selected: ${templateById(chosen).id} · ${templateById(chosen).name}`;
  const list = INVOICE_TEMPLATES.filter((t) => (t.id + " " + t.name).toLowerCase().includes(q));
  root.innerHTML =
    list
      .map(
        (t) => `<button type="button" class="design-card ${t.id === chosen ? "selected" : ""}" onclick="setInvoiceTemplate('${t.id}')">
          ${designPreviewMarkup(t)}
          <div class="design-meta">
            <b>${t.id} · ${esc(t.name)}</b>
            ${t.id === chosen ? '<span class="pill">Selected</span>' : '<span class="small muted">Use</span>'}
          </div>
        </button>`
      )
      .join("") || '<div class="empty">No matching designs.</div>';
}

// --- Invoice Calculations & Receivable Helpers (Single Canonical Definitions) ---

function nextNo(date) {
  const f = fy(date);
  let seq = invoices.filter((x) => x.fy === f).length + 1;
  let cand = "";
  do {
    cand = `${business.prefix}/${f}/${String(seq).padStart(3, "0")}`;
    seq++;
  } while (invoices.some((x) => (x.number || "").toLowerCase() === cand.toLowerCase()));
  return cand;
}

function amountReceived(x) {
  return round((x.payments || []).reduce((a, p) => a + Number(p.amount || 0), Number(x.paidAmount || 0)));
}

function invoiceCreditTotal(x) {
  return round(
    notes
      .filter((n) => n.invoiceId === x.id && n.type === "Credit" && n.status !== "Cancelled")
      .reduce((a, n) => a + Number(n.total || 0), 0)
  );
}

function invoiceDebitTotal(x) {
  return round(
    notes
      .filter((n) => n.invoiceId === x.id && n.type === "Debit" && n.status !== "Cancelled")
      .reduce((a, n) => a + Number(n.total || 0), 0)
  );
}

function adjustedReceivable(x) {
  return Math.max(0, round(Number(x.total || 0) - invoiceCreditTotal(x) + invoiceDebitTotal(x)));
}

function pendingAmount(x) {
  return Math.max(0, round(adjustedReceivable(x) - amountReceived(x)));
}

function paymentStatus(x) {
  if (x.status === "Cancelled") return "Cancelled";
  if (x.status === "Draft") return "Draft";
  const due = adjustedReceivable(x);
  const paid = amountReceived(x);
  if (paid >= due - 0.005) return "Paid";
  return paid > 0 ? "Part-paid" : "Unpaid";
}

function itemGstRate(it) {
  if (Number.isFinite(Number(it.gstRate))) return Number(it.gstRate);
  if (it.taxAmount !== undefined) return Number(it.gst) || 0;
  const taxable = Number(it.taxable) || 0;
  const legacyTax = Number(it.gst) || 0;
  return taxable > 0 ? round((legacyTax / taxable) * 100) : Number(it.gst) || 0;
}

function itemGstAmount(it) {
  return it.taxAmount !== undefined ? Number(it.taxAmount) || 0 : Number(it.gst) || 0;
}

function itemCessRate(it) {
  if (Number.isFinite(Number(it.cessRate))) return Number(it.cessRate);
  const taxable = Number(it.taxable) || 0;
  const cessAmt = Number(it.cess) || 0;
  return taxable > 0 ? round((cessAmt / taxable) * 100) : 0;
}

// --- Dashboard & Summaries ---

function renderDashboard() {
  const active = invoices.filter((x) => x.status === "Issued");
  const gross = active.reduce((a, x) => a + Number(x.taxable || 0), 0);
  const grossTotal = active.reduce((a, x) => a + Number(x.total || 0), 0);
  const creditNotes = notes.filter((n) => n.type === "Credit" && n.status !== "Cancelled");
  const debitNotes = notes.filter((n) => n.type === "Debit" && n.status !== "Cancelled");
  const credit = creditNotes.reduce((a, n) => a + Number(n.taxable || 0), 0);
  const debit = debitNotes.reduce((a, n) => a + Number(n.taxable || 0), 0);
  const netSales = gross - credit + debit;
  const tax = active.reduce((a, x) => a + Number(x.cgst || 0) + Number(x.sgst || 0) + Number(x.igst || 0) + Number(x.cess || 0), 0);
  const received = active.reduce((a, x) => a + amountReceived(x), 0);
  const pending = active.reduce((a, x) => a + pendingAmount(x), 0);
  const netGST =
    tax -
    creditNotes.reduce((a, n) => a + Number(n.cgst || 0) + Number(n.sgst || 0) + Number(n.igst || 0) + Number(n.cess || 0), 0) +
    debitNotes.reduce((a, n) => a + Number(n.cgst || 0) + Number(n.sgst || 0) + Number(n.igst || 0) + Number(n.cess || 0), 0);

  $("mInvoices").textContent = active.length;
  $("mSales").textContent = fmt(netSales);
  $("mTax").textContent = fmt(netGST);
  $("mCustomers").textContent = customers.length;
  $("mReceived").textContent = fmt(received);
  $("mPending").textContent = fmt(pending);

  $("salesAdjustments").innerHTML = `
    <div><div class="metric-label">Gross taxable sales</div><div class="metric">${fmt(gross)}</div></div>
    <div><div class="metric-label">Credit notes (taxable)</div><div class="metric">${fmt(credit)}</div></div>
    <div><div class="metric-label">Debit notes (taxable)</div><div class="metric">${fmt(debit)}</div></div>
    <div><div class="metric-label">Net invoice value incl. tax</div><div class="metric">${fmt(
      grossTotal - creditNotes.reduce((a, n) => a + Number(n.total || 0), 0) + debitNotes.reduce((a, n) => a + Number(n.total || 0), 0)
    )}</div></div>`;

  const counts = { Paid: 0, "Part-paid": 0, Unpaid: 0 };
  const adjustedTotal = active.reduce((a, x) => a + adjustedReceivable(x), 0);
  const collectedPct = adjustedTotal ? (received / adjustedTotal) * 100 : 0;
  const outstandingPct = adjustedTotal ? (pending / adjustedTotal) * 100 : 0;
  active.forEach((x) => {
    const ps = paymentStatus(x);
    if (counts[ps] !== undefined) counts[ps]++;
  });

  $("paymentSummary").innerHTML = `<div class="formgrid four">
    <div><div class="metric-label">Paid invoices</div><div class="metric">${counts.Paid}</div></div>
    <div><div class="metric-label">Part-paid invoices</div><div class="metric">${counts["Part-paid"]}</div></div>
    <div><div class="metric-label">Unpaid invoices</div><div class="metric">${counts.Unpaid}</div></div>
    <div><div class="metric-label">Total outstanding</div><div class="metric">${fmt(pending)}</div></div>
    <div><div class="metric-label">Collection percentage</div><div class="metric">${collectedPct.toFixed(2)}%</div></div>
    <div><div class="metric-label">Outstanding percentage</div><div class="metric">${outstandingPct.toFixed(2)}%</div></div>
  </div>`;

  const recent = [...invoices].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 6);
  $("recentTable").innerHTML = tableInvoices(recent);
  renderMonthlySummary();
}

function tableInvoices(arr) {
  if (!arr.length) return '<div class="empty">No invoices yet. Create your first invoice.</div>';
  return `<div class="tablewrap"><table>
    <thead>
      <tr>
        <th>Invoice no.</th>
        <th>Date</th>
        <th>Customer</th>
        <th>Place of supply</th>
        <th class="right">Total</th>
        <th class="right">Received</th>
        <th class="right">Pending</th>
        <th>Payment status</th>
        <th>Invoice status</th>
        <th>Actions</th>
      </tr>
    </thead>
    <tbody>
      ${arr
        .map((x) => {
          const ps = paymentStatus(x);
          const pCls = ps === "Paid" ? "" : ps === "Part-paid" ? "partial" : "unpaid";
          const sCls = x.status === "Draft" ? "pending" : x.status === "Cancelled" ? "cancelled" : "";
          return `<tr>
            <td><b>${esc(x.number)}</b></td>
            <td>${esc(x.date)}</td>
            <td>${esc(x.customer?.name || "—")}</td>
            <td>${esc(stateName(x.pos))}</td>
            <td class="right">${fmt(x.total)}</td>
            <td class="right">${fmt(amountReceived(x))}</td>
            <td class="right">${fmt(pendingAmount(x))}</td>
            <td><span class="payment-pill ${pCls}">${ps}</span></td>
            <td><span class="pill ${sCls}">${esc(x.status)}</span></td>
            <td>
              <button type="button" class="linkbtn" onclick="viewInvoice('${x.id}')">View</button>
              ${x.status !== "Cancelled" ? ` · <button type="button" class="linkbtn" onclick="editInvoice('${x.id}')">Alter</button>` : ""}
              ${x.status === "Issued" && pendingAmount(x) > 0.005 ? ` · <button type="button" class="linkbtn" onclick="recordPayment('${x.id}')">Pay</button>` : ""}
              ${x.status === "Issued" ? ` · <button type="button" class="linkbtn danger" onclick="cancelInvoice('${x.id}')">Cancel</button>` : ""}
              ${x.status === "Draft" ? ` · <button type="button" class="linkbtn danger" onclick="deleteDraftInvoice('${x.id}')">Delete</button>` : ""}
            </td>
          </tr>`;
        })
        .join("")}
    </tbody>
  </table></div>`;
}

function renderInvoices() {
  if (!$("invoiceTable")) return;
  const q = ($("invoiceSearch")?.value || "").toLowerCase();
  const s = $("invoiceStatus")?.value || "";
  const psFilter = $("invoicePayStatus")?.value || "";
  const sortMode = $("invoiceSort")?.value || "date_desc";

  let arr = invoices.filter((x) => {
    const matchStatus = !s || x.status === s;
    const matchPay = !psFilter || paymentStatus(x) === psFilter;
    const text = `${x.number} ${x.customer?.name || ""} ${x.customer?.gstin || ""}`.toLowerCase();
    return matchStatus && matchPay && text.includes(q);
  });

  arr = [...arr].sort((a, b) => {
    if (sortMode === "date_asc") return String(a.date).localeCompare(String(b.date));
    if (sortMode === "total_desc") return Number(b.total || 0) - Number(a.total || 0);
    if (sortMode === "total_asc") return Number(a.total || 0) - Number(b.total || 0);
    return String(b.date).localeCompare(String(a.date));
  });

  $("invoiceTable").innerHTML = tableInvoices(arr);
}

function populateDashFY() {
  if (!$("dashFY")) return;
  const years = [...new Set([...invoices.map((x) => x.fy), ...notes.map((x) => x.fy), fy(new Date().toISOString().slice(0, 10))])].sort().reverse();
  const old = $("dashFY").value;
  $("dashFY").innerHTML = years.map((y) => `<option value="${y}">${y.replace("-", "–")}</option>`).join("");
  if (years.includes(old)) $("dashFY").value = old;
}

function renderMonthlySummary() {
  if (!$("monthlySummary")) return;
  const year = $("dashFY")?.value || fy(new Date().toISOString().slice(0, 10));
  const rows = [];
  for (let m = 0; m < 12; m++) {
    const start = new Date(Number(year.slice(0, 4)), 3 + m, 1);
    const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`;
    const label = start.toLocaleString("en-IN", { month: "short", year: "numeric" });
    const a = { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
    invoices
      .filter((x) => x.date.slice(0, 7) === key && x.status === "Issued")
      .forEach((x) => {
        ["taxable", "cgst", "sgst", "igst", "total"].forEach((k) => {
          a[k] += Number(x[k] || 0);
        });
      });
    notes
      .filter((n) => n.date.slice(0, 7) === key && n.status !== "Cancelled")
      .forEach((n) => {
        const sign = n.type === "Credit" ? -1 : 1;
        ["taxable", "cgst", "sgst", "igst", "total"].forEach((k) => {
          a[k] += sign * Number(n[k] || 0);
        });
      });
    if (Object.values(a).some((v) => v !== 0)) rows.push({ label, ...a });
  }
  $("monthlySummary").innerHTML = rows.length
    ? `<div class="tablewrap"><table>
        <thead><tr><th>Month</th><th class="right">Taxable value</th><th class="right">CGST</th><th class="right">SGST</th><th class="right">IGST</th><th class="right">Net total</th></tr></thead>
        <tbody>${rows
          .map(
            (r) =>
              `<tr><td><b>${esc(r.label)}</b></td><td class="right">${fmt(r.taxable)}</td><td class="right">${fmt(r.cgst)}</td><td class="right">${fmt(r.sgst)}</td><td class="right">${fmt(r.igst)}</td><td class="right"><b>${fmt(r.total)}</b></td></tr>`
          )
          .join("")}</tbody>
      </table></div>`
    : '<div class="empty">No sales or notes recorded for this financial year.</div>';
}

function renderReports() {
  if (!$("reportSummary")) return;
  const activeOrDraft = invoices.filter((x) => x.status !== "Cancelled");
  const total = activeOrDraft.reduce((a, x) => a + Number(x.total || 0), 0);
  const tax = activeOrDraft.reduce((a, x) => a + Number(x.cgst || 0) + Number(x.sgst || 0) + Number(x.igst || 0) + Number(x.cess || 0), 0);
  const received = activeOrDraft.reduce((a, x) => a + amountReceived(x), 0);
  const pending = activeOrDraft.reduce((a, x) => a + pendingAmount(x), 0);
  $("reportSummary").innerHTML = `
    <div class="totalrow"><span>Total invoice records</span><b>${invoices.length}</b></div>
    <div class="totalrow"><span>Gross invoice value (excl. cancelled)</span><b>${fmt(total)}</b></div>
    <div class="totalrow"><span>Total GST + Cess</span><b>${fmt(tax)}</b></div>
    <div class="totalrow"><span>Payment received</span><b>${fmt(received)}</b></div>
    <div class="totalrow"><span>Outstanding balance (after notes)</span><b>${fmt(pending)}</b></div>`;
}

// --- Customers CRUD ---

function renderCustomers() {
  if (!$("customerTable")) return;
  const q = ($("customerSearch")?.value || "").toLowerCase();
  const arr = customers.filter((c) => `${c.name} ${c.gstin} ${c.address}`.toLowerCase().includes(q));
  $("customerTable").innerHTML = arr.length
    ? `<div class="tablewrap"><table>
        <thead><tr><th>Name</th><th>GSTIN</th><th>State</th><th>Address</th><th>Phone / Email</th><th></th></tr></thead>
        <tbody>${arr
          .map(
            (c) => `<tr>
              <td><b>${esc(c.name)}</b></td>
              <td>${esc(c.gstin || "Unregistered")}</td>
              <td>${esc(stateName(c.state))}</td>
              <td>${esc(c.address)}</td>
              <td class="small muted">${esc([c.phone, c.email].filter(Boolean).join(" · ") || "—")}</td>
              <td><button type="button" class="linkbtn" onclick="editCustomer('${c.id}')">Edit</button> · <button type="button" class="linkbtn danger" onclick="deleteCustomer('${c.id}')">Delete</button></td>
            </tr>`
          )
          .join("")}</tbody>
      </table></div>`
    : '<div class="empty">No customers found.</div>';
}

function customerModal(c = {}) {
  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal">
    <div class="modalhead"><h2>${c.id ? "Edit" : "Add"} customer</h2><button type="button" class="close" onclick="closeModal()">✕</button></div>
    <div class="formgrid two">
      <div><label for="cName">Name *</label><input id="cName" value="${esc(c.name || "")}"></div>
      <div><label for="cGstin">GSTIN</label><input id="cGstin" maxlength="15" value="${esc(c.gstin || "")}"></div>
      <div><label for="cAddress">Address *</label><input id="cAddress" value="${esc(c.address || "")}"></div>
      <div><label for="cState">State *</label><select id="cState"></select></div>
      <div><label for="cPhone">Phone</label><input id="cPhone" value="${esc(c.phone || "")}"></div>
      <div><label for="cEmail">Email</label><input id="cEmail" type="email" value="${esc(c.email || "")}"></div>
    </div>
    <div style="margin-top:18px"><button id="saveCustBtn" type="button" class="primary" onclick="saveCustomer('${c.id || ""}')">Save customer</button></div>
  </div></div>`;
  stateSelect("cState", c.state || "");
}

function editCustomer(id) {
  const c = customers.find((x) => x.id === id);
  if (c) customerModal(c);
}

async function saveCustomer(id) {
  const c = {
    id: id || DB.safeUuid(),
    name: $("cName").value.trim(),
    gstin: $("cGstin").value.trim().toUpperCase(),
    address: $("cAddress").value.trim(),
    state: $("cState").value,
    phone: $("cPhone").value.trim(),
    email: $("cEmail").value.trim()
  };
  if (!c.name || !c.address || !c.state) return toast("Complete required customer fields", true);
  if (c.gstin && (!gstValid(c.gstin) || c.gstin.slice(0, 2) !== c.state)) return toast("Invalid GSTIN format or state mismatch", true);

  setBusy("saveCustBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    const existing = customers.find((x) => x.id === id) || {};
    const saved = await DB.saveCustomer({ ...existing, ...c });
    const i = customers.findIndex((x) => x.id === saved.id);
    if (i >= 0) customers[i] = saved;
    else customers.push(saved);
    setSyncState("synced");
    closeModal();
    renderCustomers();
    renderDashboard();
    toast(i >= 0 ? "Customer updated" : "Customer saved");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not save customer", true);
  } finally {
    setBusy("saveCustBtn", false);
  }
}

async function deleteCustomer(id) {
  if (!confirm("Delete this saved customer? Existing invoices will remain unchanged.")) return;
  setSyncState("syncing");
  try {
    await DB.deleteCustomer(id);
    customers = customers.filter((c) => c.id !== id);
    setSyncState("synced");
    renderCustomers();
    renderDashboard();
    toast("Customer deleted");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Failed to delete customer", true);
  }
}

// --- HSN / SAC CRUD ---

function renderHsn() {
  if (!$("hsnTable")) return;
  const q = ($("hsnSearch")?.value || "").toLowerCase();
  const arr = hsn.filter((c) => `${c.code} ${c.desc}`.toLowerCase().includes(q));
  $("hsnTable").innerHTML = arr.length
    ? `<div class="tablewrap"><table>
        <thead><tr><th>HSN/SAC</th><th>Description</th><th>GST rate</th><th>Cess rate</th><th></th></tr></thead>
        <tbody>${arr
          .map(
            (c) => `<tr>
              <td><b>${esc(c.code)}</b></td>
              <td>${esc(c.desc)}</td>
              <td>${c.gst}%</td>
              <td>${c.cess || 0}%</td>
              <td><button type="button" class="linkbtn" onclick="editHsn('${c.id}')">Edit</button> · <button type="button" class="linkbtn danger" onclick="deleteHsn('${c.id}')">Delete</button></td>
            </tr>`
          )
          .join("")}</tbody>
      </table></div>`
    : '<div class="empty">No HSN/SAC codes saved. Add frequently used codes.</div>';
}

function hsnModal(c = {}) {
  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal">
    <div class="modalhead"><h2>${c.id ? "Edit" : "Add"} HSN/SAC code</h2><button type="button" class="close" onclick="closeModal()">✕</button></div>
    <div class="formgrid two">
      <div><label for="hCode">HSN/SAC code *</label><input id="hCode" value="${esc(c.code || "")}"></div>
      <div><label for="hDesc">Description *</label><input id="hDesc" value="${esc(c.desc || "")}"></div>
      <div><label for="hGst">GST rate (%) *</label><select id="hGst">${[0, 5, 12, 18, 28].map((v) => `<option ${Number(c.gst) === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div><label for="hCess">Cess rate (%)</label><input id="hCess" type="number" min="0" step=".01" value="${c.cess || 0}"></div>
    </div>
    <div style="margin-top:18px"><button id="saveHsnBtn" type="button" class="primary" onclick="saveHsn('${c.id || ""}')">Save code</button></div>
  </div></div>`;
}

function editHsn(id) {
  const c = hsn.find((x) => x.id === id);
  if (c) hsnModal(c);
}

async function saveHsn(id) {
  const c = {
    id: id || DB.safeUuid(),
    code: $("hCode").value.trim(),
    desc: $("hDesc").value.trim(),
    gst: Number($("hGst").value),
    cess: Number($("hCess").value || 0)
  };
  if (!c.code || !c.desc || c.cess < 0) return toast("Enter a valid code, description and cess", true);

  setBusy("saveHsnBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    const saved = await DB.saveHsn(c);
    const i = hsn.findIndex((x) => x.id === saved.id);
    if (i >= 0) hsn[i] = saved;
    else hsn.push(saved);
    setSyncState("synced");
    closeModal();
    renderHsn();
    toast("HSN/SAC saved");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not save HSN/SAC code", true);
  } finally {
    setBusy("saveHsnBtn", false);
  }
}

async function deleteHsn(id) {
  if (!confirm("Delete this HSN/SAC code?")) return;
  setSyncState("syncing");
  try {
    await DB.deleteHsn(id);
    hsn = hsn.filter((c) => c.id !== id);
    setSyncState("synced");
    renderHsn();
    toast("HSN/SAC deleted");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Failed to delete HSN/SAC code", true);
  }
}

function closeModal() {
  $("modalRoot").innerHTML = "";
}

// --- Invoice Creation / Editing ---

function toggleSameAsBuyer(skipSync = false) {
  const same = !!$("iSameAsBuyer")?.checked;
  ["iTrade", "iConsigneeGstin", "iShipAddress", "iShipState"].forEach((id) => {
    if ($(id)) $(id).disabled = same;
  });
  if (same && !skipSync) syncConsigneeFromBuyer();
}

function syncConsigneeFromBuyer() {
  if (!$("iSameAsBuyer")?.checked) return;
  $("iTrade").value = $("iName").value;
  $("iConsigneeGstin").value = $("iGstin").value;
  $("iShipAddress").value = $("iAddress").value;
  $("iShipState").value = $("iState").value;
  if ($("iState").value) {
    $("iPos").value = $("iState").value;
    renderTotals();
  }
}

function populateCustomerDropdown(selectedId = "") {
  const el = $("iCustomer");
  if (!el) return;
  el.innerHTML =
    '<option value="">New customer / manual entry</option>' +
    customers.map((c) => `<option value="${c.id}">${esc(c.name)}${c.gstin ? " · " + esc(c.gstin) : ""}</option>`).join("");
  if (selectedId) el.value = selectedId;
}

function newInvoice() {
  editingInvoiceId = null;
  selectedCustomerId = null;
  invoiceFormDirty = false;
  invoiceNoManual = false;
  items = [newItem()];
  $("invoiceFormTitle").textContent = "Create invoice";
  const today = new Date().toISOString().slice(0, 10);
  $("iDate").value = today;
  $("iDate").onchange = () => {
    if (!invoiceNoManual) $("iNumber").value = nextNo($("iDate").value);
  };
  $("iNumber").value = nextNo(today);
  fillInvoiceTemplates(activeInvoiceTemplate);
  $("iReverse").value = "no";
  $("iCategory").value = "domestic";
  $("iGstin").value = $("iConsigneeGstin").value = $("iName").value = $("iTrade").value = $("iAddress").value = $("iShipAddress").value = $("iPhone").value = $("iEmail").value = $("iIrn").value = $("iNotes").value = "";
  $("iSameAsBuyer").checked = false;
  toggleSameAsBuyer(true);
  stateSelect("iState", "");
  stateSelect("iShipState", "");
  stateSelect("iPos", business.state);
  populateCustomerDropdown();
  renderItems();
  showPage("invoiceForm");
}

function newItem() {
  return { id: DB.safeUuid(), code: "", desc: "", narr: "", qty: 1, unit: "NOS", rate: 0, discount: 0, gst: 18, cess: 0 };
}

function selectCustomer() {
  const id = $("iCustomer").value;
  selectedCustomerId = id || null;
  const c = customers.find((x) => x.id === id);
  if (!c) return;
  $("iGstin").value = c.gstin || "";
  $("iName").value = c.name || "";
  $("iAddress").value = c.address || "";
  $("iState").value = c.state || "";
  $("iPhone").value = c.phone || "";
  $("iEmail").value = c.email || "";

  if ($("iSameAsBuyer")?.checked) {
    syncConsigneeFromBuyer();
  } else {
    $("iConsigneeGstin").value = c.consigneeGstin || c.gstin || "";
    $("iTrade").value = c.trade || c.name || "";
    $("iShipAddress").value = c.shipAddress || c.address || "";
    $("iShipState").value = c.shipState || c.state || "";
    $("iPos").value = c.shipState || c.state || business.state;
    renderTotals();
  }
}

function lookupGSTIN() {
  const g = $("iGstin").value.trim().toUpperCase();
  $("iGstin").value = g;
  if (!gstValid(g)) return toast("GSTIN format or state code is invalid", true);
  const saved = customers.find((c) => (c.gstin || "").toUpperCase() === g);
  if (saved) {
    $("iCustomer").value = saved.id;
    selectCustomer();
    return toast("Recipient details loaded from saved customer records");
  }
  const st = STATES.find((x) => x[0] === g.slice(0, 2));
  if (st) {
    $("iState").value = st[0];
    if ($("iSameAsBuyer")?.checked) syncConsigneeFromBuyer();
  }
  toast("GSTIN format is valid. No saved match found; live GSTN lookup is not connected.");
}

function addItem() {
  items.push(newItem());
  renderItems();
}

function populateHsnDatalist() {
  const dl = $("hsnOptions");
  if (dl) dl.innerHTML = hsn.map((h) => `<option value="${esc(h.code)}">${esc(h.desc)} (${h.gst}% GST)</option>`).join("");
}

function renderItems() {
  populateHsnDatalist();
  $("itemRows").innerHTML = items
    .map(
      (it, i) => `<tr>
      <td><input id="itemCode${i}" class="hsn-select" list="hsnOptions" aria-label="Enter or select HSN/SAC code" value="${esc(it.code)}" oninput="onHsnInput(${i},this.value)" onchange="onHsnChange(${i},this.value)" placeholder="Type or select code"></td>
      <td><input id="itemDesc${i}" class="desc" value="${esc(it.desc)}" oninput="itemField(${i},'desc',this.value)" onchange="saveItemToHsn(items[${i}])" placeholder="Description"><input class="narr" style="margin-top:5px" value="${esc(it.narr)}" oninput="itemField(${i},'narr',this.value)" placeholder="Optional narration"></td>
      <td><input type="number" min="0" step=".001" value="${it.qty}" oninput="itemField(${i},'qty',this.value)"></td>
      <td><select onchange="itemField(${i},'unit',this.value)">${["NOS", "PCS", "KGS", "GMS", "LTR", "MLT", "MTR", "SQM", "CBM", "BOX", "DOZ", "SET", "UNT", "OTH"]
        .map((u) => `<option value="${u}" ${it.unit === u ? "selected" : ""}>${u}</option>`)
        .join("")}</select></td>
      <td><input type="number" min="0" step=".01" value="${it.rate}" oninput="itemField(${i},'rate',this.value)"></td>
      <td><input type="number" min="0" step=".01" value="${it.discount}" oninput="itemField(${i},'discount',this.value)"></td>
      <td>
        <select id="itemGst${i}" onchange="itemField(${i},'gst',this.value);saveItemToHsn(items[${i}])">${[0, 5, 12, 18, 28]
          .map((v) => `<option value="${v}" ${Number(it.gst) === v ? "selected" : ""}>${v}%</option>`)
          .join("")}</select>
        <input id="itemCess${i}" type="number" title="Cess rate %" style="margin-top:5px" min="0" step=".01" value="${it.cessRate ?? it.cess ?? 0}" onchange="itemField(${i},'cess',this.value);saveItemToHsn(items[${i}])" placeholder="Cess %">
      </td>
      <td id="line${i}" class="right">${fmt(lineTax(it).taxable)}</td>
      <td><button type="button" class="linkbtn danger" onclick="removeItem(${i})">×</button></td>
    </tr>`
    )
    .join("");
  renderTotals();
}

function applyHsnMatch(i, code) {
  const trimmed = String(code || "").trim().toLowerCase();
  if (!trimmed) return false;
  const h = hsn.find((x) => String(x.code || "").trim().toLowerCase() === trimmed);
  if (!h) return false;
  items[i].code = h.code;
  items[i].desc = h.desc;
  items[i].gst = Number(h.gst) || 0;
  items[i].cess = Number(h.cess) || 0;
  items[i].cessRate = Number(h.cess) || 0;
  if ($("itemDesc" + i)) $("itemDesc" + i).value = h.desc;
  if ($("itemGst" + i)) $("itemGst" + i).value = String(items[i].gst);
  if ($("itemCess" + i)) $("itemCess" + i).value = items[i].cess;
  renderTotals();
  const cell = $("line" + i);
  if (cell) cell.textContent = fmt(lineTax(items[i]).taxable);
  return true;
}

function onHsnInput(i, code) {
  items[i].code = code;
  invoiceFormDirty = true;
  applyHsnMatch(i, code);
}

function onHsnChange(i, code) {
  items[i].code = code;
  invoiceFormDirty = true;
  if (!applyHsnMatch(i, code)) saveItemToHsn(items[i]);
  populateHsnDatalist();
}

function itemField(i, k, v) {
  const numVal = ["qty", "rate", "discount", "gst", "cess"].includes(k) ? Number(v) : v;
  items[i][k] = numVal;
  if (k === "cess") items[i].cessRate = numVal;
  invoiceFormDirty = true;
  renderTotals();
  const cell = $("line" + i);
  if (cell) cell.textContent = fmt(lineTax(items[i]).taxable);
}

async function saveItemToHsn(it) {
  const code = String(it.code || "").trim();
  const desc = String(it.desc || "").trim();
  if (!code || !desc) return;
  const existing = hsn.find((h) => String(h.code).trim().toLowerCase() === code.toLowerCase());
  const rec = {
    id: existing ? existing.id : DB.safeUuid(),
    code,
    desc,
    gst: Number(it.gst) || 0,
    cess: Number(it.cessRate ?? it.cess) || 0
  };
  try {
    const saved = await DB.saveHsn(rec);
    const idx = hsn.findIndex((h) => h.id === saved.id);
    if (idx >= 0) hsn[idx] = saved;
    else hsn.push(saved);
    populateHsnDatalist();
    renderHsn();
  } catch (_) {}
}

function removeItem(i) {
  if (items.length === 1) return toast("An invoice needs at least one item", true);
  items.splice(i, 1);
  invoiceFormDirty = true;
  renderItems();
}

function lineTax(it) {
  const gross = Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.rate) || 0);
  const taxable = Math.max(0, gross - (Number(it.discount) || 0));
  const gstPct = Number(it.gstRate !== undefined ? it.gstRate : it.gst) || 0;
  const cessPct = Number(it.cessRate !== undefined ? it.cessRate : it.cess) || 0;
  return {
    taxable: round(taxable),
    taxAmount: round((taxable * gstPct) / 100),
    cess: round((taxable * cessPct) / 100)
  };
}

function calcInvoice() {
  const pos = $("iPos").value;
  const cat = $("iCategory").value;
  const local = pos === business.state;
  const base = { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 };
  items.forEach((it) => {
    const t = lineTax(it);
    base.taxable += t.taxable;
    base.cess += t.cess;
    if (cat === "domestic") {
      if (local) {
        const half = round(t.taxAmount / 2);
        base.cgst += half;
        base.sgst += t.taxAmount - half;
      } else {
        base.igst += t.taxAmount;
      }
    }
  });
  Object.keys(base).forEach((k) => {
    base[k] = round(base[k]);
  });
  base.total = round(base.taxable + base.cgst + base.sgst + base.igst + base.cess);
  return base;
}

function renderTotals() {
  const t = calcInvoice();
  $("invoiceTotals").innerHTML = `
    <div class="totalrow"><span>Taxable value</span><b>${fmt(t.taxable)}</b></div>
    <div class="totalrow"><span>CGST</span><b>${fmt(t.cgst)}</b></div>
    <div class="totalrow"><span>SGST</span><b>${fmt(t.sgst)}</b></div>
    <div class="totalrow"><span>IGST</span><b>${fmt(t.igst)}</b></div>
    <div class="totalrow"><span>Cess</span><b>${fmt(t.cess)}</b></div>
    <div class="totalrow grand"><span>Grand total</span><span>${fmt(t.total)}</span></div>`;
}

function editInvoice(id) {
  const x = invoices.find((v) => v.id === id);
  if (!x || x.status === "Cancelled") return toast("This invoice cannot be edited", true);
  editingInvoiceId = id;
  selectedCustomerId = x.customerId || null;
  invoiceFormDirty = false;
  invoiceNoManual = true;
  items = (x.items || []).map((it) => ({
    ...it,
    gst: itemGstRate(it),
    cess: itemCessRate(it),
    cessRate: itemCessRate(it)
  }));
  if (!items.length) items = [newItem()];
  $("invoiceFormTitle").textContent = "Edit invoice · " + x.number;
  $("iNumber").value = x.number;
  $("iDate").value = x.date;
  $("iDate").onchange = () => {};
  fillInvoiceTemplates(x.template || activeInvoiceTemplate);
  $("iReverse").value = x.reverse ? "yes" : "no";
  $("iCategory").value = x.category || "domestic";
  $("iGstin").value = x.customer?.gstin || "";
  $("iName").value = x.customer?.name || "";
  $("iTrade").value = x.customer?.trade || "";
  $("iAddress").value = x.customer?.address || "";
  $("iShipAddress").value = x.customer?.shipAddress || x.customer?.address || "";
  stateSelect("iState", x.customer?.state || x.pos);
  stateSelect("iShipState", x.customer?.shipState || x.pos);
  stateSelect("iPos", x.pos);
  $("iConsigneeGstin").value = x.customer?.consigneeGstin || "";
  $("iSameAsBuyer").checked = !!x.customer?.sameAsBuyer;
  // Pass skipSync=true so saved Place of Supply is NOT overwritten!
  toggleSameAsBuyer(true);
  $("iPhone").value = x.customer?.phone || "";
  $("iEmail").value = x.customer?.email || "";
  $("iIrn").value = x.irn || "";
  $("iNotes").value = x.notes || "";
  populateCustomerDropdown(selectedCustomerId || "");
  renderItems();
  showPage("invoiceForm");
}

async function saveInvoice(draft) {
  const invNumber = $("iNumber").value.trim();
  if (!invNumber) return toast("Enter an invoice number", true);
  if (invoices.some((v) => v.id !== editingInvoiceId && (v.number || "").trim().toLowerCase() === invNumber.toLowerCase())) {
    return toast("This invoice number already exists. Please enter a unique number.", true);
  }

  const name = $("iName").value.trim();
  const address = $("iAddress").value.trim();
  const shipAddress = $("iShipAddress").value.trim() || address;
  const state = $("iState").value;
  const shipState = $("iShipState").value;
  const pos = $("iPos").value || shipState;
  const date = $("iDate").value;
  const gstin = $("iGstin").value.trim().toUpperCase();
  const consigneeGstin = $("iConsigneeGstin").value.trim().toUpperCase();

  if (!name || !address || !state || !shipState || !pos || !date) {
    return toast("Complete buyer, billing address, shipping state, place of supply, and date", true);
  }
  if (gstin && (!gstValid(gstin) || gstin.slice(0, 2) !== state)) return toast("Buyer GSTIN format/state mismatch", true);
  if (consigneeGstin && (!gstValid(consigneeGstin) || consigneeGstin.slice(0, 2) !== shipState)) {
    return toast("Consignee GSTIN format/state mismatch", true);
  }
  if (items.some((it) => !it.desc || it.qty <= 0 || it.rate < 0 || it.discount < 0 || it.discount > it.qty * it.rate)) {
    return toast("Check item descriptions, quantities, rates and discounts", true);
  }
  if (!items.length) return toast("Add at least one line item", true);

  const btnId = draft ? "saveDraftBtn" : "saveIssueBtn";
  setBusy(btnId, true, draft ? "Saving draft..." : "Issuing...");
  setSyncState("syncing");

  try {
    // Upsert customer cleanly into cloud customers table without overwriting a different customer
    const custMatch =
      customers.find((x) => cGstinMatch(x, gstin)) ||
      customers.find((x) => x.name.toLowerCase() === name.toLowerCase() && x.state === state);
    const custPayload = {
      id: custMatch ? custMatch.id : DB.safeUuid(),
      name,
      gstin,
      consigneeGstin,
      address,
      state,
      shipAddress,
      shipState,
      trade: $("iTrade").value.trim(),
      sameAsBuyer: !!$("iSameAsBuyer")?.checked,
      phone: $("iPhone").value.trim(),
      email: $("iEmail").value.trim()
    };
    const savedCust = await DB.saveCustomer(custPayload);
    const cIdx = customers.findIndex((x) => x.id === savedCust.id);
    if (cIdx >= 0) customers[cIdx] = savedCust;
    else customers.push(savedCust);

    const t = calcInvoice();
    const existing = editingInvoiceId ? invoices.find((v) => v.id === editingInvoiceId) : null;
    const invId = editingInvoiceId || DB.safeUuid();
    const inv = {
      id: invId,
      customerId: savedCust.id,
      number: invNumber,
      date,
      fy: fy(date),
      pos,
      reverse: $("iReverse").value === "yes",
      category: $("iCategory").value,
      template: $("iTemplate")?.value || activeInvoiceTemplate || "T001",
      payments: existing ? existing.payments || [] : [],
      paidAmount: existing ? existing.paidAmount || 0 : 0,
      customer: { ...custPayload, id: savedCust.id },
      items: items.map((it) => {
        const lt = lineTax(it);
        const gRate = Number(it.gst) || 0;
        const cRate = Number(it.cessRate ?? it.cess) || 0;
        return {
          ...it,
          gstRate: gRate,
          cessRate: cRate,
          taxable: lt.taxable,
          taxAmount: lt.taxAmount,
          cess: lt.cess
        };
      }),
      ...t,
      irn: $("iIrn").value.trim(),
      notes: $("iNotes").value.trim(),
      status: draft ? "Draft" : "Issued"
    };

    await DB.saveInvoice(inv);
    if (editingInvoiceId) {
      const idx = invoices.findIndex((v) => v.id === editingInvoiceId);
      if (idx >= 0) invoices[idx] = inv;
      else invoices.push(inv);
      notes.forEach((n) => {
        if (n.invoiceId === editingInvoiceId && n.invoiceNumber !== invNumber) {
          n.invoiceNumber = invNumber;
        }
      });
      editingInvoiceId = null;
    } else {
      invoices.push(inv);
    }

    invoiceFormDirty = false;
    invoiceFormActive = false;
    clearEmergencyDraftSession();
    setSyncState("synced");
    refresh();
    showPage("invoices");
    toast(draft ? "Draft saved to cloud" : "Invoice saved & issued");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not save invoice", true);
  } finally {
    setBusy(btnId, false);
  }
}

function cGstinMatch(x, gstin) {
  return Boolean(gstin && x.gstin && x.gstin.toUpperCase() === gstin.toUpperCase());
}

// --- Invoice Preview & Print ---

function amountWords(num) {
  let n = Math.round(Number(num) || 0);
  if (n === 0) return "Zero Only";
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  function under(x) {
    if (x < 20) return a[x];
    if (x < 100) return b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : "");
    if (x < 1000) return a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + under(x % 100) : "");
    return "";
  }
  const out = [];
  for (const [v, label] of [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"], [1, ""]]) {
    const q = Math.floor(n / v);
    if (q) {
      out.push(under(q) + (label ? " " + label : ""));
      n %= v;
    }
  }
  return out.join(" ") + " Only";
}

function invoiceTemplateStyles() {
  return `
    .tally-invoice{font:13px Arial,sans-serif;color:#111;background:#fff}
    .tally-invoice h2,.tally-invoice h3{margin:0}
    .tally-invoice table{width:100%;border-collapse:collapse;min-width:0}
    .tally-invoice th,.tally-invoice td{border:1px solid #555;padding:5px 6px;vertical-align:top}
    .tally-invoice th{background:var(--invoice-header-bg,#fff);color:#111;font-size:12px;text-transform:none;letter-spacing:0;border-width:var(--invoice-border-width,1px)}
    .tally-invoice .r{text-align:right}
    .tally-invoice .center{text-align:center}
    .tally-invoice .topgrid{display:grid;grid-template-columns:1fr 1fr;gap:0;border:1px solid #555}
    .tally-invoice .topgrid>div{padding:7px;border:1px solid #555;min-height:110px}
    .tally-invoice .seller{font-weight:bold}
    .tally-invoice .taxbox{margin-top:0}
    .tally-invoice .grand{font-weight:bold;font-size:15px;color:var(--invoice-accent,#111)}
    .tally-invoice .wordbox{border:1px solid #555;padding:7px}
    .tally-invoice .sign{min-height:85px;text-align:right;border:1px solid #555;padding:8px}
    .tally-invoice>table:first-of-type th{border-top:2px solid var(--invoice-accent,#1f4e79)}
    .tally-invoice>div:first-child h2{color:var(--invoice-accent,#1f4e79)}
    .tally-invoice th{border-color:var(--invoice-accent,#555)}
    .tally-invoice[data-variant="4"] tbody tr:nth-child(even) td,.tally-invoice[data-variant="8"] tbody tr:nth-child(even) td{background:#f8fafc}
    .tally-invoice[data-variant="5"]>div:first-child{background:var(--invoice-accent);color:#fff;padding:10px!important;margin-bottom:6px;border-radius:4px}
    .tally-invoice[data-variant="5"]>div:first-child h2{color:#fff}
    .tally-invoice[data-variant="6"]{border:2px solid var(--invoice-accent);padding:8px}
    .tally-invoice[data-variant="8"]>div:first-child{background:#f1f5f9;border-bottom:3px solid var(--invoice-accent);padding:8px!important;margin-bottom:6px}
    .tally-invoice[data-variant="9"] th{border-top:3px double var(--invoice-accent);border-bottom:2px solid var(--invoice-accent)}
    .tally-invoice[data-variant="10"] th,.tally-invoice[data-variant="10"] td{border-color:#222}
  `;
}

function viewInvoice(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x) return;
  const tpl = templateById(x.template || activeInvoiceTemplate || "T001");
  const interstate = x.pos !== business.state;
  const zeroRated = x.category === "sez" || x.category === "export";
  const creditTotal = invoiceCreditTotal(x);
  const debitTotal = invoiceDebitTotal(x);
  const hasNoteAdj = creditTotal > 0 || debitTotal > 0;

  const itemRows = (x.items || [])
    .map(
      (it, i) => `<tr>
        <td>${i + 1}</td>
        <td><b>${esc(it.desc)}</b>${it.narr ? "<br><small>" + esc(it.narr) + "</small>" : ""}</td>
        <td>${esc(it.code)}</td>
        <td class="r">${it.qty}</td>
        <td>${esc(it.unit)}</td>
        <td class="r">${fmt(it.rate)}</td>
        <td class="r">${fmt(it.discount)}</td>
        <td class="r"><b>${fmt(it.taxable)}</b></td>
      </tr>`
    )
    .join("");

  const taxRows = (x.items || [])
    .map((it) => {
      const rate = zeroRated ? 0 : itemGstRate(it);
      const amt = zeroRated ? 0 : itemGstAmount(it);
      const halfAmt = round(amt / 2);
      const otherHalf = round(amt - halfAmt);
      return `<tr>
        <td>${esc(it.code)}</td>
        <td class="r">${fmt(it.taxable)}</td>
        <td class="r">${interstate ? "—" : rate / 2 + "%"}</td>
        <td class="r">${interstate ? "—" : fmt(halfAmt)}</td>
        <td class="r">${interstate ? "—" : rate / 2 + "%"}</td>
        <td class="r">${interstate ? "—" : fmt(otherHalf)}</td>
        <td class="r">${interstate ? rate + "% · " + fmt(amt) : "—"}</td>
        <td class="r">${fmt(amt + Number(it.cess || 0))}</td>
      </tr>`;
    })
    .join("");

  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal" style="width:min(980px,100%)">
    <div class="modalhead no-print">
      <h2>Invoice ${esc(x.number)} <span class="pill ${x.status === "Draft" ? "pending" : x.status === "Cancelled" ? "cancelled" : ""}">${esc(x.status)}</span></h2>
      <div class="actions">
        ${x.status === "Issued" && pendingAmount(x) > 0.005 ? `<button type="button" class="secondary" onclick="recordPayment('${x.id}')">Record payment</button>` : ""}
        <button type="button" class="primary" onclick="printInvoice('${x.id}')">Print / Save PDF</button>
        <button type="button" class="close" onclick="closeModal()">✕</button>
      </div>
    </div>
    <div id="printArea" class="tally-invoice" data-variant="${tpl.variant}" style="--invoice-accent:${tpl.color};--invoice-variant:${tpl.variant};--invoice-border-width:${1 + ((tpl.variant - 1) % 3)}px;--invoice-header-bg:${tpl.variant % 2 ? "#f1f5f9" : "#ffffff"}">
      <style>${invoiceTemplateStyles()}</style>
      <div class="center" style="padding:5px 0 12px">
        <h2>${esc(business.name)}</h2>
        <div>${esc(business.address)} · ${esc(stateName(business.state))}</div>
        ${business.gstin ? `<b>GSTIN/UIN: ${esc(business.gstin)}</b>` : "<b>GSTIN: Unregistered / Not provided</b>"}
        <div style="font-size:18px;font-weight:bold;margin-top:12px">${x.status === "Draft" ? "PROFORMA / DRAFT INVOICE" : "TAX INVOICE"}</div>
      </div>
      ${
        x.irn
          ? `<div style="display:grid;grid-template-columns:1fr 150px;gap:15px;margin:8px 0 14px">
              <div><b>IRN:</b> ${esc(x.irn)}<br><b>Acknowledgement No.:</b> ${esc(x.ackNo || "Not entered")}<br><b>Acknowledgement Date:</b> ${esc(x.ackDate || "Not entered")}</div>
              <div style="border:1px dashed #777;min-height:100px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:11px">Signed e-invoice QR code<br>Generated via IRP</div>
            </div>`
          : ""
      }
      <div class="topgrid">
        <div>
          <div class="seller">${esc(business.name)}</div>
          ${esc(business.address)}<br>
          GSTIN/UIN: ${esc(business.gstin || "Unregistered")}<br>
          State Name: ${esc(stateName(business.state))}, Code: ${esc(business.state)}
          <hr>
          <b>Consignee (Ship to)</b><br>
          <b>${esc(x.customer?.trade || x.customer?.name || "—")}</b><br>
          ${esc(x.customer?.shipAddress || x.customer?.address || "")}<br>
          GSTIN/UIN: ${esc(x.customer?.consigneeGstin || "Unregistered")}<br>
          State Name: ${esc(stateName(x.customer?.shipState || x.customer?.state))}, Code: ${esc(x.customer?.shipState || x.customer?.state || "")}
          <hr>
          <b>Buyer (Bill to)</b><br>
          <b>${esc(x.customer?.name || "—")}</b><br>
          ${esc(x.customer?.address || "")}<br>
          GSTIN/UIN: ${esc(x.customer?.gstin || "Unregistered")}<br>
          State Name: ${esc(stateName(x.customer?.state))}, Code: ${esc(x.customer?.state || "")}
        </div>
        <div style="padding:0">
          <table><tbody>
            <tr><td>Invoice No.<br><b>${esc(x.number)}</b></td><td>Dated<br><b>${esc(x.date)}</b></td></tr>
            <tr><td>Supply Category<br><b>${esc(x.category === "sez" ? "SEZ (Zero-rated)" : x.category === "export" ? "Export (Zero-rated)" : "Domestic")}</b></td><td>Reverse Charge<br><b>${x.reverse ? "Yes" : "No"}</b></td></tr>
            <tr><td colspan="2">Place of Supply: <b>${esc(stateName(x.pos))} (${esc(x.pos)})</b></td></tr>
            <tr><td colspan="2">Terms / Remarks<br>${esc(x.notes || "—")}</td></tr>
          </tbody></table>
        </div>
      </div>
      <table style="margin-top:0">
        <thead><tr><th>Sl No.</th><th>Description of Goods / Services</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate (₹)</th><th>Discount (₹)</th><th>Amount (₹)</th></tr></thead>
        <tbody>
          ${itemRows}
          <tr><td colspan="7" class="r"><b>Taxable Total</b></td><td class="r"><b>${fmt(x.taxable)}</b></td></tr>
          <tr><td colspan="7" class="r">CGST</td><td class="r">${fmt(x.cgst)}</td></tr>
          <tr><td colspan="7" class="r">SGST</td><td class="r">${fmt(x.sgst)}</td></tr>
          <tr><td colspan="7" class="r">IGST</td><td class="r">${fmt(x.igst)}</td></tr>
          <tr><td colspan="7" class="r">Cess</td><td class="r">${fmt(x.cess)}</td></tr>
          <tr><td colspan="7" class="r grand">Total</td><td class="r grand">${fmt(x.total)}</td></tr>
        </tbody>
      </table>
      <div class="wordbox">
        <b>Payment status:</b> ${paymentStatus(x)}
        ${hasNoteAdj ? ` &nbsp; <b>Note adj:</b> ${fmt(debitTotal - creditTotal)} &nbsp; <b>Net due:</b> ${fmt(adjustedReceivable(x))}` : ""}
        &nbsp; <b>Received:</b> ${fmt(amountReceived(x))} &nbsp; <b>Balance due:</b> ${fmt(pendingAmount(x))}
      </div>
      <div class="wordbox"><i>Amount Chargeable (in words)</i><br><b>Indian Rupee ${amountWords(x.total)}</b></div>
      <table class="taxbox">
        <thead>
          <tr><th rowspan="2">HSN/SAC</th><th rowspan="2">Taxable Value</th><th colspan="2">Central Tax</th><th colspan="2">State Tax</th><th rowspan="2">Integrated Tax</th><th rowspan="2">Total Tax</th></tr>
          <tr><th>Rate</th><th>Amount</th><th>Rate</th><th>Amount</th></tr>
        </thead>
        <tbody>
          ${taxRows}
          <tr><td><b>Total</b></td><td class="r"><b>${fmt(x.taxable)}</b></td><td></td><td class="r">${fmt(x.cgst)}</td><td></td><td class="r">${fmt(x.sgst)}</td><td class="r">${fmt(x.igst)}</td><td class="r"><b>${fmt(Number(x.cgst) + Number(x.sgst) + Number(x.igst) + Number(x.cess))}</b></td></tr>
        </tbody>
      </table>
      <div class="wordbox"><b>Tax Amount (in words):</b> Indian Rupee ${amountWords(Number(x.cgst) + Number(x.sgst) + Number(x.igst) + Number(x.cess))}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr">
        <div class="wordbox"><u>Declaration</u><br>We declare that this invoice shows the actual price of the goods/services described and that all particulars are true and correct.</div>
        <div class="sign"><b>For ${esc(business.name)}</b><br><br><br>Authorised Signatory</div>
      </div>
      <div class="center" style="padding:10px">This is a Computer Generated Invoice</div>
    </div>
    ${paymentHistoryHtml(x)}
    <div class="no-print" style="margin-top:15px;display:flex;justify-content:space-between;align-items:center">
      <div>${x.status === "Issued" ? `<button type="button" class="secondary" onclick="cancelInvoice('${x.id}')">Cancel invoice</button>` : ""}</div>
      <span class="small muted">Print dialog → Save as PDF</span>
    </div>
  </div></div>`;
}

function printInvoice(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x) return;
  const area = $("printArea").outerHTML;
  const scale = Math.max(0.62, Math.min(1, 0.98 - Math.max(0, (x.items || []).length - 4) * 0.018));
  const w = window.open("", "_blank");
  if (!w) return toast("Please allow pop-ups to print the invoice", true);
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Tax Invoice ${esc(x.number)}</title><style>
    @page{size:A4 portrait;margin:8mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#111;font-family:Arial,sans-serif}
    .tally-invoice{display:block;width:100%;font:12px/1.25 Arial,sans-serif;color:#111;zoom:${scale}}
    .tally-invoice table{table-layout:fixed}
    .tally-invoice th,.tally-invoice td{padding:4px 5px;overflow-wrap:anywhere}
    .tally-invoice th{font-size:10px}
    .tally-invoice .topgrid>div{padding:6px;min-height:0}
    .tally-invoice .grand{font-size:13px}
    .tally-invoice .wordbox{padding:6px}
    .tally-invoice .sign{min-height:65px;padding:6px}
    .tally-invoice hr{border:0;border-top:1px solid #999;margin:5px 0}
    .tally-invoice small{font-size:9px}
    .tally-invoice tr{break-inside:avoid;page-break-inside:avoid}
    body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  </style></head><body>${area}<script>window.onload=()=>{window.focus();window.print()}<\/script></body></html>`);
  w.document.close();
}

// --- Payments & Cancellation ---

function recordPayment(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x) return;
  if (x.status !== "Issued") return toast("Payments can be recorded only against issued invoices", true);
  const due = pendingAmount(x);
  if (due <= 0.005) return toast("This invoice is already fully paid");
  const noteAdj = round(invoiceDebitTotal(x) - invoiceCreditTotal(x));
  const netDue = adjustedReceivable(x);

  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal">
    <div class="modalhead"><h2>Record payment · ${esc(x.number)}</h2><button type="button" class="close" onclick="closeModal()">✕</button></div>
    <div class="formgrid two">
      <div><label>Invoice total</label><input value="${fmt(x.total)}" readonly></div>
      <div><label>Credit / Debit adjustment</label><input value="${noteAdj >= 0 ? "+" : ""}${fmt(noteAdj)}" readonly></div>
      <div><label>Adjusted receivable</label><input value="${fmt(netDue)}" readonly></div>
      <div><label>Already received</label><input value="${fmt(amountReceived(x))}" readonly></div>
      <div><label>Pending balance</label><input value="${fmt(due)}" readonly></div>
      <div><label for="pDate">Payment date *</label><input id="pDate" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
      <div><label for="pAmount">Amount received (₹) *</label><input id="pAmount" type="number" min="0.01" max="${due.toFixed(2)}" step="0.01" value="${due.toFixed(2)}"></div>
      <div><label for="pMode">Payment mode</label><select id="pMode"><option>Bank transfer</option><option>UPI</option><option>Cash</option><option>Cheque</option><option>Card</option><option>Other</option></select></div>
      <div style="grid-column:1/-1"><label for="pRef">Transaction / reference number</label><input id="pRef" placeholder="UTR / UPI reference / cheque number"></div>
    </div>
    <button id="savePayBtn" type="button" class="primary" style="margin-top:16px" onclick="savePayment('${x.id}')">Save payment</button>
  </div></div>`;
}

async function savePayment(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x || x.status !== "Issued") return toast("Only issued invoices can receive payments", true);
  const date = $("pDate").value;
  const amount = Number($("pAmount").value);
  const mode = $("pMode").value;
  const ref = $("pRef").value.trim();
  const due = pendingAmount(x);

  if (!date || !(amount > 0) || amount > due + 0.005) {
    return toast("Enter a valid payment date and amount not exceeding the pending balance", true);
  }

  setBusy("savePayBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    const saved = await DB.addPayment(id, {
      id: DB.safeUuid(),
      date,
      amount: round(amount),
      mode,
      reference: ref
    });
    x.payments = Array.isArray(x.payments) ? x.payments : [];
    x.payments.push(saved);
    setSyncState("synced");
    closeModal();
    refresh();
    toast("Payment recorded");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not record payment", true);
  } finally {
    setBusy("savePayBtn", false);
  }
}

function paymentHistoryHtml(x) {
  const arr = x.payments || [];
  const legacy = Number(x.paidAmount || 0);
  if (!arr.length && !legacy) return '<div class="small muted" style="margin-top:12px">No payments recorded yet.</div>';
  return `<div class="panel" style="margin-top:14px">
    <h3 style="margin:0 0 8px;font-size:13px">Payment history</h3>
    <div class="tablewrap"><table>
      <thead><tr><th>Date</th><th>Mode</th><th>Reference</th><th class="right">Amount</th></tr></thead>
      <tbody>
        ${legacy > 0 ? `<tr><td>${esc(x.date)}</td><td>Imported opening payment</td><td>—</td><td class="right">${fmt(legacy)}</td></tr>` : ""}
        ${arr.map((p) => `<tr><td>${esc(p.date)}</td><td>${esc(p.mode || "—")}</td><td>${esc(p.reference || "—")}</td><td class="right">${fmt(p.amount)}</td></tr>`).join("")}
      </tbody>
    </table></div>
  </div>`;
}

async function cancelInvoice(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x || x.status !== "Issued") return;
  if (!confirm(`Mark invoice ${x.number} as cancelled?`)) return;
  setSyncState("syncing");
  try {
    await DB.cancelInvoice(id);
    x.status = "Cancelled";
    setSyncState("synced");
    closeModal();
    refresh();
    toast("Invoice marked cancelled");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not cancel invoice", true);
  }
}

async function deleteDraftInvoice(id) {
  const x = invoices.find((i) => i.id === id);
  if (!x || x.status !== "Draft") return toast("Only draft invoices can be deleted", true);
  if (!confirm(`Delete draft invoice ${x.number} permanently?`)) return;
  setSyncState("syncing");
  try {
    await DB.deleteDraftInvoice(id);
    invoices = invoices.filter((i) => i.id !== id);
    setSyncState("synced");
    closeModal();
    refresh();
    toast("Draft invoice deleted");
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not delete draft", true);
  }
}

// --- Credit / Debit Notes (Clean Modals, Zero prompt()) ---

function noteModal(existing = null) {
  const issued = invoices.filter((x) => x.status === "Issued");
  if (!existing && !issued.length) return toast("Issue an invoice first so the note can reference it", true);

  const isEdit = !!existing;
  const origInv = isEdit ? invoices.find((x) => x.id === existing.invoiceId) : issued[0];

  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal">
    <div class="modalhead">
      <h2>${isEdit ? "Edit " + esc(existing.number) : "Issue credit / debit note"}</h2>
      <button type="button" class="close" onclick="closeModal()">✕</button>
    </div>
    <div class="formgrid two">
      <div>
        <label for="nType">Note type *</label>
        <select id="nType" ${isEdit ? "disabled" : ""}>
          <option ${existing?.type === "Credit" ? "selected" : ""}>Credit</option>
          <option ${existing?.type === "Debit" ? "selected" : ""}>Debit</option>
        </select>
      </div>
      <div>
        <label for="nDate">Note date *</label>
        <input id="nDate" type="date" value="${esc(existing?.date || new Date().toISOString().slice(0, 10))}">
      </div>
      <div style="grid-column:1/-1">
        <label for="nInvoice">Original invoice *</label>
        <select id="nInvoice" ${isEdit ? "disabled" : ""}>
          ${issued.map((x) => `<option value="${x.id}" ${origInv?.id === x.id ? "selected" : ""}>${esc(x.number)} — ${esc(x.customer?.name || "—")} (${fmt(x.total)})</option>`).join("")}
        </select>
      </div>
      <div>
        <label for="nTaxable">Taxable amount of note (₹) *</label>
        <input id="nTaxable" type="number" min=".01" step=".01" value="${existing ? existing.taxable : origInv?.taxable || 0}">
      </div>
      <div>
        <label for="nReason">Reason (optional)</label>
        <input id="nReason" value="${esc(existing?.reason || "")}" placeholder="Sales return / rate difference / discount">
      </div>
    </div>
    <p class="footnote">Tax amounts are proportionally derived from the selected invoice's tax mix.</p>
    <button id="saveNoteBtn" type="button" class="primary" style="margin-top:14px" onclick="saveNote('${existing?.id || ""}')">${isEdit ? "Update note" : "Save note"}</button>
  </div></div>`;
}

function editNote(id) {
  const n = notes.find((v) => v.id === id);
  if (n && n.status !== "Cancelled") noteModal(n);
}

async function saveNote(editId = "") {
  const existing = editId ? notes.find((v) => v.id === editId) : null;
  const invId = existing ? existing.invoiceId : $("nInvoice").value;
  const inv = invoices.find((x) => x.id === invId);
  const taxable = Number($("nTaxable").value);
  const date = $("nDate").value;
  const reason = $("nReason").value.trim();
  const type = existing ? existing.type : $("nType").value;

  const already = notes
    .filter((n) => n.invoiceId === inv?.id && n.id !== editId && n.type === "Credit" && n.status !== "Cancelled")
    .reduce((a, n) => a + Number(n.taxable || 0), 0);

  if (!inv || !date || !(taxable > 0) || (type === "Credit" && taxable + already > Number(inv.taxable || 0) + 0.005)) {
    return toast("Check original invoice, date and remaining taxable amount", true);
  }

  const ratio = taxable / (Number(inv.taxable) || 1);
  const noteObj = {
    id: editId || DB.safeUuid(),
    invoiceId: inv.id,
    number: existing
      ? existing.number
      : `${type === "Credit" ? "CN" : "DN"}/${fy(date)}/${String(notes.filter((x) => x.fy === fy(date) && x.type === type).length + 1).padStart(3, "0")}`,
    type,
    date,
    fy: fy(date),
    invoiceNumber: inv.number,
    customer: inv.customer?.name || "—",
    reason,
    status: "Issued",
    taxable: round(taxable),
    cgst: round(Number(inv.cgst || 0) * ratio),
    sgst: round(Number(inv.sgst || 0) * ratio),
    igst: round(Number(inv.igst || 0) * ratio),
    cess: round(Number(inv.cess || 0) * ratio),
    total: 0
  };
  noteObj.total = round(noteObj.taxable + noteObj.cgst + noteObj.sgst + noteObj.igst + noteObj.cess);

  setBusy("saveNoteBtn", true, "Saving...");
  setSyncState("syncing");
  try {
    const saved = await DB.saveNote(noteObj);
    const idx = notes.findIndex((x) => x.id === saved.id);
    if (idx >= 0) notes[idx] = saved;
    else notes.push(saved);
    setSyncState("synced");
    closeModal();
    refresh();
    toast(editId ? "Note updated" : `${type} note saved`);
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Could not save note", true);
  } finally {
    setBusy("saveNoteBtn", false);
  }
}

async function cancelNote(id) {
  const n = notes.find((v) => v.id === id);
  if (!n || n.status === "Cancelled") return;
  if (!confirm(`Cancel ${n.type} Note ${n.number}? It will be excluded from dashboard totals, receivables, and GSTR-1 exports.`)) return;
  setSyncState("syncing");
  try {
    await DB.cancelNote(id);
    n.status = "Cancelled";
    setSyncState("synced");
    refresh();
    toast(`${n.type} note cancelled`);
  } catch (err) {
    setSyncState("error");
    toast(err.message || "Failed to cancel note", true);
  }
}

function renderNotes() {
  if (!$("notesTable")) return;
  $("notesTable").innerHTML = notes.length
    ? `<div class="tablewrap"><table>
        <thead><tr><th>Note no.</th><th>Type</th><th>Date</th><th>Original invoice</th><th>Customer</th><th>Reason</th><th>Status</th><th class="right">Total</th><th>Action</th></tr></thead>
        <tbody>${[...notes]
          .reverse()
          .map((n) => {
            const cancelled = n.status === "Cancelled";
            return `<tr>
              <td><b>${esc(n.number)}</b></td>
              <td><span class="pill ${n.type === "Credit" ? "pending" : ""}">${esc(n.type)} note</span></td>
              <td>${esc(n.date)}</td>
              <td>${esc(n.invoiceNumber)}</td>
              <td>${esc(n.customer)}</td>
              <td>${esc(n.reason)}</td>
              <td><span class="payment-pill ${cancelled ? "unpaid" : ""}">${cancelled ? "Cancelled" : "Issued"}</span></td>
              <td class="right">${fmt(n.total)}</td>
              <td>${cancelled ? '<span class="small muted">Cancelled</span>' : `<button type="button" class="linkbtn" onclick="editNote('${n.id}')">Alter</button> · <button type="button" class="linkbtn danger" onclick="cancelNote('${n.id}')">Cancel</button>`}</td>
            </tr>`;
          })
          .join("")}</tbody>
      </table></div>`
    : '<div class="empty">No credit or debit notes recorded.</div>';
}

// --- Exports & Backups ---

function exportCSV() {
  const rows = [["Invoice Number", "Date", "Customer", "Customer GSTIN", "Place of Supply", "Taxable Value", "CGST", "SGST", "IGST", "Cess", "Total", "Received", "Pending", "Status"]];
  invoices.forEach((x) =>
    rows.push([
      x.number, x.date, x.customer?.name || "", x.customer?.gstin || "",
      stateName(x.pos), x.taxable, x.cgst, x.sgst, x.igst, x.cess, x.total,
      amountReceived(x), pendingAmount(x), x.status
    ])
  );
  download("invoice-register.csv", rows.map((r) => r.map((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\n"), "text/csv");
}

function exportJSON() {
  download(
    "gst-invoice-cloud-backup.json",
    JSON.stringify({ business, customers, hsn, invoices, creditDebitNotes: notes, activeInvoiceTemplate }, null, 2),
    "application/json"
  );
}

async function importBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const d = JSON.parse(reader.result);
      if (!d || typeof d !== "object" || !d.business || !Array.isArray(d.invoices) || !Array.isArray(d.customers)) {
        throw new Error("This file is not a supported GST Invoice Manager backup");
      }
      if (!confirm("Import this backup into your cloud database? Matching records will be merged/updated.")) return;
      setSyncState("syncing", "↻ Importing backup...");
      await DB.importFullDataset(d, { customers, hsn, invoices, notes });
      loadedUserId = null;
      await onAuthenticated(currentSession);
      toast("Backup imported to cloud successfully");
    } catch (e) {
      setSyncState("error");
      toast(e.message || "Could not import backup file", true);
    }
  };
  reader.onerror = () => toast("Could not read selected file", true);
  reader.readAsText(file);
}

function openGstr1Modal() {
  const defaultPeriod = new Date().toISOString().slice(5, 7) + new Date().toISOString().slice(0, 4);
  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal" style="width:min(460px,100%)">
    <div class="modalhead"><h2>Export GSTR-1 Working JSON</h2><button type="button" class="close" onclick="closeModal()">✕</button></div>
    <div class="field">
      <label for="gstr1Period">Return period (MMYYYY) *</label>
      <input id="gstr1Period" maxlength="6" value="${defaultPeriod}" placeholder="042026">
    </div>
    <p class="footnote">Groups multi-rate line items accurately per GST rate slab for B2B, B2CL, B2CS, CDNR, CDNUR, and HSN summary.</p>
    <button type="button" class="primary" style="margin-top:14px" onclick="exportGstr1JSON()">Download GSTR-1 JSON</button>
  </div></div>`;
}

function mapUqc(unit) {
  return ({ KGS: "KGS", GMS: "GMS", LTR: "LTR", MLT: "MLT", MTR: "MTR", SQM: "SQM", CBM: "CBM", NOS: "NOS", PCS: "NOS", BOX: "BOX", DOZ: "DOZ", SET: "SET", UNT: "OTH", OTH: "OTH" })[unit] || "OTH";
}

function exportGstr1JSON() {
  const period = ($("gstr1Period")?.value || "").trim();
  if (!/^((0[1-9])|(1[0-2]))[0-9]{4}$/.test(period)) return toast("Return period must be MMYYYY (e.g. 042026)", true);

  const month = period.slice(0, 2);
  const year = period.slice(2);
  const list = invoices.filter((x) => x.date.slice(5, 7) === month && x.date.slice(0, 4) === year && x.status === "Issued");
  const credit = notes.filter((n) => n.date.slice(5, 7) === month && n.date.slice(0, 4) === year && n.type === "Credit" && n.status !== "Cancelled");
  const debit = notes.filter((n) => n.date.slice(5, 7) === month && n.date.slice(0, 4) === year && n.type === "Debit" && n.status !== "Cancelled");

  const payload = {
    _exportInfo: {
      format: "GST GSTR-1 working export",
      returnPeriod: period,
      supplierGstin: business.gstin || "",
      generatedAt: new Date().toISOString(),
      notice: "Working data export only. Validate/map against the current GSTN GSTR-1 offline utility schema before portal upload."
    },
    gstin: business.gstin || "",
    fp: period,
    b2b: [],
    b2cl: [],
    b2cs: [],
    cdnr: [],
    cdnur: [],
    hsn: { data: [] }
  };

  const b2csMap = {};
  const hsnMap = {};

  list.forEach((x) => {
    const interstate = x.pos !== business.state;
    const zeroRated = x.category === "sez" || x.category === "export";
    const rateBuckets = {};

    (x.items || []).forEach((it) => {
      const rt = zeroRated ? 0 : itemGstRate(it);
      const amt = zeroRated ? 0 : itemGstAmount(it);
      const txval = Number(it.taxable || 0);
      const csamt = Number(it.cess || 0);
      const iamt = interstate ? amt : 0;
      const camt = interstate ? 0 : round(amt / 2);
      const samt = interstate ? 0 : round(amt - camt);

      if (!rateBuckets[rt]) rateBuckets[rt] = { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0, rt };
      rateBuckets[rt].txval = round(rateBuckets[rt].txval + txval);
      rateBuckets[rt].iamt = round(rateBuckets[rt].iamt + iamt);
      rateBuckets[rt].camt = round(rateBuckets[rt].camt + camt);
      rateBuckets[rt].samt = round(rateBuckets[rt].samt + samt);
      rateBuckets[rt].csamt = round(rateBuckets[rt].csamt + csamt);

      const hk = `${it.code}|${rt}`;
      if (!hsnMap[hk]) hsnMap[hk] = { hsn_sc: it.code, desc: it.desc, uqc: mapUqc(it.unit), qty: 0, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0, rt };
      hsnMap[hk].qty = round(hsnMap[hk].qty + Number(it.qty || 0));
      hsnMap[hk].txval = round(hsnMap[hk].txval + txval);
      hsnMap[hk].iamt = round(hsnMap[hk].iamt + iamt);
      hsnMap[hk].camt = round(hsnMap[hk].camt + camt);
      hsnMap[hk].samt = round(hsnMap[hk].samt + samt);
      hsnMap[hk].csamt = round(hsnMap[hk].csamt + csamt);
    });

    const itms = Object.values(rateBuckets).map((b, idx) => ({ num: idx + 1, itm_det: b }));
    const inv = {
      inum: x.number,
      idt: x.date.split("-").reverse().join("-"),
      val: x.total,
      pos: x.pos,
      rchrg: x.reverse ? "Y" : "N",
      itms,
      etin: ""
    };

    if (x.customer?.gstin) {
      payload.b2b.push({ ctin: x.customer.gstin, inv: [inv] });
    } else if (x.total > 250000 && interstate) {
      payload.b2cl.push(inv);
    } else {
      Object.values(rateBuckets).forEach((b) => {
        const splyTy = interstate ? "INTER" : "INTRA";
        const key = `${splyTy}|${x.pos}|${b.rt}`;
        if (!b2csMap[key]) b2csMap[key] = { sply_ty: splyTy, typ: "OE", pos: x.pos, txval: 0, rt: b.rt, iamt: 0, camt: 0, samt: 0, csamt: 0 };
        b2csMap[key].txval = round(b2csMap[key].txval + b.txval);
        b2csMap[key].iamt = round(b2csMap[key].iamt + b.iamt);
        b2csMap[key].camt = round(b2csMap[key].camt + b.camt);
        b2csMap[key].samt = round(b2csMap[key].samt + b.samt);
        b2csMap[key].csamt = round(b2csMap[key].csamt + b.csamt);
      });
    }
  });

  payload.b2cs = Object.values(b2csMap);
  payload.hsn.data = Object.values(hsnMap);

  [...credit, ...debit].forEach((n) => {
    const origInv = invoices.find((i) => i.id === n.invoiceId);
    const ctin = origInv?.customer?.gstin || (customers.find((c) => c.name === n.customer) || {}).gstin || "";
    const entry = {
      nt: [{
        ntty: n.type === "Credit" ? "C" : "D",
        nt_num: n.number,
        nt_dt: n.date.split("-").reverse().join("-"),
        val: n.total,
        rsn: n.reason,
        inum: n.invoiceNumber,
        txval: n.taxable,
        iamt: n.igst,
        camt: n.cgst,
        samt: n.sgst,
        csamt: n.cess
      }]
    };
    if (ctin) payload.cdnr.push({ ctin, ...entry });
    else payload.cdnur.push({ typ: "B2CL", ...entry });
  });

  const suffix = business.gstin ? `-${business.gstin}` : "";
  download(`GSTR1-working-${period}${suffix}.json`, JSON.stringify(payload, null, 2), "application/json");
  closeModal();
  toast("GSTR-1 working JSON exported");
}

function download(name, data, type) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([data], { type }));
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// --- Dashboard Drilldown Modal ---

function monthLabel(ym) {
  if (!ym || ym.length < 7) return "Unknown";
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" });
}

function toggleDrillMonth(id) {
  const el = $(id);
  const ch = $(id + "_ch");
  if (!el) return;
  const hidden = el.classList.toggle("hidden");
  if (ch) ch.textContent = hidden ? "▶" : "▼";
}

function openDrilldown(type) {
  const titles = {
    sales: "Net Sales Breakdown (Month-wise & Invoice-wise)",
    gst: "Net GST Liability Breakdown (Month-wise)",
    received: "Payment Received Breakdown (Month-wise & Invoice-wise)",
    outstanding: "Outstanding Receivables Breakdown (Month-wise & Invoice-wise)"
  };
  const allClients = [...new Set(invoices.map((x) => x.customer?.name).filter(Boolean))].sort();
  const allYears = [...new Set([...invoices.map((x) => x.fy), ...notes.map((x) => x.fy), fy(new Date().toISOString().slice(0, 10))])].sort().reverse();

  $("modalRoot").innerHTML = `<div class="modalback"><div class="modal" style="width:min(1020px,100%)">
    <div class="modalhead"><h2>${titles[type] || "Details"}</h2><button type="button" class="close" onclick="closeModal()">✕</button></div>
    <div class="toolbar">
      <select id="ddFY" onchange="renderDrilldown('${type}')" style="max-width:170px"><option value="">All Financial Years</option>${allYears.map((y) => `<option value="${y}">${y.replace("-", "–")}</option>`).join("")}</select>
      <select id="ddClient" onchange="renderDrilldown('${type}')" style="max-width:260px"><option value="">All Clients</option>${allClients.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>
      <span class="small muted">Click any month row to expand / collapse details</span>
    </div>
    <div id="ddBody"></div>
  </div></div>`;
  renderDrilldown(type);
}

function renderDrilldown(type) {
  const fyFilter = $("ddFY")?.value || "";
  const clientFilter = $("ddClient")?.value || "";
  const issued = invoices.filter((x) => x.status === "Issued");
  const activeNotes = notes.filter((n) => n.status !== "Cancelled");
  const groups = {};
  const addGroup = (ym) => {
    if (!groups[ym]) groups[ym] = { ym, total: 0, subTotal: 0, tax: 0, items: [] };
    return groups[ym];
  };

  if (type === "received") {
    issued.forEach((inv) => {
      if (clientFilter && inv.customer?.name !== clientFilter) return;
      (inv.payments || []).forEach((p) => {
        const pDate = p.date || inv.date;
        if (fyFilter && fy(pDate) !== fyFilter) return;
        const ym = pDate.slice(0, 7);
        const g = addGroup(ym);
        const amt = Number(p.amount || 0);
        g.total = round(g.total + amt);
        g.items.push({ date: pDate, invId: inv.id, invNo: inv.number, client: inv.customer?.name || "—", mode: p.mode || "—", ref: p.reference || "—", amount: amt, pending: pendingAmount(inv) });
      });
      if (Number(inv.paidAmount || 0) > 0 && (!fyFilter || inv.fy === fyFilter)) {
        const ym = inv.date.slice(0, 7);
        const g = addGroup(ym);
        const amt = Number(inv.paidAmount);
        g.total = round(g.total + amt);
        g.items.push({ date: inv.date, invId: inv.id, invNo: inv.number, client: inv.customer?.name || "—", mode: "Imported opening", ref: "—", amount: amt, pending: pendingAmount(inv) });
      }
    });
    const months = Object.values(groups).sort((a, b) => b.ym.localeCompare(a.ym));
    if (!months.length) {
      $("ddBody").innerHTML = '<div class="empty">No payments received matching the selected filters.</div>';
      return;
    }
    const grand = months.reduce((a, m) => a + m.total, 0);
    $("ddBody").innerHTML = `<div class="tablewrap"><table>
      <thead><tr><th>Month</th><th class="right">Transactions</th><th class="right">Total Received</th></tr></thead>
      <tbody>
        ${months
          .map((m, idx) => {
            const subId = `dd_rec_${idx}`;
            return `<tr class="drill-row" onclick="toggleDrillMonth('${subId}')"><td><span id="${subId}_ch" class="drill-chevron">▶</span> ${monthLabel(m.ym)}</td><td class="right">${m.items.length}</td><td class="right">${fmt(m.total)}</td></tr>
              <tr id="${subId}" class="drill-sub hidden"><td colspan="3"><div class="drill-inner"><table><thead><tr><th>Payment Date</th><th>Invoice No.</th><th>Client</th><th>Mode</th><th>Reference</th><th class="right">Received</th><th class="right">Invoice Pending</th><th></th></tr></thead><tbody>${m.items
                .map((it) => `<tr><td>${esc(it.date)}</td><td><b>${esc(it.invNo)}</b></td><td>${esc(it.client)}</td><td>${esc(it.mode)}</td><td>${esc(it.ref)}</td><td class="right"><b>${fmt(it.amount)}</b></td><td class="right">${fmt(it.pending)}</td><td><button type="button" class="linkbtn" onclick="viewInvoice('${it.invId}')">View</button></td></tr>`)
                .join("")}</tbody></table></div></td></tr>`;
          })
          .join("")}
        <tr style="background:#f1f5f9"><td><b>Grand Total</b></td><td class="right"><b>${months.reduce((a, m) => a + m.items.length, 0)}</b></td><td class="right"><b>${fmt(grand)}</b></td></tr>
      </tbody>
    </table></div>`;
    return;
  }

  if (type === "outstanding") {
    issued.forEach((inv) => {
      const pend = pendingAmount(inv);
      if (pend <= 0.005) return;
      if (fyFilter && inv.fy !== fyFilter) return;
      if (clientFilter && inv.customer?.name !== clientFilter) return;
      const ym = inv.date.slice(0, 7);
      const g = addGroup(ym);
      g.total = round(g.total + pend);
      g.subTotal = round(g.subTotal + adjustedReceivable(inv));
      g.items.push({ date: inv.date, invId: inv.id, invNo: inv.number, client: inv.customer?.name || "—", due: adjustedReceivable(inv), received: amountReceived(inv), pending: pend, status: paymentStatus(inv) });
    });
    const months = Object.values(groups).sort((a, b) => b.ym.localeCompare(a.ym));
    if (!months.length) {
      $("ddBody").innerHTML = '<div class="empty">No outstanding receivables matching the selected filters.</div>';
      return;
    }
    const grand = months.reduce((a, m) => a + m.total, 0);
    $("ddBody").innerHTML = `<div class="tablewrap"><table>
      <thead><tr><th>Invoice Month</th><th class="right">Pending Invoices</th><th class="right">Adjusted Invoice Value</th><th class="right">Outstanding Balance</th></tr></thead>
      <tbody>
        ${months
          .map((m, idx) => {
            const subId = `dd_out_${idx}`;
            return `<tr class="drill-row" onclick="toggleDrillMonth('${subId}')"><td><span id="${subId}_ch" class="drill-chevron">▶</span> ${monthLabel(m.ym)}</td><td class="right">${m.items.length}</td><td class="right">${fmt(m.subTotal)}</td><td class="right">${fmt(m.total)}</td></tr>
              <tr id="${subId}" class="drill-sub hidden"><td colspan="4"><div class="drill-inner"><table><thead><tr><th>Invoice Date</th><th>Invoice No.</th><th>Client</th><th>Status</th><th class="right">Adjusted Total</th><th class="right">Received</th><th class="right">Pending</th><th>Action</th></tr></thead><tbody>${m.items
                .map((it) => `<tr><td>${esc(it.date)}</td><td><b>${esc(it.invNo)}</b></td><td>${esc(it.client)}</td><td><span class="payment-pill ${it.status === "Part-paid" ? "partial" : "unpaid"}">${it.status}</span></td><td class="right">${fmt(it.due)}</td><td class="right">${fmt(it.received)}</td><td class="right"><b>${fmt(it.pending)}</b></td><td><button type="button" class="linkbtn" onclick="viewInvoice('${it.invId}')">View</button> · <button type="button" class="linkbtn" onclick="recordPayment('${it.invId}')">Pay</button></td></tr>`)
                .join("")}</tbody></table></div></td></tr>`;
          })
          .join("")}
        <tr style="background:#f1f5f9"><td><b>Grand Total</b></td><td class="right"><b>${months.reduce((a, m) => a + m.items.length, 0)}</b></td><td class="right"><b>${fmt(months.reduce((a, m) => a + m.subTotal, 0))}</b></td><td class="right"><b>${fmt(grand)}</b></td></tr>
      </tbody>
    </table></div>`;
    return;
  }

  issued.forEach((inv) => {
    if (fyFilter && inv.fy !== fyFilter) return;
    if (clientFilter && inv.customer?.name !== clientFilter) return;
    const ym = inv.date.slice(0, 7);
    const g = addGroup(ym);
    const gstAmt = round((inv.cgst || 0) + (inv.sgst || 0) + (inv.igst || 0) + (inv.cess || 0));
    g.subTotal = round(g.subTotal + (inv.taxable || 0));
    g.tax = round(g.tax + gstAmt);
    g.total = round(g.total + (inv.total || 0));
    g.items.push({ kind: "Invoice", date: inv.date, invId: inv.id, no: inv.number, client: inv.customer?.name || "—", taxable: inv.taxable || 0, cgst: inv.cgst || 0, sgst: inv.sgst || 0, igst: inv.igst || 0, total: inv.total || 0 });
  });

  activeNotes.forEach((n) => {
    if (fyFilter && n.fy !== fyFilter) return;
    if (clientFilter && n.customer !== clientFilter) return;
    const ym = n.date.slice(0, 7);
    const g = addGroup(ym);
    const sign = n.type === "Credit" ? -1 : 1;
    const gstAmt = round((n.cgst || 0) + (n.sgst || 0) + (n.igst || 0) + (n.cess || 0));
    g.subTotal = round(g.subTotal + sign * (n.taxable || 0));
    g.tax = round(g.tax + sign * gstAmt);
    g.total = round(g.total + sign * (n.total || 0));
    g.items.push({ kind: n.type + " Note", date: n.date, invId: n.invoiceId, no: n.number, client: n.customer || "—", taxable: sign * (n.taxable || 0), cgst: sign * (n.cgst || 0), sgst: sign * (n.sgst || 0), igst: sign * (n.igst || 0), total: sign * (n.total || 0) });
  });

  const months = Object.values(groups).sort((a, b) => b.ym.localeCompare(a.ym));
  if (!months.length) {
    $("ddBody").innerHTML = '<div class="empty">No records matching the selected filters.</div>';
    return;
  }

  $("ddBody").innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Month</th><th class="right">Documents</th><th class="right">Net Taxable Sales</th><th class="right">Net GST</th><th class="right">Net Total (incl. Tax)</th></tr></thead>
    <tbody>
      ${months
        .map((m, idx) => {
          const subId = `dd_sal_${idx}`;
          return `<tr class="drill-row" onclick="toggleDrillMonth('${subId}')"><td><span id="${subId}_ch" class="drill-chevron">▶</span> ${monthLabel(m.ym)}</td><td class="right">${m.items.length}</td><td class="right">${fmt(m.subTotal)}</td><td class="right">${fmt(m.tax)}</td><td class="right">${fmt(m.total)}</td></tr>
            <tr id="${subId}" class="drill-sub hidden"><td colspan="5"><div class="drill-inner"><table><thead><tr><th>Date</th><th>Type</th><th>Number</th><th>Client</th><th class="right">Taxable</th><th class="right">CGST</th><th class="right">SGST</th><th class="right">IGST</th><th class="right">Total</th><th></th></tr></thead><tbody>${m.items
              .map((it) => `<tr><td>${esc(it.date)}</td><td><span class="pill ${it.kind === "Credit Note" ? "pending" : ""}">${esc(it.kind)}</span></td><td><b>${esc(it.no)}</b></td><td>${esc(it.client)}</td><td class="right">${fmt(it.taxable)}</td><td class="right">${fmt(it.cgst)}</td><td class="right">${fmt(it.sgst)}</td><td class="right">${fmt(it.igst)}</td><td class="right"><b>${fmt(it.total)}</b></td><td>${it.invId ? `<button type="button" class="linkbtn" onclick="viewInvoice('${it.invId}')">View</button>` : ""}</td></tr>`)
              .join("")}</tbody></table></div></td></tr>`;
        })
        .join("")}
      <tr style="background:#f1f5f9"><td><b>Grand Total</b></td><td class="right"><b>${months.reduce((a, m) => a + m.items.length, 0)}</b></td><td class="right"><b>${fmt(months.reduce((a, m) => a + m.subTotal, 0))}</b></td><td class="right"><b>${fmt(months.reduce((a, m) => a + m.tax, 0))}</b></td><td class="right"><b>${fmt(months.reduce((a, m) => a + m.total, 0))}</b></td></tr>
    </tbody>
  </table></div>`;
}

init();
