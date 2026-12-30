/**
 * subject-report.js
 * Generates aggregated subject metrics, department offerings,
 * and teacher/classroom assignment coverage.
 */

function getSafeSubjectReportLogoUrl(url) {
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

function compareSubjectClassNamesNaturally(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function filterSubjectReportRows(subjects = [], filters = {}) {
  const normalizedFilters =
    typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalizedFilters.query || "").trim().toLowerCase();
  const coverage = String(normalizedFilters.coverage || "").trim().toLowerCase();

  return (Array.isArray(subjects) ? subjects : []).filter((item) => {
    const assigned = Boolean(item?.isAssigned);
    if (coverage === "assigned" && !assigned) return false;
    if (coverage === "unassigned" && assigned) return false;

    if (!query) return true;

    const searchable = [
      item?.name,
      item?.description,
      item?.departments?.name,
      ...(Array.isArray(item?.teachersList) ? item.teachersList : []),
      ...(Array.isArray(item?.classesList) ? item.classesList : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeSubjectReportRows(subjects = []) {
  const rows = Array.isArray(subjects) ? subjects : [];
  const totalSubjects = rows.length;
  let assignedCount = 0;
  let unassignedCount = 0;
  const uniqueTeachers = new Set();
  const uniqueClasses = new Set();
  const uniqueDepartments = new Set();

  rows.forEach((s) => {
    if (s?.isAssigned) assignedCount++;
    else unassignedCount++;

    const deptName = s?.departments?.name;
    if (deptName) uniqueDepartments.add(String(deptName));

    (Array.isArray(s?.teachersList) ? s.teachersList : []).forEach((teacherName) => {
      if (teacherName) uniqueTeachers.add(String(teacherName));
    });
    (Array.isArray(s?.classesList) ? s.classesList : []).forEach((className) => {
      if (className) uniqueClasses.add(String(className));
    });
  });

  const coverageRate =
    totalSubjects > 0 ? Math.round((assignedCount / totalSubjects) * 100) : 0;

  return {
    totalSubjects,
    assignedCount,
    unassignedCount,
    coverageRate,
    teacherCount: uniqueTeachers.size,
    classCount: uniqueClasses.size,
    departmentCount: uniqueDepartments.size,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const searchInput = document.getElementById("subjectSearchInput");
  const filterDepartment = document.getElementById("filterDepartment");
  const filterClass = document.getElementById("filterClass");
  const filterYear = document.getElementById("filterYear");
  const filterCoverage = document.getElementById("filterCoverage");
  const clearFiltersBtn = document.getElementById("clearSubjectReportFiltersBtn");
  const scopeChip = document.getElementById("subrScopeChip");

  const kpiTotalEl = document.getElementById("subrKpiTotal");
  const kpiCoverageSubEl = document.getElementById("subrKpiCoverageSub");
  const kpiAssignedEl = document.getElementById("subrKpiAssigned");
  const kpiAssignedSubEl = document.getElementById("subrKpiAssignedSub");
  const kpiUnassignedEl = document.getElementById("subrKpiUnassigned");
  const kpiUnassignedSubEl = document.getElementById("subrKpiUnassignedSub");
  const kpiClassesEl = document.getElementById("subrKpiClasses");
  const kpiClassesSubEl = document.getElementById("subrKpiClassesSub");

  const summaryBody = document.getElementById("subjectSummaryBody");
  const detailBody = document.getElementById("subjectDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("subjectDetailSummaryFooter");

  let allSubjectsData = [];
  let displayedSubjectsData = [];
  let cachedSchoolProfile = null;

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterDepartment, lookups.departments, {
    placeholder: "All Departments",
    valueKey: "id",
    labelKey: "name",
  });
  ReportsCommon.populateSelect(filterClass, lookups.classes, {
    placeholder: "All Classes",
    valueKey: "id",
    labelKey: "name",
  });
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshSubjectReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  // Attach change listeners
  [filterDepartment, filterClass, filterYear].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  if (searchInput) {
    searchInput.addEventListener("input", applyLocalFiltersAndRender);
  }
  if (filterCoverage) {
    filterCoverage.addEventListener("change", applyLocalFiltersAndRender);
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterDepartment) filterDepartment.value = "";
      if (filterClass) filterClass.value = "";
      if (filterYear) filterYear.value = "";
      if (filterCoverage) filterCoverage.value = "";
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
        filterClass?.value ||
        filterYear?.value ||
        filterCoverage?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function updateScopeAndMeta(visibleSubjects) {
    const deptLabel = filterDepartment?.value
      ? filterDepartment.selectedOptions?.[0]?.text || "Selected Department"
      : "All Departments";
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    if (scopeChip) {
      scopeChip.textContent = `${deptLabel} · ${yearLabel}`;
    }

    const summary = summarizeSubjectReportRows(visibleSubjects);
    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(summary.totalSubjects);
    }
    if (kpiCoverageSubEl) {
      kpiCoverageSubEl.textContent = `${summary.coverageRate}% curriculum covered`;
    }
    if (kpiAssignedEl) {
      kpiAssignedEl.textContent = ReportsCommon.formatNumber(summary.assignedCount);
    }
    if (kpiAssignedSubEl) {
      kpiAssignedSubEl.textContent = `${ReportsCommon.formatNumber(summary.teacherCount)} ${summary.teacherCount === 1 ? "teacher" : "teachers"} actively assigned`;
    }
    if (kpiUnassignedEl) {
      kpiUnassignedEl.textContent = ReportsCommon.formatNumber(summary.unassignedCount);
    }
    if (kpiUnassignedSubEl) {
      kpiUnassignedSubEl.textContent = `${ReportsCommon.formatNumber(summary.unassignedCount)} awaiting teacher placement`;
    }
    if (kpiClassesEl) {
      kpiClassesEl.textContent = ReportsCommon.formatNumber(summary.classCount);
    }
    if (kpiClassesSubEl) {
      kpiClassesSubEl.textContent = `Across ${ReportsCommon.formatNumber(summary.departmentCount)} ${summary.departmentCount === 1 ? "department" : "departments"}`;
    }

    if (detailFooter) {
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(summary.totalSubjects)} ${summary.totalSubjects === 1 ? "subject" : "subjects"} · ${ReportsCommon.formatNumber(summary.assignedCount)} assigned · ${ReportsCommon.formatNumber(summary.unassignedCount)} unassigned (${summary.coverageRate}% coverage).`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    const baseSubjects = filterClass?.value
      ? allSubjectsData.filter((s) => s.classesList.length > 0)
      : allSubjectsData;

    displayedSubjectsData = filterSubjectReportRows(baseSubjects, {
      query: searchInput?.value || "",
      coverage: filterCoverage?.value || "",
    });

    updateScopeAndMeta(displayedSubjectsData);
    renderSummary(displayedSubjectsData);
    renderDetails(displayedSubjectsData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
    ReportsCommon.renderLoading(summaryBody, 4, "Loading subject metrics...");
    ReportsCommon.renderLoading(detailBody, 5, "Loading curriculum allocations...");

    try {
      let query = client
        .from("subjects")
        .select(
          `
          id,
          name,
          description,
          status,
          department_id,
          departments (
            id,
            name
          )
        `,
        )
        .order("name", { ascending: true });

      const selectedDepartment = filterDepartment?.value;
      const selectedClass = filterClass?.value;
      const selectedYear = filterYear?.value;

      if (selectedDepartment) query = query.eq("department_id", selectedDepartment);

      const { data: subjects, error } = await query;
      if (error) throw error;

      if (!subjects || subjects.length === 0) {
        allSubjectsData = [];
        applyLocalFiltersAndRender();
        return;
      }

      // Query teacher assignments to check which subjects are assigned
      let assignQuery = client
        .from("teacher_assignments")
        .select(
          `
          id,
          subject_id,
          class_id,
          academic_year_id,
          profiles!teacher_id (
            full_name
          ),
          classes (
            name
          )
        `,
        );

      if (selectedYear) assignQuery = assignQuery.eq("academic_year_id", selectedYear);
      if (selectedClass) assignQuery = assignQuery.eq("class_id", selectedClass);

      const { data: assignments, error: assignError } = await assignQuery;
      if (assignError) {
        console.warn("Could not load subject teacher assignments:", assignError.message);
      }

      // Group assignments by subject_id
      const subjectAssignMap = new Map();
      (assignments || []).forEach((a) => {
        if (!subjectAssignMap.has(a.subject_id)) {
          subjectAssignMap.set(a.subject_id, {
            teachers: new Set(),
            classes: new Set(),
          });
        }
        const entry = subjectAssignMap.get(a.subject_id);
        if (a.profiles?.full_name) entry.teachers.add(a.profiles.full_name);
        if (a.classes?.name) entry.classes.add(a.classes.name);
      });

      // Combine subject data
      allSubjectsData = subjects.map((sub) => {
        const assign = subjectAssignMap.get(sub.id);
        const teachersList = assign
          ? Array.from(assign.teachers).sort((a, b) => a.localeCompare(b))
          : [];
        const classesList = assign
          ? Array.from(assign.classes).sort(compareSubjectClassNamesNaturally)
          : [];
        const isAssigned = teachersList.length > 0;

        return {
          ...sub,
          teachersList,
          classesList,
          isAssigned,
        };
      });

      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching subject report:", err);
      allSubjectsData = [];
      displayedSubjectsData = [];
      updateScopeAndMeta([]);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load subject metrics.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load curriculum allocations.</td></tr>`;
      }
    }
  }

  function renderSummary(subjects) {
    if (!summaryBody) return;

    const summary = summarizeSubjectReportRows(subjects);

    if (!subjects || subjects.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="subjects-report-actions-btn btn-print" data-report-fn="printSubjectReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="subjects-report-actions-btn btn-excel" data-report-fn="exportSubjectReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(summary.totalSubjects)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(summary.assignedCount)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(summary.unassignedCount)}</strong></td>
        <td>
          <button type="button" class="subjects-report-actions-btn btn-print" title="Print Report" data-report-fn="printSubjectReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="subjects-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printSubjectReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="subjects-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportSubjectReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function renderDetails(subjects) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(subjects.length)} ${subjects.length === 1 ? "subject" : "subjects"}`;
    }

    if (!subjects || subjects.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 5, "No subjects found matching the filters.");
      return;
    }

    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = subjects
      .map((item) => {
        const subjectName = item.name || "N/A";
        const description = item.description ? String(item.description).trim() : "";
        const department = item.departments?.name || "General";

        const teachersHtml =
          item.teachersList.length > 0
            ? `<div class="subr-chip-list">${item.teachersList
                .map((teacherName) => `<span class="subr-teacher-chip">${esc(teacherName)}</span>`)
                .join("")}</div>`
            : `<span class="subr-muted-dash">Unassigned</span>`;

        const classesHtml =
          item.classesList.length > 0
            ? `<div class="subr-chip-list">${item.classesList
                .map((className) => `<span class="subr-class-chip">${esc(className)}</span>`)
                .join("")}</div>`
            : `<span class="subr-muted-dash">—</span>`;

        const badgeClass = item.isAssigned ? "assigned" : "unassigned";
        const badgeLabel = item.isAssigned ? "Assigned" : "Unassigned";

        return `
          <tr>
            <td>
              <div class="subr-subject-cell">
                <strong class="subr-subject-name">${esc(subjectName)}</strong>
                ${description ? `<span class="subr-subject-desc">${esc(description)}</span>` : ""}
              </div>
            </td>
            <td><span class="subr-dept-pill">${esc(department)}</span></td>
            <td class="subr-chip-col">${teachersHtml}</td>
            <td class="subr-chip-col">${classesHtml}</td>
            <td><span class="coverage-badge ${badgeClass}">${badgeLabel}</span></td>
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
        const safeLogoUrl = getSafeSubjectReportLogoUrl(data.logo_url);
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
    const sheet = document.getElementById("subjectPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Subject Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeSubjectReportLogoUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="subp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
      : "";

    const deptLabel = filterDepartment?.selectedOptions?.[0]?.text || "All Departments";
    const classLabel = filterClass?.selectedOptions?.[0]?.text || "All Classes";
    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const subjects = displayedSubjectsData;
    const summary = summarizeSubjectReportRows(subjects);

    const detailRowsHtml =
      subjects.length > 0
        ? subjects
            .map((item) => {
              const badgeClass = item.isAssigned ? "assigned" : "unassigned";
              const badgeLabel = item.isAssigned ? "Assigned" : "Unassigned";
              const teachersText =
                item.teachersList.length > 0 ? item.teachersList.join(", ") : "-";
              const classesText =
                item.classesList.length > 0 ? item.classesList.join(", ") : "-";
              return `
                <tr>
                  <td><strong>${esc(item.name || "N/A")}</strong></td>
                  <td>${esc(item.departments?.name || "General")}</td>
                  <td>${esc(teachersText)}</td>
                  <td>${esc(classesText)}</td>
                  <td><span class="subp-pill ${badgeClass}">${badgeLabel}</span></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="5" class="subp-empty">No subjects found matching the filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="subp-header">
        <div class="subp-brand">
          ${logoHtml}
          <div class="subp-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="subp-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="subp-title-block">
          <span class="subp-badge">Subject Report</span>
          <h2>Curriculum &amp; Allocations</h2>
          <p class="subp-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="subp-meta-grid">
        <div class="subp-meta-card">
          <span class="subp-meta-label">Department</span>
          <span class="subp-meta-value">${esc(deptLabel)}</span>
        </div>
        <div class="subp-meta-card">
          <span class="subp-meta-label">Class</span>
          <span class="subp-meta-value">${esc(classLabel)}</span>
        </div>
        <div class="subp-meta-card">
          <span class="subp-meta-label">Academic Year</span>
          <span class="subp-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="subp-meta-card">
          <span class="subp-meta-label">Total Subjects</span>
          <span class="subp-meta-value">${ReportsCommon.formatNumber(summary.totalSubjects)}</span>
        </div>
      </section>

      <section class="subp-summary-group">
        <p class="subp-section-title">Subject Summary</p>
        <div class="subp-kpi-grid">
          <div class="subp-kpi-card is-total">
            <span class="subp-kpi-label">Total Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(summary.totalSubjects)}</span>
          </div>
          <div class="subp-kpi-card is-assigned">
            <span class="subp-kpi-label">Assigned Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(summary.assignedCount)}</span>
          </div>
          <div class="subp-kpi-card is-unassigned">
            <span class="subp-kpi-label">Unassigned Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(summary.unassignedCount)}</span>
          </div>
        </div>
      </section>

      <section>
        <p class="subp-section-title">Subject Curriculum &amp; Teaching Allocations</p>
        <div class="subp-table-wrap">
          <table class="subp-table">
            <thead>
              <tr>
                <th>Subject Name</th>
                <th>Department</th>
                <th>Assigned Teacher(s)</th>
                <th>Assigned Class(es)</th>
                <th>Coverage Status</th>
              </tr>
            </thead>
            <tbody>
              ${detailRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="subp-footer">
        <div>
          <span class="subp-prepared-title">Prepared By (tick one):</span>
          <div class="subp-tick-options">
            <span class="subp-tick-option"><span class="subp-tick-box"></span> Admin / Principal</span>
            <span class="subp-tick-option"><span class="subp-tick-box"></span> Academic Dean</span>
          </div>
        </div>
        <div class="subp-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printSubjectReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("subjectPrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportSubjectReport = function () {
    const headers = [
      "Subject Name",
      "Department",
      "Assigned Teachers",
      "Assigned Classes",
      "Coverage Status",
    ];

    const rows = displayedSubjectsData.map((s) => [
      s.name || "N/A",
      s.departments?.name || "General",
      s.teachersList.join(", ") || "None",
      s.classesList.join(", ") || "None",
      s.isAssigned ? "Assigned" : "Unassigned",
    ]);

    ReportsCommon.exportToCSV("Subject_Report", headers, rows);
  };
});
