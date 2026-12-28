/**
 * attendance-report.js
 * Fetches attendance sessions and attendance records to generate live attendance rates,
 * present/absent counts, and session breakdowns.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const filterStudentSearch = document.getElementById("filterStudentSearch");
  const filterYear = document.getElementById("filterYear");
  const filterTerm = document.getElementById("filterTerm");
  const filterClass = document.getElementById("filterClass");
  const filterMonth = document.getElementById("filterMonth");
  const summaryBody = document.getElementById("attendanceSummaryBody");
  const detailBody = document.getElementById("attendanceDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allAttendanceData = [];
  let allStudentRecordsData = [];
  let cachedSessions = [];
  let cachedRecordsBySession = new Map();
  let cachedStudentInfoMap = new Map();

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

  // Attach change listeners
  [filterYear, filterTerm, filterClass, filterMonth].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });
  if (filterStudentSearch) {
    filterStudentSearch.addEventListener("input", () => {
      applyStudentSearchAndRender();
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  async function fetchAndRenderData() {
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
        allAttendanceData = [];
        allStudentRecordsData = [];
        renderSummary([]);
        renderDetails([]);
        return;
      }

      // Fetch attendance_records for these sessions
      const attendanceIds = filteredList.map((a) => a.id);
      const { data: records, error: recError } = await client
        .from("attendance_records")
        .select("id, attendance_id, student_id, status")
        .in("attendance_id", attendanceIds);

      if (recError) {
        console.warn("Could not fetch attendance records:", recError);
      }

      // Fetch student names/codes (plus enrollment snapshots) for student search
      const studentIds = [
        ...new Set((records || []).map((r) => r.student_id).filter(Boolean)),
      ];
      const studentInfoMap = new Map();
      if (studentIds.length > 0) {
        const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
        let snapshotQuery = client
          .from("student_enrollments")
          .select("student_id, student_name_snapshot, student_code_snapshot")
          .in("student_id", studentIds)
          .not("student_name_snapshot", "is", null);
        if (schoolId) snapshotQuery = snapshotQuery.eq("school_id", schoolId);

        const [studentsRes, snapshotsRes] = await Promise.all([
          client
            .from("students")
            .select("id, student_id, profiles ( full_name )")
            .in("id", studentIds),
          snapshotQuery,
        ]);

        const snapshotMap = new Map();
        if (!snapshotsRes.error && snapshotsRes.data) {
          snapshotsRes.data.forEach((enr) => {
            if (!snapshotMap.has(enr.student_id)) {
              snapshotMap.set(enr.student_id, enr);
            }
          });
        }

        const liveMap = new Map();
        if (!studentsRes.error && studentsRes.data) {
          studentsRes.data.forEach((s) => liveMap.set(s.id, s));
        }

        studentIds.forEach((id) => {
          const live = liveMap.get(id);
          const snap = snapshotMap.get(id);
          const displayName = live?.profiles?.full_name || snap?.student_name_snapshot || "Unknown Student";
          const displayCode = live?.student_id || snap?.student_code_snapshot || "N/A";
          studentInfoMap.set(id, {
            displayName,
            displayCode,
            name: displayName.toLowerCase(),
            code: displayCode.toLowerCase(),
          });
        });
      }

      // Group records by attendance_id
      const recordsBySession = new Map();
      (records || []).forEach((r) => {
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
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load attendance data.</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load student attendance records.</td></tr>`;
      }
    }
  }

  function applyStudentSearchAndRender() {
    const queryText = (filterStudentSearch?.value || "").trim().toLowerCase();
    const collectedStudentRecords = [];

    allAttendanceData = cachedSessions
      .map((session) => {
        let sessionRecords = cachedRecordsBySession.get(session.id) || [];
        if (queryText) {
          sessionRecords = sessionRecords.filter((r) => {
            const info = cachedStudentInfoMap.get(r.student_id);
            if (!info) return false;
            return info.name.includes(queryText) || info.code.includes(queryText);
          });
        }

        let present = 0;
        let absent = 0;
        let late = 0;
        let excused = 0;

        sessionRecords.forEach((r) => {
          const st = (r.status || "").toLowerCase();
          if (st === "present") present++;
          else if (st === "absent") absent++;
          else if (st === "late") late++;
          else if (st === "excused") excused++;

          const info = cachedStudentInfoMap.get(r.student_id);
          collectedStudentRecords.push({
            date: session.date || "N/A",
            studentCode: info?.displayCode || "N/A",
            studentName: info?.displayName || "Unknown Student",
            className: session.classes?.name || "N/A",
            subjectName: session.subjects?.name || "General",
            termName: session.terms?.name || "N/A",
            yearLabel: session.academic_years?.year_label || "N/A",
            status: st || "absent",
          });
        });

        const totalEnrolled = sessionRecords.length;
        const rate =
          totalEnrolled > 0 ? ((present + late) / totalEnrolled) * 100 : 0;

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
      .filter((session) => !queryText || session.totalEnrolled > 0);

    allStudentRecordsData = collectedStudentRecords;
    renderSummary(allAttendanceData);
    renderDetails(allStudentRecordsData);
  }

  function renderSummary(sessions) {
    if (!summaryBody) return;

    if (!sessions || sessions.length === 0) {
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

    let totalEnrolled = 0;
    let totalPresent = 0;
    let totalAbsent = 0;

    sessions.forEach((s) => {
      totalEnrolled += s.totalEnrolled;
      totalPresent += s.present + s.late;
      totalAbsent += s.absent + s.excused;
    });

    const overallRate =
      totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
    const presentPercent =
      totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
    const absentPercent =
      totalEnrolled > 0 ? (totalAbsent / totalEnrolled) * 100 : 0;

    let descriptor = "Good";
    let badgeClass = "medium";
    if (overallRate >= 90) {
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

    summaryBody.innerHTML = `
      <tr>
        <td>
          <strong>${descriptor}</strong> 
          <small style="color: #64748b;">(${ReportsCommon.formatNumber(totalEnrolled)} records)</small>
        </td>
        <td>
          <span style="color: #16a34a; font-weight: 600;">
            ${ReportsCommon.formatNumber(totalPresent)} (${ReportsCommon.formatPercent(presentPercent)})
          </span>
        </td>
        <td>
          <span style="color: #dc2626; font-weight: 600;">
            ${ReportsCommon.formatNumber(totalAbsent)} (${ReportsCommon.formatPercent(absentPercent)})
          </span>
        </td>
        <td>
          <span class="rate-badge ${badgeClass}">${ReportsCommon.formatPercent(overallRate)}</span>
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

  function renderDetails(records) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${records.length} ${records.length === 1 ? "record" : "records"}`;
    }

    if (!records || records.length === 0) {
      ReportsCommon.renderEmpty(
        detailBody,
        7,
        "No student attendance records match the selected filters.",
      );
      return;
    }

    detailBody.innerHTML = records
      .map((r) => {
        const badgeClass =
          r.status === "present"
            ? "high"
            : r.status === "late" || r.status === "excused"
              ? "medium"
              : "low";
        return `
          <tr>
            <td><strong>${ReportsCommon.escapeHTML(r.date)}</strong></td>
            <td><code>${ReportsCommon.escapeHTML(r.studentCode)}</code></td>
            <td><strong>${ReportsCommon.escapeHTML(r.studentName)}</strong></td>
            <td>${ReportsCommon.escapeHTML(r.className)}</td>
            <td>${ReportsCommon.escapeHTML(r.subjectName)}</td>
            <td>${ReportsCommon.escapeHTML(r.termName)}</td>
            <td><span class="rate-badge ${badgeClass}" style="text-transform: capitalize;">${ReportsCommon.escapeHTML(r.status)}</span></td>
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
    const sheet = document.getElementById("attendancePrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const schoolName = school.school_name || "School Attendance Report";
    const schoolAddress = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const logoHtml = school.logo_url
      ? `<img class="ap-logo" src="${esc(school.logo_url)}" alt="${esc(schoolName)} logo" />`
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

    let totalEnrolled = 0;
    let totalPresent = 0;
    let totalAbsent = 0;
    allAttendanceData.forEach((s) => {
      totalEnrolled += s.totalEnrolled;
      totalPresent += s.present + s.late;
      totalAbsent += s.absent + s.excused;
    });

    const overallRate =
      totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
    const presentPercent =
      totalEnrolled > 0 ? (totalPresent / totalEnrolled) * 100 : 0;
    const absentPercent =
      totalEnrolled > 0 ? (totalAbsent / totalEnrolled) * 100 : 0;
    const rateBadgeClass =
      overallRate >= 75 ? "high" : overallRate >= 60 ? "medium" : "low";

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
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(totalEnrolled)}</span>
          </div>
          <div class="ap-kpi-card is-present">
            <span class="ap-kpi-label">Present (${ReportsCommon.formatPercent(presentPercent)})</span>
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(totalPresent)}</span>
          </div>
          <div class="ap-kpi-card is-absent">
            <span class="ap-kpi-label">Absent (${ReportsCommon.formatPercent(absentPercent)})</span>
            <span class="ap-kpi-value">${ReportsCommon.formatNumber(totalAbsent)}</span>
          </div>
          <div class="ap-kpi-card is-rate">
            <span class="ap-kpi-label">Overall Attendance Rate</span>
            <span class="ap-kpi-value"><span class="ap-pill ${rateBadgeClass}">${ReportsCommon.formatPercent(overallRate)}</span></span>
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
