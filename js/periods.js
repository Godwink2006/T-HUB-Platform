const PERIOD_SCOPE_LABELS = {
  nursery: "Nursery",
  junior_primary: "Junior Primary",
  senior_primary: "Senior Primary",
  junior_secondary: "Junior Secondary",
  senior_secondary: "Senior Secondary",
  primary_and_secondary: "Primary & Secondary",
  secondary_and_high_school: "Secondary & High School",
  primary_secondary_and_high_school: "Primary, Secondary & High School",
};

const PERIOD_MANUAL_LEVELS = [
  "primary_and_secondary",
  "secondary_and_high_school",
  "primary_secondary_and_high_school",
];

let periodRowsCache = null;
let periodRowsRequest = null;
let originalPeriodData = {};

function escapePeriodHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function notifyPeriod(message, type = "info") {
  const toastFn =
    (typeof window !== "undefined" && typeof window.showToast === "function" && window.showToast) ||
    (typeof showToast === "function" ? showToast : null);
  if (toastFn) {
    toastFn(message, type);
  }
}

function formatPeriodScopeLabel(level) {
  const raw = String(level || "").trim();
  if (!raw) return "Unassigned";
  const key = raw.toLowerCase();
  if (PERIOD_SCOPE_LABELS[key]) {
    return PERIOD_SCOPE_LABELS[key];
  }
  if (raw.includes("_")) {
    return raw
      .split("_")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  return raw;
}

function isBreakPeriod(period) {
  const name = typeof period === "string" ? period : period?.name;
  return /break|recess|lunch/i.test(String(name || ""));
}

function parseTimeToMinutes(timeStr) {
  const raw = String(timeStr || "").trim();
  if (!raw) return null;

  const amPmMatch = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (amPmMatch) {
    let hours = Number.parseInt(amPmMatch[1], 10);
    const minutes = Number.parseInt(amPmMatch[2], 10);
    const modifier = amPmMatch[3].toUpperCase();
    if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) return null;
    if (modifier === "AM") {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
    return hours * 60 + minutes;
  }

  const time24Match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (time24Match) {
    const hours = Number.parseInt(time24Match[1], 10);
    const minutes = Number.parseInt(time24Match[2], 10);
    const seconds = time24Match[3] ? Number.parseInt(time24Match[3], 10) : 0;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
      return null;
    }
    return hours * 60 + minutes;
  }

  return null;
}

function formatTimeDisplay(timeStr) {
  const totalMinutes = parseTimeToMinutes(timeStr);
  if (totalMinutes === null) {
    const fallback = String(timeStr || "").trim();
    return fallback ? fallback.slice(0, 5) : "—";
  }
  const hours24 = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function formatPeriodDurationLabel(startTime, endTime) {
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);
  if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
    return "—";
  }
  const diff = endMinutes - startMinutes;
  const hours = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return mins === 1 ? "1 min" : `${mins} mins`;
}

function convert12to24(timeStr) {
  const totalMinutes = parseTimeToMinutes(timeStr);
  if (totalMinutes === null) return "";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}

