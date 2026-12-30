/**
 * attendance-report.js
 * Fetches attendance sessions and attendance records to generate live attendance rates,
 * present/absent counts, and session breakdowns.
 */

function getSafeAttendanceReportUrl(url) {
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

function getAttendanceReportInitials(name = "") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function filterAttendanceReportSessions(
  sessions = [],
  recordsBySession = new Map(),
  studentInfoMap = new Map(),
  filters = {},
) {
  const normalized = typeof filters === "string" ? { query: filters } : filters || {};
  const queryText = String(normalized.query || "").trim().toLowerCase();
  const statusFilter = String(normalized.status || "").trim().toLowerCase();
  const collectedRecords = [];

  const filteredSessions = (Array.isArray(sessions) ? sessions : [])
    .map((session) => {
      let sessionRecords =
        typeof recordsBySession?.get === "function"
          ? recordsBySession.get(session.id) || []
          : recordsBySession?.[session.id] || [];

      if (queryText) {
        sessionRecords = sessionRecords.filter((r) => {
          const info =
            typeof studentInfoMap?.get === "function"
              ? studentInfoMap.get(r.student_id)
              : studentInfoMap?.[r.student_id];
          if (!info) return false;
          return (
            String(info.name || "").includes(queryText) ||
            String(info.code || "").includes(queryText)
          );
        });
      }

      if (statusFilter) {
        sessionRecords = sessionRecords.filter(
          (r) => String(r?.status || "").trim().toLowerCase() === statusFilter,
        );
      }

      let present = 0;
      let absent = 0;
      let late = 0;
      let excused = 0;

      sessionRecords.forEach((r) => {
        const st = String(r?.status || "").trim().toLowerCase();
        if (st === "present") present++;
        else if (st === "absent") absent++;
        else if (st === "late") late++;
        else if (st === "excused") excused++;

        const info =
          typeof studentInfoMap?.get === "function"
            ? studentInfoMap.get(r.student_id)
            : studentInfoMap?.[r.student_id];
        collectedRecords.push({
          date: session.date || "N/A",
          studentCode: info?.displayCode || "N/A",
          studentName: info?.displayName || "Unknown Student",
          photoUrl: info?.photoUrl || "",
          className: session.classes?.name || "N/A",
          subjectName: session.subjects?.name || "General",
          termName: session.terms?.name || "N/A",
          yearLabel: session.academic_years?.year_label || "N/A",
          status: st || "absent",
        });
      });

      const totalEnrolled = sessionRecords.length;
      const rate = totalEnrolled > 0 ? ((present + late) / totalEnrolled) * 100 : 0;

      return {
        ...session,
        totalEnrolled,
        present,
        absent,
        late,
        excused,
        rate,
      };
    })
    .filter((session) => (!queryText && !statusFilter) || session.totalEnrolled > 0);

  return { sessions: filteredSessions, records: collectedRecords };
}

function summarizeAttendanceReportSessions(sessions = []) {
  const rows = Array.isArray(sessions) ? sessions : [];
  let totalEnrolled = 0;
  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let excusedCount = 0;

  rows.forEach((s) => {
    totalEnrolled += Number(s?.totalEnrolled) || 0;
    presentCount += Number(s?.present) || 0;
    lateCount += Number(s?.late) || 0;
    absentCount += Number(s?.absent) || 0;
    excusedCount += Number(s?.excused) || 0;
  });

  const totalPresent = presentCount + lateCount;
  const totalAbsent = absentCount + excusedCount;
  const overallRate = totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
  const presentPercent = totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
  const absentPercent = totalEnrolled > 0 ? (totalAbsent / totalEnrolled) * 100 : 0;

  let descriptor = "No Records";
  let badgeClass = "medium";
  if (totalEnrolled === 0) {
    descriptor = "No Attendance Records";
    badgeClass = "medium";
  } else if (overallRate >= 90) {
    descriptor = "Excellent";
    badgeClass = "high";
  } else if (overallRate >= 75) {
    descriptor = "Good";
    badgeClass = "high";
  } else if (overallRate >= 60) {
    descriptor = "Fair";
    badgeClass = "medium";
  } else {
    descriptor = "Needs Attention";
    badgeClass = "low";
  }

  return {
    sessionCount: rows.length,
    totalEnrolled,
    presentCount,
    lateCount,
    absentCount,
    excusedCount,
    totalPresent,
    totalAbsent,
    overallRate,
    presentPercent,
    absentPercent,
    descriptor,
    badgeClass,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;
  const PAGE_SIZE = 50;

  // DOM Elements
  const filterStudentSearch = document.getElementById("filterStudentSearch");
  const filterYear = document.getElementById("filterYear");
  const filterTerm = document.getElementById("filterTerm");
  const filterClass = document.getElementById("filterClass");
  const filterMonth = document.getElementById("filterMonth");
  const filterRecordStatus = document.getElementById("filterRecordStatus");
  const clearFiltersBtn = document.getElementById("clearAttendanceReportFiltersBtn");
  const scopeChip = document.getElementById("arScopeChip");

  const kpiTotalEl = document.getElementById("arKpiTotal");
  const kpiSessionsSubEl = document.getElementById("arKpiSessionsSub");
  const kpiPresentEl = document.getElementById("arKpiPresent");
  const kpiPresentSubEl = document.getElementById("arKpiPresentSub");
  const kpiAbsentEl = document.getElementById("arKpiAbsent");
  const kpiAbsentSubEl = document.getElementById("arKpiAbsentSub");
  const kpiRateEl = document.getElementById("arKpiRate");
  const kpiDescriptorEl = document.getElementById("arKpiDescriptor");

  const summaryBody = document.getElementById("attendanceSummaryBody");
  const detailBody = document.getElementById("attendanceDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("attendanceDetailSummaryFooter");
  const prevPageBtn = document.getElementById("arPrevPageBtn");
  const nextPageBtn = document.getElementById("arNextPageBtn");
  const pageLabel = document.getElementById("arPageLabel");

  let allAttendanceData = [];
  let allStudentRecordsData = [];
  let cachedSessions = [];
  let cachedRecordsBySession = new Map();
  let cachedStudentInfoMap = new Map();
  let cachedSchoolProfile = null;
  let currentPage = 0;

  // Populate filter dropdowns
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterYear, lookups.academicYears, {
    placeholder: "All Academic Years",
    valueKey: "id",
    labelKey: "year_label",
  });
  ReportsCommon.populateSelect(filterTerm, lookups.terms, {
    placeholder: "All Terms",
    valueKey: "id",
    labelKey: "name",
  });
  ReportsCommon.populateSelect(filterClass, lookups.classes, {
    placeholder: "All Classes",
    valueKey: "id",
    labelKey: "name",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshAttendanceReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  // Attach change listeners
  [filterYear, filterTerm, filterClass, filterMonth].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });
  if (filterStudentSearch) {
    filterStudentSearch.addEventListener("input", () => {
      currentPage = 0;
      applyStudentSearchAndRender();
    });
  }
  if (filterRecordStatus) {
    filterRecordStatus.addEventListener("change", () => {
      currentPage = 0;
      applyStudentSearchAndRender();
    });
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (filterStudentSearch) filterStudentSearch.value = "";
      if (filterYear) filterYear.value = "";
      if (filterTerm) filterTerm.value = "";
      if (filterClass) filterClass.value = "";
      if (filterMonth) filterMonth.value = "";
      if (filterRecordStatus) filterRecordStatus.value = "";
      currentPage = 0;
      await fetchAndRenderData();
    });
  }
  if (prevPageBtn) {
    prevPageBtn.addEventListener("click", () => {
      if (currentPage > 0) {
        currentPage -= 1;
        renderDetails(allStudentRecordsData);
      }
    });
  }
  if (nextPageBtn) {
    nextPageBtn.addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(allStudentRecordsData.length / PAGE_SIZE));
      if (currentPage + 1 < totalPages) {
        currentPage += 1;
        renderDetails(allStudentRecordsData);
      }
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      filterStudentSearch?.value.trim() ||
        filterYear?.value ||
        filterTerm?.value ||
        filterClass?.value ||
        filterMonth?.value ||
        filterRecordStatus?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function updateScopeAndMeta(sessions, records) {
    const yearLabel = filterYear?.value
      ? filterYear.selectedOptions?.[0]?.text || "Selected Year"
      : "All Years";
    const classLabel = filterClass?.value
      ? filterClass.selectedOptions?.[0]?.text || "Selected Class"
      : "All Classes";
    if (scopeChip) {
      scopeChip.textContent = `${yearLabel} · ${classLabel}`;
    }

    const summary = summarizeAttendanceReportSessions(sessions);
    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(summary.totalEnrolled);
    }
    if (kpiSessionsSubEl) {
      kpiSessionsSubEl.textContent = `${ReportsCommon.formatNumber(summary.sessionCount)} ${summary.sessionCount === 1 ? "session" : "sessions"} logged`;
    }
    if (kpiPresentEl) {
      kpiPresentEl.textContent = ReportsCommon.formatNumber(summary.totalPresent);
    }
    if (kpiPresentSubEl) {
      kpiPresentSubEl.textContent = `${ReportsCommon.formatNumber(summary.presentCount)} present · ${ReportsCommon.formatNumber(summary.lateCount)} late`;
    }
    if (kpiAbsentEl) {
      kpiAbsentEl.textContent = ReportsCommon.formatNumber(summary.totalAbsent);
    }
    if (kpiAbsentSubEl) {
      kpiAbsentSubEl.textContent = `${ReportsCommon.formatNumber(summary.absentCount)} absent · ${ReportsCommon.formatNumber(summary.excusedCount)} excused`;
    }
    if (kpiRateEl) {
      kpiRateEl.textContent = ReportsCommon.formatPercent(summary.overallRate);
    }
    if (kpiDescriptorEl) {
      kpiDescriptorEl.textContent = `${summary.descriptor} (${ReportsCommon.formatPercent(summary.presentPercent)} attended)`;
    }

    if (detailFooter) {
      const totalRecords = Array.isArray(records) ? records.length : 0;
      const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
      const safePage = Math.min(currentPage, totalPages - 1);
      const start = totalRecords > 0 ? safePage * PAGE_SIZE + 1 : 0;
      const end = Math.min(totalRecords, (safePage + 1) * PAGE_SIZE);
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(start)}–${ReportsCommon.formatNumber(end)} of ${ReportsCommon.formatNumber(totalRecords)} ${totalRecords === 1 ? "record" : "records"} across ${ReportsCommon.formatNumber(summary.sessionCount)} sessions.`;
    }
  }

  async function fetchAndRenderData() {
    syncClearButton();
    currentPage = 0;
    ReportsCommon.renderLoading(summaryBody, 5, "Loading attendance statistics...");
    ReportsCommon.renderLoading(detailBody, 7, "Loading student attendance records...");

    try {
      let query = client
        .from("attendance")
        .select(
          `
          id,
          date,
          status,
          class_id,
          subject_id,
          academic_year_id,
          term_id,
          classes ( id, name ),
          subjects ( id, name ),
          terms ( id, name ),
          academic_years ( id, year_label )
        `,
        )
        .order("date", { ascending: false });

      const selectedYear = filterYear?.value;
      const selectedTerm = filterTerm?.value;
      const selectedClass = filterClass?.value;
      const selectedMonth = filterMonth?.value;

      if (selectedYear) query = query.eq("academic_year_id", selectedYear);
      if (selectedTerm) query = query.eq("term_id", selectedTerm);
      if (selectedClass) query = query.eq("class_id", selectedClass);

      const { data: attendanceList, error } = await query;
      if (error) throw error;

      let filteredList = attendanceList || [];

      // Filter by Month if specified (date is YYYY-MM-DD)
      if (selectedMonth) {
        filteredList = filteredList.filter((att) => {
          if (!att.date) return false;
          const monthPart = att.date.split("-")[1];
          return monthPart === selectedMonth;
        });
      }

      if (filteredList.length === 0) {
        cachedSessions = [];
        cachedRecordsBySession = new Map();
        cachedStudentInfoMap = new Map();
        applyStudentSearchAndRender();
        return;
      }

      // Fetch attendance_records in chunks of 100 sessions in parallel
      const attendanceIds = filteredList.map((a) => a.id);
      const recordChunks = [];
      for (let i = 0; i < attendanceIds.length; i += 100) {
        recordChunks.push(
          client
            .from("attendance_records")
            .select("id, attendance_id, student_id, status")
            .in("attendance_id", attendanceIds.slice(i, i + 100)),
        );
      }
      const recordResults = await Promise.all(recordChunks);
      const records = [];
      for (const res of recordResults) {
        if (res.error) {
          console.warn("Could not fetch attendance records batch:", res.error);
        } else if (res.data) {
          records.push(...res.data);
        }
      }

      // Fetch student names/codes/photos (plus enrollment snapshots) for student search & roster avatars
      const studentIds = [
        ...new Set(records.map((r) => r.student_id).filter(Boolean)),
      ];
      const studentInfoMap = new Map();
      if (studentIds.length > 0) {
        const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
        const studentFetchBatches = [];
        const snapshotFetchBatches = [];

        for (let i = 0; i < studentIds.length; i += 100) {
          const batchIds = studentIds.slice(i, i + 100);
          studentFetchBatches.push(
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
          if (schoolId) snapshotQuery = snapshotQuery.eq("school_id", schoolId);
          snapshotFetchBatches.push(snapshotQuery);
        }

        const [studentsResList, snapshotsResList] = await Promise.all([
          Promise.all(studentFetchBatches),
          Promise.all(snapshotFetchBatches),
        ]);

        const snapshotMap = new Map();
        snapshotsResList.forEach((res) => {
          if (!res.error && res.data) {
            res.data.forEach((enr) => {
              if (!snapshotMap.has(enr.student_id)) {
                snapshotMap.set(enr.student_id, enr);
              }
            });
          }
        });

        const liveMap = new Map();
        studentsResList.forEach((res) => {
          if (!res.error && res.data) {
            res.data.forEach((s) => liveMap.set(s.id, s));
          }
        });

        studentIds.forEach((id) => {
          const live = liveMap.get(id);
          const snap = snapshotMap.get(id);
          const displayName =
            live?.profiles?.full_name || snap?.student_name_snapshot || "Unknown Student";
          const displayCode =
            live?.student_id || snap?.student_code_snapshot || "N/A";
          const photoUrl = getSafeAttendanceReportUrl(
            live?.profiles?.photo_url || snap?.student_photo_snapshot || "",
          );
          studentInfoMap.set(id, {
            displayName,
            displayCode,
            photoUrl,
            name: displayName.toLowerCase(),
            code: displayCode.toLowerCase(),
          });
        });
      }

      // Group records by attendance_id
      const recordsBySession = new Map();
      records.forEach((r) => {
        if (!recordsBySession.has(r.attendance_id)) {
          recordsBySession.set(r.attendance_id, []);
        }
        recordsBySession.get(r.attendance_id).push(r);
      });

      cachedSessions = filteredList;
      cachedRecordsBySession = recordsBySession;
      cachedStudentInfoMap = studentInfoMap;

      applyStudentSearchAndRender();
    } catch (err) {
      console.error("Error fetching attendance report:", err);
      cachedSessions = [];
      allAttendanceData = [];
      allStudentRecordsData = [];
      updateScopeAndMeta([], []);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load attendance data.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load student attendance records.</td></tr>`;
      }
    }
  }

  function applyStudentSearchAndRender() {
    syncClearButton();
    const result = filterAttendanceReportSessions(
      cachedSessions,
      cachedRecordsBySession,
      cachedStudentInfoMap,
      {
        query: filterStudentSearch?.value || "",
        status: filterRecordStatus?.value || "",
      },
    );

    allAttendanceData = result.sessions;
    allStudentRecordsData = result.records;

    const totalPages = Math.max(1, Math.ceil(allStudentRecordsData.length / PAGE_SIZE));
    if (currentPage >= totalPages) {
      currentPage = Math.max(0, totalPages - 1);
    }

    updateScopeAndMeta(allAttendanceData, allStudentRecordsData);
    renderSummary(allAttendanceData);
    renderDetails(allStudentRecordsData);
    if (cachedSchoolProfile) {
      renderPrintSheet(cachedSchoolProfile);
    }
  }

  function renderSummary(sessions) {
    if (!summaryBody) return;

    const summary = summarizeAttendanceReportSessions(sessions);

    if (!sessions || sessions.length === 0 || summary.totalEnrolled === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>No Records</td>
          <td>0 (0%)</td>
          <td>0 (0%)</td>
          <td>0%</td>
          <td>
            <button type="button" class="attendances-report-actions-btn btn-print" data-report-fn="printAttendanceReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="attendances-report-actions-btn btn-excel" data-report-fn="exportAttendanceReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    summaryBody.innerHTML = `
      <tr>
        <td>
          <strong>${summary.descriptor}</strong>
          <small style="color: #64748b;">(${ReportsCommon.formatNumber(summary.totalEnrolled)} records)</small>
        </td>
        <td>
          <span style="color: #16a34a; font-weight: 600;">
            ${ReportsCommon.formatNumber(summary.totalPresent)} (${ReportsCommon.formatPercent(summary.presentPercent)})
          </span>
        </td>
        <td>
          <span style="color: #dc2626; font-weight: 600;">
            ${ReportsCommon.formatNumber(summary.totalAbsent)} (${ReportsCommon.formatPercent(summary.absentPercent)})
          </span>
        </td>
        <td>
          <span class="rate-badge ${summary.badgeClass}">${ReportsCommon.formatPercent(summary.overallRate)}</span>
        </td>
        <td>
          <button type="button" class="attendances-report-actions-btn btn-print" title="Print Report" data-report-fn="printAttendanceReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="attendances-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printAttendanceReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="attendances-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportAttendanceReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function updatePaginationControls(totalRecords) {
    const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
    const displayPage = Math.min(currentPage + 1, totalPages);
    if (pageLabel) pageLabel.textContent = `Page ${displayPage} of ${totalPages}`;
    if (prevPageBtn) prevPageBtn.disabled = currentPage <= 0;
    if (nextPageBtn) nextPageBtn.disabled = currentPage + 1 >= totalPages;
  }

  function renderDetails(records) {
    if (!detailBody) return;

    const totalRecords = Array.isArray(records) ? records.length : 0;
    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(totalRecords)} ${totalRecords === 1 ? "record" : "records"}`;
    }

    updatePaginationControls(totalRecords);
    updateScopeAndMeta(allAttendanceData, records);

    if (!records || totalRecords === 0) {
      ReportsCommon.renderEmpty(
        detailBody,
        7,
        "No student attendance records match the selected filters.",
      );
      return;
    }

    const pageRecords = records.slice(
      currentPage * PAGE_SIZE,
      (currentPage + 1) * PAGE_SIZE,
    );
    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = pageRecords
      .map((r) => {
        const badgeClass =
          r.status === "present"
            ? "high"
            : r.status === "late" || r.status === "excused"
              ? "medium"
              : "low";
        const avatarHtml = r.photoUrl
          ? `<img class="ar-avatar" src="${esc(r.photoUrl)}" alt="" />`
          : `<span class="ar-avatar-fallback" aria-hidden="true">${esc(getAttendanceReportInitials(r.studentName))}</span>`;

        return `
          <tr>
            <td><span class="ar-date-pill">${esc(r.date)}</span></td>
            <td><span class="ar-id-pill">${esc(r.studentCode)}</span></td>
            <td>
              <div class="ar-person-cell">
                ${avatarHtml}
                <strong class="ar-person-name">${esc(r.studentName)}</strong>
              </div>
            </td>
            <td><span class="ar-class-pill">${esc(r.className)}</span></td>
            <td>${esc(r.subjectName)}</td>
            <td><span class="ar-term-pill">${esc(r.termName)}</span></td>
            <td><span class="rate-badge ${badgeClass}">${esc(r.status)}</span></td>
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
        const safeLogoUrl = getSafeAttendanceReportUrl(data.logo_url);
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
    const sheet = document.getElementById("attendancePrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Attendance Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const safeLogoUrl = getSafeAttendanceReportUrl(school.logo_url);
    const logoHtml = safeLogoUrl
      ? `<img class="ap-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo" />`
      : "";

    const yearLabel = filterYear?.selectedOptions?.[0]?.text || "All Academic Years";
    const termLabel = filterTerm?.selectedOptions?.[0]?.text || "All Terms";
    const classLabel = filterClass?.selectedOptions?.[0]?.text || "All Classes";
    const monthLabel = filterMonth?.selectedOptions?.[0]?.text || "All Months";
    const studentSearchLabel = (filterStudentSearch?.value || "").trim() || "All Students";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const summary = summarizeAttendanceReportSessions(allAttendanceData);
    const rateBadgeClass =
      summary.overallRate >= 75 ? "high" : summary.overallRate >= 60 ? "medium" : "low";

    const studentRowsHtml =
      allStudentRecordsData.length > 0
        ? allStudentRecordsData
            .map((r) => {
              const badgeClass =
                r.status === "present"
                  ? "high"
                  : r.status === "late" || r.status === "excused"
                    ? "medium"
                    : "low";
              return `
                <tr>
                  <td><strong>${esc(r.date)}</strong></td>
                  <td>${esc(r.studentCode)}</td>
                  <td><strong>${esc(r.studentName)}</strong></td>
                  <td>${esc(r.className)}</td>
                  <td>${esc(r.subjectName)}</td>
                  <td>${esc(r.termName)}</td>
                  <td><span class="ap-pill ${badgeClass}" style="text-transform: capitalize;">${esc(r.status)}</span></td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="7" class="ap-empty">No student attendance records match the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="ap-header">
        <div class="ap-brand">
          ${logoHtml}
          <div class="ap-school">
            <h1>${esc(schoolName)}</h1>
            ${school.school_motto ? `<p class="ap-motto">"${esc(school.school_motto)}"</p>` : ""}
            ${schoolAddress ? `<p>${esc(schoolAddress)}</p>` : ""}
          </div>
        </div>
        <div class="ap-title-block">
          <span class="ap-badge">Attendance Report</span>
          <h2>Sessions &amp; Attendance Rate</h2>
          <p class="ap-generated">Generated ${esc(generatedAt)}</p>
        </div>
      </header>

      <section class="ap-meta-grid">
        <div class="ap-meta-card">
          <span class="ap-meta-label">Academic Year</span>
          <span class="ap-meta-value">${esc(yearLabel)}</span>
        </div>
        <div class="ap-meta-card">
          <span class="ap-meta-label">Term</span>
          <span class="ap-meta-value">${esc(termLabel)}</span>
        </div>
        <div class="ap-meta-card">
          <span class="ap-meta-label">Class</span>
          <span class="ap-meta-value">${esc(classLabel)}</span>
        </div>
        <div class="ap-meta-card">
          <span class="ap-meta-label">Month</span>
          <span class="ap-meta-value">${esc(monthLabel)}</span>
        </div>
        <div class="ap-meta-card">
          <span class="ap-meta-label">Student Filter</span>
          <span class="ap-meta-value">${esc(studentSearchLabel)}</span>
        </div>
      </section>

      <section class="ap-summary-group">
        <p class="ap-section-title">Attendance Summary</p>
        <div class="ap-kpi-grid">
          <div class="ap-kpi-card is-records">
            <span class="ap-kpi-label">Attendance Records</span>
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(summary.totalEnrolled)}</span>
          </div>
          <div class="ap-kpi-card is-present">
            <span class="ap-kpi-label">Present (${ReportsCommon.formatPercent(summary.presentPercent)})</span>
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(summary.totalPresent)}</span>
          </div>
          <div class="ap-kpi-card is-absent">
            <span class="ap-kpi-label">Absent (${ReportsCommon.formatPercent(summary.absentPercent)})</span>
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(summary.totalAbsent)}</span>
          </div>
          <div class="ap-kpi-card is-rate">
            <span class="ap-kpi-label">Overall Attendance Rate</span>
            <span class="ap-kpi-value"><span class="ap-pill ${rateBadgeClass}">${ReportsCommon.formatPercent(summary.overallRate)}</span></span>
          </div>
        </div>
      </section>

      <section>
        <p class="ap-section-title">Student Attendance Roster (${ReportsCommon.formatNumber(allStudentRecordsData.length)})</p>
        <div class="ap-table-wrap">
          <table class="ap-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Student ID</th>
                <th>Student Name</th>
                <th>Class</th>
                <th>Subject</th>
                <th>Term</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${studentRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <footer class="ap-footer">
        <div>
          <span class="ap-prepared-title">Prepared By (tick one):</span>
          <div class="ap-tick-options">
            <span class="ap-tick-option"><span class="ap-tick-box"></span> Admin / Principal</span>
            <span class="ap-tick-option"><span class="ap-tick-box"></span> Academic Dean</span>
          </div>
        </div>
        <div class="ap-signature-line">Authorized Signature &amp; Date</div>
      </footer>
    `;
  }

  getSchoolProfileForPrint().then((school) => {
    renderPrintSheet(school);
  });
  window.addEventListener("beforeprint", () => {
    renderPrintSheet(cachedSchoolProfile || {});
  });

  window.printAttendanceReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("attendancePrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportAttendanceReport = function () {
    const headers = [
      "Session Date",
      "Student ID",
      "Student Name",
      "Class",
      "Subject",
      "Term",
      "Academic Year",
      "Status",
    ];

    const rows = allStudentRecordsData.map((r) => [
      r.date || "N/A",
      r.studentCode || "N/A",
      r.studentName || "Unknown Student",
      r.className || "N/A",
      r.subjectName || "General",
      r.termName || "N/A",
      r.yearLabel || "N/A",
      r.status || "absent",
    ]);

    ReportsCommon.exportToCSV("Attendance_Report", headers, rows);
  };
});
