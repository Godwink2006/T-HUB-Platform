/**
 * financial-report.js
 * Generates live executive summary and detailed roster of student fees and school revenues.
 */

function getSafeFinancialReportUrl(url) {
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

function getFinancialReportInitials(name = "") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function computeFinancialSummaryByCurrency(fees = []) {
  const totalsByCurrency = new Map();
  (Array.isArray(fees) ? fees : []).forEach((f) => {
    const currencyCode = String(f?.currency_code || "").trim().toUpperCase();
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
    totals.expectedRevenue += Number(f?.total_fees) || 0;
    totals.collectedRevenue += Number(f?.total_paid) || 0;
    totals.outstandingBalance += Number(f?.balance) || 0;

    const st = String(f?.status || "").trim().toLowerCase();
    if (st === "paid") totals.paidCount++;
    else if (st === "partial") totals.partialCount++;
    else totals.unpaidCount++;
  });
  return totalsByCurrency;
}

function filterFinancialReportRows(fees = [], filters = {}) {
  const normalized = typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalized.query || "").trim().toLowerCase();
  const statusFilter = String(normalized.status || "").trim().toLowerCase();
  const currencyFilter = String(normalized.currency || "").trim().toUpperCase();

  return (Array.isArray(fees) ? fees : []).filter((item) => {
    const status = String(item?.status || "unpaid").trim().toLowerCase();
    if (statusFilter && status !== statusFilter) return false;

    const currency = String(item?.currency_code || "").trim().toUpperCase();
    if (currencyFilter && currency !== currencyFilter) return false;

    if (!query) return true;

    const searchable = [
      item?.studentCode,
      item?.studentName,
      item?.classes?.name,
      item?.terms?.name,
      item?.academic_years?.year_label,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeFinancialReportRows(fees = [], formatCurrencyFn = null) {
  const rows = Array.isArray(fees) ? fees : [];
  const totalRecords = rows.length;
  const byCurrency = computeFinancialSummaryByCurrency(rows);
  const fmt =
    typeof formatCurrencyFn === "function"
      ? formatCurrencyFn
      : (amount, code) => `${code ? `${code} ` : ""}${Number(amount || 0).toFixed(2)}`;

  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let totalExpectedRaw = 0;
  let totalCollectedRaw = 0;

  const expectedParts = [];
  const collectedParts = [];
  const balanceParts = [];

  for (const [currencyCode, totals] of byCurrency.entries()) {
    paidCount += totals.paidCount;
    partialCount += totals.partialCount;
    unpaidCount += totals.unpaidCount;
    totalExpectedRaw += totals.expectedRevenue;
    totalCollectedRaw += totals.collectedRevenue;

    expectedParts.push(fmt(totals.expectedRevenue, currencyCode));
    collectedParts.push(fmt(totals.collectedRevenue, currencyCode));
    balanceParts.push(fmt(totals.outstandingBalance, currencyCode));
  }

  const paidRate = totalRecords > 0 ? Math.round((paidCount / totalRecords) * 100) : 0;
  const collectionRate =
    byCurrency.size === 1 && totalExpectedRaw > 0
      ? Number(((totalCollectedRaw / totalExpectedRaw) * 100).toFixed(1))
      : null;

  return {
    totalRecords,
    currencyCount: byCurrency.size,
    paidCount,
    partialCount,
    unpaidCount,
    paidRate,
    collectionRate,
    expectedLabel: expectedParts.length ? expectedParts.join(" / ") : "—",
    collectedLabel: collectedParts.length ? collectedParts.join(" / ") : "—",
    balanceLabel: balanceParts.length ? balanceParts.join(" / ") : "—",
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;
  const PAGE_SIZE = 50;

  // DOM Elements
  const searchInput = document.getElementById("financialSearchInput");
  const filterYear = document.getElementById("filterYear");
  const filterSemester = document.getElementById("filterSemester");
  const filterClass = document.getElementById("filterClass");
  const filterPaymentStatus = document.getElementById("filterPaymentStatus");
  const filterCurrency = document.getElementById("filterCurrency");
  const clearFiltersBtn = document.getElementById("clearFinancialReportFiltersBtn");
  const scopeChip = document.getElementById("frScopeChip");

  const kpiExpectedEl = document.getElementById("frKpiExpected");
  const kpiRecordsSubEl = document.getElementById("frKpiRecordsSub");
  const kpiCollectedEl = document.getElementById("frKpiCollected");
  const kpiCollectionSubEl = document.getElementById("frKpiCollectionSub");
  const kpiBalanceEl = document.getElementById("frKpiBalance");
  const kpiUnpaidSubEl = document.getElementById("frKpiUnpaidSub");
  const kpiPaidCountEl = document.getElementById("frKpiPaidCount");
  const kpiPaidRateSubEl = document.getElementById("frKpiPaidRateSub");

  const summaryBody = document.getElementById("financialSummaryBody");
  const detailBody = document.getElementById("financialDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("financialDetailSummaryFooter");
  const prevPageBtn = document.getElementById("frPrevPageBtn");
  const nextPageBtn = document.getElementById("frNextPageBtn");
  const pageLabel = document.getElementById("frPageLabel");

  let allFeesData = [];
  let visibleFeesData = [];
  let cachedSchoolProfile = null;
  let currentPage = 0;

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

  const classOptions = buildDeduplicatedOptions(lookups.classes, "name").sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }),
  );
  const classIdMap = new Map(classOptions.map((opt) => [opt.key, opt.ids]));
  ReportsCommon.populateSelect(filterClass, classOptions, {
    placeholder: "All Classes",
    valueKey: "key",
    labelKey: "label",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshFinancialReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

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

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentPage = 0;
      applyLocalFiltersAndRender();
    });
  }
  [filterPaymentStatus, filterCurrency].forEach((el) => {
    if (el) {
      el.addEventListener("change", () => {
        currentPage = 0;
        applyLocalFiltersAndRender();
      });
    }
  });
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterYear) filterYear.value = "";
      populateSemesterFilter();
      if (filterSemester) filterSemester.value = "";
      if (filterClass) filterClass.value = "";
      if (filterPaymentStatus) filterPaymentStatus.value = "";
      if (filterCurrency) filterCurrency.value = "";
      currentPage = 0;
      await fetchAndRenderData();
    });
  }
  if (prevPageBtn) {
    prevPageBtn.addEventListener("click", () => {
      if (currentPage > 0) {
        currentPage -= 1;
        renderDetails(visibleFeesData);
      }
    });
  }
  if (nextPageBtn) {
    nextPageBtn.addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(visibleFeesData.length / PAGE_SIZE));
      if (currentPage + 1 < totalPages) {
        currentPage += 1;
        renderDetails(visibleFeesData);
      }
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      searchInput?.value.trim() ||
        filterYear?.value ||
        filterSemester?.value ||
        filterClass?.value ||
        filterPaymentStatus?.value ||
        filterCurrency?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function populateCurrencyFilter(fees) {
    if (!filterCurrency) return;
    const previous = filterCurrency.value;
    const currencies = [
      ...new Set(
        (fees || [])
          .map((f) => String(f?.currency_code || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b));

    filterCurrency.replaceChildren();
    filterCurrency.add(new Option("All Currencies", ""));
    currencies.forEach((code) => {
      filterCurrency.add(new Option(code, code));
    });
    if (currencies.includes(previous)) {
      filterCurrency.value = previous;
    }
  }

  function updateScopeAndMeta(visibleFees) {
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    const semesterLabel = filterSemester?.value
      ? filterSemester.selectedOptions?.[0]?.text || "Selected Semester"
      : "All Semesters";
    if (scopeChip) {
      scopeChip.textContent = `${yearLabel} · ${semesterLabel}`;
    }

    const kpi = summarizeFinancialReportRows(visibleFees, ReportsCommon.formatCurrency);
    if (kpiExpectedEl) kpiExpectedEl.textContent = kpi.expectedLabel;
    if (kpiRecordsSubEl) {
      const curNote =
        kpi.currencyCount > 1
          ? ` · ${kpi.currencyCount} currencies`
          : kpi.currencyCount === 1
            ? " · 1 currency"
            : "";
      kpiRecordsSubEl.textContent = `${ReportsCommon.formatNumber(kpi.totalRecords)} fee ${kpi.totalRecords === 1 ? "record" : "records"}${curNote}`;
    }
    if (kpiCollectedEl) kpiCollectedEl.textContent = kpi.collectedLabel;
    if (kpiCollectionSubEl) {
      kpiCollectionSubEl.textContent =
        kpi.collectionRate !== null
          ? `${kpi.collectionRate.toFixed(1)}% of expected collected`
          : kpi.currencyCount > 1
            ? "Split across multiple currencies"
            : "0.0% collected";
    }
    if (kpiBalanceEl) kpiBalanceEl.textContent = kpi.balanceLabel;
    if (kpiUnpaidSubEl) {
      kpiUnpaidSubEl.textContent = `${ReportsCommon.formatNumber(kpi.partialCount)} partial · ${ReportsCommon.formatNumber(kpi.unpaidCount)} unpaid`;
    }
    if (kpiPaidCountEl) kpiPaidCountEl.textContent = ReportsCommon.formatNumber(kpi.paidCount);
    if (kpiPaidRateSubEl) {
      kpiPaidRateSubEl.textContent = `${kpi.paidRate}% accounts settled`;
    }

    if (detailFooter) {
      const totalRecords = kpi.totalRecords;
      const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
      const safePage = Math.min(currentPage, totalPages - 1);
      const start = totalRecords > 0 ? safePage * PAGE_SIZE + 1 : 0;
      const end = Math.min(totalRecords, (safePage + 1) * PAGE_SIZE);
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(start)}–${ReportsCommon.formatNumber(end)} of ${ReportsCommon.formatNumber(totalRecords)} fee ${totalRecords === 1 ? "record" : "records"} (${ReportsCommon.formatNumber(kpi.paidCount)} paid, ${ReportsCommon.formatNumber(kpi.partialCount)} partial, ${ReportsCommon.formatNumber(kpi.unpaidCount)} unpaid).`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    visibleFeesData = filterFinancialReportRows(allFeesData, {
      query: searchInput?.value || "",
      status: filterPaymentStatus?.value || "",
      currency: filterCurrency?.value || "",
    });

    const totalPages = Math.max(1, Math.ceil(visibleFeesData.length / PAGE_SIZE));
    if (currentPage >= totalPages) {
      currentPage = Math.max(0, totalPages - 1);
    }

    updateScopeAndMeta(visibleFeesData);
    renderSummary(visibleFeesData);
    renderDetails(visibleFeesData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
    currentPage = 0;
    ReportsCommon.renderLoading(summaryBody, 7, "Loading financial data...");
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

      // Fetch student details and enrollment identity snapshots in batched parallel queries
      const studentIds = [
        ...new Set(rawFees.map((fee) => fee.student_id).filter(Boolean)),
      ];

      const studentMap = new Map();
      const enrollmentSnapshotMap = new Map();
      if (studentIds.length > 0) {
        const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
        const studentBatches = [];
        const snapshotBatches = [];

        for (let i = 0; i < studentIds.length; i += 100) {
          const batchIds = studentIds.slice(i, i + 100);
          studentBatches.push(
            client
              .from("students")
              .select("id, student_id, profiles ( full_name, photo_url )")
              .in("id", batchIds),
          );
          let snapshotQuery = client
            .from("student_enrollments")
            .select("student_id, student_name_snapshot, student_code_snapshot, student_photo_snapshot")
            .in("student_id", batchIds)
            .not("student_name_snapshot", "is", null);
          if (schoolId) {
            snapshotQuery = snapshotQuery.eq("school_id", schoolId);
          }
          snapshotBatches.push(snapshotQuery);
        }

        const [studentResList, snapshotResList] = await Promise.all([
          Promise.all(studentBatches),
          Promise.all(snapshotBatches),
        ]);

        studentResList.forEach((res) => {
          if (!res.error && res.data) {
            res.data.forEach((s) => {
              studentMap.set(s.id, {
                code: s.student_id || "",
                name: s.profiles?.full_name || "",
                photoUrl: s.profiles?.photo_url || "",
              });
            });
          }
        });

        snapshotResList.forEach((res) => {
          if (!res.error && res.data) {
            res.data.forEach((enr) => {
              if (!enrollmentSnapshotMap.has(enr.student_id)) {
                enrollmentSnapshotMap.set(enr.student_id, {
                  code: enr.student_code_snapshot || "",
                  name: enr.student_name_snapshot || "",
                  photoUrl: enr.student_photo_snapshot || "",
                });
              }
            });
          }
        });
      }

      // Merge student details into fee objects (with enrollment snapshot fallback)
      allFeesData = rawFees.map((f) => {
        const studentInfo = studentMap.get(f.student_id);
        const snapshotInfo = enrollmentSnapshotMap.get(f.student_id);
        return {
          ...f,
          studentCode: studentInfo?.code || snapshotInfo?.code || "N/A",
          studentName: studentInfo?.name || snapshotInfo?.name || "Unknown Student",
          studentPhotoUrl: getSafeFinancialReportUrl(
            studentInfo?.photoUrl || snapshotInfo?.photoUrl || "",
          ),
        };
      });

      populateCurrencyFilter(allFeesData);
      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching financial report:", err);
      allFeesData = [];
      visibleFeesData = [];
      updateScopeAndMeta([]);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load financial data: ${ReportsCommon.escapeHTML(err.message)}</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load detail records.</td></tr>`;
      }
    }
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

    const totalsByCurrency = computeFinancialSummaryByCurrency(fees);

    summaryBody.innerHTML = [...totalsByCurrency.entries()]
      .map(([currencyCode, totals], index) => `
      <tr>
        <td><strong class="fr-money">${ReportsCommon.formatCurrency(totals.expectedRevenue, currencyCode)}</strong></td>
        <td><strong class="fr-money fr-money--collected">${ReportsCommon.formatCurrency(totals.collectedRevenue, currencyCode)}</strong></td>
        <td><strong class="fr-money fr-money--balance">${ReportsCommon.formatCurrency(totals.outstandingBalance, currencyCode)}</strong></td>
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

  function updatePaginationControls(totalRecords) {
    const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
    const displayPage = Math.min(currentPage + 1, totalPages);
    if (pageLabel) pageLabel.textContent = `Page ${displayPage} of ${totalPages}`;
    if (prevPageBtn) prevPageBtn.disabled = currentPage <= 0;
    if (nextPageBtn) nextPageBtn.disabled = currentPage + 1 >= totalPages;
  }

  function renderDetails(fees) {
    if (!detailBody) return;

    const totalRecords = Array.isArray(fees) ? fees.length : 0;
    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(totalRecords)} ${totalRecords === 1 ? "record" : "records"}`;
    }

    updatePaginationControls(totalRecords);
    updateScopeAndMeta(fees);

    if (!fees || totalRecords === 0) {
      ReportsCommon.renderEmpty(detailBody, 8, "No fee records match the selected filters.");
      return;
    }

    const pageFees = fees.slice(
      currentPage * PAGE_SIZE,
      (currentPage + 1) * PAGE_SIZE,
    );
    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = pageFees
      .map((item) => {
        const studentCode = item.studentCode || "N/A";
        const studentName = item.studentName || "Unknown Student";
        const className = item.classes?.name || "N/A";
        const semesterName = item.terms?.name || "N/A";
        const totalFee = ReportsCommon.formatCurrency(item.total_fees, item.currency_code);
        const totalPaid = ReportsCommon.formatCurrency(item.total_paid, item.currency_code);
        const balance = ReportsCommon.formatCurrency(item.balance, item.currency_code);
        const status = String(item.status || "unpaid").toLowerCase();
        const balanceClass = Number(item.balance) > 0 ? "fr-money--balance" : "fr-money--settled";

        const avatarHtml = item.studentPhotoUrl
          ? `<img class="fr-avatar" src="${esc(item.studentPhotoUrl)}" alt="" />`
          : `<span class="fr-avatar-fallback" aria-hidden="true">${esc(getFinancialReportInitials(studentName))}</span>`;

        return `
          <tr>
            <td><span class="fr-id-pill">${esc(studentCode)}</span></td>
            <td>
              <div class="fr-person-cell">
                ${avatarHtml}
                <strong class="fr-person-name">${esc(studentName)}</strong>
              </div>
            </td>
            <td><span class="fr-class-pill">${esc(className)}</span></td>
            <td><span class="fr-term-pill">${esc(semesterName)}</span></td>
            <td class="fr-money">${totalFee}</td>
            <td class="fr-money fr-money--collected">${totalPaid}</td>
            <td class="fr-money ${balanceClass}">${balance}</td>
            <td><span class="status-badge ${esc(status)}">${esc(status)}</span></td>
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
        const safeLogoUrl = getSafeFinancialReportUrl(data.logo_url);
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
    const sheet = document.getElementById("financialPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Financial Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeFinancialReportUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="fp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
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

    const totalsByCurrency = computeFinancialSummaryByCurrency(visibleFeesData);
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
      visibleFeesData.length > 0
        ? visibleFeesData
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
          <span class="fp-meta-value">${ReportsCommon.formatNumber(visibleFeesData.length)}</span>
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

    const rows = visibleFeesData.map((f) => [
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
