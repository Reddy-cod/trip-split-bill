# TripSplit — Trip Bill Matrix

A clean, zero-dependency trip expense splitter designed for GitHub Pages.

- **Columns** = Expenses (e.g., *Bus to Bangalore*, *Food*, *Hotel Stay*)
- **Rows** = People on the trip
- **Equal Split (default)** = Enter the total bill once; it divides evenly among everyone checked (remainder paise/cents are distributed automatically so column totals match the bill down to `0.01`).
- **Custom / Specific Amounts** = Toggle any expense column to **Custom** and type each person's exact amount. Enter an optional bill total to verify there is no shortfall or overage.
- **Exclude Someone** = Uncheck the box inside a cell (for example, someone who didn't eat food or didn't take the bus). They are excluded from that column's split and totals.
- **Row & Column Totals** = Every column ends with the expense total, every row ends with that person's share, and the bottom-right corner reconciles the grand total.
- **Who Owes Whom** = Select **Paid by** in each column to automatically compute the fewest transfers needed to settle everyone to zero.
- **Extras** = Multiple saved trips (`localStorage`), currency selector (`₹`, `$`, `€`, `£`), CSV export, JSON backup/import, printable view, WhatsApp summary copy, and shareable URL links (no backend needed).

## Project Files

```
trip-bill-splitter/
├── index.html   # App layout, matrix table container, and add-item modals
├── styles.css   # Responsive styling, sticky name column, and print styles
├── app.js       # Splitting engine, integer-paisa rounding, settlements, export
├── .gitignore   # Ignores macOS/editor junk files
└── README.md    # Setup & GitHub Pages deployment steps
```

## Run Locally on Mac

Simply double-click `index.html`, or run a quick local server from Terminal:

```bash
cd ~/Downloads/trip-bill-splitter
python3 -m http.server 8000
# Open http://localhost:8000 in your browser
```

## Push to GitHub & Launch on GitHub Pages

1. Create a new **public** repository on GitHub (for example, `trip-bill-splitter`) under `https://github.com/Reddy-cod` (leave *Add a README* unchecked).
2. Open Terminal inside the extracted folder and run:

```bash
cd ~/Downloads/trip-bill-splitter
git init
git add .
git commit -m "Initial commit: TripSplit matrix bill splitter"
git branch -M main
git remote add origin https://github.com/Reddy-cod/trip-bill-splitter.git
git push -u origin main
```

3. Enable GitHub Pages:
   - Go to **Settings → Pages** in your repository.
   - Under **Build and deployment → Source**, choose **Deploy from a branch**.
   - Select branch **`main`** and folder **`/ (root)`**, then click **Save**.
4. After ~1 minute, your site will be live at:
   `https://reddy-cod.github.io/trip-bill-splitter/`

### Option B: Upload via GitHub Web UI

1. Create a new public repository named `trip-bill-splitter` under `https://github.com/Reddy-cod`.
2. Click **uploading an existing file** on the empty repo page.
3. Drag the **contents inside** the extracted `trip-bill-splitter/` folder (`index.html`, `styles.css`, `app.js`, `.gitignore`, `README.md`) — so `index.html` sits at the repository root — and click **Commit changes**.
4. Then follow Step 3 above to enable **GitHub Pages** from branch `main` and folder `/ (root)`.
