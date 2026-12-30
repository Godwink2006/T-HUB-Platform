let academicYears = [];
let linkedTerms = [];
let selectedYearId = null;
let originalYearData = {};

function academicYearErrorMessage(error, action = "update") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive, so academic years cannot be changed right now. Contact your school administrator.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed/.test(diagnostic)
  ) {
    return action === "load"
      ? "You do not have permission to view academic years. Contact your school administrator."
      : "You do not have permission to manage academic years. Contact your school administrator.";
  }
  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect to ${action === "load" ? "load" : "save"} academic years. Check your internet connection and try again.`;
  }
  if (code === "23505" || /duplicate key|already exists|unique constraint/.test(diagnostic)) {
    return "This academic year already exists. Choose a different year.";
  }
  if (code === "pgrst116") {
    return "The selected academic year could not be found. Refresh the list and try again.";
  }
  return action === "load"
    ? "Academic years could not be loaded. Please try again."
    : action === "create"
      ? "The academic year could not be added. Please try again."
      : "The academic year could not be updated. Please try again.";
}

function formatDateTime(isoString) {
  if (!isoString) return "N/A";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "N/A";

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function summarizeAcademicYearRecords(records = [], termsList = []) {
  const termSummaryByYearId = new Map();

  termsList.forEach((term) => {
    const yearId = String(term?.academic_year_id || "").trim();
    if (!yearId) return;
    if (!termSummaryByYearId.has(yearId)) {
      termSummaryByYearId.set(yearId, { total: 0, activeCount: 0, names: [] });
    }
    const entry = termSummaryByYearId.get(yearId);
    entry.total += 1;
    if (String(term?.status || "").trim().toLowerCase() === "active") {
      entry.activeCount += 1;
    }
    if (term?.name) entry.names.push(term.name);
  });

  const activeYear =
    records.find(
      (item) => String(item?.status || "").trim().toLowerCase() === "active",
    ) || null;
  const activeCount = records.filter(
    (item) => String(item?.status || "").trim().toLowerCase() === "active",
  ).length;
  const inactiveCount = Math.max(records.length - activeCount, 0);

  const sortedByLabel = [...records].sort((a, b) =>
    String(b?.year_label || "").localeCompare(String(a?.year_label || ""), undefined, {
      numeric: true,
    }),
  );

  const totalLinkedTerms = records.reduce((sum, item) => {
    const info = termSummaryByYearId.get(String(item?.id || ""));
    return sum + (info ? info.total : 0);
  }, 0);

  return {
    total: records.length,
    activeCount,
    inactiveCount,
    activeYear,
    latestYear: sortedByLabel[0] || null,
    totalLinkedTerms,
    termSummaryByYearId,
  };
}

function filterAcademicYearRecords(
  records = [],
  filters = {},
  termSummaryByYearId = new Map(),
) {
  const query = String(filters.query || "").trim().toLowerCase();
  const status = String(filters.status || "all").trim().toLowerCase();

  return records.filter((item) => {
    const itemStatus = String(item?.status || "").trim().toLowerCase();
    if (status && status !== "all" && itemStatus !== status) {
      return false;
    }

    if (!query) return true;

    const termInfo = termSummaryByYearId.get(String(item?.id || ""));
    const haystack = [
      item?.year_label,
      item?.status,
      ...(termInfo?.names || []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function buildAddYearOptionStates(baseLabels = [], existingRecords = []) {
  const existingSet = new Set(
    existingRecords
      .map((item) => String(item?.year_label || "").trim())
      .filter(Boolean),
  );

  return baseLabels
    .map((label) => String(label || "").trim())
    .filter(Boolean)
    .map((label) => ({
      value: label,
      exists: existingSet.has(label),
    }));
}

function getAcademicYearFilters() {
  return {
    query: document.getElementById("aySearchInput")?.value || "",
    status: document.getElementById("ayStatusFilter")?.value || "all",
  };
}

function syncAddYearSelectOptions() {
  const addSelect = document.getElementById("addYearSelect");
  if (!addSelect) return;

  const baseLabels = Array.from(addSelect.options)
    .map((opt) => opt.value)
    .filter(Boolean);
  const states = buildAddYearOptionStates(baseLabels, academicYears);

  states.forEach((state) => {
    const opt = Array.from(addSelect.options).find((o) => o.value === state.value);
    if (!opt) return;
    opt.disabled = state.exists;
    opt.textContent = state.exists ? `${state.value} (Already created)` : state.value;
  });
}

function updateAcademicYearOverviewUI(summary, filteredCount) {
  const activeChipEl = document.getElementById("ayActiveChip");
  if (activeChipEl) {
    if (summary.activeYear) {
      activeChipEl.textContent = `Active: ${summary.activeYear.year_label}`;
      activeChipEl.classList.remove("is-empty");
    } else {
      activeChipEl.textContent = "No Active Year";
      activeChipEl.classList.add("is-empty");
    }
    activeChipEl.hidden = false;
  }

  const countChipEl = document.getElementById("ayCountChip");
  if (countChipEl) {
    countChipEl.textContent = `${summary.total} year${summary.total === 1 ? "" : "s"}`;
    countChipEl.hidden = false;
  }

  const activeCard = document.getElementById("ayKpiActiveCard");
  if (activeCard) {
    activeCard.classList.toggle("is-live", Boolean(summary.activeYear));
  }

  const activeNameEl = document.getElementById("ayKpiActiveName");
  const activeSubEl = document.getElementById("ayKpiActiveSub");
  if (activeNameEl) {
    activeNameEl.textContent = summary.activeYear
      ? summary.activeYear.year_label
      : "None Active";
  }
  if (activeSubEl) {
    if (summary.activeYear) {
      const info = summary.termSummaryByYearId.get(String(summary.activeYear.id));
      const count = info ? info.total : 0;
      activeSubEl.textContent = `${count} linked semester${count === 1 ? "" : "s"}`;
    } else {
      activeSubEl.textContent = "Activate a year to run live classes & billing";
    }
  }

  const totalEl = document.getElementById("ayKpiTotal");
  const totalSubEl = document.getElementById("ayKpiTotalSub");
  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const termsEl = document.getElementById("ayKpiTerms");
  const termsSubEl = document.getElementById("ayKpiTermsSub");
  if (termsEl) termsEl.textContent = String(summary.totalLinkedTerms);
  if (termsSubEl) {
    termsSubEl.textContent = "Semesters configured across years";
  }

  const latestEl = document.getElementById("ayKpiLatest");
  const latestSubEl = document.getElementById("ayKpiLatestSub");
  if (latestEl) {
    latestEl.textContent = summary.latestYear
      ? summary.latestYear.year_label
      : "--";
  }
  if (latestSubEl) {
    latestSubEl.textContent = summary.latestYear
      ? `Status: ${summary.latestYear.status || "Inactive"}`
      : "Add your first school year";
  }

  const filters = getAcademicYearFilters();
  const hasFilters = filters.query.trim() !== "" || filters.status !== "all";

  const resetBtn = document.getElementById("ayResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("ayShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${academicYears.length} shown`
      : `${academicYears.length} total`;
    shownPill.hidden = academicYears.length === 0;
  }

  const footerSummary = document.getElementById("ayFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${academicYears.length} configured academic years`
      : `Showing all ${academicYears.length} configured academic year${academicYears.length === 1 ? "" : "s"}`;
  }
}