function formatDateTime(isoString) {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function filterPeriodRecords(records, criteria = {}) {
  const rows = Array.isArray(records) ? records : [];
  const searchTerm = String(criteria.searchTerm || "").trim().toLowerCase();
  const levelFilter = String(criteria.levelFilter || "").trim().toLowerCase();
  const statusFilter = String(criteria.statusFilter || "").trim().toLowerCase();

  return rows.filter((row) => {
    const scopeRaw = String(row?.school_level || "").trim();
    const scopeLabel = formatPeriodScopeLabel(scopeRaw).toLowerCase();
    const name = String(row?.name || "").trim().toLowerCase();
    const status = String(row?.status || "active").trim().toLowerCase();
    const startDisplay = formatTimeDisplay(row?.start_time).toLowerCase();
    const endDisplay = formatTimeDisplay(row?.end_time).toLowerCase();
    const startRaw = String(row?.start_time || "").trim().toLowerCase();
    const endRaw = String(row?.end_time || "").trim().toLowerCase();

    if (levelFilter && scopeRaw.toLowerCase() !== levelFilter) {
      return false;
    }

    if (statusFilter && status !== statusFilter) {
      return false;
    }

    if (searchTerm) {
      const matchesSearch =
        name.includes(searchTerm) ||
        scopeRaw.toLowerCase().includes(searchTerm) ||
        scopeLabel.includes(searchTerm) ||
        startDisplay.includes(searchTerm) ||
        endDisplay.includes(searchTerm) ||
        startRaw.includes(searchTerm) ||
        endRaw.includes(searchTerm);
      if (!matchesSearch) return false;
    }

    return true;
  });
}

function summarizePeriodRecords(allRecords = [], filteredRecords = []) {
  const rows = Array.isArray(allRecords) ? allRecords : [];
  const filtered = Array.isArray(filteredRecords) ? filteredRecords : rows;
  const total = rows.length;
  const shown = filtered.length;

  let activeCount = 0;
  let breakCount = 0;
  const levelSet = new Set();
  const startCandidates = [];
  const endCandidates = [];

  rows.forEach((row) => {
    const status = String(row?.status || "").trim().toLowerCase();
    const isActive = status === "active";
    if (isActive) activeCount += 1;
    if (isBreakPeriod(row)) breakCount += 1;

    const scopeKey = String(row?.school_level || "").trim().toLowerCase();
    if (scopeKey) levelSet.add(scopeKey);

    const startMins = parseTimeToMinutes(row?.start_time);
    const endMins = parseTimeToMinutes(row?.end_time);
    if (startMins !== null) startCandidates.push({ isActive, mins: startMins, raw: row.start_time });
    if (endMins !== null) endCandidates.push({ isActive, mins: endMins, raw: row.end_time });
  });

  const activeStarts = startCandidates.filter((item) => item.isActive);
  const activeEnds = endCandidates.filter((item) => item.isActive);
  const startsPool = activeStarts.length > 0 ? activeStarts : startCandidates;
  const endsPool = activeEnds.length > 0 ? activeEnds : endCandidates;

  let earliestStart = null;
  let latestEnd = null;
  if (startsPool.length > 0) {
    earliestStart = startsPool.reduce((min, item) => (item.mins < min.mins ? item : min)).raw;
  }
  if (endsPool.length > 0) {
    latestEnd = endsPool.reduce((max, item) => (item.mins > max.mins ? item : max)).raw;
  }

  const spanLabel =
    earliestStart && latestEnd
      ? `${formatTimeDisplay(earliestStart)} – ${formatTimeDisplay(latestEnd)}`
      : "No bell window yet";

  return {
    total,
    shown,
    activeCount,
    inactiveCount: Math.max(total - activeCount, 0),
    breakCount,
    lessonCount: Math.max(total - breakCount, 0),
    levelCount: levelSet.size,
    earliestStart,
    latestEnd,
    spanLabel,
  };
}

function getPeriodErrorMessage(error, action = "save") {
  const rawMessage = String(error?.message || error?.details || error?.hint || "").trim();
  const message = rawMessage.toLowerCase();
  const code = String(error?.code || "");

  if (
    message.includes("school is inactive") ||
    message.includes("is_school_active") ||
    message.includes("tenant_active_guard")
  ) {
    return "Your school is currently inactive. Read-only mode is active; periods cannot be created or updated.";
  }

  if (
    code === "23P01" ||
    message.includes("overlap") ||
    message.includes("exclusion constraint")
  ) {
    return "This time range overlaps with another period already configured for the selected school level.";
  }

  if (
    code === "23505" ||
    message.includes("duplicate key") ||
    message.includes("already exists")
  ) {
    return "A period with this name already exists for the selected school level.";
  }

  if (/only its status can be changed/i.test(rawMessage)) {
    return rawMessage;
  }

  if (
    code === "42501" ||
    error?.status === 403 ||
    message.includes("permission denied") ||
    message.includes("row-level security")
  ) {
    return `You do not have permission to ${action} periods.`;
  }

  if (
    code === "PGRST301" ||
    error?.status === 401 ||
    message.includes("jwt") ||
    message.includes("not authenticated")
  ) {
    return "Your session has expired. Please log in again.";
  }

  if (message.includes("failed to fetch") || message.includes("networkerror")) {
    return `Network error while trying to ${action} period. Check your internet connection and try again.`;
  }

  if (code === "PGRST116") {
    return "The selected period could not be found or no longer exists.";
  }

  if (code === "23503" || code === "23514" || code === "22P02") {
    return rawMessage || "The entered period values failed database validation.";
  }

  return rawMessage || `Failed to ${action} period. Please try again.`;
}

function showPeriodError(message) {
  const editModal = document.getElementById("editPeriodModal");
  const addModal = document.getElementById("periodModal");
  if (editModal?.classList.contains("active")) {
    setPeriodModalFeedback("editPeriodFormFeedback", message);
  } else if (addModal?.classList.contains("active")) {
    setPeriodModalFeedback("periodFormFeedback", message);
  }
  notifyPeriod(message, "error");
}

function setPeriodModalFeedback(feedbackId, message = "") {
  const el = document.getElementById(feedbackId);
  if (!el) return;
  const text = String(message || "").trim();
  if (!text) {
    el.textContent = "";
    el.hidden = true;
    return;
  }
  el.innerHTML = `<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span>${escapePeriodHtml(text)}</span>`;
  el.hidden = false;
  el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

function invalidatePeriodRowsCache() {
  periodRowsCache = null;
}

async function loadPeriodRows(forceRefresh = false) {
  if (!forceRefresh && Array.isArray(periodRowsCache)) {
    return periodRowsCache;
  }

  if (!forceRefresh && periodRowsRequest) {
    return periodRowsRequest;
  }

  periodRowsRequest = (async () => {
    const authContext =
      typeof window !== "undefined" && typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authContext?.schoolId || null;

    let query = supabaseClient
      .from("periods")
      .select("id, school_level, name, start_time, end_time, status, created_at, updated_at")
      .order("start_time", { ascending: true })
      .order("name", { ascending: true });

    if (schoolId) {
      query = query.eq("school_id", schoolId);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }

    periodRowsCache = Array.isArray(data) ? data : [];
    return periodRowsCache;
  })();

  try {
    return await periodRowsRequest;
  } finally {
    periodRowsRequest = null;
  }
}

function getPeriodFilterState() {
  return {
    searchTerm: document.getElementById("searchPeriodInput")?.value || "",
    levelFilter: document.getElementById("filterLevelSelect")?.value || "",
    statusFilter: document.getElementById("filterStatusSelect")?.value || "",
  };
}

function updatePeriodDashboardStats(summary, hasActiveFilter = false) {
  const totalEl = document.getElementById("prdKpiTotal");
  const totalSubEl = document.getElementById("prdKpiTotalSub");
  const activeCardEl = document.getElementById("prdKpiActiveCard");
  const activeEl = document.getElementById("prdKpiActive");
  const activeSubEl = document.getElementById("prdKpiActiveSub");
  const breaksEl = document.getElementById("prdKpiBreaks");
  const breaksSubEl = document.getElementById("prdKpiBreaksSub");
  const levelsEl = document.getElementById("prdKpiLevels");
  const levelsSubEl = document.getElementById("prdKpiLevelsSub");

  const activeChipEl = document.getElementById("prdActiveChip");
  const countChipEl = document.getElementById("prdCountChip");
  const resetBtnEl = document.getElementById("prdResetFiltersBtn");
  const shownPillEl = document.getElementById("prdShownPill");
  const footerEl = document.getElementById("prdTableFooter");
  const footerSummaryEl = document.getElementById("prdFooterSummary");

  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent =
      summary.total === 0
        ? "No bell slots yet"
        : `${summary.lessonCount} lesson ${summary.lessonCount === 1 ? "slot" : "slots"}, ${summary.breakCount} ${summary.breakCount === 1 ? "break" : "breaks"}`;
  }

  if (activeCardEl) {
    activeCardEl.classList.toggle("is-live", summary.activeCount > 0);
  }
  if (activeEl) activeEl.textContent = String(summary.activeCount);
  if (activeSubEl) {
    activeSubEl.textContent =
      summary.inactiveCount === 0
        ? "All configured slots active"
        : `${summary.inactiveCount} inactive slot${summary.inactiveCount === 1 ? "" : "s"}`;
  }

  if (breaksEl) breaksEl.textContent = String(summary.breakCount);
  if (breaksSubEl) breaksSubEl.textContent = summary.spanLabel;

  if (levelsEl) levelsEl.textContent = String(summary.levelCount);
  if (levelsSubEl) {
    levelsSubEl.textContent =
      summary.levelCount === 0
        ? "No level scopes configured"
        : `${summary.shown} shown in current view`;
  }

  if (activeChipEl) {
    activeChipEl.innerHTML = `<i class="fas fa-circle-check" aria-hidden="true"></i> ${summary.activeCount} Active`;
  }
  if (countChipEl) {
    countChipEl.textContent = `${summary.total} Bell Slot${summary.total === 1 ? "" : "s"}`;
  }

  if (resetBtnEl) {
    resetBtnEl.hidden = !hasActiveFilter;
  }

  if (shownPillEl) {
    shownPillEl.hidden = !hasActiveFilter;
    if (hasActiveFilter) {
      shownPillEl.textContent = `${summary.shown} of ${summary.total} shown`;
    }
  }

  if (footerEl) {
    footerEl.hidden = summary.total === 0 && summary.shown === 0;
  }
  if (footerSummaryEl && !(summary.total === 0 && summary.shown === 0)) {
    footerSummaryEl.textContent = hasActiveFilter
      ? `Showing ${summary.shown} of ${summary.total} bell schedule slots (sorted by start time)`
      : `Showing all ${summary.total} bell schedule slot${summary.total === 1 ? "" : "s"} (sorted by start time)`;
  }
}

function renderPeriodsTable(periods = [], isLoading = false, errorMessage = "") {
  const tableBody = document.getElementById("periodsTableBody");
  if (!tableBody) return;

  if (isLoading) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="8" class="no-data-message">
          <div class="prd-empty-state">
            <i class="fas fa-spinner fa-spin" aria-hidden="true"></i>
            <strong>Loading bell schedule periods...</strong>
            <span>Fetching school period definitions and timetable durations.</span>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  if (errorMessage) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="8" class="no-data-message">
          <div class="prd-empty-state is-error">
            <i class="fas fa-triangle-exclamation" aria-hidden="true"></i>
            <strong>Could not load periods</strong>
            <span>${escapePeriodHtml(errorMessage)}</span>
            <button type="button" class="prd-retry-btn" data-action="retry-load-periods">
              <i class="fas fa-rotate-right" aria-hidden="true"></i> Retry
            </button>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  if (!Array.isArray(periods) || periods.length === 0) {
    const filterState = getPeriodFilterState();
    const hasFilter = Boolean(
      filterState.searchTerm.trim() || filterState.levelFilter || filterState.statusFilter
    );
    const title = hasFilter
      ? "No matching bell schedule periods found"
      : "No bell schedule periods configured yet";
    const subtitle = hasFilter
      ? "Try clearing your search or changing the level and status filters."
      : 'Click "+ Add Period" above to configure teaching periods and campus breaks.';

    tableBody.innerHTML = `
      <tr>
        <td colspan="8" class="no-data-message">
          <div class="prd-empty-state">
            <i class="fas ${hasFilter ? "fa-filter-circle-xmark" : "fa-clock"}" aria-hidden="true"></i>
            <strong>${title}</strong>
            <span>${subtitle}</span>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = periods
    .map((period) => {
      const isBreak = isBreakPeriod(period);
      const statusNorm = String(period?.status || "").trim().toLowerCase();
      const isActive = statusNorm === "active";
      const statusClass = isActive ? "periods-status-active" : "periods-status-inactive";
      const statusLabel = isActive ? "Active" : "Inactive";
      const scopeLabel = formatPeriodScopeLabel(period?.school_level);
      const periodName = period?.name || "Unnamed Period";
      const startDisplay = formatTimeDisplay(period?.start_time);
      const endDisplay = formatTimeDisplay(period?.end_time);
      const durationLabel = formatPeriodDurationLabel(period?.start_time, period?.end_time);
      const updatedLabel = formatDateTime(period?.updated_at);
      const createdLabel = formatDateTime(period?.created_at);

      return `
        <tr>
          <td>
            <span class="prd-scope-pill">${escapePeriodHtml(scopeLabel)}</span>
          </td>
          <td>
            <div class="prd-name-cell">
              <span class="prd-name-icon ${isBreak ? "is-break" : ""}" aria-hidden="true">
                <i class="fas ${isBreak ? "fa-mug-hot" : "fa-bell"}"></i>
              </span>
              <span class="prd-name-copy">
                <strong>${escapePeriodHtml(periodName)}</strong>
                <small>${isBreak ? "Campus break / recess" : "Instructional period"}</small>
              </span>
            </div>
          </td>
          <td>
            <span class="prd-time-pill">${escapePeriodHtml(startDisplay)}</span>
          </td>
          <td>
            <span class="prd-time-pill">${escapePeriodHtml(endDisplay)}</span>
          </td>
          <td>
            <span class="prd-duration-pill ${isBreak ? "is-break" : ""}">${escapePeriodHtml(durationLabel)}</span>
          </td>
          <td>
            <span class="${statusClass}">
              <span class="prd-status-dot" aria-hidden="true"></span>
              ${statusLabel}
            </span>
          </td>
          <td>
            <div class="prd-meta-dates">
              <span>${escapePeriodHtml(updatedLabel)}</span>
              <small>Created ${escapePeriodHtml(createdLabel)}</small>
            </div>
          </td>
          <td>
            <div class="periods-table-actions">
              <button
                type="button"
                class="periods-actions-btn edit-Period"
                data-id="${escapePeriodHtml(period?.id || "")}"
                title="Edit Period"
                aria-label="Edit ${escapePeriodHtml(periodName)}"
              >
                <i class="fas fa-pen-to-square" aria-hidden="true"></i> Edit
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderFilteredPeriodsView() {
  const allRows = Array.isArray(periodRowsCache) ? periodRowsCache : [];
  const criteria = getPeriodFilterState();
  const hasActiveFilter = Boolean(
    criteria.searchTerm.trim() || criteria.levelFilter || criteria.statusFilter
  );
  const filteredRows = filterPeriodRecords(allRows, criteria);
  const summary = summarizePeriodRecords(allRows, filteredRows);
  updatePeriodDashboardStats(summary, hasActiveFilter);
  renderPeriodsTable(filteredRows, false);
}

function populatePeriodFilterDropdowns(periodRows = null) {
  const filterSelect = document.getElementById("filterLevelSelect");
  if (!filterSelect) return;

  const previousValue = filterSelect.value;
  const rows = Array.isArray(periodRows) ? periodRows : periodRowsCache || [];
  const uniqueScopes = new Map();

  rows.forEach((row) => {
    const raw = String(row?.school_level || "").trim();
    if (!raw) return;
    const key = raw.toLowerCase();
    if (!uniqueScopes.has(key)) {
      uniqueScopes.set(key, raw);
    }
  });

  const sortedScopes = Array.from(uniqueScopes.values()).sort((a, b) =>
    formatPeriodScopeLabel(a).localeCompare(formatPeriodScopeLabel(b), undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );

  filterSelect.innerHTML = '<option value="">All School Levels</option>';
  sortedScopes.forEach((scope) => {
    const option = document.createElement("option");
    option.value = scope;
    option.textContent = formatPeriodScopeLabel(scope);
    filterSelect.appendChild(option);
  });

  if (previousValue && Array.from(filterSelect.options).some((opt) => opt.value === previousValue)) {
    filterSelect.value = previousValue;
  }
}

async function fetchFilteredPeriods() {
  renderPeriodsTable([], true);

  try {
    const allRows = await loadPeriodRows();
    populatePeriodFilterDropdowns(allRows);
    renderFilteredPeriodsView();
  } catch (error) {
    const message = getPeriodErrorMessage(error, "load");
    showPeriodError(message);
    updatePeriodDashboardStats(summarizePeriodRecords([], []), false);
    renderPeriodsTable([], false, message);
  }
}

async function loadClassesIntoSchoolLevelDropdown(selectedValue = "") {
  const schoolLevelSelect = document.getElementById("schoolLevelSelect");
  if (!schoolLevelSelect) return;

  const previousValue = selectedValue || schoolLevelSelect.value;
  schoolLevelSelect.innerHTML = '<option value="">-- Select School Level or Class --</option>';

  try {
    const authContext =
      typeof window !== "undefined" && typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authContext?.schoolId || null;

    let query = supabaseClient
      .from("classes")
      .select("name, school_level, school_id")
      .eq("status", "active");

    if (schoolId) {
      query = query.eq("school_id", schoolId);
    }

    const { data: classes, error } = await query;
    if (error) {
      throw error;
    }

    const activeClasses = Array.isArray(classes) ? classes : [];
    const seenLevels = new Set();
    const classLevelEntries = [];

    activeClasses.forEach((cls) => {
      const levelRaw = String(cls?.school_level || "").trim();
      if (levelRaw && !seenLevels.has(levelRaw.toLowerCase())) {
        seenLevels.add(levelRaw.toLowerCase());
        classLevelEntries.push({
          value: levelRaw,
          schoolId: cls?.school_id || schoolId || "",
        });
      }
    });

    PERIOD_MANUAL_LEVELS.forEach((lvl) => {
      if (!seenLevels.has(lvl)) {
        seenLevels.add(lvl);
        classLevelEntries.push({
          value: lvl,
          schoolId: schoolId || "",
        });
      }
    });

    Object.keys(PERIOD_SCOPE_LABELS).forEach((lvl) => {
      if (!seenLevels.has(lvl)) {
        seenLevels.add(lvl);
        classLevelEntries.push({
          value: lvl,
          schoolId: schoolId || "",
        });
      }
    });

    if (classLevelEntries.length > 0) {
      const levelGroup = document.createElement("optgroup");
      levelGroup.label = "School Levels";

      classLevelEntries
        .sort((a, b) =>
          formatPeriodScopeLabel(a.value).localeCompare(
            formatPeriodScopeLabel(b.value),
            undefined,
            { numeric: true, sensitivity: "base" }
          )
        )
        .forEach((entry) => {
          const option = document.createElement("option");
          option.value = entry.value;
          option.textContent = formatPeriodScopeLabel(entry.value);
          if (entry.schoolId) {
            option.dataset.schoolId = entry.schoolId;
          }
          levelGroup.appendChild(option);
        });

      schoolLevelSelect.appendChild(levelGroup);
    }

    const uniqueClassNames = new Map();
    activeClasses.forEach((cls) => {
      const clsName = String(cls?.name || "").trim();
      if (!clsName) return;
      const lower = clsName.toLowerCase();
      if (PERIOD_SCOPE_LABELS[lower] || seenLevels.has(lower)) return;
      if (!uniqueClassNames.has(lower)) {
        uniqueClassNames.set(lower, {
          name: clsName,
          schoolId: cls?.school_id || schoolId || "",
        });
      }
    });

    if (uniqueClassNames.size > 0) {
      const classGroup = document.createElement("optgroup");
      classGroup.label = "Active Classes";

      Array.from(uniqueClassNames.values())
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
        )
        .forEach((clsEntry) => {
          const option = document.createElement("option");
          option.value = clsEntry.name;
          option.textContent = clsEntry.name;
          if (clsEntry.schoolId) {
            option.dataset.schoolId = clsEntry.schoolId;
          }
          classGroup.appendChild(option);
        });

      schoolLevelSelect.appendChild(classGroup);
    }

    if (
      previousValue &&
      Array.from(schoolLevelSelect.options).some((opt) => opt.value === previousValue)
    ) {
      schoolLevelSelect.value = previousValue;
    }
  } catch (error) {
    showPeriodError(getPeriodErrorMessage(error, "load school levels"));
  }
}

function openAddPeriodModal() {
  const modal = document.getElementById("periodModal");
  const form = document.getElementById("periodForm");
  const titleEl = document.getElementById("periodModalTitle");
  const periodIdInput = document.getElementById("periodId");
  const statusSelect = document.getElementById("periodStatusSelect");
  const saveBtn = document.getElementById("savePeriodBtn");

  if (!modal || !form) return;

  form.reset();
  setPeriodModalFeedback("periodFormFeedback", "");
  if (periodIdInput) periodIdInput.value = "";
  if (statusSelect) statusSelect.value = "active";
  if (titleEl) {
    titleEl.innerHTML = '<i class="fas fa-bell" aria-hidden="true"></i> Add Period';
  }
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i> Save Period';
  }

  loadClassesIntoSchoolLevelDropdown();
  modal.classList.add("active");
  if (typeof window !== "undefined" && typeof window.lockBodyScroll === "function") {
    window.lockBodyScroll();
  }
}

function closePeriodModal() {
  const modal = document.getElementById("periodModal");
  const form = document.getElementById("periodForm");
  setPeriodModalFeedback("periodFormFeedback", "");
  if (modal) modal.classList.remove("active");
  if (form) form.reset();
  if (typeof window !== "undefined" && typeof window.unLockBodyScroll === "function") {
    window.unLockBodyScroll();
  }
}

function closeEditPeriodModal() {
  const modal = document.getElementById("editPeriodModal");
  const form = document.getElementById("editPeriodForm");
  setPeriodModalFeedback("editPeriodFormFeedback", "");
  if (modal) modal.classList.remove("active");
  if (form) form.reset();
  originalPeriodData = {};
  if (typeof window !== "undefined" && typeof window.unLockBodyScroll === "function") {
    window.unLockBodyScroll();
  }
}

async function openEditPeriodModal(id) {
  setPeriodModalFeedback("editPeriodFormFeedback", "");
  const modal = document.getElementById("editPeriodModal");
  const idInput = document.getElementById("editPeriodId");
  const schoolLevelInput = document.getElementById("editSchoolLevelInput");
  const nameInput = document.getElementById("editPeriodNameInput");
  const startInput = document.getElementById("editStartTimeInput");
  const endInput = document.getElementById("editEndTimeInput");
  const statusSelect = document.getElementById("editPeriodStatusSelect");
  const updateBtn = document.getElementById("updatePeriodBtn");

  if (!modal || !id) return;

  try {
    const authContext =
      typeof window !== "undefined" && typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authContext?.schoolId || null;

    let period = Array.isArray(periodRowsCache)
      ? periodRowsCache.find((row) => String(row.id) === String(id))
      : null;

    if (!period) {
      let query = supabaseClient
        .from("periods")
        .select("id, school_level, name, start_time, end_time, status, created_at, updated_at")
        .eq("id", id);

      if (schoolId) {
        query = query.eq("school_id", schoolId);
      }

      const { data, error } = await query.single();
      if (error) throw error;
      period = data;
    }

    if (!period) {
      showPeriodError("The selected period could not be found.");
      return;
    }

    if (idInput) idInput.value = period.id;
    if (schoolLevelInput) {
      schoolLevelInput.value = formatPeriodScopeLabel(period.school_level);
      schoolLevelInput.dataset.rawLevel = String(period.school_level || "");
    }
    if (nameInput) nameInput.value = period.name || "";
    if (startInput) startInput.value = String(period.start_time || "").slice(0, 5);
    if (endInput) endInput.value = String(period.end_time || "").slice(0, 5);
    if (statusSelect) {
      statusSelect.value = String(period.status || "active").trim().toLowerCase();
    }
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.innerHTML = '<i class="fas fa-save" aria-hidden="true"></i> Update Period';
    }

    originalPeriodData = {
      name: String(period.name || "").trim(),
      start_time: convert12to24(period.start_time),
      end_time: convert12to24(period.end_time),
      status: String(period.status || "active").trim().toLowerCase(),
    };

    modal.classList.add("active");
    if (typeof window !== "undefined" && typeof window.lockBodyScroll === "function") {
      window.lockBodyScroll();
    }
  } catch (error) {
    showPeriodError(getPeriodErrorMessage(error, "load"));
  }
}

async function handleSavePeriod(event) {
  event.preventDefault();

  const periodId = document.getElementById("periodId")?.value.trim() || "";
  const schoolLevelSelect = document.getElementById("schoolLevelSelect");
  const schoolLevel = schoolLevelSelect?.value.trim() || "";
  const name = document.getElementById("periodNameInput")?.value.trim() || "";
  const rawStartTime = document.getElementById("startTimeInput")?.value.trim() || "";
  const rawEndTime = document.getElementById("endTimeInput")?.value.trim() || "";
  const status = document.getElementById("periodStatusSelect")?.value.trim().toLowerCase() || "active";
  const saveBtn = document.getElementById("savePeriodBtn");

  setPeriodModalFeedback("periodFormFeedback", "");

  if (!schoolLevel) {
    showPeriodError("Please select a school level or class.");
    return;
  }

  if (!name) {
    showPeriodError("Please enter a period name.");
    return;
  }

  if (!rawStartTime || !rawEndTime) {
    showPeriodError("Please enter both start and end times.");
    return;
  }

  const startTime = convert12to24(rawStartTime);
  const endTime = convert12to24(rawEndTime);
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);

  if (startMinutes === null || endMinutes === null || startMinutes >= endMinutes) {
    showPeriodError("Start time must be earlier than end time.");
    return;
  }

  const selectedOption = schoolLevelSelect?.options?.[schoolLevelSelect.selectedIndex];
  const authContext =
    typeof window !== "undefined" && typeof window.getAuthContext === "function"
      ? await window.getAuthContext()
      : null;
  const schoolId = selectedOption?.dataset?.schoolId || authContext?.schoolId || null;

  const payload = {
    school_level: schoolLevel,
    name,
    start_time: startTime,
    end_time: endTime,
    status,
  };

  if (schoolId) {
    payload.school_id = schoolId;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Saving...';
  }

  try {
    let error = null;
    if (periodId) {
      ({ error } = await supabaseClient.from("periods").update(payload).eq("id", periodId));
    } else {
      ({ error } = await supabaseClient.from("periods").insert([payload]));
    }

    if (error) {
      throw error;
    }

    notifyPeriod(
      periodId ? "Period updated successfully." : "Period created successfully.",
      "success"
    );
    closePeriodModal();
    invalidatePeriodRowsCache();
    await fetchFilteredPeriods();
  } catch (error) {
    showPeriodError(getPeriodErrorMessage(error, periodId ? "update" : "create"));
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i> Save Period';
    }
  }
}

