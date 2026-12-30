/**
 * teacher-reports.js
 * Generates aggregated faculty metrics, active/inactive ratios,
 * subjects/classes assigned, and weekly timetable lesson workloads.
 */

function getSafeTeacherReportPhotoUrl(url) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? trimmed : "";
  } catch {
    return "";
  }
}

function getTeacherReportInitials(name = "") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "TR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function filterTeacherReportRows(teachers = [], filters = {}) {
  const normalizedFilters =
    typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalizedFilters.query || "").trim().toLowerCase();
  const workload = String(normalizedFilters.workload || "").trim().toLowerCase();

  return (Array.isArray(teachers) ? teachers : []).filter((item) => {
    const periods = Number(item?.timetablePeriodsCount) || 0;
    if (workload === "assigned" && periods <= 0) return false;
    if (workload === "unassigned" && periods !== 0) return false;
    if (workload === "heavy" && periods < 15) return false;

    if (!query) return true;

    const searchable = [
      item?.staff_id,
      item?.profiles?.full_name,
      item?.profiles?.email,
      item?.qualification,
      item?.departments?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeTeacherReportRows(teachers = []) {
  const rows = Array.isArray(teachers) ? teachers : [];
  const totalTeachers = rows.length;
  let activeTeachers = 0;
  let inactiveTeachers = 0;
  let totalSubjectsAssigned = 0;
  let totalClassesAssigned = 0;
  let totalPeriods = 0;

  rows.forEach((t) => {
    const st = String(t?.profiles?.status || "active").trim().toLowerCase();
    if (st === "active") activeTeachers++;
    else inactiveTeachers++;

    totalSubjectsAssigned += Number(t?.subjectsAssignedCount) || 0;
    totalClassesAssigned += Number(t?.classesAssignedCount) || 0;
    totalPeriods += Number(t?.timetablePeriodsCount) || 0;
  });

  const activeRate = totalTeachers > 0 ? Math.round((activeTeachers / totalTeachers) * 100) : 0;
  const avgPeriods = totalTeachers > 0 ? Number((totalPeriods / totalTeachers).toFixed(1)) : 0;

  return {
    totalTeachers,
    activeTeachers,
    inactiveTeachers,
    activeRate,
    totalSubjectsAssigned,
    totalClassesAssigned,
    totalPeriods,
    avgPeriods,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const searchInput = document.getElementById("teacherSearchInput");
  const filterDepartment = document.getElementById("filterDepartment");
  const filterStatus = document.getElementById("filterStatus");
  const filterYear = document.getElementById("filterYear");
  const filterWorkload = document.getElementById("filterWorkload");
  const clearFiltersBtn = document.getElementById("clearTeacherReportFiltersBtn");
  const scopeChip = document.getElementById("trScopeChip");

  const kpiTotalEl = document.getElementById("trKpiTotal");
  const kpiStatusSubEl = document.getElementById("trKpiStatusSub");
  const kpiActiveEl = document.getElementById("trKpiActive");
  const kpiActiveSubEl = document.getElementById("trKpiActiveSub");
  const kpiAssignedEl = document.getElementById("trKpiAssigned");
  const kpiAssignedSubEl = document.getElementById("trKpiAssignedSub");
  const kpiPeriodsEl = document.getElementById("trKpiPeriods");
  const kpiPeriodsSubEl = document.getElementById("trKpiPeriodsSub");

  const summaryBody = document.getElementById("teacherSummaryBody");
  const detailBody = document.getElementById("teacherDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("teacherDetailSummaryFooter");

  let allTeachersData = [];
  let visibleTeachersData = [];
  let cachedSchoolProfile = null;

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterDepartment, lookups.departments, {
    placeholder: "All Departments",
    valueKey: "id",
    labelKey: "name",
  });
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshTeacherReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  // Attach change listeners
  [filterDepartment, filterStatus, filterYear].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  if (searchInput) {
    searchInput.addEventListener("input", applyLocalFiltersAndRender);
  }
  if (filterWorkload) {
    filterWorkload.addEventListener("change", applyLocalFiltersAndRender);
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterDepartment) filterDepartment.value = "";
      if (filterStatus) filterStatus.value = "";
      if (filterYear) filterYear.value = "";
      if (filterWorkload) filterWorkload.value = "";
      await fetchAndRenderData();
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      searchInput?.value.trim() ||
        filterDepartment?.value ||
        filterStatus?.value ||
        filterYear?.value ||
        filterWorkload?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function updateScopeAndMeta(visibleTeachers) {
    const deptLabel = filterDepartment?.value
      ? filterDepartment.selectedOptions?.[0]?.text || "Selected Department"
      : "All Departments";
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    if (scopeChip) {
      scopeChip.textContent = `${deptLabel} · ${yearLabel}`;
    }

    const summary = summarizeTeacherReportRows(visibleTeachers);
    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(summary.totalTeachers);
    }
    if (kpiStatusSubEl) {
      kpiStatusSubEl.textContent = `${ReportsCommon.formatNumber(summary.activeTeachers)} active · ${ReportsCommon.formatNumber(summary.inactiveTeachers)} inactive`;
    }
    if (kpiActiveEl) {
      kpiActiveEl.textContent = ReportsCommon.formatNumber(summary.activeTeachers);
    }
    if (kpiActiveSubEl) {
      kpiActiveSubEl.textContent = `${summary.activeRate}% of visible faculty`;
    }
    if (kpiAssignedEl) {
      kpiAssignedEl.textContent = `${ReportsCommon.formatNumber(summary.totalSubjectsAssigned)} / ${ReportsCommon.formatNumber(summary.totalClassesAssigned)}`;
    }
    if (kpiAssignedSubEl) {
      kpiAssignedSubEl.textContent = `${ReportsCommon.formatNumber(summary.totalSubjectsAssigned)} subjects · ${ReportsCommon.formatNumber(summary.totalClassesAssigned)} classes`;
    }
    if (kpiPeriodsEl) {
      kpiPeriodsEl.textContent = ReportsCommon.formatNumber(summary.totalPeriods);
    }
    if (kpiPeriodsSubEl) {
      kpiPeriodsSubEl.textContent = `${summary.avgPeriods.toFixed(1)} avg periods / teacher`;
    }

    if (detailFooter) {
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(summary.totalTeachers)} ${summary.totalTeachers === 1 ? "teacher" : "teachers"} across ${ReportsCommon.formatNumber(summary.totalSubjectsAssigned)} subjects, ${ReportsCommon.formatNumber(summary.totalClassesAssigned)} classes, and ${ReportsCommon.formatNumber(summary.totalPeriods)} weekly periods.`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    visibleTeachersData = filterTeacherReportRows(allTeachersData, {
      query: searchInput?.value || "",
      workload: filterWorkload?.value || "",
    });
    updateScopeAndMeta(visibleTeachersData);
    renderSummary(visibleTeachersData);
    renderDetails(visibleTeachersData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
    ReportsCommon.renderLoading(summaryBody, 7, "Loading teacher metrics...");
    ReportsCommon.renderLoading(detailBody, 7, "Loading faculty workload roster...");

    try {
      let query = client
        .from("teachers")
        .select(
          `
          id,
          staff_id,
          gender,
          qualification,
          department_id,
          departments (
            id,
            name
          ),
          profiles:id (
            id,
            full_name,
            email,
            phone_number,
            status,
            photo_url
          )
        `,
        )
        .order("created_at", { ascending: false });

      const selectedDepartment = filterDepartment?.value;
      const selectedStatus = filterStatus?.value;
      const selectedYear = filterYear?.value;

      if (selectedDepartment) query = query.eq("department_id", selectedDepartment);

      const { data: teachers, error } = await query;
      if (error) throw error;

      let filteredTeachers = teachers || [];

      // Filter by profile status if selected
      if (selectedStatus) {
        filteredTeachers = filteredTeachers.filter((t) => {
          const st = (t.profiles?.status || "active").toLowerCase();
          return st === selectedStatus.toLowerCase();
        });
      }

      if (filteredTeachers.length === 0) {
        allTeachersData = [];
        applyLocalFiltersAndRender();
        return;
      }

      // Fetch teacher assignments
      let assignQuery = client
        .from("teacher_assignments")
        .select("id, teacher_id, subject_id, class_id, academic_year_id, status");

      if (selectedYear) {
        assignQuery = assignQuery.eq("academic_year_id", selectedYear);
      }

      const { data: assignments, error: assignError } = await assignQuery;
      if (assignError) {
        console.warn("Could not load teacher assignments:", assignError.message);
      }

      // Group assignments by teacher_id
      const teacherAssignMap = new Map();
      (assignments || []).forEach((a) => {
        if (!teacherAssignMap.has(a.teacher_id)) {
          teacherAssignMap.set(a.teacher_id, {
            subjects: new Set(),
            classes: new Set(),
          });
        }
        const entry = teacherAssignMap.get(a.teacher_id);
        if (a.subject_id) entry.subjects.add(a.subject_id);
        if (a.class_id) entry.classes.add(a.class_id);
      });

      // Fetch timetable periods taught by teacher
      const { data: lessons, error: lessonsError } = await client
        .from("timetable_lessons")
        .select("id, teacher_id, period_id");
      if (lessonsError) {
        console.warn("Could not load timetable lessons:", lessonsError.message);
      }

      const teacherPeriodsMap = new Map();
      (lessons || []).forEach((l) => {
        if (l.teacher_id) {
          teacherPeriodsMap.set(
            l.teacher_id,
            (teacherPeriodsMap.get(l.teacher_id) || 0) + 1,
          );
        }
      });

      // Build consolidated teacher data
      allTeachersData = filteredTeachers.map((teacher) => {
        const assign = teacherAssignMap.get(teacher.id) || {
          subjects: new Set(),
          classes: new Set(),
        };
        const periodsCount = teacherPeriodsMap.get(teacher.id) || 0;

        return {
          ...teacher,
          subjectsAssignedCount: assign.subjects.size,
          classesAssignedCount: assign.classes.size,
          timetablePeriodsCount: periodsCount,
        };
      });

      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching teacher reports:", err);
      allTeachersData = [];
      visibleTeachersData = [];
      updateScopeAndMeta([]);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load teacher metrics.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load faculty roster.</td></tr>`;
      }
    }
  }

  function renderSummary(teachers) {
    if (!summaryBody) return;

    const summary = summarizeTeacherReportRows(teachers);

    if (!teachers || teachers.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="teachers-report-actions-btn btn-print" data-report-fn="printTeacherReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="teachers-report-actions-btn btn-excel" data-report-fn="exportTeacherReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(summary.totalTeachers)}</strong></td>
        <td><span style="color: #16a34a; font-weight: 600;">${ReportsCommon.formatNumber(summary.activeTeachers)}</span></td>
        <td><span style="color: #dc2626; font-weight: 600;">${ReportsCommon.formatNumber(summary.inactiveTeachers)}</span></td>
        <td><strong>${ReportsCommon.formatNumber(summary.totalSubjectsAssigned)}</strong></td>
        <td><strong>${ReportsCommon.formatNumber(summary.totalClassesAssigned)}</strong></td>
        <td><strong style="color: #2563eb;">${ReportsCommon.formatNumber(summary.totalPeriods)}</strong></td>
        <td>
          <button type="button" class="teachers-report-actions-btn btn-print" title="Print Report" data-report-fn="printTeacherReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="teachers-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printTeacherReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="teachers-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportTeacherReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function renderDetails(teachers) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(teachers.length)} ${teachers.length === 1 ? "teacher" : "teachers"}`;
    }

    if (!teachers || teachers.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 7, "No teachers match the selected filters.");
      return;
    }

    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = teachers
      .map((item) => {
        const staffId = item.staff_id || "N/A";
        const teacherName = item.profiles?.full_name || "Unknown Teacher";
        const department = item.departments?.name || "General";
        const status = (item.profiles?.status || "active").toLowerCase();
        const statusClass = status === "active" ? "active" : "inactive";
        const subMeta = [item.qualification, item.profiles?.email].filter(Boolean).join(" · ");
        const safePhotoUrl = getSafeTeacherReportPhotoUrl(item.profiles?.photo_url);
        const avatarHtml = safePhotoUrl
          ? `<img class="tr-avatar" src="${esc(safePhotoUrl)}" alt="" />`
          : `<span class="tr-avatar-fallback" aria-hidden="true">${esc(getTeacherReportInitials(teacherName))}</span>`;

        const subjectZeroClass = item.subjectsAssignedCount === 0 ? " tr-metric-pill--zero" : "";
        const classZeroClass = item.classesAssignedCount === 0 ? " tr-metric-pill--zero" : "";
        const periodClass =
          item.timetablePeriodsCount > 0 ? " tr-metric-pill--periods" : " tr-metric-pill--zero";

        return `
          <tr>
            <td><span class="tr-staff-pill">${esc(staffId)}</span></td>
            <td>
              <div class="tr-person-cell">
                ${avatarHtml}
                <div class="tr-person-text">
                  <strong class="tr-person-name">${esc(teacherName)}</strong>
                  ${subMeta ? `<span class="tr-person-meta">${esc(subMeta)}</span>` : ""}
                </div>
              </div>
            </td>
            <td><span class="tr-dept-pill">${esc(department)}</span></td>
            <td><span class="status-badge ${statusClass}">${esc(status)}</span></td>
            <td><span class="tr-metric-pill${subjectZeroClass}">${ReportsCommon.formatNumber(item.subjectsAssignedCount)}</span></td>
            <td><span class="tr-metric-pill${classZeroClass}">${ReportsCommon.formatNumber(item.classesAssignedCount)}</span></td>
            <td><span class="tr-metric-pill${periodClass}">${ReportsCommon.formatNumber(item.timetablePeriodsCount)}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  async function getSchoolProfileForPrint() {
    if (cachedSchoolProfile) return cachedSchoolProfile;
    const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
    try {
      let query = client
        .from("schools")
        .select("school_name, school_motto, logo_url, address, city, country");
      query = schoolId ? query.eq("id", schoolId) : query.limit(1);
      const { data, error } = await query.maybeSingle();
      if (!error && data) {
        cachedSchoolProfile = data;
        const safeLogoUrl = getSafeTeacherReportPhotoUrl(data.logo_url);
        if (safeLogoUrl) {
          const preload = new Image();
          preload.src = safeLogoUrl;
        }
        return data;
      }
    } catch (err) {
      console.warn("Could not load school profile for print:", err);
    }
    return {};
  }

  function waitForPrintImages(container, timeoutMs = 2500) {
    if (!container) return Promise.resolve();
    const imgs = [...container.querySelectorAll("img")];
    if (imgs.length === 0) return Promise.resolve();

    return Promise.race([
      Promise.all(
        imgs.map((img) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          return new Promise((resolve) => {
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
          });
        }),
      ),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  function renderPrintSheet(school = {}) {
    const sheet = document.getElementById("teacherPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Teacher Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeTeacherReportPhotoUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="tp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
      : "";

    const deptLabel = filterDepartment?.selectedOptions?.[0]?.text || "All Departments";
    const statusLabel = filterStatus?.selectedOptions?.[0]?.text || "All Statuses";
    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const summary = summarizeTeacherReportRows(visibleTeachersData);

    const detailRowsHtml =
      visibleTeachersData.length > 0
        ? visibleTeachersData
            .map((item) => {
              const status = (item.profiles?.status || "active").toLowerCase();
              const statusClass = status === "active" ? "active" : "inactive";
              return `
                <tr>
                  <td><span class="tp-code">${esc(item.staff_id || "N/A")}</span></td>
                  <td><strong>${esc(item.profiles?.full_name || "Unknown Teacher")}</strong></td>
                  <td>${esc(item.departments?.name || "General")}</td>
                  <td><span class="tp-pill ${statusClass}">${esc(status)}</span></td>
                  <td class="num"><strong>${ReportsCommon.formatNumber(item.subjectsAssignedCount)}</strong></td>
                  <td class="num"><strong>${ReportsCommon.formatNumber(item.classesAssignedCount)}</strong></td>
                  <td class="num"><strong>${ReportsCommon.formatNumber(item.timetablePeriodsCount)}</strong></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="7" class="tp-empty">No teachers match the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="tp-header">
        <div class="tp-brand">
          ${logoHtml}
          <div class="tp-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="tp-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="tp-title-block">
          <span class="tp-badge">Teacher Report</span>
          <h2>Faculty Workload Roster</h2>
          <p class="tp-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="tp-meta-grid">
        <div class="tp-meta-card">
          <span class="tp-meta-label">Department</span>
          <span class="tp-meta-value">${esc(deptLabel)}</span>
        </div>
        <div class="tp-meta-card">
          <span class="tp-meta-label">Status</span>
          <span class="tp-meta-value">${esc(statusLabel)}</span>
        </div>
        <div class="tp-meta-card">
          <span class="tp-meta-label">Academic Year</span>
          <span class="tp-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="tp-meta-card">
          <span class="tp-meta-label">Total Records</span>
          <span class="tp-meta-value">${ReportsCommon.formatNumber(summary.totalTeachers)}</span>
        </div>
      </section>

      <section class="tp-summary-group">
        <p class="tp-section-title">Faculty Summary</p>
        <div class="tp-kpi-grid">
          <div class="tp-kpi-card is-total">
            <span class="tp-kpi-label">Total Teachers</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.totalTeachers)}</span>
          </div>
          <div class="tp-kpi-card is-active">
            <span class="tp-kpi-label">Active Teachers</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.activeTeachers)}</span>
          </div>
          <div class="tp-kpi-card is-inactive">
            <span class="tp-kpi-label">Inactive Teachers</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.inactiveTeachers)}</span>
          </div>
          <div class="tp-kpi-card is-subjects">
            <span class="tp-kpi-label">Total Subjects Assigned</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.totalSubjectsAssigned)}</span>
          </div>
          <div class="tp-kpi-card is-classes">
            <span class="tp-kpi-label">Total Classes Assigned</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.totalClassesAssigned)}</span>
          </div>
          <div class="tp-kpi-card is-periods">
            <span class="tp-kpi-label">Total Timetable Periods</span>
            <span class="tp-kpi-value">${ReportsCommon.formatNumber(summary.totalPeriods)}</span>
          </div>
        </div>
      </section>

      <section>
        <p class="tp-section-title">Faculty Workload Roster</p>
        <div class="tp-table-wrap">
          <table class="tp-table">
            <thead>
              <tr>
                <th>Staff ID</th>
                <th>Teacher Name</th>
                <th>Department</th>
                <th>Status</th>
                <th class="num">Subjects Assigned</th>
                <th class="num">Classes Assigned</th>
                <th class="num">Timetable Periods</th>
              </tr>
            </thead>
            <tbody>
              ${detailRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="tp-footer">
        <div>
          <span class="tp-prepared-title">Prepared By (tick one):</span>
          <div class="tp-tick-options">
            <span class="tp-tick-option"><span class="tp-tick-box"></span> Admin / Principal</span>
            <span class="tp-tick-option"><span class="tp-tick-box"></span> Academic Dean</span>
          </div>
        </div>
        <div class="tp-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printTeacherReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("teacherPrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportTeacherReport = function () {
    const headers = [
      "Staff ID",
      "Teacher Name",
      "Department",
      "Gender",
      "Qualification",
      "Status",
      "Subjects Assigned",
      "Classes Assigned",
      "Timetable Periods",
    ];

    const rows = visibleTeachersData.map((t) => [
      t.staff_id || "N/A",
      t.profiles?.full_name || "Unknown",
      t.departments?.name || "General",
      t.gender || "N/A",
      t.qualification || "N/A",
      t.profiles?.status || "active",
      t.subjectsAssignedCount,
      t.classesAssignedCount,
      t.timetablePeriodsCount,
    ]);

    ReportsCommon.exportToCSV("Teacher_Report", headers, rows);
  };
});
