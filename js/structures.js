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
    addItemModal.style.display = "none";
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
        <td colspan="9" style="text-align: center; padding: 2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading Fee Structures.........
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
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px;">
          ${escapeHTML(message)}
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
      printAllBtn.innerHTML = `<i class="fa-solid fa-print"></i> Print Selected (${checkedCount})`;
    }
  }
}

function renderFeeStructuresTable(structures) {
  const tbody = document.getElementById("feeStructuresBody");
  if (!tbody) return;

  const visibleIds = new Set(structures.map((s) => String(s.id)));
  selectedStructureIds = new Set(
    [...selectedStructureIds].filter((id) => visibleIds.has(id)),
  );

  tbody.innerHTML = "";

  if (structures.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; color: #777; padding: 20px;">
          No fee structures found.
        </td>
      </tr>
    `;
    updateStructureSelectionUI();
    return;
  }

  structures.forEach((struct) => {
    const className = struct.classes?.name || "N/A";
    const academicYear = struct.academic_years?.year_label || "N/A";
    const termName = struct.terms?.name || "N/A";

    const currentStatus = struct.status || "Active";
    const isInactive = currentStatus.toLowerCase() === "inactive";

    const statusText = isInactive ? "Inactive" : "Active";
    const statusClass = isInactive
      ? "structures-status-inactive"
      : "structures-status-active";
    const isChecked = selectedStructureIds.has(String(struct.id));

    const tr = document.createElement("tr");
    tr.innerHTML = `
     <td class="structure-checkbox-col" data-label="Select">
       <input type="checkbox" class="structure-select-checkbox" value="${escapeHTML(struct.id)}" aria-label="Select ${escapeHTML(className)}" ${isChecked ? "checked" : ""} />
     </td>
     <td data-label="Class">${escapeHTML(className || "-")}</td>
<td data-label="Academic Year">${escapeHTML(academicYear || "-")}</td>
<td data-label="Semester">${escapeHTML(termName || "-")}</td>
<td data-label="Total Fees">${escapeHTML(formatFeeStructureMoney(struct.total_amount, struct.currency_code))}</td>
<td data-label="Status">
  <span class="${statusClass}">${statusText}</span>
</td>
<td data-label="Created At">${formatDateTime(struct.created_at)}</td>
<td data-label="Updated At">${formatDateTime(struct.updated_at)}</td>
<td data-label="Actions">
  <button class="structures-actions-btn view" data-id="${struct.id}" title="View">
    <i class="fa-solid fa-eye"></i>
  </button>
  <button class="structures-actions-btn edit" data-id="${struct.id}" title="Edit">
    <i class="fa-solid fa-pen"></i>
  </button>
  <button class="structures-actions-btn copy" data-id="${escapeHTML(struct.id)}" title="Copy to active academic year" aria-label="Copy fee structure to active academic year">
    <i class="fa-solid fa-copy"></i>
  </button>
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

  itemsBody.innerHTML = `<tr>  <td colspan="8" style="text-align: center; padding: 2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading Details.........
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
          <td>${escapeHTML(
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
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:20px;">${escapeHTML(message)}</td></tr>`;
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
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:20px;">${escapeHTML(message)}</td></tr>`;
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
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:20px;">${escapeHTML(message)}</td></tr>`;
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