async function handleUpdatePeriod(event) {
  event.preventDefault();

  const periodId = document.getElementById("editPeriodId")?.value.trim() || "";
  const name = document.getElementById("editPeriodNameInput")?.value.trim() || "";
  const rawStartTime = document.getElementById("editStartTimeInput")?.value.trim() || "";
  const rawEndTime = document.getElementById("editEndTimeInput")?.value.trim() || "";
  const status =
    document.getElementById("editPeriodStatusSelect")?.value.trim().toLowerCase() || "active";
  const updateBtn = document.getElementById("updatePeriodBtn");

  setPeriodModalFeedback("editPeriodFormFeedback", "");

  if (!periodId) {
    showPeriodError("Missing period identifier.");
    return;
  }

  if (!name) {
    showPeriodError("Period name is required.");
    return;
  }

  if (!rawStartTime || !rawEndTime) {
    showPeriodError("Start time and end time are required.");
    return;
  }

  const startTime = convert12to24(rawStartTime);
  const endTime = convert12to24(rawEndTime);
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);

  if (startMinutes === null || endMinutes === null || startMinutes >= endMinutes) {
    showPeriodError("Start time must be earlier than end time.");
    return;
  }

  const changes = {};
  if (name !== originalPeriodData.name) changes.name = name;
  if (startTime !== originalPeriodData.start_time) changes.start_time = startTime;
  if (endTime !== originalPeriodData.end_time) changes.end_time = endTime;
  if (status !== originalPeriodData.status) changes.status = status;

  if (Object.keys(changes).length === 0) {
    notifyPeriod("No changes made.", "info");
    closeEditPeriodModal();
    return;
  }

  if (updateBtn) {
    updateBtn.disabled = true;
    updateBtn.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Updating...';
  }

  try {
    const authContext =
      typeof window !== "undefined" && typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authContext?.schoolId || null;

    let query = supabaseClient.from("periods").update(changes).eq("id", periodId);
    if (schoolId) {
      query = query.eq("school_id", schoolId);
    }

    const { error } = await query;
    if (error) {
      throw error;
    }

    notifyPeriod("Period updated successfully.", "success");
    closeEditPeriodModal();
    invalidatePeriodRowsCache();
    await fetchFilteredPeriods();
  } catch (error) {
    showPeriodError(getPeriodErrorMessage(error, "update"));
  } finally {
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.innerHTML = '<i class="fas fa-save" aria-hidden="true"></i> Update Period';
    }
  }
}

