let myAssignments = [];
let assignmentsCacheKey = null;
let assignmentsUserId = null;
let assignmentsRefreshTimer = null;
let activeAssignmentRoleFilter = "all";

function compareClassNamesNaturally(a = "", b = "") {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function summarizeMyAssignments(assignments = []) {
  const list = Array.isArray(assignments) ? assignments : [];
  let classTeacherCount = 0;
  const distinctClassIds = new Set();
  const distinctSubjectIds = new Set();

  for (const item of list) {
    if (item?.is_class_teacher) classTeacherCount += 1;
    const classKey =
      String(item?.classes?.id || item?.classes?.name || "").trim();
    if (classKey) distinctClassIds.add(classKey);

    const subjectKey =
      String(item?.subjects?.id || item?.subjects?.name || "").trim();
    if (subjectKey) distinctSubjectIds.add(subjectKey);
  }

  return {
    total: list.length,
    classTeacherCount,
    subjectTeacherCount: Math.max(0, list.length - classTeacherCount),
    distinctClasses: distinctClassIds.size,
    distinctSubjects: distinctSubjectIds.size,
  };
}

function filterMyAssignments(assignments = [], filters = {}) {
  const list = Array.isArray(assignments) ? assignments : [];
  const query = String(filters.query || "").trim().toLowerCase();
  const subjectId = String(filters.subjectId || "").trim();
  const classId = String(filters.classId || "").trim();
  const academicYearId = String(filters.academicYearId || "").trim();
  const roleType = String(filters.roleType || "all").trim().toLowerCase();

  return list.filter((item) => {
    if (roleType === "class_teacher" && !item?.is_class_teacher) return false;
    if (roleType === "subject_teacher" && item?.is_class_teacher) return false;
    if (subjectId && String(item?.subjects?.id || "") !== subjectId) return false;
    if (classId && String(item?.classes?.id || "") !== classId) return false;
    if (academicYearId && String(item?.academic_years?.id || "") !== academicYearId) {
      return false;
    }

    if (!query) return true;
    const roleText = item?.is_class_teacher ? "class teacher" : "subject teacher";
    const haystack = [
      item?.subjects?.name,
      item?.classes?.name,
      item?.academic_years?.year_label,
      item?.description,
      roleText,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function sortMyAssignments(assignments = []) {
  return [...(Array.isArray(assignments) ? assignments : [])].sort((a, b) => {
    const leadDiff = (b?.is_class_teacher ? 1 : 0) - (a?.is_class_teacher ? 1 : 0);
    if (leadDiff !== 0) return leadDiff;

    const classDiff = compareClassNamesNaturally(a?.classes?.name, b?.classes?.name);
    if (classDiff !== 0) return classDiff;

    return compareClassNamesNaturally(a?.subjects?.name, b?.subjects?.name);
  });
}

function collectAssignmentFilterOptions(assignments = []) {
  const subjectsMap = new Map();
  const classesMap = new Map();
  const yearsMap = new Map();

  for (const item of Array.isArray(assignments) ? assignments : []) {
    if (item?.subjects?.id) {
      subjectsMap.set(String(item.subjects.id), String(item.subjects.name || ""));
    }
    if (item?.classes?.id) {
      classesMap.set(String(item.classes.id), String(item.classes.name || ""));
    }
    if (item?.academic_years?.id) {
      yearsMap.set(
        String(item.academic_years.id),
        String(item.academic_years.year_label || ""),
      );
    }
  }

  return {
    subjects: [...subjectsMap.entries()].sort((a, b) =>
      compareClassNamesNaturally(a[1], b[1]),
    ),
    classes: [...classesMap.entries()].sort((a, b) =>
      compareClassNamesNaturally(a[1], b[1]),
    ),
    academicYears: [...yearsMap.entries()].sort((a, b) =>
      compareClassNamesNaturally(b[1], a[1]),
    ),
  };
}

function escapeMaHtml(str) {
  if (typeof window !== "undefined" && typeof window.escapeHTML === "function") {
    return window.escapeHTML(str);
  }
  return String(str ?? "").replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

function buildMyAssignmentCardHtml(item, escapeFn = escapeMaHtml) {
  const isClassTeacher = Boolean(item?.is_class_teacher);
  const subjectName = item?.subjects?.name || "Unassigned Subject";
  const className = item?.classes?.name || "N/A";
  const yearName = item?.academic_years?.year_label || "Current Session";

  return `
    <article class="assignment-card${isClassTeacher ? " is-homeroom" : ""}">
      <div>
        <div class="card-top">
          <span class="role-tag ${isClassTeacher ? "class-teacher" : "subject-teacher"}">
            <i class="fa-solid ${isClassTeacher ? "fa-star" : "fa-book-open"}" aria-hidden="true"></i>
            ${isClassTeacher ? "Class Teacher" : "Subject Teacher"}
          </span>
          <span class="class-badge">${escapeFn(className)}</span>
        </div>

        <h3 class="subject-title">${escapeFn(subjectName)}</h3>

        <div class="card-details">
          <div class="detail-item">
            <i class="fa-solid fa-calendar-day" aria-hidden="true"></i>
            <span>${escapeFn(yearName)}</span>
          </div>
          ${
            item?.description
              ? `<div class="detail-item">
                  <i class="fa-solid fa-align-left" aria-hidden="true"></i>
                  <span>${escapeFn(item.description)}</span>
                </div>`
              : ""
          }
        </div>
      </div>

      <div class="card-actions">
        <a href="attendance.html?class=${encodeURIComponent(className)}" class="card-btn" data-no-auto-icon="true">
          <i class="fa-solid fa-calendar-check" aria-hidden="true"></i>
          <span>Attendance</span>
        </a>
        <a href="grades.html?class=${encodeURIComponent(className)}&subject=${encodeURIComponent(subjectName)}" class="card-btn primary" data-no-auto-icon="true">
          <i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>
          <span>Enter Grades</span>
        </a>
      </div>
    </article>
  `;
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", initializeMyAssignmentsPage);
}

async function initializeMyAssignmentsPage() {
  const gridContainer = document.getElementById("assignmentsGrid");

  try {
    const client = window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
    const authContext = await window.getAuthContext?.(false);
    const user = authContext?.user;

    if (!user || !client) {
      if (gridContainer) {
        gridContainer.innerHTML = `
          <div class="ma-state-card is-error">
            <i class="fa-solid fa-lock" aria-hidden="true"></i>
            <h3>Authentication required</h3>
            <p>Please sign in to view your teaching assignments.</p>
          </div>`;
      }
      return;
    }

    if (String(authContext.profile?.role || "").toLowerCase() !== "teacher") {
      window.PageDataCache?.remove(`my-assignments:${user.id}`);
      if (gridContainer) {
        gridContainer.innerHTML = `
          <div class="ma-state-card is-error">
            <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
            <h3>Teacher access only</h3>
            <p>This page is only available to signed-in teachers.</p>
          </div>`;
      }
      return;
    }

    const roleChip = document.getElementById("maRoleChip");
    if (roleChip && authContext.profile?.full_name) {
      roleChip.textContent = authContext.profile.full_name;
    }

    assignmentsCacheKey = `my-assignments:${user.id}`;
    assignmentsUserId = user.id;
    const cachedAssignments = window.PageDataCache?.get(assignmentsCacheKey);
    if (Array.isArray(cachedAssignments)) {
      renderAssignments(cachedAssignments);
    } else {
      showAssignmentsLoading();
    }

    bindFilterEvents();
    window.bindPageRefreshButton?.("refreshAssignmentsBtn", async () => {
      window.PageDataCache?.remove(assignmentsCacheKey);
      await refreshMyAssignments();
    });
    subscribeToAssignmentChanges(client, user.id);
    await refreshMyAssignments({ silent: Array.isArray(cachedAssignments) });
  } catch (err) {
    console.error("Unexpected error:", err);
    if (gridContainer) {
      gridContainer.innerHTML = `
        <div class="ma-state-card is-error">
          <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
          <h3>Failed to load schedule</h3>
          <p>Could not load your teaching assignments right now.</p>
        </div>`;
    }
  }
}

function showAssignmentsLoading() {
  const gridContainer = document.getElementById("assignmentsGrid");
  if (!gridContainer) return;
  gridContainer.innerHTML = `
    <div class="ma-state-card">
      <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
      <h3>Loading assignments…</h3>
      <p>Fetching your classes and assigned subjects.</p>
    </div>`;
}

function updateAssignmentKpis(allList = [], visibleList = []) {
  const summary = summarizeMyAssignments(allList);
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("maKpiTotal", String(summary.total));
  setText(
    "maKpiTotalSub",
    summary.total === 1 ? "1 active allocation" : `${summary.total} active allocations`,
  );
  setText("maKpiHomeroom", String(summary.classTeacherCount));
  setText(
    "maKpiHomeroomSub",
    summary.classTeacherCount > 0
      ? "Designated homeroom leads"
      : "No homeroom lead roles",
  );
  setText("maKpiClasses", String(summary.distinctClasses));
  setText("maKpiSubjects", String(summary.distinctSubjects));

  const countChip = document.getElementById("maCountChip");
  if (countChip) {
    countChip.textContent = `${summary.total} assignment${summary.total === 1 ? "" : "s"}`;
    countChip.hidden = false;
  }

  const shownPill = document.getElementById("maShownPill");
  if (shownPill) {
    shownPill.textContent =
      visibleList.length === allList.length
        ? `Showing all ${allList.length}`
        : `Showing ${visibleList.length} of ${allList.length}`;
  }
}

function renderAssignments(assignments) {
  myAssignments = sortMyAssignments(assignments || []);
  populateFilterDropdowns(myAssignments);
  applyAssignmentFilters();
}

async function refreshMyAssignments({ silent = false } = {}) {
  if (!assignmentsCacheKey) return;
  const userId = assignmentsUserId;
  const client = window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
  if (!client) return;

  try {
    const { data, error } = await client
      .from("teacher_assignments")
      .select(`id, is_class_teacher, description, status,
        subjects (id, name), classes (id, name), academic_years (id, year_label)`)
      .eq("teacher_id", userId)
      .eq("status", "active");
    if (error) throw error;
    window.PageDataCache?.set(assignmentsCacheKey, data || []);
    renderAssignments(data || []);
  } catch (error) {
    console.error("Assignment fetch error:", error);
    if (!silent) {
      const gridContainer = document.getElementById("assignmentsGrid");
      if (gridContainer) {
        gridContainer.innerHTML = `
          <div class="ma-state-card is-error">
            <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
            <h3>Error loading assignments</h3>
            <p>${escapeMaHtml(error?.message || "Please try refreshing the page.")}</p>
          </div>`;
      }
    }
  }
}

function subscribeToAssignmentChanges(client, userId) {
  if (typeof client.channel !== "function") return;
  let channel = null;
  const scheduleRefresh = () => {
    clearTimeout(assignmentsRefreshTimer);
    assignmentsRefreshTimer = setTimeout(() => refreshMyAssignments({ silent: true }), 120);
  };
  channel = client
    .channel(`my-assignments:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "teacher_assignments",
        filter: `teacher_id=eq.${userId}`,
      },
      scheduleRefresh,
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "profiles",
        filter: `id=eq.${userId}`,
      },
      async () => {
        const authContext = await window.getAuthContext?.(true);
        if (String(authContext?.profile?.role || "").toLowerCase() !== "teacher") {
          window.PageDataCache?.remove(assignmentsCacheKey);
          myAssignments = [];
          const gridContainer = document.getElementById("assignmentsGrid");
          if (gridContainer) {
            gridContainer.innerHTML = `
              <div class="ma-state-card is-error">
                <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                <h3>Teacher access only</h3>
                <p>This page is only available to teachers.</p>
              </div>`;
          }
          void client.removeChannel(channel);
        } else {
          scheduleRefresh();
        }
      },
    )
    .subscribe();

  const cleanup = () => {
    clearTimeout(assignmentsRefreshTimer);
    if (channel) void client.removeChannel(channel);
    channel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function renderScheduleCards(assignments) {
  const gridContainer = document.getElementById("assignmentsGrid");
  if (!gridContainer) return;

  updateAssignmentKpis(myAssignments, assignments || []);

  if (!assignments || assignments.length === 0) {
    const hasLoaded = myAssignments.length > 0;
    gridContainer.innerHTML = `
      <div class="ma-state-card">
        <i class="fa-solid ${hasLoaded ? "fa-filter" : "fa-chalkboard"}" aria-hidden="true"></i>
        <h3>${hasLoaded ? "No assignments match your filters" : "No active teaching assignments yet"}</h3>
        <p>${
          hasLoaded
            ? "Try clearing your search query or switching role, class, subject, or year filters."
            : "Once an administrator assigns classes and subjects to your account, they will appear here."
        }</p>
        ${
          hasLoaded
            ? '<button type="button" id="emptyResetAssignmentsBtn" class="ma-clear-btn" data-no-auto-icon="true"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i><span>Reset Filters</span></button>'
            : ""
        }
      </div>`;
    return;
  }

  gridContainer.innerHTML = assignments
    .map((item) => buildMyAssignmentCardHtml(item, escapeMaHtml))
    .join("");
}

function populateFilterDropdowns(assignments) {
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");
  const yearSelect = document.getElementById("filterAcademicYear");

  const { subjects, classes, academicYears } = collectAssignmentFilterOptions(assignments);

  if (subjectSelect) {
    const prev = subjectSelect.value;
    populateOptions(subjectSelect, subjects, "All Subjects");
    if (prev && [...subjectSelect.options].some((o) => o.value === prev)) {
      subjectSelect.value = prev;
    }
  }
  if (classSelect) {
    const prev = classSelect.value;
    populateOptions(classSelect, classes, "All Classes");
    if (prev && [...classSelect.options].some((o) => o.value === prev)) {
      classSelect.value = prev;
    }
  }
  if (yearSelect) {
    const prev = yearSelect.value;
    populateOptions(yearSelect, academicYears, "All Years");
    if (prev && [...yearSelect.options].some((o) => o.value === prev)) {
      yearSelect.value = prev;
    }
  }
}

function populateOptions(selectElem, entries, defaultText) {
  selectElem.replaceChildren(new Option(defaultText, ""));
  entries.forEach(([id, label]) => {
    selectElem.add(new Option(String(label || ""), String(id || "")));
  });
}

function applyAssignmentFilters() {
  const searchInput = document.getElementById("teacherSearchInput");
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");
  const yearSelect = document.getElementById("filterAcademicYear");

  const filtered = filterMyAssignments(myAssignments, {
    query: searchInput?.value || "",
    subjectId: subjectSelect?.value || "",
    classId: classSelect?.value || "",
    academicYearId: yearSelect?.value || "",
    roleType: activeAssignmentRoleFilter,
  });

  renderScheduleCards(filtered);
}

function resetAllAssignmentFilters() {
  activeAssignmentRoleFilter = "all";
  const searchInput = document.getElementById("teacherSearchInput");
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");
  const yearSelect = document.getElementById("filterAcademicYear");

  if (searchInput) searchInput.value = "";
  if (subjectSelect) subjectSelect.value = "";
  if (classSelect) classSelect.value = "";
  if (yearSelect) yearSelect.value = "";

  document.querySelectorAll("[data-ma-role]").forEach((btn) => {
    const isAll = btn.dataset.maRole === "all";
    btn.classList.toggle("is-active", isAll);
    btn.setAttribute("aria-selected", String(isAll));
  });

  applyAssignmentFilters();
}

function bindFilterEvents() {
  if (document.body.dataset.maFiltersBound === "true") return;
  document.body.dataset.maFiltersBound = "true";

  document.getElementById("teacherSearchInput")?.addEventListener("input", applyAssignmentFilters);
  document.getElementById("filterSubject")?.addEventListener("change", applyAssignmentFilters);
  document.getElementById("filterClass")?.addEventListener("change", applyAssignmentFilters);
  document.getElementById("filterAcademicYear")?.addEventListener("change", applyAssignmentFilters);
  document.getElementById("clearAssignmentFilters")?.addEventListener("click", resetAllAssignmentFilters);

  document.querySelectorAll("[data-ma-role]").forEach((chip) => {
    chip.addEventListener("click", () => {
      activeAssignmentRoleFilter = chip.dataset.maRole || "all";
      document.querySelectorAll("[data-ma-role]").forEach((btn) => {
        const isActive = btn === chip;
        btn.classList.toggle("is-active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      });
      applyAssignmentFilters();
    });
  });

  document.getElementById("assignmentsGrid")?.addEventListener("click", (event) => {
    if (event.target.closest("#emptyResetAssignmentsBtn")) {
      resetAllAssignmentFilters();
    }
  });
}
