import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const LEGACY_STORAGE_KEY = "habit-tracker-habits";
const THEME_STORAGE_KEY = "habit-tracker-theme";
const MIGRATION_FLAG_PREFIX = "habit-tracker-migrated-";
const MS_PER_DAY = 86_400_000;
const RECENT_DAYS_COUNT = 7;
const PROGRESS_RING_CIRCUMFERENCE = 2 * Math.PI * 26;
const STREAK_MILESTONES = new Set([3, 7, 14, 21, 30, 60, 100]);

const HABIT_EMOJIS = ["✨", "💧", "📚", "🏃", "🧘", "💪", "🥗", "🛌", "✍️", "🎯"];
const HABIT_COLORS = [
  { name: "Blue", value: "#2563eb" },
  { name: "Emerald", value: "#10b981" },
  { name: "Amber", value: "#f59e0b" },
  { name: "Rose", value: "#ec4899" },
  { name: "Violet", value: "#8b5cf6" },
  { name: "Cyan", value: "#06b6d4" },
];
const VALID_COLOR_SET = new Set(HABIT_COLORS.map((c) => c.value));
const DEFAULT_EMOJI = HABIT_EMOJIS[0];
const DEFAULT_COLOR = HABIT_COLORS[0].value;

const MOTIVATIONAL_QUOTES = {
  morning: [
    "Start small today—momentum follows the first check-in.",
    "A calm morning routine sets the tone for the whole day.",
    "Show up for one small habit and let consistency do the rest.",
  ],
  afternoon: [
    "Halfway through the day—there is still plenty of time to win today.",
    "Progress beats perfection. Tick off one habit right now.",
    "Every small action today builds tomorrow's streak.",
  ],
  evening: [
    "Wind down strong by finishing your remaining habits.",
    "Protect your streak before the day wraps up.",
    "Consistency in the quiet hours is what compounds.",
  ],
};

// Initialize Firebase App, Auth & Offline-Persistent Firestore
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch (error) {
  console.warn("Falling back to default Firestore cache:", error);
  db = getFirestore(app);
}

// Auth & Shell DOM References
const authLoading = document.getElementById("auth-loading");
const authScreen = document.getElementById("auth-screen");
const appShell = document.getElementById("app-shell");
const authError = document.getElementById("auth-error");
const googleSignInBtn = document.getElementById("google-signin-btn");
const googleSignInLabel = document.getElementById("google-signin-label");
const authModeSignInBtn = document.getElementById("auth-mode-signin");
const authModeSignUpBtn = document.getElementById("auth-mode-signup");
const authForm = document.getElementById("auth-form");
const authEmailInput = document.getElementById("auth-email");
const authPasswordInput = document.getElementById("auth-password");
const authSubmitBtn = document.getElementById("auth-submit-btn");

// Header & App DOM References
const greetingText = document.getElementById("greeting-text");
const motivationQuote = document.getElementById("motivation-quote");
const userBadge = document.getElementById("user-badge");
const syncIndicator = document.getElementById("sync-indicator");
const syncLabel = document.getElementById("sync-label");
const themeToggleButtons = document.querySelectorAll(".theme-toggle-btn");
const exportButton = document.getElementById("export-button");
const importButton = document.getElementById("import-button");
const signoutButton = document.getElementById("signout-button");
const importFileInput = document.getElementById("import-file");
const statusMessage = document.getElementById("status-message");

const localImportBanner = document.getElementById("local-import-banner");
const localImportText = document.getElementById("local-import-text");
const localImportBtn = document.getElementById("local-import-btn");
const localImportDismiss = document.getElementById("local-import-dismiss");

const progressCard = document.querySelector(".progress-card");
const progressRingCircle = document.getElementById("progress-ring-circle");
const progressPercent = document.getElementById("progress-percent");
const progressSummary = document.getElementById("progress-summary");
const progressSubtext = document.getElementById("progress-subtext");

const habitForm = document.getElementById("habit-form");
const habitInput = document.getElementById("habit-input");
const addHabitBtn = document.getElementById("add-habit-btn");
const newEmojiBtn = document.getElementById("new-emoji-btn");
const emojiPopover = document.getElementById("emoji-popover");
const newColorSwatches = document.getElementById("new-color-swatches");
const habitsLoading = document.getElementById("habits-loading");
const habitList = document.getElementById("habit-list");

const heatmapSection = document.getElementById("heatmap-section");
const heatmapMonths = document.getElementById("heatmap-months");
const heatmapGrid = document.getElementById("heatmap-grid");
const heatmapTooltip = document.getElementById("heatmap-tooltip");
const heatmapDetail = document.getElementById("heatmap-detail");
const heatmapDetailTitle = document.getElementById("heatmap-detail-title");
const heatmapDetailList = document.getElementById("heatmap-detail-list");
const heatmapDetailClose = document.getElementById("heatmap-detail-close");
const confettiLayer = document.getElementById("confetti-layer");

// App State
let currentUser = null;
let authMode = "signin"; // "signin" | "signup"
let unsubscribeHabits = null;
let hasLoadedInitialSnapshot = false;

/** @type {{ id: string, name: string, completedDates: string[], emoji: string, color: string, order: number }[]} */
let habits = [];
let selectedNewEmoji = DEFAULT_EMOJI;
let selectedNewColor = DEFAULT_COLOR;
let selectedHeatmapDate = null;
let draggedHabitId = null;
let statusTimerId = null;

// Sync Tracking State
let pendingWriteCount = 0;
let snapshotHasPendingWrites = false;
let snapshotFromCache = false;
let pendingEnterHabitId = null;

/**
 * Checks whether the user prefers reduced motion.
 * @returns {boolean}
 */
function prefersReducedMotion() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Generates a unique ID for a habit document.
 * @returns {string}
 */
function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Formats a Date object as a local YYYY-MM-DD string.
 * @param {Date} date
 * @returns {string}
 */
function formatLocalIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns today's local date info.
 * @returns {{ iso: string, label: string }}
 */
function getTodayInfo() {
  const now = new Date();
  return {
    iso: formatLocalIsoDate(now),
    label: now.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  };
}

/**
 * Updates the greeting and motivational quote based on the local time of day.
 */
function updateGreetingAndQuote() {
  const now = new Date();
  const hour = now.getHours();
  let period = "evening";
  let greeting = "Good evening";

  if (hour >= 5 && hour < 12) {
    period = "morning";
    greeting = "Good morning";
  } else if (hour >= 12 && hour < 17) {
    period = "afternoon";
    greeting = "Good afternoon";
  } else if (hour >= 17 && hour < 22) {
    period = "evening";
    greeting = "Good evening";
  } else {
    period = "evening";
    greeting = "Late night focus";
  }

  const quotes = MOTIVATIONAL_QUOTES[period];
  const daySeed = now.getFullYear() * 366 + now.getMonth() * 31 + now.getDate();
  greetingText.textContent = greeting;
  motivationQuote.textContent = quotes[daySeed % quotes.length];
}

/**
 * Updates the small Synced / Syncing / Offline status indicator in the header.
 */
function updateSyncIndicator() {
  if (!navigator.onLine) {
    syncIndicator.dataset.state = "offline";
    syncLabel.textContent = "Offline";
    return;
  }

  if (pendingWriteCount > 0 || snapshotHasPendingWrites || !hasLoadedInitialSnapshot) {
    syncIndicator.dataset.state = "syncing";
    syncLabel.textContent = "Syncing...";
    return;
  }

  if (snapshotFromCache) {
    syncIndicator.dataset.state = "offline";
    syncLabel.textContent = "Offline";
    return;
  }

  syncIndicator.dataset.state = "synced";
  syncLabel.textContent = "Synced";
}

/**
 * Maps Firebase Auth and Firestore errors to friendly user-facing messages.
 * @param {unknown} error
 * @returns {string}
 */
function getFriendlyErrorMessage(error) {
  if (!navigator.onLine) {
    return "No internet connection. Please check your network and try again.";
  }

  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password. Please check your details and try again.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/weak-password":
      return "Password is too weak. Please use at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/popup-blocked":
      return "Sign-in popup was blocked by your browser. Allow popups for this site and try again.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Google sign-in was cancelled before finishing.";
    case "auth/network-request-failed":
      return "No internet connection. Please reconnect and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment before trying again.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase Authentication settings.";
    case "permission-denied":
      return "Permission denied by Firestore security rules. Check your account rules.";
    case "unavailable":
      return "Cloud service is temporarily unavailable. Your changes are saved locally.";
    case "unauthenticated":
      return "Your session expired. Please sign in again.";
    default:
      return "Something went wrong while communicating with the server. Please try again.";
  }
}

