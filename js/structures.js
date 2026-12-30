const FEE_STRUCTURE_CURRENCIES = Object.freeze({
  LRD: { label: "Liberian Dollar (LD)", symbol: "LD" },
  USD: { label: "US Dollar (USD)", symbol: "USD" },
});

function getFeeStructureErrorMessage(error, action, entity = "fee structure") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive. You can view existing fee structures, but you cannot make changes until the school is reactivated.";
  }
  if (code === "23505") {
    return "A fee structure already exists for this class, academic year, and semester.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed/.test(diagnostic)
  ) {
    if (action === "load") {
      return `You do not have permission to view ${entity} information for this school.`;
    }
    return `Could not ${action} this ${entity}. This school may be inactive, or your account may not have permission.`;
  }
  if (
    status === 401 ||
    code === "PGRST301" ||
    /invalid jwt|session.*expired|refresh token/.test(diagnostic)
  ) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect to load ${entity} information. Check your internet connection and try again.`;
  }
  if (code === "PGRST116") {
    return action === "update"
      ? "This fee structure is no longer available to update. Refresh the page and try again."
      : `Could not load ${entity} details. Refresh the page and try again.`;
  }
  if (code === "22023" || code === "23514" || code === "22P02") {
    if (diagnostic.includes("exactly one active academic year")) {
      return "Your school must have exactly one active academic year before copying a fee structure.";
    }
    return "Some fee structure information is invalid. Review your selections and try again.";
  }
  if (code === "23503") {
    if (diagnostic.includes("no matching semester")) {
      return error?.message || "No matching semester was found in the active academic year.";
    }
    return "The selected class, academic year, or semester is no longer available. Refresh the page and try again.";
  }
  return action === "load"
    ? `Could not load ${entity} information. Please try again.`
    : `Could not ${action} this ${entity}. Please try again.`;
}

function showFeeStructureError(error, action, entity = "fee structure") {
  console.error(`Fee structures page ${action} ${entity} error:`, error);
  const message = getFeeStructureErrorMessage(error, action, entity);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function formatFeeStructureMoney(amount, currencyCode) {
  const number = Number(amount);
  const formatted = Number.isFinite(number)
    ? number.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "0.00";
  const currency = FEE_STRUCTURE_CURRENCIES[currencyCode];

  return currency
    ? `${currency.symbol} ${formatted}`
    : `${formatted} (currency not set)`;
}

function getSelectedStructureCurrency(selectId) {
  return document.getElementById(selectId)?.value || "";
}

function summarizeFeeStructureRecords(structures = []) {
  const rows = Array.isArray(structures) ? structures : [];
  let activeCount = 0;
  let lrdCount = 0;
  let lrdTotal = 0;
  let usdCount = 0;
  let usdTotal = 0;
  let otherCount = 0;

  rows.forEach((row) => {
    const status = String(row?.status || "Active").trim().toLowerCase();
    if (status !== "inactive") {
      activeCount += 1;
    }

    const amount = Number(row?.total_amount);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    const currency = String(row?.currency_code || "").trim().toUpperCase();

    if (currency === "LRD") {
      lrdCount += 1;
      lrdTotal += safeAmount;
    } else if (currency === "USD") {
      usdCount += 1;
      usdTotal += safeAmount;
    } else {
      otherCount += 1;
    }
  });

  return {
    total: rows.length,
    activeCount,
    inactiveCount: Math.max(rows.length - activeCount, 0),
    lrdCount,
    lrdTotal,
    usdCount,
    usdTotal,
    otherCount,
  };
}

function hasActiveExtraStructureFilters() {
  const searchVal = document.getElementById("searchStructureInput")?.value.trim() || "";
  const classVal = document.getElementById("filterClassSelect")?.value || "";
  const statusVal = document.getElementById("filterStatusSelect")?.value || "";
  return Boolean(searchVal || classVal || statusVal);
}

function updateStructuresDashboardUI(displayedStructures = []) {
  const summary = summarizeFeeStructureRecords(displayedStructures);
  const hasExtraFilter = hasActiveExtraStructureFilters();

  const totalEl = document.getElementById("strKpiTotal");
  const totalSubEl = document.getElementById("strKpiTotalSub");
  const activeCardEl = document.getElementById("strKpiActiveCard");
  const activeEl = document.getElementById("strKpiActive");
  const activeSubEl = document.getElementById("strKpiActiveSub");
  const lrdTotalEl = document.getElementById("strKpiLrdTotal");
  const lrdSubEl = document.getElementById("strKpiLrdSub");
  const usdTotalEl = document.getElementById("strKpiUsdTotal");
  const usdSubEl = document.getElementById("strKpiUsdSub");
  const activeChipEl = document.getElementById("strActiveChip");
  const countChipEl = document.getElementById("strCountChip");
  const resetBtnEl = document.getElementById("strResetFiltersBtn");
  const shownPillEl = document.getElementById("strShownPill");
  const footerEl = document.getElementById("strTableFooter");
  const footerSummaryEl = document.getElementById("strFooterSummary");

  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent =
      summary.total === 0
        ? "No schedules matching view"
        : `${summary.total} class schedule${summary.total === 1 ? "" : "s"} in view`;
  }

  if (activeCardEl) {
    activeCardEl.classList.toggle("is-live", summary.activeCount > 0);
  }
  if (activeEl) activeEl.textContent = String(summary.activeCount);
  if (activeSubEl) {
    activeSubEl.textContent =
      summary.inactiveCount === 0
        ? "All shown schedules active"
        : `${summary.inactiveCount} inactive schedule${summary.inactiveCount === 1 ? "" : "s"}`;
  }

  if (lrdTotalEl) lrdTotalEl.textContent = formatFeeStructureMoney(summary.lrdTotal, "LRD");
  if (lrdSubEl) {
    lrdSubEl.textContent = `${summary.lrdCount} LD schedule${summary.lrdCount === 1 ? "" : "s"}`;
  }

  if (usdTotalEl) usdTotalEl.textContent = formatFeeStructureMoney(summary.usdTotal, "USD");
  if (usdSubEl) {
    usdSubEl.textContent = `${summary.usdCount} USD schedule${summary.usdCount === 1 ? "" : "s"}`;
  }

  if (activeChipEl) {
    activeChipEl.innerHTML = `<i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${summary.activeCount} Active`;
  }
  if (countChipEl) {
    countChipEl.textContent = `${summary.total} Structure${summary.total === 1 ? "" : "s"}`;
  }

  if (resetBtnEl) {
    resetBtnEl.hidden = !hasExtraFilter;
  }

  if (shownPillEl) {
    shownPillEl.hidden = !hasExtraFilter;
    if (hasExtraFilter) {
      shownPillEl.textContent = `${summary.total} shown`;
    }
  }

  if (footerEl) {
    footerEl.hidden = summary.total === 0 && !hasExtraFilter;
  }
  if (footerSummaryEl && !(summary.total === 0 && !hasExtraFilter)) {
    footerSummaryEl.textContent = `Showing ${summary.total} fee structure${summary.total === 1 ? "" : "s"} (LD: ${summary.lrdCount}, USD: ${summary.usdCount})`;
  }
}

let cachedPrintSchoolProfile = null;

async function getSchoolProfileForPrint() {
  if (cachedPrintSchoolProfile) return cachedPrintSchoolProfile;
  try {
    const { data, error } = await supabaseClient
      .from("schools")
      .select("school_name, school_motto, logo_url, address, city, country")
      .limit(1)
      .maybeSingle();
    if (!error && data) {
      cachedPrintSchoolProfile = data;
      return data;
    }
  } catch (err) {
    console.warn("Could not load school info for print sheet:", err);
  }
  return {};
}

function renderPrintSignaturesHtml() {
  return `
    <div class="print-signatures">
      <div class="print-prepared-block">
        <span class="print-prepared-title">Prepared By (tick one):</span>
        <div class="print-tick-options">
          <label class="print-tick-option"><span class="print-tick-box"></span> Accountant</label>
          <label class="print-tick-option"><span class="print-tick-box"></span> Admin / Principal</label>
        </div>
      </div>
      <div class="print-signature-line">Authorized Signature &amp; Date</div>
    </div>
  `;
}

async function printFeeStructureSheet({
  academicYear,
  semester,
  className,
  currencyCode,
  currencyLabel,
  status,
  items,
  totalAmount,
}) {
  const sheet = document.getElementById("structurePrintSheet");
  if (!sheet) {
    window.print();
    return;
  }

  const school = await getSchoolProfileForPrint();
  const address = [school.address, school.city, school.country]
    .filter(Boolean)
    .join(", ");
  const logoHtml = school.logo_url
    ? `<img class="print-sheet-logo" src="${escapeHTML(school.logo_url)}" alt="School logo" />`
    : "";
  const statusNormalized = String(status || "Active").trim();
  const statusClass =
    statusNormalized.toLowerCase() === "active"
      ? "print-status-pill--active"
      : "print-status-pill--inactive";
  const resolvedCurrencyLabel =
    currencyLabel ||
    FEE_STRUCTURE_CURRENCIES[currencyCode]?.label ||
    currencyCode ||
    "N/A";
  const resolvedTotal = formatFeeStructureMoney(totalAmount, currencyCode);
  const generatedDate = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const rowsHtml =
    items && items.length > 0
      ? items
          .map(
            (item, idx) => `
          <tr>
            <td class="print-col-index">${idx + 1}</td>
            <td>${escapeHTML(item.fee_name || "")}</td>
            <td class="print-col-amount">${escapeHTML(
              formatFeeStructureMoney(item.amount, currencyCode),
            )}</td>
          </tr>`,
          )
          .join("")
      : `<tr><td colspan="3" style="text-align: center; color: #64748b; padding: 18px;">No fee items listed.</td></tr>`;

  sheet.innerHTML = `
    <header class="print-sheet-header">
      <div class="print-sheet-brand">
        ${logoHtml}
        <div class="print-sheet-school">
          <h1>${escapeHTML(school.school_name || "School Fee Schedule")}</h1>
          ${school.school_motto ? `<p class="print-sheet-motto">${escapeHTML(school.school_motto)}</p>` : ""}
          ${address ? `<p>${escapeHTML(address)}</p>` : ""}
        </div>
      </div>
      <div class="print-sheet-title">
        <span class="print-sheet-badge">Official Fee Schedule</span>
        <h2>Fee Structure</h2>
        <span class="print-status-pill ${statusClass}">${escapeHTML(statusNormalized)}</span>
      </div>
    </header>

    <section class="print-meta-grid">
      <div class="print-meta-item">
        <span class="print-meta-label">Academic Year</span>
        <span class="print-meta-value">${escapeHTML(academicYear || "N/A")}</span>
      </div>
      <div class="print-meta-item">
        <span class="print-meta-label">Semester</span>
        <span class="print-meta-value">${escapeHTML(semester || "N/A")}</span>
      </div>
      <div class="print-meta-item">
        <span class="print-meta-label">Class</span>
        <span class="print-meta-value">${escapeHTML(className || "N/A")}</span>
      </div>
      <div class="print-meta-item">
        <span class="print-meta-label">Currency</span>
        <span class="print-meta-value">${escapeHTML(resolvedCurrencyLabel)}</span>
      </div>
    </section>

    <h3 class="print-section-title">Fee Breakdown</h3>
    <div class="print-table-wrap">
      <table class="print-fee-table">
        <thead>
          <tr>
            <th class="print-col-index">#</th>
            <th>Fee Item</th>
            <th class="print-col-amount">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="2">Total Payable</td>
            <td class="print-col-amount">${escapeHTML(resolvedTotal)}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    ${renderPrintSignaturesHtml()}

    <footer class="print-sheet-footer">
      <span>${escapeHTML(school.school_name || "School")} · Fee Structure</span>
      <span>Generated ${escapeHTML(generatedDate)}</span>
    </footer>
  `;

  waitForPrintImagesAndPrint(sheet);
}

function waitForPrintImagesAndPrint(sheet) {
  const images = [...sheet.querySelectorAll("img")].filter((img) => !img.complete);
  if (!images.length) {
    window.requestAnimationFrame(() => window.print());
    return;
  }

  let printed = false;
  const runPrint = () => {
    if (printed) return;
    printed = true;
    window.print();
  };
  const fallbackTimer = window.setTimeout(runPrint, 800);
  Promise.all(
    images.map(
      (img) =>
        new Promise((resolve) => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        }),
    ),
  ).then(() => {
    window.clearTimeout(fallbackTimer);
    runPrint();
  });
}

async function printAllFeeStructuresSheet(structuresWithItems) {
  const sheet = document.getElementById("structurePrintSheet");
  if (!sheet) {
    window.print();
    return;
  }

  const school = await getSchoolProfileForPrint();
  const address = [school.address, school.city, school.country]
    .filter(Boolean)
    .join(", ");
  const logoHtml = school.logo_url
    ? `<img class="print-sheet-logo" src="${escapeHTML(school.logo_url)}" alt="School logo" />`
    : "";
  const generatedDate = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const semesterOrder = (name) => {
    const match = String(name || "").match(/(\d+)/);
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  };

  const classesMap = new Map();

  structuresWithItems.forEach((s) => {
    const classKey = s.className || "Class";
    if (!classesMap.has(classKey)) {
      classesMap.set(classKey, []);
    }
    classesMap.get(classKey).push(s);
  });

  const sortedClassGroups = [...classesMap.entries()].sort(([a], [b]) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );

  const cardsHtml = sortedClassGroups
    .map(([className, entries]) => {
      const sortedEntries = [...entries].sort(
        (a, b) =>
          semesterOrder(a.semester) - semesterOrder(b.semester) ||
          String(a.semester || "").localeCompare(
            String(b.semester || ""),
            undefined,
            { numeric: true },
          ),
      );
      const yearsLabel = [
        ...new Set(sortedEntries.map((e) => e.academicYear).filter(Boolean)),
      ].join(", ");
      const gridClass =
        sortedEntries.length === 1
          ? "print-semester-grid print-semester-grid--single"
          : "print-semester-grid";

      const semesterPanelsHtml = sortedEntries
        .map((s) => {
          const statusNormalized = String(s.status || "Active").trim();
          const statusClass =
            statusNormalized.toLowerCase() === "active"
              ? "print-status-pill--active"
              : "print-status-pill--inactive";
          const rowsHtml =
            s.items && s.items.length > 0
              ? s.items
                  .map(
                    (item, idx) => `
                  <tr>
                    <td class="print-col-index">${idx + 1}</td>
                    <td>${escapeHTML(item.fee_name || item.name || "")}</td>
                    <td class="print-col-amount">${escapeHTML(
                      formatFeeStructureMoney(item.amount, s.currencyCode),
                    )}</td>
                  </tr>`,
                  )
                  .join("")
              : `<tr><td colspan="3" style="text-align: center; color: #64748b; padding: 12px;">No fee items listed.</td></tr>`;

          return `
            <div class="print-semester-panel">
              <div class="print-semester-panel-header">
                <span class="print-semester-name">${escapeHTML(s.semester || "Semester")}</span>
                <span class="print-semester-meta">
                  <span>${escapeHTML(s.currencyCode || "N/A")}</span>
                  <span class="print-status-pill ${statusClass}">${escapeHTML(statusNormalized)}</span>
                </span>
              </div>
              <table class="print-fee-table">
                <thead>
                  <tr>
                    <th class="print-col-index">#</th>
                    <th>Fee Item</th>
                    <th class="print-col-amount">Amount</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
                <tfoot>
                  <tr>
                    <td colspan="2">${escapeHTML(s.semester || "Semester")} Total</td>
                    <td class="print-col-amount">${escapeHTML(formatFeeStructureMoney(s.totalAmount, s.currencyCode))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          `;
        })
        .join("");

      return `
        <section class="print-schedule-card">
          <div class="print-schedule-card-header">
            <div>
              <h3 class="print-schedule-card-title">${escapeHTML(className)}</h3>
              <p class="print-schedule-card-meta">${escapeHTML(yearsLabel || "N/A")} · ${sortedEntries.length} semester${sortedEntries.length === 1 ? "" : "s"}</p>
            </div>
          </div>
          <div class="${gridClass}">
            ${semesterPanelsHtml}
          </div>
        </section>
      `;
    })
    .join("");

  sheet.innerHTML = `
    <header class="print-sheet-header">
      <div class="print-sheet-brand">
        ${logoHtml}
        <div class="print-sheet-school">
          <h1>${escapeHTML(school.school_name || "School Fee Schedule")}</h1>
          ${school.school_motto ? `<p class="print-sheet-motto">${escapeHTML(school.school_motto)}</p>` : ""}
          ${address ? `<p>${escapeHTML(address)}</p>` : ""}
        </div>
      </div>
      <div class="print-sheet-title">
        <span class="print-sheet-badge">Official Fee Schedule</span>
        <h2>Fee Structures</h2>
      </div>
    </header>

    ${cardsHtml}

    ${renderPrintSignaturesHtml()}

    <footer class="print-sheet-footer">
      <span>${escapeHTML(school.school_name || "School")} · Fee Structures</span>
      <span>Generated ${escapeHTML(generatedDate)}</span>
    </footer>
  `;

  waitForPrintImagesAndPrint(sheet);
}

async function updateFeeStructure(shouldPrint = false) {
  const structureId = document.getElementById("editStructureId")?.value;
  const status = document.getElementById("editStatusSelect")?.value;
  const currencyCode = getSelectedStructureCurrency("editCurrencyCodeSelect");

  if (!structureId) {
    if (typeof showToast === "function")
      showToast("Invalid structure target.", "error");
    return;
  }

  if (!FEE_STRUCTURE_CURRENCIES[currencyCode]) {
    if (typeof showToast === "function")
      showToast("Please select a valid currency.", "error");
    return;
  }

  if (tempEditFeeItems.length === 0) {
    if (typeof showToast === "function")
      showToast("Please add at least one fee item.", "error");
    return;
  }

  const totalAmount = tempEditFeeItems.reduce(
    (sum, item) => sum + Number(item.amount),
    0,
  );

  const originalStatus =
    document.getElementById("editStructureModal")?.dataset.originalStatus;
  const originalCurrencyCode =
    document.getElementById("editStructureModal")?.dataset.originalCurrencyCode;
  const originalItemsJson =
    document.getElementById("editStructureModal")?.dataset.originalItems;

  const currentItemsJson = normalizeItems(tempEditFeeItems);

  if (
    status === originalStatus &&
    currencyCode === originalCurrencyCode &&
    currentItemsJson === originalItemsJson
  ) {
    if (typeof showToast === "function")
      showToast("No changes detected.", "info");
    return;
  }

  const btnUpdate = document.getElementById("btnUpdateStructure");
  const btnUpdateAndPrint = document.getElementById(
    "btnUpdateAndPrintStructure",
  );

  const originalUpdateText = btnUpdate ? btnUpdate.innerHTML : "";
  const originalPrintText = btnUpdateAndPrint
    ? btnUpdateAndPrint.innerHTML
    : "";

  if (btnUpdate) {
    btnUpdate.disabled = true;
    if (!shouldPrint) btnUpdate.innerHTML = `Updating...`;
  }
  if (btnUpdateAndPrint) {
    btnUpdateAndPrint.disabled = true;
    if (shouldPrint) btnUpdateAndPrint.innerHTML = `Updating...`;
  }

  try {
    const { error: rpcErr } = await supabaseClient.rpc(
      "update_fee_structure_atomic",
      {
        p_structure_id: structureId,
        p_status: status,
        p_total_amount: totalAmount,
        p_items: tempEditFeeItems,
        p_currency_code: currencyCode,
      },
    );

    if (rpcErr) throw rpcErr;

    if (typeof showToast === "function") {
      showToast("Fee Structure updated successfully!", "success");
    }

    const editPrintPayload = shouldPrint
      ? {
          academicYear:
            document.getElementById("editAcademicYear")?.value || "N/A",
          semester: document.getElementById("editSemester")?.value || "N/A",
          className: document.getElementById("editClass")?.value || "N/A",
          currencyCode,
          status,
          items: tempEditFeeItems.map((item) => ({ ...item })),
          totalAmount,
        }
      : null;

    const modal = document.getElementById("editStructureModal");
    if (modal) modal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();

    if (typeof populateFilterDropdowns === "function") {
      await populateFilterDropdowns();
    }
    if (typeof fetchFilteredFeeStructures === "function") {
      await fetchFilteredFeeStructures();
    } else if (typeof loadFeeStructures === "function") {
      await loadFeeStructures();
    }

    if (editPrintPayload) {
      await printFeeStructureSheet(editPrintPayload);
    }
  } catch (err) {
    showFeeStructureError(err, "update");
  } finally {
    if (btnUpdate) {
      btnUpdate.disabled = false;
      btnUpdate.innerHTML = originalUpdateText;
    }
    if (btnUpdateAndPrint) {
      btnUpdateAndPrint.disabled = false;
      btnUpdateAndPrint.innerHTML = originalPrintText;
    }
  }
}

window.updateFeeStructure = updateFeeStructure;

const normalizeItems = (arr) =>
  JSON.stringify(
    (arr || [])
      .map((i) => {
        const rawName = i?.name || i?.fee_name || "";
        return {
          name: rawName.trim().toLowerCase(),
          amount: Number(i?.amount || 0),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

function closeCreateModal() {
  const modal = document.getElementById("structureModal");
  if (modal) modal.style.display = "none";
  tempFeeItems = [];
  renderTempFeeItems();
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

let tempFeeItems = [];

const addItemForm = document.getElementById("addItemForm");
const feeItemNameInput = document.getElementById("feeItemName");
const feeItemAmountInput = document.getElementById("feeItemAmount");
const feeItemsBody = document.getElementById("feeItemsBody");
const totalFeeAmountEl = document.getElementById("totalFeeAmount");
const currencyCodeSelect = document.getElementById("currencyCodeSelect");
const editCurrencyCodeSelect = document.getElementById(
  "editCurrencyCodeSelect",
);

function renderTempFeeItems() {
  if (!feeItemsBody) return;

  feeItemsBody.innerHTML = "";

  if (tempFeeItems.length === 0) {
    feeItemsBody.innerHTML = `
      <tr>
        <td colspan="3" style="text-align: center; color: #888; padding: 12px;">
          No fee items added yet.
        </td>
      </tr>
    `;
    if (totalFeeAmountEl) {
      totalFeeAmountEl.textContent = formatFeeStructureMoney(
        0,
        getSelectedStructureCurrency("currencyCodeSelect"),
      );
    }
    return;
  }

  let grandTotal = 0;

  tempFeeItems.forEach((item, index) => {
    grandTotal += Number(item.amount);

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHTML(item.name || "")}</td>
      <td>${escapeHTML(
        formatFeeStructureMoney(
          item.amount,
          getSelectedStructureCurrency("currencyCodeSelect"),
        ),
      )}</td>
      <td style="text-align: right;">
        <button type="button" class="structures-actions-btn delete-addItem" data-index="${index}">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </td>
    `;
    feeItemsBody.appendChild(tr);
  });

  if (totalFeeAmountEl) {
    totalFeeAmountEl.textContent = formatFeeStructureMoney(
      grandTotal,
      getSelectedStructureCurrency("currencyCodeSelect"),
    );
  }
}

