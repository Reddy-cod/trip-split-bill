/* ==========================================================================
   TripSplit Matrix — Client-Side Bill Splitting Engine
   - Integer minor units (paise/cents) prevent floating-point drift.
   - Equal split distributes remainder units across included people so
     sum(shares) always equals the column bill total exactly.
   - Custom split allows per-person exact amounts and checks against optional
     bill total if entered.
   - Unchecking a person excludes them completely from that column.
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "tripsplit_matrix_v1";

  // -------- Utilities --------
  const uid = (prefix) =>
    `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const toPaise = (val) => {
    const num = Number.parseFloat(val);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.round(num * 100);
  };

  const fromPaise = (paise) => paise / 100;

  const formatMoney = (paise, currency, showSign = false) => {
    const abs = Math.abs(paise) / 100;
    const locale = currency === "₹" ? "en-IN" : "en-US";
    const formatted = abs.toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (showSign) {
      if (paise > 0) return `+${currency}${formatted}`;
      if (paise < 0) return `-${currency}${formatted}`;
    }
    return `${paise < 0 ? "-" : ""}${currency}${formatted}`;
  };

  const escapeAttr = (str) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const escapeHtml = escapeAttr;

  const csvCell = (val) => {
    let s = String(val ?? "");
    // Guard against spreadsheet formula injection while leaving numeric values untouched
    const isPlainNumber = /^-?\d+(\.\d+)?$/.test(s);
    if (!isPlainNumber && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };

  // UTF-8 safe base64 helpers for shareable URL hash
  const encodeTripToHash = (trip) => {
    const json = JSON.stringify(trip);
    const bytes = new TextEncoder().encode(json);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };

  const decodeTripFromHash = (b64url) => {
    let b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  };

  // -------- Sample Trip Data --------
  function createSampleTrip() {
    const p1 = { id: "p_rahul", name: "Rahul" };
    const p2 = { id: "p_priya", name: "Priya" };
    const p3 = { id: "p_kiran", name: "Kiran" };
    const p4 = { id: "p_sneha", name: "Sneha" };

    return {
      id: uid("trip"),
      name: "Bangalore Weekend Trip",
      currency: "₹",
      people: [p1, p2, p3, p4],
      expenses: [
        {
          id: "e_bus",
          name: "Bus to Bangalore",
          mode: "equal",
          totalPaise: 240000, // ₹2,400.00 split among 3 (Sneha came by car)
          paidBy: p1.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: true,
            [p4.id]: false,
          },
          customPaise: {},
        },
        {
          id: "e_food",
          name: "Food",
          mode: "custom",
          totalPaise: 112000, // ₹1,120.00 receipt total; Kiran skipped food
          paidBy: p2.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: false,
            [p4.id]: true,
          },
          customPaise: {
            [p1.id]: 42000, // ₹420
            [p2.id]: 32000, // ₹320
            [p3.id]: 0,
            [p4.id]: 38000, // ₹380
          },
        },
        {
          id: "e_hotel",
          name: "Hotel Stay",
          mode: "equal",
          totalPaise: 400000, // ₹4,000.00 split equally among all 4
          paidBy: p3.id,
          included: {
            [p1.id]: true,
            [p2.id]: true,
            [p3.id]: true,
            [p4.id]: true,
          },
          customPaise: {},
        },
      ],
    };
  }

  function createEmptyTrip(name = "New Trip", currency = "₹") {
    return {
      id: uid("trip"),
      name,
      currency,
      people: [
        { id: uid("p"), name: "Person 1" },
        { id: uid("p"), name: "Person 2" },
      ],
      expenses: [
        {
          id: uid("e"),
          name: "Bus to Bangalore",
          mode: "equal",
          totalPaise: 0,
          paidBy: "",
          included: {},
          customPaise: {},
        },
      ],
    };
  }

  // Ensure every expense has boolean flags for all people (default true)
  function normalizeTrip(trip) {
    trip.currency = trip.currency || "₹";
    trip.name = trip.name || "Untitled Trip";
    trip.people = Array.isArray(trip.people) ? trip.people : [];
    trip.expenses = Array.isArray(trip.expenses) ? trip.expenses : [];

    trip.expenses.forEach((exp) => {
      exp.mode = exp.mode === "custom" ? "custom" : "equal";
      exp.totalPaise = Number.isInteger(exp.totalPaise) && exp.totalPaise >= 0 ? exp.totalPaise : 0;
      exp.paidBy = trip.people.some((p) => p.id === exp.paidBy) ? exp.paidBy : "";
      exp.included = exp.included && typeof exp.included === "object" ? exp.included : {};
      exp.customPaise = exp.customPaise && typeof exp.customPaise === "object" ? exp.customPaise : {};

      trip.people.forEach((p) => {
        if (typeof exp.included[p.id] !== "boolean") exp.included[p.id] = true;
        if (!Number.isInteger(exp.customPaise[p.id]) || exp.customPaise[p.id] < 0) {
          exp.customPaise[p.id] = 0;
        }
      });
    });

    return trip;
  }

  // -------- State & Persistence --------
  let state = {
    activeTripId: "",
    trips: [],
  };

  function loadState() {
    // Check URL hash first for shared trip links
    if (window.location.hash && window.location.hash.startsWith("#trip=")) {
      try {
        const raw = window.location.hash.slice(6);
        const shared = normalizeTrip(decodeTripFromHash(raw));
        shared.id = uid("trip");
        try {
          const existing = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
          if (existing && Array.isArray(existing.trips)) {
            state.trips = existing.trips.map(normalizeTrip);
          }
        } catch (_) {
          // ignore
        }
        state.trips.unshift(shared);
        state.activeTripId = shared.id;
        saveState(true);
        history.replaceState(null, "", window.location.pathname + window.location.search);
        setTimeout(() => showToast(`Loaded shared trip: "${shared.name}"`), 200);
        return;
      } catch (err) {
        console.warn("Could not parse shared link:", err);
      }
    }

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.trips) && saved.trips.length > 0) {
        state.trips = saved.trips.map(normalizeTrip);
        state.activeTripId = state.trips.some((t) => t.id === saved.activeTripId)
          ? saved.activeTripId
          : state.trips[0].id;
        return;
      }
    } catch (_) {
      // fall through to sample trip
    }

    const sample = normalizeTrip(createSampleTrip());
    state.trips = [sample];
    state.activeTripId = sample.id;
    saveState(true);
  }

  let saveTimer = null;
  function saveState(immediate = false) {
    const commit = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        const badge = document.getElementById("saveIndicator");
        if (badge) {
          badge.textContent = "Saved";
          badge.title = `Saved locally at ${new Date().toLocaleTimeString()}`;
        }
      } catch (_) {
        const badge = document.getElementById("saveIndicator");
        if (badge) badge.textContent = "Storage full";
      }
    };
    if (immediate) {
      commit();
      return;
    }
    const badge = document.getElementById("saveIndicator");
    if (badge) badge.textContent = "Saving…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(commit, 150);
  }

  function activeTrip() {
    return state.trips.find((t) => t.id === state.activeTripId) || state.trips[0];
  }

  // -------- Core Calculation Engine --------
  function computeTripMath(trip) {
    const personShares = {};
    const personPaid = {};
    trip.people.forEach((p) => {
      personShares[p.id] = 0;
      personPaid[p.id] = 0;
    });

    const columnResults = {};
    let grandTotalPaise = 0;
    let totalPaidPaise = 0;
    let unassignedExpenses = [];
    let mismatchExpenses = [];
    let emptyIncludedExpenses = [];

    trip.expenses.forEach((exp) => {
      const includedPeople = trip.people.filter((p) => exp.included[p.id] !== false);
      const cellShares = {};
      let colTotalPaise = 0;
      let expectedBillPaise = exp.totalPaise || 0;
      let diffPaise = 0;

      if (exp.mode === "equal") {
        if (includedPeople.length > 0 && expectedBillPaise > 0) {
          const base = Math.floor(expectedBillPaise / includedPeople.length);
          const rem = expectedBillPaise - base * includedPeople.length;
          includedPeople.forEach((p, idx) => {
            const share = base + (idx < rem ? 1 : 0);
            cellShares[p.id] = share;
            personShares[p.id] += share;
            colTotalPaise += share;
          });
        } else if (includedPeople.length === 0 && expectedBillPaise > 0) {
          emptyIncludedExpenses.push(exp.name);
        }
        trip.people.forEach((p) => {
          if (cellShares[p.id] === undefined) cellShares[p.id] = 0;
        });
      } else {
        // Custom mode: each included person pays their exact entered amount
        trip.people.forEach((p) => {
          if (exp.included[p.id] !== false) {
            const val = exp.customPaise[p.id] || 0;
            cellShares[p.id] = val;
            personShares[p.id] += val;
            colTotalPaise += val;
          } else {
            cellShares[p.id] = 0;
          }
        });
        if (expectedBillPaise > 0) {
          diffPaise = colTotalPaise - expectedBillPaise;
          if (diffPaise !== 0) {
            mismatchExpenses.push({ name: exp.name, diffPaise });
          }
        }
        if (includedPeople.length === 0 && expectedBillPaise > 0) {
          emptyIncludedExpenses.push(exp.name);
        }
      }

      // Amount counted toward payer's "Total Paid"
      const paidForThisExp = colTotalPaise;
      if (colTotalPaise > 0) {
        if (exp.paidBy && personPaid[exp.paidBy] !== undefined) {
          personPaid[exp.paidBy] += paidForThisExp;
          totalPaidPaise += paidForThisExp;
        } else {
          unassignedExpenses.push(exp.name);
        }
      }

      grandTotalPaise += colTotalPaise;

      columnResults[exp.id] = {
        cellShares,
        colTotalPaise,
        expectedBillPaise,
        diffPaise,
        includedCount: includedPeople.length,
      };
    });

    const sumRowTotals = trip.people.reduce((acc, p) => acc + personShares[p.id], 0);
    const personNet = {};
    trip.people.forEach((p) => {
      personNet[p.id] = personPaid[p.id] - personShares[p.id];
    });

    // Greedy minimal-transfer settlement
    const settlements = [];
    const canSettle =
      unassignedExpenses.length === 0 &&
      emptyIncludedExpenses.length === 0 &&
      grandTotalPaise === totalPaidPaise;

    if (canSettle && grandTotalPaise > 0) {
      const debtors = [];
      const creditors = [];
      trip.people.forEach((p) => {
        const net = personNet[p.id];
        if (net < 0) debtors.push({ id: p.id, name: p.name, amount: -net });
        else if (net > 0) creditors.push({ id: p.id, name: p.name, amount: net });
      });
      debtors.sort((a, b) => b.amount - a.amount);
      creditors.sort((a, b) => b.amount - a.amount);

      let i = 0;
      let j = 0;
      while (i < debtors.length && j < creditors.length) {
        const pay = Math.min(debtors[i].amount, creditors[j].amount);
        if (pay > 0) {
          settlements.push({
            from: debtors[i].name,
            to: creditors[j].name,
            amountPaise: pay,
          });
        }
        debtors[i].amount -= pay;
        creditors[j].amount -= pay;
        if (debtors[i].amount === 0) i++;
        if (creditors[j].amount === 0) j++;
      }
    }

    return {
      columnResults,
      personShares,
      personPaid,
      personNet,
      grandTotalPaise,
      totalPaidPaise,
      sumRowTotals,
      isReconciled: sumRowTotals === grandTotalPaise,
      unassignedExpenses,
      mismatchExpenses,
      emptyIncludedExpenses,
      canSettle,
      settlements,
    };
  }

  // -------- Rendering --------
  function renderTripSelector() {
    const select = document.getElementById("tripSelect");
    select.innerHTML = state.trips
      .map(
        (t) =>
          `<option value="${escapeAttr(t.id)}" ${
            t.id === state.activeTripId ? "selected" : ""
          }>${escapeHtml(t.name)}</option>`
      )
      .join("");

    const trip = activeTrip();
    document.getElementById("tripNameInput").value = trip.name;
    document.getElementById("currencySelect").value = trip.currency;
    document.getElementById("deleteTripBtn").disabled = state.trips.length <= 1;
  }

  function renderMatrixFull() {
    const trip = activeTrip();
    const cur = trip.currency;
    const thead = document.getElementById("matrixHead");
    const tbody = document.getElementById("matrixBody");
    const tfoot = document.getElementById("matrixFoot");
    const emptyState = document.getElementById("emptyState");
    const emptyStateText = document.getElementById("emptyStateText");
    const tableWrap = document.getElementById("tableScrollWrap");

    if (trip.people.length === 0 || trip.expenses.length === 0) {
      tableWrap.classList.add("hidden");
      emptyState.classList.remove("hidden");
      emptyStateText.textContent =
        trip.people.length === 0
          ? "No people added yet. Click “+ Add Person” to add travelers."
          : "No expenses added yet. Click “+ Add Expense” to add a column like Bus to Bangalore or Food.";
      thead.innerHTML = "";
      tbody.innerHTML = "";
      tfoot.innerHTML = "";
      updateCalculatedDom();
      return;
    }

    tableWrap.classList.remove("hidden");
    emptyState.classList.add("hidden");

    const payerOptionsHtml = (selectedId) =>
      `<option value="">Unassigned</option>` +
      trip.people
        .map(
          (p) =>
            `<option value="${escapeAttr(p.id)}" ${
              p.id === selectedId ? "selected" : ""
            }>${escapeHtml(p.name)}</option>`
        )
        .join("");

    // HEAD
    let headHtml = `<tr>
      <th class="col-person">Person / Expense &rarr;</th>`;

    trip.expenses.forEach((exp) => {
      const billVal = exp.totalPaise > 0 ? fromPaise(exp.totalPaise).toFixed(2) : "";
      const isEqual = exp.mode === "equal";
      headHtml += `
        <th class="col-expense" data-exp-col="${escapeAttr(exp.id)}">
          <div class="exp-header-top">
            <input
              type="text"
              class="exp-name-input"
              data-action="rename-expense"
              data-exp-id="${escapeAttr(exp.id)}"
              value="${escapeAttr(exp.name)}"
              aria-label="Expense name"
            />
            <button
              type="button"
              class="icon-btn"
              data-action="delete-expense"
              data-exp-id="${escapeAttr(exp.id)}"
              title="Remove expense column"
              aria-label="Remove ${escapeAttr(exp.name)}"
            >&times;</button>
          </div>

          <div class="exp-controls">
            <div class="mode-toggle" role="group" aria-label="Split mode for ${escapeAttr(exp.name)}">
              <button
                type="button"
                class="mode-btn ${isEqual ? "active" : ""}"
                data-action="set-mode"
                data-mode="equal"
                data-exp-id="${escapeAttr(exp.id)}"
              >Equal</button>
              <button
                type="button"
                class="mode-btn ${!isEqual ? "active" : ""}"
                data-action="set-mode"
                data-mode="custom"
                data-exp-id="${escapeAttr(exp.id)}"
              >Custom</button>
            </div>

            <div class="exp-input-row">
              <label for="bill_${escapeAttr(exp.id)}">${isEqual ? "Total bill" : "Bill (check)"}</label>
              <input
                id="bill_${escapeAttr(exp.id)}"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                class="header-num-input"
                data-action="edit-bill"
                data-exp-id="${escapeAttr(exp.id)}"
                value="${billVal}"
              />
            </div>

            <div class="exp-input-row">
              <label for="payer_${escapeAttr(exp.id)}">Paid by</label>
              <select
                id="payer_${escapeAttr(exp.id)}"
                class="header-select"
                data-action="edit-payer"
                data-exp-id="${escapeAttr(exp.id)}"
              >${payerOptionsHtml(exp.paidBy)}</select>
            </div>

            <div class="exp-mini-actions">
              <button type="button" class="link-btn-dark" data-action="include-all" data-exp-id="${escapeAttr(exp.id)}">All</button>
              <button type="button" class="link-btn-dark" data-action="exclude-all" data-exp-id="${escapeAttr(exp.id)}">None</button>
              ${
                !isEqual
                  ? `<button type="button" class="link-btn-dark" data-action="fill-equal-custom" data-exp-id="${escapeAttr(exp.id)}" title="Split the bill total equally into the custom boxes">Fill equal</button>`
                  : `<span style="font-size:0.71rem;color:#94a3b8;">Default split</span>`
              }
            </div>
          </div>
        </th>`;
    });

    headHtml += `
      <th class="col-total-share">Person Share<br/><small style="font-weight:400;opacity:0.8;">Row Total</small></th>
      <th class="col-paid">Paid</th>
      <th class="col-net">Net Balance<br/><small style="font-weight:400;opacity:0.8;">Paid &minus; Share</small></th>
    </tr>`;
    thead.innerHTML = headHtml;

    // BODY
    let bodyHtml = "";
    trip.people.forEach((person) => {
      bodyHtml += `<tr class="person-row" data-person-row="${escapeAttr(person.id)}">
        <td class="col-person">
          <div class="person-cell-inner">
            <input
              type="text"
              class="person-name-input"
              data-action="rename-person"
              data-person-id="${escapeAttr(person.id)}"
              value="${escapeAttr(person.name)}"
              aria-label="Person name"
            />
            <button
              type="button"
              class="icon-btn"
              data-action="delete-person"
              data-person-id="${escapeAttr(person.id)}"
              title="Remove person"
              aria-label="Remove ${escapeAttr(person.name)}"
            >&times;</button>
          </div>
        </td>`;

      trip.expenses.forEach((exp) => {
        const isInc = exp.included[person.id] !== false;
        const cellKey = `${exp.id}__${person.id}`;
        if (exp.mode === "equal") {
          bodyHtml += `
            <td class="${isInc ? "" : "cell-excluded"}" data-cell-td="${escapeAttr(cellKey)}">
              <div class="cell-inner">
                <input
                  type="checkbox"
                  class="cell-check"
                  data-action="toggle-include"
                  data-exp-id="${escapeAttr(exp.id)}"
                  data-person-id="${escapeAttr(person.id)}"
                  ${isInc ? "checked" : ""}
                  title="${isInc ? "Included — uncheck to exclude" : "Excluded — check to include"}"
                  aria-label="Include ${escapeAttr(person.name)} in ${escapeAttr(exp.name)}"
                />
                <span class="cell-share-text" data-cell-share="${escapeAttr(cellKey)}">
                  ${isInc ? `${escapeHtml(cur)}0.00` : "Excluded"}
                </span>
              </div>
            </td>`;
        } else {
          const customVal =
            exp.customPaise[person.id] > 0 ? fromPaise(exp.customPaise[person.id]).toFixed(2) : "";
          bodyHtml += `
            <td class="${isInc ? "" : "cell-excluded"}" data-cell-td="${escapeAttr(cellKey)}">
              <div class="cell-inner">
                <input
                  type="checkbox"
                  class="cell-check"
                  data-action="toggle-include"
                  data-exp-id="${escapeAttr(exp.id)}"
                  data-person-id="${escapeAttr(person.id)}"
                  ${isInc ? "checked" : ""}
                  title="${isInc ? "Included — uncheck to exclude" : "Excluded — check to include"}"
                  aria-label="Include ${escapeAttr(person.name)} in ${escapeAttr(exp.name)}"
                />
                <div class="custom-amount-wrap">
                  <span class="currency-prefix">${escapeHtml(cur)}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    class="cell-num-input"
                    data-action="edit-custom"
                    data-exp-id="${escapeAttr(exp.id)}"
                    data-person-id="${escapeAttr(person.id)}"
                    value="${customVal}"
                    ${isInc ? "" : "disabled"}
                    aria-label="${escapeAttr(person.name)} share for ${escapeAttr(exp.name)}"
                  />
                </div>
              </div>
            </td>`;
        }
      });

      bodyHtml += `
        <td class="col-total-share" data-row-share="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
        <td class="col-paid" data-row-paid="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
        <td class="col-net" data-row-net="${escapeAttr(person.id)}">${escapeHtml(cur)}0.00</td>
      </tr>`;
    });
    tbody.innerHTML = bodyHtml;

    // FOOT
    let footHtml = `<tr>
      <td class="col-person">Expense Total<div class="foot-meta">Column Total</div></td>`;

    trip.expenses.forEach((exp) => {
      footHtml += `
        <td class="foot-expense-cell" data-col-foot="${escapeAttr(exp.id)}">
          <div class="foot-total-main" data-col-total="${escapeAttr(exp.id)}">${escapeHtml(cur)}0.00</div>
          <div class="foot-meta" data-col-meta="${escapeAttr(exp.id)}">0 people</div>
          <div data-col-badge="${escapeAttr(exp.id)}"></div>
        </td>`;
    });

    footHtml += `
      <td class="foot-grand-total" id="footGrandShare">${escapeHtml(cur)}0.00</td>
      <td class="col-paid" id="footGrandPaid">${escapeHtml(cur)}0.00</td>
      <td class="col-net" id="footGrandNet">${escapeHtml(cur)}0.00</td>
    </tr>`;
    tfoot.innerHTML = footHtml;

    updateCalculatedDom();
  }

  // Updates ONLY calculated numbers & settlement panel so inputs never lose focus
  function updateCalculatedDom() {
    const trip = activeTrip();
    const cur = trip.currency;
    const calc = computeTripMath(trip);

    // Top summary stats
    document.getElementById("statGrandTotal").textContent = formatMoney(calc.grandTotalPaise, cur);
    document.getElementById("statPeopleCount").textContent = String(trip.people.length);
    document.getElementById("statExpenseCount").textContent = String(trip.expenses.length);

    const balEl = document.getElementById("statBalanceCheck");
    if (calc.emptyIncludedExpenses.length > 0) {
      balEl.textContent = "⚠ No one checked";
      balEl.className = "stat-value status-danger";
    } else if (calc.mismatchExpenses.length > 0) {
      balEl.textContent = `⚠ ${calc.mismatchExpenses.length} bill mismatch`;
      balEl.className = "stat-value status-warn";
    } else if (calc.isReconciled) {
      balEl.textContent = "✓ Balanced";
      balEl.className = "stat-value status-ok";
    } else {
      balEl.textContent = "Check totals";
      balEl.className = "stat-value status-danger";
    }

    // Cells & column footers
    trip.expenses.forEach((exp) => {
      const col = calc.columnResults[exp.id];
      if (!col) return;

      if (exp.mode === "equal") {
        trip.people.forEach((p) => {
          const span = document.querySelector(
            `[data-cell-share="${CSS.escape(`${exp.id}__${p.id}`)}"]`
          );
          if (!span) return;
          if (exp.included[p.id] === false) {
            span.textContent = "Excluded";
          } else {
            span.textContent = formatMoney(col.cellShares[p.id] || 0, cur);
          }
        });
      }

      const colTotalEl = document.querySelector(`[data-col-total="${CSS.escape(exp.id)}"]`);
      const colMetaEl = document.querySelector(`[data-col-meta="${CSS.escape(exp.id)}"]`);
      const colBadgeEl = document.querySelector(`[data-col-badge="${CSS.escape(exp.id)}"]`);

      if (colTotalEl) colTotalEl.textContent = formatMoney(col.colTotalPaise, cur);
      if (colMetaEl) {
        colMetaEl.textContent = `${col.includedCount} of ${trip.people.length} included`;
      }
      if (colBadgeEl) {
        if (col.includedCount === 0 && col.expectedBillPaise > 0) {
          colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-danger">Bill ${escapeHtml(formatMoney(col.expectedBillPaise, cur))} unassigned</span>`;
        } else if (exp.mode === "custom" && col.expectedBillPaise > 0) {
          if (col.diffPaise === 0) {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-ok">✓ Matches bill</span>`;
          } else if (col.diffPaise < 0) {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-warn">Short by ${escapeHtml(formatMoney(-col.diffPaise, cur))}</span>`;
          } else {
            colBadgeEl.innerHTML = `<span class="foot-badge foot-badge-danger">Over by ${escapeHtml(formatMoney(col.diffPaise, cur))}</span>`;
          }
        } else {
          colBadgeEl.innerHTML = "";
        }
      }
    });

    // Row totals
    trip.people.forEach((p) => {
      const shareEl = document.querySelector(`[data-row-share="${CSS.escape(p.id)}"]`);
      const paidEl = document.querySelector(`[data-row-paid="${CSS.escape(p.id)}"]`);
      const netEl = document.querySelector(`[data-row-net="${CSS.escape(p.id)}"]`);
      if (shareEl) shareEl.textContent = formatMoney(calc.personShares[p.id] || 0, cur);
      if (paidEl) paidEl.textContent = formatMoney(calc.personPaid[p.id] || 0, cur);
      if (netEl) {
        const net = calc.personNet[p.id] || 0;
        netEl.textContent = formatMoney(net, cur, true);
        netEl.className = `col-net ${net > 0 ? "net-positive" : net < 0 ? "net-negative" : "net-zero"}`;
      }
    });

    // Grand totals
    const footShare = document.getElementById("footGrandShare");
    const footPaid = document.getElementById("footGrandPaid");
    const footNet = document.getElementById("footGrandNet");
    if (footShare) footShare.textContent = formatMoney(calc.grandTotalPaise, cur);
    if (footPaid) footPaid.textContent = formatMoney(calc.totalPaidPaise, cur);
    if (footNet) {
      const netSum = calc.totalPaidPaise - calc.sumRowTotals;
      footNet.textContent = formatMoney(netSum, cur, netSum !== 0);
      footNet.className = `col-net ${netSum === 0 ? "status-ok" : "status-warn"}`;
    }

    // Settlement panel
    renderSettlementPanel(trip, calc);
  }

  function renderSettlementPanel(trip, calc) {
    const cur = trip.currency;
    const warnEl = document.getElementById("settlementWarning");
    const listEl = document.getElementById("settlementList");
    const gridEl = document.getElementById("personSummaryGrid");

    const notes = [];
    if (calc.unassignedExpenses.length > 0) {
      notes.push(
        `Assign <strong>Paid by</strong> for: ${calc.unassignedExpenses.map(escapeHtml).join(", ")}.`
      );
    }
    if (calc.emptyIncludedExpenses.length > 0) {
      notes.push(
        `Check at least one person for: ${calc.emptyIncludedExpenses.map(escapeHtml).join(", ")}.`
      );
    }
    if (calc.mismatchExpenses.length > 0) {
      notes.push(
        `Custom shares differ from bill total on: ${calc.mismatchExpenses
          .map((m) => `${escapeHtml(m.name)} (${m.diffPaise < 0 ? "short" : "over"} ${escapeHtml(formatMoney(Math.abs(m.diffPaise), cur))})`)
          .join(", ")}. Settlements use the custom share totals entered.`
      );
    }

    if (notes.length > 0) {
      warnEl.classList.remove("hidden");
      warnEl.innerHTML = notes.join(" ");
    } else {
      warnEl.classList.add("hidden");
      warnEl.innerHTML = "";
    }

    if (calc.grandTotalPaise === 0) {
      listEl.innerHTML = `<div class="settlement-empty" style="color:var(--text-muted);background:var(--surface-muted);border-color:var(--border);">Enter expense amounts to generate the settlement plan.</div>`;
    } else if (!calc.canSettle) {
      listEl.innerHTML = `<div class="settlement-empty" style="color:var(--warn);background:var(--warn-soft);border-color:#fcd34d;">Complete the missing assignments above to see exact transfers.</div>`;
    } else if (calc.settlements.length === 0) {
      listEl.innerHTML = `<div class="settlement-empty">✓ Everyone is already settled up!</div>`;
    } else {
      listEl.innerHTML = calc.settlements
        .map(
          (s) => `
          <div class="settlement-item">
            <div class="settlement-route">
              <strong>${escapeHtml(s.from)}</strong>
              <span class="settlement-arrow">pays &rarr;</span>
              <strong>${escapeHtml(s.to)}</strong>
            </div>
            <span class="settlement-amount">${escapeHtml(formatMoney(s.amountPaise, cur))}</span>
          </div>`
        )
        .join("");
    }

    gridEl.innerHTML = trip.people
      .map((p) => {
        const share = calc.personShares[p.id] || 0;
        const paid = calc.personPaid[p.id] || 0;
        const net = calc.personNet[p.id] || 0;
        const netCls = net > 0 ? "net-positive" : net < 0 ? "net-negative" : "net-zero";
        const netLabel = net > 0 ? "Gets back" : net < 0 ? "Owes" : "Settled";
        return `
          <div class="person-mini-card">
            <div class="person-mini-name">${escapeHtml(p.name)}</div>
            <div class="person-mini-row"><span>Share</span><span>${escapeHtml(formatMoney(share, cur))}</span></div>
            <div class="person-mini-row"><span>Paid</span><span>${escapeHtml(formatMoney(paid, cur))}</span></div>
            <div class="person-mini-row person-mini-net">
              <span>${netLabel}</span>
              <span class="${netCls}">${escapeHtml(formatMoney(Math.abs(net), cur))}</span>
            </div>
          </div>`;
      })
      .join("");
  }

  // -------- Actions & Event Wiring --------
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  let confirmCallback = null;
  function showConfirm(title, message, okLabel, onConfirm) {
    document.getElementById("confirmModalTitle").textContent = title;
    document.getElementById("confirmModalMessage").textContent = message;
    document.getElementById("confirmOkBtn").textContent = okLabel || "Confirm";
    confirmCallback = typeof onConfirm === "function" ? onConfirm : null;
    openModal("confirmModal");
    setTimeout(() => document.getElementById("confirmOkBtn").focus(), 40);
  }

  function showCopyFallback(title, text) {
    document.getElementById("copyModalTitle").textContent = title;
    const area = document.getElementById("copyModalText");
    area.value = text;
    openModal("copyModal");
    setTimeout(() => {
      area.focus();
      area.select();
    }, 40);
  }

  async function copyTextWithFallback(text, successMsg, modalTitle) {
    // 1. Modern Clipboard API
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return;
      } catch (_) {
        // fall through to execCommand
      }
    }
    // 2. execCommand('copy') fallback (useful in sandboxed/http/file contexts)
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(ta);
      if (copied) {
        showToast(successMsg);
        return;
      }
    } catch (_) {
      // fall through to modal
    }
    // 3. Clean selectable modal fallback
    showCopyFallback(modalTitle, text);
  }

  function buildWhatsAppSummary(trip, calc) {
    const cur = trip.currency;
    const lines = [];
    lines.push(`*${trip.name} — Bill Split Summary*`);
    lines.push(`Total Trip Cost: ${formatMoney(calc.grandTotalPaise, cur)}`);
    lines.push("");
    lines.push("*Expenses:*");
    trip.expenses.forEach((exp) => {
      const col = calc.columnResults[exp.id];
      const payer = trip.people.find((p) => p.id === exp.paidBy)?.name || "Unassigned";
      const excludedNames = trip.people
        .filter((p) => exp.included[p.id] === false)
        .map((p) => p.name);
      const exText = excludedNames.length > 0 ? ` (excl. ${excludedNames.join(", ")})` : "";
      lines.push(
        `• ${exp.name}: ${formatMoney(col.colTotalPaise, cur)} [${exp.mode}, paid by ${payer}]${exText}`
      );
    });
    lines.push("");
    lines.push("*Each Person's Total Share:*");
    trip.people.forEach((p) => {
      lines.push(
        `• ${p.name}: ${formatMoney(calc.personShares[p.id], cur)} (Paid: ${formatMoney(
          calc.personPaid[p.id],
          cur
        )})`
      );
    });
    if (calc.canSettle && calc.settlements.length > 0) {
      lines.push("");
      lines.push("*Settlements:*");
      calc.settlements.forEach((s) => {
        lines.push(`→ ${s.from} pays ${s.to}: ${formatMoney(s.amountPaise, cur)}`);
      });
    } else if (calc.canSettle && calc.grandTotalPaise > 0) {
      lines.push("");
      lines.push("Everyone is already settled up!");
    }
    return lines.join("\n");
  }

  function exportCsv() {
    const trip = activeTrip();
    const calc = computeTripMath(trip);
    const rows = [];

    // Header row
    rows.push([
      "Person",
      ...trip.expenses.map((e) => `${e.name} (${e.mode})`),
      "Total Share",
      "Total Paid",
      "Net Balance",
    ]);

    // Person rows
    trip.people.forEach((p) => {
      const expCells = trip.expenses.map((e) => {
        if (e.included[p.id] === false) return "Excluded";
        return fromPaise(calc.columnResults[e.id].cellShares[p.id] || 0).toFixed(2);
      });
      rows.push([
        p.name,
        ...expCells,
        fromPaise(calc.personShares[p.id] || 0).toFixed(2),
        fromPaise(calc.personPaid[p.id] || 0).toFixed(2),
        fromPaise(calc.personNet[p.id] || 0).toFixed(2),
      ]);
    });

    // Totals row
    rows.push([
      "Column Total",
      ...trip.expenses.map((e) => fromPaise(calc.columnResults[e.id].colTotalPaise).toFixed(2)),
      fromPaise(calc.grandTotalPaise).toFixed(2),
      fromPaise(calc.totalPaidPaise).toFixed(2),
      fromPaise(calc.totalPaidPaise - calc.sumRowTotals).toFixed(2),
    ]);

    // Paid By row
    rows.push([
      "Paid By",
      ...trip.expenses.map(
        (e) => trip.people.find((p) => p.id === e.paidBy)?.name || "Unassigned"
      ),
      "",
      "",
      "",
    ]);

    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
    a.href = url;
    a.download = `${slug}-split.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV exported!");
  }

  function exportJson() {
    const trip = activeTrip();
    const blob = new Blob([JSON.stringify(trip, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
    a.href = url;
    a.download = `${slug}-backup.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("JSON backup downloaded!");
  }

  function bindEvents() {
    // Trip name & currency
    document.getElementById("tripNameInput").addEventListener("input", (e) => {
      const trip = activeTrip();
      trip.name = e.target.value;
      const opt = document.querySelector(`#tripSelect option[value="${CSS.escape(trip.id)}"]`);
      if (opt) opt.textContent = trip.name || "Untitled Trip";
      saveState();
    });

    document.getElementById("currencySelect").addEventListener("change", (e) => {
      activeTrip().currency = e.target.value;
      saveState();
      renderMatrixFull();
    });

    // Trip switching
    document.getElementById("tripSelect").addEventListener("change", (e) => {
      state.activeTripId = e.target.value;
      saveState();
      renderTripSelector();
      renderMatrixFull();
    });

    document.getElementById("newTripBtn").addEventListener("click", () => {
      const t = normalizeTrip(createEmptyTrip(`Trip ${state.trips.length + 1}`, activeTrip().currency));
      state.trips.unshift(t);
      state.activeTripId = t.id;
      saveState();
      renderTripSelector();
      renderMatrixFull();
      showToast("Created new trip");
    });

    document.getElementById("deleteTripBtn").addEventListener("click", () => {
      if (state.trips.length <= 1) return;
      const trip = activeTrip();
      showConfirm(
        "Delete Trip",
        `Delete "${trip.name}"? This cannot be undone.`,
        "Delete Trip",
        () => {
          state.trips = state.trips.filter((t) => t.id !== trip.id);
          state.activeTripId = state.trips[0].id;
          saveState();
          renderTripSelector();
          renderMatrixFull();
          showToast("Trip deleted");
        }
      );
    });

    document.getElementById("loadSampleBtn").addEventListener("click", () => {
      const sample = normalizeTrip(createSampleTrip());
      state.trips.unshift(sample);
      state.activeTripId = sample.id;
      saveState();
      renderTripSelector();
      renderMatrixFull();
      showToast("Loaded sample Bangalore Weekend Trip");
    });

    // Modals close
    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () => {
        if (el.dataset.close === "confirmModal") confirmCallback = null;
        closeModal(el.dataset.close);
      });
    });

    document.getElementById("confirmOkBtn").addEventListener("click", () => {
      const cb = confirmCallback;
      confirmCallback = null;
      closeModal("confirmModal");
      if (cb) cb();
    });

    document.getElementById("copyModalSelectBtn").addEventListener("click", () => {
      const area = document.getElementById("copyModalText");
      area.focus();
      area.select();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal("personModal");
        closeModal("expenseModal");
        closeModal("confirmModal");
        closeModal("copyModal");
        confirmCallback = null;
      }
    });

    // Add Person modal
    document.getElementById("addPersonBtn").addEventListener("click", () => {
      document.getElementById("personNameInput").value = "";
      openModal("personModal");
      setTimeout(() => document.getElementById("personNameInput").focus(), 40);
    });

    document.getElementById("personForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = document.getElementById("personNameInput").value.trim();
      if (!raw) return;
      const names = raw
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const trip = activeTrip();
      names.forEach((name) => {
        const p = { id: uid("p"), name };
        trip.people.push(p);
        trip.expenses.forEach((exp) => {
          exp.included[p.id] = true;
          exp.customPaise[p.id] = 0;
        });
      });
      saveState();
      closeModal("personModal");
      renderMatrixFull();
      showToast(`Added ${names.length} ${names.length === 1 ? "person" : "people"}`);
    });

    // Add Expense modal
    document.getElementById("addExpenseBtn").addEventListener("click", () => {
      const trip = activeTrip();
      document.getElementById("expenseNameInput").value = "";
      document.getElementById("expenseModeSelect").value = "equal";
      document.getElementById("expenseTotalInput").value = "";
      const payerSel = document.getElementById("expensePaidBySelect");
      payerSel.innerHTML =
        `<option value="">Unassigned</option>` +
        trip.people
          .map((p) => `<option value="${escapeAttr(p.id)}">${escapeHtml(p.name)}</option>`)
          .join("");
      openModal("expenseModal");
      setTimeout(() => document.getElementById("expenseNameInput").focus(), 40);
    });

    document.getElementById("expenseForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("expenseNameInput").value.trim();
      if (!name) return;
      const mode = document.getElementById("expenseModeSelect").value === "custom" ? "custom" : "equal";
      const totalPaise = toPaise(document.getElementById("expenseTotalInput").value);
      const paidBy = document.getElementById("expensePaidBySelect").value;
      const trip = activeTrip();
      const included = {};
      const customPaise = {};
      trip.people.forEach((p) => {
        included[p.id] = true;
        customPaise[p.id] = 0;
      });
      trip.expenses.push({
        id: uid("e"),
        name,
        mode,
        totalPaise,
        paidBy,
        included,
        customPaise,
      });
      saveState();
      closeModal("expenseModal");
      renderMatrixFull();
      showToast(`Added "${name}"`);
    });

    // Matrix event delegation
    const table = document.getElementById("splitMatrix");

    table.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      const trip = activeTrip();
      const expId = btn.dataset.expId;
      const personId = btn.dataset.personId;
      const exp = trip.expenses.find((x) => x.id === expId);

      if (action === "delete-expense" && exp) {
        showConfirm(
          "Delete Expense",
          `Delete expense column "${exp.name}"?`,
          "Delete Expense",
          () => {
            trip.expenses = trip.expenses.filter((x) => x.id !== expId);
            saveState();
            renderMatrixFull();
            showToast(`Removed "${exp.name}"`);
          }
        );
      } else if (action === "delete-person") {
        const p = trip.people.find((x) => x.id === personId);
        if (!p) return;
        showConfirm(
          "Remove Person",
          `Remove "${p.name}" from this trip?`,
          "Remove",
          () => {
            trip.people = trip.people.filter((x) => x.id !== personId);
            trip.expenses.forEach((ex) => {
              delete ex.included[personId];
              delete ex.customPaise[personId];
              if (ex.paidBy === personId) ex.paidBy = "";
            });
            saveState();
            renderMatrixFull();
            showToast(`Removed "${p.name}"`);
          }
        );
      } else if (action === "set-mode" && exp) {
        const nextMode = btn.dataset.mode === "custom" ? "custom" : "equal";
        if (exp.mode === nextMode) return;
        if (nextMode === "custom") {
          // If custom fields are all zero and bill total exists, pre-fill equal shares for convenience
          const hasAnyCustom = trip.people.some(
            (p) => exp.included[p.id] !== false && (exp.customPaise[p.id] || 0) > 0
          );
          if (!hasAnyCustom && exp.totalPaise > 0) {
            const inc = trip.people.filter((p) => exp.included[p.id] !== false);
            if (inc.length > 0) {
              const base = Math.floor(exp.totalPaise / inc.length);
              const rem = exp.totalPaise - base * inc.length;
              inc.forEach((p, idx) => {
                exp.customPaise[p.id] = base + (idx < rem ? 1 : 0);
              });
            }
          }
        } else {
          // Switching to equal: if bill total is 0, adopt sum of custom values
          const customSum = trip.people.reduce(
            (acc, p) => acc + (exp.included[p.id] !== false ? exp.customPaise[p.id] || 0 : 0),
            0
          );
          if (exp.totalPaise === 0 && customSum > 0) {
            exp.totalPaise = customSum;
          }
        }
        exp.mode = nextMode;
        saveState();
        renderMatrixFull();
      } else if (action === "include-all" && exp) {
        trip.people.forEach((p) => (exp.included[p.id] = true));
        saveState();
        renderMatrixFull();
      } else if (action === "exclude-all" && exp) {
        trip.people.forEach((p) => (exp.included[p.id] = false));
        saveState();
        renderMatrixFull();
      } else if (action === "fill-equal-custom" && exp) {
        const inc = trip.people.filter((p) => exp.included[p.id] !== false);
        if (inc.length === 0) {
          showToast("Check at least one person first.");
          return;
        }
        if (exp.totalPaise <= 0) {
          showToast("Enter a Bill (check) total first.");
          return;
        }
        const base = Math.floor(exp.totalPaise / inc.length);
        const rem = exp.totalPaise - base * inc.length;
        inc.forEach((p, idx) => {
          exp.customPaise[p.id] = base + (idx < rem ? 1 : 0);
        });
        saveState();
        renderMatrixFull();
        showToast("Filled custom boxes equally");
      }
    });

    table.addEventListener("change", (e) => {
      const el = e.target;
      const action = el.dataset.action;
      if (!action) return;
      const trip = activeTrip();
      const exp = trip.expenses.find((x) => x.id === el.dataset.expId);

      if (action === "toggle-include" && exp) {
        exp.included[el.dataset.personId] = el.checked;
        saveState();
        renderMatrixFull();
      } else if (action === "edit-payer" && exp) {
        exp.paidBy = el.value;
        saveState();
        updateCalculatedDom();
      }
    });

    table.addEventListener("input", (e) => {
      const el = e.target;
      const action = el.dataset.action;
      if (!action) return;
      const trip = activeTrip();

      if (action === "rename-person") {
        const person = trip.people.find((p) => p.id === el.dataset.personId);
        if (person) {
          person.name = el.value;
          // Sync name inside "Paid by" dropdowns without losing focus
          document.querySelectorAll(`select[data-action="edit-payer"] option`).forEach((opt) => {
            if (opt.value === person.id) opt.textContent = person.name;
          });
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "rename-expense") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.name = el.value;
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "edit-bill") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.totalPaise = toPaise(el.value);
          saveState();
          updateCalculatedDom();
        }
      } else if (action === "edit-custom") {
        const exp = trip.expenses.find((x) => x.id === el.dataset.expId);
        if (exp) {
          exp.customPaise[el.dataset.personId] = toPaise(el.value);
          saveState();
          updateCalculatedDom();
        }
      }
    });

    // Share / Copy / Export / Import / Print
    document.getElementById("shareLinkBtn").addEventListener("click", () => {
      const trip = activeTrip();
      const baseUrl = window.location.href.split("#")[0];
      const url = `${baseUrl}#trip=${encodeTripToHash(trip)}`;
      copyTextWithFallback(url, "Shareable link copied!", "Copy Shareable Trip Link");
    });

    document.getElementById("copySummaryBtn").addEventListener("click", () => {
      const trip = activeTrip();
      const text = buildWhatsAppSummary(trip, computeTripMath(trip));
      copyTextWithFallback(text, "Summary copied for WhatsApp!", "Copy Summary for WhatsApp");
    });

    document.getElementById("exportCsvBtn").addEventListener("click", exportCsv);
    document.getElementById("exportJsonBtn").addEventListener("click", exportJson);

    document.getElementById("importJsonBtn").addEventListener("click", () => {
      document.getElementById("importJsonInput").click();
    });

    document.getElementById("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = normalizeTrip(JSON.parse(String(reader.result)));
          parsed.id = uid("trip");
          state.trips.unshift(parsed);
          state.activeTripId = parsed.id;
          saveState();
          renderTripSelector();
          renderMatrixFull();
          showToast(`Imported "${parsed.name}"`);
        } catch (_) {
          showToast("Invalid JSON backup file.");
        } finally {
          e.target.value = "";
        }
      };
      reader.readAsText(file);
    });

    document.getElementById("printBtn").addEventListener("click", () => window.print());
  }

  // -------- Boot --------
  loadState();
  renderTripSelector();
  renderMatrixFull();
  bindEvents();
})();
