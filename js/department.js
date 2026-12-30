let currentDepartmentsData = [];
let linkedSubjects = [];
let linkedTeachers = [];
let originalDepartmentData = null;

function summarizeDepartmentRecords(
  records = [],
  subjectsList = [],
  teachersList = [],
) {
  const subjectCountsByDept = new Map();
  const teacherCountsByDept = new Map();
  const deptIds = new Set(
    records.map((item) => String(item?.id || "")).filter(Boolean),
  );

  subjectsList.forEach((subject) => {
    const deptId = String(subject?.department_id || "");
    if (!deptId) return;
    subjectCountsByDept.set(deptId, (subjectCountsByDept.get(deptId) || 0) + 1);
  });

  teachersList.forEach((teacher) => {
    const deptId = String(teacher?.department_id || "");
    if (!deptId) return;
    teacherCountsByDept.set(deptId, (teacherCountsByDept.get(deptId) || 0) + 1);
  });

  let activeCount = 0;
  let totalLinkedSubjects = 0;
  let totalLinkedTeachers = 0;

  records.forEach((dept) => {
    if (String(dept?.status || "").trim().toLowerCase() === "active") {
      activeCount += 1;
    }
    const key = String(dept?.id || "");
    if (deptIds.has(key)) {
      totalLinkedSubjects += subjectCountsByDept.get(key) || 0;
      totalLinkedTeachers += teacherCountsByDept.get(key) || 0;
    }
  });

  return {
    total: records.length,
    activeCount,
    inactiveCount: Math.max(records.length - activeCount, 0),
    totalLinkedSubjects,
    totalLinkedTeachers,
    subjectCountsByDept,
    teacherCountsByDept,
  };
}

function filterDepartmentRecords(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLowerCase();
  const status = String(filters.status || "all").trim().toLowerCase();

  return records.filter((item) => {
    const itemStatus = String(item?.status || "").trim().toLowerCase();
    if (status && status !== "all" && itemStatus !== status) {
      return false;
    }

    if (!query) return true;

    const haystack = [item?.name, item?.description, item?.status]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function getDepartmentErrorMessage(error, action) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive. You can view existing departments, but you cannot make changes until the school is reactivated.";
  }
  if (code === "23505") {
    return "A department with this name already exists.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|not allowed/.test(diagnostic)
  ) {
    if (action === "load") {
      return "You do not have permission to view departments for this school.";
    }
    return `Could not ${action} this department. This school may be inactive, or your account may not have permission.`;
  }
  if (
    status === 401 ||
    code === "PGRST301" ||
    /invalid jwt|session.*expired|refresh token/.test(diagnostic)
  ) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|network|connection|timeout|timed out/.test(diagnostic)) {
    return "Could not connect to load departments. Check your internet connection and try again.";
  }
  if (code === "PGRST116") {
    return action === "load"
      ? "This department is unavailable or you do not have permission to view it. Refresh the page and try again."
      : "This department is no longer available to update. Refresh the page and try again.";
  }
  if (code === "23503" || code === "23514" || code === "22P02") {
    return "Some department information is invalid or linked to another record. Review the details and try again.";
  }
  return action === "load"
    ? "Could not load departments. Please try again."
    : `Could not ${action} this department. Please try again.`;
}

