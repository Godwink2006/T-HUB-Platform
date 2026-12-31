const FRONT_DESK_ALLOWED_ROLES = new Set(["admin", "receptionist"]);
const FRONT_DESK_PAGE_SIZE = 30;
const FRONT_DESK_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRONT_DESK_VISIT_COLUMNS =
  "id, school_id, visitor_name, visitor_phone, visit_purpose, host_profile_id, department, student_id, checked_in_at, checked_out_at, status, notes, created_by, created_at";

function getFrontDeskDateBounds(dateFilter, specificDate = "", now = new Date()) {
  const exactDate = String(specificDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(exactDate)) {
    const [y, m, d] = exactDate.split("-").map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0);
    const end = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
    return {
      startIso: start.toISOString(),
      endIso: end.toISOString(),
    };
  }
  const range = String(dateFilter || "today").trim().toLowerCase();
  if (range === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return { startIso: start.toISOString(), endIso: end.toISOString() };
  }
  if (range === "week") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    return { startIso: start.toISOString(), endIso: null };
  }
  if (range === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
    return { startIso: start.toISOString(), endIso: end.toISOString() };
  }
  return { startIso: null, endIso: null };
}

function buildFrontDeskSearchOrClause(searchText, lookups = {}) {
  const term = String(searchText || "")
    .trim()
    .replace(/[(),*%\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!term) return "";

  const needle = term.toLowerCase();
  const hostEntries =
    lookups.hostById && typeof lookups.hostById.entries === "function"
      ? lookups.hostById.entries()
      : [];
  const studentEntries =
    lookups.studentById && typeof lookups.studentById.entries === "function"
      ? lookups.studentById.entries()
      : [];

  const matchedHostIds = [];
  for (const [id, host] of hostEntries) {
    if (
      FRONT_DESK_UUID_RE.test(String(id || "")) &&
      String(host?.full_name || "").toLowerCase().includes(needle)
    ) {
      matchedHostIds.push(id);
    }
  }

  const matchedStudentIds = [];
  for (const [id, student] of studentEntries) {
    const studentHay = `${student?.full_name || ""} ${student?.student_code || student?.student_id || ""}`.toLowerCase();
    if (
      FRONT_DESK_UUID_RE.test(String(id || "")) &&
      studentHay.includes(needle)
    ) {
      matchedStudentIds.push(id);
    }
  }

  const clauses = [
    `visitor_name.ilike.%${term}%`,
    `visitor_phone.ilike.%${term}%`,
    `visit_purpose.ilike.%${term}%`,
    `department.ilike.%${term}%`,
    `notes.ilike.%${term}%`,
  ];
  if (matchedHostIds.length > 0 && matchedHostIds.length <= 60) {
    clauses.push(`host_profile_id.in.(${matchedHostIds.join(",")})`);
  }
  if (matchedStudentIds.length > 0 && matchedStudentIds.length <= 60) {
    clauses.push(`student_id.in.(${matchedStudentIds.join(",")})`);
  }
  return clauses.join(",");
}

function computeFrontDeskPaginationState(
  page,
  totalCount,
  pageSize = FRONT_DESK_PAGE_SIZE,
) {
  const safeTotal = Math.max(0, Number(totalCount) || 0);
  const safePageSize = Math.max(1, Number(pageSize) || FRONT_DESK_PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const safePage = Math.min(Math.max(0, Number(page) || 0), pageCount - 1);
  const firstRow = safeTotal ? safePage * safePageSize + 1 : 0;
  const lastRow = safeTotal ? Math.min((safePage + 1) * safePageSize, safeTotal) : 0;
  return {
    page: safePage,
    pageSize: safePageSize,
    pageCount,
    totalCount: safeTotal,
    firstRow,
    lastRow,
    hasPrevious: safePage > 0,
    hasNext: safePage + 1 < pageCount,
  };
}

function escapeFrontDeskHtml(value) {
  if (typeof window !== "undefined" && typeof window.escapeHTML === "function") {
    return window.escapeHTML(value);
  }
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getLocalDateIsoKey(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isVisitInDateWindow(visit, dateFilter, now = new Date(), specificDate = "") {
  const exactDate = String(specificDate || "").trim();
  const checkedIn = new Date(visit?.checked_in_at || visit?.created_at || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(exactDate)) {
    if (Number.isNaN(checkedIn.getTime())) return false;
    return getLocalDateIsoKey(checkedIn) === exactDate;
  }
  if (!dateFilter || dateFilter === "all" || dateFilter === "custom") return true;
  if (Number.isNaN(checkedIn.getTime())) return false;

  if (dateFilter === "today") {
    return getLocalDateIsoKey(checkedIn) === getLocalDateIsoKey(now);
  }
  if (dateFilter === "week") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    return checkedIn >= start;
  }
  if (dateFilter === "month") {
    return (
      checkedIn.getFullYear() === now.getFullYear() &&
      checkedIn.getMonth() === now.getMonth()
    );
  }
  return true;
}

function formatFrontDeskStudentLabel(student) {
  if (!student) return "";
  const fullName = String(student.full_name || "Student").trim() || "Student";
  const studentCode = String(
    student.student_code || student.student_id || "",
  ).trim();
  return studentCode ? `${fullName} (${studentCode})` : fullName;
}

function filterFrontDeskVisits(visits, filters = {}, lookups = {}, now = new Date()) {
  const search = String(filters.search || "").trim().toLowerCase();
  const status = String(filters.status || "all").trim().toLowerCase();
  const dateFilter = String(filters.dateRange || "today").trim().toLowerCase();
  const hostMap = lookups.hostById instanceof Map ? lookups.hostById : new Map();
  const studentMap = lookups.studentById instanceof Map ? lookups.studentById : new Map();

  return (visits || []).filter((visit) => {
    const visitStatus = String(visit?.status || "").toLowerCase();
    if (status && status !== "all" && visitStatus !== status) return false;
    if (!isVisitInDateWindow(visit, dateFilter, now, filters.specificDate)) return false;

    if (!search) return true;
    const hostName = hostMap.get(visit?.host_profile_id)?.full_name || "";
    const studentRecord = studentMap.get(visit?.student_id);
    const studentName = studentRecord?.full_name || "";
    const studentCode =
      studentRecord?.student_code || studentRecord?.student_id || "";
    const haystack = [
      visit?.visitor_name,
      visit?.visitor_phone,
      visit?.visit_purpose,
      visit?.department,
      visit?.notes,
      hostName,
      studentName,
      studentCode,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(search);
  });
}

function summarizeFrontDeskVisits(visits, filteredVisits = visits, now = new Date()) {
  const todayKey = getLocalDateIsoKey(now);
  let checkedInNow = 0;
  let arrivalsToday = 0;
  let checkedOutToday = 0;

  for (const visit of visits || []) {
    if (visit?.status === "checked_in") checkedInNow += 1;
    if (getLocalDateIsoKey(visit?.checked_in_at) === todayKey) {
      arrivalsToday += 1;
    }
    if (
      visit?.status === "checked_out" &&
      getLocalDateIsoKey(visit?.checked_out_at) === todayKey
    ) {
      checkedOutToday += 1;
    }
  }

  return {
    checkedInNow,
    arrivalsToday,
    checkedOutToday,
    matchingCount: Array.isArray(filteredVisits) ? filteredVisits.length : 0,
  };
}

function validateFrontDeskDraft(draft = {}) {
  const visitorName = String(draft.visitorName ?? "").trim();
  const visitorPhone = String(draft.visitorPhone ?? "").trim();
  const visitPurpose = String(draft.visitPurpose ?? "").trim();
  const department = String(draft.department ?? "").trim();
  const notes = String(draft.notes ?? "").trim();
  const hostProfileId = String(draft.hostProfileId ?? "").trim() || null;
  const studentId = String(draft.studentId ?? "").trim() || null;

  if (!visitorName || visitorName.length > 150) {
    return {
      valid: false,
      message: "Enter the visitor's full name (1 to 150 characters).",
    };
  }
  if (visitorPhone.length > 40) {
    return {
      valid: false,
      message: "Visitor phone number must be 40 characters or fewer.",
    };
  }
  if (!visitPurpose || visitPurpose.length > 500) {
    return {
      valid: false,
      message: "Enter the purpose of the visit (1 to 500 characters).",
    };
  }
  if (department.length > 150) {
    return {
      valid: false,
      message: "Department name must be 150 characters or fewer.",
    };
  }
  if (notes.length > 2000) {
    return {
      valid: false,
      message: "Notes must be 2,000 characters or fewer.",
    };
  }

  return {
    valid: true,
    values: {
      visitorName,
      visitorPhone: visitorPhone || null,
      visitPurpose,
      hostProfileId,
      department: department || null,
      studentId,
      notes: notes || null,
    },
  };
}

function buildFrontDeskInsertPayload(values, schoolId, userId) {
  return {
    school_id: schoolId,
    visitor_name: values.visitorName,
    visitor_phone: values.visitorPhone,
    visit_purpose: values.visitPurpose,
    host_profile_id: values.hostProfileId,
    department: values.department,
    student_id: values.studentId,
    status: "checked_in",
    checked_out_at: null,
    notes: values.notes,
    created_by: userId,
  };
}

function frontDeskErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again, then reopen Front Desk.";
  }
  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive. Front desk updates are unavailable until it is reactivated.";
  }
  if (code === "42p01" || /front_desk_visits.*does not exist|relation .* does not exist/.test(diagnostic)) {
    return "The front_desk_visits table has not been applied to this database yet. Run the Front Desk SQL migration first.";
  }
  if (code === "42501" || status === 403 || /row-level security|permission denied|not authorized|access denied/.test(diagnostic)) {
    return action === "load"
      ? "Only active school administrators and receptionists can view the Front Desk visitor log."
      : "You do not have permission to update this visitor record, or the school is inactive.";
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not ${action} visitor records because the connection failed. Check your internet and try again.`;
  }
  return `Could not ${action} visitor records. Please try again.`;
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    const client = window.supabaseClient;
    let currentUser = null;
    let currentProfile = null;
    let allVisits = [];
    let totalMatchingVisits = 0;
    let currentPage = 0;
    let kpiCounts = { checkedInNow: 0, arrivalsToday: 0, checkedOutToday: 0 };
    let latestLoadRequestId = 0;
    let searchDebounceTimer = null;
    let schoolProfile = {};
    let hostById = new Map();
    let studentById = new Map();
    let activeViewVisitId = null;
    let pendingCheckoutVisitId = null;
    let realtimeChannel = null;
    let realtimeTimer = null;

    const el = (id) => document.getElementById(id);

    function showNotice(message, type = "info") {
      const box = el("frontDeskNotice");
      if (!box) return;
      if (!message) {
        box.hidden = true;
        box.textContent = "";
        delete box.dataset.type;
        return;
      }
      box.dataset.type = type;
      box.textContent = message;
      box.hidden = false;
    }

    function setCheckInFeedback(message = "") {
      const box = el("checkInModalFeedback");
      if (!box) return;
      box.textContent = message;
      box.hidden = !message;
      if (message) {
        box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }

    function openModal(modal) {
      if (!modal) return;
      modal.style.display = "flex";
      modal.classList.add("active");
      window.lockBodyScroll?.();
    }

    function closeModal(modal) {
      if (!modal) return;
      modal.style.display = "none";
      modal.classList.remove("active");
      window.unLockBodyScroll?.();
    }

    function formatDateTime(iso) {
      if (!iso) return "—";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return String(iso);
      return new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(date);
    }

    function formatRoleTitle(role) {
      const clean = String(role || "").trim().toLowerCase();
      if (!clean) return "";
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }

    function getActiveFilters() {
      return {
        search: el("frontDeskSearchInput")?.value || "",
        status: el("frontDeskStatusFilter")?.value || "all",
        dateRange: el("frontDeskDateFilter")?.value || "today",
        specificDate: el("frontDeskSpecificDateInput")?.value || "",
      };
    }

    function updateClearFilterButton(filters) {
      const btn = el("clearFrontDeskFiltersBtn");
      if (!btn) return;
      const dirty =
        filters.search.trim() !== "" ||
        filters.status !== "all" ||
        filters.specificDate.trim() !== "" ||
        (filters.dateRange !== "today" && filters.dateRange !== "custom");
      btn.hidden = !dirty;
    }

    function updatePaginationControls() {
      const summaryEl = el("frontDeskPageSummary");
      const prevBtn = el("frontDeskPrevPageBtn");
      const nextBtn = el("frontDeskNextPageBtn");
      const state = computeFrontDeskPaginationState(
        currentPage,
        totalMatchingVisits,
        FRONT_DESK_PAGE_SIZE,
      );

      if (summaryEl) {
        summaryEl.textContent = state.totalCount
          ? `Showing ${state.firstRow}–${state.lastRow} of ${state.totalCount.toLocaleString()} records · Page ${state.page + 1} of ${state.pageCount}`
          : "0 records · Page 1 of 1";
      }
      if (prevBtn) prevBtn.disabled = !state.hasPrevious;
      if (nextBtn) nextBtn.disabled = !state.hasNext;
    }

    function renderVisitList() {
      const tbody = el("frontDeskTableBody");
      if (!tbody) return;
      const filters = getActiveFilters();
      updateClearFilterButton(filters);

      if (el("fdKpiCheckedIn")) el("fdKpiCheckedIn").textContent = String(kpiCounts.checkedInNow);
      if (el("fdKpiToday")) el("fdKpiToday").textContent = String(kpiCounts.arrivalsToday);
      if (el("fdKpiCheckedOutToday")) {
        el("fdKpiCheckedOutToday").textContent = String(kpiCounts.checkedOutToday);
      }
      if (el("fdKpiFiltered")) el("fdKpiFiltered").textContent = String(totalMatchingVisits);
      updatePaginationControls();

      if (!allVisits.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="fd-empty-cell">
              No visitor records match the current filters.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = allVisits
        .map((visit) => {
          const host = hostById.get(visit.host_profile_id);
          const student = studentById.get(visit.student_id);
          const targetLines = [];
          if (host) {
            const roleLabel = formatRoleTitle(host.role);
            targetLines.push(
              `${host.full_name || "Staff"}${roleLabel ? ` (${roleLabel})` : ""}`,
            );
          }
          if (visit.department) targetLines.push(`Dept: ${visit.department}`);
          if (student) {
            targetLines.push(`Student: ${formatFrontDeskStudentLabel(student)}`);
          }
          if (!targetLines.length) targetLines.push("General Front Office");

          const isCheckedIn = visit.status === "checked_in";
          const statusPill = isCheckedIn
            ? `<span class="fd-status-pill fd-status-pill--in">Checked In</span>`
            : `<span class="fd-status-pill fd-status-pill--out">Checked Out</span>`;

          return `
            <tr data-visit-id="${escapeFrontDeskHtml(visit.id)}">
              <td>
                <span class="fd-visitor-name">${escapeFrontDeskHtml(visit.visitor_name)}</span>
                ${visit.visitor_phone ? `<span class="fd-submeta">${escapeFrontDeskHtml(visit.visitor_phone)}</span>` : ""}
              </td>
              <td>
                <span class="fd-purpose-text">${escapeFrontDeskHtml(visit.visit_purpose)}</span>
                ${visit.notes ? `<span class="fd-notes-preview" title="${escapeFrontDeskHtml(visit.notes)}">${escapeFrontDeskHtml(visit.notes)}</span>` : ""}
              </td>
              <td>
                ${targetLines.map((line, idx) => `<span class="${idx === 0 ? "fd-purpose-text" : "fd-submeta"}">${escapeFrontDeskHtml(line)}</span>`).join("")}
              </td>
              <td>${escapeFrontDeskHtml(formatDateTime(visit.checked_in_at))}</td>
              <td>${visit.checked_out_at ? escapeFrontDeskHtml(formatDateTime(visit.checked_out_at)) : '<span class="fd-submeta">Still on campus</span>'}</td>
              <td>${statusPill}</td>
              <td>
                <div class="fd-row-actions">
                  <button
                    type="button"
                    class="fd-row-btn fd-row-btn--view"
                    data-fd-action="view"
                    data-visit-id="${escapeFrontDeskHtml(visit.id)}"
                  >
                    <i class="fa-solid fa-eye" aria-hidden="true"></i> View
                  </button>
                  ${
                    isCheckedIn
                      ? `<button
                          type="button"
                          class="fd-row-btn fd-row-btn--checkout"
                          data-fd-action="checkout"
                          data-visit-id="${escapeFrontDeskHtml(visit.id)}"
                        >
                          <i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i> Check Out
                        </button>`
                      : ""
                  }
                </div>
              </td>
            </tr>
          `;
        })
        .join("");
    }

    async function loadFormLookups(schoolId) {
      const [profilesRes, frontDeskStudentsRes, departmentsRes, schoolRes] =
        await Promise.all([
          client
            .from("profiles")
            .select("id, full_name, role, status")
            .eq("school_id", schoolId)
            .ilike("status", "active")
            .order("full_name", { ascending: true }),
          typeof client.rpc === "function"
            ? client.rpc("get_front_desk_students")
            : Promise.resolve({ data: null, error: new Error("RPC unavailable") }),
          client
            .from("departments")
            .select("name, status")
            .eq("school_id", schoolId)
            .order("name", { ascending: true }),
          client
            .from("schools")
            .select("school_name, school_motto, logo_url, address, city, country")
            .eq("id", schoolId)
            .maybeSingle(),
        ]);

      const fallbackStudents = [];
      if (!profilesRes.error && Array.isArray(profilesRes.data)) {
        hostById = new Map();
        const hosts = [];
        for (const p of profilesRes.data) {
          const role = String(p.role || "").toLowerCase();
          if (["admin", "teacher", "accountant", "librarian", "receptionist"].includes(role)) {
            hostById.set(p.id, p);
            hosts.push(p);
          } else if (role === "student") {
            fallbackStudents.push(p);
          }
        }

        const hostSelect = el("visitHostSelect");
        if (hostSelect) {
          hostSelect.replaceChildren(new Option("General Front Office / No specific host", ""));
          hosts.forEach((h) => {
            hostSelect.add(
              new Option(`${h.full_name || "Staff"} — ${formatRoleTitle(h.role)}`, h.id),
            );
          });
        }
      }

      studentById = new Map();
      const studentOptions = [];
      if (!frontDeskStudentsRes.error && Array.isArray(frontDeskStudentsRes.data)) {
        for (const s of frontDeskStudentsRes.data) {
          studentById.set(s.id, s);
          if (s.is_active !== false) {
            studentOptions.push(s);
          }
        }
      } else {
        for (const s of fallbackStudents) {
          studentById.set(s.id, s);
          studentOptions.push(s);
        }
      }

      const studentSelect = el("visitStudentSelect");
      if (studentSelect) {
        studentSelect.replaceChildren(new Option("No specific student", ""));
        studentOptions.forEach((s) => {
          studentSelect.add(new Option(formatFrontDeskStudentLabel(s), s.id));
        });
      }

      if (!departmentsRes.error && Array.isArray(departmentsRes.data)) {
        const list = el("frontDeskDepartmentList");
        if (list) {
          const activeNames = [
            ...new Set(
              departmentsRes.data
                .filter((d) => String(d.status || "active").toLowerCase() === "active" && d.name)
                .map((d) => d.name.trim()),
            ),
          ];
          if (!activeNames.some((n) => n.toLowerCase() === "front office")) {
            activeNames.unshift("Front Office");
          }
          list.replaceChildren(
            ...activeNames.map((name) => {
              const opt = document.createElement("option");
              opt.value = name;
              return opt;
            }),
          );
        }
      }

      if (!schoolRes.error && schoolRes.data) {
        schoolProfile = schoolRes.data;
      }
    }

    function buildFilteredVisitsQuery(schoolId, filters, { selectOptions } = {}) {
      let query = client
        .from("front_desk_visits")
        .select(FRONT_DESK_VISIT_COLUMNS, selectOptions)
        .eq("school_id", schoolId);

      const status = String(filters.status || "all").trim().toLowerCase();
      if (status === "checked_in" || status === "checked_out") {
        query = query.eq("status", status);
      }

      const { startIso, endIso } = getFrontDeskDateBounds(
        filters.dateRange,
        filters.specificDate,
      );
      if (startIso) query = query.gte("checked_in_at", startIso);
      if (endIso) query = query.lt("checked_in_at", endIso);

      const searchOr = buildFrontDeskSearchOrClause(filters.search, {
        hostById,
        studentById,
      });
      if (searchOr) {
        query = query.or(searchOr);
      }

      return query
        .order("checked_in_at", { ascending: false })
        .order("id", { ascending: false });
    }

    async function loadKpiCounts(schoolId) {
      const { startIso: todayStartIso, endIso: tomorrowStartIso } =
        getFrontDeskDateBounds("today");
      const [checkedInRes, todayRes, checkedOutRes] = await Promise.all([
        client
          .from("front_desk_visits")
          .select("id", { count: "exact", head: true })
          .eq("school_id", schoolId)
          .eq("status", "checked_in"),
        client
          .from("front_desk_visits")
          .select("id", { count: "exact", head: true })
          .eq("school_id", schoolId)
          .gte("checked_in_at", todayStartIso)
          .lt("checked_in_at", tomorrowStartIso),
        client
          .from("front_desk_visits")
          .select("id", { count: "exact", head: true })
          .eq("school_id", schoolId)
          .eq("status", "checked_out")
          .gte("checked_out_at", todayStartIso)
          .lt("checked_out_at", tomorrowStartIso),
      ]);

      return {
        checkedInNow: !checkedInRes.error ? (checkedInRes.count || 0) : kpiCounts.checkedInNow,
        arrivalsToday: !todayRes.error ? (todayRes.count || 0) : kpiCounts.arrivalsToday,
        checkedOutToday: !checkedOutRes.error ? (checkedOutRes.count || 0) : kpiCounts.checkedOutToday,
      };
    }

    async function loadVisits({ silent = false, refreshKpis = true } = {}) {
      if (!currentProfile?.school_id) return;
      const requestId = ++latestLoadRequestId;
      const tbody = el("frontDeskTableBody");
      const filters = getActiveFilters();
      if (!silent && tbody) {
        tbody.innerHTML = `<tr><td colspan="7" class="fd-empty-cell">Loading visitor log...</td></tr>`;
      }

      try {
        const start = currentPage * FRONT_DESK_PAGE_SIZE;
        const end = start + FRONT_DESK_PAGE_SIZE - 1;
        const pageQuery = buildFilteredVisitsQuery(currentProfile.school_id, filters, {
          selectOptions: { count: "exact" },
        }).range(start, end);

        const [pageRes, nextKpis] = await Promise.all([
          pageQuery,
          refreshKpis ? loadKpiCounts(currentProfile.school_id) : Promise.resolve(kpiCounts),
        ]);

        if (requestId !== latestLoadRequestId) return;
        if (pageRes.error) throw pageRes.error;

        const totalCount = pageRes.count ?? (pageRes.data ? pageRes.data.length : 0);
        const pageCount = Math.max(1, Math.ceil(totalCount / FRONT_DESK_PAGE_SIZE));
        if (totalCount > 0 && currentPage >= pageCount) {
          currentPage = pageCount - 1;
          return loadVisits({ silent: true, refreshKpis: false });
        }

        allVisits = pageRes.data || [];
        totalMatchingVisits = totalCount;
        kpiCounts = nextKpis;
        showNotice("");
        renderVisitList();
      } catch (err) {
        if (requestId !== latestLoadRequestId) return;
        console.error("Front Desk load error:", err);
        const msg = frontDeskErrorMessage(err, "load");
        totalMatchingVisits = 0;
        allVisits = [];
        updatePaginationControls();
        showNotice(msg, "error");
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="7" class="fd-empty-cell">${escapeFrontDeskHtml(msg)}</td></tr>`;
        }
      }
    }

    function openVisitDetailsModal(visitId) {
      const visit = allVisits.find((item) => item.id === visitId);
      if (!visit) return;
      activeViewVisitId = visit.id;

      const host = hostById.get(visit.host_profile_id);
      const student = studentById.get(visit.student_id);
      const loggedBy = hostById.get(visit.created_by);

      const isCheckedIn = visit.status === "checked_in";
      const statusBadgeHtml = isCheckedIn
        ? `<span class="fd-status-pill fd-status-pill--in">Checked In (On Campus)</span>`
        : `<span class="fd-status-pill fd-status-pill--out">Checked Out</span>`;

      const items = [
        { label: "Visitor Name", value: visit.visitor_name },
        { label: "Phone Number", value: visit.visitor_phone || "Not provided" },
        { label: "Status", html: statusBadgeHtml },
        { label: "Department / Office", value: visit.department || "Front Office" },
        {
          label: "Staff Host",
          value: host ? `${host.full_name} (${formatRoleTitle(host.role)})` : "General Front Office",
        },
        {
          label: "Regarding Student",
          value: student ? formatFrontDeskStudentLabel(student) : "None",
        },
        { label: "Checked In At", value: formatDateTime(visit.checked_in_at) },
        {
          label: "Checked Out At",
          value: visit.checked_out_at ? formatDateTime(visit.checked_out_at) : "Still on campus",
        },
        {
          label: "Logged By",
          value: loggedBy ? `${loggedBy.full_name} (${formatRoleTitle(loggedBy.role)})` : "Front Desk Staff",
        },
      ];

      const body = el("viewVisitBody");
      if (body) {
        body.innerHTML = `
          ${items
            .map(
              (item) => `
            <div class="fd-detail-item">
              <span>${escapeFrontDeskHtml(item.label)}</span>
              <strong>${item.html ? item.html : escapeFrontDeskHtml(item.value)}</strong>
            </div>
          `,
            )
            .join("")}
          <div class="fd-detail-item fd-detail-item--full">
            <span>Visit Purpose</span>
            <strong>${escapeFrontDeskHtml(visit.visit_purpose)}</strong>
          </div>
          <div class="fd-detail-item fd-detail-item--full">
            <span>Notes</span>
            <strong>${escapeFrontDeskHtml(visit.notes || "No notes added.")}</strong>
          </div>
        `;
      }

      openModal(el("viewVisitModal"));
    }

    function requestCheckoutConfirm(visitId) {
      const visit = allVisits.find((item) => item.id === visitId);
      if (!visit || visit.status !== "checked_in") return;
      pendingCheckoutVisitId = visit.id;
      const msgEl = el("checkoutConfirmMessage");
      if (msgEl) {
        msgEl.textContent = `Check out "${visit.visitor_name}" and record their departure time now?`;
      }
      openModal(el("checkoutConfirmModal"));
    }

    async function performCheckout() {
      if (!pendingCheckoutVisitId || !currentProfile?.school_id) return;
      const btn = el("confirmCheckoutBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Checking Out...";
      }

      try {
        const nowIso = new Date().toISOString();
        const { error } = await client
          .from("front_desk_visits")
          .update({ status: "checked_out", checked_out_at: nowIso })
          .eq("id", pendingCheckoutVisitId)
          .eq("school_id", currentProfile.school_id)
          .eq("status", "checked_in");

        if (error) throw error;

        await window.invalidateSupabaseReadCache?.();
        closeModal(el("checkoutConfirmModal"));
        if (activeViewVisitId === pendingCheckoutVisitId) {
          closeModal(el("viewVisitModal"));
          activeViewVisitId = null;
        }
        pendingCheckoutVisitId = null;
        window.showToast?.("Visitor checked out.", "success");
        await loadVisits({ silent: true });
      } catch (err) {
        console.error("Front Desk checkout failed:", err);
        window.showToast?.(frontDeskErrorMessage(err, "check out"), "error");
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Confirm Check Out";
        }
      }
    }

    async function handleCheckInSubmit(event) {
      event.preventDefault();
      if (!currentProfile?.school_id || !currentUser?.id) return;

      const validation = validateFrontDeskDraft({
        visitorName: el("visitorNameInput")?.value,
        visitorPhone: el("visitorPhoneInput")?.value,
        visitPurpose: el("visitPurposeInput")?.value,
        department: el("visitDepartmentInput")?.value,
        hostProfileId: el("visitHostSelect")?.value,
        studentId: el("visitStudentSelect")?.value,
        notes: el("visitNotesInput")?.value,
      });

      if (!validation.valid) {
        setCheckInFeedback(validation.message);
        return;
      }

      setCheckInFeedback("");
      const submitBtn = el("submitCheckInBtn");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Checking In...";
      }

      try {
        const payload = buildFrontDeskInsertPayload(
          validation.values,
          currentProfile.school_id,
          currentUser.id,
        );
        const { error } = await client.from("front_desk_visits").insert([payload]);
        if (error) throw error;

        await window.invalidateSupabaseReadCache?.();
        el("checkInVisitorForm")?.reset();
        closeModal(el("checkInVisitorModal"));
        window.showToast?.("Visitor checked in.", "success");
        currentPage = 0;
        await loadVisits({ silent: true, refreshKpis: true });
      } catch (err) {
        console.error("Front Desk check-in failed:", err);
        setCheckInFeedback(frontDeskErrorMessage(err, "check in"));
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Check In Visitor';
        }
      }
    }

    async function printVisitSheet(singleVisit = null) {
      const sheet = el("frontDeskPrintSheet");
      if (!sheet) {
        window.print();
        return;
      }
      let rows = [];
      if (singleVisit) {
        rows = [singleVisit];
      } else if (totalMatchingVisits <= allVisits.length && currentPage === 0) {
        rows = [...allVisits];
      } else if (currentProfile?.school_id) {
        const printBtn = el("printFrontDeskBtn");
        if (printBtn) printBtn.disabled = true;
        try {
          const { data, error } = await buildFilteredVisitsQuery(
            currentProfile.school_id,
            getActiveFilters(),
          ).limit(1000);
          if (error) throw error;
          rows = data || allVisits;
        } catch (err) {
          console.error("Front Desk print fetch failed:", err);
          window.showToast?.(frontDeskErrorMessage(err, "load"), "error");
          return;
        } finally {
          if (printBtn) printBtn.disabled = false;
        }
      }
      const address = [schoolProfile.address, schoolProfile.city, schoolProfile.country]
        .filter(Boolean)
        .join(", ");
      const safeLogoUrl =
        schoolProfile.logo_url && /^https?:\/\//i.test(schoolProfile.logo_url)
          ? `<img class="fd-print-logo" src="${escapeFrontDeskHtml(schoolProfile.logo_url)}" alt="School logo" />`
          : "";
      const title = singleVisit ? "Visitor Pass &amp; Front Desk Record" : "Front Desk Visitor Log";
      const nowLabel = new Date().toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      });

      sheet.innerHTML = `
        <header class="fd-print-header">
          <div class="fd-print-brand">
            ${safeLogoUrl}
            <div class="fd-print-school">
              <h1>${escapeFrontDeskHtml(schoolProfile.school_name || window.getPlatformBrandName?.() || "T-HUB")}</h1>
              ${schoolProfile.school_motto ? `<p>${escapeFrontDeskHtml(schoolProfile.school_motto)}</p>` : ""}
              ${address ? `<p>${escapeFrontDeskHtml(address)}</p>` : ""}
            </div>
          </div>
          <div>
            <strong>${title}</strong>
          </div>
        </header>
        <div class="fd-print-meta">
          <span>Printed: ${escapeFrontDeskHtml(nowLabel)}</span>
          <span>Prepared by: ${escapeFrontDeskHtml(currentProfile?.full_name || "Front Desk")}</span>
          <span>Total Records: ${rows.length}</span>
        </div>
        <table class="fd-print-table">
          <thead>
            <tr>
              <th>Visitor</th>
              <th>Phone</th>
              <th>Purpose &amp; Notes</th>
              <th>Host / Dept / Student</th>
              <th>Checked In</th>
              <th>Checked Out</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows
                    .map((visit) => {
                      const host = hostById.get(visit.host_profile_id);
                      const student = studentById.get(visit.student_id);
                      const visiting = [
                        host ? host.full_name : "",
                        visit.department || "",
                        student ? `Student: ${formatFrontDeskStudentLabel(student)}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return `
                        <tr>
                          <td><strong>${escapeFrontDeskHtml(visit.visitor_name)}</strong></td>
                          <td>${escapeFrontDeskHtml(visit.visitor_phone || "-")}</td>
                          <td>${escapeFrontDeskHtml(visit.visit_purpose)}${visit.notes ? `<br><small>${escapeFrontDeskHtml(visit.notes)}</small>` : ""}</td>
                          <td>${escapeFrontDeskHtml(visiting || "Front Office")}</td>
                          <td>${escapeFrontDeskHtml(formatDateTime(visit.checked_in_at))}</td>
                          <td>${visit.checked_out_at ? escapeFrontDeskHtml(formatDateTime(visit.checked_out_at)) : "Still on campus"}</td>
                          <td>${visit.status === "checked_in" ? "Checked In" : "Checked Out"}</td>
                        </tr>
                      `;
                    })
                    .join("")
                : '<tr><td colspan="7">No visitor records to print.</td></tr>'
            }
          </tbody>
        </table>
      `;

      window.requestAnimationFrame(() => window.print());
    }

    function subscribeToFrontDeskUpdates(schoolId) {
      if (!client || !schoolId || typeof client.channel !== "function" || realtimeChannel) return;
      realtimeChannel = client
        .channel(`front-desk-visits:${schoolId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "front_desk_visits",
            filter: `school_id=eq.${schoolId}`,
          },
          () => {
            clearTimeout(realtimeTimer);
            realtimeTimer = setTimeout(async () => {
              await window.invalidateSupabaseReadCache?.();
              await loadVisits({ silent: true });
            }, 120);
          },
        )
        .subscribe();

      const cleanup = () => {
        clearTimeout(realtimeTimer);
        clearTimeout(searchDebounceTimer);
        if (!realtimeChannel) return;
        void client.removeChannel(realtimeChannel);
        realtimeChannel = null;
      };
      window.addEventListener("pagehide", cleanup, { once: true });
      window.addEventListener("thub:page-dispose", cleanup, { once: true });
    }

    el("openCheckInModalBtn")?.addEventListener("click", () => {
      setCheckInFeedback("");
      el("checkInVisitorForm")?.reset();
      openModal(el("checkInVisitorModal"));
      el("visitorNameInput")?.focus();
    });

    el("closeCheckInModalBtn")?.addEventListener("click", () =>
      closeModal(el("checkInVisitorModal")),
    );
    el("cancelCheckInModalBtn")?.addEventListener("click", () =>
      closeModal(el("checkInVisitorModal")),
    );
    el("checkInVisitorForm")?.addEventListener("submit", handleCheckInSubmit);

    el("visitPurposePreset")?.addEventListener("change", (event) => {
      const chosen = String(event.target.value || "").trim();
      const input = el("visitPurposeInput");
      if (chosen && input && !input.value.trim()) {
        input.value = chosen;
      }
    });

    const reloadFromFirstPage = () => {
      currentPage = 0;
      void loadVisits({ refreshKpis: false });
    };

    el("frontDeskSearchInput")?.addEventListener("input", () => {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(reloadFromFirstPage, 220);
    });
    el("frontDeskStatusFilter")?.addEventListener("change", reloadFromFirstPage);
    el("frontDeskDateFilter")?.addEventListener("change", (event) => {
      const dateInput = el("frontDeskSpecificDateInput");
      if (event.target.value !== "custom" && dateInput) {
        dateInput.value = "";
      }
      reloadFromFirstPage();
    });
    const handleSpecificDateChange = (event) => {
      const rangeSelect = el("frontDeskDateFilter");
      const chosen = String(event.target.value || "").trim();
      if (rangeSelect) {
        if (chosen) {
          rangeSelect.value = "custom";
        } else if (rangeSelect.value === "custom") {
          rangeSelect.value = "today";
        }
      }
      reloadFromFirstPage();
    };
    el("frontDeskSpecificDateInput")?.addEventListener("change", handleSpecificDateChange);
    el("clearFrontDeskFiltersBtn")?.addEventListener("click", () => {
      clearTimeout(searchDebounceTimer);
      if (el("frontDeskSearchInput")) el("frontDeskSearchInput").value = "";
      if (el("frontDeskStatusFilter")) el("frontDeskStatusFilter").value = "all";
      if (el("frontDeskDateFilter")) el("frontDeskDateFilter").value = "today";
      if (el("frontDeskSpecificDateInput")) el("frontDeskSpecificDateInput").value = "";
      reloadFromFirstPage();
    });

    el("frontDeskPrevPageBtn")?.addEventListener("click", () => {
      if (currentPage <= 0) return;
      currentPage -= 1;
      void loadVisits({ refreshKpis: false });
    });
    el("frontDeskNextPageBtn")?.addEventListener("click", () => {
      const pagination = computeFrontDeskPaginationState(
        currentPage,
        totalMatchingVisits,
        FRONT_DESK_PAGE_SIZE,
      );
      if (!pagination.hasNext) return;
      currentPage += 1;
      void loadVisits({ refreshKpis: false });
    });

    el("frontDeskTableBody")?.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-fd-action][data-visit-id]");
      if (!btn) return;
      const visitId = btn.dataset.visitId;
      if (btn.dataset.fdAction === "view") openVisitDetailsModal(visitId);
      if (btn.dataset.fdAction === "checkout") requestCheckoutConfirm(visitId);
    });

    el("closeViewVisitModalBtn")?.addEventListener("click", () =>
      closeModal(el("viewVisitModal")),
    );
    el("closeViewVisitFooterBtn")?.addEventListener("click", () =>
      closeModal(el("viewVisitModal")),
    );
    el("printSingleVisitBtn")?.addEventListener("click", () => {
      const visit = allVisits.find((item) => item.id === activeViewVisitId) || null;
      printVisitSheet(visit);
    });
    el("printFrontDeskBtn")?.addEventListener("click", () => printVisitSheet(null));

    el("cancelCheckoutConfirmBtn")?.addEventListener("click", () => {
      pendingCheckoutVisitId = null;
      closeModal(el("checkoutConfirmModal"));
    });
    el("confirmCheckoutBtn")?.addEventListener("click", performCheckout);

    ["checkInVisitorModal", "viewVisitModal", "checkoutConfirmModal"].forEach((id) => {
      const modal = el(id);
      modal?.addEventListener("click", (event) => {
        if (event.target === modal) closeModal(modal);
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      for (const id of ["checkoutConfirmModal", "viewVisitModal", "checkInVisitorModal"]) {
        const modal = el(id);
        if (modal && modal.classList.contains("active")) {
          closeModal(modal);
          return;
        }
      }
    });

    (async function initFrontDesk() {
      if (!client) {
        showNotice("The database client is unavailable. Refresh the page and try again.", "error");
        return;
      }

      const authCtx = await window.getAuthContext?.();
      currentUser = authCtx?.user || null;
      currentProfile = authCtx?.profile || null;
      const role = String(currentProfile?.role || "").trim().toLowerCase();

      if (!currentUser || !currentProfile?.school_id) {
        showNotice("Sign in with a valid school account to access the Front Desk log.", "error");
        return;
      }
      if (!FRONT_DESK_ALLOWED_ROLES.has(role)) {
        showNotice("Only active administrators and receptionists can manage the Front Desk log.", "error");
        return;
      }

      window.renderNavigation?.(role);
      window.bindPageRefreshButton?.("refreshFrontDeskBtn", async () => {
        await Promise.all([
          loadFormLookups(currentProfile.school_id),
          loadVisits({ silent: true }),
        ]);
      });

      await loadFormLookups(currentProfile.school_id);
      await loadVisits();
      subscribeToFrontDeskUpdates(currentProfile.school_id);
    })();
  });
}
