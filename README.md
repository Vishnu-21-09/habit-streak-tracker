# Habit Streak Tracker

A clean, responsive habit tracker built with plain HTML, CSS, and JavaScript—no frameworks, build steps, or backend required. All habits, completion history, and theme preferences are stored locally in your browser's `localStorage`.

## Features

- **Add, Rename & Delete Habits**: Add habits with the input box or `Enter` key (empty names are rejected), rename habits inline, or delete them anytime.
- **Today Checkbox & Last 7 Days Row**: Mark today's habit complete via the checkbox or click any of the last 7 day pills to toggle past completions and test multi-day streaks.
- **Current & Longest Streaks**: Calculates consecutive completed days in real time—preserving your current streak if yesterday was completed and today hasn't been ticked yet.
- **12-Month GitHub-Style Heatmap**: Displays the past 12 months in weekly columns with month labels along the top, intensity shading based on daily completions, instant updates when ticking habits, and hover/focus tooltips showing the date and completion count.
- **Dark Mode**: Toggle between light and dark themes with automatic persistence in `localStorage`.
- **Export & Import JSON**: Back up your habits and completion dates to a `.json` file and restore them anytime.
- **Mobile-Friendly Layout**: Responsive controls and a horizontally scrollable heatmap container for smaller screens.

## How to Run

1. Download or clone this repository.
2. Open [`index.html`](index.html) directly in any modern web browser.

## Screenshot

![Habit Tracker Screenshot](screenshot.png)
