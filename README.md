# TripSplit — Trip Bill Matrix (v6 · `Reddy-cod/trip-split-bill`)

A zero-dependency trip expense splitter hosted on GitHub Pages and pre-configured to sync live across laptops and phones using **Firebase Realtime Database**.

- **Live URL:** `https://reddy-cod.github.io/trip-split-bill/`
- **Firebase Realtime Database URL:** `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`
- **Workspace ID:** `default`

## What's New in v6

- **Built-in database fallback in `app.js`:** Even if a browser serves an older cached `config.js` (or `config.js` is temporarily missing), `app.js` still connects automatically to `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`.
- **Visible `TripSplit v6` footer label & `?v=6` cache-busting** so you can verify immediately on both Mac and phone that the latest build is live.
- **Clearer permission errors:** Flags HTTP 401/403 responses with a reminder to check Firebase Realtime Database Rules.
- **Hardened number normalization:** Safely handles numeric strings or floats for `totalPaise` and `customPaise` when reading from Firebase.

## Publish to GitHub Pages

### Option 1: GitHub Web UI (drag-and-drop)

1. Open **`https://github.com/Reddy-cod/trip-split-bill`** (branch **`main`**).
2. Click **Add file → Upload files**.
3. Extract `trip-split-bill-v6.zip`, open the **`trip-split-bill/`** folder, and drag the **files inside it** — `index.html`, `config.js`, `app.js`, `styles.css`, and `README.md` (plus `.gitignore` if visible) — so `index.html`, `config.js`, and `app.js` sit **directly at the repository root** (not inside a subfolder).
4. Click **Commit changes**.

### Option 2: Terminal on Mac

```bash
cd ~/Downloads/trip-split-bill
git init
git add .
git commit -m "Publish TripSplit v6 with built-in Firebase cloud sync"
git branch -M main
git remote add origin https://github.com/Reddy-cod/trip-split-bill.git
git push -u origin main
```

*(If that folder is already linked to GitHub, run `git add .`, `git commit -m "Update to TripSplit v6"`, and `git push origin main`.)*

## Firebase Realtime Database Rules (Required)

In the Firebase Console, open **Realtime Database → Rules**, replace the default test-mode rules (which expire and block access) with this JSON, and click **Publish**:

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

## Verify It Worked

1. In GitHub, open the **Actions** tab and wait until the latest **pages build and deployment** run shows a green checkmark (usually 1–2 minutes).
2. Open **`https://reddy-cod.github.io/trip-split-bill/`** in Safari on your Mac and press **`Option + Command + R`** (**View → Reload Page From Origin**).
3. Scroll to the bottom footer and confirm it shows **`TripSplit v6`**.
4. Click **Cloud Sync** — the database URL should display `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`, both fields should be read-only, and the note should say **`Pre-configured in this project (v6) — all phones and laptops visiting this link sync automatically.`**
5. Open the same URL on your phone and refresh — both devices will sync live.

## Project Files

```text
trip-split-bill/
├── config.js    # Pre-configured Firebase Realtime Database URL & workspaceId
├── index.html   # Matrix layout, modals, ?v=6 cache-busting & v6 footer label
├── styles.css   # Responsive layout, sticky name column, sync status badges
├── app.js       # Integer-paisa split engine + built-in fallback + Firebase sync
├── .gitignore   # Ignores .DS_Store and editor files
└── README.md    # Upload, rules, and verification guide
```

## Notes

- Anyone who knows the exact `workspaceId` (`default`) or a shared `?trip=<id>` link can read and edit that trip — avoid storing sensitive details such as passwords or bank numbers.
- If your bill total shows `₹0.00`, re-enter the bill total in the column header (or use **Import JSON** if you saved a backup) — it will sync to Firebase and update your phone automatically.
