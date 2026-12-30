function getSafeStudentReportPhotoUrl(url) {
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

function getStudentReportInitials(name = "") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function isStudentReportAccountInactive(rawStatus) {
  if (
    typeof window !== "undefined" &&
    typeof window.isAccountExplicitlyInactive === "function"
  ) {
    return window.isAccountExplicitlyInactive(rawStatus);
  }
  return String(rawStatus || "").trim().toLowerCase() === "inactive";
}

function filterStudentReportRows(students = [], filters = {}) {
  const normalizedFilters =
    typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalizedFilters.query || "").trim().toLowerCase();
  const statusFilter = String(normalizedFilters.status || "").trim().toLowerCase();

  return (Array.isArray(students) ? students : []).filter((item) => {
    const isInactive = isStudentReportAccountInactive(item?.profiles?.status);
    if (statusFilter === "active" && isInactive) return false;
    if (statusFilter === "inactive" && !isInactive) return false;

    if (!query) return true;

    const searchable = [
      item?.student_id,
      item?.profiles?.full_name,
      item?.gender,
      item?.classes?.name,
      item?.academic_years?.year_label,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeStudentReportRows(students = []) {
  const rows = Array.isArray(students) ? students : [];
  const totalStudents = rows.length;
  let maleCount = 0;
  let femaleCount = 0;
  let activeCount = 0;
  let inactiveCount = 0;
  const distinctClasses = new Set();

  rows.forEach((s) => {
    const g = String(s?.gender || "").trim().toLowerCase();
    if (g === "male") maleCount++;
    else if (g === "female") femaleCount++;

    if (isStudentReportAccountInactive(s?.profiles?.status)) {
      inactiveCount++;
    } else {
      activeCount++;
    }

    const classKey = s?.class_id || s?.classes?.id || s?.classes?.name;
    if (classKey) distinctClasses.add(String(classKey));
  });

  const activeRate = totalStudents > 0 ? Math.round((activeCount / totalStudents) * 100) : 0;

  return {
    totalStudents,
    maleCount,
    femaleCount,
    activeCount,
    inactiveCount,
    activeRate,
    distinctClassCount: distinctClasses.size,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  const searchInput = document.getElementById("studentSearchInput");
  const filterYear = document.getElementById("filterYear");
  const filterClass = document.getElementById("filterClass");
  const filterGender = document.getElementById("filterGender");
  const filterStatus = document.getElementById("filterStatus");
  const clearFiltersBtn = document.getElementById("clearStudentReportFiltersBtn");
  const scopeChip = document.getElementById("srScopeChip");

  const kpiTotalEl = document.getElementById("srKpiTotal");
  const kpiStatusSubEl = document.getElementById("srKpiStatusSub");
  const kpiGenderSplitEl = document.getElementById("srKpiGenderSplit");
  const kpiGenderSubEl = document.getElementById("srKpiGenderSub");
  const kpiActiveEl = document.getElementById("srKpiActive");
  const kpiActiveSubEl = document.getElementById("srKpiActiveSub");
  const kpiClassesEl = document.getElementById("srKpiClasses");
  const kpiClassesSubEl = document.getElementById("srKpiClassesSub");

  const summaryBody = document.getElementById("studentSummaryBody");
  const detailBody = document.getElementById("studentDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("studentDetailSummaryFooter");

  let allStudentsData = [];
  let visibleStudentsData = [];
  let cachedSchoolProfile = null;

  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });
  ReportsCommon.populateSelect(filterClass, lookups.classes, {
    placeholder: "All Classes",
    valueKey: "id",
    labelKey: "name",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshStudentReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  [filterYear, filterClass, filterGender].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  if (searchInput) {
    searchInput.addEventListener("input", applyLocalFiltersAndRender);
  }
  if (filterStatus) {
    filterStatus.addEventListener("change", applyLocalFiltersAndRender);
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterYear) filterYear.value = "";
      if (filterClass) filterClass.value = "";
      if (filterGender) filterGender.value = "";
      if (filterStatus) filterStatus.value = "";
      await fetchAndRenderData();
    });
  }

  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      searchInput?.value.trim() ||
        filterYear?.value ||
        filterClass?.value ||
        filterGender?.value ||
        filterStatus?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function updateScopeAndMeta(visibleStudents) {
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    const classLabel = filterClass?.value
      ? filterClass.selectedOptions?.[0]?.text || "Selected Class"
      : "All Classes";
    if (scopeChip) {
      scopeChip.textContent = `${yearLabel} · ${classLabel}`;
    }

    const summary = summarizeStudentReportRows(visibleStudents);
    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(summary.totalStudents);
    }
    if (kpiStatusSubEl) {
      kpiStatusSubEl.textContent = `${ReportsCommon.formatNumber(summary.activeCount)} active · ${ReportsCommon.formatNumber(summary.inactiveCount)} inactive`;
    }
    if (kpiGenderSplitEl) {
      kpiGenderSplitEl.textContent = `${ReportsCommon.formatNumber(summary.maleCount)} / ${ReportsCommon.formatNumber(summary.femaleCount)}`;
    }
    if (kpiGenderSubEl) {
      kpiGenderSubEl.textContent = `${ReportsCommon.formatNumber(summary.maleCount)} male · ${ReportsCommon.formatNumber(summary.femaleCount)} female`;
    }
    if (kpiActiveEl) {
      kpiActiveEl.textContent = ReportsCommon.formatNumber(summary.activeCount);
    }
    if (kpiActiveSubEl) {
      kpiActiveSubEl.textContent = `${summary.activeRate}% of visible students`;
    }
    if (kpiClassesEl) {
      kpiClassesEl.textContent = ReportsCommon.formatNumber(summary.distinctClassCount);
    }
    if (kpiClassesSubEl) {
      kpiClassesSubEl.textContent = filterClass?.value
        ? `Filtered to ${classLabel}`
        : "Across current directory filter";
    }

    if (detailFooter) {
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(summary.totalStudents)} ${summary.totalStudents === 1 ? "student" : "students"} (${ReportsCommon.formatNumber(summary.maleCount)} male, ${ReportsCommon.formatNumber(summary.femaleCount)} female · ${ReportsCommon.formatNumber(summary.activeCount)} active, ${ReportsCommon.formatNumber(summary.inactiveCount)} inactive).`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    visibleStudentsData = filterStudentReportRows(allStudentsData, {
      query: searchInput?.value || "",
      status: filterStatus?.value || "",
    });
    updateScopeAndMeta(visibleStudentsData);
    renderSummary(visibleStudentsData);
    renderDetails(visibleStudentsData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
    ReportsCommon.renderLoading(
      summaryBody,
      6,
      "Loading student statistics...",
    );
    ReportsCommon.renderLoading(detailBody, 6, "Loading student roster...");

    try {
      let query = client
        .from("students")
        .select(
          `
          id,
          student_id,
          gender,
          class_id,
          academic_year_id,
          profiles (
            id,
            full_name,
            status,
            photo_url
          ),
          classes (
            id,
            name
          ),
          academic_years (
            id,
            year_label
          )
        `,
        )
        .order("created_at", { ascending: false });

      const selectedYear = filterYear?.value;
      const selectedClass = filterClass?.value;
      const selectedGender = filterGender?.value;

      if (selectedYear) query = query.eq("academic_year_id", selectedYear);
      if (selectedClass) query = query.eq("class_id", selectedClass);
      if (selectedGender) query = query.ilike("gender", selectedGender);

      const { data: students, error } = await query;
      if (error) throw error;

      allStudentsData = students || [];
      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching student reports:", err);
      allStudentsData = [];
      visibleStudentsData = [];
      updateScopeAndMeta([]);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load student statistics.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load student roster.</td></tr>`;
      }
    }
  }

  function renderSummary(students) {
    if (!summaryBody) return;

    const summary = summarizeStudentReportRows(students);

    if (!students || students.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="students-report-actions-btn btn-print" data-report-fn="printStudentReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="students-report-actions-btn btn-excel" data-report-fn="exportStudentReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(summary.totalStudents)}</strong></td>
        <td>${ReportsCommon.formatNumber(summary.maleCount)}</td>
        <td>${ReportsCommon.formatNumber(summary.femaleCount)}</td>
        <td><span style="color: #16a34a; font-weight: 600;">${ReportsCommon.formatNumber(summary.activeCount)}</span></td>
        <td><span style="color: #dc2626; font-weight: 600;">${ReportsCommon.formatNumber(summary.inactiveCount)}</span></td>
        <td>
          <button type="button" class="students-report-actions-btn btn-print" title="Print Report" data-report-fn="printStudentReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="students-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printStudentReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="students-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportStudentReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function renderDetails(students) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(students.length)} ${students.length === 1 ? "student" : "students"}`;
    }

    if (!students || students.length === 0) {
      ReportsCommon.renderEmpty(
        detailBody,
        6,
        "No students match the selected filters.",
      );
      return;
    }

    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = students
      .map((item) => {
        const studentCode = item.student_id || "N/A";
        const studentName = item.profiles?.full_name || "Unknown Student";
        const gender = item.gender || "N/A";
        const normalizedGender = String(gender).trim().toLowerCase();
        const genderClass =
          normalizedGender === "male"
            ? " sr-gender-pill--male"
            : normalizedGender === "female"
              ? " sr-gender-pill--female"
              : "";
        const className = item.classes?.name || "N/A";
        const yearLabel = item.academic_years?.year_label || "N/A";
        const rawStatus = String(item.profiles?.status || "active").trim();
        const isInactive = isStudentReportAccountInactive(rawStatus);
        const statusBadge = isInactive
          ? `<span class="result-badge fail">${esc(rawStatus || "Inactive")}</span>`
          : `<span class="result-badge pass">${esc(rawStatus || "Active")}</span>`;

        const safePhotoUrl = getSafeStudentReportPhotoUrl(item.profiles?.photo_url);
        const avatarHtml = safePhotoUrl
          ? `<img class="sr-avatar" src="${esc(safePhotoUrl)}" alt="" />`
          : `<span class="sr-avatar-fallback" aria-hidden="true">${esc(getStudentReportInitials(studentName))}</span>`;

        return `
          <tr>
            <td><span class="sr-id-pill">${esc(studentCode)}</span></td>
            <td>
              <div class="sr-person-cell">
                ${avatarHtml}
                <strong class="sr-person-name">${esc(studentName)}</strong>
              </div>
            </td>
            <td><span class="sr-gender-pill${genderClass}">${esc(gender)}</span></td>
            <td><span class="sr-class-pill">${esc(className)}</span></td>
            <td><span class="sr-year-pill">${esc(yearLabel)}</span></td>
            <td>${statusBadge}</td>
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
        const safeLogoUrl = getSafeStudentReportPhotoUrl(data.logo_url);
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
    const sheet = document.getElementById("studentPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Student Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeStudentReportPhotoUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="sp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
      : "";

    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const classLabel = filterClass?.selectedOptions?.[0]?.text || "All Classes";
    const genderLabel = filterGender?.selectedOptions?.[0]?.text || "All Genders";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const summary = summarizeStudentReportRows(visibleStudentsData);

    const detailRowsHtml =
      visibleStudentsData.length > 0
        ? visibleStudentsData
            .map((item) => {
              const rawStatus = String(item.profiles?.status || "active").trim();
              const isInactive = isStudentReportAccountInactive(rawStatus);
              const statusClass = isInactive ? "inactive" : "active";
              const statusLabel = rawStatus || (isInactive ? "Inactive" : "Active");
              return `
                <tr>
                  <td><span class="sp-code">${esc(item.student_id || "N/A")}</span></td>
                  <td><strong>${esc(item.profiles?.full_name || "Unknown Student")}</strong></td>
                  <td style="text-transform: capitalize;">${esc(item.gender || "N/A")}</td>
                  <td>${esc(item.classes?.name || "N/A")}</td>
                  <td>${esc(item.academic_years?.year_label || "N/A")}</td>
                  <td><span class="sp-pill ${statusClass}">${esc(statusLabel)}</span></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="6" class="sp-empty">No students match the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="sp-header">
        <div class="sp-brand">
          ${logoHtml}
          <div class="sp-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="sp-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="sp-title-block">
          <span class="sp-badge">Student Report</span>
          <h2>Directory &amp; Roster</h2>
          <p class="sp-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="sp-meta-grid">
        <div class="sp-meta-card">
          <span class="sp-meta-label">Academic Year</span>
          <span class="sp-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="sp-meta-card">
          <span class="sp-meta-label">Class</span>
          <span class="sp-meta-value">${esc(classLabel)}</span>
        </div>
        <div class="sp-meta-card">
          <span class="sp-meta-label">Gender</span>
          <span class="sp-meta-value">${esc(genderLabel)}</span>
        </div>
        <div class="sp-meta-card">
          <span class="sp-meta-label">Total Records</span>
          <span class="sp-meta-value">${ReportsCommon.formatNumber(summary.totalStudents)}</span>
        </div>
      </section>

      <section class="sp-summary-group">
        <p class="sp-section-title">Student Summary</p>
        <div class="sp-kpi-grid">
          <div class="sp-kpi-card is-total">
            <span class="sp-kpi-label">Total Students</span>
            <span class="sp-kpi-value">${ReportsCommon.formatNumber(summary.totalStudents)}</span>
          </div>
          <div class="sp-kpi-card is-male">
            <span class="sp-kpi-label">Male</span>
            <span class="sp-kpi-value">${ReportsCommon.formatNumber(summary.maleCount)}</span>
          </div>
          <div class="sp-kpi-card is-female">
            <span class="sp-kpi-label">Female</span>
            <span class="sp-kpi-value">${ReportsCommon.formatNumber(summary.femaleCount)}</span>
          </div>
          <div class="sp-kpi-card is-active">
            <span class="sp-kpi-label">Active</span>
            <span class="sp-kpi-value">${ReportsCommon.formatNumber(summary.activeCount)}</span>
          </div>
          <div class="sp-kpi-card is-inactive">
            <span class="sp-kpi-label">Inactive</span>
            <span class="sp-kpi-value">${ReportsCommon.formatNumber(summary.inactiveCount)}</span>
          </div>
        </div>
      </section>

      <section>
        <p class="sp-section-title">Student Roster</p>
        <div class="sp-table-wrap">
          <table class="sp-table">
            <thead>
              <tr>
                <th>Student ID</th>
                <th>Student Name</th>
                <th>Gender</th>
                <th>Class</th>
                <th>Academic Year</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${detailRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="sp-footer">
        <div>
          <span class="sp-prepared-title">Prepared By (tick one):</span>
          <div class="sp-tick-options">
            <span class="sp-tick-option"><span class="sp-tick-box"></span> Admin / Principal</span>
            <span class="sp-tick-option"><span class="sp-tick-box"></span> Accountant</span>
          </div>
        </div>
        <div class="sp-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printStudentReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("studentPrintSheet"));
    window.print();
  };

  window.exportStudentReport = function () {
    const headers = [
      "Student ID",
      "Student Name",
      "Gender",
      "Class",
      "Academic Year",
      "Status",
    ];

    const rows = visibleStudentsData.map((s) => [
      s.student_id || "N/A",
      s.profiles?.full_name || "Unknown",
      s.gender || "N/A",
      s.classes?.name || "N/A",
      s.academic_years?.year_label || "N/A",
      s.profiles?.status || "active",
    ]);

    ReportsCommon.exportToCSV("Student_Report", headers, rows);
  };
});