function showDepartmentError(error, action) {
  console.error(`Departments page ${action} error:`, error);
  const message = getDepartmentErrorMessage(error, action);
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

function getDepartmentFilterValues() {
  return {
    query: document.getElementById("deptSearchInput")?.value || "",
    status: document.getElementById("deptStatusFilter")?.value || "all",
  };
}

function updateDepartmentOverviewUI(summary, filteredCount) {
  const activeChip = document.getElementById("deptActiveChip");
  if (activeChip) {
    activeChip.textContent = `${summary.activeCount} active`;
    activeChip.hidden = false;
  }

  const countChip = document.getElementById("deptCountChip");
  if (countChip) {
    countChip.textContent = `${summary.total} unit${summary.total === 1 ? "" : "s"}`;
    countChip.hidden = false;
  }

  const kpiTotal = document.getElementById("deptKpiTotal");
  const kpiTotalSub = document.getElementById("deptKpiTotalSub");
  if (kpiTotal) kpiTotal.textContent = String(summary.total);
  if (kpiTotalSub) {
    kpiTotalSub.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const kpiActiveCard = document.getElementById("deptKpiActiveCard");
  const kpiActive = document.getElementById("deptKpiActive");
  const kpiActiveSub = document.getElementById("deptKpiActiveSub");
  if (kpiActiveCard) kpiActiveCard.classList.toggle("is-live", summary.activeCount > 0);
  if (kpiActive) kpiActive.textContent = String(summary.activeCount);
  if (kpiActiveSub) {
    kpiActiveSub.textContent =
      summary.activeCount > 0
        ? "Selectable for teachers & subjects"
        : "No active academic departments";
  }

  const kpiSubjects = document.getElementById("deptKpiSubjects");
  if (kpiSubjects) kpiSubjects.textContent = String(summary.totalLinkedSubjects);

  const kpiTeachers = document.getElementById("deptKpiTeachers");
  if (kpiTeachers) kpiTeachers.textContent = String(summary.totalLinkedTeachers);

  const filters = getDepartmentFilterValues();
  const hasFilters = filters.query.trim() !== "" || filters.status !== "all";

  const resetBtn = document.getElementById("deptResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("deptShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${currentDepartmentsData.length} shown`
      : `${currentDepartmentsData.length} total`;
    shownPill.hidden = currentDepartmentsData.length === 0;
  }

  const footerSummary = document.getElementById("deptFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${currentDepartmentsData.length} departments`
      : `Showing all ${currentDepartmentsData.length} academic department${currentDepartmentsData.length === 1 ? "" : "s"}`;
  }
}

function showModalById(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = "flex";
    if (typeof lockBodyScroll === "function") lockBodyScroll();
  }
}

function closeModalById(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  }
  if (modalId === "editDepartmentModal") {
    originalDepartmentData = null;
  }
}

