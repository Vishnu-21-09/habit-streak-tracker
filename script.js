"use strict";

const STORAGE_KEY = "habit-tracker-habits";
const THEME_STORAGE_KEY = "habit-tracker-theme";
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

// DOM References
const greetingText = document.getElementById("greeting-text");
const motivationQuote = document.getElementById("motivation-quote");
const themeToggle = document.getElementById("theme-toggle");
const themeLabel = document.getElementById("theme-label");
const exportButton = document.getElementById("export-button");
const importButton = document.getElementById("import-button");
const importFileInput = document.getElementById("import-file");
const statusMessage = document.getElementById("status-message");

const progressCard = document.querySelector(".progress-card");
const progressRingCircle = document.getElementById("progress-ring-circle");
const progressPercent = document.getElementById("progress-percent");
const progressSummary = document.getElementById("progress-summary");
const progressSubtext = document.getElementById("progress-subtext");

const habitForm = document.getElementById("habit-form");
const habitInput = document.getElementById("habit-input");
const newEmojiBtn = document.getElementById("new-emoji-btn");
const emojiPopover = document.getElementById("emoji-popover");
const newColorSwatches = document.getElementById("new-color-swatches");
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

/** @type {{ id: string, name: string, completedDates: string[], emoji: string, color: string }[]} */
let habits = [];
let selectedNewEmoji = DEFAULT_EMOJI;
let selectedNewColor = DEFAULT_COLOR;
let selectedHeatmapDate = null;
let draggedHabitId = null;
let statusTimerId = null;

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
 * Generates a unique ID for a habit item.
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
  const quote = quotes[daySeed % quotes.length];

  greetingText.textContent = greeting;
  motivationQuote.textContent = quote;
}

/**
 * Displays a temporary status or milestone celebration banner.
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
  }, 4500);
}

/**
 * Applies the selected color theme ("light" or "dark") to the document.
 * @param {"light" | "dark"} theme
 */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const isDark = theme === "dark";
  const iconSpan = themeToggle.querySelector(".theme-icon");
  if (iconSpan) {
    iconSpan.textContent = isDark ? "☀️" : "🌙";
  }
  themeLabel.textContent = isDark ? "Light mode" : "Dark mode";
  themeToggle.setAttribute("aria-pressed", String(isDark));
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
 * Normalizes and validates an array of habit records while preserving backward compatibility.
 * @param {unknown} rawList
 * @returns {{ id: string, name: string, completedDates: string[], emoji: string, color: string }[] | null}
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

    normalized.push({ id, name, completedDates: validDates, emoji, color });
  }

  return normalized;
}

/**
 * Loads saved habits from localStorage.
 * @returns {{ id: string, name: string, completedDates: string[], emoji: string, color: string }[]}
 */
function loadHabits() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    return normalizeHabitsArray(parsed) || [];
  } catch {
    return [];
  }
}

/**
 * Persists the current habits array to localStorage.
 */
function saveHabits() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
  } catch (error) {
    console.error("Failed to save habits to localStorage:", error);
  }
}

/**
 * Updates the animated daily progress ring and summary text at the top.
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
 * Renders the color swatch buttons inside any container and wires selection callback.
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
 * Updates a habit's completion state for a given date and syncs UI, streaks, progress, heatmap, and storage.
 * @param {{ id: string, name: string, completedDates: string[], emoji: string, color: string }} habit
 * @param {HTMLLIElement} item
 * @param {string} dateIso
 * @param {boolean} isCompleted
 * @param {string} todayIso
 * @param {HTMLElement | null} [burstOrigin]
 */
