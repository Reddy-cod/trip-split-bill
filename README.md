# TripSplit — Trip Bill Matrix (v7 · `Reddy-cod/trip-split-bill`)

A zero-dependency trip expense splitter hosted on GitHub Pages with live **Firebase Realtime Database** cloud sync across laptops and phones.

- **Live URL:** `https://reddy-cod.github.io/trip-split-bill/`
- **Firebase Realtime Database URL:** `https://split-trip-bill-default-rtdb.asia-southeast1.firebasedatabase.app`
- **Workspace ID:** `default`

## What's New in v7

- **Paid / Unpaid toggle inside every expense cell:** Once **Paid by** is set on an expense column, the payer shows a **`Payer`** badge and every other included person gets a clickable **`Unpaid` / `✓ Paid`** pill.
- **Instant balance & return updates:** Clicking **`Unpaid` → `✓ Paid`** (for example, *lireesh* paying *prekshitha* `₹192.33` for *Train to davangere*) immediately:
  - reduces what that person still owes (e.g., *lireesh*'s Net Balance drops from `−₹192.33` to `₹0.00`, and `Due:` updates under Row Total),
  - reduces the payer's return amount (e.g., *prekshitha*'s return drops from `+₹961.67` to `+₹769.34`),
  - increments the **Paid Back** summary card while keeping **Total Trip Cost** (`₹1,154.00`) intact,
  - updates the **Who Owes Whom** transfer list, **Person-by-Person Totals** cards, column footer (`1/5 paid back · ₹769.34 left`), WhatsApp summary, and CSV export, and syncs live to Firebase.
- **Quick bulk links & safe payer changes:** Each column header includes **Mark all: Paid · Unpaid**, and switching **Paid by** warns before resetting existing paid-back marks so balances stay accurate.
- **Full compatibility:** Existing trips in Firebase load cleanly with everyone defaulting to `Unpaid` (no data loss).

## Publish to GitHub Pages

### Option 1: GitHub Web UI (drag-and-drop)

1. Open **`https://github.com/Reddy-cod/trip-split-bill`** (branch **`main`**).
2. Click **Add file → Upload files**.
3. Extract `trip-split-bill-v7.zip`, open the **`trip-split-bill/`** folder, and drag the **files inside it** (`index.html`, `config.js`, `app.js`, `styles.css`, `README.md`, and `.gitignore` if visible) directly into the repository root — not the outer folder itself.
4. Click **Commit changes**.

### Option 2: Terminal on Mac

```bash
cd ~/Downloads/trip-split-bill
git add .
git commit -m "TripSplit v7: add per-person Paid/Unpaid toggle per expense"
git push origin main
```

## Verify After Publishing

1. Check **Actions** on GitHub until the latest **pages build and deployment** run shows a green checkmark (usually 1–2 minutes).
2. Open **`https://reddy-cod.github.io/trip-split-bill/`** in Safari on your Mac and press **`Option + Command + R`** (**View → Reload Page From Origin**); confirm the bottom footer reads **`TripSplit v7`**.
3. Click **Unpaid** on any person's cell under an expense that has **Paid by** selected, verify it switches to green **`✓ Paid`**, and refresh your phone to confirm it synced live.

## Firebase Realtime Database Rules

If needed, ensure these rules are published in Firebase Console → **Realtime Database → Rules**:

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
├── index.html   # Matrix layout, Paid Back stat card, ?v=7 cache-busting, v7 footer
├── styles.css   # Responsive layout, Paid/Unpaid pill styles, settled cell highlights
├── app.js       # Integer-paisa split + reimbursement engine + built-in Firebase sync
├── .gitignore   # Ignores .DS_Store and editor files
└── README.md    # Feature overview, upload, and rules guide
```
