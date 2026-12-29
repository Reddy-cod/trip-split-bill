# TripSplit — Trip Bill Matrix (v3 with Cross-Device Cloud Sync)

A zero-dependency trip expense splitter built for GitHub Pages. Now supports optional real-time cloud syncing via **Firebase Realtime Database** so edits made on your laptop reflect on your phone (and everyone else's phone) when opening the same link.

## Why Local-Only Didn't Sync

Earlier versions stored everything only in `localStorage` inside that single browser on that single device. Editing on a laptop saved to the laptop's browser only — opening the same URL on a phone loaded that phone's separate storage.

## Enable Cross-Device Sync (Laptop + Phone)

1. Go to the **Firebase Console** (`https://console.firebase.google.com`) and create a free project (no credit card typically required on the Spark plan).
2. In the left menu, open **Build → Realtime Database → Create Database**, choose a nearby region (such as Singapore `asia-southeast1`), and start in **test mode** (or replace the rules right away below).
3. In the **Rules** tab, paste these rules and click **Publish**:

```json
{
  "rules": {
    "workspaces": {
      "$workspaceId": {
        ".read": true,
        ".write": true
      }
    },
    "trips": {
      "$tripId": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

   *(This blocks listing the root database while letting anyone with the exact Workspace ID or trip link read and update that trip.)*

4. Copy your **Database URL** from the Realtime Database **Data** tab (looks like `https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app`).
5. Open **`config.js`** in this folder, paste the URL (no trailing slash), and optionally set `workspaceId` to a custom hard-to-guess string:

```js
window.TRIPSPLIT_CONFIG = {
  firebaseDatabaseUrl: "https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app",
  workspaceId: "my-trips-2026",
};
```

6. Upload/push the updated files (`index.html`, `styles.css`, `app.js`, `config.js`, `README.md`, `.gitignore`) to your `Reddy-cod/trip-bill-splitter` GitHub repository so `index.html` and `config.js` sit at the repo root.
7. **Important first open:** Wait ~1 minute for GitHub Pages to redeploy, then open the link on your **laptop first** (hard refresh with `Cmd + Shift + R` on Mac) so your existing saved edits upload to Firebase first. Then open the same link on your phone and refresh — both stay synced live!

## How Links Work Once Synced

- **Main link** (`https://reddy-cod.github.io/trip-bill-splitter/`): Syncs your full trip workspace across every laptop and phone automatically.
- **Share Link button** (`?trip=<id>`): Publishes and copies a live-syncing link for that **single trip only** (without showing your other trips in the switcher).
- **Save & Sync button**: Auto-saves on every change (debounced for typing), and you can tap **Save & Sync** anytime to push/pull immediately.

## Project Files

```text
trip-bill-splitter/
├── config.js    # Your Firebase Realtime Database URL & workspaceId
├── index.html   # Matrix layout, modals, Cloud Sync settings modal
├── styles.css   # Responsive styling, sticky name column, sync status badges
├── app.js       # Integer-paisa split engine + REST/SSE real-time cloud sync
├── .gitignore   # Ignores macOS/editor junk files
└── README.md    # Setup & deployment guide
```

## Notes

- Anyone who knows the exact `workspaceId` or shared trip URL can read and edit that trip; avoid storing passwords, bank details, or private sensitive info.
- If a change made to code files isn't visible on your phone yet, confirm the commit is pushed to `main` and hard-refresh / clear the phone browser's cached copy (cache-busting `?v=3` is already added to CSS/JS tags).