function setHabitDateCompleted(habit, item, dateIso, isCompleted, todayIso, burstOrigin = null) {
  const prevStreaks = calculateStreaks(habit.completedDates, todayIso);

  if (isCompleted) {
    if (!habit.completedDates.includes(dateIso)) {
      habit.completedDates.push(dateIso);
    }
  } else {
    habit.completedDates = habit.completedDates.filter((date) => date !== dateIso);
  }

  const checkbox = item.querySelector(".habit-checkbox");
  if (dateIso === todayIso) {
    if (checkbox instanceof HTMLInputElement) {
      checkbox.checked = isCompleted;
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

  const nextStreaks = updateStreakDisplay(item, habit.completedDates, todayIso);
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

  saveHabits();
  updateDailyProgress();
  renderHeatmap();
  if (selectedHeatmapDate) {
    renderHeatmapDetail(selectedHeatmapDate);
  }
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
      saveHabits();
      if (selectedHeatmapDate) {
        renderHeatmapDetail(selectedHeatmapDate);
      }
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
    saveHabits();
    if (selectedHeatmapDate) {
      renderHeatmapDetail(selectedHeatmapDate);
    }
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

  editForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const nextName = input.value.trim();
    if (!nextName) {
      input.focus();
      showStatus("Habit name cannot be empty.", "error");
      return;
    }

    habit.name = nextName;
    saveHabits();

    const updatedItem = createHabitElement(
      habit,
      getTodayInfo(),
      getLastNDays(RECENT_DAYS_COUNT)
    );
    item.replaceWith(updatedItem);
    if (selectedHeatmapDate) {
      renderHeatmapDetail(selectedHeatmapDate);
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
 * Renders all habits into the list element.
 */
function renderHabits() {
  const today = getTodayInfo();
  const recentDays = getLastNDays(RECENT_DAYS_COUNT);
  const fragment = document.createDocumentFragment();

  for (const habit of habits) {
    fragment.appendChild(createHabitElement(habit, today, recentDays));
  }

  habitList.replaceChildren(fragment);
  updateDailyProgress();
}

/**
 * Persists the current DOM order of habit items back into the `habits` array.
 */
function syncHabitOrderFromDom() {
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

  if (ordered.length === habits.length) {
    habits = ordered;
    saveHabits();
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
 * Exports all habits as a downloadable JSON file.
 */
function exportDataAsJson() {
  const payload = {
    version: 1,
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
 * Imports habit data from a JSON string, validating structure first.
 * @param {string} jsonText
 */
function importDataFromJson(jsonText) {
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

  habits = importedHabits;
  saveHabits();
  renderHabits();
  renderHeatmap();
  if (selectedHeatmapDate) {
    renderHeatmapDetail(selectedHeatmapDate);
  }

  showStatus(`Imported ${habits.length} ${habits.length === 1 ? "habit" : "habits"}.`);
}

// Theme & Header Actions
themeToggle.addEventListener("click", () => {
  const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const next = current === "dark" ? "light" : "dark";
  applyTheme(next);
  saveTheme(next);
});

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
habitForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const habitName = habitInput.value.trim();
  if (!habitName) {
    habitInput.value = "";
    habitInput.focus();
    return;
  }

  const newHabit = {
    id: generateId(),
    name: habitName,
    completedDates: [],
    emoji: selectedNewEmoji,
    color: selectedNewColor,
  };

  habits.push(newHabit);
  saveHabits();

  habitList.appendChild(
    createHabitElement(newHabit, getTodayInfo(), getLastNDays(RECENT_DAYS_COUNT), true)
  );
  updateDailyProgress();
  renderHeatmap();
  habitInput.value = "";
  habitInput.focus();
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

// Habit Card Button Actions (7-day toggles, customize badge, edit, delete)
habitList.addEventListener("click", (event) => {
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
    const item = deleteButton.closest(".habit-item");
    if (!item) {
      return;
    }

    const habitId = item.dataset.id;
    habits = habits.filter((entry) => entry.id !== habitId);
    saveHabits();
    updateDailyProgress();
    renderHeatmap();
    if (selectedHeatmapDate) {
      renderHeatmapDetail(selectedHeatmapDate);
    }

    if (prefersReducedMotion()) {
      item.remove();
      return;
    }

    item.classList.add("is-exiting");
    let removed = false;
    const finalizeRemove = () => {
      if (!removed) {
        removed = true;
        item.remove();
      }
    };
    item.addEventListener("animationend", finalizeRemove, { once: true });
    window.setTimeout(finalizeRemove, 260);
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

// Initialize App
applyTheme(loadTheme());
updateGreetingAndQuote();
initNewHabitPickers();
habits = loadHabits();
renderHabits();
renderHeatmap();
