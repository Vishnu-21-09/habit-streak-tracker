# Habit Streak Tracker

A cloud-synced, offline-capable Progressive Web App (PWA) for building daily habits—built with plain HTML, CSS, ES modules, Firebase Authentication, and Cloud Firestore (no build tools or frameworks required).

## Features

- **Firebase Authentication**: Sign in with Google or create/sign in with Email & Password, with friendly error messages and session persistence.
- **Real-Time Cloud Firestore Sync**: Stores each user's habits under `users/{uid}/habits/{habitId}` (`name`, `emoji`, `color`, `order`, `completedDates`, `createdAt`) and syncs changes instantaneously across devices with `onSnapshot`.
- **Offline Persistence & Sync Indicator**: Uses Firestore `persistentLocalCache` (multi-tab IndexedDB) and a live `Synced` / `Syncing...` / `Offline` status pill so you can check off habits offline and sync automatically when reconnected.
- **One-Time Local Data Migration**: On first sign-in, if older `localStorage` habits exist on the device, offers a one-time button to import them into your cloud account without deleting the local copy.
- **Daily Progress Ring & Time-of-Day Greeting**: Animated SVG completion ring (`"X of Y habits done today"`) and time-aware greetings/quotes.
- **Interactive Habit Cards**: Custom animated checkboxes with confetti bursts, inline renaming, emoji & color pickers, drag-and-drop/touch/keyboard reordering, and smooth add/delete animations (`prefers-reduced-motion` aware).
- **Streaks & Flame Milestones**: Current and longest consecutive-day streaks with tiered flame badges (`1+`, `3+`, `7+`, `30+` days) and milestone celebration banners.
- **12-Month GitHub-Style Heatmap**: Weekly columns with month labels, intensity shading, hover/focus tooltips, and click-to-inspect daily habit details.
- **Dark Mode & JSON Backup**: Persisted light/dark theme toggle plus Export/Import JSON wired to your cloud data.
- **Installable PWA**: Includes `manifest.json`, PNG app icons, iOS full-screen meta tags, and a service worker (`sw.js`) for offline app-shell caching.

## Firebase Setup Notes

1. **Firebase Project Config**: Your Firebase config lives in [`firebase-config.js`](firebase-config.js).
2. **Enable Authentication Providers**:
   - In the Firebase Console, open **Authentication → Sign-in method**.
   - Enable **Google** and **Email/Password**.
   - Under **Authentication → Settings → Authorized domains**, make sure `localhost` (for local testing) and your deployed hosting domain are listed.
3. **Create Cloud Firestore & Security Rules**:
   - Create a Firestore database in **Firestore Database**.
   - Set security rules so each signed-in user can only access their own habits:
     ```javascript
     rules_version = '2';
     service cloud.firestore {
       match /databases/{database}/documents {
         match /users/{userId}/habits/{habitId} {
           allow read, write: if request.auth != null && request.auth.uid == userId;
         }
       }
     }
     ```

## How to Run

Because ES modules (`type="module"`), Firebase Auth popups, and Service Workers require HTTP/HTTPS (not `file://`), serve the folder with any static HTTP server:

```bash
# Using Node.js
npx serve .

# Or using Python
python -m http.server 8080
```

Then open `http://localhost:8080` (or the URL printed by your server) in your browser.

## Screenshot

![Habit Tracker Screenshot](screenshot.png)
