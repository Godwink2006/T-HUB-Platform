let currentAssessments = [];
let currentCategories = [];
let currentAcademicYears = [];
let activeAcademicYearId = "";

function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTime(isoString) {
  if (!isoString) return "N/A";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateOnly(value) {
  return value ? escapeHTML(String(value).slice(0, 10)) : "—";
}

function normalizeStatusLabel(status) {
  const raw = String(status || "").trim().toLowerCase();
  if (raw === "inactive") return "Inactive";
  return "Active";
}

function getAssessmentScheduleState(assessment = {}, referenceDateStr = "") {
  const status = String(assessment?.status || "").trim().toLowerCase();
  if (status !== "active") {
    return { label: "Inactive Period", tone: "" };
  }

  const start = assessment?.start_date ? String(assessment.start_date).slice(0, 10) : "";
  const end = assessment?.end_date ? String(assessment.end_date).slice(0, 10) : "";
  if (!start || !end) {
    return { label: "No Entry Window", tone: "" };
  }

  const today = referenceDateStr
    ? String(referenceDateStr).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  if (today < start) {
    return { label: "Upcoming", tone: "is-upcoming" };
  }
  if (today > end) {
    return { label: "Window Ended", tone: "is-ended" };
  }
  return { label: "Open Today", tone: "is-open" };
}

function filterAssessmentRecords(periods = [], categories = [], criteria = {}) {
  const periodList = Array.isArray(periods) ? periods : [];
  const categoryList = Array.isArray(categories) ? categories : [];
  const search = String(criteria.searchTerm || "").trim().toLowerCase();
  const yearId = String(criteria.yearId || "").trim();
  const status = String(criteria.status || "").trim().toLowerCase();

  const filteredPeriods = periodList.filter((item) => {
    if (yearId && String(item?.academic_year_id || "") !== yearId) {
      return false;
    }
    const itemStatus = String(item?.status || "Active").trim().toLowerCase();
    if (status && itemStatus !== status) {
      return false;
    }
    if (search) {
      const hay = [
        item?.name,
        item?.academic_year_label,
        item?.description,
        item?.start_date,
        item?.end_date,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const filteredCategories = categoryList.filter((item) => {
    const itemStatus = String(item?.status || "Active").trim().toLowerCase();
    if (status && itemStatus !== status) {
      return false;
    }
    if (search) {
      const hay = [item?.name, item?.description, String(item?.marks ?? "")]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  return {
    periods: filteredPeriods,
    categories: filteredCategories,
  };
}

function summarizeAssessmentConfig(periods = [], categories = []) {
  const periodRows = Array.isArray(periods) ? periods : [];
  const categoryRows = Array.isArray(categories) ? categories : [];

  const activePeriod =
    periodRows.find((p) => String(p?.status || "").trim().toLowerCase() === "active") || null;
  const activePeriodsCount = periodRows.filter(
    (p) => String(p?.status || "").trim().toLowerCase() === "active",
  ).length;
  const yearSet = new Set(
    periodRows.map((p) => String(p?.academic_year_id || "").trim()).filter(Boolean),
  );

  let activeCategoriesCount = 0;
  let activeMarksTotal = 0;

  categoryRows.forEach((cat) => {
    const isActive = String(cat?.status || "").trim().toLowerCase() === "active";
    if (isActive) {
      activeCategoriesCount += 1;
      const marks = Number(cat?.marks);
      if (Number.isFinite(marks)) {
        activeMarksTotal += marks;
      }
    }
  });

  return {
    totalPeriods: periodRows.length,
    activePeriodsCount,
    inactivePeriodsCount: Math.max(periodRows.length - activePeriodsCount, 0),
    distinctYearsCount: yearSet.size,
    activePeriod,
    totalCategories: categoryRows.length,
    activeCategoriesCount,
    inactiveCategoriesCount: Math.max(categoryRows.length - activeCategoriesCount, 0),
    activeMarksTotal,
  };
}

function getAssessmentErrorMessage(error, action, entity) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();
  const itemName = entity === "category" ? "category" : "assessment";
  const pluralName = entity === "category" ? "categories" : "assessments";

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive. You can view existing information, but you cannot make changes until the school is reactivated.";
  }

  if (
    code === "23514" &&
    entity === "category" &&
    /assessment category is already used by grades/.test(diagnostic)
  ) {
    return "This assessment category already has grades and cannot be edited. Create a new category for future grades.";
  }

  if (
    code === "23514" &&
    /assessment is already in use|assessment.*already used|only start_date, end_date, and status|name cannot be changed/.test(diagnostic)
  ) {
    return "This assessment is already used by attendance or grades. Only its start date, end date, and status can be changed.";
  }

  if (code === "23505") {
    if (
      entity === "category" &&
      diagnostic.includes("unique_school_assessment_category_name")
    ) {
      return "An active category with this name already exists. Make the existing category inactive first, then try again.";
    }
    if (diagnostic.includes("unique_active_assessment_per_school")) {
      return "Only one assessment can be active per school. Deactivate the current active assessment first.";
    }
    if (
      diagnostic.includes("unique_school_year_assessment_name") ||
      diagnostic.includes("unique_school_assessment_name")
    ) {
      return "An assessment with this name already exists for this school and academic year.";
    }
    return `A ${itemName} with these details already exists.`;
  }

  if (code === "23503" && /academic_year/.test(diagnostic)) {
    return "The selected academic year is no longer available. Refresh the page and choose an academic year again.";
  }

  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|not allowed/.test(diagnostic)
  ) {
    if (action === "load") {
      return `You do not have permission to view ${pluralName} for this school.`;
    }
    const verb = action === "create" ? "create" : "update";
    return `Could not ${verb} the ${itemName}. This school may be inactive, or your account may not have permission.`;
  }

  if (
    status === 401 ||
    code === "PGRST301" ||
    /invalid jwt|session.*expired|refresh token/.test(diagnostic)
  ) {
    return "Your session has expired. Sign in again and retry.";
  }

  if (/failed to fetch|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect to load ${pluralName}. Check your internet connection and try again.`;
  }

  if (code === "PGRST116") {
    return action === "update"
      ? `This ${itemName} is no longer available to update. Refresh the page and try again.`
      : `Could not load ${pluralName}. Refresh the page and try again.`;
  }

  if (code === "23503" || code === "23514" || code === "22P02") {
    return `Some ${itemName} information is invalid or linked to another record. Review the details and try again.`;
  }

  return action === "load"
    ? `Could not load ${pluralName}. Please try again.`
    : `Could not ${action} the ${itemName}. Please try again.`;
}

function showAssessmentError(error, action, entity) {
  console.error(`Assessment page ${action} ${entity} error:`, error);
  const message = getAssessmentErrorMessage(error, action, entity);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function lockScrollSafe() {
  if (typeof window !== "undefined" && typeof window.lockBodyScroll === "function") {
    window.lockBodyScroll();
  } else if (typeof document !== "undefined") {
    document.body.style.overflow = "hidden";
  }
}

function unlockScrollSafe() {
  if (typeof window !== "undefined" && typeof window.unLockBodyScroll === "function") {
    window.unLockBodyScroll();
  } else if (typeof document !== "undefined") {
    document.body.style.overflow = "";
  }
}

function getAssessmentFilterState() {
  return {
    searchTerm: document.getElementById("searchAssessmentInput")?.value || "",
    yearId: document.getElementById("filterAssessmentYearSelect")?.value || "",
    status: document.getElementById("filterAssessmentStatusSelect")?.value || "",
  };
}

function updateAssessmentsDashboardUI(filteredPeriods, filteredCategories) {
  const summary = summarizeAssessmentConfig(currentAssessments, currentCategories);
  const criteria = getAssessmentFilterState();
  const hasFilter = Boolean(criteria.searchTerm.trim() || criteria.yearId || criteria.status);

  const periodsEl = document.getElementById("asmKpiPeriods");
  const periodsSubEl = document.getElementById("asmKpiPeriodsSub");
  const activeCardEl = document.getElementById("asmKpiActiveCard");
  const activePeriodEl = document.getElementById("asmKpiActivePeriod");
  const activeWindowEl = document.getElementById("asmKpiActiveWindow");
  const catEl = document.getElementById("asmKpiCategories");
  const catSubEl = document.getElementById("asmKpiCategoriesSub");
  const weightEl = document.getElementById("asmKpiWeight");
  const weightSubEl = document.getElementById("asmKpiWeightSub");

  const activeChipEl = document.getElementById("asmActivePeriodChip");
  const categoriesChipEl = document.getElementById("asmCategoriesChip");
  const resetBtn = document.getElementById("asmResetFiltersBtn");
  const shownPill = document.getElementById("asmShownPill");
  const periodsBadge = document.getElementById("asmPeriodsCountBadge");
  const categoriesBadge = document.getElementById("asmCategoriesCountBadge");
  const periodsFooter = document.getElementById("asmPeriodsFooter");
  const periodsFooterText = document.getElementById("asmPeriodsFooterText");
  const categoriesFooter = document.getElementById("asmCategoriesFooter");
  const categoriesFooterText = document.getElementById("asmCategoriesFooterText");

  if (periodsEl) periodsEl.textContent = String(summary.totalPeriods);
  if (periodsSubEl) {
    periodsSubEl.textContent =
      summary.distinctYearsCount === 0
        ? "No academic years linked yet"
        : `Across ${summary.distinctYearsCount} academic year${summary.distinctYearsCount === 1 ? "" : "s"}`;
  }

  if (activeCardEl) activeCardEl.classList.toggle("is-live", Boolean(summary.activePeriod));
  if (activePeriodEl) {
    activePeriodEl.textContent = summary.activePeriod ? summary.activePeriod.name : "None";
  }
  if (activeWindowEl) {
    if (summary.activePeriod) {
      const start = summary.activePeriod.start_date
        ? String(summary.activePeriod.start_date).slice(0, 10)
        : "—";
      const end = summary.activePeriod.end_date
        ? String(summary.activePeriod.end_date).slice(0, 10)
        : "—";
      activeWindowEl.textContent = `${start} to ${end} · Max ${summary.activePeriod.maximum_marks ?? "-"}`;
    } else {
      activeWindowEl.textContent = "Activate a period to enable entry";
    }
  }

  if (catEl) catEl.textContent = String(summary.activeCategoriesCount);
  if (catSubEl) {
    catSubEl.textContent = `${summary.inactiveCategoriesCount} inactive categor${summary.inactiveCategoriesCount === 1 ? "y" : "ies"}`;
  }

  if (weightEl) weightEl.textContent = String(summary.activeMarksTotal);
  if (weightSubEl) {
    weightSubEl.textContent = `${summary.activeCategoriesCount} active categor${summary.activeCategoriesCount === 1 ? "y" : "ies"} combined`;
  }

  if (activeChipEl) {
    activeChipEl.classList.toggle("is-empty", !summary.activePeriod);
    activeChipEl.innerHTML = summary.activePeriod
      ? `<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Active: ${escapeHTML(summary.activePeriod.name)}`
      : `<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> No Active Period`;
  }
  if (categoriesChipEl) {
    categoriesChipEl.textContent = `${summary.activeCategoriesCount} Active Categories`;
  }

  if (resetBtn) resetBtn.hidden = !hasFilter;
  if (shownPill) {
    shownPill.hidden = !hasFilter;
    if (hasFilter) {
      shownPill.textContent = `${filteredPeriods.length} period${filteredPeriods.length === 1 ? "" : "s"} · ${filteredCategories.length} categor${filteredCategories.length === 1 ? "y" : "ies"}`;
    }
  }

  if (periodsBadge) {
    periodsBadge.textContent = `${filteredPeriods.length} period${filteredPeriods.length === 1 ? "" : "s"}`;
  }
  if (categoriesBadge) {
    categoriesBadge.textContent = `${filteredCategories.length} categor${filteredCategories.length === 1 ? "y" : "ies"}`;
  }

  if (periodsFooter) periodsFooter.hidden = currentAssessments.length === 0;
  if (periodsFooterText && currentAssessments.length > 0) {
    periodsFooterText.textContent = hasFilter
      ? `Showing ${filteredPeriods.length} of ${summary.totalPeriods} assessment period${summary.totalPeriods === 1 ? "" : "s"}`
      : `Showing all ${summary.totalPeriods} assessment period${summary.totalPeriods === 1 ? "" : "s"}`;
  }

  if (categoriesFooter) categoriesFooter.hidden = currentCategories.length === 0;
  if (categoriesFooterText && currentCategories.length > 0) {
    categoriesFooterText.textContent = hasFilter
      ? `Showing ${filteredCategories.length} of ${summary.totalCategories} categories (active total weight: ${summary.activeMarksTotal})`
      : `Showing all ${summary.totalCategories} categories (active total weight: ${summary.activeMarksTotal})`;
  }
}

function populateAcademicYearSelect(select, selectedYearId = "") {
  if (!select) return;
  select.replaceChildren(new Option("Select Academic Year", "", true, true));
  select.options[0].disabled = true;

  currentAcademicYears.forEach((year) => {
    select.add(new Option(year.year_label, year.id));
  });

  if (selectedYearId) select.value = String(selectedYearId);
}

function populateYearFilterSelect() {
  const filterSelect = document.getElementById("filterAssessmentYearSelect");
  if (!filterSelect) return;
  const previous = filterSelect.value;
  filterSelect.replaceChildren(new Option("All Academic Years", ""));
  currentAcademicYears.forEach((year) => {
    filterSelect.add(new Option(year.year_label, year.id));
  });
  if (previous && Array.from(filterSelect.options).some((opt) => opt.value === previous)) {
    filterSelect.value = previous;
  }
}

async function loadAcademicYears() {
  const { data, error } = await supabaseClient
    .from("academic_years")
    .select("id, year_label, status")
    .order("year_label", { ascending: false });

  if (error) {
    showAssessmentError(error, "load", "assessment");
    return false;
  }

  currentAcademicYears = data || [];
  activeAcademicYearId =
    currentAcademicYears.find(
      (year) => String(year.status || "").toLowerCase() === "active",
    )?.id || "";

  populateAcademicYearSelect(
    document.getElementById("assessmentAcademicYearInput"),
    activeAcademicYearId,
  );
  populateAcademicYearSelect(
    document.getElementById("editAssessmentAcademicYearInput"),
  );
  populateYearFilterSelect();

  return true;
}

function renderFilteredAssessmentsAndCategories() {
  const criteria = getAssessmentFilterState();
  const { periods, categories } = filterAssessmentRecords(
    currentAssessments,
    currentCategories,
    criteria,
  );
  updateAssessmentsDashboardUI(periods, categories);
  renderAssessmentTable(periods);
  renderCategoryTable(categories);
}

async function loadAssessments() {
  const tableBody = document.getElementById("assessmentsTableBody");
  if (!tableBody) return;

  try {
    if (!window.supabaseClient) {
      const message = showAssessmentError(
        new Error("Supabase client is not initialized."),
        "load",
        "assessment",
      );
      tableBody.innerHTML = `<tr><td colspan="10"><div class="asm-empty-state is-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load assessments</strong><span>${escapeHTML(message)}</span></div></td></tr>`;
      return;
    }

    tableBody.innerHTML = `
      <tr>
        <td colspan="10">
          <div class="asm-empty-state">
            <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
            <strong>Loading assessment periods...</strong>
            <span>Fetching grading windows and maximum mark settings.</span>
          </div>
        </td>
      </tr>
    `;

    const { data, error } = await supabaseClient
      .from("assessments")
      .select("*")
      .order("start_date", { ascending: true, nullsFirst: false })
      .order("name", { ascending: true });

    if (error) {
      const message = showAssessmentError(error, "load", "assessment");
      tableBody.innerHTML = `
        <tr>
          <td colspan="10">
            <div class="asm-empty-state is-error">
              <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
              <strong>Could not load assessments</strong>
              <span>${escapeHTML(message)}</span>
              <button type="button" class="asm-retry-btn" data-action="retry-load-assessments">
                <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry
              </button>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    currentAssessments = data || [];
    const yearsById = new Map(
      currentAcademicYears.map((year) => [String(year.id), year.year_label]),
    );
    currentAssessments.forEach((item) => {
      item.academic_year_label =
        yearsById.get(String(item.academic_year_id)) || "—";
    });
    renderFilteredAssessmentsAndCategories();
  } catch (err) {
    const message = showAssessmentError(err, "load", "assessment");
    tableBody.innerHTML = `
      <tr>
        <td colspan="10">
          <div class="asm-empty-state is-error">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            <strong>Could not load assessments</strong>
            <span>${escapeHTML(message)}</span>
            <button type="button" class="asm-retry-btn" data-action="retry-load-assessments">
              <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry
            </button>
          </div>
        </td>
      </tr>
    `;
  }
}

function renderAssessmentTable(assessments) {
  const tableBody = document.getElementById("assessmentsTableBody");
  if (!tableBody) return;

  if (!Array.isArray(assessments) || assessments.length === 0) {
    const criteria = getAssessmentFilterState();
    const hasFilter = Boolean(criteria.searchTerm.trim() || criteria.yearId || criteria.status);
    tableBody.innerHTML = `
      <tr>
        <td colspan="10">
          <div class="asm-empty-state">
            <i class="fa-solid ${hasFilter ? "fa-filter-circle-xmark" : "fa-calendar-xmark"}" aria-hidden="true"></i>
            <strong>${hasFilter ? "No matching assessment periods found" : "No assessment periods configured yet"}</strong>
            <span>${hasFilter ? "Try adjusting your filters or resetting search." : 'Click "+ Add Assessment" above to add grading periods.'}</span>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = assessments
    .map((item) => {
      const isInactive = String(item?.status || "").trim().toLowerCase() === "inactive";
      const statusClass = isInactive
        ? "assessment-status-inactive"
        : "assessment-status-active";
      const statusLabel = isInactive ? "Inactive" : "Active";
      const scheduleState = getAssessmentScheduleState(item);

      return `
        <tr data-id="${escapeHTML(item.id)}">
          <td>
            <div class="asm-name-cell">
              <span class="asm-name-icon" aria-hidden="true">
                <i class="fa-solid fa-calendar-check"></i>
              </span>
              <div class="asm-name-copy">
                <strong>${escapeHTML(item.name || "-")}</strong>
                <span class="asm-window-pill ${escapeHTML(scheduleState.tone)}">${escapeHTML(scheduleState.label)}</span>
              </div>
            </div>
          </td>
          <td><span class="asm-year-pill">${escapeHTML(item.academic_year_label || "—")}</span></td>
          <td>${formatDateOnly(item.start_date)}</td>
          <td>${formatDateOnly(item.end_date)}</td>
          <td>${escapeHTML(item.description || "—")}</td>
          <td><span class="asm-marks-pill">${escapeHTML(item.maximum_marks ?? "-")} pts</span></td>
          <td>
            <span class="assessment-status ${statusClass}">
              <span class="asm-status-dot" aria-hidden="true"></span>
              ${statusLabel}
            </span>
          </td>
          <td>${formatDateTime(item.created_at)}</td>
          <td>${formatDateTime(item.updated_at)}</td>
          <td>
            <div class="asm-actions">
              <button
                type="button"
                class="assessment-action-btn assessment-edit-btn edit-assessment"
                data-id="${escapeHTML(item.id)}"
                title="Edit Assessment"
                aria-label="Edit ${escapeHTML(item.name || "Assessment")}"
              >
                <i class="fa-solid fa-pen" aria-hidden="true"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function openAssessmentModal() {
  const modal = document.getElementById("assessmentModal");
  if (!modal) return;

  if (currentAcademicYears.length === 0) await loadAcademicYears();
  document.getElementById("assessmentForm")?.reset();
  populateAcademicYearSelect(
    document.getElementById("assessmentAcademicYearInput"),
    activeAcademicYearId,
  );

  modal.classList.add("active");
  lockScrollSafe();
}

function closeAssessmentModal() {
  const modal = document.getElementById("assessmentModal");
  if (!modal) return;

  const form = modal.querySelector("form");
  if (form) form.reset();

  modal.classList.remove("active");
  unlockScrollSafe();
}

function openEditAssessmentModal(id) {
  const modal = document.getElementById("editAssessmentModal");
  const form = document.getElementById("editAssessmentForm");

  if (!modal || !form || !id) return;

  const assessment = currentAssessments.find(
    (item) => String(item.id) === String(id),
  );
  if (!assessment) return;

  const normalizedStatus = normalizeStatusLabel(assessment.status);

  document.getElementById("editAssessmentId").value = assessment.id;
  document.getElementById("editAssessmentNameInput").value =
    assessment.name || "";
  document.getElementById("editAssessmentDescriptionInput").value =
    assessment.description || "";
  document.getElementById("editAssessmentMarksInput").value =
    assessment.maximum_marks;
  document.getElementById("editAssessmentStatusInput").value = normalizedStatus;
  populateAcademicYearSelect(
    document.getElementById("editAssessmentAcademicYearInput"),
    assessment.academic_year_id,
  );
  document.getElementById("editAssessmentStartDateInput").value =
    assessment.start_date || "";
  document.getElementById("editAssessmentEndDateInput").value =
    assessment.end_date || "";

  form.dataset.origDescription = assessment.description || "";
  form.dataset.origMarks = assessment.maximum_marks;
  form.dataset.origStatus = normalizedStatus;
  form.dataset.origAcademicYearId = assessment.academic_year_id || "";
  form.dataset.origStartDate = assessment.start_date || "";
  form.dataset.origEndDate = assessment.end_date || "";

  modal.dataset.id = id;
  modal.classList.add("active");
  lockScrollSafe();
}

function closeEditAssessmentModal() {
  const modal = document.getElementById("editAssessmentModal");
  if (!modal) return;

  const form = document.getElementById("editAssessmentForm");
  if (form) {
    form.reset();
    delete form.dataset.origDescription;
    delete form.dataset.origMarks;
    delete form.dataset.origStatus;
    delete form.dataset.origAcademicYearId;
    delete form.dataset.origStartDate;
    delete form.dataset.origEndDate;
  }

  modal.classList.remove("active");
  unlockScrollSafe();
}

async function loadCategories() {
  const tableBody = document.getElementById("categoriesTableBody");
  if (!tableBody) return;

  try {
    if (!window.supabaseClient) {
      const message = showAssessmentError(
        new Error("Supabase client is not initialized."),
        "load",
        "category",
      );
      tableBody.innerHTML = `<tr><td colspan="7"><div class="asm-empty-state is-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load categories</strong><span>${escapeHTML(message)}</span></div></td></tr>`;
      return;
    }

    tableBody.innerHTML = `
      <tr>
        <td colspan="7">
          <div class="asm-empty-state">
            <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
            <strong>Loading assessment categories...</strong>
            <span>Fetching grading category definitions and mark weights.</span>
          </div>
        </td>
      </tr>
    `;

    const { data, error } = await supabaseClient
      .from("assessment_categories")
      .select("*")
      .order("created_at", { ascending: true });

    if (error) {
      const message = showAssessmentError(error, "load", "category");
      tableBody.innerHTML = `
        <tr>
          <td colspan="7">
            <div class="asm-empty-state is-error">
              <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
              <strong>Could not load categories</strong>
              <span>${escapeHTML(message)}</span>
              <button type="button" class="asm-retry-btn" data-action="retry-load-categories">
                <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry
              </button>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    currentCategories = data || [];
    renderFilteredAssessmentsAndCategories();
  } catch (err) {
    const message = showAssessmentError(err, "load", "category");
    tableBody.innerHTML = `
      <tr>
        <td colspan="7">
          <div class="asm-empty-state is-error">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            <strong>Could not load categories</strong>
            <span>${escapeHTML(message)}</span>
            <button type="button" class="asm-retry-btn" data-action="retry-load-categories">
              <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry
            </button>
          </div>
        </td>
      </tr>
    `;
  }
}

function renderCategoryTable(categories) {
  const tableBody = document.getElementById("categoriesTableBody");
  if (!tableBody) return;

  if (!Array.isArray(categories) || categories.length === 0) {
    const criteria = getAssessmentFilterState();
    const hasFilter = Boolean(criteria.searchTerm.trim() || criteria.status);
    tableBody.innerHTML = `
      <tr>
        <td colspan="7">
          <div class="asm-empty-state">
            <i class="fa-solid ${hasFilter ? "fa-filter-circle-xmark" : "fa-tags"}" aria-hidden="true"></i>
            <strong>${hasFilter ? "No matching assessment categories found" : "No assessment categories configured yet"}</strong>
            <span>${hasFilter ? "Try adjusting your search or status filter." : 'Click "+ Add Category" above to add Quiz, Homework, Test, or Exam types.'}</span>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = categories
    .map((item) => {
      const isInactive = String(item?.status || "").trim().toLowerCase() === "inactive";
      const statusClass = isInactive
        ? "assessment-status-inactive"
        : "assessment-status-active";
      const statusLabel = isInactive ? "Inactive" : "Active";

      return `
        <tr data-id="${escapeHTML(item.id)}">
          <td>
            <div class="asm-name-cell">
              <span class="asm-name-icon is-category" aria-hidden="true">
                <i class="fa-solid fa-tag"></i>
              </span>
              <strong>${escapeHTML(item.name || "Category")}</strong>
            </div>
          </td>
          <td>${escapeHTML(item.description) || "—"}</td>
          <td><span class="asm-marks-pill">${escapeHTML(item.marks ?? "-")} pts</span></td>
          <td>
            <span class="assessment-status ${statusClass}">
              <span class="asm-status-dot" aria-hidden="true"></span>
              ${statusLabel}
            </span>
          </td>
          <td>${formatDateTime(item.created_at)}</td>
          <td>${formatDateTime(item.updated_at)}</td>
          <td>
            <div class="asm-actions">
              <button
                type="button"
                class="assessment-action-btn assessment-edit-btn edit-category"
                data-id="${escapeHTML(item.id)}"
                title="Edit Category"
                aria-label="Edit ${escapeHTML(item.name || "Category")}"
              >
                <i class="fa-solid fa-pen" aria-hidden="true"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function openCategoryModal() {
  const modal = document.getElementById("categoryModal");
  if (!modal) return;

  modal.classList.add("active");
  lockScrollSafe();
}

function closeCategoryModal() {
  const modal = document.getElementById("categoryModal");
  if (!modal) return;

  const form = document.getElementById("categoryForm");
  if (form) form.reset();

  modal.classList.remove("active");
  unlockScrollSafe();
}

function openEditCategoryModal(id) {
  const modal = document.getElementById("editCategoryModal");
  const form = document.getElementById("editCategoryForm");

  if (!modal || !form || !id) return;

  const category = currentCategories.find(
    (item) => String(item.id) === String(id),
  );
  if (!category) return;

  const nameSelect = document.getElementById("editCategoryNameInput");
  if (nameSelect) {
    nameSelect.value = category.name || "";
    nameSelect.style.pointerEvents = "none";
    nameSelect.tabIndex = -1;
  }

  const normalizedStatus = normalizeStatusLabel(category.status);

  document.getElementById("editCategoryId").value = category.id;
  document.getElementById("editCategoryMarksInput").value = category.marks;
  document.getElementById("editCategoryStatusSelect").value = normalizedStatus;
  document.getElementById("editCategoryDescriptionInput").value =
    category.description || "";

  form.dataset.origMarks = category.marks;
  form.dataset.origStatus = normalizedStatus;
  form.dataset.origDescription = category.description || "";

  modal.dataset.id = id;
  modal.classList.add("active");
  lockScrollSafe();
}

function closeEditCategoryModal() {
  const modal = document.getElementById("editCategoryModal");
  if (!modal) return;

  const nameSelect = document.getElementById("editCategoryNameInput");
  if (nameSelect) {
    nameSelect.disabled = false;
    nameSelect.style.pointerEvents = "";
    nameSelect.tabIndex = 0;
  }

  const form = document.getElementById("editCategoryForm");
  if (form) form.reset();

  modal.classList.remove("active");
  unlockScrollSafe();
}

async function refreshAssessmentsPage() {
  await loadAcademicYears();
  await Promise.all([loadAssessments(), loadCategories()]);
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    const notifyUser = (message, type = "error", targetInput = null) => {
      if (typeof showToast === "function") {
        showToast(message, type);
      }
      targetInput?.focus();
    };

    document
      .getElementById("addAssessment")
      ?.addEventListener("click", openAssessmentModal);

    document
      .getElementById("closeAssessmentModal")
      ?.addEventListener("click", closeAssessmentModal);

    document
      .getElementById("cancelAssessmentModal")
      ?.addEventListener("click", closeAssessmentModal);

    document
      .getElementById("closeEditAssessmentModal")
      ?.addEventListener("click", closeEditAssessmentModal);

    document
      .getElementById("cancelEditAssessmentModal")
      ?.addEventListener("click", closeEditAssessmentModal);

    document
      .getElementById("searchAssessmentInput")
      ?.addEventListener("input", renderFilteredAssessmentsAndCategories);

    document
      .getElementById("filterAssessmentYearSelect")
      ?.addEventListener("change", renderFilteredAssessmentsAndCategories);

    document
      .getElementById("filterAssessmentStatusSelect")
      ?.addEventListener("change", renderFilteredAssessmentsAndCategories);

    document
      .getElementById("asmResetFiltersBtn")
      ?.addEventListener("click", () => {
        const searchEl = document.getElementById("searchAssessmentInput");
        const yearEl = document.getElementById("filterAssessmentYearSelect");
        const statusEl = document.getElementById("filterAssessmentStatusSelect");
        if (searchEl) searchEl.value = "";
        if (yearEl) yearEl.value = "";
        if (statusEl) statusEl.value = "";
        renderFilteredAssessmentsAndCategories();
      });

    if (typeof window !== "undefined" && typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshAssessmentsBtn", refreshAssessmentsPage);
    } else {
      document
        .getElementById("refreshAssessmentsBtn")
        ?.addEventListener("click", refreshAssessmentsPage);
    }

    refreshAssessmentsPage();

    const tableBody = document.getElementById("assessmentsTableBody");
    if (tableBody && tableBody.dataset.listenerAttached !== "true") {
      tableBody.dataset.listenerAttached = "true";

      tableBody.addEventListener("click", (e) => {
        if (e.target.closest('[data-action="retry-load-assessments"]')) {
          refreshAssessmentsPage();
          return;
        }
        const editBtn = e.target.closest(".edit-assessment");
        if (editBtn) {
          const id = editBtn.dataset.id;
          if (id) openEditAssessmentModal(id);
        }
      });
    }

    const assessmentForm = document.getElementById("assessmentForm");

    if (assessmentForm && !assessmentForm.dataset.hasListener) {
      assessmentForm.dataset.hasListener = "true";

      assessmentForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const nameInput = document.getElementById("assessmentNameInput");
        const descriptionInput = document.getElementById(
          "assessmentDescriptionInput",
        );
        const marksInput = document.getElementById("assessmentMarksInput");
        const statusInput = document.getElementById("assessmentStatusInput");
        const academicYearInput = document.getElementById(
          "assessmentAcademicYearInput",
        );
        const startDateInput = document.getElementById("assessmentStartDateInput");
        const endDateInput = document.getElementById("assessmentEndDateInput");

        const saveButton =
          event.submitter ||
          document.querySelector('button[form="assessmentForm"][type="submit"]');

        const name = nameInput?.value.trim();
        const description = descriptionInput?.value.trim() || null;
        const rawMarks = marksInput?.value.trim();
        const marks = Number(rawMarks);
        const status = statusInput?.value.trim();
        const academicYearId = academicYearInput?.value;
        const startDate = startDateInput?.value;
        const endDate = endDateInput?.value;

        if (!name)
          return notifyUser("Assessment name is required.", "error", nameInput);
        if (name.length > 100)
          return notifyUser(
            "Assessment name must be 100 characters or less.",
            "error",
            nameInput,
          );
        if (!rawMarks || !Number.isInteger(marks))
          return notifyUser(
            "Maximum marks must be a valid whole number.",
            "error",
            marksInput,
          );
        if (marks <= 0 || marks > 100)
          return notifyUser(
            "Maximum marks must be between 1 and 100.",
            "error",
            marksInput,
          );
        if (!status)
          return notifyUser(
            "Please select an assessment status.",
            "error",
            statusInput,
          );
        if (!academicYearId)
          return notifyUser(
            "Please select an academic year.",
            "error",
            academicYearInput,
          );
        if (!startDate)
          return notifyUser("Start date is required.", "error", startDateInput);
        if (!endDate)
          return notifyUser("End date is required.", "error", endDateInput);
        if (endDate < startDate)
          return notifyUser(
            "End date must be on or after the start date.",
            "error",
            endDateInput,
          );

        const normalizedStatus = normalizeStatusLabel(status);

        try {
          if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Saving...";
          }

          const { error } = await supabaseClient
            .from("assessments")
            .insert([
              {
                name: name,
                academic_year_id: academicYearId,
                start_date: startDate,
                end_date: endDate,
                description: description,
                maximum_marks: marks,
                status: normalizedStatus,
              },
            ])
            .select()
            .single();

          if (error) {
            showAssessmentError(error, "create", "assessment");
            return;
          }

          notifyUser("Assessment created successfully.", "success");
          assessmentForm.reset();
          closeAssessmentModal();
          loadAssessments();
        } catch (error) {
          showAssessmentError(error, "create", "assessment");
        } finally {
          if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = "Save Assessment";
          }
        }
      });
    }

    const editAssessmentForm = document.getElementById("editAssessmentForm");

    if (editAssessmentForm && !editAssessmentForm.dataset.hasListener) {
      editAssessmentForm.dataset.hasListener = "true";

      const nameInput = document.getElementById("editAssessmentNameInput");
      if (nameInput) {
        nameInput.readOnly = true;
        nameInput.classList.add("readonly-input");
      }

      editAssessmentForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const idInput = document.getElementById("editAssessmentId");
        const descriptionInput = document.getElementById(
          "editAssessmentDescriptionInput",
        );
        const marksInput = document.getElementById("editAssessmentMarksInput");
        const statusInput = document.getElementById("editAssessmentStatusInput");
        const academicYearInput = document.getElementById(
          "editAssessmentAcademicYearInput",
        );
        const startDateInput = document.getElementById(
          "editAssessmentStartDateInput",
        );
        const endDateInput = document.getElementById("editAssessmentEndDateInput");

        const saveButton =
          event.submitter ||
          document.querySelector('button[form="editAssessmentForm"][type="submit"]');

        const assessmentId = idInput?.value.trim();
        const rawMarks = marksInput?.value.trim();
        const marks = Number(rawMarks);
        const status = statusInput?.value.trim();
        const academicYearId = academicYearInput?.value;
        const startDate = startDateInput?.value;
        const endDate = endDateInput?.value;

        if (!assessmentId) {
          return notifyUser("Invalid assessment reference ID.", "error");
        }
        if (!rawMarks || !Number.isInteger(marks)) {
          return notifyUser(
            "Maximum marks must be a valid whole number.",
            "error",
            marksInput,
          );
        }
        if (marks <= 0 || marks > 100) {
          return notifyUser(
            "Maximum marks must be between 1 and 100.",
            "error",
            marksInput,
          );
        }
        if (!status) {
          return notifyUser(
            "Please select an assessment status.",
            "error",
            statusInput,
          );
        }
        if (!academicYearId) {
          return notifyUser(
            "Please select an academic year.",
            "error",
            academicYearInput,
          );
        }
        if (!startDate) {
          return notifyUser("Start date is required.", "error", startDateInput);
        }
        if (!endDate) {
          return notifyUser("End date is required.", "error", endDateInput);
        }
        if (endDate < startDate) {
          return notifyUser(
            "End date must be on or after the start date.",
            "error",
            endDateInput,
          );
        }

        const normalizedStatus = normalizeStatusLabel(status);
        const description = descriptionInput?.value.trim() || null;
        const originalDescription =
          editAssessmentForm.dataset.origDescription || null;
        const baselineDesc =
          originalDescription === "" ? null : originalDescription;
        const originalMarks = Number(editAssessmentForm.dataset.origMarks);
        const originalStatus = editAssessmentForm.dataset.origStatus;
        const originalAcademicYearId =
          editAssessmentForm.dataset.origAcademicYearId || "";
        const originalStartDate = editAssessmentForm.dataset.origStartDate || "";
        const originalEndDate = editAssessmentForm.dataset.origEndDate || "";

        const hasChanges =
          description !== baselineDesc ||
          marks !== originalMarks ||
          normalizedStatus !== originalStatus ||
          academicYearId !== originalAcademicYearId ||
          startDate !== originalStartDate ||
          endDate !== originalEndDate;

        if (!hasChanges) {
          notifyUser("No changes detected.", "info");
          return;
        }

        try {
          if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Updating...";
          }

          const { data, error } = await supabaseClient
            .from("assessments")
            .update({
              academic_year_id: academicYearId,
              start_date: startDate,
              end_date: endDate,
              description: description,
              maximum_marks: marks,
              status: normalizedStatus,
            })
            .eq("id", assessmentId)
            .select();

          if (!error && (!data || data.length === 0)) {
            showAssessmentError({ code: "42501" }, "update", "assessment");
            return;
          }

          if (error) {
            showAssessmentError(error, "update", "assessment");
            return;
          }

          notifyUser("Assessment updated successfully.", "success");
          editAssessmentForm.reset();
          closeEditAssessmentModal();
          loadAssessments();
        } catch (error) {
          showAssessmentError(error, "update", "assessment");
        } finally {
          if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = "Update Assessment";
          }
        }
      });
    }

    const allModalIds = [
      "assessmentModal",
      "editAssessmentModal",
      "categoryModal",
      "editCategoryModal",
    ];

    allModalIds.forEach((id) => {
      const modal = document.getElementById(id);
      if (!modal) return;

      modal.addEventListener("click", (event) => {
        if (event.target === modal) {
          modal.classList.remove("active");
          unlockScrollSafe();
        }
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;

      let modalClosed = false;
      allModalIds.forEach((id) => {
        const modal = document.getElementById(id);
        if (modal && modal.classList.contains("active")) {
          modal.classList.remove("active");
          modalClosed = true;
        }
      });

      if (modalClosed) {
        unlockScrollSafe();
      }
    });

    document
      .getElementById("addCategoryBtn")
      ?.addEventListener("click", openCategoryModal);

    document
      .getElementById("closeCategoryModal")
      ?.addEventListener("click", closeCategoryModal);

    document
      .getElementById("cancelCategoryModal")
      ?.addEventListener("click", closeCategoryModal);

    const categoryForm = document.getElementById("categoryForm");

    if (categoryForm && !categoryForm.dataset.hasListener) {
      categoryForm.dataset.hasListener = "true";

      categoryForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const nameInput = document.getElementById("categoryNameInput");
        const marksInput = document.getElementById("categoryMarksInput");
        const statusSelect = document.getElementById("categoryStatusSelect");
        const descriptionInput = document.getElementById(
          "categoryDescriptionsInput",
        );

        const saveButton =
          event.submitter ||
          document.querySelector('button[form="categoryForm"][type="submit"]');

        const name = nameInput?.value.trim();
        const rawMarks = marksInput?.value.trim();
        const marks = Number(rawMarks);
        const status = statusSelect?.value.trim();
        const description = descriptionInput?.value.trim() || null;

        if (!name) {
          return notifyUser("Category name is required.", "error", nameInput);
        }
        if (name.length > 100) {
          return notifyUser(
            "Category name must be 100 characters or less.",
            "error",
            nameInput,
          );
        }
        if (!rawMarks || !Number.isInteger(marks)) {
          return notifyUser(
            "Marks must be a valid whole number.",
            "error",
            marksInput,
          );
        }
        if (marks <= 0 || marks > 100) {
          return notifyUser(
            "Marks must be between 1 and 100.",
            "error",
            marksInput,
          );
        }
        if (!status) {
          return notifyUser("Please select a status.", "error", statusSelect);
        }

        const normalizedStatus = normalizeStatusLabel(status);

        try {
          if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Saving...";
          }

          const { error } = await supabaseClient
            .from("assessment_categories")
            .insert([
              {
                name: name,
                marks: marks,
                status: normalizedStatus,
                description: description,
              },
            ])
            .select()
            .single();

          if (error) {
            showAssessmentError(error, "create", "category");
            return;
          }

          notifyUser("Category created successfully.", "success");
          categoryForm.reset();
          closeCategoryModal();
          loadCategories();
        } catch (err) {
          showAssessmentError(err, "create", "category");
        } finally {
          if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = "Save Category";
          }
        }
      });
    }

    const categoriesTableBody = document.getElementById("categoriesTableBody");
    if (categoriesTableBody && !categoriesTableBody.dataset.hasListener) {
      categoriesTableBody.dataset.hasListener = "true";

      categoriesTableBody.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="retry-load-categories"]')) {
          loadCategories();
          return;
        }
        const editBtn = event.target.closest(".edit-category");
        if (editBtn) {
          openEditCategoryModal(editBtn.dataset.id);
        }
      });
    }

    const editCategoryForm = document.getElementById("editCategoryForm");
    if (editCategoryForm && !editCategoryForm.dataset.hasListener) {
      editCategoryForm.dataset.hasListener = "true";

      editCategoryForm.addEventListener("submit", async function (event) {
        event.preventDefault();

        const idInput = document.getElementById("editCategoryId");
        const marksInput = document.getElementById("editCategoryMarksInput");
        const statusSelect = document.getElementById("editCategoryStatusSelect");
        const descriptionInput = document.getElementById(
          "editCategoryDescriptionInput",
        );

        const saveButton =
          event.submitter ||
          document.querySelector('button[form="editCategoryForm"][type="submit"]');

        const categoryId = idInput?.value.trim();
        const rawMarks = marksInput?.value.trim();
        const marks = Number(rawMarks);
        const status = statusSelect?.value.trim();
        const description = descriptionInput?.value.trim() || null;

        if (!categoryId)
          return notifyUser("Invalid category reference ID.", "error");
        if (!rawMarks || !Number.isInteger(marks))
          return notifyUser(
            "Marks must be a valid whole number.",
            "error",
            marksInput,
          );
        if (marks <= 0 || marks > 100)
          return notifyUser(
            "Marks must be between 1 and 100.",
            "error",
            marksInput,
          );
        if (!status)
          return notifyUser("Please select a status.", "error", statusSelect);

        const normalizedStatus = normalizeStatusLabel(status);
        const origMarks = Number(editCategoryForm.dataset.origMarks);
        const origStatus = editCategoryForm.dataset.origStatus;
        const origDescription = editCategoryForm.dataset.origDescription || null;
        const baselineDesc = origDescription === "" ? null : origDescription;

        const hasChanges =
          marks !== origMarks ||
          normalizedStatus !== origStatus ||
          description !== baselineDesc;

        if (!hasChanges) {
          return notifyUser("No changes detected.", "info");
        }

        try {
          if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Updating...";
          }

          const { data, error } = await supabaseClient
            .from("assessment_categories")
            .update({
              marks: marks,
              status: normalizedStatus,
              description: description,
            })
            .eq("id", categoryId)
            .select();

          if (!error && (!data || data.length === 0)) {
            showAssessmentError({ code: "42501" }, "update", "category");
            return;
          }

          if (error) {
            showAssessmentError(error, "update", "category");
            return;
          }

          notifyUser("Category updated successfully.", "success");
          closeEditCategoryModal();
          loadCategories();
        } catch (err) {
          showAssessmentError(err, "update", "category");
        } finally {
          if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = "Update Category";
          }
        }
      });
    }

    document
      .getElementById("closeEditCategoryModal")
      ?.addEventListener("click", closeEditCategoryModal);
    document
      .getElementById("cancelEditCategoryModal")
      ?.addEventListener("click", closeEditCategoryModal);
  });
}
