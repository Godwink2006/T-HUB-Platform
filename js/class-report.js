/**
 * class-report.js
 * Generates aggregated class counts, active/inactive distribution,
 * and capacity utilization metrics.
 */

function getSafeClassReportLogoUrl(url) {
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

function compareClassNamesNaturally(a, b) {
  const nameA = String(typeof a === "object" ? a?.name || "" : a || "").trim();
  const nameB = String(typeof b === "object" ? b?.name || "" : b || "").trim();
  return nameA.localeCompare(nameB, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function filterClassReportRows(classes = [], filters = {}) {
  const normalizedFilters =
    typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalizedFilters.query || "").trim().toLowerCase();
  const levelFilter = String(normalizedFilters.level || "").trim().toLowerCase();
  const utilFilter = String(normalizedFilters.utilization || "").trim().toLowerCase();

  return (Array.isArray(classes) ? classes : []).filter((item) => {
    const level = String(item?.school_level || "").trim().toLowerCase();
    if (levelFilter && level !== levelFilter) return false;

    const util = Number(item?.utilization) || 0;
    if (utilFilter === "healthy" && util >= 80) return false;
    if (utilFilter === "warning" && (util < 80 || util >= 95)) return false;
    if (utilFilter === "critical" && util < 95) return false;

    if (!query) return true;

    const searchable = [item?.name, item?.school_level]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeClassReportRows(classes = []) {
  const rows = Array.isArray(classes) ? classes : [];
  const totalClasses = rows.length;
  let activeClasses = 0;
  let inactiveClasses = 0;
  let totalCapacity = 0;
  let totalEnrolled = 0;
  let nearCapacityCount = 0;
  let overCapacityCount = 0;

  rows.forEach((c) => {
    const st = String(c?.status || "active").trim().toLowerCase();
    if (st === "active") activeClasses++;
    else inactiveClasses++;

    const capacity = Number(c?.capacity) || 0;
    const enrolled = Number(c?.enrolled) || 0;
    const util = Number(c?.utilization) || 0;

    totalCapacity += capacity;
    totalEnrolled += enrolled;
    if (util >= 80) nearCapacityCount += 1;
    if (capacity > 0 && enrolled > capacity) overCapacityCount += 1;
  });

  const overallUtilization =
    totalCapacity > 0 ? Number(((totalEnrolled / totalCapacity) * 100).toFixed(1)) : 0;
  const avgEnrolledPerClass =
    totalClasses > 0 ? Number((totalEnrolled / totalClasses).toFixed(1)) : 0;
  const availableSeats = Math.max(0, totalCapacity - totalEnrolled);

  return {
    totalClasses,
    activeClasses,
    inactiveClasses,
    totalCapacity,
    totalEnrolled,
    overallUtilization,
    avgEnrolledPerClass,
    nearCapacityCount,
    overCapacityCount,
    availableSeats,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const searchInput = document.getElementById("classSearchInput");
  const filterLevel = document.getElementById("filterLevel");
  const filterStatus = document.getElementById("filterStatus");
  const filterYear = document.getElementById("filterYear");
  const filterUtilization = document.getElementById("filterUtilization");
  const clearFiltersBtn = document.getElementById("clearClassReportFiltersBtn");
  const scopeChip = document.getElementById("crScopeChip");

  const kpiTotalEl = document.getElementById("crKpiTotal");
  const kpiStatusSubEl = document.getElementById("crKpiStatusSub");
  const kpiCapacityEl = document.getElementById("crKpiCapacity");
  const kpiCapacitySubEl = document.getElementById("crKpiCapacitySub");
  const kpiEnrolledEl = document.getElementById("crKpiEnrolled");
  const kpiEnrolledSubEl = document.getElementById("crKpiEnrolledSub");
  const kpiUtilEl = document.getElementById("crKpiUtilization");
  const kpiUtilSubEl = document.getElementById("crKpiUtilSub");

  const summaryBody = document.getElementById("classSummaryBody");
  const detailBody = document.getElementById("classDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("classDetailSummaryFooter");

  let allClassesData = [];
  let visibleClassesData = [];
  let cachedSchoolProfile = null;

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshClassReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  // Attach change listeners
  [filterStatus, filterYear].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  if (searchInput) {
    searchInput.addEventListener("input", applyLocalFiltersAndRender);
  }
  [filterLevel, filterUtilization].forEach((el) => {
    if (el) el.addEventListener("change", applyLocalFiltersAndRender);
  });
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterLevel) filterLevel.value = "";
      if (filterStatus) filterStatus.value = "";
      if (filterYear) filterYear.value = "";
      if (filterUtilization) filterUtilization.value = "";
      await fetchAndRenderData();
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      searchInput?.value.trim() ||
        filterLevel?.value ||
        filterStatus?.value ||
        filterYear?.value ||
        filterUtilization?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function populateLevelSelect(classes) {
    if (!filterLevel) return;
    const previous = filterLevel.value;
    const levels = [
      ...new Set(
        (classes || [])
          .map((c) => String(c?.school_level || "").trim())
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b));

    filterLevel.replaceChildren();
    filterLevel.add(new Option("All Levels", ""));
    levels.forEach((lvl) => {
      filterLevel.add(new Option(lvl, lvl.toLowerCase()));
    });
    if (levels.some((lvl) => lvl.toLowerCase() === previous.toLowerCase())) {
      filterLevel.value = previous.toLowerCase();
    }
  }

  function updateScopeAndMeta(visibleClasses) {
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    const levelLabel = filterLevel?.value
      ? filterLevel.selectedOptions?.[0]?.text || "Selected Level"
      : "All Levels";
    if (scopeChip) {
      scopeChip.textContent = `${yearLabel} · ${levelLabel}`;
    }

    const summary = summarizeClassReportRows(visibleClasses);
    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(summary.totalClasses);
    }
    if (kpiStatusSubEl) {
      kpiStatusSubEl.textContent = `${ReportsCommon.formatNumber(summary.activeClasses)} active · ${ReportsCommon.formatNumber(summary.inactiveClasses)} inactive`;
    }
    if (kpiCapacityEl) {
      kpiCapacityEl.textContent = ReportsCommon.formatNumber(summary.totalCapacity);
    }
    if (kpiCapacitySubEl) {
      kpiCapacitySubEl.textContent = `${ReportsCommon.formatNumber(summary.availableSeats)} seats available`;
    }
    if (kpiEnrolledEl) {
      kpiEnrolledEl.textContent = ReportsCommon.formatNumber(summary.totalEnrolled);
    }
    if (kpiEnrolledSubEl) {
      kpiEnrolledSubEl.textContent = `${summary.avgEnrolledPerClass.toFixed(1)} avg students / class`;
    }
    if (kpiUtilEl) {
      kpiUtilEl.textContent = `${summary.overallUtilization.toFixed(1)}%`;
    }
    if (kpiUtilSubEl) {
      kpiUtilSubEl.textContent = `${ReportsCommon.formatNumber(summary.nearCapacityCount)} classes at 80%+ capacity`;
    }

    if (detailFooter) {
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(summary.totalClasses)} ${summary.totalClasses === 1 ? "class" : "classes"} · ${ReportsCommon.formatNumber(summary.totalEnrolled)} enrolled across ${ReportsCommon.formatNumber(summary.totalCapacity)} total seats (${summary.overallUtilization.toFixed(1)}% utilization).`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    visibleClassesData = filterClassReportRows(allClassesData, {
      query: searchInput?.value || "",
      level: filterLevel?.value || "",
      utilization: filterUtilization?.value || "",
    });
    updateScopeAndMeta(visibleClassesData);
    renderSummary(visibleClassesData);
    renderDetails(visibleClassesData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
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
        populateLevelSelect([]);
        applyLocalFiltersAndRender();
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

      // Combine class info in natural grade order
      allClassesData = classes
        .map((c) => {
          const enrolled = studentCountByClass.get(c.id) || 0;
          const capacity = Number(c.capacity) || 0;
          const utilization =
            capacity > 0 ? (enrolled / capacity) * 100 : 0;

          return {
            ...c,
            enrolled,
            utilization,
          };
        })
        .sort(compareClassNamesNaturally);

      populateLevelSelect(allClassesData);
      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching class report:", err);
      allClassesData = [];
      visibleClassesData = [];
      updateScopeAndMeta([]);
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

    const summary = summarizeClassReportRows(classes);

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

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(summary.totalClasses)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(summary.activeClasses)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(summary.inactiveClasses)}</strong></td>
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
      detailCount.textContent = `${ReportsCommon.formatNumber(classes.length)} ${classes.length === 1 ? "class" : "classes"}`;
    }

    if (!classes || classes.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 6, "No classes match the selected filters.");
      return;
    }

    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = classes
      .map((item) => {
        const className = item.name || "N/A";
        const level = item.school_level || "General";
        const capacity = Number(item.capacity) || 0;
        const enrolled = Number(item.enrolled) || 0;
        const status = (item.status || "active").toLowerCase();
        const statusClass = status === "active" ? "active" : "inactive";
        const rawUtil = Number(item.utilization) || 0;
        const util = Math.min(100, Math.round(rawUtil));

        let progressClass = "";
        let utilLabelClass = "";
        if (rawUtil >= 95) {
          progressClass = "danger";
          utilLabelClass = "is-danger";
        } else if (rawUtil >= 80) {
          progressClass = "warning";
          utilLabelClass = "is-warning";
        }

        return `
          <tr>
            <td><span class="cr-class-pill">${esc(className)}</span></td>
            <td><span class="cr-level-pill">${esc(level)}</span></td>
            <td><span class="cr-seat-pill">${ReportsCommon.formatNumber(capacity)}</span></td>
            <td><span class="cr-seat-pill cr-seat-pill--enrolled">${ReportsCommon.formatNumber(enrolled)}</span></td>
            <td>
              <div class="cr-util-cell">
                <div class="progress-bar-container">
                  <div class="progress-bar-fill ${progressClass}" style="width: ${util}%;"></div>
                </div>
                <span class="cr-util-label ${utilLabelClass}">${rawUtil.toFixed(1)}%</span>
              </div>
            </td>
            <td><span class="status-badge ${statusClass}">${esc(status)}</span></td>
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
        const safeLogoUrl = getSafeClassReportLogoUrl(data.logo_url);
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
    const sheet = document.getElementById("classPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Class Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeClassReportLogoUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="cp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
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

    const summary = summarizeClassReportRows(visibleClassesData);

    const detailRowsHtml =
      visibleClassesData.length > 0
        ? visibleClassesData
            .map((item) => {
              const status = (item.status || "active").toLowerCase();
              const statusClass = status === "active" ? "active" : "inactive";
              const rawUtil = Number(item.utilization) || 0;
              const util = Math.min(100, Math.round(rawUtil));
              let progressClass = "";
              if (rawUtil >= 95) progressClass = "danger";
              else if (rawUtil >= 80) progressClass = "warning";

              return `
                <tr>
                  <td><strong>${esc(item.name || "N/A")}</strong></td>
                  <td style="text-transform: capitalize;">${esc(item.school_level || "-")}</td>
                  <td class="num">${ReportsCommon.formatNumber(item.capacity || 0)}</td>
                  <td class="num"><strong>${ReportsCommon.formatNumber(item.enrolled || 0)}</strong></td>
                  <td>
                    <div class="cp-util-wrap">
                      <div class="cp-util-bar"><div class="cp-util-fill ${progressClass}" style="width: ${util}%;"></div></div>
                      <span>${rawUtil.toFixed(1)}%</span>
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
          <span class="cp-meta-value">${ReportsCommon.formatNumber(summary.totalClasses)}</span>
        </div>
      </section>

      <section class="cp-summary-group">
        <p class="cp-section-title">Class Summary</p>
        <div class="cp-kpi-grid">
          <div class="cp-kpi-card is-total">
            <span class="cp-kpi-label">Total Classes</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(summary.totalClasses)}</span>
          </div>
          <div class="cp-kpi-card is-active">
            <span class="cp-kpi-label">Active</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(summary.activeClasses)}</span>
          </div>
          <div class="cp-kpi-card is-inactive">
            <span class="cp-kpi-label">Inactive</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(summary.inactiveClasses)}</span>
          </div>
          <div class="cp-kpi-card is-capacity">
            <span class="cp-kpi-label">Total Capacity</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(summary.totalCapacity)}</span>
          </div>
          <div class="cp-kpi-card is-enrolled">
            <span class="cp-kpi-label">Total Enrolled</span>
            <span class="cp-kpi-value">${ReportsCommon.formatNumber(summary.totalEnrolled)}</span>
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

    const rows = visibleClassesData.map((c) => [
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