async function loadDepartments() {
  const tbody = document.getElementById("departmentsTableBody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td colspan="7" style="text-align: center; padding: 2.2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading departments...
      </td>
    </tr>
  `;

  try {
    if (!window.supabaseClient) {
      const message = showDepartmentError(
        new Error("Supabase client is not initialized."),
        "load",
      );
      tbody.innerHTML = `<tr><td colspan="7" class="dept-error-row">${escapeHTML(message)}<br><button type="button" class="dept-retry-btn" data-action="retry-load-departments">Try again</button></td></tr>`;
      return;
    }

    const { data, error } = await supabaseClient
      .from("departments")
      .select("*")
      .order("name", { ascending: true });

    if (error) throw error;

    currentDepartmentsData = data || [];

    try {
      const [subjectsRes, teachersRes] = await Promise.all([
        supabaseClient.from("subjects").select("id, department_id"),
        supabaseClient.from("teachers").select("id, department_id"),
      ]);
      if (!subjectsRes.error && Array.isArray(subjectsRes.data)) {
        linkedSubjects = subjectsRes.data;
      }
      if (!teachersRes.error && Array.isArray(teachersRes.data)) {
        linkedTeachers = teachersRes.data;
      }
    } catch (lookupError) {
      console.warn("Could not load linked subject/teacher counts:", lookupError);
    }

    renderDepartmentsTable();
  } catch (err) {
    const message = showDepartmentError(err, "load");
    tbody.innerHTML = `<tr><td colspan="7" class="dept-error-row">${escapeHTML(message)}<br><button type="button" class="dept-retry-btn" data-action="retry-load-departments">Try again</button></td></tr>`;
  }
}

function renderDepartmentsTable() {
  const tbody = document.getElementById("departmentsTableBody");
  if (!tbody) return;

  const summary = summarizeDepartmentRecords(
    currentDepartmentsData,
    linkedSubjects,
    linkedTeachers,
  );
  const filters = getDepartmentFilterValues();
  const filtered = filterDepartmentRecords(currentDepartmentsData, filters);
  updateDepartmentOverviewUI(summary, filtered.length);

  if (currentDepartmentsData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="dept-empty-row">No departments found yet. Click <strong>Add Department</strong> to create your first faculty unit.</td></tr>`;
    return;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="dept-empty-row">No departments match your search or status filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((item) => {
      const isStatusActive =
        String(item.status || "").trim().toLowerCase() === "active";
      const statusClass = isStatusActive
        ? "departments-status-active"
        : "departments-status-inactive";
      const statusText = isStatusActive ? "Active" : "Inactive";
      const descriptionText = item.description
        ? escapeHTML(item.description)
        : "—";
      const deptKey = String(item.id || "");
      const subCount = summary.subjectCountsByDept.get(deptKey) || 0;
      const teacherCount = summary.teacherCountsByDept.get(deptKey) || 0;

      return `
        <tr>
          <td>
            <div class="dept-name-cell">
              <span class="dept-name-icon${isStatusActive ? "" : " is-inactive"}" aria-hidden="true">
                <i class="fa-solid fa-building"></i>
              </span>
              <strong>${escapeHTML(item.name || "-")}</strong>
            </div>
          </td>
          <td>
            <div class="dept-desc-cell" title="${descriptionText}">
              ${descriptionText}
            </div>
          </td>
          <td>
            <div class="dept-resource-pills">
              <span class="dept-res-pill${subCount > 0 ? " has-items" : ""}">
                <i class="fa-solid fa-book-open" aria-hidden="true"></i>
                ${subCount} subject${subCount === 1 ? "" : "s"}
              </span>
              <span class="dept-res-pill${teacherCount > 0 ? " has-items" : ""}">
                <i class="fa-solid fa-chalkboard-user" aria-hidden="true"></i>
                ${teacherCount} teacher${teacherCount === 1 ? "" : "s"}
              </span>
            </div>
          </td>
          <td>
            <span class="${statusClass}">
              <span class="dept-status-dot" aria-hidden="true"></span>
              ${statusText}
            </span>
          </td>
          <td>${escapeHTML(formatDateTime(item.created_at))}</td>
          <td>${escapeHTML(formatDateTime(item.updated_at))}</td>
          <td>
            <button
              type="button"
              class="departments-actions-btn edit-Department"
              data-id="${escapeHTML(item.id)}"
              aria-label="Edit ${escapeHTML(item.name || "department")}"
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

async function handleAddDepartment(event) {
  event.preventDefault();

  const name = document.getElementById("departmentName").value.trim();
  const description = document
    .getElementById("departmentDescription")
    .value.trim();
  const status = document.getElementById("departmentStatus").value;

  if (!name || !status) {
    showToast("Please fill in all required fields.", "error");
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
      .from("departments")
      .insert([
        {
          name,
          status,
          description: description || null,
        },
      ])
      .select();

    if (error) {
      showDepartmentError(error, "create");
      return;
    }

    if (!data || data.length === 0) {
      showDepartmentError({ code: "42501" }, "create");
      return;
    }

    showToast("Department created successfully!", "success");
    form.reset();
    closeModalById("departmentModal");
    await loadDepartments();
  } catch (err) {
    showDepartmentError(err, "create");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Department";
    }
  }
}

async function openEditModal(departmentId) {
  if (!window.supabaseClient) {
    showDepartmentError(new Error("Supabase client is not initialized."), "load");
    return;
  }

  try {
    const { data, error } = await supabaseClient
      .from("departments")
      .select("*")
      .eq("id", departmentId)
      .single();

    if (error || !data) {
      showDepartmentError(error || new Error("Department not found."), "load");
      return;
    }

    originalDepartmentData = { ...data };

    const idInput = document.getElementById("editDepartmentId");
    const nameInput = document.getElementById("editDepartmentName");
    const statusInput = document.getElementById("editStatus");
    const descInput = document.getElementById("editDescription");

    if (idInput) idInput.value = data.id;
    if (nameInput) nameInput.value = data.name || "";
    if (statusInput) statusInput.value = data.status || "";
    if (descInput) descInput.value = data.description || "";

    showModalById("editDepartmentModal");
  } catch (err) {
    showDepartmentError(err, "load");
  }
}

async function handleEditDepartment(event) {
  event.preventDefault();

  const departmentId = document.getElementById("editDepartmentId").value;
  const name = document.getElementById("editDepartmentName").value.trim();
  const status = document.getElementById("editStatus").value;
  const description = document.getElementById("editDescription").value.trim();

  if (!name || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const isUnchanged =
    originalDepartmentData &&
    originalDepartmentData.name === name &&
    originalDepartmentData.status === status &&
    (originalDepartmentData.description || "") === description;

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
      .from("departments")
      .update({
        name,
        status,
        description: description || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", departmentId)
      .select();

    if (error) {
      showDepartmentError(error, "update");
      return;
    }

    if (!data || data.length === 0) {
      showDepartmentError({ code: "42501" }, "update");
      return;
    }

    showToast("Department updated successfully!", "success");
    closeModalById("editDepartmentModal");
    await loadDepartments();
  } catch (err) {
    showDepartmentError(err, "update");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Update Department";
    }
  }
}

function bindDepartmentPageHandlers() {
  const openBtn = document.getElementById("addDepartment");
  if (openBtn && !openBtn.dataset.bound) {
    openBtn.dataset.bound = "true";
    openBtn.addEventListener("click", () => showModalById("departmentModal"));
  }

  const closeAddBtn = document.getElementById("closeDepartmentModal");
  if (closeAddBtn && !closeAddBtn.dataset.bound) {
    closeAddBtn.dataset.bound = "true";
    closeAddBtn.addEventListener("click", () =>
      closeModalById("departmentModal"),
    );
  }

  const cancelAddBtn = document.getElementById("cancelDepartmentModal");
  if (cancelAddBtn && !cancelAddBtn.dataset.bound) {
    cancelAddBtn.dataset.bound = "true";
    cancelAddBtn.addEventListener("click", () =>
      closeModalById("departmentModal"),
    );
  }

  const closeEditBtn = document.getElementById("closeEditDepartmentModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", () =>
      closeModalById("editDepartmentModal"),
    );
  }

  const cancelEditBtn = document.getElementById("cancelEditDepartmentModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", () =>
      closeModalById("editDepartmentModal"),
    );
  }

  const addForm = document.getElementById("departmentForm");
  if (addForm && !addForm.dataset.bound) {
    addForm.dataset.bound = "true";
    addForm.addEventListener("submit", handleAddDepartment);
  }

  const editForm = document.getElementById("editDepartmentForm");
  if (editForm && !editForm.dataset.bound) {
    editForm.dataset.bound = "true";
    editForm.addEventListener("submit", handleEditDepartment);
  }

  const searchInput = document.getElementById("deptSearchInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderDepartmentsTable);
  }

  const statusFilter = document.getElementById("deptStatusFilter");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", renderDepartmentsTable);
  }

  const resetBtn = document.getElementById("deptResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (statusFilter) statusFilter.value = "all";
      renderDepartmentsTable();
      searchInput?.focus();
    });
  }

  const tbody = document.getElementById("departmentsTableBody");
  if (tbody && !tbody.dataset.actionsBound) {
    tbody.dataset.actionsBound = "true";
    tbody.addEventListener("click", (event) => {
      const editBtn = event.target.closest(
        ".departments-actions-btn.edit-Department[data-id]",
      );
      if (editBtn?.dataset.id) {
        openEditModal(editBtn.dataset.id);
        return;
      }
      if (event.target.closest('[data-action="retry-load-departments"]')) {
        loadDepartments();
      }
    });
  }

  if (!window.__departmentModalBackdropBound) {
    window.__departmentModalBackdropBound = true;
    window.addEventListener("click", (e) => {
      const departmentModal = document.getElementById("departmentModal");
      const editDepartmentModal = document.getElementById("editDepartmentModal");
      if (departmentModal && e.target === departmentModal) {
        closeModalById("departmentModal");
      }
      if (editDepartmentModal && e.target === editDepartmentModal) {
        closeModalById("editDepartmentModal");
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const editModal = document.getElementById("editDepartmentModal");
      const addModal = document.getElementById("departmentModal");
      if (editModal?.style.display === "flex") {
        closeModalById("editDepartmentModal");
      } else if (addModal?.style.display === "flex") {
        closeModalById("departmentModal");
      }
    });
  }
}

if (typeof document !== "undefined") {
  const initDepartmentsPage = () => {
    bindDepartmentPageHandlers();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshDepartmentsBtn", loadDepartments);
    }
    loadDepartments();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDepartmentsPage);
  } else {
    initDepartmentsPage();
  }
}