/**
 * Displays a temporary status or milestone celebration banner in the app shell.
 * @param {string} message
 * @param {"info" | "error" | "milestone"} [variant]
 */
function showStatus(message, variant = "info") {
  if (statusTimerId !== null) {
    clearTimeout(statusTimerId);
  }

  statusMessage.textContent = message;
  statusMessage.classList.toggle("is-error", variant === "error");
  statusMessage.classList.toggle("is-milestone", variant === "milestone");
  statusMessage.hidden = false;

  statusTimerId = window.setTimeout(() => {
    statusMessage.hidden = true;
    statusTimerId = null;
  }, 5000);
}

/**
 * Displays or clears the inline error banner on the login screen.
 * @param {string} message
 */
function setAuthError(message) {
  if (!message) {
    authError.hidden = true;
    authError.textContent = "";
    return;
  }
  authError.textContent = message;
  authError.hidden = false;
}

/**
 * Applies the selected color theme ("light" or "dark") across all theme toggle buttons.
 * @param {"light" | "dark"} theme
 */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const isDark = theme === "dark";
  for (const btn of themeToggleButtons) {
    const icon = btn.querySelector(".theme-icon");
    const label = btn.querySelector(".theme-label");
    if (icon) {
      icon.textContent = isDark ? "☀️" : "🌙";
    }
    if (label) {
      label.textContent = isDark ? "Light mode" : "Dark mode";
    }
    btn.setAttribute("aria-pressed", String(isDark));
  }
}

/**
 * Loads persisted theme preference or falls back to system preference.
 * @returns {"light" | "dark"}
 */
function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    // Ignore storage read errors.
  }

  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * Saves the selected theme preference to localStorage.
 * @param {"light" | "dark"} theme
 */
function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    console.error("Failed to save theme preference:", error);
  }
}

/**
 * Parses a YYYY-MM-DD string into an integer UTC day index so day steps are DST-safe.
 * @param {string} dateStr
 * @returns {number | null}
 */
function parseDateToDayNumber(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return Math.floor(utcDate.getTime() / MS_PER_DAY);
}

/**
 * Formats a YYYY-MM-DD string into a friendly date label.
 * @param {string} dateIso
 * @returns {string}
 */
function formatDisplayDate(dateIso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) {
    return dateIso;
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Computes current and longest consecutive-day streaks from completed YYYY-MM-DD dates.
 * Current streak counts backward from today, or from yesterday if today is not yet completed.
 * @param {string[]} completedDates
 * @param {string} referenceDateIso
 * @returns {{ current: number, longest: number }}
 */
function calculateStreaks(completedDates, referenceDateIso) {
  const daySet = new Set();
  for (const dateStr of completedDates) {
    const dayNum = parseDateToDayNumber(dateStr);
    if (dayNum !== null) {
      daySet.add(dayNum);
    }
  }

  let current = 0;
  const todayDay = parseDateToDayNumber(referenceDateIso);
  if (todayDay !== null) {
    let cursor = daySet.has(todayDay)
      ? todayDay
      : daySet.has(todayDay - 1)
        ? todayDay - 1
        : null;

    while (cursor !== null && daySet.has(cursor)) {
      current += 1;
      cursor -= 1;
    }
  }

  const sortedDays = [...daySet].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;

  for (let i = 0; i < sortedDays.length; i += 1) {
    if (i === 0 || sortedDays[i] === sortedDays[i - 1] + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longest) {
      longest = run;
    }
  }

  return { current, longest };
}

/**
 * Maps a streak length to a visual flame tier (0 to 4).
 * @param {number} streak
 * @returns {number}
 */
function getStreakTier(streak) {
  if (streak >= 30) {
    return 4;
  }
  if (streak >= 7) {
    return 3;
  }
  if (streak >= 3) {
    return 2;
  }
  if (streak >= 1) {
    return 1;
  }
  return 0;
}

/**
 * Formats a day count with singular/plural unit.
 * @param {number} count
 * @returns {string}
 */
function formatDays(count) {
  return `${count} ${count === 1 ? "day" : "days"}`;
}

/**
 * Normalizes an array of raw habit records (used for JSON import and legacy localStorage).
 * @param {unknown} rawList
 * @returns {{ id: string, name: string, completedDates: string[], emoji: string, color: string, order: number }[] | null}
 */
function normalizeHabitsArray(rawList) {
  if (!Array.isArray(rawList)) {
    return null;
  }

  const seenIds = new Set();
  const normalized = [];

  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") {
      continue;
    }

    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!name) {
      continue;
    }

    let id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : generateId();
    while (seenIds.has(id)) {
      id = generateId();
    }
    seenIds.add(id);

    const rawDates = Array.isArray(entry.completedDates) ? entry.completedDates : [];
    const validDates = [
      ...new Set(
        rawDates.filter((date) => typeof date === "string" && parseDateToDayNumber(date) !== null)
      ),
    ].sort();

    const emoji =
      typeof entry.emoji === "string" && entry.emoji.trim() ? entry.emoji.trim() : DEFAULT_EMOJI;
    const color =
      typeof entry.color === "string" && VALID_COLOR_SET.has(entry.color)
        ? entry.color
        : DEFAULT_COLOR;
    const order =
      typeof entry.order === "number" && Number.isFinite(entry.order)
        ? entry.order
        : normalized.length;

    normalized.push({ id, name, completedDates: validDates, emoji, color, order });
  }

  return normalized;
}

/**
 * Reads any pre-existing localStorage habits without modifying or deleting them.
 * @returns {{ id: string, name: string, completedDates: string[], emoji: string, color: string, order: number }[]}
 */
function loadLegacyLocalHabits() {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    return normalizeHabitsArray(JSON.parse(raw)) || [];
  } catch {
    return [];
  }
}

/**
 * Executes a Firestore write while managing sync indicator and button busy state.
 * Releases the button immediately if offline so offline writes feel instant via local cache.
 * @param {Promise<unknown>} writePromise
 * @param {HTMLButtonElement | null} [buttonEl]
 * @param {string | null} [busyLabel]
 * @returns {Promise<boolean>}
 */
async function runCloudWrite(writePromise, buttonEl = null, busyLabel = null) {
  pendingWriteCount += 1;
  updateSyncIndicator();

  const originalLabel = buttonEl ? buttonEl.textContent : "";
  let released = false;

  const releaseButton = () => {
    if (released || !buttonEl) {
      return;
    }
    released = true;
    buttonEl.disabled = false;
    if (busyLabel && originalLabel !== null) {
      buttonEl.textContent = originalLabel;
    }
  };

  if (buttonEl && navigator.onLine) {
    buttonEl.disabled = true;
    if (busyLabel) {
      buttonEl.textContent = busyLabel;
    }
  }

  const onOffline = () => releaseButton();
  window.addEventListener("offline", onOffline, { once: true });

  if (!navigator.onLine) {
    // Firestore persists locally right away; let the user continue working offline.
    writePromise
      .catch((error) => showStatus(getFriendlyErrorMessage(error), "error"))
      .finally(() => {
        pendingWriteCount = Math.max(0, pendingWriteCount - 1);
        window.removeEventListener("offline", onOffline);
        updateSyncIndicator();
      });
    return true;
  }

  try {
    await writePromise;
    return true;
  } catch (error) {
    showStatus(getFriendlyErrorMessage(error), "error");
    return false;
  } finally {
    pendingWriteCount = Math.max(0, pendingWriteCount - 1);
    window.removeEventListener("offline", onOffline);
    releaseButton();
    updateSyncIndicator();
  }
}

/**
 * Returns the Firestore collection reference for a user's habits.
 * @param {string} uid
 */
function getUserHabitsCollection(uid) {
  return collection(db, "users", uid, "habits");
}

/**
 * Returns a Firestore document reference under users/{uid}/habits/{habitId}.
 * @param {string} uid
 * @param {string} habitId
 */
function getUserHabitDoc(uid, habitId) {
  return doc(db, "users", uid, "habits", habitId);
}

