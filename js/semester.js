let terms = [];
let academicYearOptions = [];
let selectedTermId = null;
let originalTermData = {};

function semesterErrorMessage(error, action = "update") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive, so semesters cannot be changed right now. Contact your school administrator.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed/.test(diagnostic)
  ) {
    return action === "load"
      ? "You do not have permission to view semesters. Contact your school administrator."
      : "You do not have permission to manage semesters. Contact your school administrator.";
  }
  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect while ${action === "load" ? "loading" : "saving"} semesters. Check your internet connection and try again.`;
  }
  if (code === "23505" || /duplicate key|already exists|unique constraint/.test(diagnostic)) {
    return "This semester already exists for the selected academic year.";
  }
  if (code === "pgrst116") {
    return "The selected semester could not be found. Refresh the list and try again.";
  }
  return action === "load"
    ? "Semesters could not be loaded. Please try again."
    : action === "create"
      ? "The semester could not be added. Please try again."
      : "The semester could not be updated. Please try again.";
}

function parseIsoDateUtcMs(dateString) {
  const match = String(dateString || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utc = Date.UTC(year, month, day);
  return Number.isFinite(utc) ? utc : null;
}

function computeSemesterDurationDays(startDate, endDate) {
  const startMs = parseIsoDateUtcMs(startDate);
  const endMs = parseIsoDateUtcMs(endDate);
  if (startMs === null || endMs === null || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 86400000) + 1;
}

function formatSemesterDurationLabel(startDate, endDate) {
  const days = computeSemesterDurationDays(startDate, endDate);
  if (!days) return "—";
  const weeks = Math.round(days / 7);
  return weeks > 0 ? `${days} days · ${weeks} wks` : `${days} days`;
}

function formatShortDate(dateString) {
  const ms = parseIsoDateUtcMs(dateString);
  if (ms === null) return "N/A";
  const d = new Date(ms);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDate(dateString) {
  const ms = parseIsoDateUtcMs(dateString);
  if (ms === null) return "N/A";
  const date = new Date(ms);
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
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

function filterSemesterRecords(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLowerCase();
  const academicYearId = String(filters.academicYearId || "all").trim();
  const status = String(filters.status || "all").trim().toLowerCase();

  return records.filter((item) => {
    if (
      academicYearId &&
      academicYearId !== "all" &&
      String(item.academic_year_id || "") !== academicYearId
    ) {
      return false;
    }

    const itemStatus = String(item.status || "").trim().toLowerCase();
    if (status && status !== "all" && itemStatus !== status) {
      return false;
    }

    if (!query) return true;

    const yearLabel = item.academic_years?.year_label || item.academic_year || "";
    const haystack = [
      item.name,
      yearLabel,
      item.status,
      formatDate(item.start_date),
      formatDate(item.end_date),
      item.start_date,
      item.end_date,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function summarizeSemesterRecords(records = [], referenceDate = new Date()) {
  const activeCount = records.filter(
    (item) => String(item.status || "").trim().toLowerCase() === "active",
  ).length;
  const inactiveCount = Math.max(records.length - activeCount, 0);
  const activeTerm =
    records.find(
      (item) => String(item.status || "").trim().toLowerCase() === "active",
    ) || null;

  const yearKeys = new Set();
  records.forEach((item) => {
    const key = item.academic_year_id || item.academic_years?.year_label || item.academic_year;
    if (key) yearKeys.add(String(key));
  });

  let activeWindowLabel = "Not Set";
  let activeProgressLabel = "Activate a semester to schedule dates";

  if (activeTerm) {
    const startLabel = formatShortDate(activeTerm.start_date);
    const endLabel = formatShortDate(activeTerm.end_date);
    activeWindowLabel =
      startLabel !== "N/A" && endLabel !== "N/A"
        ? `${startLabel} – ${endLabel}`
        : "Dates pending";

    const startMs = parseIsoDateUtcMs(activeTerm.start_date);
    const endMs = parseIsoDateUtcMs(activeTerm.end_date);
    const todayUtcMs = Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate(),
    );

    if (startMs !== null && endMs !== null) {
      if (todayUtcMs < startMs) {
        const daysUntil = Math.round((startMs - todayUtcMs) / 86400000);
        activeProgressLabel = `Starts in ${daysUntil} day${daysUntil === 1 ? "" : "s"}`;
      } else if (todayUtcMs <= endMs) {
        const daysLeft = Math.round((endMs - todayUtcMs) / 86400000);
        activeProgressLabel =
          daysLeft === 0
            ? "Final day of active semester"
            : `In progress · ${daysLeft} day${daysLeft === 1 ? "" : "s"} remaining`;
      } else {
        const daysPast = Math.round((todayUtcMs - endMs) / 86400000);
        activeProgressLabel = `Ended ${daysPast} day${daysPast === 1 ? "" : "s"} ago`;
      }
    }
  }

  return {
    total: records.length,
    activeCount,
    inactiveCount,
    activeTerm,
    activeWindowLabel,
    activeProgressLabel,
    academicYearCount: yearKeys.size,
  };
}

function getSemesterFilterValues() {
  return {
    query: document.getElementById("semSearchInput")?.value || "",
    academicYearId: document.getElementById("semYearFilter")?.value || "all",
    status: document.getElementById("semStatusFilter")?.value || "all",
  };
}

function populateYearFilterOptions() {
  const select = document.getElementById("semYearFilter");
  if (!select) return;

  const previousValue = select.value || "all";
  const yearMap = new Map();

  academicYearOptions.forEach((item) => {
    if (item?.id) {
      yearMap.set(String(item.id), item.year_label || "Academic Year");
    }
  });

  terms.forEach((item) => {
    if (item?.academic_year_id && !yearMap.has(String(item.academic_year_id))) {
      yearMap.set(
        String(item.academic_year_id),
        item.academic_years?.year_label || item.academic_year || "Academic Year",
      );
    }
  });

  const sortedEntries = Array.from(yearMap.entries()).sort((a, b) =>
    String(b[1]).localeCompare(String(a[1]), undefined, { numeric: true }),
  );

  select.innerHTML = [
    `<option value="all">All Academic Years</option>`,
    ...sortedEntries.map(
      ([id, label]) =>
        `<option value="${escapeHTML(id)}">${escapeHTML(label)}</option>`,
    ),
  ].join("");

  if (previousValue !== "all" && yearMap.has(previousValue)) {
    select.value = previousValue;
  } else {
    select.value = "all";
  }
}

function updateSemesterOverviewUI(filteredCount) {
  const summary = summarizeSemesterRecords(terms);

  const activeChipEl = document.getElementById("semActiveChip");
  if (activeChipEl) {
    if (summary.activeTerm) {
      const yearLabel =
        summary.activeTerm.academic_years?.year_label ||
        summary.activeTerm.academic_year ||
        "";
      activeChipEl.textContent = yearLabel
        ? `${summary.activeTerm.name} · ${yearLabel}`
        : summary.activeTerm.name;
      activeChipEl.classList.remove("is-empty");
    } else {
      activeChipEl.textContent = "No Active Semester";
      activeChipEl.classList.add("is-empty");
    }
    activeChipEl.hidden = false;
  }

  const countChipEl = document.getElementById("semCountChip");
  if (countChipEl) {
    countChipEl.textContent = `${summary.total} semester${summary.total === 1 ? "" : "s"}`;
    countChipEl.hidden = false;
  }

  const activeCardEl = document.getElementById("semKpiActiveCard");
  if (activeCardEl) {
    activeCardEl.classList.toggle("is-live", Boolean(summary.activeTerm));
  }

  const kpiActiveName = document.getElementById("semKpiActiveName");
  const kpiActiveSub = document.getElementById("semKpiActiveSub");
  if (kpiActiveName) {
    kpiActiveName.textContent = summary.activeTerm ? summary.activeTerm.name : "None Active";
  }
  if (kpiActiveSub) {
    kpiActiveSub.textContent = summary.activeTerm
      ? `${summary.activeTerm.academic_years?.year_label || summary.activeTerm.academic_year || "Linked year"}`
      : "Set an active semester to open live grading & attendance";
  }

  const kpiWindowEl = document.getElementById("semKpiActiveWindow");
  const kpiProgressEl = document.getElementById("semKpiActiveProgress");
  if (kpiWindowEl) kpiWindowEl.textContent = summary.activeWindowLabel;
  if (kpiProgressEl) kpiProgressEl.textContent = summary.activeProgressLabel;

  const kpiTotalEl = document.getElementById("semKpiTotal");
  const kpiTotalSubEl = document.getElementById("semKpiTotalSub");
  if (kpiTotalEl) kpiTotalEl.textContent = String(summary.total);
  if (kpiTotalSubEl) {
    kpiTotalSubEl.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const kpiYearsEl = document.getElementById("semKpiYears");
  const kpiYearsSubEl = document.getElementById("semKpiYearsSub");
  if (kpiYearsEl) kpiYearsEl.textContent = String(summary.academicYearCount);
  if (kpiYearsSubEl) {
    kpiYearsSubEl.textContent = `${academicYearOptions.filter((y) => y.status === "Active").length} active academic year option(s)`;
  }

  const filters = getSemesterFilterValues();
  const hasFilters =
    filters.query.trim() !== "" ||
    filters.academicYearId !== "all" ||
    filters.status !== "all";

  const resetBtn = document.getElementById("semResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("semShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${terms.length} shown`
      : `${terms.length} total`;
    shownPill.hidden = terms.length === 0;
  }

  const footerSummary = document.getElementById("semFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${terms.length} configured semesters`
      : `Showing all ${terms.length} configured semester${terms.length === 1 ? "" : "s"}`;
  }
}