currencyCodeSelect?.addEventListener("change", renderTempFeeItems);

if (addItemForm) {
  addItemForm.addEventListener("submit", (e) => {
    e.preventDefault();

    const name = feeItemNameInput?.value.trim();
    const rawAmount = document.getElementById("feeItemAmount")?.value.trim();
    const amount = parseFloat(rawAmount);

    if (!name || rawAmount === "" || isNaN(amount) || amount < 0) {
      showToast(
        "Please provide a valid item name and non-negative amount.",
        "error",
      );
      return;
    }

    const exists = tempFeeItems.some(
      (item) => item.name.toLowerCase() === name.toLowerCase(),
    );
    if (exists) {
      showToast(`"${name}" is already in the list.`, "error");
      return;
    }

    tempFeeItems.push({ name, amount });

    renderTempFeeItems();

    addItemForm.reset();
    const modalEl = document.getElementById("addItemModal");
    if (modalEl) modalEl.style.display = "none";
  });
}

if (feeItemsBody) {
  feeItemsBody.addEventListener("click", (e) => {
    const deleteBtn = e.target.closest(".delete-addItem");
    if (deleteBtn) {
      const index = deleteBtn.getAttribute("data-index");
      tempFeeItems.splice(index, 1);
      renderTempFeeItems();
    }
  });
}

let cachedActiveClasses = [];

async function populateInitialDropdowns() {
  const academicYearSelect = document.getElementById("academicYearSelect");
  const classSelect = document.getElementById("classSelect");

  try {
    if (academicYearSelect) {
      const { data: years, error: yearsErr } = await supabaseClient
        .from("academic_years")
        .select("id, year_label")
        .eq("status", "Active")
        .order("year_label", { ascending: false });

      if (yearsErr) throw yearsErr;

      academicYearSelect.replaceChildren(new Option("Select Academic Year", ""));
      years?.forEach((yr) => {
        academicYearSelect.add(
          new Option(String(yr.year_label ?? ""), String(yr.id ?? "")),
        );
      });
    }

    if (classSelect) {
      const { data: classes, error: classErr } = await supabaseClient
        .from("classes")
        .select("id, name")
        .eq("status", "active")
        .order("name", { ascending: true });

      if (classErr) throw classErr;

      cachedActiveClasses = classes || [];
      classSelect.innerHTML = `<option value="">Select Class</option><option value="__all__">All Classes (Apply to All)</option>`;
      cachedActiveClasses.forEach((cls) => {
        classSelect.innerHTML += `<option value="${escapeHTML(cls.id)}">${escapeHTML(cls.name || "")}</option>`;
      });
    }
  } catch (err) {
    showFeeStructureError(err, "load", "fee setup options");
  }
}

async function fetchSemestersForYear(academicYearId) {
  const semesterSelect = document.getElementById("semesterSelect");
  if (!semesterSelect) return;

  if (!academicYearId) {
    semesterSelect.innerHTML = `<option value="">Select Semester</option>`;
    return;
  }

  try {
    const { data: terms, error } = await supabaseClient
      .from("terms")
      .select("id, name")
      .eq("academic_year_id", academicYearId)
      .order("name", { ascending: true });

    if (error) throw error;

    semesterSelect.innerHTML = `<option value="">Select Semester</option>`;

    if (!terms || terms.length === 0) {
      semesterSelect.innerHTML += `<option value="" disabled>No semesters found for this year</option>`;
      return;
    }

    terms.forEach((tm) => {
        semesterSelect.innerHTML += `<option value="${escapeHTML(tm.id)}">${escapeHTML(tm.name || "")}</option>`;
    });
  } catch (err) {
    showFeeStructureError(err, "load", "semesters");
    semesterSelect.innerHTML = `<option value="">Could not load semesters</option>`;
  }
}

const academicYearSelect = document.getElementById("academicYearSelect");