/**
 * Checks whether the one-time local data migration prompt should be shown for this user.
 * @param {string} uid
 */
function evaluateLocalImportBanner(uid) {
  let alreadyHandled = false;
  try {
    alreadyHandled = localStorage.getItem(`${MIGRATION_FLAG_PREFIX}${uid}`) === "1";
  } catch {
    alreadyHandled = false;
  }

  if (alreadyHandled) {
    localImportBanner.hidden = true;
    return;
  }

  const legacyHabits = loadLegacyLocalHabits();
  if (legacyHabits.length === 0) {
    localImportBanner.hidden = true;
    return;
  }

  const countWord = legacyHabits.length === 1 ? "habit" : "habits";
  localImportText.textContent = `Found ${legacyHabits.length} saved local ${countWord} in this browser. Your local copy will remain intact.`;
  localImportBanner.hidden = false;
}

/**
 * Marks the one-time local import offer as handled for the given user.
 * @param {string} uid
 */
function markLocalImportHandled(uid) {
  try {
    localStorage.setItem(`${MIGRATION_FLAG_PREFIX}${uid}`, "1");
  } catch {
    // Ignore storage write errors.
  }
  localImportBanner.hidden = true;
}

/**
 * Imports pre-existing localStorage habits into the user's Firestore collection without deleting local data.
 */
async function importLegacyLocalDataToCloud() {
  if (!currentUser) {
    return;
  }

  const legacyHabits = loadLegacyLocalHabits();
  if (legacyHabits.length === 0) {
    markLocalImportHandled(currentUser.uid);
    return;
  }

  const baseOrder = habits.reduce((max, h) => Math.max(max, h.order), -1) + 1;
  const batch = writeBatch(db);

  legacyHabits.forEach((habit, index) => {
    const newId = generateId();
    const ref = getUserHabitDoc(currentUser.uid, newId);
    batch.set(ref, {
      name: habit.name,
      emoji: habit.emoji,
      color: habit.color,
      order: baseOrder + index,
      completedDates: habit.completedDates,
      createdAt: serverTimestamp(),
    });
  });

  const ok = await runCloudWrite(batch.commit(), localImportBtn, "Importing...");
  if (ok) {
    markLocalImportHandled(currentUser.uid);
    const word = legacyHabits.length === 1 ? "habit" : "habits";
    showStatus(`Imported ${legacyHabits.length} local ${word} to your account.`);
  }
}

/**
 * Updates the animated daily progress ring and summary text.
 */
function updateDailyProgress() {
  const todayIso = getTodayInfo().iso;
  const total = habits.length;
  const completedToday = habits.filter((h) => h.completedDates.includes(todayIso)).length;
  const ratio = total > 0 ? completedToday / total : 0;
  const percent = Math.round(ratio * 100);

  progressRingCircle.style.strokeDasharray = String(PROGRESS_RING_CIRCUMFERENCE);
  progressRingCircle.style.strokeDashoffset = String(
    PROGRESS_RING_CIRCUMFERENCE * (1 - ratio)
  );
  progressPercent.textContent = `${percent}%`;
  progressSummary.textContent = `${completedToday} of ${total} ${
    total === 1 ? "habit" : "habits"
  } done today`;

  const allDone = total > 0 && completedToday === total;
  progressCard.classList.toggle("is-complete", allDone);

  if (total === 0) {
    progressSubtext.textContent = "Add your first habit below to get started.";
  } else if (allDone) {
    progressSubtext.textContent = "All habits completed for today—amazing consistency!";
  } else {
    const remaining = total - completedToday;
    progressSubtext.textContent = `${remaining} ${remaining === 1 ? "habit" : "habits"} remaining today.`;
  }
}

/**
 * Renders color swatch buttons inside a container and wires selection.
 * @param {HTMLElement} container
 * @param {string} activeColor
 * @param {(color: string) => void} onSelect
 */
function renderColorSwatches(container, activeColor, onSelect) {
  const fragment = document.createDocumentFragment();

  for (const color of HABIT_COLORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "color-swatch";
    btn.style.backgroundColor = color.value;
    btn.dataset.color = color.value;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-label", `${color.name} color`);
    const isSelected = color.value === activeColor;
    btn.classList.toggle("is-selected", isSelected);
    btn.setAttribute("aria-checked", String(isSelected));
    btn.addEventListener("click", () => {
      for (const sibling of container.querySelectorAll(".color-swatch")) {
        const selected = sibling === btn;
        sibling.classList.toggle("is-selected", selected);
        sibling.setAttribute("aria-checked", String(selected));
      }
      onSelect(color.value);
    });
    fragment.appendChild(btn);
  }

  container.replaceChildren(fragment);
}

/**
 * Initializes the new-habit emoji popover and color swatches.
 */
function initNewHabitPickers() {
  const fragment = document.createDocumentFragment();
  for (const emoji of HABIT_EMOJIS) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "emoji-option";
    if (emoji === selectedNewEmoji) {
      option.classList.add("is-selected");
    }
    option.textContent = emoji;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(emoji === selectedNewEmoji));
    option.addEventListener("click", () => {
      selectedNewEmoji = emoji;
      newEmojiBtn.textContent = emoji;
      for (const btn of emojiPopover.querySelectorAll(".emoji-option")) {
        const active = btn === option;
        btn.classList.toggle("is-selected", active);
        btn.setAttribute("aria-selected", String(active));
      }
      emojiPopover.hidden = true;
      newEmojiBtn.setAttribute("aria-expanded", "false");
    });
    fragment.appendChild(option);
  }
  emojiPopover.replaceChildren(fragment);

  renderColorSwatches(newColorSwatches, selectedNewColor, (color) => {
    selectedNewColor = color;
  });
}

/**
 * Spawns a lightweight confetti burst originating from an element's position.
 * @param {HTMLElement | null} originEl
 * @param {string} accentColor
 */
function triggerConfettiBurst(originEl, accentColor) {
  if (!originEl || prefersReducedMotion()) {
    return;
  }

  const rect = originEl.getBoundingClientRect();
  const originX = rect.left + rect.width / 2;
  const originY = rect.top + rect.height / 2;
  const colors = [accentColor, "#f59e0b", "#10b981", "#ec4899", "#38bdf8"];

  const count = 14;
  for (let i = 0; i < count; i += 1) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const distance = 26 + Math.random() * 34;
    const tx = Math.cos(angle) * distance;
    const ty = Math.sin(angle) * distance - 12;

    piece.style.left = `${originX}px`;
    piece.style.top = `${originY}px`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.setProperty("--tx", `${tx.toFixed(1)}px`);
    piece.style.setProperty("--ty", `${ty.toFixed(1)}px`);
    piece.style.setProperty("--rot", `${Math.round(Math.random() * 360)}deg`);

    confettiLayer.appendChild(piece);
    window.setTimeout(() => piece.remove(), 760);
  }
}

/**
 * Creates an inline SVG flame icon for the streak badge.
 * @returns {SVGSVGElement}
 */
function createFlameIcon() {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "flame-icon");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(svgNS, "path");
  path.setAttribute(
    "d",
    "M12.7 2.3c.3 2.5-.6 4.4-2.1 5.9-.5.5-1.1 1-1.6 1.6-.2-1-.1-2 .3-2.9-2.4 1.5-4.3 4.1-4.3 7.1 0 4.1 3.1 7.4 7 7.4s7-3.3 7-7.4c0-4.4-2.9-8.8-6.3-11.7zm-.7 16.3c-1.8 0-3.2-1.4-3.2-3.2 0-1.4.8-2.6 2-3.4.2.9.8 1.6 1.5 2.1.7-.7 1.1-1.6 1-2.7 1.2 1 1.9 2.4 1.9 4 0 1.8-1.4 3.2-3.2 3.2z"
  );
  svg.appendChild(path);
  return svg;
}

/**
 * Updates the current and longest streak display inside a habit list item.
 * @param {HTMLLIElement} item
 * @param {string[]} completedDates
 * @param {string} referenceDateIso
 * @returns {{ current: number, longest: number }}
 */
function updateStreakDisplay(item, completedDates, referenceDateIso) {
  const streaks = calculateStreaks(completedDates, referenceDateIso);
  const badge = item.querySelector(".streak-badge");
  const currentText = item.querySelector(".habit-current-streak");
  const longestSpan = item.querySelector(".habit-longest-streak");

  if (badge) {
    badge.dataset.tier = String(getStreakTier(streaks.current));
  }
  if (currentText) {
    currentText.textContent = `${formatDays(streaks.current)} streak`;
  }
  if (longestSpan) {
    longestSpan.textContent = `Longest: ${formatDays(streaks.longest)}`;
  }

  return streaks;
}