function validateTermDates(
  academicYearId,
  name,
  startDate,
  endDate,
  currentTermId = null,
) {
  if (new Date(startDate) >= new Date(endDate)) {
    return "End date must be strictly after start date.";
  }

  if (name === "2nd Semester") {
    const firstSemester = terms.find(
      (t) =>
        t.academic_year_id === academicYearId &&
        t.name === "1st Semester" &&
        t.id !== currentTermId,
    );

    if (firstSemester && firstSemester.end_date) {
      if (new Date(startDate) <= new Date(firstSemester.end_date)) {
        return `2nd Semester start date must be after 1st Semester end date (${formatDate(firstSemester.end_date)}).`;
      }
    }
  }

  return null;
}

async function loadTerms() {
  renderTableLoading();

  try {
    const { data, error } = await supabaseClient
      .from("terms")
      .select(
        `
      *,
      academic_years ( year_label )
    `,
      )
      .order("created_at", { ascending: false });

    if (error) throw error;
    terms = data || [];
    populateYearFilterOptions();
    renderTermsTable();
  } catch (error) {
    console.error("Semester load failed:", error);
    const tbody = document.querySelector(".terms-table-card tbody");
    if (tbody) {
      const message = semesterErrorMessage(error, "load");
      tbody.innerHTML = `<tr><td colspan="8" class="sem-error-row">${escapeHTML(message)}<br><button type="button" class="sem-retry-btn" data-action="retry-load-terms">Try again</button></td></tr>`;
      tbody
        .querySelector('[data-action="retry-load-terms"]')
        ?.addEventListener("click", () => loadTerms());
    }
  }
}

