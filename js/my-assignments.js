let myAssignments = [];
let assignmentsCacheKey = null;
let assignmentsUserId = null;
let assignmentsRefreshTimer = null;

document.addEventListener("DOMContentLoaded", async () => {
  const gridContainer = document.getElementById("assignmentsGrid");

  try {
    const client = window.supabaseClient || supabaseClient;
    const authContext = await window.getAuthContext?.(true);
    const user = authContext?.user;

    if (!user) {
      gridContainer.innerHTML = `<p class="error-state">Authentication required.</p>`;
      return;
    }
    if (String(authContext.profile?.role || "").toLowerCase() !== "teacher") {
      window.PageDataCache?.remove(`my-assignments:${user.id}`);
      gridContainer.innerHTML = `<p class="error-state">This page is only available to teachers.</p>`;
      return;
    }

    assignmentsCacheKey = `my-assignments:${user.id}`;
    assignmentsUserId = user.id;
    const cachedAssignments = window.PageDataCache?.get(assignmentsCacheKey);
    if (Array.isArray(cachedAssignments)) renderAssignments(cachedAssignments);
    else showAssignmentsLoading();

    bindFilterEvents();
    window.bindPageRefreshButton?.("refreshAssignmentsBtn", async () => {
      window.PageDataCache?.remove(assignmentsCacheKey);
      await refreshMyAssignments();
    });
    subscribeToAssignmentChanges(client, user.id);
    await refreshMyAssignments({ silent: Array.isArray(cachedAssignments) });
  } catch (err) {
    console.error("Unexpected error:", err);
    gridContainer.innerHTML = `<p class="error-state">Failed to load schedule.</p>`;
  }
});

function showAssignmentsLoading() {
  const gridContainer = document.getElementById("assignmentsGrid");
  if (gridContainer) gridContainer.innerHTML = `
    <div style="text-align: center; justify-content: center; padding: 2rem; color: #64748b;">
      <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
      <p>Loading assignments...</p>
    </div>`;
}

function renderAssignments(assignments) {
  myAssignments = assignments || [];
  populateFilterDropdowns(myAssignments);
  renderScheduleCards(myAssignments);
}

async function refreshMyAssignments({ silent = false } = {}) {
  if (!assignmentsCacheKey) return;
  const userId = assignmentsUserId;
  try {
    const { data, error } = await (window.supabaseClient || supabaseClient)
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
      if (gridContainer) gridContainer.innerHTML = `<p class="error-state">Error loading assignments.</p>`;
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
  channel = client.channel(`my-assignments:${userId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "teacher_assignments",
      filter: `teacher_id=eq.${userId}`,
    }, scheduleRefresh)
    .on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${userId}`,
    }, async () => {
      const authContext = await window.getAuthContext?.(true);
      if (String(authContext?.profile?.role || "").toLowerCase() !== "teacher") {
        window.PageDataCache?.remove(assignmentsCacheKey);
        myAssignments = [];
        const gridContainer = document.getElementById("assignmentsGrid");
        if (gridContainer) gridContainer.innerHTML = `<p class="error-state">This page is only available to teachers.</p>`;
        void client.removeChannel(channel);
      } else {
        scheduleRefresh();
      }
    })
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

  if (!assignments || assignments.length === 0) {
    gridContainer.innerHTML = `<p class="empty-state">You currently have no assigned subjects or classes.</p>`;
    return;
  }

  gridContainer.innerHTML = assignments
    .map((item) => {
      const isClassTeacher = item.is_class_teacher;
      const subjectName = item.subjects?.name || "Unassigned Subject";
      const className = item.classes?.name || "N/A";
      const yearName = item.academic_years?.year_label || "Current Session";

      return `
        <div class="assignment-card">
          <div>
            <div class="card-top">
              <h3 class="subject-title">${escapeHTML(subjectName)}</h3>
              <span class="class-badge">${escapeHTML(className)}</span>
            </div>

            <div class="role-tag ${isClassTeacher ? "class-teacher" : "subject-teacher"}">
              <i class="fa-solid ${isClassTeacher ? "fa-star" : "fa-book-open"}"></i>
              ${isClassTeacher ? "Class Teacher" : "Subject Teacher"}
            </div>

            <div class="card-details">
              <div class="detail-item">
                <i class="fa-solid fa-calendar-day"></i>
                <span>${escapeHTML(yearName)}</span>
              </div>
              ${
                item.description
                  ? `
                <div class="detail-item">
                  <i class="fa-solid fa-align-left"></i>
                  <span>${escapeHTML(item.description || "")}</span>
                </div>
              `
                  : ""
              }
            </div>
          </div>

          <div class="card-actions">
            <a href="attendance.html?class=${encodeURIComponent(className)}" class="card-btn">
              Attendance
            </a>
            <a href="grades.html?class=${encodeURIComponent(className)}&subject=${encodeURIComponent(subjectName)}" class="card-btn primary">
              Enter Grades
            </a>
          </div>
        </div>
      `;
    })
    .join("");
}

function populateFilterDropdowns(assignments) {
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");

  if (!subjectSelect || !classSelect) return;

  const subjects = new Map();
  const classes = new Map();

  assignments.forEach((item) => {
    if (item.subjects) subjects.set(item.subjects.id, item.subjects.name);
    if (item.classes) classes.set(item.classes.id, item.classes.name);
  });

  populateOptions(subjectSelect, subjects, "All Subjects");
  populateOptions(classSelect, classes, "All Classes");
}

function populateOptions(selectElem, mapData, defaultText) {
  selectElem.replaceChildren(new Option(defaultText, ""));
  mapData.forEach((label, id) => {
    selectElem.add(new Option(String(label ?? ""), String(id ?? "")));
  });
}

function bindFilterEvents() {
  const searchInput = document.getElementById("teacherSearchInput");
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");

  const applyFilters = () => {
    const query = searchInput ? searchInput.value.toLowerCase().trim() : "";
    const selectedSubject = subjectSelect ? subjectSelect.value : "";
    const selectedClass = classSelect ? classSelect.value : "";

    const filtered = myAssignments.filter((item) => {
      const matchQuery =
        !query ||
        item.subjects?.name?.toLowerCase().includes(query) ||
        item.classes?.name?.toLowerCase().includes(query);

      const matchSubject =
        !selectedSubject || item.subjects?.id === selectedSubject;
      const matchClass = !selectedClass || item.classes?.id === selectedClass;

      return matchQuery && matchSubject && matchClass;
    });

    renderScheduleCards(filtered);
  };

  if (searchInput) searchInput.addEventListener("input", applyFilters);
  if (subjectSelect) subjectSelect.addEventListener("change", applyFilters);
  if (classSelect) classSelect.addEventListener("change", applyFilters);
}