/**
 * Returns metadata for the last `count` local calendar days ending today.
 * @param {number} count
 * @returns {{ iso: string, weekday: string, dayNum: number, fullLabel: string, isToday: boolean }[]}
 */
function getLastNDays(count) {
  const now = new Date();
  const days = [];

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    days.push({
      iso: formatLocalIsoDate(date),
      weekday: date.toLocaleDateString(undefined, { weekday: "short" }),
      dayNum: date.getDate(),
      fullLabel: date.toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      }),
      isToday: offset === 0,
    });
  }

  return days;
}

/**
 * Updates a habit's completion state for a date in Firestore + UI.
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string, order: number }} habit
 * @param {HTMLLIElement} item
 * @param {string} dateIso
 * @param {boolean} isCompleted
 * @param {string} todayIso
 * @param {HTMLElement | null} [burstOrigin]
 */
function setHabitDateCompleted(habit, item, dateIso, isCompleted, todayIso, burstOrigin = null) {
  if (!currentUser) {
    return;
  }

  const prevStreaks = calculateStreaks(habit.completedDates, todayIso);
  const nextDates = isCompleted
    ? habit.completedDates.includes(dateIso)
      ? [...habit.completedDates]
      : [...habit.completedDates, dateIso].sort()
    : habit.completedDates.filter((date) => date !== dateIso);

  habit.completedDates = nextDates;

  const checkbox = item.querySelector(".habit-checkbox");
  if (dateIso === todayIso) {
    if (checkbox instanceof HTMLInputElement) {
      checkbox.checked = isCompleted;
      if (isCompleted && !prefersReducedMotion()) {
        checkbox.classList.remove("is-popping");
        void checkbox.offsetWidth;
        checkbox.classList.add("is-popping");
        window.setTimeout(() => checkbox.classList.remove("is-popping"), 340);
      }
    }
    item.classList.toggle("completed", isCompleted);

    if (isCompleted) {
      triggerConfettiBurst(burstOrigin || checkbox, habit.color);
    }
  }

  const dayButton = item.querySelector(`.day-toggle[data-date="${dateIso}"]`);
  if (dayButton instanceof HTMLButtonElement) {
    dayButton.classList.toggle("completed", isCompleted);
    dayButton.setAttribute("aria-pressed", String(isCompleted));
  }

  const nextStreaks = updateStreakDisplay(item, nextDates, todayIso);
  if (
    isCompleted &&
    nextStreaks.current > prevStreaks.current &&
    STREAK_MILESTONES.has(nextStreaks.current)
  ) {
    showStatus(
      `🔥 ${nextStreaks.current}-day streak milestone on "${habit.name}"! Keep it going!`,
      "milestone"
    );
  }

  updateDailyProgress();
  renderHeatmap();
  if (selectedHeatmapDate) {
    renderHeatmapDetail(selectedHeatmapDate);
  }

  runCloudWrite(
    updateDoc(getUserHabitDoc(currentUser.uid, habit.id), {
      completedDates: nextDates,
    })
  );
}

/**
 * Builds the 7-day clickable button row for a habit item.
 * @param {{ id: string, name: string, completedDates: string[] }} habit
 * @param {{ iso: string, weekday: string, dayNum: number, fullLabel: string, isToday: boolean }[]} recentDays
 * @returns {HTMLDivElement}
 */
function createRecentDaysRow(habit, recentDays) {
  const daysRow = document.createElement("div");
  daysRow.className = "habit-days";
  daysRow.setAttribute("role", "group");
  daysRow.setAttribute("aria-label", `Last ${recentDays.length} days for "${habit.name}"`);

  for (const day of recentDays) {
    const isCompleted = habit.completedDates.includes(day.iso);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "day-toggle";
    if (day.isToday) {
      button.classList.add("is-today");
    }
    if (isCompleted) {
      button.classList.add("completed");
    }
    button.dataset.date = day.iso;
    button.setAttribute("aria-pressed", String(isCompleted));
    button.setAttribute("aria-label", `Toggle "${habit.name}" for ${day.fullLabel}`);
    button.title = day.isToday ? `Today (${day.fullLabel})` : day.fullLabel;

    const weekdaySpan = document.createElement("span");
    weekdaySpan.className = "day-toggle-weekday";
    weekdaySpan.textContent = day.weekday;

    const numSpan = document.createElement("span");
    numSpan.className = "day-toggle-num";
    numSpan.textContent = String(day.dayNum);

    button.append(weekdaySpan, numSpan);
    daysRow.appendChild(button);
  }

  return daysRow;
}

/**
 * Builds the top bar for a habit card.
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 * @param {{ iso: string, label: string }} today
 * @returns {HTMLDivElement}
 */
function createHabitTopBar(habit, today) {
  const isCompletedToday = habit.completedDates.includes(today.iso);

  const topRow = document.createElement("div");
  topRow.className = "habit-top";

  const dragHandle = document.createElement("button");
  dragHandle.type = "button";
  dragHandle.className = "drag-handle";
  dragHandle.textContent = "⋮⋮";
  dragHandle.setAttribute("aria-label", `Reorder "${habit.name}" (drag or use Up/Down arrows)`);
  dragHandle.title = "Drag to reorder";

  const badgeBtn = document.createElement("button");
  badgeBtn.type = "button";
  badgeBtn.className = "habit-badge-btn";
  badgeBtn.textContent = habit.emoji;
  badgeBtn.setAttribute("aria-label", `Customize icon and color for "${habit.name}"`);
  badgeBtn.title = "Change icon or color";

  const label = document.createElement("label");
  label.className = "habit-check";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "habit-checkbox";
  checkbox.dataset.date = today.iso;
  checkbox.checked = isCompletedToday;
  checkbox.setAttribute("aria-label", `Mark "${habit.name}" as done for today (${today.label})`);

  const nameSpan = document.createElement("span");
  nameSpan.className = "habit-name";
  nameSpan.textContent = habit.name;

  label.append(checkbox, nameSpan);

  const actions = document.createElement("div");
  actions.className = "habit-actions";

  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "action-button edit-button";
  editButton.textContent = "Edit";
  editButton.setAttribute("aria-label", `Edit "${habit.name}"`);

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "action-button delete-button";
  deleteButton.textContent = "Delete";
  deleteButton.setAttribute("aria-label", `Delete "${habit.name}"`);

  actions.append(editButton, deleteButton);
  topRow.append(dragHandle, badgeBtn, label, actions);
  return topRow;
}

/**
 * Toggles an inline icon & color customization panel inside a habit card.
 * @param {HTMLLIElement} item
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 */
function toggleCustomizePanel(item, habit) {
  if (!currentUser) {
    return;
  }

  const existing = item.querySelector(".customize-panel");
  if (existing) {
    existing.remove();
    return;
  }

  const panel = document.createElement("div");
  panel.className = "customize-panel";

  const emojiRow = document.createElement("div");
  emojiRow.className = "customize-emojis";
  for (const emoji of HABIT_EMOJIS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "emoji-option";
    btn.classList.toggle("is-selected", emoji === habit.emoji);
    btn.textContent = emoji;
    btn.setAttribute("aria-label", `Use ${emoji} icon`);
    btn.addEventListener("click", () => {
      habit.emoji = emoji;
      const badgeBtn = item.querySelector(".habit-badge-btn");
      if (badgeBtn) {
        badgeBtn.textContent = emoji;
      }
      for (const sibling of emojiRow.querySelectorAll(".emoji-option")) {
        sibling.classList.toggle("is-selected", sibling === btn);
      }
      if (selectedHeatmapDate) {
        renderHeatmapDetail(selectedHeatmapDate);
      }
      runCloudWrite(
        updateDoc(getUserHabitDoc(currentUser.uid, habit.id), { emoji })
      );
    });
    emojiRow.appendChild(btn);
  }

  const colorRow = document.createElement("div");
  colorRow.className = "color-picker-row";
  colorRow.setAttribute("role", "radiogroup");
  colorRow.setAttribute("aria-label", `Color for "${habit.name}"`);
  renderColorSwatches(colorRow, habit.color, (color) => {
    habit.color = color;
    item.style.setProperty("--habit-color", color);
    if (selectedHeatmapDate) {
      renderHeatmapDetail(selectedHeatmapDate);
    }
    runCloudWrite(
      updateDoc(getUserHabitDoc(currentUser.uid, habit.id), { color })
    );
  });

  panel.append(emojiRow, colorRow);
  const daysRow = item.querySelector(".habit-days");
  item.insertBefore(panel, daysRow);
}