async function saveFeeStructure(shouldPrint = false) {
  const academicYearId = document.getElementById("academicYearSelect")?.value;
  const termId = document.getElementById("semesterSelect")?.value;
  const classId = document.getElementById("classSelect")?.value;
  const currencyCode = getSelectedStructureCurrency("currencyCodeSelect");
  const status = document.getElementById("statusSelect")?.value || "Active";

  if (!academicYearId || !termId || !classId) {
    showToast("Please select Academic Year, Semester, and Class.", "error");
    return;
  }

  if (!FEE_STRUCTURE_CURRENCIES[currencyCode]) {
    showToast("Please select a valid currency.", "error");
    return;
  }

  if (tempFeeItems.length === 0) {
    showToast("Please add at least one fee item before saving.", "error");
    return;
  }

  const totalAmount = tempFeeItems.reduce(
    (sum, item) => sum + Number(item.amount),
    0,
  );

  const saveBtn = document.getElementById("saveStructureBtn");
  const saveAndPrintBtn = document.getElementById("saveAndPrintBtn");
  if (saveBtn) saveBtn.disabled = true;
  if (saveAndPrintBtn) saveAndPrintBtn.disabled = true;

  const originalSaveText = saveBtn ? saveBtn.innerHTML : "";
  const originalPrintText = saveAndPrintBtn ? saveAndPrintBtn.innerHTML : "";

  if (saveBtn && !shouldPrint) saveBtn.innerHTML = "Saving...";
  if (saveAndPrintBtn && shouldPrint) saveAndPrintBtn.innerHTML = "Saving...";

  try {
    const academicYearLabel =
      document.getElementById("academicYearSelect")?.selectedOptions?.[0]
        ?.text || "N/A";
    const semesterLabel =
      document.getElementById("semesterSelect")?.selectedOptions?.[0]?.text ||
      "N/A";

    let savePrintPayload = null;
    let bulkPrintPayloads = null;

    if (classId === "__all__") {
      if (!cachedActiveClasses.length) {
        showToast("No active classes found to apply this fee structure.", "error");
        return;
      }

      let createdCount = 0;
      let skippedCount = 0;
      const createdPayloads = [];

      for (const cls of cachedActiveClasses) {
        const { error } = await supabaseClient.rpc(
          "create_fee_structure_atomic",
          {
            p_academic_year_id: academicYearId,
            p_term_id: termId,
            p_class_id: cls.id,
            p_status: status,
            p_total_amount: totalAmount,
            p_items: tempFeeItems,
            p_currency_code: currencyCode,
          },
        );
        if (error) {
          if (String(error.code || "") === "23505") {
            skippedCount += 1;
            continue;
          }
          throw error;
        }
        createdCount += 1;
        createdPayloads.push({
          academicYear: academicYearLabel,
          semester: semesterLabel,
          className: cls.name || "Class",
          currencyCode,
          status,
          items: tempFeeItems.map((item) => ({ ...item })),
          totalAmount,
        });
      }

      if (createdCount === 0) {
        showToast(
          "All active classes already have a fee structure for this year and semester.",
          "info",
        );
        return;
      }

      const skippedMsg =
        skippedCount > 0 ? ` (${skippedCount} already existed, skipped)` : "";
      showToast(
        `Created fee structures for ${createdCount} class${createdCount === 1 ? "" : "es"}${skippedMsg}.`,
        "success",
      );
      if (shouldPrint) bulkPrintPayloads = createdPayloads;
    } else {
      const { error } = await supabaseClient.rpc(
        "create_fee_structure_atomic",
        {
          p_academic_year_id: academicYearId,
          p_term_id: termId,
          p_class_id: classId,
          p_status: status,
          p_total_amount: totalAmount,
          p_items: tempFeeItems,
          p_currency_code: currencyCode,
        },
      );

      if (error) throw error;

      showToast("Fee Structure saved successfully!", "success");

      if (shouldPrint) {
        savePrintPayload = {
          academicYear: academicYearLabel,
          semester: semesterLabel,
          className:
            document.getElementById("classSelect")?.selectedOptions?.[0]
              ?.text || "N/A",
          currencyCode,
          status,
          items: tempFeeItems.map((item) => ({ ...item })),
          totalAmount,
        };
      }
    }

    if (typeof populateFilterDropdowns === "function") {
      await populateFilterDropdowns();
    }
    if (typeof fetchFilteredFeeStructures === "function") {
      await fetchFilteredFeeStructures();
    } else if (typeof loadFeeStructures === "function") {
      await loadFeeStructures();
    }

    tempFeeItems = [];
    renderTempFeeItems();
    document.getElementById("structureForm")?.reset();

    const semesterSelect = document.getElementById("semesterSelect");
    if (semesterSelect) {
      semesterSelect.innerHTML = `<option value="">Select Semester</option>`;
    }

    const modal = document.getElementById("structureModal");
    if (modal) modal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();

    if (bulkPrintPayloads && bulkPrintPayloads.length > 0) {
      await printAllFeeStructuresSheet(bulkPrintPayloads);
    } else if (savePrintPayload) {
      await printFeeStructureSheet(savePrintPayload);
    }
  } catch (err) {
    showFeeStructureError(err, "create");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
    if (saveAndPrintBtn) saveAndPrintBtn.disabled = false;

    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = originalSaveText;
    }
    if (saveAndPrintBtn) {
      saveAndPrintBtn.disabled = false;
      saveAndPrintBtn.innerHTML = originalPrintText;
    }
  }
}

function parseFeeStructureCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
      if (char === "\r" && source[index + 1] === "\n") index += 1;
    } else cell += char;
  }
  if (quoted) throw new Error("The CSV has an unclosed quoted value.");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

const FEE_TEMPLATE_SAMPLE_ITEMS = Object.freeze({
  LRD: [
    ["Tuition Fee", "12000.00"],
    ["Registration and ID Card Fee", "1500.00"],
    ["Academic Support and Materials", "2000.00"],
    ["Examination and Assessment Fee", "1500.00"],
    ["Library and Technology Fee", "1250.00"],
    ["Development and Activity Fee", "1500.00"],
  ],
  USD: [
    ["Tuition Fee", "100.00"],
    ["Registration and ID Card Fee", "20.00"],
    ["Academic Support and Materials", "25.00"],
    ["Examination and Assessment Fee", "15.00"],
    ["Library and Technology Fee", "15.00"],
    ["Development and Activity Fee", "15.00"],
  ],
});

function buildFeeStructureTemplateData(options = {}) {
  const {
    years = [],
    terms = [],
    classes = [],
    defaultCurrency = "LRD",
  } = options;
  const headers = [
    "academic_year",
    "semester",
    "class",
    "currency",
    "status",
    "fee_name",
    "amount",
  ];
  const validYears = (years || []).filter((y) => String(y?.year_label || "").trim());
  const chosenYear =
    validYears.find((y) => isStructureLookupActive(y.status)) || validYears[0] || null;
  const yearLabel = chosenYear
    ? String(chosenYear.year_label).trim()
    : "2026/2027";

  const yearTerms = chosenYear
    ? (terms || []).filter(
        (t) =>
          String(t?.academic_year_id || "") === String(chosenYear.id) &&
          String(t?.name || "").trim(),
      )
    : [];
  const sortedTerms = [...yearTerms].sort((a, b) =>
    String(a.name).localeCompare(String(b.name), undefined, { numeric: true }),
  );
  const templateSemesters = sortedTerms.length
    ? sortedTerms.map((t) => String(t.name).trim())
    : ["1st Semester"];

  const nonEmptyClasses = (classes || []).filter((c) => String(c?.name || "").trim());
  const activeClasses = nonEmptyClasses.filter((c) => isStructureLookupActive(c.status));
  const chosenClasses = activeClasses.length ? activeClasses : nonEmptyClasses;
  const sortedClasses = [...chosenClasses].sort((a, b) =>
    String(a.name).localeCompare(String(b.name), undefined, { numeric: true }),
  );
  const templateClasses = sortedClasses.length
    ? sortedClasses.map((c) => String(c.name).trim())
    : ["Grade 9"];

  const normalizedCurrency = String(defaultCurrency || "").trim().toUpperCase();
  const currency = FEE_STRUCTURE_CURRENCIES[normalizedCurrency]
    ? normalizedCurrency
    : "LRD";
  const sampleItems =
    FEE_TEMPLATE_SAMPLE_ITEMS[currency] || FEE_TEMPLATE_SAMPLE_ITEMS.LRD;

  const lines = [headers];
  templateSemesters.forEach((semesterName) => {
    const isSecondSemester = /\b(?:2(?:nd)?|second|two|ii)\b/i.test(semesterName);
    const itemsForSemester = isSecondSemester
      ? sampleItems.filter(([name]) => !/registration/i.test(name))
      : sampleItems;

    templateClasses.forEach((className) => {
      itemsForSemester.forEach(([feeName, amount]) => {
        lines.push([
          yearLabel,
          semesterName,
          className,
          currency,
          "Active",
          feeName,
          amount,
        ]);
      });
    });
  });

  const slug = yearLabel.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return {
    lines,
    yearLabel,
    semesterCount: templateSemesters.length,
    classCount: templateClasses.length,
    currency,
    filename: slug
      ? `fee-structures-template-${slug}.csv`
      : "fee-structures-import-template.csv",
  };
}

async function downloadFeeStructureImportTemplate() {
  const btn = document.getElementById("downloadFeeStructureTemplateBtn");
  const originalHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing...';
  }

  let templateData = null;
  let usedFallback = false;

  try {
    if (typeof supabaseClient === "undefined" || !supabaseClient) {
      throw new Error("Supabase client is not initialized.");
    }
    const [yearsRes, termsRes, classesRes, feeRes] = await Promise.all([
      supabaseClient
        .from("academic_years")
        .select("id, year_label, status")
        .order("year_label", { ascending: false }),
      supabaseClient
        .from("terms")
        .select("id, name, status, academic_year_id")
        .order("name", { ascending: true }),
      supabaseClient
        .from("classes")
        .select("id, name, status")
        .order("name", { ascending: true }),
      supabaseClient
        .from("fee_structures")
        .select("currency_code")
        .order("created_at", { ascending: false })
        .limit(1),
    ]);

    if (yearsRes.error) throw yearsRes.error;
    if (termsRes.error) throw termsRes.error;
    if (classesRes.error) throw classesRes.error;

    const latestCurrency = !feeRes.error ? feeRes.data?.[0]?.currency_code : "";
    templateData = buildFeeStructureTemplateData({
      years: yearsRes.data || [],
      terms: termsRes.data || [],
      classes: classesRes.data || [],
      defaultCurrency: latestCurrency || "LRD",
    });
  } catch (err) {
    console.warn("Could not build smart school fee template; using fallback:", err);
    usedFallback = true;
    templateData = buildFeeStructureTemplateData();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml || '<i class="fa-solid fa-download"></i> Template';
    }
  }

  const csv = templateData.lines
    .map((line) =>
      line.map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = templateData.filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  if (typeof showToast === "function") {
    if (usedFallback) {
      showToast(
        "Could not load school classes; downloaded a basic CSV template instead.",
        "info",
      );
    } else {
      showToast(
        `Downloaded template for ${templateData.yearLabel} (${templateData.semesterCount} semester${templateData.semesterCount === 1 ? "" : "s"}, ${templateData.classCount} class${templateData.classCount === 1 ? "" : "es"}).`,
        "success",
      );
    }
  }
}

function feeImportKey(value) {
  return String(value || "").trim().toLocaleLowerCase();
}

function formatFeeImportAmountInput(amount) {
  const num = Number(amount);
  return Number.isFinite(num) && num >= 0 ? num.toFixed(2) : "";
}

function parseFeeImportAmount(rawValue) {
  const cleaned = String(rawValue ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return { valid: false, value: NaN };
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) {
    return { valid: false, value: NaN };
  }
  return { valid: true, value };
}

function computeFeeImportGroupTotal(items) {
  const totalCents = (items || []).reduce((sum, item) => {
    const parsed = parseFeeImportAmount(
      item?.rawAmount !== undefined ? item.rawAmount : item?.amount,
    );
    return sum + (parsed.valid ? Math.round(parsed.value * 100) : 0);
  }, 0);
  return totalCents / 100;
}

