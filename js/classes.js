let currentClassesData = [];
let originalClassData = null;

function getSchoolLevelFromClass(className) {
  if (!className) return "";
  const normalized = String(className).trim();

  if (
    ["ABC", "K1", "K2", "Kindergarten 1", "Kindergarten 2"].includes(normalized)
  ) {
    return "nursery";
  }

  if (
    ["Grade 10", "Grade 11", "Grade 12"].some((g) => normalized.startsWith(g))
  ) {
    return "senior_secondary";
  }

  if (["Grade 7", "Grade 8", "Grade 9"].some((g) => normalized.startsWith(g))) {
    return "junior_secondary";
  }

  if (["Grade 4", "Grade 5", "Grade 6"].some((g) => normalized.startsWith(g))) {
    return "senior_primary";
  }

  if (["Grade 1", "Grade 2", "Grade 3"].some((g) => normalized.startsWith(g))) {
    return "junior_primary";
  }

  return "other";
}

function formatSchoolLevel(level) {
  const levels = {
    nursery: "Nursery",
    junior_primary: "Junior Primary",
    senior_primary: "Senior Primary",
    junior_secondary: "Junior Secondary",
    senior_secondary: "Senior Secondary",
    other: "Other",
  };
  return levels[level] || level || "—";
}

function getClassNaturalRank(name) {
  const normalized = String(name || "").trim();
  const earlyOrder = new Map([
    ["ABC", 1],
    ["K1", 2],
    ["Kindergarten 1", 2.5],
    ["K2", 3],
    ["Kindergarten 2", 3.5],
  ]);
  if (earlyOrder.has(normalized)) return earlyOrder.get(normalized);

  const gradeMatch = normalized.match(/^Grade\s+(\d+)(?:\s+([A-Za-z]+))?$/i);
  if (gradeMatch) {
    const gradeNum = Number(gradeMatch[1]);
    const suffix = (gradeMatch[2] || "").toUpperCase();
    const suffixOffset = suffix ? suffix.charCodeAt(0) / 100 : 0;
    return 10 + gradeNum + suffixOffset;
  }

  return 1000;
}