/**
 * Switches a habit card into inline rename mode.
 * @param {HTMLLIElement} item
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 */
function startEditingHabit(item, habit) {
  if (!currentUser) {
    return;
  }

  const existingTop = item.querySelector(".habit-top");
  if (!existingTop) {
    return;
  }

  item.draggable = false;

  const editForm = document.createElement("form");
  editForm.className = "habit-top edit-form";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "edit-input";
  input.value = habit.name;
  input.setAttribute("aria-label", `Rename "${habit.name}"`);

  const actions = document.createElement("div");
  actions.className = "habit-actions";

  const saveButton = document.createElement("button");
  saveButton.type = "submit";
  saveButton.className = "action-button save-button";
  saveButton.textContent = "Save";

  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.className = "action-button cancel-button";
  cancelButton.textContent = "Cancel";

  actions.append(saveButton, cancelButton);
  editForm.append(input, actions);

  const cancelEdit = () => {
    item.draggable = true;
    editForm.replaceWith(createHabitTopBar(habit, getTodayInfo()));
  };

  editForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nextName = input.value.trim();
    if (!nextName) {
      input.focus();
      showStatus("Habit name cannot be empty.", "error");
      return;
    }

    habit.name = nextName;
    cancelButton.disabled = true;
    input.disabled = true;

    const ok = await runCloudWrite(
      updateDoc(getUserHabitDoc(currentUser.uid, habit.id), { name: nextName }),
      saveButton,
      "Saving..."
    );

    if (ok) {
      const updatedItem = createHabitElement(
        habit,
        getTodayInfo(),
        getLastNDays(RECENT_DAYS_COUNT)
      );
      item.replaceWith(updatedItem);
      if (selectedHeatmapDate) {
        renderHeatmapDetail(selectedHeatmapDate);
      }
    } else {
      cancelButton.disabled = false;
      input.disabled = false;
    }
  });

  cancelButton.addEventListener("click", cancelEdit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      cancelEdit();
    }
  });

  existingTop.replaceWith(editForm);
  input.focus();
  input.select();
}

/**
 * Builds a complete habit list item element.
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 * @param {{ iso: string, label: string }} today
 * @param {{ iso: string, weekday: string, dayNum: number, fullLabel: string, isToday: boolean }[]} recentDays
 * @param {boolean} [animateEnter]
 * @returns {HTMLLIElement}
 */
function createHabitElement(habit, today, recentDays, animateEnter = false) {
  const isCompletedToday = habit.completedDates.includes(today.iso);

  const item = document.createElement("li");
  item.className = "habit-item";
  if (animateEnter && !prefersReducedMotion()) {
    item.classList.add("is-entering");
  }
  item.draggable = true;
  item.dataset.id = habit.id;
  item.style.setProperty("--habit-color", habit.color);
  item.classList.toggle("completed", isCompletedToday);

  const topRow = createHabitTopBar(habit, today);
  const daysRow = createRecentDaysRow(habit, recentDays);

  const streaks = document.createElement("div");
  streaks.className = "habit-streaks";

  const badge = document.createElement("span");
  badge.className = "streak-badge";
  badge.dataset.tier = "0";
  const currentSpan = document.createElement("span");
  currentSpan.className = "habit-current-streak";
  badge.append(createFlameIcon(), currentSpan);

  const longestSpan = document.createElement("span");
  longestSpan.className = "habit-longest-streak";

  streaks.append(badge, longestSpan);

  item.append(topRow, daysRow, streaks);
  updateStreakDisplay(item, habit.completedDates, today.iso);
  return item;
}

/**
 * Updates an existing habit card element in-place so focus and animations stay intact.
 * @param {HTMLLIElement} item
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 * @param {{ iso: string, label: string }} today
 * @param {{ iso: string, weekday: string, dayNum: number, fullLabel: string, isToday: boolean }[]} recentDays
 */
function updateHabitElementInPlace(item, habit, today, recentDays) {
  const isCompletedToday = habit.completedDates.includes(today.iso);
  item.style.setProperty("--habit-color", habit.color);
  item.classList.toggle("completed", isCompletedToday);

  const badgeBtn = item.querySelector(".habit-badge-btn");
  if (badgeBtn) {
    badgeBtn.textContent = habit.emoji;
    badgeBtn.setAttribute("aria-label", `Customize icon and color for "${habit.name}"`);
  }

  const checkbox = item.querySelector(".habit-checkbox");
  if (checkbox instanceof HTMLInputElement) {
    checkbox.checked = isCompletedToday;
    checkbox.dataset.date = today.iso;
    checkbox.setAttribute("aria-label", `Mark "${habit.name}" as done for today (${today.label})`);
  }

  const nameSpan = item.querySelector(".habit-name");
  if (nameSpan) {
    nameSpan.textContent = habit.name;
  }

  const existingDays = item.querySelector(".habit-days");
  if (existingDays) {
    existingDays.replaceWith(createRecentDaysRow(habit, recentDays));
  }

  updateStreakDisplay(item, habit.completedDates, today.iso);
}

/**
 * Renders all habits into the list element, reusing existing cards when possible.
 */
function renderHabits() {
  const today = getTodayInfo();
  const recentDays = getLastNDays(RECENT_DAYS_COUNT);
  const existingById = new Map();

  for (const child of habitList.children) {
    if (child instanceof HTMLLIElement && child.dataset.id) {
      existingById.set(child.dataset.id, child);
    }
  }

  const fragment = document.createDocumentFragment();
  for (const habit of habits) {
    const existing = existingById.get(habit.id);
    if (existing && !existing.querySelector(".edit-form")) {
      updateHabitElementInPlace(existing, habit, today, recentDays);
      fragment.appendChild(existing);
    } else {
      const animateEnter = habit.id === pendingEnterHabitId;
      fragment.appendChild(createHabitElement(habit, today, recentDays, animateEnter));
    }
  }
  pendingEnterHabitId = null;

  habitList.replaceChildren(fragment);
  updateDailyProgress();
}

/**
 * Updates `habits` order from the DOM and persists changed `order` fields to Firestore.
 */
function syncHabitOrderFromDom() {
  if (!currentUser) {
    return;
  }

  const byId = new Map(habits.map((h) => [h.id, h]));
  const ordered = [];

  for (const child of habitList.children) {
    if (child instanceof HTMLElement && child.dataset.id) {
      const habit = byId.get(child.dataset.id);
      if (habit) {
        ordered.push(habit);
      }
    }
  }

  if (ordered.length !== habits.length) {
    return;
  }

  const batch = writeBatch(db);
  let hasChanges = false;

  ordered.forEach((habit, index) => {
    if (habit.order !== index) {
      habit.order = index;
      hasChanges = true;
      batch.update(getUserHabitDoc(currentUser.uid, habit.id), { order: index });
    }
  });

  habits = ordered;
  if (hasChanges) {
    runCloudWrite(batch.commit());
  }
}

/**
 * Moves a habit item vertically relative to pointer Y during drag/touch reorder.
 * @param {HTMLLIElement} draggedItem
 * @param {number} clientY
 */
function repositionDraggedItem(draggedItem, clientY) {
  const siblings = [...habitList.querySelectorAll(".habit-item")].filter(
    (el) => el !== draggedItem
  );

  for (const sibling of siblings) {
    const rect = sibling.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    if (clientY < midpoint) {
      if (sibling.previousElementSibling !== draggedItem) {
        habitList.insertBefore(draggedItem, sibling);
      }
      return;
    }
  }

  if (habitList.lastElementChild !== draggedItem) {
    habitList.appendChild(draggedItem);
  }
}

/**
 * Counts how many habits were completed on each YYYY-MM-DD date.
 * @returns {Map<string, number>}
 */
