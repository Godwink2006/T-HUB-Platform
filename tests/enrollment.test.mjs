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