function handleTableActions(event) {
  const retryBtn = event.target.closest('[data-action="retry-load-periods"]');
  if (retryBtn) {
    invalidatePeriodRowsCache();
    fetchFilteredPeriods();
    return;
  }

  const editBtn = event.target.closest(".edit-Period");
  if (editBtn) {
    const id = editBtn.dataset.id;
    if (id) {
      openEditPeriodModal(id);
    }
  }
}

function resetPeriodFilters() {
  const searchInput = document.getElementById("searchPeriodInput");
  const levelSelect = document.getElementById("filterLevelSelect");
  const statusSelect = document.getElementById("filterStatusSelect");

  if (searchInput) searchInput.value = "";
  if (levelSelect) levelSelect.value = "";
  if (statusSelect) statusSelect.value = "";

  renderFilteredPeriodsView();
}

function bindPeriodsPageHandlers() {
  const addPeriodBtn = document.getElementById("addPeriod");
  if (addPeriodBtn && !addPeriodBtn.dataset.bound) {
    addPeriodBtn.dataset.bound = "true";
    addPeriodBtn.addEventListener("click", openAddPeriodModal);
  }

  const closeModalBtn = document.getElementById("closePeriodModal");
  if (closeModalBtn && !closeModalBtn.dataset.bound) {
    closeModalBtn.dataset.bound = "true";
    closeModalBtn.addEventListener("click", closePeriodModal);
  }

  const cancelModalBtn = document.getElementById("cancelPeriodModal");
  if (cancelModalBtn && !cancelModalBtn.dataset.bound) {
    cancelModalBtn.dataset.bound = "true";
    cancelModalBtn.addEventListener("click", closePeriodModal);
  }

  const periodForm = document.getElementById("periodForm");
  if (periodForm && !periodForm.dataset.bound) {
    periodForm.dataset.bound = "true";
    periodForm.addEventListener("submit", handleSavePeriod);
  }

  const closeEditModalBtn = document.getElementById("closeEditPeriodModal");
  if (closeEditModalBtn && !closeEditModalBtn.dataset.bound) {
    closeEditModalBtn.dataset.bound = "true";
    closeEditModalBtn.addEventListener("click", closeEditPeriodModal);
  }

  const cancelEditModalBtn = document.getElementById("cancelEditPeriodModal");
  if (cancelEditModalBtn && !cancelEditModalBtn.dataset.bound) {
    cancelEditModalBtn.dataset.bound = "true";
    cancelEditModalBtn.addEventListener("click", closeEditPeriodModal);
  }

  const editPeriodForm = document.getElementById("editPeriodForm");
  if (editPeriodForm && !editPeriodForm.dataset.bound) {
    editPeriodForm.dataset.bound = "true";
    editPeriodForm.addEventListener("submit", handleUpdatePeriod);
  }

  const periodsTableBody = document.getElementById("periodsTableBody");
  if (periodsTableBody && !periodsTableBody.dataset.bound) {
    periodsTableBody.dataset.bound = "true";
    periodsTableBody.addEventListener("click", handleTableActions);
  }

  const searchInput = document.getElementById("searchPeriodInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderFilteredPeriodsView);
  }

  const levelFilter = document.getElementById("filterLevelSelect");
  if (levelFilter && !levelFilter.dataset.bound) {
    levelFilter.dataset.bound = "true";
    levelFilter.addEventListener("change", renderFilteredPeriodsView);
  }

  const statusFilter = document.getElementById("filterStatusSelect");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", renderFilteredPeriodsView);
  }

  const resetBtn = document.getElementById("prdResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", resetPeriodFilters);
  }

  if (typeof window !== "undefined" && !window.__periodsKeydownBound) {
    window.__periodsKeydownBound = true;
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const editModal = document.getElementById("editPeriodModal");
      const addModal = document.getElementById("periodModal");
      if (editModal?.classList.contains("active")) {
        closeEditPeriodModal();
      } else if (addModal?.classList.contains("active")) {
        closePeriodModal();
      }
    });
  }

  if (typeof window !== "undefined" && typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshPeriodsBtn", async () => {
      invalidatePeriodRowsCache();
      await fetchFilteredPeriods();
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindPeriodsPageHandlers();
    fetchFilteredPeriods();
  });
}
