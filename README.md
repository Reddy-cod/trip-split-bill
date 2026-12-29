# TripSplit — Trip Bill Matrix (`Reddy-cod/trip-split-bill`)

A zero-dependency trip expense splitter hosted on GitHub Pages and pre-configured to sync live across laptops and phones via **Firebase Realtime Database**.

- **Live URL:** `https://reddy-cod.github.io/trip-split-bill/`
- **Firebase Realtime Database URL:** `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`
- **Workspace ID:** `default`

## Features

- **Matrix Layout:** Rows are people on the trip; columns are expenses (e.g., *Bus to Bangalore*, *Food*, *Hotel Stay*).
- **Equal Split (default) & Custom Split:** Divide evenly among checked participants (integer-paisa math keeps remainders exact to `0.01`), or switch any column to **Custom** for specific amounts with an optional receipt-check total.
- **Per-Expense Exclusions:** Uncheck someone in a column to exclude them cleanly from that bill and its totals.
- **Row, Column & Settlement Totals:** Automatic totals at the end of every row and column, plus minimal-transfer **Who Owes Whom** settlements when **Paid by** is selected.
- **Live Cloud Sync:** Auto-saves edits to Firebase Realtime Database, streams updates across devices via Server-Sent Events (`EventSource`), and keeps `localStorage` as an offline cache.
- **Extras:** Multi-trip switcher, currency selector (`₹`, `$`, `€`, `£`), live single-trip **Share Link** (`?trip=<id>`), **Copy Summary for WhatsApp**, CSV export, JSON backup/import, and print view.

## Publish to GitHub Pages

### Option 1: GitHub Web UI (drag-and-drop)

1. Open **`https://github.com/Reddy-cod/trip-split-bill`** (branch **`main`**).
2. Click **Add file → Upload files**.
3. Unzip `trip-split-bill-v5.zip` and drag the files **from inside** the `trip-split-bill/` folder — `index.html`, `config.js`, `app.js`, `styles.css`, and `README.md` (plus `.gitignore` if visible) — so `index.html` and `config.js` sit directly at the repository root (not inside a subfolder).
4. Click **Commit changes**.

### Option 2: Terminal on Mac

```bash
cd ~/Downloads/trip-split-bill
git init
git add .
git commit -m "Publish TripSplit v5 with configured Firebase cloud sync"
git branch -M main
git remote add origin https://github.com/Reddy-cod/trip-split-bill.git
git push -u origin main
```

*(If your folder is already linked to the repo, just run `git add .`, `git commit -m "..."`, and `git push origin main`.)*

## Verify It Published

1. In GitHub, open the **Actions** tab and wait until the latest **pages build and deployment** run shows a green checkmark (typically 1–2 minutes).
2. Open **`https://reddy-cod.github.io/trip-split-bill/`** in Safari on your Mac and force-reload with **`Option + Command + R`** (**View → Reload Page From Origin**), or `Cmd + Shift + R` in Chrome.
3. Click **Cloud Sync** — the URL field should already display `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`, both fields should be read-only, and the message should say: **`Loaded from config.js — all phones and laptops visiting this link sync automatically.`**
4. Open the same link on your phone and refresh.

## Firebase Realtime Database Rules

If you haven't already replaced Firebase's temporary test-mode rules (which expire and then block reads and writes), paste these in Firebase Console **Realtime Database → Rules** and click **Publish**:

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

## Project Files

```text
trip-split-bill/
├── config.js    # Pre-configured Firebase Realtime Database URL & workspaceId
├── index.html   # Matrix layout, modals, Cloud Sync modal (?v=5 cache-busting)
├── styles.css   # Responsive layout, sticky name column, sync status badges
├── app.js       # Integer-paisa split engine + Firebase REST/SSE live sync
├── .gitignore   # Ignores .DS_Store and editor files
└── README.md    # Setup, upload, and Firebase rules guide
```

## Notes

- Anyone who knows your exact `workspaceId` (`default`) or a shared `?trip=<id>` link can read and edit that trip — keep it strictly for trip expenses rather than passwords or bank details.
- To switch back to local-only mode later, set `firebaseDatabaseUrl: ""` in `config.js`, bump the `?v=` parameter on `config.js` in `index.html`, and commit to `main`.
