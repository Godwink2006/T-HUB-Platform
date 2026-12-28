/**
 * subject-report.js
 * Generates aggregated subject metrics, department offerings,
 * and teacher/classroom assignment coverage.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const filterDepartment = document.getElementById("filterDepartment");
  const filterClass = document.getElementById("filterClass");
  const filterYear = document.getElementById("filterYear");
  const summaryBody = document.getElementById("subjectSummaryBody");
  const detailBody = document.getElementById("subjectDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allSubjectsData = [];
  let displayedSubjectsData = [];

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

  // Attach change listeners
  [filterDepartment, filterClass, filterYear].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  // Initial Fetch
  await fetchAndRenderData();

  async function fetchAndRenderData() {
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
        displayedSubjectsData = [];
        renderSummary([]);
        renderDetails([]);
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

      const { data: assignments } = await assignQuery;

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
        const teachersList = assign ? Array.from(assign.teachers) : [];
        const classesList = assign ? Array.from(assign.classes) : [];
        const isAssigned = teachersList.length > 0;

        return {
          ...sub,
          teachersList,
          classesList,
          isAssigned,
        };
      });

      // If user filtered by class, we can prioritize subjects assigned to that class
      let displaySubjects = allSubjectsData;
      if (selectedClass) {
        displaySubjects = allSubjectsData.filter((s) => s.classesList.length > 0);
      }
      displayedSubjectsData = displaySubjects;

      renderSummary(displaySubjects);
      renderDetails(displaySubjects);
    } catch (err) {
      console.error("Error fetching subject report:", err);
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

    const totalSubjects = subjects.length;
    let assignedCount = 0;
    let unassignedCount = 0;

    subjects.forEach((s) => {
      if (s.isAssigned) assignedCount++;
      else unassignedCount++;
    });

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(totalSubjects)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(assignedCount)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(unassignedCount)}</strong></td>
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
      detailCount.textContent = `${subjects.length} ${subjects.length === 1 ? "subject" : "subjects"}`;
    }

    if (!subjects || subjects.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 5, "No subjects found matching the filters.");
      return;
    }

    detailBody.innerHTML = subjects
      .map((item) => {
        const subjectName = item.name || "N/A";
        const department = item.departments?.name || "General";
        const teachersText =
          item.teachersList.length > 0 ? item.teachersList.join(", ") : "-";
        const classesText =
          item.classesList.length > 0 ? item.classesList.join(", ") : "-";

        const badgeClass = item.isAssigned ? "assigned" : "unassigned";
        const badgeLabel = item.isAssigned ? "Assigned" : "Unassigned";

        return `
          <tr>
            <td><strong>${ReportsCommon.escapeHTML(subjectName)}</strong></td>
            <td>${ReportsCommon.escapeHTML(department)}</td>
            <td>${ReportsCommon.escapeHTML(teachersText)}</td>
            <td>${ReportsCommon.escapeHTML(classesText)}</td>
            <td><span class="coverage-badge ${badgeClass}">${badgeLabel}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  let cachedSchoolProfile = null;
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
        if (data.logo_url) {
          const preload = new Image();
          preload.src = data.logo_url;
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
    const logoHtml = school.logo_url
      ? `<img class="subp-logo" src="${esc(school.logo_url)}" alt="${esc(schoolName)} logo" />`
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
    const totalSubjects = subjects.length;
    let assignedCount = 0;
    let unassignedCount = 0;

    subjects.forEach((s) => {
      if (s.isAssigned) assignedCount++;
      else unassignedCount++;
    });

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
          <span class="subp-meta-value">${ReportsCommon.formatNumber(totalSubjects)}</span>
        </div>
      </section>

      <section class="subp-summary-group">
        <p class="subp-section-title">Subject Summary</p>
        <div class="subp-kpi-grid">
          <div class="subp-kpi-card is-total">
            <span class="subp-kpi-label">Total Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(totalSubjects)}</span>
          </div>
          <div class="subp-kpi-card is-assigned">
            <span class="subp-kpi-label">Assigned Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(assignedCount)}</span>
          </div>
          <div class="subp-kpi-card is-unassigned">
            <span class="subp-kpi-label">Unassigned Subjects</span>
            <span class="subp-kpi-value">${ReportsCommon.formatNumber(unassignedCount)}</span>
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

    const rows = allSubjectsData.map((s) => [
      s.name || "N/A",
      s.departments?.name || "General",
      s.teachersList.join(", ") || "None",
      s.classesList.join(", ") || "None",
      s.isAssigned ? "Assigned" : "Unassigned",
    ]);

    ReportsCommon.exportToCSV("Subject_Report", headers, rows);
  };
});