async function loadAcademicYears() {
  renderTableLoading();

  try {
    const { data, error } = await supabaseClient
      .from("academic_years")
      .select("*")
      .order("year_label", { ascending: false });

    if (error) throw error;
    academicYears = data || [];

    try {
      const { data: termsData, error: termsError } = await supabaseClient
        .from("terms")
        .select("id, academic_year_id, name, status");
      if (!termsError && Array.isArray(termsData)) {
        linkedTerms = termsData;
      }
    } catch (termsErr) {
      console.warn("Could not load linked semester summary:", termsErr);
    }

    syncAddYearSelectOptions();
    renderAcademicYearsTable();
  } catch (error) {
    console.error("Academic year load failed:", error);
    const tbody = document.querySelector(".academic-years-table-card tbody");
    if (tbody) {
      const message = academicYearErrorMessage(error, "load");
      tbody.innerHTML = `<tr><td colspan="6" class="ay-error-row">${escapeHTML(message)}<br><button type="button" class="ay-retry-btn" data-action="retry-load-years">Try again</button></td></tr>`;
      tbody
        .querySelector('[data-action="retry-load-years"]')
        ?.addEventListener("click", () => loadAcademicYears());
    }
  }
}

function renderTableLoading() {
  const tbody = document.querySelector(".academic-years-table-card tbody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td colspan="6" style="text-align: center; padding: 2.2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading academic years...
      </td>
    </tr>
  `;
}

function renderAcademicYearsTable() {
  const tbody = document.querySelector(".academic-years-table-card tbody");
  if (!tbody) return;

  const summary = summarizeAcademicYearRecords(academicYears, linkedTerms);
  const filters = getAcademicYearFilters();
  const filtered = filterAcademicYearRecords(
    academicYears,
    filters,
    summary.termSummaryByYearId,
  );
  updateAcademicYearOverviewUI(summary, filtered.length);

  if (academicYears.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="ay-empty-row">No academic years found yet. Click <strong>Add Academic Year</strong> to create your first session.</td></tr>`;
    return;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="ay-empty-row">No academic years match your search or status filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((item) => {
      const isActive = item.status === "Active";
      const statusClass = isActive
        ? "academic-years-status-active"
        : "academic-years-status-inactive";
      const termInfo = summary.termSummaryByYearId.get(String(item.id || ""));
      const termCount = termInfo ? termInfo.total : 0;
      const termSummaryText =
        termCount > 0
          ? `${termCount} semester${termCount === 1 ? "" : "s"}${termInfo.names.length ? ` (${termInfo.names.join(", ")})` : ""}`
          : "No semesters linked";

      return `
        <tr>
          <td>
            <div class="ay-name-cell">
              <span class="ay-name-icon${isActive ? " is-active" : ""}" aria-hidden="true">
                <i class="fa-solid ${isActive ? "fa-calendar-check" : "fa-calendar"}"></i>
              </span>
              <div class="ay-name-meta">
                <strong>${escapeHTML(item.year_label || "")}</strong>
                <small>${isActive ? "Current school session" : "Inactive session"}</small>
              </div>
            </div>
          </td>
          <td>
            <span class="${statusClass}">
              <span class="ay-status-dot" aria-hidden="true"></span>
              ${escapeHTML(item.status || "")}
            </span>
          </td>
          <td>
            <span class="ay-terms-pill${termCount > 0 ? " has-terms" : ""}">
              <i class="fa-solid fa-layer-group" aria-hidden="true"></i>
              ${escapeHTML(termSummaryText)}
            </span>
          </td>
          <td>${escapeHTML(formatDateTime(item.created_at))}</td>
          <td>${escapeHTML(formatDateTime(item.updated_at))}</td>
          <td>
            <button type="button" class="academic-years-actions-btn edit-academicYear" data-id="${escapeHTML(item.id)}" aria-label="Edit ${escapeHTML(item.year_label || "academic year")}">
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
              <span>Edit</span>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function handleSingleActiveStatus(requestedStatus, currentRecordId) {
  if (requestedStatus === "Active" && currentRecordId) {
    const { error } = await supabaseClient
      .from("academic_years")
      .update({ status: "Inactive" })
      .eq("status", "Active")
      .neq("id", currentRecordId);

    if (error) throw error;
  }
}

async function handleAddAcademicYear(event) {
  event.preventDefault();

  const yearLabel = document.getElementById("addYearSelect").value;
  const status = document.getElementById("addStatusSelect").value;

  if (!yearLabel || !status) {
    showToast("Please select all required fields.", "error");
    return;
  }

  const form = event.target;
  const saveBtn = form.querySelector('button[type="submit"]');

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    if (status === "Active") {
      const { error: updateErr } = await supabaseClient
        .from("academic_years")
        .update({ status: "Inactive" })
        .eq("status", "Active");

      if (updateErr) throw updateErr;
    }

    const { error } = await supabaseClient
      .from("academic_years")
      .insert([{ year_label: yearLabel, status }])
      .select();

    if (error) throw error;

    showToast("Academic Year added successfully!", "success");
    closeModal("academicYearModal");
    form.reset();
    await loadAcademicYears();
  } catch (err) {
    console.error("Academic year creation failed:", err);
    showToast(academicYearErrorMessage(err, "create"), "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
  }
}

function openEditModal(id) {
  selectedYearId = id;
  const item = academicYears.find((y) => y.id === id);
  if (!item) return;

  const yearSelect = document.getElementById("editYearSelect");
  if (yearSelect) {
    const hasOption = Array.from(yearSelect.options).some(
      (opt) => opt.value === item.year_label,
    );
    if (!hasOption && item.year_label) {
      const extraOption = document.createElement("option");
      extraOption.value = item.year_label;
      extraOption.textContent = item.year_label;
      yearSelect.appendChild(extraOption);
    }
    yearSelect.value = item.year_label;
    yearSelect.disabled = true;
  }

  const statusSelect = document.getElementById("editStatusSelect");
  if (statusSelect) {
    statusSelect.value = item.status;
  }

  originalYearData = {
    year_label: item.year_label,
    status: item.status,
  };

  openModal("editAcademicYearModal");
}

async function handleEditAcademicYear(event) {
  event.preventDefault();

  const yearLabel = document.getElementById("editYearSelect").value;
  const status = document.getElementById("editStatusSelect").value;

  const hasChanges = status !== originalYearData.status;

  if (!hasChanges) {
    showToast("No changes detected.", "info");
    return;
  }

  if (!selectedYearId || !yearLabel || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const form = event.target;
  const updateBtn = form.querySelector('button[type="submit"]');

  try {
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.textContent = "Updating...";
    }

    await handleSingleActiveStatus(status, selectedYearId);

    const { data, error } = await supabaseClient
      .from("academic_years")
      .update({ status })
      .eq("id", selectedYearId)
      .select();

    if (error) throw error;

    if (!data || data.length === 0) {
      const noRowsError = new Error("Academic year update returned no rows.");
      noRowsError.code = "42501";
      throw noRowsError;
    }

    showToast("Academic Year updated successfully!", "success");
    closeModal("editAcademicYearModal");
    await loadAcademicYears();
  } catch (err) {
    console.error("Academic year update failed:", err);
    showToast(academicYearErrorMessage(err, "update"), "error");
  } finally {
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.textContent = "Update";
    }
  }
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.style.display = "flex";
  lockBodyScroll();
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.style.display = "none";
  unLockBodyScroll();

  if (modalId === "editAcademicYearModal") {
    selectedYearId = null;
    originalYearData = {};
  }
}

function bindAcademicYearFilterControls() {
  const searchInput = document.getElementById("aySearchInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderAcademicYearsTable);
  }

  const statusFilter = document.getElementById("ayStatusFilter");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", renderAcademicYearsTable);
  }

  const resetBtn = document.getElementById("ayResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (statusFilter) statusFilter.value = "all";
      renderAcademicYearsTable();
      searchInput?.focus();
    });
  }
}

function setupModalListeners() {
  if (!window.__academicYearEditClickBound) {
    window.__academicYearEditClickBound = true;
    document.addEventListener("click", (event) => {
      const button = event.target.closest(".edit-academicYear[data-id]");
      if (button) openEditModal(button.dataset.id);
    });
  }

  if (!window.__academicYearBackdropBound) {
    window.__academicYearBackdropBound = true;
    window.addEventListener("click", (event) => {
      const academicYearModal = document.getElementById("academicYearModal");
      const editAcademicYearModal = document.getElementById("editAcademicYearModal");
      [academicYearModal, editAcademicYearModal].forEach((modal) => {
        if (modal && modal.style.display === "flex" && event.target === modal) {
          closeModal(modal.id);
        }
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const editAcademicYearModal = document.getElementById("editAcademicYearModal");
      const academicYearModal = document.getElementById("academicYearModal");
      if (editAcademicYearModal?.style.display === "flex") {
        closeModal("editAcademicYearModal");
      } else if (academicYearModal?.style.display === "flex") {
        closeModal("academicYearModal");
      }
    });
  }

  const addBtn = document.getElementById("addAcademicYear");
  if (addBtn && !addBtn.dataset.bound) {
    addBtn.dataset.bound = "true";
    addBtn.addEventListener("click", () => {
      syncAddYearSelectOptions();
      openModal("academicYearModal");
    });
  }

  const closeAddBtn = document.getElementById("closeAcademicYearModal");
  if (closeAddBtn && !closeAddBtn.dataset.bound) {
    closeAddBtn.dataset.bound = "true";
    closeAddBtn.addEventListener("click", () => closeModal("academicYearModal"));
  }

  const cancelAddBtn = document.getElementById("cancelAcademicYearModal");
  if (cancelAddBtn && !cancelAddBtn.dataset.bound) {
    cancelAddBtn.dataset.bound = "true";
    cancelAddBtn.addEventListener("click", () => closeModal("academicYearModal"));
  }

  const addForm = document.getElementById("academicYearForm");
  if (addForm && !addForm.dataset.bound) {
    addForm.dataset.bound = "true";
    addForm.addEventListener("submit", handleAddAcademicYear);
  }

  const closeEditBtn = document.getElementById("closeEditAcademicYearModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", () =>
      closeModal("editAcademicYearModal"),
    );
  }

  const cancelEditBtn = document.getElementById("cancelEditAcademicYearModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", () =>
      closeModal("editAcademicYearModal"),
    );
  }

  const editForm = document.getElementById("editAcademicYearForm");
  if (editForm && !editForm.dataset.bound) {
    editForm.dataset.bound = "true";
    editForm.addEventListener("submit", handleEditAcademicYear);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindAcademicYearFilterControls();
    setupModalListeners();
    loadAcademicYears();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshAcademicYearsBtn", loadAcademicYears);
    }
  });
}