function getCompletionCountsByDate() {
  const counts = new Map();

  for (const habit of habits) {
    const uniqueDates = new Set(habit.completedDates);
    for (const dateIso of uniqueDates) {
      counts.set(dateIso, (counts.get(dateIso) || 0) + 1);
    }
  }

  return counts;
}

/**
 * Maps a daily completion count to a 0-4 shading level.
 * @param {number} count
 * @param {number} scaleMax
 * @returns {number}
 */
function getHeatmapLevel(count, scaleMax) {
  if (count <= 0) {
    return 0;
  }
  return Math.min(4, Math.max(1, Math.ceil((count / scaleMax) * 4)));
}

/**
 * Builds the 12-month local date range aligned to start on a Sunday and end today.
 * @returns {{ days: { date: Date, iso: string }[], weeks: number }}
 */
function getHeatmapRange() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const oneYearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
  const start = new Date(
    oneYearAgo.getFullYear(),
    oneYearAgo.getMonth(),
    oneYearAgo.getDate() - oneYearAgo.getDay()
  );

  const days = [];
  for (let offset = 0; ; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    if (date > today) {
      break;
    }
    days.push({ date, iso: formatLocalIsoDate(date) });
  }

  return {
    days,
    weeks: Math.ceil(days.length / 7),
  };
}

/**
 * Computes column-aligned month labels so adjacent months never overlap.
 * @param {{ date: Date, iso: string }[]} days
 * @param {number} weeks
 * @returns {{ col: number, label: string }[]}
 */
function buildMonthLabels(days, weeks) {
  const labels = [];

  for (let col = 0; col < weeks; col += 1) {
    const colDays = days.slice(col * 7, (col + 1) * 7);
    const firstOfMonth = colDays.find((entry) => entry.date.getDate() === 1);
    if (firstOfMonth) {
      labels.push({
        col,
        label: firstOfMonth.date.toLocaleDateString(undefined, { month: "short" }),
      });
    }
  }

  if (days.length > 0) {
    const firstLabelCol = labels.length > 0 ? labels[0].col : Infinity;
    if (firstLabelCol >= 3) {
      labels.unshift({
        col: 0,
        label: days[0].date.toLocaleDateString(undefined, { month: "short" }),
      });
    }
  }

  return labels;
}

/**
 * Formats the tooltip text for a heatmap square.
 * @param {Date} date
 * @param {number} count
 * @returns {string}
 */
function formatHeatmapTooltip(date, count) {
  const dateLabel = date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const habitWord = count === 1 ? "habit" : "habits";
  return `${dateLabel} — ${count} ${habitWord} completed`;
}

/**
 * Renders the 12-month GitHub-style activity heatmap.
 */
function renderHeatmap() {
  const countsByDate = getCompletionCountsByDate();
  const { days, weeks } = getHeatmapRange();

  let maxInRange = 0;
  for (const { iso } of days) {
    const count = countsByDate.get(iso) || 0;
    if (count > maxInRange) {
      maxInRange = count;
    }
  }
  const scaleMax = Math.max(habits.length, maxInRange, 1);

  heatmapMonths.style.setProperty("--weeks", String(weeks));

  const monthFragment = document.createDocumentFragment();
  for (const { col, label } of buildMonthLabels(days, weeks)) {
    const span = document.createElement("span");
    span.className = "heatmap-month-label";
    span.style.gridColumn = String(col + 1);
    span.textContent = label;
    monthFragment.appendChild(span);
  }
  heatmapMonths.replaceChildren(monthFragment);

  const cellFragment = document.createDocumentFragment();
  for (const { date, iso } of days) {
    const count = countsByDate.get(iso) || 0;
    const level = getHeatmapLevel(count, scaleMax);
    const tooltipText = formatHeatmapTooltip(date, count);

    const cell = document.createElement("div");
    cell.className = "heatmap-cell";
    if (iso === selectedHeatmapDate) {
      cell.classList.add("is-selected");
    }
    cell.setAttribute("role", "gridcell");
    cell.tabIndex = 0;
    cell.dataset.date = iso;
    cell.dataset.count = String(count);
    cell.dataset.level = String(level);
    cell.dataset.tooltip = tooltipText;
    cell.setAttribute("aria-label", tooltipText);
    cellFragment.appendChild(cell);
  }
  heatmapGrid.replaceChildren(cellFragment);
  heatmapTooltip.hidden = true;
}

/**
 * Renders the day detail panel listing habits completed on `dateIso`.
 * @param {string} dateIso
 */
function renderHeatmapDetail(dateIso) {
  selectedHeatmapDate = dateIso;
  const completedHabits = habits.filter((h) => h.completedDates.includes(dateIso));
  const friendlyDate = formatDisplayDate(dateIso);

  heatmapDetailTitle.textContent = `${friendlyDate} (${completedHabits.length} completed)`;

  const fragment = document.createDocumentFragment();
  if (completedHabits.length === 0) {
    const empty = document.createElement("li");
    empty.className = "heatmap-detail-empty";
    empty.textContent = "No habits completed on this day.";
    fragment.appendChild(empty);
  } else {
    for (const habit of completedHabits) {
      const li = document.createElement("li");
      li.className = "heatmap-detail-item";
      li.style.setProperty("--habit-color", habit.color);
      li.textContent = `${habit.emoji} ${habit.name}`;
      fragment.appendChild(li);
    }
  }

  heatmapDetailList.replaceChildren(fragment);
  heatmapDetail.hidden = false;

  for (const cell of heatmapGrid.querySelectorAll(".heatmap-cell")) {
    cell.classList.toggle("is-selected", cell.dataset.date === dateIso);
  }
}

/**
 * Closes the heatmap day detail panel.
 */
function closeHeatmapDetail() {
  selectedHeatmapDate = null;
  heatmapDetail.hidden = true;
  for (const cell of heatmapGrid.querySelectorAll(".heatmap-cell.is-selected")) {
    cell.classList.remove("is-selected");
  }
}

/**
 * Positions and displays the hover tooltip for a heatmap square.
 * @param {HTMLElement} cell
 */
function showHeatmapTooltip(cell) {
  const text = cell.dataset.tooltip;
  if (!text) {
    return;
  }

  heatmapTooltip.textContent = text;
  heatmapTooltip.hidden = false;

  const cellRect = cell.getBoundingClientRect();
  const sectionRect = heatmapSection.getBoundingClientRect();
  const tipRect = heatmapTooltip.getBoundingClientRect();

  const rawLeft = cellRect.left - sectionRect.left + cellRect.width / 2 - tipRect.width / 2;
  const maxLeft = Math.max(4, sectionRect.width - tipRect.width - 4);
  const clampedLeft = Math.max(4, Math.min(rawLeft, maxLeft));

  let top = cellRect.top - sectionRect.top - tipRect.height - 8;
  if (top < 4) {
    top = cellRect.bottom - sectionRect.top + 8;
  }

  heatmapTooltip.style.left = `${clampedLeft}px`;
  heatmapTooltip.style.top = `${top}px`;
}

/**
 * Hides the heatmap tooltip.
 */
function hideHeatmapTooltip() {
  heatmapTooltip.hidden = true;
}

/**
 * Exports all cloud habits as a downloadable JSON backup file.
 */
