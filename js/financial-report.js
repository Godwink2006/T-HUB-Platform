/**
 * financial-report.js
 * Generates live executive summary and detailed roster of student fees and school revenues.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const filterYear = document.getElementById("filterYear");
  const filterSemester = document.getElementById("filterSemester");
  const filterClass = document.getElementById("filterClass");
  const summaryBody = document.getElementById("financialSummaryBody");
  const detailBody = document.getElementById("financialDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allFeesData = [];

  function buildDeduplicatedOptions(items, labelKey) {
    const groups = new Map();
    (items || []).forEach((item) => {
      const rawLabel = String(item?.[labelKey] ?? "").trim();
      if (!rawLabel || !item?.id) return;
      const normalized = rawLabel.toLowerCase();
      if (!groups.has(normalized)) {
        groups.set(normalized, {
          key: normalized,
          label: rawLabel,
          ids: [],
        });
      }
      const group = groups.get(normalized);
      if (!group.ids.includes(item.id)) {
        group.ids.push(item.id);
      }
    });
    return [...groups.values()];
  }

  // Initialize filter dropdowns
  const lookups = await ReportsCommon.getLookups();
  const yearOptions = buildDeduplicatedOptions(lookups.academicYears, "year_label");
  const yearIdMap = new Map(yearOptions.map((opt) => [opt.key, opt.ids]));
  ReportsCommon.populateSelect(filterYear, yearOptions, {
    placeholder: "All Academic Years",
    valueKey: "key",
    labelKey: "label",
  });

  let semesterIdMap = new Map();
  function populateSemesterFilter() {
    const selectedYearKey = filterYear?.value || "";
    const selectedYearIds = selectedYearKey ? yearIdMap.get(selectedYearKey) || [] : [];
    const scopedTerms =
      selectedYearIds.length > 0
        ? (lookups.terms || []).filter((t) => selectedYearIds.includes(t.academic_year_id))
        : lookups.terms || [];

    const semesterOptions = buildDeduplicatedOptions(scopedTerms, "name");
    semesterIdMap = new Map(semesterOptions.map((opt) => [opt.key, opt.ids]));

    const previousKey = filterSemester?.value || "";
    const preservedValue = semesterIdMap.has(previousKey) ? previousKey : "";

    ReportsCommon.populateSelect(filterSemester, semesterOptions, {
      placeholder: "All Semesters",
      valueKey: "key",
      labelKey: "label",
      selectedValue: preservedValue,
    });
  }
  populateSemesterFilter();

  const classOptions = buildDeduplicatedOptions(lookups.classes, "name");
  const classIdMap = new Map(classOptions.map((opt) => [opt.key, opt.ids]));
  ReportsCommon.populateSelect(filterClass, classOptions, {
    placeholder: "All Classes",
    valueKey: "key",
    labelKey: "label",
  });

  // Attach change listeners
  if (filterYear) {
    filterYear.addEventListener("change", () => {
      populateSemesterFilter();
      fetchAndRenderData();
    });
  }
  [filterSemester, filterClass].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  // Initial Fetch
  await fetchAndRenderData();

  async function fetchAndRenderData() {
    ReportsCommon.renderLoading(summaryBody, 7, "Loading revenue data...");
    ReportsCommon.renderLoading(detailBody, 8, "Loading fee records...");

    try {
      let query = client
        .from("student_fees")
        .select(
          `
          id,
          total_fees,
          total_paid,
          balance,
          currency_code,
          status,
          student_id,
          class_id,
          academic_year_id,
          term_id,
          classes:class_id ( id, name ),
          terms:term_id ( id, name ),
          academic_years:academic_year_id ( id, year_label )
        `,
        )
        .order("created_at", { ascending: false });

      const selectedYearKey = filterYear?.value;
      const selectedSemesterKey = filterSemester?.value;
      const selectedClassKey = filterClass?.value;

      const yearIds = selectedYearKey ? yearIdMap.get(selectedYearKey) || [] : [];
      const semesterIds = selectedSemesterKey ? semesterIdMap.get(selectedSemesterKey) || [] : [];
      const classIds = selectedClassKey ? classIdMap.get(selectedClassKey) || [] : [];

      if (yearIds.length === 1) query = query.eq("academic_year_id", yearIds[0]);
      else if (yearIds.length > 1) query = query.in("academic_year_id", yearIds);

      if (semesterIds.length === 1) query = query.eq("term_id", semesterIds[0]);
      else if (semesterIds.length > 1) query = query.in("term_id", semesterIds);

      if (classIds.length === 1) query = query.eq("class_id", classIds[0]);
      else if (classIds.length > 1) query = query.in("class_id", classIds);

      const { data: fees, error } = await query;
      if (error) throw error;

      const rawFees = fees || [];

      // Fetch student details and enrollment identity snapshots in parallel
      const studentIds = [
        ...new Set(rawFees.map((fee) => fee.student_id).filter(Boolean)),
      ];

      const studentMap = new Map();
      const enrollmentSnapshotMap = new Map();
      if (studentIds.length > 0) {
        const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
        let snapshotQuery = client
          .from("student_enrollments")
          .select("student_id, student_name_snapshot, student_code_snapshot")
          .in("student_id", studentIds)
          .not("student_name_snapshot", "is", null);
        if (schoolId) {
          snapshotQuery = snapshotQuery.eq("school_id", schoolId);
        }

        const [studentRes, snapshotRes] = await Promise.all([
          client
            .from("students")
            .select("id, student_id, profiles ( full_name )")
            .in("id", studentIds),
          snapshotQuery,
        ]);

        if (!studentRes.error && studentRes.data) {
          studentRes.data.forEach((s) => {
            studentMap.set(s.id, {
              code: s.student_id || "",
              name: s.profiles?.full_name || "",
            });
          });
        }

        if (!snapshotRes.error && snapshotRes.data) {
          snapshotRes.data.forEach((enr) => {
            if (!enrollmentSnapshotMap.has(enr.student_id)) {
              enrollmentSnapshotMap.set(enr.student_id, {
                code: enr.student_code_snapshot || "",
                name: enr.student_name_snapshot || "",
              });
            }
          });
        }
      }

      // Merge student details into fee objects (with enrollment snapshot fallback)
      allFeesData = rawFees.map((f) => {
        const studentInfo = studentMap.get(f.student_id);
        const snapshotInfo = enrollmentSnapshotMap.get(f.student_id);
        return {
          ...f,
          studentCode: studentInfo?.code || snapshotInfo?.code || "N/A",
          studentName: studentInfo?.name || snapshotInfo?.name || "Unknown Student",
        };
      });

      renderSummary(allFeesData);
      renderDetails(allFeesData);
    } catch (err) {
      console.error("Error fetching financial report:", err);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load financial data: ${ReportsCommon.escapeHTML(err.message)}</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load detail records.</td></tr>`;
      }
    }
  }

  function computeSummaryByCurrency(fees) {
    const totalsByCurrency = new Map();
    (fees || []).forEach((f) => {
      const currencyCode = String(f.currency_code || "").trim().toUpperCase();
      if (!totalsByCurrency.has(currencyCode)) {
        totalsByCurrency.set(currencyCode, {
          expectedRevenue: 0,
          collectedRevenue: 0,
          outstandingBalance: 0,
          paidCount: 0,
          partialCount: 0,
          unpaidCount: 0,
        });
      }
      const totals = totalsByCurrency.get(currencyCode);
      totals.expectedRevenue += Number(f.total_fees) || 0;
      totals.collectedRevenue += Number(f.total_paid) || 0;
      totals.outstandingBalance += Number(f.balance) || 0;

      const st = (f.status || "").toLowerCase();
      if (st === "paid") totals.paidCount++;
      else if (st === "partial") totals.partialCount++;
      else totals.unpaidCount++;
    });
    return totalsByCurrency;
  }

  function renderSummary(fees) {
    if (!summaryBody) return;

    if (!fees || fees.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>—</td>
          <td>—</td>
          <td>—</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="financials-record-actions-btn btn-print" data-report-fn="printFinancialReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="financials-record-actions-btn btn-excel" data-report-fn="exportFinancialReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    const totalsByCurrency = computeSummaryByCurrency(fees);

    summaryBody.innerHTML = [...totalsByCurrency.entries()]
      .map(([currencyCode, totals], index) => `
      <tr>
        <td><strong>${ReportsCommon.formatCurrency(totals.expectedRevenue, currencyCode)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatCurrency(totals.collectedRevenue, currencyCode)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatCurrency(totals.outstandingBalance, currencyCode)}</strong></td>
        <td><span class="status-badge paid">${ReportsCommon.formatNumber(totals.paidCount)}</span></td>
        <td><span class="status-badge partial">${ReportsCommon.formatNumber(totals.partialCount)}</span></td>
        <td><span class="status-badge unpaid">${ReportsCommon.formatNumber(totals.unpaidCount)}</span></td>
        <td>${index === 0 ? `
          <button type="button" class="financials-record-actions-btn btn-print" title="Print Report" data-report-fn="printFinancialReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="financials-record-actions-btn btn-pdf" title="Export PDF" data-report-fn="printFinancialReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="financials-record-actions-btn btn-excel" title="Export Excel" data-report-fn="exportFinancialReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        ` : ""}</td>
      </tr>`)
      .join("");
  }

  function renderDetails(fees) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${fees.length} ${fees.length === 1 ? "record" : "records"}`;
    }

    if (!fees || fees.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 8, "No fee records match the selected filters.");
      return;
    }

    detailBody.innerHTML = fees
      .map((item) => {
        const studentCode = item.studentCode || "N/A";
        const studentName = item.studentName || "Unknown Student";
        const className = item.classes?.name || "N/A";
        const semesterName = item.terms?.name || "N/A";
        const totalFee = ReportsCommon.formatCurrency(item.total_fees, item.currency_code);
        const totalPaid = ReportsCommon.formatCurrency(item.total_paid, item.currency_code);
        const balance = ReportsCommon.formatCurrency(item.balance, item.currency_code);
        const status = (item.status || "unpaid").toLowerCase();

        return `
          <tr>
            <td><code>${ReportsCommon.escapeHTML(studentCode)}</code></td>
            <td><strong>${ReportsCommon.escapeHTML(studentName)}</strong></td>
            <td>${ReportsCommon.escapeHTML(className)}</td>
            <td>${ReportsCommon.escapeHTML(semesterName)}</td>
            <td>${totalFee}</td>
            <td style="color: #16a34a; font-weight: 500;">${totalPaid}</td>
            <td style="color: #dc2626; font-weight: 500;">${balance}</td>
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
    const sheet = document.getElementById("financialPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Financial Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const logoHtml = school.logo_url
      ? `<img class="fp-logo" src="${esc(school.logo_url)}" alt="${esc(schoolName)} logo" />`
      : "";

    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const semesterLabel = filterSemester?.selectedOptions?.[0]?.text || "All Semesters";
    const classLabel = filterClass?.selectedOptions?.[0]?.text || "All Classes";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const totalsByCurrency = computeSummaryByCurrency(allFeesData);
    const summaryGroupsHtml =
      totalsByCurrency.size > 0
        ? [...totalsByCurrency.entries()]
            .map(([currencyCode, totals]) => {
              const currencySuffix = currencyCode ? ` (${esc(currencyCode)})` : "";
              return `
                <div class="fp-summary-group">
                  <p class="fp-section-title">Executive Summary${currencySuffix}</p>
                  <div class="fp-kpi-grid">
                    <div class="fp-kpi-card is-expected">
                      <span class="fp-kpi-label">Expected Revenue</span>
                      <span class="fp-kpi-value">${ReportsCommon.formatCurrency(totals.expectedRevenue, currencyCode)}</span>
                    </div>
                    <div class="fp-kpi-card is-collected">
                      <span class="fp-kpi-label">Collected Revenue</span>
                      <span class="fp-kpi-value">${ReportsCommon.formatCurrency(totals.collectedRevenue, currencyCode)}</span>
                    </div>
                    <div class="fp-kpi-card is-balance">
                      <span class="fp-kpi-label">Outstanding Balance</span>
                      <span class="fp-kpi-value">${ReportsCommon.formatCurrency(totals.outstandingBalance, currencyCode)}</span>
                    </div>
                    <div class="fp-kpi-card is-counts">
                      <span class="fp-kpi-label">Student Breakdown</span>
                      <div class="fp-status-pills">
                        <span class="fp-pill paid">${ReportsCommon.formatNumber(totals.paidCount)} Paid</span>
                        <span class="fp-pill partial">${ReportsCommon.formatNumber(totals.partialCount)} Partial</span>
                        <span class="fp-pill unpaid">${ReportsCommon.formatNumber(totals.unpaidCount)} Unpaid</span>
                      </div>
                    </div>
                  </div>
                </div>
              `;
            })
            .join("")
        : `
          <div class="fp-summary-group">
            <p class="fp-section-title">Executive Summary</p>
            <div class="fp-kpi-grid">
              <div class="fp-kpi-card is-expected"><span class="fp-kpi-label">Expected Revenue</span><span class="fp-kpi-value">—</span></div>
              <div class="fp-kpi-card is-collected"><span class="fp-kpi-label">Collected Revenue</span><span class="fp-kpi-value">—</span></div>
              <div class="fp-kpi-card is-balance"><span class="fp-kpi-label">Outstanding Balance</span><span class="fp-kpi-value">—</span></div>
              <div class="fp-kpi-card is-counts"><span class="fp-kpi-label">Student Breakdown</span><span class="fp-kpi-value">0</span></div>
            </div>
          </div>
        `;

    const detailRowsHtml =
      allFeesData.length > 0
        ? allFeesData
            .map((item) => {
              const status = (item.status || "unpaid").toLowerCase();
              return `
                <tr>
                  <td><span class="fp-code">${esc(item.studentCode || "N/A")}</span></td>
                  <td><strong>${esc(item.studentName || "Unknown Student")}</strong></td>
                  <td>${esc(item.classes?.name || "N/A")}</td>
                  <td>${esc(item.terms?.name || "N/A")}</td>
                  <td class="num">${ReportsCommon.formatCurrency(item.total_fees, item.currency_code)}</td>
                  <td class="num collected">${ReportsCommon.formatCurrency(item.total_paid, item.currency_code)}</td>
                  <td class="num balance">${ReportsCommon.formatCurrency(item.balance, item.currency_code)}</td>
                  <td><span class="fp-pill ${esc(status)}">${esc(status)}</span></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="8" class="fp-empty">No fee records match the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="fp-header">
        <div class="fp-brand">
          ${logoHtml}
          <div class="fp-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="fp-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="fp-title-block">
          <span class="fp-badge">Financial Report</span>
          <h2>Revenue &amp; Fee Roster</h2>
          <p class="fp-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="fp-meta-grid">
        <div class="fp-meta-card">
          <span class="fp-meta-label">Academic Year</span>
          <span class="fp-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="fp-meta-card">
          <span class="fp-meta-label">Semester</span>
          <span class="fp-meta-value">${esc(semesterLabel)}</span>
        </div>
        <div class="fp-meta-card">
          <span class="fp-meta-label">Class</span>
          <span class="fp-meta-value">${esc(classLabel)}</span>
        </div>
        <div class="fp-meta-card">
          <span class="fp-meta-label">Total Records</span>
          <span class="fp-meta-value">${ReportsCommon.formatNumber(allFeesData.length)}</span>
        </div>
      </section>

      ${summaryGroupsHtml}

      <section>
        <p class="fp-section-title">Student Fee Roster</p>
        <div class="fp-table-wrap">
          <table class="fp-table">
            <thead>
              <tr>
                <th>Student ID</th>
                <th>Student Name</th>
                <th>Class</th>
                <th>Semester</th>
                <th class="num">Expected Fee</th>
                <th class="num">Amount Paid</th>
                <th class="num">Balance Due</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${detailRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="fp-footer">
        <div>
          <span class="fp-prepared-title">Prepared By (tick one):</span>
          <div class="fp-tick-options">
            <span class="fp-tick-option"><span class="fp-tick-box"></span> Accountant</span>
            <span class="fp-tick-option"><span class="fp-tick-box"></span> Admin / Principal</span>
          </div>
        </div>
        <div class="fp-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  // Pre-fetch school profile for Ctrl+P / beforeprint
  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printFinancialReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("financialPrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportFinancialReport = function () {
    const headers = [
      "Student ID",
      "Student Name",
      "Class",
      "Semester",
      "Academic Year",
      "Currency",
      "Expected Fee",
      "Amount Paid",
      "Balance",
      "Status",
    ];

    const rows = allFeesData.map((f) => [
      f.studentCode || "N/A",
      f.studentName || "Unknown",
      f.classes?.name || "N/A",
      f.terms?.name || "N/A",
      f.academic_years?.year_label || "N/A",
      f.currency_code || "",
      f.total_fees || 0,
      f.total_paid || 0,
      f.balance || 0,
      f.status || "unpaid",
    ]);

    ReportsCommon.exportToCSV("Financial_Report", headers, rows);
  };
});
