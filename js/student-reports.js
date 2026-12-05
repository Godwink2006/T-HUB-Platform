document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  const filterYear = document.getElementById("filterYear");
  const filterClass = document.getElementById("filterClass");
  const filterGender = document.getElementById("filterGender");
  const summaryBody = document.getElementById("studentSummaryBody");
  const detailBody = document.getElementById("studentDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allStudentsData = [];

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

  [filterYear, filterClass, filterGender].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  await fetchAndRenderData();

  async function fetchAndRenderData() {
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
      renderSummary(allStudentsData);
      renderDetails(allStudentsData);
    } catch (err) {
      console.error("Error fetching student reports:", err);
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

    if (!students || students.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button class="students-report-actions-btn btn-print" onclick="ReportsCommon.printReport()">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button class="students-report-actions-btn btn-excel" onclick="window.exportStudentReport()">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    const totalStudents = students.length;
    let maleCount = 0;
    let femaleCount = 0;
    let activeCount = 0;
    let inactiveCount = 0;

    students.forEach((s) => {
      const g = (s.gender || "").toLowerCase();
      if (g === "male") maleCount++;
      else if (g === "female") femaleCount++;

      const isInactive =
        typeof window.isAccountExplicitlyInactive === "function"
          ? window.isAccountExplicitlyInactive(s.profiles?.status)
          : String(s.profiles?.status || "").trim().toLowerCase() === "inactive";
      if (isInactive) inactiveCount++;
      else activeCount++;
    });

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(totalStudents)}</strong></td>
        <td>${ReportsCommon.formatNumber(maleCount)}</td>
        <td>${ReportsCommon.formatNumber(femaleCount)}</td>
        <td><span style="color: #16a34a; font-weight: 600;">${ReportsCommon.formatNumber(activeCount)}</span></td>
        <td><span style="color: #dc2626; font-weight: 600;">${ReportsCommon.formatNumber(inactiveCount)}</span></td>
        <td>
          <button class="students-report-actions-btn btn-print" title="Print Report" onclick="ReportsCommon.printReport()">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button class="students-report-actions-btn btn-pdf" title="Export PDF" onclick="ReportsCommon.printReport()">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button class="students-report-actions-btn btn-excel" title="Export Excel" onclick="window.exportStudentReport()">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function renderDetails(students) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${students.length} ${students.length === 1 ? "student" : "students"}`;
    }

    if (!students || students.length === 0) {
      ReportsCommon.renderEmpty(
        detailBody,
        6,
        "No students match the selected filters.",
      );
      return;
    }

    detailBody.innerHTML = students
      .map((item) => {
        const studentCode = item.student_id || "N/A";
        const studentName = item.profiles?.full_name || "Unknown Student";
        const gender = item.gender || "N/A";
        const className = item.classes?.name || "N/A";
        const yearLabel = item.academic_years?.year_label || "N/A";
        const rawStatus = String(item.profiles?.status || "active").trim();
        const isInactive =
          typeof window.isAccountExplicitlyInactive === "function"
            ? window.isAccountExplicitlyInactive(rawStatus)
            : rawStatus.toLowerCase() === "inactive";
        const statusBadge = isInactive
          ? `<span class="result-badge fail">${ReportsCommon.escapeHTML(rawStatus || "Inactive")}</span>`
          : `<span class="result-badge pass">${ReportsCommon.escapeHTML(rawStatus || "Active")}</span>`;

        return `
          <tr>
            <td><code>${ReportsCommon.escapeHTML(studentCode)}</code></td>
            <td><strong>${ReportsCommon.escapeHTML(studentName)}</strong></td>
            <td style="text-transform: capitalize;">${ReportsCommon.escapeHTML(gender)}</td>
            <td>${ReportsCommon.escapeHTML(className)}</td>
            <td>${ReportsCommon.escapeHTML(yearLabel)}</td>
            <td>${statusBadge}</td>
          </tr>
        `;
      })
      .join("");
  }

  window.exportStudentReport = function () {
    const headers = [
      "Student ID",
      "Student Name",
      "Gender",
      "Class",
      "Academic Year",
      "Status",
    ];

    const rows = allStudentsData.map((s) => [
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
