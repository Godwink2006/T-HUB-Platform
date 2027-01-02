import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("enrollment HTML renders modern KPIs, scope chip, docked bulk bar, and modal header controls", async () => {
  const html = await readFile(path.join(projectRoot, "html", "enrollment.html"), "utf8");

  assert.match(html, /<body class="enrollment-page">/);
  assert.match(html, /id="enrScopeChip"/);
  assert.match(html, /id="refreshEnrollmentBtn"/);
  assert.match(html, /id="btnReceiveStudentTransfer"/);
  assert.match(html, /class="enrollment-kpis"/);
  assert.match(html, /id="enrKpiTotal"/);
  assert.match(html, /id="enrKpiStanding"/);
  assert.match(html, /id="enrKpiSelected"/);
  assert.match(html, /id="enrKpiCompleted"/);
  assert.match(html, /id="enrollmentFooterSummary"/);
  assert.match(html, /id="clearEnrollmentSelectionBtn"/);
  assert.match(html, /id="closeActionModal"/);
  assert.match(html, /id="btnGenerateTransferCode"/);
  assert.match(html, /id="btnChangeStatus"/);
  assert.match(html, /id="btnSemesterMove"/);
  assert.match(html, /id="btnPromoteStudents"/);
  assert.match(html, /id="btnNewYearMove"/);
  assert.match(html, /id="btnPromoteNextYear"/);
  assert.match(html, /id="btnPromoteGrade9To10"/);
  assert.match(html, /id="btnPromoteGrade9To10yearly"/);
  assert.doesNotMatch(html, /fontsgoogleapis\.com/);
});