function validateAndNormalizePreviewGroups(groups) {
  const issues = [];
  const normalizedGroups = [];
  const seenGroupKeys = new Set();

  if (!Array.isArray(groups) || groups.length === 0) {
    issues.push({
      groupIndex: -1,
      itemIndex: -1,
      field: "",
      message: "Keep at least one fee structure to import.",
    });
    return { valid: false, issues, normalizedGroups };
  }

  groups.forEach((group, groupIndex) => {
    const className = String(
      group?.className !== undefined ? group.className : group?.cls?.name ?? "",
    ).trim();
    const yearLabel = String(
      group?.yearLabel !== undefined ? group.yearLabel : group?.year?.year_label ?? "",
    ).trim();
    const semesterName = String(
      group?.semesterName !== undefined ? group.semesterName : group?.term?.name ?? "",
    ).trim();
    const label = className || `Row ${groupIndex + 1}`;
    const currency = String(group?.currency || "").trim().toUpperCase();
    const statusRaw = String(group?.status || "").trim();
    const statusLower = statusRaw.toLowerCase();

    if (!className) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "className",
        message: `Row ${groupIndex + 1}: class is required.`,
      });
    }
    if (!yearLabel) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "yearLabel",
        message: `${label}: academic year is required.`,
      });
    }
    if (!semesterName) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "semesterName",
        message: `${label}: semester is required.`,
      });
    }
    if (className && yearLabel && semesterName) {
      const groupKey = `${feeImportKey(yearLabel)}:${feeImportKey(semesterName)}:${feeImportKey(className)}`;
      if (seenGroupKeys.has(groupKey)) {
        issues.push({
          groupIndex,
          itemIndex: -1,
          field: "className",
          message: `${label}: duplicate structure for "${yearLabel}" / "${semesterName}" in preview.`,
        });
      } else {
        seenGroupKeys.add(groupKey);
      }
    }

    if (group?.currencyConflict) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "currency",
        message: `${label}: CSV has mixed currencies (${group.currencyConflict}). Select LRD or USD.`,
      });
    } else if (!FEE_STRUCTURE_CURRENCIES[currency]) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "currency",
        message: `${label}: currency must be LRD or USD.`,
      });
    }

    if (group?.statusConflict) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "status",
        message: `${label}: CSV has mixed statuses (${group.statusConflict}). Select Active or Inactive.`,
      });
    } else if (statusLower !== "active" && statusLower !== "inactive") {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "status",
        message: `${label}: status must be Active or Inactive.`,
      });
    }

    const items = Array.isArray(group?.items) ? group.items : [];
    if (items.length === 0) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "items",
        message: `${label}: add at least one fee item or remove this row.`,
      });
    }

    const seenNames = new Set();
    const normalizedItems = [];

    items.forEach((item, itemIndex) => {
      const name = String(item?.name || "").trim();
      const rawAmount =
        item?.rawAmount !== undefined ? item.rawAmount : String(item?.amount ?? "");
      const parsedAmount = parseFeeImportAmount(rawAmount);

      if (!name) {
        issues.push({
          groupIndex,
          itemIndex,
          field: "name",
          message: `${label}: fee item #${itemIndex + 1} needs a name.`,
        });
      } else {
        const nameKey = feeImportKey(name);
        if (seenNames.has(nameKey)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "name",
            message: `${label}: duplicate fee item "${name}".`,
          });
        } else {
          seenNames.add(nameKey);
        }
      }

      if (!parsedAmount.valid) {
        issues.push({
          groupIndex,
          itemIndex,
          field: "amount",
          message: `${label}: enter a valid non-negative amount (up to 2 decimals) for "${name || `item #${itemIndex + 1}`}".`,
        });
      }

      if (name && parsedAmount.valid) {
        normalizedItems.push({ name, amount: parsedAmount.value });
      }
    });

    normalizedGroups.push({
      year: group?.year || null,
      term: group?.term || null,
      cls: group?.cls || null,
      yearLabel,
      semesterName,
      className,
      currency,
      status: statusLower === "active" ? "Active" : "Inactive",
      items: normalizedItems,
    });
  });

  return {
    valid: issues.length === 0,
    issues,
    normalizedGroups,
  };
}

