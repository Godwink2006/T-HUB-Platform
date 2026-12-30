let allSubjects = [];
let initialSubjectData = null;

function escapeHTML(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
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

function filterSubjectRecords(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLowerCase();
  const departmentId = String(filters.departmentId || "").trim();
  const status = String(filters.status || "").trim().toLowerCase();

  return records.filter((subject) => {
    if (
      departmentId &&
      String(subject?.department_id || "") !== departmentId
    ) {
      return false;
    }

    const itemStatus = String(subject?.status || "Active").trim().toLowerCase();
    if (status && itemStatus !== status) {
      return false;
    }

    if (!query) return true;

    const haystack = [
      subject?.name,
      subject?.departments?.name,
      subject?.description,
      subject?.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function summarizeSubjectRecords(records = []) {
  let activeCount = 0;
  let linkedCount = 0;
  let withDescriptionCount = 0;
  const distinctDepts = new Set();

  records.forEach((subject) => {
    const isActive =
      String(subject?.status || "Active").trim().toLowerCase() !== "inactive";
    if (isActive) activeCount += 1;

    const deptKey = subject?.department_id || subject?.departments?.name;
    if (deptKey) {
      linkedCount += 1;
      distinctDepts.add(String(deptKey));
    }

    if (String(subject?.description || "").trim()) {
      withDescriptionCount += 1;
    }
  });

  return {
    total: records.length,
    activeCount,
    inactiveCount: Math.max(records.length - activeCount, 0),
    linkedCount,
    distinctDepartmentsCount: distinctDepts.size,
    withDescriptionCount,
  };
}

function getSubjectErrorMessage(error, action, entity = "subject") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive. You can view existing subjects, but you cannot make changes until the school is reactivated.";
  }
  if (code === "23505") {
    return "A subject with this name already exists.";
  }
  if (code === "23514" && /only its status can be changed/.test(diagnostic)) {
    return "This subject is already used by grade, attendance, timetable, or teacher assignment records. Only its status can be changed.";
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
      ? "This subject is no longer available to update. Refresh the page and try again."
      : `Could not load ${entity} details. Refresh the page and try again.`;
  }
  if (code === "23503" || code === "23514" || code === "22P02") {
    return "Some subject information is invalid or linked to another record. Review the details and try again.";
  }
  return action === "load"
    ? `Could not load ${entity} information. Please try again.`
    : `Could not ${action} this ${entity}. Please try again.`;
}

function showSubjectError(error, action, entity = "subject") {
  console.error(`Subjects page ${action} ${entity} error:`, error);
  const message = getSubjectErrorMessage(error, action, entity);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function getSubjectFilterValues() {
  return {
    query: document.getElementById("searchSubjectInput")?.value || "",
    departmentId: document.getElementById("filterDepartmentSelect")?.value || "",
    status: document.getElementById("filterStatusSelect")?.value || "",
  };
}

function updateSubjectOverviewUI(filteredCount) {
  const summary = summarizeSubjectRecords(allSubjects);

  const activeChip = document.getElementById("subActiveChip");
  if (activeChip) {
    activeChip.textContent = `${summary.activeCount} active`;
    activeChip.hidden = false;
  }

  const countChip = document.getElementById("subCountChip");
  if (countChip) {
    countChip.textContent = `${summary.total} subject${summary.total === 1 ? "" : "s"}`;
    countChip.hidden = false;
  }

  const kpiTotal = document.getElementById("subKpiTotal");
  const kpiTotalSub = document.getElementById("subKpiTotalSub");
  if (kpiTotal) kpiTotal.textContent = String(summary.total);
  if (kpiTotalSub) {
    kpiTotalSub.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const kpiActiveCard = document.getElementById("subKpiActiveCard");
  const kpiActive = document.getElementById("subKpiActive");
  const kpiActiveSub = document.getElementById("subKpiActiveSub");
  if (kpiActiveCard) kpiActiveCard.classList.toggle("is-live", summary.activeCount > 0);
  if (kpiActive) kpiActive.textContent = String(summary.activeCount);
  if (kpiActiveSub) {
    kpiActiveSub.textContent =
      summary.activeCount > 0
        ? "Available for timetables & grades"
        : "Activate at least one subject";
  }

  const kpiDepts = document.getElementById("subKpiDepts");
  const kpiDeptsSub = document.getElementById("subKpiDeptsSub");
  if (kpiDepts) kpiDepts.textContent = String(summary.linkedCount);
  if (kpiDeptsSub) {
    kpiDeptsSub.textContent = `Across ${summary.distinctDepartmentsCount} academic department(s)`;
  }

  const kpiDesc = document.getElementById("subKpiDescriptions");
  if (kpiDesc) kpiDesc.textContent = String(summary.withDescriptionCount);

  const filters = getSubjectFilterValues();
  const hasFilters =
    filters.query.trim() !== "" ||
    Boolean(filters.departmentId) ||
    Boolean(filters.status);

  const resetBtn = document.getElementById("subResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("subShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${allSubjects.length} shown`
      : `${allSubjects.length} total`;
    shownPill.hidden = allSubjects.length === 0;
  }

  const footerSummary = document.getElementById("subFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${allSubjects.length} subjects`
      : `Showing all ${allSubjects.length} school subject${allSubjects.length === 1 ? "" : "s"}`;
  }
}

function openAddSubjectModal() {
  const modal = document.getElementById("subjectModal");
  if (modal) modal.style.display = "flex";
  if (typeof lockBodyScroll === "function") lockBodyScroll();
}

function closeAddSubjectModal() {
  const modal = document.getElementById("subjectModal");
  if (modal) modal.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

function closeEditModal() {
  const modal = document.getElementById("editSubjectModal");
  if (modal) modal.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  initialSubjectData = null;
}

async function populateDepartmentDropdown() {
  const departmentSelect = document.getElementById("departmentSelect");
  if (!departmentSelect) return;

  try {
    const { data: departments, error } = await supabaseClient
      .from("departments")
      .select("id, name")
      .eq("status", "active")
      .order("name");

    if (error) {
      showSubjectError(error, "load", "departments");
      departmentSelect.innerHTML = `<option value="">Could not load departments</option>`;
      return;
    }

    const currentSelection = departmentSelect.value;
    departmentSelect.innerHTML = `<option value="">Select department</option>`;

    departments?.forEach((dept) => {
      departmentSelect.add(new Option(dept.name, dept.id));
    });

    if (currentSelection) {
      departmentSelect.value = currentSelection;
    }
  } catch (error) {
    showSubjectError(error, "load", "departments");
    departmentSelect.innerHTML = `<option value="">Could not load departments</option>`;
  }
}

async function handleAddSubject(event) {
  event.preventDefault();

  const name = document.getElementById("subjectNameInput").value.trim();
  const departmentId =
    document.getElementById("departmentSelect").value || null;
  const status = document.getElementById("statusSelect").value;
  const description = document.getElementById("descriptionInput").value.trim();

  if (!name || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const form = event.target;
  const saveBtn =
    document.getElementById("saveSubjectBtn") ||
    form.querySelector('button[type="submit"]');

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    const { data, error } = await supabaseClient
      .from("subjects")
      .insert([
        {
          name,
          department_id: departmentId,
          status,
          description: description || null,
        },
      ])
      .select();

    if (error) {
      showSubjectError(error, "create");
      return;
    }

    if (!data || data.length === 0) {
      showSubjectError({ code: "42501" }, "create");
      return;
    }

    showToast("Subject created successfully!", "success");
    form.reset();
    closeAddSubjectModal();

    if (typeof populateSubjectFilterDropdowns === "function") {
      await populateSubjectFilterDropdowns();
    }

    await fetchFilteredSubjects();
  } catch (err) {
    showSubjectError(err, "create");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Subject";
    }
  }
}

async function fetchFilteredSubjects() {
  const tbody = document.getElementById("subjectsTableBody");
  renderSubjectsTable([], true);

  try {
    if (!window.supabaseClient) {
      const message = showSubjectError(
        new Error("Supabase client is not initialized."),
        "load",
      );
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="7" class="sub-error-row">${escapeHTML(message)}<br><button type="button" class="sub-retry-btn" data-action="retry-load-subjects">Try again</button></td></tr>`;
      }
      return;
    }

    const { data: subjects, error } = await supabaseClient
      .from("subjects")
      .select(
        `
      id,
      name,
      description,
      status,
      created_at,
      updated_at,
      department_id,
      departments ( id, name )
    `,
      )
      .order("created_at", { ascending: false });

    if (error) {
      const message = showSubjectError(error, "load");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="7" class="sub-error-row">${escapeHTML(message)}<br><button type="button" class="sub-retry-btn" data-action="retry-load-subjects">Try again</button></td></tr>`;
      }
      return;
    }

    allSubjects = subjects || [];
    renderFilteredSubjectsView();
  } catch (error) {
    const message = showSubjectError(error, "load");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="7" class="sub-error-row">${escapeHTML(message)}<br><button type="button" class="sub-retry-btn" data-action="retry-load-subjects">Try again</button></td></tr>`;
    }
  }
}

function renderFilteredSubjectsView() {
  const filters = getSubjectFilterValues();
  const filtered = filterSubjectRecords(allSubjects, filters);
  updateSubjectOverviewUI(filtered.length);
  renderSubjectsTable(filtered, false, allSubjects.length === 0);
}

function renderSubjectsTable(subjects, isLoading = false, hasNoRecordsAtAll = false) {
  const tbody = document.getElementById("subjectsTableBody");
  if (!tbody) return;

  if (isLoading) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 2.2rem; color: #64748b;">
          <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
          Loading subjects...
        </td>
      </tr>
    `;
    return;
  }

  if (subjects.length === 0) {
    const emptyText = hasNoRecordsAtAll
      ? "No subjects found yet. Click <strong>Add Subject</strong> to add your first curriculum subject."
      : "No subjects match your current search or filter selection.";
    tbody.innerHTML = `<tr><td colspan="7" class="sub-empty-row">${emptyText}</td></tr>`;
    return;
  }

  const rowsHTML = subjects
    .map((subject) => {
      const hasDept = Boolean(subject.departments?.name);
      const departmentName = hasDept
        ? escapeHTML(subject.departments.name)
        : "Unassigned";
      const subjectName = escapeHTML(subject.name);
      const descriptionText = subject.description
        ? escapeHTML(subject.description)
        : "—";

      const isInactive = String(subject.status).toLowerCase() === "inactive";
      const statusText = isInactive ? "Inactive" : "Active";
      const statusClass = isInactive
        ? "subjects-status-inactive"
        : "subjects-status-active";

      return `
      <tr data-subject-id="${escapeHTML(subject.id)}">
        <td>
          <div class="sub-name-cell">
            <span class="sub-name-icon${isInactive ? " is-inactive" : ""}" aria-hidden="true">
              <i class="fa-solid fa-book-open"></i>
            </span>
            <strong>${subjectName}</strong>
          </div>
        </td>
        <td>
          <span class="sub-dept-pill${hasDept ? " has-dept" : ""}">
            ${departmentName}
          </span>
        </td>
        <td>
          <div class="sub-desc-cell" title="${descriptionText}">
            ${descriptionText}
          </div>
        </td>
        <td>
          <span class="${statusClass}">
            <span class="sub-status-dot" aria-hidden="true"></span>
            ${statusText}
          </span>
        </td>
        <td>${escapeHTML(formatDateTime(subject.created_at))}</td>
        <td>${escapeHTML(formatDateTime(subject.updated_at))}</td>
        <td>
          <button
            type="button"
            class="subjects-actions-btn edit"
            data-id="${escapeHTML(subject.id)}"
            aria-label="Edit ${subjectName}"
            title="Edit Subject"
          >
            <i class="fa-solid fa-pen" aria-hidden="true"></i>
            <span>Edit</span>
          </button>
        </td>
      </tr>
    `;
    })
    .join("");

  tbody.innerHTML = rowsHTML;
}

async function populateSubjectFilterDropdowns() {
  const deptSelect = document.getElementById("filterDepartmentSelect");
  if (!deptSelect) return;

  try {
    const { data: subjects, error } = await supabaseClient
      .from("subjects")
      .select(
        `
      department_id,
      departments ( id, name )
    `,
      );

    if (error) {
      showSubjectError(error, "load", "department filters");
      return;
    }

    const uniqueDepartments = new Map();

    subjects?.forEach((item) => {
      if (item.departments?.id && item.departments?.name) {
        uniqueDepartments.set(item.departments.id, item.departments.name);
      }
    });

    const selectedDept = deptSelect.value;
    deptSelect.innerHTML = `<option value="">All Departments</option>`;

    Array.from(uniqueDepartments.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([id, name]) => {
        deptSelect.add(new Option(name, id));
      });

    if (uniqueDepartments.has(selectedDept)) {
      deptSelect.value = selectedDept;
    }
  } catch (error) {
    showSubjectError(error, "load", "department filters");
  }
}

async function populateEditDepartmentDropdown() {
  const deptSelect = document.getElementById("editDepartmentSelect");
  if (!deptSelect) return true;

  try {
    const { data: departments, error } = await supabaseClient
      .from("departments")
      .select("id, name")
      .eq("status", "active")
      .order("name");

    if (error) {
      showSubjectError(error, "load", "departments");
      deptSelect.innerHTML = `<option value="">Could not load departments</option>`;
      return false;
    }

    deptSelect.innerHTML = `<option value="">Select department</option>`;
    departments?.forEach((dept) => {
      deptSelect.add(new Option(dept.name, dept.id));
    });
    return true;
  } catch (error) {
    showSubjectError(error, "load", "departments");
    deptSelect.innerHTML = `<option value="">Could not load departments</option>`;
    return false;
  }
}

async function openEditSubjectModal(subjectId) {
  try {
    if (!(await populateEditDepartmentDropdown())) return;

    const { data: subject, error } = await supabaseClient
      .from("subjects")
      .select("id, name, department_id, status, description, departments ( id, name )")
      .eq("id", subjectId)
      .single();

    if (error || !subject) {
      showSubjectError(error || new Error("Subject not found."), "load");
      return;
    }

    document.getElementById("editSubjectId").value = subject.id;
    document.getElementById("editSubjectNameInput").value = subject.name || "";

    const editDeptSelect = document.getElementById("editDepartmentSelect");
    if (editDeptSelect && subject.department_id) {
      const exists = Array.from(editDeptSelect.options).some(
        (opt) => opt.value === String(subject.department_id),
      );
      if (!exists) {
        editDeptSelect.add(
          new Option(
            subject.departments?.name || "Current Department",
            subject.department_id,
          ),
        );
      }
      editDeptSelect.value = subject.department_id;
    } else if (editDeptSelect) {
      editDeptSelect.value = "";
    }

    document.getElementById("editStatusSelect").value =
      subject.status || "Active";
    document.getElementById("editDescriptionInput").value =
      subject.description || "";

    initialSubjectData = {
      name: subject.name || "",
      department_id: subject.department_id || "",
      status: subject.status || "Active",
      description: subject.description || "",
    };

    const modal = document.getElementById("editSubjectModal");
    if (modal) modal.style.display = "flex";
    if (typeof lockBodyScroll === "function") lockBodyScroll();
  } catch (err) {
    showSubjectError(err, "load");
  }
}

async function handleUpdateSubject(event) {
  event.preventDefault();

  const id = document.getElementById("editSubjectId").value;
  const name = document.getElementById("editSubjectNameInput").value.trim();
  const departmentId =
    document.getElementById("editDepartmentSelect").value || null;
  const status = document.getElementById("editStatusSelect").value;
  const description = document
    .getElementById("editDescriptionInput")
    .value.trim();

  if (!name || !status) {
    showToast("Please fill in all required fields.", "error");
    return;
  }

  const currentData = {
    name,
    department_id: departmentId || "",
    status,
    description,
  };

  const isUnchanged =
    currentData.name === initialSubjectData?.name &&
    currentData.department_id === initialSubjectData?.department_id &&
    currentData.status === initialSubjectData?.status &&
    currentData.description === initialSubjectData?.description;

  if (isUnchanged) {
    showToast("No changes detected.", "info");
    return;
  }

  const form = event.target;
  const updateBtn =
    document.getElementById("updateSubjectBtn") ||
    form.querySelector('button[type="submit"]');

  try {
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.innerHTML = `Updating...`;
    }

    const { data, error } = await supabaseClient
      .from("subjects")
      .update({
        name,
        department_id: departmentId,
        status,
        description: description || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select();

    if (error) {
      showSubjectError(error, "update");
      return;
    }

    if (!data || data.length === 0) {
      showSubjectError({ code: "42501" }, "update");
      return;
    }

    showToast("Subject updated successfully!", "success");
    closeEditModal();

    if (typeof populateSubjectFilterDropdowns === "function") {
      await populateSubjectFilterDropdowns();
    }

    await fetchFilteredSubjects();
  } catch (err) {
    showSubjectError(err, "update");
  } finally {
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.textContent = "Update Subject";
    }
  }
}

async function refreshSubjectsPage() {
  await Promise.all([
    populateDepartmentDropdown(),
    populateSubjectFilterDropdowns(),
    fetchFilteredSubjects(),
  ]);
}

function bindSubjectsPageHandlers() {
  const searchInput = document.getElementById("searchSubjectInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderFilteredSubjectsView);
  }

  const filterDept = document.getElementById("filterDepartmentSelect");
  if (filterDept && !filterDept.dataset.bound) {
    filterDept.dataset.bound = "true";
    filterDept.addEventListener("change", renderFilteredSubjectsView);
  }

  const filterStatus = document.getElementById("filterStatusSelect");
  if (filterStatus && !filterStatus.dataset.bound) {
    filterStatus.dataset.bound = "true";
    filterStatus.addEventListener("change", renderFilteredSubjectsView);
  }

  const resetBtn = document.getElementById("subResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (filterDept) filterDept.value = "";
      if (filterStatus) filterStatus.value = "";
      renderFilteredSubjectsView();
      searchInput?.focus();
    });
  }

  const openModalBtn = document.getElementById("addSubject");
  if (openModalBtn && !openModalBtn.dataset.bound) {
    openModalBtn.dataset.bound = "true";
    openModalBtn.addEventListener("click", openAddSubjectModal);
  }

  const closeAddBtn = document.getElementById("closeSubjectModal");
  if (closeAddBtn && !closeAddBtn.dataset.bound) {
    closeAddBtn.dataset.bound = "true";
    closeAddBtn.addEventListener("click", closeAddSubjectModal);
  }

  const cancelAddBtn = document.getElementById("cancelSubjectModal");
  if (cancelAddBtn && !cancelAddBtn.dataset.bound) {
    cancelAddBtn.dataset.bound = "true";
    cancelAddBtn.addEventListener("click", closeAddSubjectModal);
  }

  const subjectForm = document.getElementById("subjectForm");
  if (subjectForm && !subjectForm.dataset.bound) {
    subjectForm.dataset.bound = "true";
    subjectForm.addEventListener("submit", handleAddSubject);
  }

  const editSubjectForm = document.getElementById("editSubjectForm");
  if (editSubjectForm && !editSubjectForm.dataset.bound) {
    editSubjectForm.dataset.bound = "true";
    editSubjectForm.addEventListener("submit", handleUpdateSubject);
  }

  const closeEditBtn = document.getElementById("closeEditSubjectModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", closeEditModal);
  }

  const cancelEditBtn = document.getElementById("cancelEditSubjectModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", closeEditModal);
  }

  const tbody = document.getElementById("subjectsTableBody");
  if (tbody && !tbody.dataset.bound) {
    tbody.dataset.bound = "true";
    tbody.addEventListener("click", (e) => {
      const editBtn = e.target.closest(".subjects-actions-btn.edit");
      if (editBtn?.dataset.id) {
        openEditSubjectModal(editBtn.dataset.id);
        return;
      }
      if (e.target.closest('[data-action="retry-load-subjects"]')) {
        fetchFilteredSubjects();
      }
    });
  }

  if (!window.__subjectsModalBackdropBound) {
    window.__subjectsModalBackdropBound = true;
    window.addEventListener("click", (e) => {
      const subjectModal = document.getElementById("subjectModal");
      const editSubjectModal = document.getElementById("editSubjectModal");
      if (subjectModal && e.target === subjectModal) {
        closeAddSubjectModal();
      }
      if (editSubjectModal && e.target === editSubjectModal) {
        closeEditModal();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const editModal = document.getElementById("editSubjectModal");
      const addModal = document.getElementById("subjectModal");
      if (editModal?.style.display === "flex") {
        closeEditModal();
      } else if (addModal?.style.display === "flex") {
        closeAddSubjectModal();
      }
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", async () => {
    bindSubjectsPageHandlers();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshSubjectsBtn", refreshSubjectsPage);
    }
    await refreshSubjectsPage();
  });
}