test("summarizeEnrollmentStatuses counts standing, transferred, and graduated records cleanly", async () => {
  const source = await readFile(path.join(projectRoot, "js", "enrollment.js"), "utf8");
  const summaryFn = source.match(
    /function summarizeEnrollmentStatuses\(items = \[\]\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(summaryFn, "expected summarizeEnrollmentStatuses helper");

  const ctx = vm.createContext({});
  vm.runInContext(`${summaryFn}\nglobalThis.summarize = summarizeEnrollmentStatuses;`, ctx);

  const result = ctx.summarize([
    { enrollment_status: "Normal" },
    { dataset: { status: "Promoted" } },
    { dataset: { status: "Repeating" } },
    { dataset: { status: "Transferred" } },
    { enrollment_status: "Graduated" },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    total: 5,
    standing: 3,
    transferred: 1,
    graduated: 1,
  });

  assert.match(source, /searchText = `\$\{studentName\} \$\{studentCode\}/);
  assert.match(source, /class="enr-class-pill"/);
});

test("dashboard get_dashboard_stats migration handles active academic year and term across calendar boundaries", async () => {
  const [migrationSql, dashboardHtml, dashboardJs] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270102000200_fix_dashboard_enrollment_stats.sql",
      ),
      "utf8",
    ),
    readFile(path.join(projectRoot, "html", "dashboard.html"), "utf8"),
    readFile(path.join(projectRoot, "js", "dashboard.js"), "utf8"),
  ]);

  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.get_dashboard_stats\(/);
  assert.match(migrationSql, /SET search_path = ''/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.match(migrationSql, /IF p_filter_type = 'term' THEN/);
  assert.match(migrationSql, /IF p_filter_type = 'year' AND active_year_id IS NOT NULL THEN/);
  assert.match(migrationSql, /ELSIF p_filter_type = 'term' AND active_term_id IS NOT NULL THEN/);
  assert.match(
    migrationSql,
    /NOT IN \('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped'\)/,
  );
  assert.match(migrationSql, /REVOKE EXECUTE ON FUNCTION public\.get_dashboard_stats\(/);
  assert.match(migrationSql, /GRANT EXECUTE ON FUNCTION public\.get_dashboard_stats[\s\S]*TO authenticated;/);

  assert.match(dashboardHtml, /data-filter="term">This Term</);
  assert.match(dashboardHtml, /data-filter="year">This Year</);
  assert.match(dashboardJs, /loadEnrollmentStats\("year"\)/);
});

test("generate transfer code enforces pre-transfer clearance warning across finance, library, grades, and attendance", async () => {
  const [migrationSql, enrollmentJs, enrollmentCss] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270102000800_student_transfer_clearance_warning.sql",
      ),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "enrollment.js"), "utf8"),
    readFile(path.join(projectRoot, "css", "enrollment.css"), "utf8"),
  ]);

  // 1. SQL RPC checks all school modules and locks permissions safely
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.get_student_transfer_clearance\(/);
  assert.match(migrationSql, /SET search_path = ''/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.match(migrationSql, /public\.student_transfer_admins/);
  assert.match(migrationSql, /public\.student_fees/);
  assert.match(migrationSql, /public\.book_borrowings/);
  assert.match(migrationSql, /public\.grades/);
  assert.match(migrationSql, /public\.attendance/);
  assert.match(migrationSql, /public\.student_report_cards/);
  assert.match(migrationSql, /public\.parent_student_links/);
  assert.match(migrationSql, /linked_parent_count/);
  assert.match(migrationSql, /public\.student_transfers/);
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.get_student_transfer_clearance\(uuid\)[\s\S]*FROM PUBLIC, anon;/);
  assert.match(migrationSql, /GRANT EXECUTE ON FUNCTION public\.get_student_transfer_clearance\(uuid\)[\s\S]*TO authenticated;/);

  // 2. Frontend helper renders actionable warning, escapes values, and blocks code generation until confirmed
  const buildFnMatch = enrollmentJs.match(
    /function buildTransferClearanceWarningHtml\(\{ enrollment, summary, clearanceAvailable \}\) \{[\s\S]*?\r?\n  \}/,
  );
  const escapeFnMatch = enrollmentJs.match(/function escapeHtml\(str\) \{[\s\S]*?\r?\n\}/);
  assert.ok(buildFnMatch && escapeFnMatch, "expected transfer clearance builder and escapeHtml helpers");

  const ctx = vm.createContext({
    window: {
      formatSchoolMoney: (amount, code) => `${code ? `${code} ` : ""}${Number(amount).toFixed(2)}`,
    },
  });
  vm.runInContext(
    `${escapeFnMatch[0]}\n${buildFnMatch[0]}\nglobalThis.buildWarning = buildTransferClearanceWarningHtml;`,
    ctx,
  );

  const warnHtml = ctx.buildWarning({
    enrollment: { student_name_snapshot: "Alice <script>" },
    summary: {
      student_name: "Alice <script>",
      student_code: "ST-101",
      class_name: "Grade 10",
      year_label: "2026/2027",
      term_name: "Term 2",
      unpaid_fee_count: 1,
      outstanding_balance: 450,
      currency_code: "LRD",
      unreturned_book_count: 2,
      overdue_book_count: 1,
      sample_book_titles: ["Physics 101"],
      draft_grade_count: 1,
      submitted_grade_record_count: 4,
      draft_attendance_count: 1,
      report_card_count: 0,
      linked_parent_count: 2,
      linked_parent_names: ["Wil Sling (Parent)"],
      has_unused_transfer_code: true,
    },
    clearanceAvailable: true,
  });

  assert.match(warnHtml, /Alice &lt;script&gt;/);
  assert.doesNotMatch(warnHtml, /<script>/);
  assert.match(warnHtml, /Settle everything before transferring/);
  assert.match(warnHtml, /5 area\(s\) need attention/);
  assert.match(warnHtml, /LRD 450\.00/);
  assert.match(warnHtml, /Physics 101/);
  assert.match(warnHtml, /Wil Sling \(Parent\)/);
  assert.match(warnHtml, /href="finance\.html"/);
  assert.match(warnHtml, /href="library\.html"/);
  assert.match(warnHtml, /href="grades\.html"/);
  assert.match(warnHtml, /href="attendance\.html"/);
  assert.match(warnHtml, /href="parent-invitations\.html"/);
  assert.match(warnHtml, /id="confirmTransferClearanceCheck"/);
  assert.match(warnHtml, /already has an unused transfer code/);

  const clearHtml = ctx.buildWarning({
    enrollment: {},
    summary: {
      student_name: "Bob Johnson",
      unpaid_fee_count: 0,
      unreturned_book_count: 0,
      draft_grade_count: 0,
      submitted_grade_record_count: 6,
      draft_attendance_count: 0,
      report_card_count: 1,
      linked_parent_count: 0,
    },
    clearanceAvailable: true,
  });
  assert.match(clearHtml, /All automated checks clear/);

  const fallbackHtml = ctx.buildWarning({
    enrollment: { student_name_snapshot: "Fallback Student" },
    summary: null,
    clearanceAvailable: false,
  });
  assert.match(fallbackHtml, /Finance &amp; Fee Balances/);
  assert.match(fallbackHtml, /Library Books/);
  assert.match(fallbackHtml, /Grades &amp; Report Cards/);
  assert.match(fallbackHtml, /Attendance/);
  assert.match(fallbackHtml, /Linked Parents/);
  assert.match(fallbackHtml, /href="parent-invitations\.html"/);

  assert.match(enrollmentJs, /get_student_transfer_clearance/);
  assert.match(enrollmentJs, /modalConfirm\.disabled = true/);
  assert.match(enrollmentJs, /confirmTransferClearanceCheck/);
  assert.match(enrollmentJs, /is-clearance-wide/);
  assert.match(enrollmentJs, /modalBody\.scrollTop = 0/);

  const enrollmentHtml = await readFile(path.join(projectRoot, "html", "enrollment.html"), "utf8");
  assert.match(enrollmentHtml, /href="\/css\/enrollment\.css\?v=/);

  assert.match(enrollmentCss, /\.transfer-clearance-banner/);
  assert.match(enrollmentCss, /\.transfer-clearance-list[\s\S]*?repeat\(2,/);
  assert.match(enrollmentCss, /\.transfer-clearance-item\.is-warn/);
  assert.match(enrollmentCss, /body\.app-dark \.transfer-clearance-banner/);
});