function exportDataAsJson() {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    habits,
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `habit-tracker-backup-${getTodayInfo().iso}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  showStatus(`Exported ${habits.length} ${habits.length === 1 ? "habit" : "habits"}.`);
}

/**
 * Imports habit data from a JSON string into Cloud Firestore, replacing current cloud habits.
 * @param {string} jsonText
 */
async function importDataFromJson(jsonText) {
  if (!currentUser) {
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    showStatus("Could not import: file is not valid JSON.", "error");
    return;
  }

  const candidateList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray(parsed.habits)
      ? parsed.habits
      : null;

  const importedHabits = normalizeHabitsArray(candidateList);
  if (importedHabits === null) {
    showStatus("Could not import: unrecognized habit backup format.", "error");
    return;
  }

  const batch = writeBatch(db);
  const importedIds = new Set(importedHabits.map((h) => h.id));

  for (const existing of habits) {
    if (!importedIds.has(existing.id)) {
      batch.delete(getUserHabitDoc(currentUser.uid, existing.id));
    }
  }

  importedHabits.forEach((habit, index) => {
    batch.set(getUserHabitDoc(currentUser.uid, habit.id), {
      name: habit.name,
      emoji: habit.emoji,
      color: habit.color,
      order: index,
      completedDates: habit.completedDates,
      createdAt: serverTimestamp(),
    });
  });

  const ok = await runCloudWrite(batch.commit(), importButton, "Importing...");
  if (ok) {
    showStatus(
      `Imported ${importedHabits.length} ${importedHabits.length === 1 ? "habit" : "habits"}.`
    );
  }
}

/**
 * Subscribes to real-time Firestore updates for the signed-in user's habits.
 * @param {string} uid
 */
function subscribeToUserHabits(uid) {
  if (unsubscribeHabits) {
    unsubscribeHabits();
    unsubscribeHabits = null;
  }

  hasLoadedInitialSnapshot = false;
  habitsLoading.hidden = false;
  habitList.classList.add("is-loading");
  updateSyncIndicator();

  const habitsQuery = query(getUserHabitsCollection(uid), orderBy("order", "asc"));

  unsubscribeHabits = onSnapshot(
    habitsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      hasLoadedInitialSnapshot = true;
      habitsLoading.hidden = true;
      habitList.classList.remove("is-loading");
      snapshotHasPendingWrites = snapshot.metadata.hasPendingWrites;
      snapshotFromCache = snapshot.metadata.fromCache;
      updateSyncIndicator();

      habits = snapshot.docs.map((docSnap, index) => {
        const data = docSnap.data() || {};
        const validDates = Array.isArray(data.completedDates)
          ? [
              ...new Set(
                data.completedDates.filter(
                  (d) => typeof d === "string" && parseDateToDayNumber(d) !== null
                )
              ),
            ].sort()
          : [];

        return {
          id: docSnap.id,
          name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Untitled habit",
          emoji: typeof data.emoji === "string" && data.emoji.trim() ? data.emoji.trim() : DEFAULT_EMOJI,
          color:
            typeof data.color === "string" && VALID_COLOR_SET.has(data.color)
              ? data.color
              : DEFAULT_COLOR,
          order: typeof data.order === "number" && Number.isFinite(data.order) ? data.order : index,
          completedDates: validDates,
        };
      });

      const isEditingOrDragging =
        Boolean(habitList.querySelector(".edit-form")) || draggedHabitId !== null;
      if (!isEditingOrDragging) {
        renderHabits();
      } else {
        updateDailyProgress();
      }

      renderHeatmap();
      if (selectedHeatmapDate) {
        renderHeatmapDetail(selectedHeatmapDate);
      }
    },
    (error) => {
      hasLoadedInitialSnapshot = true;
      habitsLoading.hidden = true;
      habitList.classList.remove("is-loading");
      updateSyncIndicator();
      showStatus(getFriendlyErrorMessage(error), "error");
    }
  );
}

/**
 * Switches between Sign In and Create Account modes on the login screen.
 * @param {"signin" | "signup"} mode
 */
function setAuthMode(mode) {
  authMode = mode;
  const isSignUp = mode === "signup";
  authModeSignInBtn.classList.toggle("is-active", !isSignUp);
  authModeSignUpBtn.classList.toggle("is-active", isSignUp);
  authModeSignInBtn.setAttribute("aria-selected", String(!isSignUp));
  authModeSignUpBtn.setAttribute("aria-selected", String(isSignUp));
  authPasswordInput.autocomplete = isSignUp ? "new-password" : "current-password";
  authSubmitBtn.textContent = isSignUp ? "Create account" : "Sign in";
  setAuthError("");
}

/**
 * Toggles disabled/loading state on all login controls during authentication.
 * @param {boolean} isBusy
 * @param {"google" | "email" | null} [source]
 */
function setAuthBusy(isBusy, source = null) {
  googleSignInBtn.disabled = isBusy;
  authSubmitBtn.disabled = isBusy;
  authEmailInput.disabled = isBusy;
  authPasswordInput.disabled = isBusy;
  authModeSignInBtn.disabled = isBusy;
  authModeSignUpBtn.disabled = isBusy;

  if (isBusy && source === "google") {
    googleSignInLabel.textContent = "Signing in...";
  } else {
    googleSignInLabel.textContent = "Sign in with Google";
  }

  if (isBusy && source === "email") {
    authSubmitBtn.textContent = authMode === "signup" ? "Creating account..." : "Signing in...";
  } else {
    authSubmitBtn.textContent = authMode === "signup" ? "Create account" : "Sign in";
  }
}

// Auth Event Listeners
authModeSignInBtn.addEventListener("click", () => setAuthMode("signin"));
authModeSignUpBtn.addEventListener("click", () => setAuthMode("signup"));

googleSignInBtn.addEventListener("click", async () => {
  setAuthError("");
  setAuthBusy(true, "google");
  try {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  } catch (error) {
    setAuthError(getFriendlyErrorMessage(error));
  } finally {
    setAuthBusy(false);
  }
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthError("");

  const email = authEmailInput.value.trim();
  const password = authPasswordInput.value;
  if (!email || password.length < 6) {
    setAuthError("Please enter a valid email and a password of at least 6 characters.");
    return;
  }

  setAuthBusy(true, "email");
  try {
    if (authMode === "signup") {
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    setAuthError(getFriendlyErrorMessage(error));
  } finally {
    setAuthBusy(false);
  }
});

signoutButton.addEventListener("click", async () => {
  signoutButton.disabled = true;
  try {
    await signOut(auth);
  } catch (error) {
    showStatus(getFriendlyErrorMessage(error), "error");
  } finally {
    signoutButton.disabled = false;
  }
});

// Listen for Firebase Auth session changes
onAuthStateChanged(auth, (user) => {
  authLoading.hidden = true;
  currentUser = user;

  if (!user) {
    if (unsubscribeHabits) {
      unsubscribeHabits();
      unsubscribeHabits = null;
    }
    habits = [];
    selectedHeatmapDate = null;
    heatmapDetail.hidden = true;
    localImportBanner.hidden = true;
    habitList.replaceChildren();
    appShell.hidden = true;
    authScreen.hidden = false;
    setAuthError("");
    authPasswordInput.value = "";
    return;
  }

  authScreen.hidden = true;
  appShell.hidden = false;
  userBadge.textContent = user.displayName || user.email || "Signed-in user";
  userBadge.title = user.email || user.displayName || "";

  updateGreetingAndQuote();
  evaluateLocalImportBanner(user.uid);
  subscribeToUserHabits(user.uid);
});

// Local Migration Banner Listeners
localImportBtn.addEventListener("click", importLegacyLocalDataToCloud);
localImportDismiss.addEventListener("click", () => {
  if (currentUser) {
    markLocalImportHandled(currentUser.uid);
  }
});

// Theme Toggle Buttons (both Login Screen and App Header)
for (const btn of themeToggleButtons) {
  btn.addEventListener("click", () => {
    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    saveTheme(next);
  });
}

// Network Online/Offline Status
window.addEventListener("online", updateSyncIndicator);
window.addEventListener("offline", updateSyncIndicator);

// Export & Import JSON
exportButton.addEventListener("click", exportDataAsJson);

importButton.addEventListener("click", () => {
  importFileInput.click();
});

importFileInput.addEventListener("change", () => {
  const file = importFileInput.files && importFileInput.files[0];
  importFileInput.value = "";
  if (!file) {
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === "string") {
      importDataFromJson(reader.result);
    } else {
      showStatus("Could not read the selected file.", "error");
    }
  };
  reader.onerror = () => {
    showStatus("Failed to read the selected file.", "error");
  };
  reader.readAsText(file);
});

// New-Habit Emoji Popover
newEmojiBtn.addEventListener("click", () => {
  const nextHidden = !emojiPopover.hidden;
  emojiPopover.hidden = nextHidden;
  newEmojiBtn.setAttribute("aria-expanded", String(!nextHidden));
});

document.addEventListener("click", (event) => {
  if (
    !emojiPopover.hidden &&
    event.target instanceof Node &&
    !emojiPopover.contains(event.target) &&
    !newEmojiBtn.contains(event.target)
  ) {
    emojiPopover.hidden = true;
    newEmojiBtn.setAttribute("aria-expanded", "false");
  }
});

// Heatmap Hover, Focus & Day Detail Click
heatmapGrid.addEventListener("mouseover", (event) => {
  const cell = event.target instanceof Element ? event.target.closest(".heatmap-cell") : null;
  if (cell instanceof HTMLElement) {
    showHeatmapTooltip(cell);
  }
});

heatmapGrid.addEventListener("mouseout", (event) => {
  const cell = event.target instanceof Element ? event.target.closest(".heatmap-cell") : null;
  if (cell && (!event.relatedTarget || !cell.contains(event.relatedTarget))) {
    hideHeatmapTooltip();
  }
});

heatmapGrid.addEventListener("focusin", (event) => {
  const cell = event.target instanceof Element ? event.target.closest(".heatmap-cell") : null;
  if (cell instanceof HTMLElement) {
    showHeatmapTooltip(cell);
  }
});

heatmapGrid.addEventListener("focusout", () => {
  hideHeatmapTooltip();
});

heatmapGrid.addEventListener("click", (event) => {
  const cell = event.target instanceof Element ? event.target.closest(".heatmap-cell") : null;
  if (!(cell instanceof HTMLElement) || !cell.dataset.date) {
    return;
  }

  if (selectedHeatmapDate === cell.dataset.date) {
    closeHeatmapDetail();
  } else {
    renderHeatmapDetail(cell.dataset.date);
  }
});

heatmapGrid.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }
  const cell = event.target instanceof Element ? event.target.closest(".heatmap-cell") : null;
  if (cell instanceof HTMLElement && cell.dataset.date) {
    event.preventDefault();
    if (selectedHeatmapDate === cell.dataset.date) {
      closeHeatmapDetail();
    } else {
      renderHeatmapDetail(cell.dataset.date);
    }
  }
});

heatmapDetailClose.addEventListener("click", closeHeatmapDetail);

// Habit Creation
habitForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) {
    return;
  }

  const habitName = habitInput.value.trim();
  if (!habitName) {
    habitInput.value = "";
    habitInput.focus();
    return;
  }

  const newId = generateId();
  const nextOrder = habits.reduce((max, h) => Math.max(max, h.order), -1) + 1;
  pendingEnterHabitId = newId;

  const ok = await runCloudWrite(
    setDoc(getUserHabitDoc(currentUser.uid, newId), {
      name: habitName,
      emoji: selectedNewEmoji,
      color: selectedNewColor,
      order: nextOrder,
      completedDates: [],
      createdAt: serverTimestamp(),
    }),
    addHabitBtn,
    "Adding..."
  );

  if (ok) {
    habitInput.value = "";
    habitInput.focus();
  }
});

// Habit Tick / Untick Today Checkbox
habitList.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.matches(".habit-checkbox")) {
    return;
  }

  const item = target.closest(".habit-item");
  if (!item) {
    return;
  }

  const habit = habits.find((entry) => entry.id === item.dataset.id);
  if (!habit) {
    return;
  }

  const todayIso = target.dataset.date || getTodayInfo().iso;
  setHabitDateCompleted(habit, item, todayIso, target.checked, todayIso, target);
});

// Habit Card Actions (7-day toggles, customize badge, edit, delete)
habitList.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }

  const dayButton = target.closest(".day-toggle");
  if (dayButton instanceof HTMLButtonElement) {
    const item = dayButton.closest(".habit-item");
    if (!item) {
      return;
    }

    const habit = habits.find((entry) => entry.id === item.dataset.id);
    if (!habit || !dayButton.dataset.date) {
      return;
    }

    const dateIso = dayButton.dataset.date;
    const todayCheckbox = item.querySelector(".habit-checkbox");
    const todayIso =
      todayCheckbox instanceof HTMLInputElement && todayCheckbox.dataset.date
        ? todayCheckbox.dataset.date
        : getTodayInfo().iso;
    const nextCompleted = !habit.completedDates.includes(dateIso);

    setHabitDateCompleted(habit, item, dateIso, nextCompleted, todayIso, dayButton);
    return;
  }

  const badgeBtn = target.closest(".habit-badge-btn");
  if (badgeBtn instanceof HTMLButtonElement) {
    const item = badgeBtn.closest(".habit-item");
    if (!item) {
      return;
    }

    const habit = habits.find((entry) => entry.id === item.dataset.id);
    if (habit) {
      toggleCustomizePanel(item, habit);
    }
    return;
  }

  const editButton = target.closest(".edit-button");
  if (editButton instanceof HTMLButtonElement) {
    const item = editButton.closest(".habit-item");
    if (!item) {
      return;
    }

    const habit = habits.find((entry) => entry.id === item.dataset.id);
    if (habit) {
      startEditingHabit(item, habit);
    }
    return;
  }

  const deleteButton = target.closest(".delete-button");
  if (deleteButton instanceof HTMLButtonElement) {
    if (!currentUser) {
      return;
    }

    const item = deleteButton.closest(".habit-item");
    if (!item || !item.dataset.id) {
      return;
    }

    const habitId = item.dataset.id;
    deleteButton.disabled = true;

    const performDelete = async () => {
      const ok = await runCloudWrite(
        deleteDoc(getUserHabitDoc(currentUser.uid, habitId)),
        deleteButton
      );
      if (!ok) {
        item.classList.remove("is-exiting");
        deleteButton.disabled = false;
      }
    };

    if (prefersReducedMotion()) {
      await performDelete();
      return;
    }

    item.classList.add("is-exiting");
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      item.addEventListener("animationend", finish, { once: true });
      window.setTimeout(finish, 230);
    });

    await performDelete();
  }
});

// Drag and Drop Reordering (Desktop HTML5 + Touch Pointer + Keyboard Arrows)
habitList.addEventListener("dragstart", (event) => {
  const item = event.target instanceof Element ? event.target.closest(".habit-item") : null;
  if (!(item instanceof HTMLLIElement)) {
    return;
  }

  draggedHabitId = item.dataset.id || null;
  if (event.dataTransfer && draggedHabitId) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedHabitId);
  }
  window.requestAnimationFrame(() => item.classList.add("is-dragging"));
});

habitList.addEventListener("dragover", (event) => {
  if (!draggedHabitId) {
    return;
  }
  event.preventDefault();
  const draggedItem = habitList.querySelector(`.habit-item[data-id="${draggedHabitId}"]`);
  if (draggedItem instanceof HTMLLIElement) {
    repositionDraggedItem(draggedItem, event.clientY);
  }
});

habitList.addEventListener("drop", (event) => {
  if (draggedHabitId) {
    event.preventDefault();
    syncHabitOrderFromDom();
  }
});

habitList.addEventListener("dragend", () => {
  for (const el of habitList.querySelectorAll(".habit-item.is-dragging")) {
    el.classList.remove("is-dragging");
  }
  if (draggedHabitId) {
    syncHabitOrderFromDom();
    draggedHabitId = null;
  }
});

habitList.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse") {
    return;
  }
  const handle = event.target instanceof Element ? event.target.closest(".drag-handle") : null;
  const item = handle ? handle.closest(".habit-item") : null;
  if (!(handle instanceof HTMLElement) || !(item instanceof HTMLLIElement)) {
    return;
  }

  handle.setPointerCapture(event.pointerId);
  item.classList.add("is-dragging");

  const onMove = (moveEvent) => {
    repositionDraggedItem(item, moveEvent.clientY);
  };

  const onEnd = () => {
    item.classList.remove("is-dragging");
    syncHabitOrderFromDom();
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onEnd);
    handle.removeEventListener("pointercancel", onEnd);
  };

  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onEnd);
  handle.addEventListener("pointercancel", onEnd);
});

habitList.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
    return;
  }
  const handle = event.target instanceof Element ? event.target.closest(".drag-handle") : null;
  const item = handle ? handle.closest(".habit-item") : null;
  if (!(handle instanceof HTMLElement) || !(item instanceof HTMLLIElement)) {
    return;
  }

  event.preventDefault();
  if (event.key === "ArrowUp" && item.previousElementSibling) {
    habitList.insertBefore(item, item.previousElementSibling);
  } else if (event.key === "ArrowDown" && item.nextElementSibling) {
    habitList.insertBefore(item.nextElementSibling, item);
  }
  syncHabitOrderFromDom();
  handle.focus();
});

// Register PWA Service Worker when served over HTTP(S)
if (
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" || window.location.protocol === "http:")
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.warn("Service worker registration failed:", error);
    });
  });
}

// Initial UI Setup
applyTheme(loadTheme());
updateGreetingAndQuote();
initNewHabitPickers();
updateDailyProgress();
renderHeatmap();
updateSyncIndicator();