function renderTableLoading() {
  const tbody = document.querySelector(".terms-table-card tbody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td colspan="8" style="text-align: center; padding: 2.2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading semesters...
      </td>
    </tr>
  `;
}

function renderTermsTable() {
  const tbody = document.querySelector(".terms-table-card tbody");
  if (!tbody) return;

  const filters = getSemesterFilterValues();
  const filtered = filterSemesterRecords(terms, filters);
  updateSemesterOverviewUI(filtered.length);

  if (terms.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="sem-empty-row">No semesters found yet. Click <strong>Add Semester</strong> to configure your first term.</td></tr>`;
    return;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="sem-empty-row">No semesters match your current search or filter selection.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((item) => {
      const isActive = item.status === "Active";
      const statusClass = isActive
        ? "terms-status-active"
        : "terms-status-inactive";

      const yearLabel =
        item.academic_years?.year_label || item.academic_year || "N/A";
      const durationLabel = formatSemesterDurationLabel(
        item.start_date,
        item.end_date,
      );

      return `
        <tr>
          <td>
            <div class="sem-name-cell">
              <span class="sem-name-icon${isActive ? " is-active" : ""}" aria-hidden="true">
                <i class="fa-solid ${isActive ? "fa-calendar-check" : "fa-calendar-days"}"></i>
              </span>
              <div class="sem-name-meta">
                <strong>${escapeHTML(item.name || "")}</strong>
              </div>
            </div>
          </td>
          <td><span class="sem-year-pill">${escapeHTML(yearLabel)}</span></td>
          <td>
            <span class="${statusClass}">
              <span class="terms-status-dot" aria-hidden="true"></span>
              ${escapeHTML(item.status || "")}
            </span>
          </td>
          <td>${escapeHTML(formatDate(item.start_date))}</td>
          <td>${escapeHTML(formatDate(item.end_date))}</td>
          <td><span class="sem-duration-pill">${escapeHTML(durationLabel)}</span></td>
          <td>
            <div class="sem-meta-dates">
              <span>${escapeHTML(formatDateTime(item.updated_at))}</span>
              <small>Created ${escapeHTML(formatDateTime(item.created_at))}</small>
            </div>
          </td>
          <td>
            <button type="button" class="terms-actions-btn edit-term" data-id="${escapeHTML(item.id)}" aria-label="Edit ${escapeHTML(item.name || "semester")}">
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
              <span>Edit</span>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function handleSingleActiveStatus(
  requestedStatus,
  currentRecordId = null,
) {
  if (requestedStatus === "Active") {
    let query = supabaseClient
      .from("terms")
      .update({ status: "Inactive" })
      .eq("status", "Active");

    if (currentRecordId) {
      query = query.neq("id", currentRecordId);
    }

    const { error } = await query;
    if (error) throw error;
  }
}

function setupAcademicYearRealtime() {
  supabaseClient
    .channel("public:academic_years")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "academic_years",
      },
      () => {
        populateAcademicYearDropdowns();
      },
    )
    .subscribe(() => {});
}

async function handleAddTerm(event) {
  event.preventDefault();

  const academicYearId = document.getElementById("addAcademicYearSelect").value;
  const name = document.getElementById("addSemesterNameSelect").value;
  const startDate = document.getElementById("addStartDate").value;
  const endDate = document.getElementById("addEndDate").value;

  const rawStatus = document.getElementById("addStatusSelect").value;
  const status =
    rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1).toLowerCase();

  if (!academicYearId || !name || !startDate || !endDate || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const validationError = validateTermDates(
    academicYearId,
    name,
    startDate,
    endDate,
  );
  if (validationError) {
    showToast(validationError, "error");
    return;
  }

  const form = event.target;
  const saveBtn = form.querySelector('button[type="submit"]');

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    await handleSingleActiveStatus(status);

    const { error } = await supabaseClient
      .from("terms")
      .insert([
        {
          academic_year_id: academicYearId,
          name,
          start_date: startDate,
          end_date: endDate,
          status,
        },
      ])
      .select();

    if (error) throw error;

    showToast("Semester added successfully!", "success");
    closeModal("termModal");
    form.reset();
    await loadTerms();
  } catch (err) {
    console.error("Semester creation failed:", err);
    showToast(semesterErrorMessage(err, "create"), "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Semester";
    }
  }
}

async function openEditModal(id) {
  selectedTermId = id;
  const item = terms.find((t) => t.id === id);
  if (!item) return;

  const editSelect = document.getElementById("editAcademicYearSelect");
  const nameSelect = document.getElementById("editSemesterNameSelect");

  if (editSelect) {
    const yearLabel = item.academic_years?.year_label || "N/A";
    editSelect.innerHTML = `<option value="${escapeHTML(item.academic_year_id)}">${escapeHTML(yearLabel)}</option>`;
    editSelect.value = item.academic_year_id || "";
    editSelect.disabled = true;
  }

  if (nameSelect) {
    nameSelect.value = item.name || "";
    nameSelect.disabled = true;
  }

  document.getElementById("editStartDate").value = item.start_date || "";
  document.getElementById("editEndDate").value = item.end_date || "";
  document.getElementById("editStatusSelect").value = item.status || "Inactive";

  originalTermData = {
    academic_year_id: item.academic_year_id,
    name: item.name,
    start_date: item.start_date,
    end_date: item.end_date,
    status: item.status,
  };

  openModal("editTermModal");
}

async function handleEditTerm(event) {
  event.preventDefault();

  const academicYearId = document.getElementById(
    "editAcademicYearSelect",
  ).value;
  const name = document.getElementById("editSemesterNameSelect").value;
  const startDate = document.getElementById("editStartDate").value;
  const endDate = document.getElementById("editEndDate").value;
  const status = document.getElementById("editStatusSelect").value;

  const hasChanges =
    academicYearId !== originalTermData?.academic_year_id ||
    name !== originalTermData?.name ||
    startDate !== originalTermData?.start_date ||
    endDate !== originalTermData?.end_date ||
    status !== originalTermData?.status;

  if (!hasChanges) {
    showToast("No changes detected.", "info");
    return;
  }

  if (!startDate || !endDate || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const validationError = validateTermDates(
    academicYearId,
    name,
    startDate,
    endDate,
    selectedTermId,
  );
  if (validationError) {
    showToast(validationError, "error");
    return;
  }

  const form = event.target;
  const updateBtn = form.querySelector('button[type="submit"]');

  try {
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.textContent = "Updating...";
    }

    await handleSingleActiveStatus(status, selectedTermId);

    const { data, error } = await supabaseClient
      .from("terms")
      .update({
        start_date: startDate,
        end_date: endDate,
        status,
      })
      .eq("id", selectedTermId)
      .select();

    if (error) throw error;

    if (!data || data.length === 0) {
      const noRowsError = new Error("Semester update returned no rows.");
      noRowsError.code = "42501";
      throw noRowsError;
    }

    showToast("Semester updated successfully!", "success");
    closeModal("editTermModal");
    await loadTerms();
  } catch (err) {
    console.error("Semester update failed:", err);
    showToast(semesterErrorMessage(err, "update"), "error");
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

  if (modalId === "editTermModal") {
    originalTermData = {};
    selectedTermId = null;
  }
}

function bindSemesterFilterControls() {
  const searchInput = document.getElementById("semSearchInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderTermsTable);
  }

  const yearFilter = document.getElementById("semYearFilter");
  if (yearFilter && !yearFilter.dataset.bound) {
    yearFilter.dataset.bound = "true";
    yearFilter.addEventListener("change", renderTermsTable);
  }

  const statusFilter = document.getElementById("semStatusFilter");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", renderTermsTable);
  }

  const resetBtn = document.getElementById("semResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (yearFilter) yearFilter.value = "all";
      if (statusFilter) statusFilter.value = "all";
      renderTermsTable();
      searchInput?.focus();
    });
  }
}

function setupModalListeners() {
  if (!window.__semesterEditClickBound) {
    window.__semesterEditClickBound = true;
    document.addEventListener("click", (event) => {
      const button = event.target.closest(".edit-term[data-id]");
      if (button) openEditModal(button.dataset.id);
    });
  }

  if (!window.__semesterBackdropBound) {
    window.__semesterBackdropBound = true;
    window.addEventListener("click", (event) => {
      const termModal = document.getElementById("termModal");
      const editTermModal = document.getElementById("editTermModal");
      [termModal, editTermModal].forEach((modal) => {
        if (modal && modal.style.display === "flex" && event.target === modal) {
          closeModal(modal.id);
        }
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const editTermModal = document.getElementById("editTermModal");
      const termModal = document.getElementById("termModal");
      if (editTermModal?.style.display === "flex") {
        closeModal("editTermModal");
      } else if (termModal?.style.display === "flex") {
        closeModal("termModal");
      }
    });
  }

  const addTermBtn = document.getElementById("addTerm");
  if (addTermBtn && !addTermBtn.dataset.bound) {
    addTermBtn.dataset.bound = "true";
    addTermBtn.addEventListener("click", () => openModal("termModal"));
  }

  const closeTermBtn = document.getElementById("closeTermModal");
  if (closeTermBtn && !closeTermBtn.dataset.bound) {
    closeTermBtn.dataset.bound = "true";
    closeTermBtn.addEventListener("click", () => closeModal("termModal"));
  }

  const cancelTermBtn = document.getElementById("cancelTermModal");
  if (cancelTermBtn && !cancelTermBtn.dataset.bound) {
    cancelTermBtn.dataset.bound = "true";
    cancelTermBtn.addEventListener("click", () => closeModal("termModal"));
  }

  const termForm = document.getElementById("termForm");
  if (termForm && !termForm.dataset.bound) {
    termForm.dataset.bound = "true";
    termForm.addEventListener("submit", handleAddTerm);
  }

  const closeEditBtn = document.getElementById("closeEditTermModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", () => closeModal("editTermModal"));
  }

  const cancelEditBtn = document.getElementById("cancelEditTermModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", () => closeModal("editTermModal"));
  }

  const editTermForm = document.getElementById("editTermForm");
  if (editTermForm && !editTermForm.dataset.bound) {
    editTermForm.dataset.bound = "true";
    editTermForm.addEventListener("submit", handleEditTerm);
  }
}

async function populateAcademicYearDropdowns() {
  const addSelect = document.getElementById("addAcademicYearSelect");
  const editSelect = document.getElementById("editAcademicYearSelect");
  const editTermModal = document.getElementById("editTermModal");

  try {
    const { data, error } = await supabaseClient
      .from("academic_years")
      .select("id, year_label, status")
      .order("year_label", { ascending: false });

    if (error) throw error;
    academicYearOptions = data || [];
    populateYearFilterOptions();

    if (!data || data.length === 0) {
      const emptyOption = `<option value="">No Academic Years Available</option>`;
      if (addSelect) addSelect.innerHTML = emptyOption;
      if (editSelect && editTermModal?.style.display !== "flex") {
        editSelect.innerHTML = emptyOption;
      }
      return;
    }

    if (addSelect) {
      const activeYears = data.filter((item) => item.status === "Active");
      addSelect.innerHTML = activeYears.length
        ? activeYears
            .map(
              (item) =>
                `<option value="${escapeHTML(item.id)}">${escapeHTML(item.year_label || "")}</option>`,
            )
            .join("")
        : `<option value="">No Active Academic Years Available</option>`;
    }

    if (editSelect && editTermModal?.style.display !== "flex") {
      editSelect.innerHTML = data
        .map(
          (item) =>
            `<option value="${escapeHTML(item.id)}">${escapeHTML(item.year_label || "")}</option>`,
        )
        .join("");
    }
  } catch (error) {
    console.error("Academic year dropdown load failed:", error);
    const message = semesterErrorMessage(error, "load");
    if (addSelect) {
      addSelect.innerHTML = `<option value="">Academic years unavailable</option>`;
    }
    if (editSelect && editTermModal?.style.display !== "flex") {
      editSelect.innerHTML = `<option value="">Academic years unavailable</option>`;
    }
    showToast(message, "error");
  }
}

async function refreshSemestersPage() {
  await Promise.all([populateAcademicYearDropdowns(), loadTerms()]);
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindSemesterFilterControls();
    setupModalListeners();
    refreshSemestersPage();
    setupAcademicYearRealtime();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshSemestersBtn", refreshSemestersPage);
    }
  });
}