function compareClassRecordsNaturally(a, b) {
  const rankDiff =
    getClassNaturalRank(a?.name) - getClassNaturalRank(b?.name);
  if (rankDiff !== 0) return rankDiff;
  return String(a?.name || "").localeCompare(String(b?.name || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function filterClassRecords(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLowerCase();
  const level = String(filters.level || "all").trim().toLowerCase();
  const status = String(filters.status || "all").trim().toLowerCase();

  return records.filter((item) => {
    const itemLevel = String(item?.school_level || "").trim().toLowerCase();
    const itemStatus = String(item?.status || "").trim().toLowerCase();

    if (level && level !== "all" && itemLevel !== level) {
      return false;
    }

    if (status && status !== "all" && itemStatus !== status) {
      return false;
    }

    if (!query) return true;

    const haystack = [
      item?.name,
      formatSchoolLevel(item?.school_level),
      item?.description,
      item?.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function summarizeClassRecords(records = []) {
  let activeCount = 0;
  let totalActiveCapacity = 0;
  let totalCapacity = 0;
  const activeLevels = new Set();

  records.forEach((item) => {
    const capacity = Number(item?.capacity) || 0;
    totalCapacity += capacity;
    const isActive =
      String(item?.status || "").trim().toLowerCase() === "active";
    if (isActive) {
      activeCount += 1;
      totalActiveCapacity += capacity;
      if (item?.school_level) activeLevels.add(String(item.school_level));
    }
  });

  return {
    total: records.length,
    activeCount,
    inactiveCount: Math.max(records.length - activeCount, 0),
    totalActiveCapacity,
    totalCapacity,
    activeLevelsCount: activeLevels.size,
  };
}

function getClassErrorMessage(error, action) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive. You can view existing classes, but you cannot make changes until the school is reactivated.";
  }
  if (code === "23505") {
    return "A class with this name already exists.";
  }
  if (code === "23514") {
    return "Some class information is invalid. Check the capacity and selected school level.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|not allowed/.test(diagnostic)
  ) {
    if (action === "load") {
      return "You do not have permission to view classes for this school.";
    }
    return `Could not ${action} this class. This school may be inactive, or your account may not have permission.`;
  }
  if (
    status === 401 ||
    code === "PGRST301" ||
    /invalid jwt|session.*expired|refresh token/.test(diagnostic)
  ) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|network|connection|timeout|timed out/.test(diagnostic)) {
    return "Could not connect to load classes. Check your internet connection and try again.";
  }
  if (code === "PGRST116") {
    return action === "load"
      ? "This class is unavailable or you do not have permission to view it. Refresh the page and try again."
      : "This class is no longer available to update. Refresh the page and try again.";
  }
  if (code === "23503" || code === "22P02") {
    return "Some class information is invalid or linked to another record. Review the details and try again.";
  }
  return action === "load"
    ? "Could not load classes. Please try again."
    : `Could not ${action} this class. Please try again.`;
}

function showClassError(error, action) {
  console.error(`Classes page ${action} error:`, error);
  const message = getClassErrorMessage(error, action);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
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

function getClassFilterValues() {
  return {
    query: document.getElementById("classSearchInput")?.value || "",
    level: document.getElementById("levelFilter")?.value || "all",
    status: document.getElementById("statusFilter")?.value || "all",
  };
}

function syncAddClassNameOptions() {
  const select = document.getElementById("className");
  if (!select) return;

  const existingNames = new Set(
    currentClassesData.map((c) => String(c?.name || "").trim()),
  );

  Array.from(select.options).forEach((opt) => {
    if (!opt.value) return;
    if (!opt.dataset.baseLabel) {
      opt.dataset.baseLabel = opt.textContent;
    }
    const exists = existingNames.has(opt.value);
    opt.disabled = exists;
    opt.textContent = exists
      ? `${opt.dataset.baseLabel} (Already created)`
      : opt.dataset.baseLabel;
  });
}

function updateClassOverviewUI(filteredCount) {
  const summary = summarizeClassRecords(currentClassesData);

  const activeChip = document.getElementById("clsActiveChip");
  if (activeChip) {
    activeChip.textContent = `${summary.activeCount} active`;
    activeChip.hidden = false;
  }

  const countChip = document.getElementById("clsCountChip");
  if (countChip) {
    countChip.textContent = `${summary.total} class${summary.total === 1 ? "" : "es"}`;
    countChip.hidden = false;
  }

  const kpiTotal = document.getElementById("clsKpiTotal");
  const kpiTotalSub = document.getElementById("clsKpiTotalSub");
  if (kpiTotal) kpiTotal.textContent = String(summary.total);
  if (kpiTotalSub) {
    kpiTotalSub.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const kpiActiveCard = document.getElementById("clsKpiActiveCard");
  const kpiActive = document.getElementById("clsKpiActive");
  const kpiActiveSub = document.getElementById("clsKpiActiveSub");
  if (kpiActiveCard) kpiActiveCard.classList.toggle("is-live", summary.activeCount > 0);
  if (kpiActive) kpiActive.textContent = String(summary.activeCount);
  if (kpiActiveSub) {
    kpiActiveSub.textContent =
      summary.activeCount > 0
        ? "Open for enrollment & timetables"
        : "No active classrooms configured";
  }

  const kpiCapacity = document.getElementById("clsKpiCapacity");
  const kpiCapacitySub = document.getElementById("clsKpiCapacitySub");
  if (kpiCapacity) {
    kpiCapacity.textContent = `${summary.totalActiveCapacity.toLocaleString()} seats`;
  }
  if (kpiCapacitySub) {
    kpiCapacitySub.textContent = `${summary.totalCapacity.toLocaleString()} total across all classes`;
  }

  const kpiLevels = document.getElementById("clsKpiLevels");
  const kpiLevelsSub = document.getElementById("clsKpiLevelsSub");
  if (kpiLevels) kpiLevels.textContent = String(summary.activeLevelsCount);
  if (kpiLevelsSub) {
    kpiLevelsSub.textContent = "Active school divisions";
  }

  const filters = getClassFilterValues();
  const hasFilters =
    filters.query.trim() !== "" ||
    filters.level !== "all" ||
    filters.status !== "all";

  const resetBtn = document.getElementById("clsResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("clsShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${currentClassesData.length} shown`
      : `${currentClassesData.length} total`;
    shownPill.hidden = currentClassesData.length === 0;
  }

  const footerSummary = document.getElementById("clsFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${currentClassesData.length} configured classes`
      : `Showing all ${currentClassesData.length} configured class${currentClassesData.length === 1 ? "" : "es"}`;
  }
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = "flex";
    if (typeof lockBodyScroll === "function") lockBodyScroll();
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  }
  if (modalId === "editClassModal") {
    originalClassData = null;
  }
}

async function loadClasses() {
  const tbody = document.getElementById("classesTableBody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td colspan="8" style="text-align: center; padding: 2.2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading classes...
      </td>
    </tr>
  `;

  try {
    if (!window.supabaseClient) {
      const message = showClassError(
        new Error("Supabase client is not initialized."),
        "load",
      );
      tbody.innerHTML = `<tr><td colspan="8" class="cls-error-row">${escapeHTML(message)}<br><button type="button" class="cls-retry-btn" data-action="retry-load-classes">Try again</button></td></tr>`;
      return;
    }

    const { data, error } = await supabaseClient
      .from("classes")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throw error;

    currentClassesData = [...(data || [])].sort(compareClassRecordsNaturally);
    syncAddClassNameOptions();
    filterClasses();
  } catch (err) {
    const message = showClassError(err, "load");
    tbody.innerHTML = `<tr><td colspan="8" class="cls-error-row">${escapeHTML(message)}<br><button type="button" class="cls-retry-btn" data-action="retry-load-classes">Try again</button></td></tr>`;
  }
}

function filterClasses() {
  const filters = getClassFilterValues();
  const filtered = filterClassRecords(currentClassesData, filters);
  updateClassOverviewUI(filtered.length);
  renderClassesTable(filtered, currentClassesData.length === 0);
}

function renderClassesTable(classes, hasNoRecordsAtAll = false) {
  const tbody = document.getElementById("classesTableBody");
  if (!tbody) return;

  if (classes.length === 0) {
    const message = hasNoRecordsAtAll
      ? "No classes configured yet. Click <strong>Add Class</strong> to create your first classroom."
      : "No classes match your current search or filter selection.";
    tbody.innerHTML = `<tr><td colspan="8" class="cls-empty-row">${message}</td></tr>`;
    return;
  }

  tbody.innerHTML = classes
    .map((item) => {
      const isStatusActive =
        String(item.status || "").trim().toLowerCase() === "active";
      const statusClass = isStatusActive
        ? "classes-status-active"
        : "classes-status-inactive";
      const statusText = isStatusActive ? "Active" : "Inactive";
      const descriptionText = item.description ? escapeHTML(item.description) : "—";
      const levelKey = String(item.school_level || "other").trim().toLowerCase();
      const levelLabel = formatSchoolLevel(item.school_level);
      const cap = Number(item.capacity) || 0;

      return `
      <tr>
        <td>
          <div class="cls-name-cell">
            <span class="cls-name-icon${isStatusActive ? "" : " is-inactive"}" aria-hidden="true">
              <i class="fa-solid fa-chalkboard-user"></i>
            </span>
            <strong>${escapeHTML(item.name || "-")}</strong>
          </div>
        </td>
        <td>
          <span class="cls-level-pill cls-level-pill--${escapeHTML(levelKey)}">
            ${escapeHTML(levelLabel)}
          </span>
        </td>
        <td>
          <span class="cls-capacity-pill">
            <i class="fa-solid fa-chair" aria-hidden="true"></i>
            ${escapeHTML(cap)} seat${cap === 1 ? "" : "s"}
          </span>
        </td>
        <td>
          <span class="${statusClass}">
            <span class="cls-status-dot" aria-hidden="true"></span>
            ${statusText}
          </span>
        </td>
        <td>
          <div class="cls-desc-cell" title="${descriptionText}">
            ${descriptionText}
          </div>
        </td>
        <td>${escapeHTML(formatDateTime(item.created_at))}</td>
        <td>${escapeHTML(formatDateTime(item.updated_at))}</td>
        <td>
          <button
            type="button"
            class="classes-actions-btn edit"
            data-id="${escapeHTML(item.id)}"
            aria-label="Edit ${escapeHTML(item.name || "class")}"
          >
            <i class="fa-solid fa-pen" aria-hidden="true"></i>
            <span>Edit</span>
          </button>
        </td>
      </tr>
    `;
    })
    .join("");
}

async function openEditModal(classId) {
  if (!window.supabaseClient) {
    showClassError(new Error("Supabase client is not initialized."), "load");
    return;
  }

  try {
    const { data, error } = await supabaseClient
      .from("classes")
      .select("*")
      .eq("id", classId)
      .single();

    if (error || !data) {
      showClassError(error || new Error("Class not found."), "load");
      return;
    }

    originalClassData = { ...data };

    const idInput = document.getElementById("editClassId");
    const nameInput = document.getElementById("editClassName");
    const levelInput = document.getElementById("editSchoolLevel");
    const capInput = document.getElementById("editCapacity");
    const statusInput = document.getElementById("editStatus");
    const descInput = document.getElementById("editDescription");

    if (idInput) idInput.value = data.id;
    if (nameInput) {
      if (
        data.name &&
        !Array.from(nameInput.options).some((opt) => opt.value === data.name)
      ) {
        nameInput.add(new Option(data.name, data.name));
      }
      nameInput.value = data.name || "";
    }
    if (levelInput) levelInput.value = data.school_level || "";
    if (capInput) capInput.value = data.capacity || "";
    if (statusInput) statusInput.value = data.status || "";
    if (descInput) descInput.value = data.description || "";

    openModal("editClassModal");
  } catch (err) {
    showClassError(err, "load");
  }
}

async function handleEditClass(event) {
  event.preventDefault();

  const classId = document.getElementById("editClassId").value;
  const name = document.getElementById("editClassName").value.trim();
  const schoolLevel = document.getElementById("editSchoolLevel").value;
  const capacity = parseInt(document.getElementById("editCapacity").value, 10);
  const status = document.getElementById("editStatus").value;
  const description = document.getElementById("editDescription").value.trim();

  if (!name || !schoolLevel || Number.isNaN(capacity) || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  if (capacity <= 0) {
    showToast("Capacity must be greater than 0.", "error");
    return;
  }

  const isUnchanged =
    originalClassData &&
    originalClassData.name === name &&
    originalClassData.school_level === schoolLevel &&
    originalClassData.capacity === capacity &&
    originalClassData.status === status &&
    (originalClassData.description || "") === description;

  if (isUnchanged) {
    showToast("No changes detected.", "info");
    return;
  }

  const form = event.target;
  const submitBtn = form.querySelector('button[type="submit"]');

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Updating...";
    }

    const { data, error } = await supabaseClient
      .from("classes")
      .update({
        capacity,
        status,
        description: description || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", classId)
      .select();

    if (error) {
      showClassError(error, "update");
      return;
    }

    if (!data || data.length === 0) {
      showClassError({ code: "42501" }, "update");
      return;
    }

    showToast("Class updated successfully!", "success");
    closeModal("editClassModal");
    await loadClasses();
  } catch (err) {
    showClassError(err, "update");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Update Class";
    }
  }
}

async function handleAddClass(event) {
  event.preventDefault();

  const name = document.getElementById("className").value.trim();
  const schoolLevel = document.getElementById("schoolLevel").value;
  const capacity = parseInt(document.getElementById("capacity").value, 10);
  const status = document.getElementById("status").value;
  const description = document.getElementById("description").value.trim();

  if (!name || !schoolLevel || Number.isNaN(capacity) || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  if (capacity <= 0) {
    showToast("Capacity must be a positive number.", "error");
    return;
  }

  const form = event.target;
  const saveBtn = form.querySelector('button[type="submit"]');

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    const { data, error } = await supabaseClient
      .from("classes")
      .insert([
        {
          name,
          school_level: schoolLevel,
          capacity,
          status,
          description: description || null,
        },
      ])
      .select();

    if (error) {
      showClassError(error, "create");
      return;
    }

    if (!data || data.length === 0) {
      showClassError({ code: "42501" }, "create");
      return;
    }

    showToast("Class created successfully!", "success");
    form.reset();
    const hiddenLevelInput = document.getElementById("schoolLevelHidden");
    if (hiddenLevelInput) hiddenLevelInput.value = "";
    closeModal("classModal");
    await loadClasses();
  } catch (err) {
    showClassError(err, "create");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Class";
    }
  }
}

function bindClassesPageHandlers() {
  const classSelect = document.getElementById("className");
  const levelSelect = document.getElementById("schoolLevel");
  const hiddenLevelInput = document.getElementById("schoolLevelHidden");

  if (classSelect && !classSelect.dataset.bound) {
    classSelect.dataset.bound = "true";
    classSelect.addEventListener("change", (e) => {
      const selectedClass = e.target.value;
      const autoLevel = getSchoolLevelFromClass(selectedClass);
      if (levelSelect) levelSelect.value = autoLevel;
      if (hiddenLevelInput) hiddenLevelInput.value = autoLevel;
    });
  }

  const openClassModalBtn = document.getElementById("addClass");
  if (openClassModalBtn && !openClassModalBtn.dataset.bound) {
    openClassModalBtn.dataset.bound = "true";
    openClassModalBtn.addEventListener("click", () => {
      syncAddClassNameOptions();
      openModal("classModal");
    });
  }

  const closeClassBtn = document.getElementById("closeClassModal");
  if (closeClassBtn && !closeClassBtn.dataset.bound) {
    closeClassBtn.dataset.bound = "true";
    closeClassBtn.addEventListener("click", () => closeModal("classModal"));
  }

  const cancelClassBtn = document.getElementById("cancelClassModal");
  if (cancelClassBtn && !cancelClassBtn.dataset.bound) {
    cancelClassBtn.dataset.bound = "true";
    cancelClassBtn.addEventListener("click", () => closeModal("classModal"));
  }

  const closeEditBtn = document.getElementById("closeEditClassModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", () => closeModal("editClassModal"));
  }

  const cancelEditBtn = document.getElementById("cancelEditClassModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", () => closeModal("editClassModal"));
  }

  const classForm = document.getElementById("classForm");
  if (classForm && !classForm.dataset.bound) {
    classForm.dataset.bound = "true";
    classForm.addEventListener("submit", handleAddClass);
  }

  const editClassForm = document.getElementById("editClassForm");
  if (editClassForm && !editClassForm.dataset.bound) {
    editClassForm.dataset.bound = "true";
    editClassForm.addEventListener("submit", handleEditClass);
  }

  const searchInput = document.getElementById("classSearchInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", filterClasses);
  }

  const levelFilter = document.getElementById("levelFilter");
  if (levelFilter && !levelFilter.dataset.bound) {
    levelFilter.dataset.bound = "true";
    levelFilter.addEventListener("change", filterClasses);
  }

  const statusFilter = document.getElementById("statusFilter");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", filterClasses);
  }

  const resetBtn = document.getElementById("clsResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (levelFilter) levelFilter.value = "all";
      if (statusFilter) statusFilter.value = "all";
      filterClasses();
      searchInput?.focus();
    });
  }

  const tbody = document.getElementById("classesTableBody");
  if (tbody && !tbody.dataset.actionsBound) {
    tbody.dataset.actionsBound = "true";
    tbody.addEventListener("click", (event) => {
      const editBtn = event.target.closest(".classes-actions-btn.edit[data-id]");
      if (editBtn?.dataset.id) {
        openEditModal(editBtn.dataset.id);
        return;
      }
      if (event.target.closest('[data-action="retry-load-classes"]')) {
        loadClasses();
      }
    });
  }

  if (!window.__classesModalBackdropBound) {
    window.__classesModalBackdropBound = true;
    window.addEventListener("click", (e) => {
      const classModal = document.getElementById("classModal");
      const editClassModal = document.getElementById("editClassModal");
      if (classModal && e.target === classModal) closeModal("classModal");
      if (editClassModal && e.target === editClassModal) closeModal("editClassModal");
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const editModal = document.getElementById("editClassModal");
      const addModal = document.getElementById("classModal");
      if (editModal?.style.display === "flex") {
        closeModal("editClassModal");
      } else if (addModal?.style.display === "flex") {
        closeModal("classModal");
      }
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindClassesPageHandlers();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshClassesBtn", loadClasses);
    }
    loadClasses();
  });
}