function buildPreviewGroupsFromCsvRows(headers, dataRows) {
  const normalizedHeaders = (headers || []).map((value) =>
    String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_"),
  );
  const required = ["academic_year", "semester", "class", "currency", "fee_name", "amount"];
  const columns = new Map(normalizedHeaders.map((header, index) => [header, index]));
  const missing = required.filter((header) => !columns.has(header));
  if (missing.length) {
    throw new Error("Missing CSV columns: " + missing.join(", ") + ".");
  }

  const groups = new Map();
  (dataRows || []).forEach((values) => {
    const value = (name) => {
      if (!columns.has(name)) return "";
      return String(values[columns.get(name)] || "").trim();
    };
    const yearLabel = value("academic_year");
    const semesterName = value("semester");
    const className = value("class");
    const rawCurrency = value("currency").toUpperCase();
    const rawStatus = value("status") || "Active";
    const statusLower = rawStatus.toLowerCase();
    const normalizedStatus =
      statusLower === "active"
        ? "Active"
        : statusLower === "inactive"
          ? "Inactive"
          : rawStatus;
    const feeName = value("fee_name");
    const rawAmount = value("amount");
    const parsedAmount = parseFeeImportAmount(rawAmount);

    const key = `${feeImportKey(yearLabel)}:${feeImportKey(semesterName)}:${feeImportKey(className)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        yearLabel,
        semesterName,
        className,
        currency: rawCurrency,
        status: normalizedStatus,
        currenciesSeen: new Set([rawCurrency]),
        statusesSeen: new Set([normalizedStatus]),
        currencyConflict: "",
        statusConflict: "",
        items: [],
      };
      groups.set(key, group);
    } else {
      group.currenciesSeen.add(rawCurrency);
      group.statusesSeen.add(normalizedStatus);
      if (group.currenciesSeen.size > 1) {
        group.currencyConflict = [...group.currenciesSeen].filter(Boolean).join(", ") || "multiple";
      }
      if (group.statusesSeen.size > 1) {
        group.statusConflict = [...group.statusesSeen].filter(Boolean).join(", ") || "multiple";
      }
    }

    group.items.push({
      name: feeName,
      amount: parsedAmount.valid ? parsedAmount.value : 0,
      rawAmount: parsedAmount.valid ? formatFeeImportAmountInput(parsedAmount.value) : rawAmount,
    });
  });

  if (!groups.size) {
    throw new Error("No fee structures were found in the CSV.");
  }

  return [...groups.values()].map((group) => ({
    yearLabel: group.yearLabel,
    semesterName: group.semesterName,
    className: group.className,
    currency: group.currency,
    status: group.status,
    currencyConflict: group.currencyConflict,
    statusConflict: group.statusConflict,
    items: group.items,
  }));
}

function resolvePreviewGroupsAgainstDatabase(normalizedGroups, lookups) {
  const years = new Map();
  const classes = new Map();
  const terms = new Map();

  (lookups?.yearsData || []).forEach((item) => {
    const key = feeImportKey(item.year_label);
    years.set(key, [...(years.get(key) || []), item]);
  });
  (lookups?.classesData || []).forEach((item) => {
    const key = feeImportKey(item.name);
    classes.set(key, [...(classes.get(key) || []), item]);
  });
  (lookups?.termsData || []).forEach((item) => {
    const key = item.academic_year_id + ":" + feeImportKey(item.name);
    terms.set(key, [...(terms.get(key) || []), item]);
  });

  const existing = new Set(
    (lookups?.structuresData || []).map(
      (item) => `${item.academic_year_id}:${item.term_id}:${item.class_id}`,
    ),
  );

  const issues = [];
  const seenResolvedKeys = new Set();
  const resolvedGroups = [];

  (normalizedGroups || []).forEach((group, groupIndex) => {
    const label = group.className || `Row ${groupIndex + 1}`;
    const yearMatches = years.get(feeImportKey(group.yearLabel)) || [];
    const classMatches = classes.get(feeImportKey(group.className)) || [];

    if (yearMatches.length !== 1) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "yearLabel",
        message: `${label}: academic year "${group.yearLabel}" was not found or is ambiguous.`,
      });
    }
    if (classMatches.length !== 1) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "className",
        message: `${label}: class "${group.className}" was not found or is ambiguous.`,
      });
    }

    if (yearMatches.length !== 1) return;
    const year = yearMatches[0];
    const termMatches = terms.get(`${year.id}:${feeImportKey(group.semesterName)}`) || [];
    if (termMatches.length !== 1) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "semesterName",
        message: `${label}: semester "${group.semesterName}" was not found or is ambiguous for "${group.yearLabel}".`,
      });
      return;
    }

    if (classMatches.length !== 1) return;
    const cls = classMatches[0];
    const term = termMatches[0];
    const resolvedKey = `${year.id}:${term.id}:${cls.id}`;

    if (seenResolvedKeys.has(resolvedKey)) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "className",
        message: `${label}: duplicate structure for "${year.year_label}" / "${term.name}".`,
      });
      return;
    }
    seenResolvedKeys.add(resolvedKey);

    resolvedGroups.push({
      groupIndex,
      year,
      term,
      cls,
      currency: group.currency,
      status: group.status,
      items: group.items,
      alreadyExists: existing.has(resolvedKey),
    });
  });

  if (issues.length) {
    return { valid: false, issues, toCreate: [], skippedCount: 0 };
  }

  const toCreate = resolvedGroups.filter((group) => !group.alreadyExists);
  const skippedCount = resolvedGroups.length - toCreate.length;

  if (toCreate.length === 0) {
    return {
      valid: false,
      issues: resolvedGroups.map((group) => ({
        groupIndex: group.groupIndex,
        itemIndex: -1,
        field: "semesterName",
        message:
          "Every fee structure in this preview already exists in the database. Edit the semester/year or remove existing rows.",
      })),
      toCreate: [],
      skippedCount,
    };
  }

  return {
    valid: true,
    issues: [],
    toCreate,
    skippedCount,
  };
}

function showFeeStructureImportPreview(groups, onConfirmImport = null) {
  const modal = document.getElementById("feeImportPreviewModal");
  const summary = document.getElementById("feeImportPreviewSummary");
  const errorBanner = document.getElementById("feeImportPreviewError");
  const body = document.getElementById("feeImportPreviewBody");
  const addStructureButton = document.getElementById("addFeeStructurePreviewRowBtn");
  const cancelButton = document.getElementById("cancelFeeStructureImportBtn");
  const closeButton = document.getElementById("closeFeeImportPreviewBtn");
  const confirmButton = document.getElementById("confirmFeeStructureImportBtn");
  if (!modal || !summary || !body || !cancelButton || !closeButton || !confirmButton) {
    return Promise.resolve(null);
  }

  const editableGroups = (groups || []).map((group) => ({
    year: group.year || null,
    term: group.term || null,
    cls: group.cls || null,
    yearLabel: group.yearLabel ?? group.year?.year_label ?? "",
    semesterName: group.semesterName ?? group.term?.name ?? "",
    className: group.className ?? group.cls?.name ?? "",
    currency: String(group.currency || "").trim().toUpperCase(),
    status: String(group.status || "Active").trim(),
    currencyConflict: group.currencyConflict || "",
    statusConflict: group.statusConflict || "",
    items: (group.items || []).map((item) => {
      const raw = item?.rawAmount !== undefined ? String(item.rawAmount) : formatFeeImportAmountInput(item?.amount);
      const parsed = parseFeeImportAmount(raw);
      return {
        name: item?.name ?? "",
        amount: parsed.valid ? parsed.value : 0,
        rawAmount: raw,
      };
    }),
  }));
  const defaultYearLabel = editableGroups[0]?.yearLabel || "";
  const defaultSemesterName = editableGroups[0]?.semesterName || "";
  const defaultCurrency = FEE_STRUCTURE_CURRENCIES[editableGroups[0]?.currency]
    ? editableGroups[0].currency
    : "LRD";
  let removedFromPreviewCount = 0;
  let isSubmitting = false;

  const clearValidationError = () => {
    if (errorBanner) {
      errorBanner.hidden = true;
      errorBanner.textContent = "";
    }
    body.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
  };

  const showValidationError = (issues) => {
    clearValidationError();
    if (!issues?.length) return;
    if (errorBanner) {
      const extra = issues.length > 1 ? ` (+${issues.length - 1} more issue${issues.length === 2 ? "" : "s"})` : "";
      errorBanner.textContent = issues[0].message + extra;
      errorBanner.hidden = false;
    }

    let firstInvalidEl = null;
    issues.forEach((issue) => {
      if (issue.groupIndex < 0 || !issue.field) return;
      const selector =
        issue.itemIndex >= 0
          ? `[data-group-index="${issue.groupIndex}"][data-item-index="${issue.itemIndex}"][data-field="${issue.field}"]`
          : `[data-group-index="${issue.groupIndex}"][data-field="${issue.field}"]`;
      const el = body.querySelector(selector);
      if (el) {
        el.classList.add("is-invalid");
        if (!firstInvalidEl) firstInvalidEl = el;
      }
    });
    if (firstInvalidEl) {
      firstInvalidEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      if (typeof firstInvalidEl.focus === "function") firstInvalidEl.focus();
    }
  };

  const updateSummaryAndConfirmState = () => {
    const itemCount = editableGroups.reduce((sum, group) => sum + group.items.length, 0);
    const notes = removedFromPreviewCount
      ? ` ${removedFromPreviewCount} removed from preview.`
      : "";
    summary.textContent =
      `${editableGroups.length} fee structure(s), ${itemCount} fee item(s).` +
      notes +
      " Edit any field below, then click Import Structures to validate and save.";
    confirmButton.disabled = editableGroups.length === 0;
  };

  const createSelectElement = (options, selectedValue, ariaLabel, groupIndex, field, conflictLabel, onChange) => {
    const select = document.createElement("select");
    select.className = "fee-import-preview-select";
    select.setAttribute("aria-label", ariaLabel);
    select.dataset.groupIndex = String(groupIndex);
    select.dataset.field = field;
    if (conflictLabel) {
      select.add(new Option(`Mixed (${conflictLabel})`, "__conflict__"));
    } else if (
      selectedValue &&
      !options.some((opt) => opt.value.toLowerCase() === String(selectedValue).toLowerCase())
    ) {
      select.add(new Option(`${selectedValue} (invalid)`, selectedValue));
    }
    options.forEach(({ value, label }) => {
      select.add(new Option(label, value));
    });
    if (conflictLabel) {
      select.value = "__conflict__";
    } else {
      const matched = options.find((opt) => opt.value.toLowerCase() === String(selectedValue).toLowerCase());
      select.value = matched ? matched.value : selectedValue;
    }
    select.addEventListener("change", () => {
      select.classList.remove("is-invalid");
      if (errorBanner) errorBanner.hidden = true;
      onChange(select.value);
    });
    return select;
  };

  const createMetaInput = (value, placeholder, ariaLabel, groupIndex, field, extraClass, onInput) => {
    const input = document.createElement("input");
    input.type = "text";
    input.className = `fee-import-preview-input ${extraClass}`;
    input.value = value;
    input.placeholder = placeholder;
    input.setAttribute("aria-label", ariaLabel);
    input.dataset.groupIndex = String(groupIndex);
    input.dataset.field = field;
    input.addEventListener("input", () => {
      input.classList.remove("is-invalid");
      if (errorBanner) errorBanner.hidden = true;
      onInput(input.value);
    });
    return input;
  };

  const renderPreviewRows = (focusGroupIndex = null) => {
    body.replaceChildren();
    clearValidationError();

    if (editableGroups.length === 0) {
      const emptyTr = document.createElement("tr");
      const emptyTd = document.createElement("td");
      emptyTd.colSpan = 8;
      emptyTd.className = "fee-import-preview-empty";
      emptyTd.textContent =
        'No fee structures left to import. Click "Add Fee Structure" below or Cancel to upload another CSV.';
      emptyTr.append(emptyTd);
      body.append(emptyTr);
      updateSummaryAndConfirmState();
      return;
    }

    editableGroups.forEach((group, groupIndex) => {
      const tr = document.createElement("tr");

      const classCell = document.createElement("td");
      classCell.append(
        createMetaInput(
          group.className,
          "Class name",
          `Row ${groupIndex + 1} class`,
          groupIndex,
          "className",
          "fee-import-preview-class-input",
          (value) => {
            group.className = value;
          },
        ),
      );
      tr.append(classCell);

      const yearCell = document.createElement("td");
      yearCell.append(
        createMetaInput(
          group.yearLabel,
          "e.g. 2026/2027",
          `Row ${groupIndex + 1} academic year`,
          groupIndex,
          "yearLabel",
          "fee-import-preview-year-input",
          (value) => {
            group.yearLabel = value;
          },
        ),
      );
      tr.append(yearCell);

      const semesterCell = document.createElement("td");
      semesterCell.append(
        createMetaInput(
          group.semesterName,
          "e.g. 1st Semester",
          `Row ${groupIndex + 1} semester`,
          groupIndex,
          "semesterName",
          "fee-import-preview-semester-input",
          (value) => {
            group.semesterName = value;
          },
        ),
      );
      tr.append(semesterCell);

      const totalCell = document.createElement("td");
      totalCell.className = "fee-import-preview-total";
      const refreshRowTotal = () => {
        totalCell.textContent = formatFeeStructureMoney(
          computeFeeImportGroupTotal(group.items),
          FEE_STRUCTURE_CURRENCIES[group.currency] ? group.currency : "",
        );
      };

      const currencyCell = document.createElement("td");
      currencyCell.append(
        createSelectElement(
          [
            { value: "LRD", label: "LRD" },
            { value: "USD", label: "USD" },
          ],
          group.currency,
          `${group.className || `Row ${groupIndex + 1}`} currency`,
          groupIndex,
          "currency",
          group.currencyConflict,
          (value) => {
            group.currencyConflict = "";
            group.currency = value === "__conflict__" ? "" : value;
            refreshRowTotal();
          },
        ),
      );
      tr.append(currencyCell);

      const itemsCell = document.createElement("td");
      const itemsWrap = document.createElement("div");
      itemsWrap.className = "fee-import-preview-items";
      itemsWrap.dataset.groupIndex = String(groupIndex);
      itemsWrap.dataset.field = "items";

      const renderGroupItems = (focusItemIndex = null) => {
        itemsWrap.replaceChildren();
        const label = group.className || `Row ${groupIndex + 1}`;

        if (group.items.length === 0) {
          const emptyItemsNote = document.createElement("span");
          emptyItemsNote.className = "fee-import-preview-empty-items";
          emptyItemsNote.textContent = "No fee items. Add an item or remove this row.";
          itemsWrap.append(emptyItemsNote);
        } else {
          group.items.forEach((item, itemIndex) => {
            const itemRow = document.createElement("div");
            itemRow.className = "fee-import-preview-item";

            const nameInput = document.createElement("input");
            nameInput.type = "text";
            nameInput.className = "fee-import-preview-input fee-import-preview-name-input";
            nameInput.value = item.name;
            nameInput.placeholder = "Fee item name";
            nameInput.setAttribute("aria-label", `${label} fee item ${itemIndex + 1} name`);
            nameInput.dataset.groupIndex = String(groupIndex);
            nameInput.dataset.itemIndex = String(itemIndex);
            nameInput.dataset.field = "name";
            nameInput.addEventListener("input", () => {
              item.name = nameInput.value;
              nameInput.classList.remove("is-invalid");
              if (errorBanner) errorBanner.hidden = true;
            });

            const amountInput = document.createElement("input");
            amountInput.type = "text";
            amountInput.setAttribute("inputmode", "decimal");
            amountInput.className = "fee-import-preview-input fee-import-preview-amount-input";
            amountInput.value = item.rawAmount;
            amountInput.placeholder = "0.00";
            amountInput.setAttribute(
              "aria-label",
              `${label} ${item.name || `fee item ${itemIndex + 1}`} amount`,
            );
            amountInput.dataset.groupIndex = String(groupIndex);
            amountInput.dataset.itemIndex = String(itemIndex);
            amountInput.dataset.field = "amount";
            amountInput.addEventListener("input", () => {
              item.rawAmount = amountInput.value;
              const parsed = parseFeeImportAmount(amountInput.value);
              item.amount = parsed.valid ? parsed.value : 0;
              amountInput.classList.remove("is-invalid");
              if (errorBanner) errorBanner.hidden = true;
              refreshRowTotal();
            });

            const removeItemBtn = document.createElement("button");
            removeItemBtn.type = "button";
            removeItemBtn.className = "fee-import-preview-icon-btn";
            removeItemBtn.title = "Remove fee item";
            removeItemBtn.setAttribute(
              "aria-label",
              `Remove ${item.name || `item ${itemIndex + 1}`} from ${label}`,
            );
            removeItemBtn.innerHTML = '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>';
            removeItemBtn.addEventListener("click", () => {
              if (isSubmitting) return;
              group.items.splice(itemIndex, 1);
              clearValidationError();
              renderGroupItems();
              refreshRowTotal();
              updateSummaryAndConfirmState();
            });

            itemRow.append(nameInput, amountInput, removeItemBtn);
            itemsWrap.append(itemRow);
          });
        }

        const addItemBtn = document.createElement("button");
        addItemBtn.type = "button";
        addItemBtn.className = "fee-import-preview-add-item";
        addItemBtn.innerHTML = '<i class="fa-solid fa-plus" aria-hidden="true"></i> Add Item';
        addItemBtn.addEventListener("click", () => {
          if (isSubmitting) return;
          group.items.push({ name: "", amount: 0, rawAmount: "" });
          clearValidationError();
          renderGroupItems(group.items.length - 1);
          refreshRowTotal();
          updateSummaryAndConfirmState();
        });
        itemsWrap.append(addItemBtn);

        if (focusItemIndex !== null) {
          const targetInput = itemsWrap.querySelector(
            `[data-group-index="${groupIndex}"][data-item-index="${focusItemIndex}"][data-field="name"]`,
          );
          targetInput?.focus();
        }
      };

      renderGroupItems();
      itemsCell.append(itemsWrap);
      tr.append(itemsCell);

      refreshRowTotal();
      tr.append(totalCell);

      const statusCell = document.createElement("td");
      statusCell.append(
        createSelectElement(
          [
            { value: "Active", label: "Active" },
            { value: "Inactive", label: "Inactive" },
          ],
          group.status,
          `${group.className || `Row ${groupIndex + 1}`} status`,
          groupIndex,
          "status",
          group.statusConflict,
          (value) => {
            group.statusConflict = "";
            group.status = value === "__conflict__" ? "" : value;
          },
        ),
      );
      tr.append(statusCell);

      const actionCell = document.createElement("td");
      actionCell.style.textAlign = "right";
      const removeRowBtn = document.createElement("button");
      removeRowBtn.type = "button";
      removeRowBtn.className = "fee-import-preview-icon-btn";
      removeRowBtn.title = "Remove class structure from import";
      removeRowBtn.setAttribute(
        "aria-label",
        `Remove ${group.className || `row ${groupIndex + 1}`} from import`,
      );
      removeRowBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      removeRowBtn.addEventListener("click", () => {
        if (isSubmitting) return;
        editableGroups.splice(groupIndex, 1);
        removedFromPreviewCount += 1;
        renderPreviewRows();
      });
      actionCell.append(removeRowBtn);
      tr.append(actionCell);

      body.append(tr);
    });

    updateSummaryAndConfirmState();

    if (focusGroupIndex !== null) {
      const targetClassInput = body.querySelector(
        `[data-group-index="${focusGroupIndex}"][data-field="className"]`,
      );
      if (targetClassInput) {
        targetClassInput.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
        targetClassInput.focus?.();
      }
    }
  };

  confirmButton.textContent = "Import Structures";
  if (addStructureButton) addStructureButton.disabled = false;
  cancelButton.disabled = false;
  closeButton.disabled = false;
  renderPreviewRows();
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  if (typeof lockBodyScroll === "function") lockBodyScroll();

  return new Promise((resolve) => {
    let finished = false;
    let backdropMouseDown = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      modal.classList.remove("is-open");
      modal.setAttribute("aria-hidden", "true");
      clearValidationError();
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
      resolve(result);
    };
    const setSubmitting = (submitting) => {
      isSubmitting = submitting;
      confirmButton.disabled = submitting || editableGroups.length === 0;
      if (addStructureButton) addStructureButton.disabled = submitting;
      cancelButton.disabled = submitting;
      closeButton.disabled = submitting;
      confirmButton.innerHTML = submitting
        ? '<i class="fa-solid fa-spinner fa-spin"></i> Validating & Importing...'
        : "Import Structures";
    };

    if (addStructureButton) {
      addStructureButton.onclick = () => {
        if (isSubmitting) return;
        const templateGroup = editableGroups[editableGroups.length - 1];
        editableGroups.push({
          year: null,
          term: null,
          cls: null,
          yearLabel: templateGroup?.yearLabel ?? defaultYearLabel,
          semesterName: templateGroup?.semesterName ?? defaultSemesterName,
          className: "",
          currency: FEE_STRUCTURE_CURRENCIES[templateGroup?.currency]
            ? templateGroup.currency
            : defaultCurrency,
          status:
            templateGroup?.status === "Active" || templateGroup?.status === "Inactive"
              ? templateGroup.status
              : "Active",
          currencyConflict: "",
          statusConflict: "",
          items: [{ name: "", amount: 0, rawAmount: "" }],
        });
        renderPreviewRows(editableGroups.length - 1);
      };
    }

    cancelButton.onclick = () => {
      if (!isSubmitting) finish(null);
    };
    closeButton.onclick = () => {
      if (!isSubmitting) finish(null);
    };
    confirmButton.onclick = async () => {
      if (isSubmitting) return;
      const validation = validateAndNormalizePreviewGroups(editableGroups);
      if (!validation.valid) {
        showValidationError(validation.issues);
        return;
      }

      if (typeof onConfirmImport !== "function") {
        setSubmitting(true);
        if (importFeeStructuresBtn) {
          importFeeStructuresBtn.disabled = true;
          importFeeStructuresBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Importing...';
        }
        finish(validation.normalizedGroups);
        return;
      }

      setSubmitting(true);
      try {
        const outcome = await onConfirmImport(validation.normalizedGroups);
        if (outcome?.ok) {
          finish(outcome.result ?? validation.normalizedGroups);
          return;
        }
        setSubmitting(false);
        showValidationError(
          outcome?.issues?.length
            ? outcome.issues
            : [{ groupIndex: -1, itemIndex: -1, field: "", message: outcome?.message || "Import validation failed." }],
        );
      } catch (err) {
        setSubmitting(false);
        const msg =
          err?.code || err?.status || err?.statusCode
            ? getFeeStructureErrorMessage(err, "import", "fee structures")
            : err?.message || "Could not validate or import these fee structures.";
        showValidationError([{ groupIndex: -1, itemIndex: -1, field: "", message: msg }]);
      }
    };
    modal.onmousedown = (event) => {
      backdropMouseDown = event.target === modal;
    };
    modal.onclick = (event) => {
      if (!isSubmitting && backdropMouseDown && event.target === modal) finish(null);
      backdropMouseDown = false;
    };
    modal.onkeydown = (event) => {
      if (!isSubmitting && event.key === "Escape") finish(null);
    };
    confirmButton.focus();
  });
}

async function importFeeStructuresFromCsv(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error("Choose a CSV file smaller than 5 MB.");
  const rows = parseFeeStructureCsv(await file.text());
  if (rows.length < 2) throw new Error("The CSV has no fee item rows to import.");

  const previewGroups = buildPreviewGroupsFromCsvRows(rows[0], rows.slice(1));

  await showFeeStructureImportPreview(previewGroups, async (normalizedGroups) => {
    const lookups = await Promise.all([
      supabaseClient.from("academic_years").select("id, year_label"),
      supabaseClient.from("terms").select("id, name, academic_year_id"),
      supabaseClient.from("classes").select("id, name"),
      supabaseClient.from("fee_structures").select("class_id, academic_year_id, term_id"),
    ]);
    const failedLookup = lookups.find((result) => result.error);
    if (failedLookup) throw failedLookup.error;

    const [yearsResult, termsResult, classesResult, structuresResult] = lookups;
    const resolution = resolvePreviewGroupsAgainstDatabase(normalizedGroups, {
      yearsData: yearsResult.data || [],
      termsData: termsResult.data || [],
      classesData: classesResult.data || [],
      structuresData: structuresResult.data || [],
    });

    if (!resolution.valid) {
      return { ok: false, issues: resolution.issues };
    }

    let created = 0;
    let skipped = resolution.skippedCount;
    const failures = [];
    for (const group of resolution.toCreate) {
      const total = computeFeeImportGroupTotal(group.items);
      const result = await supabaseClient.rpc("create_fee_structure_atomic", {
        p_academic_year_id: group.year.id,
        p_term_id: group.term.id,
        p_class_id: group.cls.id,
        p_status: group.status,
        p_total_amount: total,
        p_items: group.items,
        p_currency_code: group.currency,
      });
      if (!result.error) created += 1;
      else if (String(result.error.code || "") === "23505") skipped += 1;
      else failures.push(group.cls.name + " / " + group.year.year_label + " / " + group.term.name + ": " +
        getFeeStructureErrorMessage(result.error, "create"));
    }

    if (created === 0 && skipped === 0 && failures.length) {
      return { ok: false, message: failures[0] };
    }

    await populateFilterDropdowns();
    await fetchFilteredFeeStructures();
    if (failures.length) {
      showToast("Imported " + created + "; skipped " + skipped + ". " + failures[0], "error");
    } else {
      showToast("Imported " + created + " fee structure(s); skipped " + skipped + " existing structure(s).", "success");
    }
    return { ok: true, result: { created, skipped, failures } };
  });
}

const importFeeStructuresBtn = document.getElementById("importFeeStructuresBtn");
const feeStructureImportFile = document.getElementById("feeStructureImportFile");
document.getElementById("downloadFeeStructureTemplateBtn")?.addEventListener("click", downloadFeeStructureImportTemplate);
importFeeStructuresBtn?.addEventListener("click", () => feeStructureImportFile?.click());
feeStructureImportFile?.addEventListener("change", async () => {
  const file = feeStructureImportFile.files?.[0];
  feeStructureImportFile.value = "";
  if (!file) return;
  importFeeStructuresBtn.disabled = true;
  importFeeStructuresBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing preview...';
  try {
    await importFeeStructuresFromCsv(file);
  } catch (error) {
    if (error?.code || error?.status || error?.statusCode) {
      showFeeStructureError(error, "import", "fee structures");
    } else {
      showToast(error?.message || "Could not import this fee structure file.", "error");
    }
  } finally {
    importFeeStructuresBtn.disabled = false;
    importFeeStructuresBtn.innerHTML = '<i class="fa-solid fa-file-import"></i> Import CSV';
  }
});

const structureForm = document.getElementById("structureForm");
if (structureForm) {
  structureForm.addEventListener("submit", (e) => {
    e.preventDefault();
    saveFeeStructure(false);
  });
}

const saveAndPrintBtn = document.getElementById("saveAndPrintBtn");
if (saveAndPrintBtn) {
  saveAndPrintBtn.addEventListener("click", () => {
    saveFeeStructure(true);
  });
}

let allFeeStructures = [];

async function loadFeeStructures() {
  const tbody = document.getElementById("feeStructuresBody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td colspan="9">
        <div class="str-empty-state">
          <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
          <strong>Loading fee structures...</strong>
          <span>Fetching class schedules and billing totals.</span>
        </div>
      </td>
    </tr>
  `;

  try {
    const { data, error } = await supabaseClient
      .from("fee_structures")
      .select(
        `
        id,
        total_amount,
        currency_code,
        status,
        created_at,
        updated_at,
        classes ( id, name ),
        academic_years ( id, year_label ),
        terms ( id, name )
      `,
      )
      .order("created_at", { ascending: false });

    if (error) throw error;

    allFeeStructures = data || [];
    latestDisplayedFeeStructures = allFeeStructures;
    renderFeeStructuresTable(allFeeStructures);
  } catch (err) {
    const message = showFeeStructureError(err, "load");
    updateStructuresDashboardUI([]);
    tbody.innerHTML = `
      <tr>
        <td colspan="9">
          <div class="str-empty-state is-error">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            <strong>Could not load fee structures</strong>
            <span>${escapeHTML(message)}</span>
            <button type="button" class="str-retry-btn" data-action="retry-load-structures">
              <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry
            </button>
          </div>
        </td>
      </tr>
    `;
  }
}

function formatDateTime(isoString) {
  if (!isoString) return "N/A";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "N/A";

  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

let selectedStructureIds = new Set();

function updateStructureSelectionUI() {
  const selectAllCheckbox = document.getElementById("selectAllStructures");
  const checkboxes = [
    ...document.querySelectorAll(".structure-select-checkbox"),
  ];
  const checkedCount = checkboxes.filter((cb) => cb.checked).length;

  if (selectAllCheckbox) {
    selectAllCheckbox.checked =
      checkboxes.length > 0 && checkedCount === checkboxes.length;
    selectAllCheckbox.indeterminate =
      checkedCount > 0 && checkedCount < checkboxes.length;
  }

  const printAllBtn = document.getElementById("printAllStructuresBtn");
  if (printAllBtn) {
    printAllBtn.hidden = checkedCount === 0;
    if (!printAllBtn.disabled && checkedCount > 0) {
      printAllBtn.innerHTML = `<i class="fa-solid fa-print" aria-hidden="true"></i> Print Selected (${checkedCount})`;
    }
  }

  const selectionBadge = document.getElementById("strSelectionBadge");
  const selectionCountEl = document.getElementById("strSelectionCount");
  if (selectionBadge) {
    selectionBadge.hidden = checkedCount === 0;
  }
  if (selectionCountEl && checkedCount > 0) {
    selectionCountEl.textContent = `${checkedCount} selected for batch print`;
  }
}

function renderFeeStructuresTable(structures) {
  const tbody = document.getElementById("feeStructuresBody");
  if (!tbody) return;

  const list = Array.isArray(structures) ? structures : [];
  updateStructuresDashboardUI(list);

  const visibleIds = new Set(list.map((s) => String(s.id)));
  selectedStructureIds = new Set(
    [...selectedStructureIds].filter((id) => visibleIds.has(id)),
  );

  tbody.innerHTML = "";

  if (list.length === 0) {
    const hasFilter = hasActiveExtraStructureFilters();
    tbody.innerHTML = `
      <tr>
        <td colspan="9">
          <div class="str-empty-state">
            <i class="fa-solid ${hasFilter ? "fa-filter-circle-xmark" : "fa-layer-group"}" aria-hidden="true"></i>
            <strong>${hasFilter ? "No matching fee structures found" : "No fee structures found for this view"}</strong>
            <span>${hasFilter ? "Try adjusting your search or resetting the class/status filters." : 'Use "Create Fee Structure" or "Import CSV" above to configure class fees.'}</span>
          </div>
        </td>
      </tr>
    `;
    updateStructureSelectionUI();
    return;
  }

  list.forEach((struct) => {
    const className = struct.classes?.name || "N/A";
    const academicYear = struct.academic_years?.year_label || "N/A";
    const termName = struct.terms?.name || "N/A";

    const currentStatus = struct.status || "Active";
    const isInactive = currentStatus.toLowerCase() === "inactive";

    const statusText = isInactive ? "Inactive" : "Active";
    const statusClass = isInactive
      ? "structures-status-inactive"
      : "structures-status-active";
    const currencyCode = String(struct.currency_code || "").trim().toUpperCase();
    const currencyClass = currencyCode === "LRD" ? "is-lrd" : currencyCode === "USD" ? "is-usd" : "";
    const currencyLabel = FEE_STRUCTURE_CURRENCIES[currencyCode]?.symbol || currencyCode || "Unset";
    const isChecked = selectedStructureIds.has(String(struct.id));

    const tr = document.createElement("tr");
    tr.innerHTML = `
     <td class="structure-checkbox-col" data-label="Select">
       <input type="checkbox" class="structure-select-checkbox" value="${escapeHTML(struct.id)}" aria-label="Select ${escapeHTML(className)}" ${isChecked ? "checked" : ""} />
     </td>
     <td data-label="Class">
       <div class="str-class-cell">
         <span class="str-class-icon" aria-hidden="true">
           <i class="fa-solid fa-graduation-cap"></i>
         </span>
         <div class="str-class-copy">
           <strong>${escapeHTML(className || "-")}</strong>
           <span class="str-currency-tag ${currencyClass}">${escapeHTML(currencyLabel)}</span>
         </div>
       </div>
     </td>
     <td data-label="Academic Year">
       <span class="str-year-pill">${escapeHTML(academicYear || "-")}</span>
     </td>
     <td data-label="Semester">${escapeHTML(termName || "-")}</td>
     <td data-label="Total Fees">
       <span class="str-money-pill ${currencyClass}">${escapeHTML(formatFeeStructureMoney(struct.total_amount, struct.currency_code))}</span>
     </td>
     <td data-label="Status">
       <span class="${statusClass}">
         <span class="str-status-dot" aria-hidden="true"></span>
         ${statusText}
       </span>
     </td>
     <td data-label="Created At"><span class="str-meta-date">${formatDateTime(struct.created_at)}</span></td>
     <td data-label="Updated At"><span class="str-meta-date">${formatDateTime(struct.updated_at)}</span></td>
     <td data-label="Actions">
       <div class="str-table-actions">
         <button type="button" class="structures-actions-btn view" data-id="${escapeHTML(struct.id)}" title="View Details" aria-label="View ${escapeHTML(className)}">
           <i class="fa-solid fa-eye" aria-hidden="true"></i>
         </button>
         <button type="button" class="structures-actions-btn edit" data-id="${escapeHTML(struct.id)}" title="Edit Structure" aria-label="Edit ${escapeHTML(className)}">
           <i class="fa-solid fa-pen" aria-hidden="true"></i>
         </button>
         <button type="button" class="structures-actions-btn copy" data-id="${escapeHTML(struct.id)}" title="Copy to active academic year" aria-label="Copy fee structure to active academic year">
           <i class="fa-solid fa-copy" aria-hidden="true"></i>
         </button>
       </div>
     </td>
    `;
    tbody.appendChild(tr);
  });

  updateStructureSelectionUI();
}

async function openCopyStructureModal(structureId) {
  const modal = document.getElementById("copyStructureModal");
  const sourceIdInput = document.getElementById("copySourceStructureId");
  const sourceSummary = document.getElementById("copySourceSummary");
  const targetYearLabel = document.getElementById("copyTargetYearLabel");
  const targetTermSelect = document.getElementById("copyTargetTermSelect");
  if (!modal || !sourceIdInput || !targetTermSelect) return;

  const sourceStruct =
    (allFeeStructures || []).find(
      (item) => String(item.id) === String(structureId),
    ) ||
    (latestDisplayedFeeStructures || []).find(
      (item) => String(item.id) === String(structureId),
    );
  const className = sourceStruct?.classes?.name || "Selected Class";
  const sourceTermName = sourceStruct?.terms?.name || "";
  const sourceYearLabel = sourceStruct?.academic_years?.year_label || "";

  sourceIdInput.value = structureId;
  if (sourceSummary) {
    sourceSummary.textContent = [className, sourceTermName, sourceYearLabel]
      .filter(Boolean)
      .join(" · ");
  }
  if (targetYearLabel) targetYearLabel.textContent = "Loading...";
  targetTermSelect.innerHTML = `<option value="">Loading semesters...</option>`;

  if (typeof lockBodyScroll === "function") lockBodyScroll();
  modal.style.display = "flex";

  try {
    const { data: activeYears, error: yearError } = await supabaseClient
      .from("academic_years")
      .select("id, year_label")
      .ilike("status", "active");

    if (yearError) throw yearError;
    if (!activeYears || activeYears.length !== 1) {
      throw Object.assign(
        new Error("Your school must have exactly one active academic year."),
        { code: "23514" },
      );
    }

    const activeYear = activeYears[0];
    if (targetYearLabel) {
      targetYearLabel.textContent = activeYear.year_label || "Active Academic Year";
    }

    const { data: terms, error: termsError } = await supabaseClient
      .from("terms")
      .select("id, name, status")
      .eq("academic_year_id", activeYear.id)
      .order("name", { ascending: true });

    if (termsError) throw termsError;
    if (!terms || terms.length === 0) {
      targetTermSelect.innerHTML = `<option value="">No semesters found in active year</option>`;
      return;
    }

    targetTermSelect.replaceChildren(new Option("Select Target Semester", ""));
    let defaultTermId = "";
    const normalizedSourceTerm = sourceTermName.trim().toLowerCase();

    terms.forEach((term) => {
      const label =
        String(term.status || "").toLowerCase() === "active"
          ? `${term.name} (Active)`
          : term.name;
      targetTermSelect.add(new Option(String(label || ""), String(term.id || "")));
      if (
        !defaultTermId &&
        normalizedSourceTerm &&
        String(term.name || "").trim().toLowerCase() === normalizedSourceTerm
      ) {
        defaultTermId = String(term.id);
      }
    });

    if (defaultTermId) {
      targetTermSelect.value = defaultTermId;
    }
  } catch (err) {
    modal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    showFeeStructureError(err, "copy");
  }
}

function closeCopyStructureModal() {
  const modal = document.getElementById("copyStructureModal");
  if (modal) modal.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

async function copyFeeStructureToActiveYear(structureId, targetTermId = null, button = null) {
  if (!window.supabaseClient) {
    showFeeStructureError(new Error("Supabase client is unavailable"), "copy");
    return;
  }

  const originalText = button?.textContent || "Copy Structure";
  if (button) {
    button.disabled = true;
    button.textContent = "Copying...";
  }

  try {
    const { data, error } = await window.supabaseClient.rpc(
      "copy_fee_structure_to_active_year",
      {
        p_fee_structure_id: structureId,
        p_target_term_id: targetTermId || null,
      },
    );
    if (error) throw error;

    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.fee_structure_id) {
      throw new Error("The copy completed without returning a fee structure.");
    }

    const replacedCount = Number(result.replaced_structures || 0);
    const copiedItems = Number(result.copied_items || 0);
    const replacedMessage = replacedCount
      ? ` Replaced ${replacedCount} active duplicate${replacedCount === 1 ? "" : "s"} for this class and semester.`
      : "";
    if (typeof showToast === "function") {
      showToast(
        `Fee structure copied (${copiedItems} item${copiedItems === 1 ? "" : "s"}).${replacedMessage}`,
        "success",
      );
    }
    closeCopyStructureModal();
    if (typeof populateFilterDropdowns === "function") {
      await populateFilterDropdowns();
    }
    await fetchFilteredFeeStructures();
  } catch (err) {
    showFeeStructureError(err, "copy");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

async function openViewStructureModal(structureId) {
  const viewModal = document.getElementById("viewStructureModal");
  const itemsBody = document.getElementById("viewFeeItemsBody");
  if (!viewModal || !itemsBody) return;

  itemsBody.innerHTML = `<tr><td colspan="2" style="text-align: center; padding: 2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading details...
      </td></tr>`;
  if (typeof lockBodyScroll === "function") lockBodyScroll();
  viewModal.style.display = "flex";

  try {
    const { data: struct, error: structError } = await supabaseClient
      .from("fee_structures")
      .select(
        `
        id,
        total_amount,
        currency_code,
        status,
        classes ( name ),
        academic_years ( year_label ),
        terms ( name )
      `,
      )
      .eq("id", structureId)
      .single();

    if (structError) throw structError;

    const { data: items, error: itemsError } = await supabaseClient
      .from("fee_structure_items")
      .select("fee_name, amount")
      .eq("fee_structure_id", structureId);

    if (itemsError) throw itemsError;

    const className = struct.classes?.name || "N/A";
    const yearLabel = struct.academic_years?.year_label || "N/A";
    const termName = struct.terms?.name || "N/A";

    document.getElementById("viewAcademicYear").textContent = yearLabel;
    document.getElementById("viewTerm").textContent = termName;
    document.getElementById("viewClass").textContent = className;
    document.getElementById("viewCurrency").textContent =
      FEE_STRUCTURE_CURRENCIES[struct.currency_code]?.label ||
      "Currency not set";
    document.getElementById("viewTotalAmount").textContent =
      formatFeeStructureMoney(struct.total_amount, struct.currency_code);

    const viewStatusEl = document.getElementById("viewStatus");
    if (viewStatusEl) {
      viewStatusEl.textContent = struct.status || "N/A";
      viewStatusEl.className = "status";
      viewStatusEl.classList.add(
        struct.status?.toLowerCase() === "active"
          ? "structures-status-active"
          : "structures-status-inactive",
      );
    }

    currentViewStructureForPrint = {
      academicYear: yearLabel,
      semester: termName,
      className,
      currencyCode: struct.currency_code,
      currencyLabel:
        FEE_STRUCTURE_CURRENCIES[struct.currency_code]?.label ||
        "Currency not set",
      status: struct.status || "N/A",
      items: items || [],
      totalAmount: struct.total_amount,
    };

    itemsBody.innerHTML = "";
    if (!items || items.length === 0) {
      itemsBody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: #888; padding: 12px;">No items found.</td></tr>`;
    } else {
      items.forEach((item) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${escapeHTML(item.fee_name || "")}</td>
          <td style="text-align: right; font-weight: 600; font-variant-numeric: tabular-nums;">${escapeHTML(
            formatFeeStructureMoney(item.amount, struct.currency_code),
          )}</td>
        `;
        itemsBody.appendChild(tr);
      });
    }
  } catch (err) {
    showFeeStructureError(err, "load", "fee structure details");
    viewModal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  }
}

let currentViewStructureForPrint = null;

const printViewBtn = document.getElementById("printViewStructureBtn");
if (printViewBtn) {
  printViewBtn.addEventListener("click", () => {
    if (currentViewStructureForPrint) {
      printFeeStructureSheet(currentViewStructureForPrint);
    } else {
      window.print();
    }
  });
}

let tempEditFeeItems = [];

async function openEditStructureModal(structureId) {
  const modal = document.getElementById("editStructureModal");
  if (!modal) return;

  tempEditFeeItems = [];

  try {
    const { data: struct, error: structErr } = await supabaseClient
      .from("fee_structures")
      .select(
        `
        id,
        academic_year_id,
        term_id,
        class_id,
        currency_code,
        status,
        classes ( name ),
        academic_years ( year_label ),
        terms ( name )
      `,
      )
      .eq("id", structureId)
      .single();

    if (structErr) throw structErr;

    document.getElementById("editStructureId").value = struct.id;
    document.getElementById("editAcademicYearSelect").value =
      struct.academic_year_id;
    document.getElementById("editSemesterSelect").value = struct.term_id;
    document.getElementById("editClassSelect").value = struct.class_id;

    document.getElementById("editAcademicYearDisplay").value =
      struct.academic_years?.year_label || "N/A";
    document.getElementById("editSemesterDisplay").value =
      struct.terms?.name || "N/A";
    document.getElementById("editClassDisplay").value =
      struct.classes?.name || "N/A";
    document.getElementById("editCurrencyCodeSelect").value =
      struct.currency_code || "";
    document.getElementById("editStatusSelect").value = struct.status;

    const { data: items, error: itemsErr } = await supabaseClient
      .from("fee_structure_items")
      .select("id, fee_name, amount")
      .eq("fee_structure_id", structureId);

    if (itemsErr) throw itemsErr;

    tempEditFeeItems = (items || []).map((i) => ({
      id: i.id,
      name: i.fee_name,
      amount: i.amount,
    }));

    modal.dataset.originalStatus = struct.status;
    modal.dataset.originalCurrencyCode = struct.currency_code || "";
    modal.dataset.originalItems = normalizeItems(items || []);

    renderEditTempFeeItems();

    if (typeof lockBodyScroll === "function") lockBodyScroll();
    modal.style.display = "flex";
  } catch (err) {
    showFeeStructureError(err, "load", "fee structure edit details");
  }
}

function renderEditTempFeeItems() {
  const tbody = document.getElementById("editFeeItemsBody");
  const totalEl = document.getElementById("editTotalFeeAmount");
  if (!tbody) return;

  tbody.innerHTML = "";

  if (tempEditFeeItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: #888; padding: 12px;">No items added.</td></tr>`;
    if (totalEl) {
      totalEl.textContent = formatFeeStructureMoney(
        0,
        getSelectedStructureCurrency("editCurrencyCodeSelect"),
      );
    }
    return;
  }

  let grandTotal = 0;
  tempEditFeeItems.forEach((item, index) => {
    grandTotal += Number(item.amount);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHTML(item.name || "")}</td>
      <td>${escapeHTML(
        formatFeeStructureMoney(
          item.amount,
          getSelectedStructureCurrency("editCurrencyCodeSelect"),
        ),
      )}</td>
      <td style="text-align: right;">
        <button type="button" class="structures-actions-btn delete-editItem" data-index="${index}" title="Remove Item">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  if (totalEl) {
    totalEl.textContent = formatFeeStructureMoney(
      grandTotal,
      getSelectedStructureCurrency("editCurrencyCodeSelect"),
    );
  }
}

editCurrencyCodeSelect?.addEventListener("change", renderEditTempFeeItems);

const editFeeItemsBody = document.getElementById("editFeeItemsBody");
if (editFeeItemsBody) {
  editFeeItemsBody.addEventListener("click", (e) => {
    const deleteBtn = e.target.closest(".delete-editItem");
    if (deleteBtn) {
      const index = deleteBtn.getAttribute("data-index");
      tempEditFeeItems.splice(index, 1);
      renderEditTempFeeItems();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const addFeeItemBtn = document.getElementById("addFeeItemBtn");
  const addItemModal = document.getElementById("addItemModal");
  const closeAddItemModal = document.getElementById("closeAddItemModal");
  const cancelAddItemModal = document.getElementById("cancelAddItemModal");

  addFeeItemBtn?.addEventListener("click", () => {
    if (addItemModal) addItemModal.style.display = "flex";
  });

  closeAddItemModal?.addEventListener("click", () => {
    if (addItemModal) addItemModal.style.display = "none";
  });

  cancelAddItemModal?.addEventListener("click", () => {
    if (addItemModal) addItemModal.style.display = "none";
  });

  const editItemModal = document.getElementById("editItemModal");
  const closeEditItemModal = document.getElementById("closeEditItemModal");
  const cancelEditItemModal = document.getElementById("cancelEditItemModal");

  cancelEditItemModal?.addEventListener("click", () => {
    if (editItemModal) editItemModal.style.display = "none";
  });
  closeEditItemModal?.addEventListener("click", () => {
    if (editItemModal) editItemModal.style.display = "none";
  });

  const deleteItemModal = document.getElementById("deleteItemModal");

  const structureModal = document.getElementById("structureModal");
  const openStructureBtn = document.getElementById("addStructure");
  const closeStructureModal = document.getElementById("closeStructureModal");
  const cancelStructureModal = document.getElementById("cancelStructureModal");

  openStructureBtn?.addEventListener("click", () => {
    if (structureModal) structureModal.style.display = "flex";
    lockBodyScroll();
  });

  closeStructureModal?.addEventListener("click", () => {
    if (structureModal) structureModal.style.display = "none";
    unLockBodyScroll();
  });

  cancelStructureModal?.addEventListener("click", () => {
    if (structureModal) structureModal.style.display = "none";
    unLockBodyScroll();
  });

  const viewStructureModal = document.getElementById("viewStructureModal");
  const closeViewStructureModal = document.getElementById(
    "closeViewStructureModal",
  );
  const closeViewBtn = document.getElementById("closeViewBtn");

  closeViewStructureModal?.addEventListener("click", () => {
    if (viewStructureModal) viewStructureModal.style.display = "none";
    unLockBodyScroll();
  });

  closeViewBtn?.addEventListener("click", () => {
    if (viewStructureModal) viewStructureModal.style.display = "none";
    unLockBodyScroll();
  });

  const editStructureModal = document.getElementById("editStructureModal");
  const closeEditStructureModal = document.getElementById(
    "closeEditStructureModal",
  );
  const cancelEditStructureModal = document.getElementById(
    "cancelEditStructureModal",
  );

  closeEditStructureModal?.addEventListener("click", () => {
    if (editStructureModal) editStructureModal.style.display = "none";
    unLockBodyScroll();
  });

  cancelEditStructureModal?.addEventListener("click", () => {
    if (editStructureModal) editStructureModal.style.display = "none";
    unLockBodyScroll();
  });

  const copyStructureModal = document.getElementById("copyStructureModal");

  window.addEventListener("click", (e) => {
    if (e.target === addItemModal) addItemModal.style.display = "none";
    if (e.target === editItemModal) editItemModal.style.display = "none";
    if (e.target === deleteItemModal) deleteItemModal.style.display = "none";
    if (e.target === structureModal) {
      structureModal.style.display = "none";
      unLockBodyScroll();
    }
    if (e.target === viewStructureModal) {
      viewStructureModal.style.display = "none";
      unLockBodyScroll();
    }
    if (e.target === editStructureModal) {
      editStructureModal.style.display = "none";
      unLockBodyScroll();
    }
    if (e.target === copyStructureModal) {
      closeCopyStructureModal();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (
      e.key === "Escape" &&
      copyStructureModal &&
      copyStructureModal.style.display === "flex"
    ) {
      closeCopyStructureModal();
      return;
    }
    if (e.key !== "Escape") return;
    if (addItemModal && addItemModal.style.display === "flex") {
      addItemModal.style.display = "none";
      return;
    }
    if (viewStructureModal && viewStructureModal.style.display === "flex") {
      viewStructureModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
      return;
    }
    if (editStructureModal && editStructureModal.style.display === "flex") {
      editStructureModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
      return;
    }
    if (structureModal && structureModal.style.display === "flex") {
      structureModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    }
  });

  populateInitialDropdowns();

  const academicYearSelect = document.getElementById("academicYearSelect");

  academicYearSelect?.addEventListener("change", (e) => {
    fetchSemestersForYear(e.target.value);
  });

  const feeStructuresBody = document.getElementById("feeStructuresBody");

  if (feeStructuresBody) {
    feeStructuresBody.addEventListener("click", (e) => {
      const retryBtn = e.target.closest('[data-action="retry-load-structures"]');
      if (retryBtn) {
        fetchFilteredFeeStructures();
        return;
      }

      const viewBtn = e.target.closest(".view");
      if (viewBtn) {
        const id = viewBtn.getAttribute("data-id");
        if (id) openViewStructureModal(id);
        return;
      }

      const editBtn = e.target.closest(".edit");
      if (editBtn) {
        const id = editBtn.getAttribute("data-id");
        if (id) openEditStructureModal(id);
        return;
      }

      const copyBtn = e.target.closest(".structures-actions-btn.copy");
      if (copyBtn) {
        const id = copyBtn.getAttribute("data-id");
        if (id) openCopyStructureModal(id);
        return;
      }

    });
  }

  document
    .getElementById("closeCopyStructureModal")
    ?.addEventListener("click", closeCopyStructureModal);
  document
    .getElementById("cancelCopyStructureModal")
    ?.addEventListener("click", closeCopyStructureModal);
  document
    .getElementById("copyStructureForm")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const sourceId = document.getElementById("copySourceStructureId")?.value;
      const targetTermId = document.getElementById("copyTargetTermSelect")?.value;
      const submitBtn = document.getElementById("confirmCopyStructureBtn");
      if (!sourceId || !targetTermId) {
        if (typeof showToast === "function") {
          showToast("Please select a target semester.", "error");
        }
        return;
      }
      await copyFeeStructureToActiveYear(sourceId, targetTermId, submitBtn);
    });

  document
    .getElementById("btnUpdateStructure")
    ?.addEventListener("click", (e) => {
      e.preventDefault();
      updateFeeStructure(false);
    });

  document
    .getElementById("btnUpdateAndPrintStructure")
    ?.addEventListener("click", (e) => {
      e.preventDefault();
      updateFeeStructure(true);
    });

  const btnSubmitEditFeeItem = document.getElementById("btnSubmitEditFeeItem");

  btnSubmitEditFeeItem?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    const nameInput = document.getElementById("editItemNameInput");
    const amountInput = document.getElementById("editItemAmountInput");

    const name = nameInput?.value ? nameInput.value.trim() : "";
    const rawAmount = amountInput?.value ? amountInput.value.trim() : "";
    const amount = parseFloat(rawAmount);

    if (!name || rawAmount === "" || isNaN(amount) || amount < 0) {
      if (typeof showToast === "function") {
        showToast(
          "Please enter a valid item name and non-negative amount.",
          "error",
        );
      }
      return;
    }

    const isDuplicate = tempEditFeeItems.some(
      (item) => item.name.toLowerCase() === name.toLowerCase(),
    );

    if (isDuplicate) {
      if (typeof showToast === "function") {
        showToast(`"${name}" is already in this fee structure.`, "error");
      }
      return;
    }

    tempEditFeeItems.push({ name, amount });
    renderEditTempFeeItems();

    nameInput.value = "";
    amountInput.value = "";
    const editItemModal = document.getElementById("editItemModal");
    if (editItemModal) editItemModal.style.display = "none";
  });

  renderTempFeeItems();
});

function isStructureLookupActive(status) {
  return String(status || "").trim().toLowerCase() === "active";
}

function parseStructureFilterIds(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [String(value)];
  } catch {
    return [String(value)];
  }
}

function encodeStructureFilterIds(ids) {
  const uniqueIds = [...new Set((ids || []).map(String).filter(Boolean))];
  if (!uniqueIds.length) return "";
  return uniqueIds.length === 1 ? uniqueIds[0] : JSON.stringify(uniqueIds);
}

function buildUniqueStructureFilterOptions(structures, getEntry, mode = "class") {
  const groups = new Map();
  (structures || []).forEach((struct) => {
    const entry = getEntry(struct);
    const id = entry?.id ? String(entry.id) : "";
    const label = String(entry?.label || "").trim();
    if (!id || !label) return;
    const key = label.toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label,
        ids: new Set(),
        isActive: false,
      });
    }
    const group = groups.get(key);
    group.ids.add(id);
    if (isStructureLookupActive(entry?.status)) {
      group.isActive = true;
    }
  });

  return [...groups.values()]
    .map((group) => {
      const idList = [...group.ids];
      return {
        key: group.key,
        label: group.label,
        ids: idList,
        value: encodeStructureFilterIds(idList),
        isActive: group.isActive,
      };
    })
    .sort((a, b) => {
      if (mode === "year" || mode === "term") {
        const activeDiff = (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0);
        if (activeDiff !== 0) return activeDiff;
      }
      if (mode === "year") {
        return b.label.localeCompare(a.label, undefined, {
          numeric: true,
          sensitivity: "base",
        });
      }
      return a.label.localeCompare(b.label, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
}

async function fetchFilteredFeeStructures() {
  const searchQuery = document
    .getElementById("searchStructureInput")
    ?.value.trim()
    .toLowerCase();
  const semesterIds = parseStructureFilterIds(
    document.getElementById("filterSemesterSelect")?.value,
  );
  const classIds = parseStructureFilterIds(
    document.getElementById("filterClassSelect")?.value,
  );
  const academicYearIds = parseStructureFilterIds(
    document.getElementById("filterAcademicYearSelect")?.value,
  );
  const statusFilter = document
    .getElementById("filterStatusSelect")
    ?.value.toLowerCase();

  const tbody = document.getElementById("feeStructuresBody");

  try {
  if (!window.supabaseClient) {
    const message = showFeeStructureError(
      new Error("Supabase client is not initialized."),
      "load",
    );
    updateStructuresDashboardUI([]);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="str-empty-state is-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load fee structures</strong><span>${escapeHTML(message)}</span></div></td></tr>`;
    }
    return;
  }

  let query = supabaseClient.from("fee_structures").select(`
    *,
    academic_years ( id, year_label ),
    classes ( id, name ),
    terms ( id, name )
  `);

  if (academicYearIds.length === 1) {
    query = query.eq("academic_year_id", academicYearIds[0]);
  } else if (academicYearIds.length > 1) {
    query = query.in("academic_year_id", academicYearIds);
  }
  if (semesterIds.length === 1) {
    query = query.eq("term_id", semesterIds[0]);
  } else if (semesterIds.length > 1) {
    query = query.in("term_id", semesterIds);
  }
  if (classIds.length === 1) {
    query = query.eq("class_id", classIds[0]);
  } else if (classIds.length > 1) {
    query = query.in("class_id", classIds);
  }

  if (statusFilter === "active") {
    query = query.eq("status", "Active");
  } else if (statusFilter === "inactive") {
    query = query.eq("status", "Inactive");
  }

  query = query.order("created_at", { ascending: false });

  const { data, error } = await query;

  if (error) {
    const message = showFeeStructureError(error, "load");
    updateStructuresDashboardUI([]);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="str-empty-state is-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load fee structures</strong><span>${escapeHTML(message)}</span><button type="button" class="str-retry-btn" data-action="retry-load-structures"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry</button></div></td></tr>`;
    }
    return;
  }

  let filteredData = data || [];
  if (searchQuery) {
    filteredData = filteredData.filter((struct) => {
      const className = struct.classes?.name?.toLowerCase() || "";
      const yearLabel = struct.academic_years?.year_label?.toLowerCase() || "";
      const termName = struct.terms?.name?.toLowerCase() || "";
      const amount = String(struct.total_amount || "");

      return (
        className.includes(searchQuery) ||
        yearLabel.includes(searchQuery) ||
        termName.includes(searchQuery) ||
        amount.includes(searchQuery)
      );
    });
  }

  latestDisplayedFeeStructures = filteredData;
  renderFeeStructuresTable(filteredData);
  } catch (error) {
    const message = showFeeStructureError(error, "load");
    updateStructuresDashboardUI([]);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="str-empty-state is-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load fee structures</strong><span>${escapeHTML(message)}</span><button type="button" class="str-retry-btn" data-action="retry-load-structures"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry</button></div></td></tr>`;
    }
  }
}

let searchDebounceTimeout = null;

let latestDisplayedFeeStructures = [];

async function printAllDisplayedStructures() {
  if (selectedStructureIds.size === 0) {
    if (typeof showToast === "function") {
      showToast("Select at least one fee structure to print.", "info");
    }
    return;
  }

  const structuresToPrint = latestDisplayedFeeStructures.filter((s) =>
    selectedStructureIds.has(String(s.id)),
  );

  if (!structuresToPrint.length) {
    if (typeof showToast === "function") {
      showToast("No fee structures available to print.", "info");
    }
    return;
  }

  const btn = document.getElementById("printAllStructuresBtn");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Preparing...`;
  }

  try {
    const ids = structuresToPrint.map((s) => s.id).filter(Boolean);
    const { data: allItems, error } = await supabaseClient
      .from("fee_structure_items")
      .select("fee_structure_id, fee_name, amount")
      .in("fee_structure_id", ids);

    if (error) throw error;

    const itemsByStructure = new Map();
    (allItems || []).forEach((item) => {
      if (!itemsByStructure.has(item.fee_structure_id)) {
        itemsByStructure.set(item.fee_structure_id, []);
      }
      itemsByStructure.get(item.fee_structure_id).push(item);
    });

    const payloads = structuresToPrint.map((s) => ({
      academicYear: s.academic_years?.year_label || "N/A",
      semester: s.terms?.name || "N/A",
      className: s.classes?.name || "N/A",
      currencyCode: s.currency_code,
      status: s.status || "Active",
      items: itemsByStructure.get(s.id) || [],
      totalAmount: s.total_amount,
    }));

    if (payloads.length === 1) {
      await printFeeStructureSheet(payloads[0]);
    } else {
      await printAllFeeStructuresSheet(payloads);
    }
  } catch (err) {
    showFeeStructureError(err, "load", "fee structures for printing");
  } finally {
    if (btn) {
      btn.disabled = false;
      updateStructureSelectionUI();
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const printAllBtn = document.getElementById("printAllStructuresBtn");
  printAllBtn?.addEventListener("click", printAllDisplayedStructures);

  const selectAllCheckbox = document.getElementById("selectAllStructures");
  selectAllCheckbox?.addEventListener("change", (event) => {
    const checked = event.target.checked;
    document.querySelectorAll(".structure-select-checkbox").forEach((cb) => {
      cb.checked = checked;
      if (checked) {
        selectedStructureIds.add(String(cb.value));
      } else {
        selectedStructureIds.delete(String(cb.value));
      }
    });
    updateStructureSelectionUI();
  });

  const structuresBody = document.getElementById("feeStructuresBody");
  structuresBody?.addEventListener("change", (event) => {
    const checkbox = event.target.closest(".structure-select-checkbox");
    if (!checkbox) return;
    if (checkbox.checked) {
      selectedStructureIds.add(String(checkbox.value));
    } else {
      selectedStructureIds.delete(String(checkbox.value));
    }
    updateStructureSelectionUI();
  });
  const searchInput = document.getElementById("searchStructureInput");
  const semesterSelect = document.getElementById("filterSemesterSelect");
  const classSelect = document.getElementById("filterClassSelect");
  const yearSelect = document.getElementById("filterAcademicYearSelect");
  const statusSelect = document.getElementById("filterStatusSelect");

  searchInput?.addEventListener("input", () => {
    clearTimeout(searchDebounceTimeout);
    searchDebounceTimeout = setTimeout(() => {
      fetchFilteredFeeStructures();
    }, 300);
  });

  semesterSelect?.addEventListener("change", fetchFilteredFeeStructures);
  classSelect?.addEventListener("change", fetchFilteredFeeStructures);
  yearSelect?.addEventListener("change", fetchFilteredFeeStructures);
  statusSelect?.addEventListener("change", fetchFilteredFeeStructures);

  const resetFiltersBtn = document.getElementById("strResetFiltersBtn");
  resetFiltersBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    if (classSelect) classSelect.value = "";
    if (statusSelect) statusSelect.value = "";
    fetchFilteredFeeStructures();
  });

  const clearSelectionBtn = document.getElementById("strClearSelectionBtn");
  clearSelectionBtn?.addEventListener("click", () => {
    selectedStructureIds.clear();
    document.querySelectorAll(".structure-select-checkbox").forEach((cb) => {
      cb.checked = false;
    });
    updateStructureSelectionUI();
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshStructuresBtn", async () => {
      await populateFilterDropdowns();
      await fetchFilteredFeeStructures();
    });
  }

  await populateFilterDropdowns();
  await fetchFilteredFeeStructures();
});
async function populateFilterDropdowns() {
  try {
  const { data: structures, error } = await supabaseClient
    .from("fee_structures")
    .select(
      `
      academic_year_id,
      academic_years ( id, year_label, status ),
      class_id,
      classes ( id, name ),
      term_id,
      terms ( id, name, status )
    `,
    );

  if (error) {
    showFeeStructureError(error, "load", "fee structure filters");
    return;
  }

  const yearOptions = buildUniqueStructureFilterOptions(
    structures,
    (struct) => ({
      id: struct.academic_years?.id || struct.academic_year_id,
      label: struct.academic_years?.year_label,
      status: struct.academic_years?.status,
    }),
    "year",
  );
  const classOptions = buildUniqueStructureFilterOptions(
    structures,
    (struct) => ({
      id: struct.classes?.id || struct.class_id,
      label: struct.classes?.name,
    }),
    "class",
  );
  const termOptions = buildUniqueStructureFilterOptions(
    structures,
    (struct) => ({
      id: struct.terms?.id || struct.term_id,
      label: struct.terms?.name,
      status: struct.terms?.status,
    }),
    "term",
  );

  const restoreSelectedOption = (selectEl, options, previousValue, previousLabel, fallbackFirst = false) => {
    const byValue = previousValue
      ? options.find((opt) => opt.value === previousValue)
      : null;
    if (byValue) {
      selectEl.value = byValue.value;
      return;
    }
    const prevIds = parseStructureFilterIds(previousValue);
    const byOverlap = prevIds.length
      ? options.find((opt) => opt.ids.some((id) => prevIds.includes(id)))
      : null;
    if (byOverlap) {
      selectEl.value = byOverlap.value;
      return;
    }
    const byLabel = previousLabel
      ? options.find((opt) => opt.key === previousLabel)
      : null;
    if (byLabel) {
      selectEl.value = byLabel.value;
      return;
    }
    if (fallbackFirst && options.length) {
      selectEl.selectedIndex = 0;
    }
  };

  const yearSelect = document.getElementById("filterAcademicYearSelect");
  if (yearSelect) {
    const selectedAcademicYear = yearSelect.value;
    const previousLabel =
      yearSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
    if (!yearOptions.length) {
      yearSelect.replaceChildren(new Option("No Academic Years", ""));
      yearSelect.disabled = true;
    } else {
      yearSelect.disabled = false;
      yearSelect.replaceChildren(
        ...yearOptions.map((opt) => new Option(opt.label, opt.value)),
      );
      restoreSelectedOption(yearSelect, yearOptions, selectedAcademicYear, previousLabel, true);
    }
  }

  const classSelect = document.getElementById("filterClassSelect");
  if (classSelect) {
    const selectedClass = classSelect.value;
    const previousLabel =
      classSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
    classSelect.replaceChildren(
      new Option("All Classes", ""),
      ...classOptions.map((opt) => new Option(opt.label, opt.value)),
    );
    restoreSelectedOption(classSelect, classOptions, selectedClass, previousLabel, false);
  }

  const semesterSelect = document.getElementById("filterSemesterSelect");
  if (semesterSelect) {
    const selectedSemester = semesterSelect.value;
    const previousLabel =
      semesterSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
    if (!termOptions.length) {
      semesterSelect.replaceChildren(new Option("No Semesters", ""));
      semesterSelect.disabled = true;
    } else {
      semesterSelect.disabled = false;
      semesterSelect.replaceChildren(
        ...termOptions.map((opt) => new Option(opt.label, opt.value)),
      );
      restoreSelectedOption(semesterSelect, termOptions, selectedSemester, previousLabel, true);
    }
  }
  } catch (error) {
    showFeeStructureError(error, "load", "fee structure filters");
  }
}

