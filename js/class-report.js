/**
 * class-report.js
 * Generates aggregated class counts, active/inactive distribution,
 * and capacity utilization metrics.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const filterStatus = document.getElementById("filterStatus");
  const filterYear = document.getElementById("filterYear");
  const summaryBody = document.getElementById("classSummaryBody");
  const detailBody = document.getElementById("classDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allClassesData = [];

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });

  // Attach change listeners
  [filterStatus, filterYear].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  // Initial Fetch
  await fetchAndRenderData();

  async function fetchAndRenderData() {
    ReportsCommon.renderLoading(summaryBody, 4, "Loading class metrics...");
    ReportsCommon.renderLoading(detailBody, 6, "Loading class capacities...");

    try {
      let query = client
        .from("classes")
        .select("id, name, school_level, capacity, status, created_at")
        .order("name", { ascending: true });

      const selectedStatus = filterStatus?.value;
      const selectedYear = filterYear?.value;

      if (selectedStatus) query = query.eq("status", selectedStatus);

      const { data: classes, error } = await query;
      if (error) throw error;

      if (!classes || classes.length === 0) {
        allClassesData = [];
        renderSummary([]);
        renderDetails([]);
        return;
      }

      // Start from the current student roster, then remove students whose
      // enrollment for that class and year is terminal.
      let studentQuery = client
        .from("students")
        .select("id, class_id, academic_year_id");

      if (selectedYear) {
        studentQuery = studentQuery.eq("academic_year_id", selectedYear);
      }

      const { data: students, error: studentError } = await studentQuery;
      if (studentError) throw studentError;

      let enrollmentQuery = client
        .from("student_enrollments")
        .select("student_id, class_id, academic_year_id, enrollment_status");
      if (selectedYear) {
        enrollmentQuery = enrollmentQuery.eq("academic_year_id", selectedYear);
      }

      const { data: enrollments, error: enrollmentError } = await enrollmentQuery;
      if (enrollmentError) throw enrollmentError;

      const graduatedEnrollmentKeys = new Set(
        (enrollments || [])
          .filter((enrollment) =>
            String(enrollment.enrollment_status || "").trim().toLowerCase() === "graduated",
          )
          .map((enrollment) =>
            `${enrollment.student_id}:${enrollment.class_id}:${enrollment.academic_year_id}`,
          ),
      );

      const studentCountByClass = new Map();
      (students || []).forEach((s) => {
        const graduatedKey = `${s.id}:${s.class_id}:${s.academic_year_id}`;
        if (s.class_id && !graduatedEnrollmentKeys.has(graduatedKey)) {
          studentCountByClass.set(
            s.class_id,
            (studentCountByClass.get(s.class_id) || 0) + 1,
          );
        }
      });

      // Combine class info
      allClassesData = classes.map((c) => {
        const enrolled = studentCountByClass.get(c.id) || 0;
        const capacity = Number(c.capacity) || 0;
        const utilization =
          capacity > 0 ? (enrolled / capacity) * 100 : 0;

        return {
          ...c,
          enrolled,
          utilization,
        };
      });

      renderSummary(allClassesData);
      renderDetails(allClassesData);
    } catch (err) {
      console.error("Error fetching class report:", err);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load class metrics.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load class roster.</td></tr>`;
      }
    }
  }

  function renderSummary(classes) {
    if (!summaryBody) return;

    if (!classes || classes.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="classes-report-actions-btn btn-print" data-report-fn="printClassReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="classes-report-actions-btn btn-excel" data-report-fn="exportClassReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    const totalClasses = classes.length;
    let activeClasses = 0;
    let inactiveClasses = 0;

    classes.forEach((c) => {
      const st = (c.status || "active").toLowerCase();
      if (st === "active") activeClasses++;
      else inactiveClasses++;
    });

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(totalClasses)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(activeClasses)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(inactiveClasses)}</strong></td>
        <td>
          <button type="button" class="classes-report-actions-btn btn-print" title="Print Report" data-report-fn="printClassReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="classes-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printClassReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="classes-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportClassReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function renderDetails(classes) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${classes.length} ${classes.length === 1 ? "class" : "classes"}`;
    }

    if (!classes || classes.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 6, "No classes match the selected filters.");
      return;
    }

    detailBody.innerHTML = classes
      .map((item) => {
        const className = item.name || "N/A";
        const level = item.school_level || "-";
        const capacity = item.capacity || 0;
        const enrolled = item.enrolled || 0;
        const status = (item.status || "active").toLowerCase();
        const util = Math.min(100, Math.round(item.utilization));

        let progressClass = "";
        if (util >= 95) progressClass = "danger";
        else if (util >= 80) progressClass = "warning";

        return `
          <tr>
            <td><strong>${ReportsCommon.escapeHTML(className)}</strong></td>
            <td style="text-transform: capitalize;">${ReportsCommon.escapeHTML(level)}</td>
            <td>${ReportsCommon.formatNumber(capacity)}</td>
            <td><strong>${ReportsCommon.formatNumber(enrolled)}</strong></td>
            <td>
              <div class="progress-bar-container">
                <div class="progress-bar-fill ${progressClass}" style="width: ${util}%;"></div>
              </div>
              <small>${item.utilization.toFixed(1)}%</small>
            </td>
            <td><span class="status-badge ${status}">${ReportsCommon.escapeHTML(status)}</span></td>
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
    const sheet = document.getElementById("classPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Class Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const logoHtml = school.logo_url
      ? `<img class="cp-logo" src="${esc(school.logo_url)}" alt="${esc(schoolName)} logo" />`
      : "";

    const statusLabel = filterStatus?.selectedOptions?.[0]?.text || "All Statuses";
    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const totalClasses = allClassesData.length;
    let activeClasses = 0;
    let inactiveClasses = 0;
    let totalCapacity = 0;
    let totalEnrolled = 0;

    allClassesData.forEach((c) => {
      const st = (c.status || "active").toLowerCase();
      if (st === "active") activeClasses++;
      else inactiveClasses++;
      totalCapacity += Number(c.capacity) || 0;
      totalEnrolled += Number(c.enrolled) || 0;
    });

    const detailRowsHtml =
      allClassesData.length > 0
        ? allClassesData
            .map((item) => {
              const status = (item.status || "active").toLowerCase();
              const statusClass = status === "active" ? "active" : "inactive";
              const util = Math.min(100, Math.round(item.utilization || 0));
              let progressClass = "";
              if (util >= 95) progressClass = "danger";
              else if (util >= 80) progressClass = "warning";

              return `
                <tr>
                  <td><strong>${esc(item.name || "N/A")}</strong></td>
                  <td style="text-transform: capitalize;">${esc(item.school_level || "-")}</td>
                  <td class="num">${ReportsCommon.formatNumber(item.capacity || 0)}</td>
                  <td class="num"><strong>${ReportsCommon.formatNumber(item.enrolled || 0)}</strong></td>
                  <td>
                    <div class="cp-util-wrap">
                      <div class="cp-util-bar"><div class="cp-util-fill ${progressClass}" style="width: ${util}%;"></div></div>
                      <span>${(item.utilization || 0).toFixed(1)}%</span>
                    </div>
                  </td>
                  <td><span class="cp-pill ${statusClass}">${esc(status)}</span></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="6" class="cp-empty">No classes match the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="cp-header">
        <div class="cp-brand">
          ${logoHtml}
          <div class="cp-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="cp-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="cp-title-block">
          <span class="cp-badge">Class Report</span>
          <h2>Capacity &amp; Enrollment</h2>
          <p class="cp-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="cp-meta-grid">
        <div class="cp-meta-card">
          <span class="cp-meta-label">Status</span>
          <span class="cp-meta-value">${esc(statusLabel)}</span>
        </div>
        <div class="cp-meta-card">
          <span class="cp-meta-label">Academic Year</span>
          <span class="cp-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="cp-meta-card">
          <span class="cp-meta-label">Total Classes</span>
          <span class="cp-meta-value">${ReportsCommon.formatNumber(totalClasses)}</span>
        </div>
      </section>

      <section class="cp-summary-group">
        <p class="cp-section-title">Class Summary</p>
        <div class="cp-kpi-grid">
          <div class="cp-kpi-card is-total">
            <span class="cp-kpi-label">Total Classes</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(totalClasses)}</span>
          </div>
          <div class="cp-kpi-card is-active">
            <span class="cp-kpi-label">Active</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(activeClasses)}</span>
          </div>
          <div class="cp-kpi-card is-inactive">
            <span class="cp-kpi-label">Inactive</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(inactiveClasses)}</span>
          </div>
          <div class="cp-kpi-card is-capacity">
            <span class="cp-kpi-label">Total Capacity</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(totalCapacity)}</span>
          </div>
          <div class="cp-kpi-card is-enrolled">
            <span class="cp-kpi-label">Total Enrolled</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(totalEnrolled)}</span>
          </div>
        </div>
      </section>

      <section>
        <p class="cp-section-title">Classroom Capacity &amp; Enrollment Roster</p>
        <div class="cp-table-wrap">
          <table class="cp-table">
            <thead>
              <tr>
                <th>Class Name</th>
                <th>School Level</th>
                <th class="num">Capacity</th>
                <th class="num">Enrolled Students</th>
                <th>Utilization</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${detailRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="cp-footer">
        <div>
          <span class="cp-prepared-title">Prepared By (tick one):</span>
          <div class="cp-tick-options">
            <span class="cp-tick-option"><span class="cp-tick-box"></span> Admin / Principal</span>
            <span class="cp-tick-option"><span class="cp-tick-box"></span> Academic Dean</span>
          </div>
        </div>
        <div class="cp-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printClassReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("classPrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportClassReport = function () {
    const headers = [
      "Class Name",
      "School Level",
      "Capacity",
      "Enrolled Students",
      "Capacity Utilization (%)",
      "Status",
    ];

    const rows = allClassesData.map((c) => [
      c.name || "N/A",
      c.school_level || "N/A",
      c.capacity || 0,
      c.enrolled || 0,
      (c.utilization || 0).toFixed(1),
      c.status || "active",
    ]);

    ReportsCommon.exportToCSV("Class_Report", headers, rows);
  };
});
