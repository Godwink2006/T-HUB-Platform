import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("assessments page exposes modern layout, KPIs, search/year/status filters, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "assessments.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "assessments.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "assessments.js"), "utf8");

  assert.match(html, /<body\s+class="assessments-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "asmActivePeriodChip",
    "asmCategoriesChip",
    "refreshAssessmentsBtn",
    "addCategoryBtn",
    "addAssessment",
    "asmKpiPeriods",
    "asmKpiPeriodsSub",
    "asmKpiActiveCard",
    "asmKpiActivePeriod",
    "asmKpiActiveWindow",
    "asmKpiCategories",
    "asmKpiCategoriesSub",
    "asmKpiWeight",
    "asmKpiWeightSub",
    "searchAssessmentInput",
    "filterAssessmentYearSelect",
    "filterAssessmentStatusSelect",
    "asmResetFiltersBtn",
    "asmShownPill",
    "asmPeriodsCountBadge",
    "assessmentsTableBody",
    "asmPeriodsFooter",
    "asmCategoriesCountBadge",
    "categoriesTableBody",
    "asmCategoriesFooter",
    "assessmentModal",
    "editAssessmentModal",
    "categoryModal",
    "editCategoryModal",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/assessments.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/assessments.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/assessments.html");
  assert.doesNotMatch(html, /fa-calendar-range/, "avoid Pro-only FA icon class");
  assert.match(html, /fa-calendar-days/);

  assert.match(css, /body\.assessments-page/);
  assert.match(css, /\.asm-kpis/);
  assert.match(css, /\.assessment-modal\.active/);
  assert.match(css, /\.assessment-status-active/);
  assert.match(css, /\.asm-marks-pill/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\.limit\(5\)/, "Removes hardcoded 5-period query limit");
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /window\.bindPageRefreshButton\("refreshAssessmentsBtn",\s*refreshAssessmentsPage\)/);
});

test("assessments helper functions compute schedule states, filters, summaries, and DB error messages", async () => {
  const source = await readFile(path.join(projectRoot, "js", "assessments.js"), "utf8");
  const start = source.indexOf("function escapeHTML(");
  const end = source.indexOf("function showAssessmentError(");
  assert.ok(start !== -1 && end > start, "Pure assessments helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}
globalThis.api = {
  getAssessmentScheduleState,
  filterAssessmentRecords,
  summarizeAssessmentConfig,
  getAssessmentErrorMessage,
};`,
    ctx,
  );

  const {
    getAssessmentScheduleState,
    filterAssessmentRecords,
    summarizeAssessmentConfig,
    getAssessmentErrorMessage,
  } = ctx.api;

  assert.equal(
    getAssessmentScheduleState(
      { status: "Active", start_date: "2026-09-01", end_date: "2026-10-15" },
      "2026-09-20",
    ).label,
    "Open Today",
  );
  assert.equal(
    getAssessmentScheduleState(
      { status: "Active", start_date: "2026-11-01", end_date: "2026-12-10" },
      "2026-10-01",
    ).label,
    "Upcoming",
  );
  assert.equal(
    getAssessmentScheduleState(
      { status: "Active", start_date: "2026-09-01", end_date: "2026-09-30" },
      "2026-10-05",
    ).label,
    "Window Ended",
  );
  assert.equal(getAssessmentScheduleState({ status: "Inactive" }, "2026-10-05").label, "Inactive Period");

  const samplePeriods = [
    {
      id: "a1",
      name: "1st Period",
      academic_year_id: "y1",
      academic_year_label: "2026/2027",
      start_date: "2026-09-01",
      end_date: "2026-10-15",
      maximum_marks: 100,
      status: "Inactive",
    },
    {
      id: "a2",
      name: "2nd Period",
      academic_year_id: "y1",
      academic_year_label: "2026/2027",
      start_date: "2026-10-16",
      end_date: "2026-12-01",
      maximum_marks: 100,
      status: "Active",
    },
  ];
  const sampleCategories = [
    { id: "c1", name: "Quiz", marks: 15, status: "Active", description: "Weekly check" },
    { id: "c2", name: "Exam", marks: 50, status: "Active", description: "Final exam" },
    { id: "c3", name: "Homework", marks: 10, status: "Inactive", description: "Take-home" },
  ];

  const byYear = filterAssessmentRecords(samplePeriods, sampleCategories, {
    yearId: "y1",
    status: "active",
  });
  assert.equal(byYear.periods.length, 1);
  assert.equal(byYear.periods[0].id, "a2");
  assert.equal(byYear.categories.length, 2);

  const bySearch = filterAssessmentRecords(samplePeriods, sampleCategories, { searchTerm: "quiz" });
  assert.equal(bySearch.periods.length, 0);
  assert.equal(bySearch.categories.length, 1);
  assert.equal(bySearch.categories[0].id, "c1");

  const summary = summarizeAssessmentConfig(samplePeriods, sampleCategories);
  assert.equal(summary.totalPeriods, 2);
  assert.equal(summary.activePeriodsCount, 1);
  assert.equal(summary.activePeriod.name, "2nd Period");
  assert.equal(summary.totalCategories, 3);
  assert.equal(summary.activeCategoriesCount, 2);
  assert.equal(summary.inactiveCategoriesCount, 1);
  assert.equal(summary.activeMarksTotal, 65);
  assert.equal(summary.distinctYearsCount, 1);

  assert.match(
    getAssessmentErrorMessage(
      { code: "23505", message: "unique_active_assessment_per_school" },
      "create",
      "assessment",
    ),
    /only one assessment can be active/i,
  );
  assert.match(
    getAssessmentErrorMessage(
      { code: "23505", message: "unique_school_assessment_category_name" },
      "create",
      "category",
    ),
    /active category with this name already exists/i,
  );
  assert.match(
    getAssessmentErrorMessage(
      { code: "23514", message: "assessment is already in use: only start_date, end_date, and status can be changed" },
      "update",
      "assessment",
    ),
    /already used by attendance or grades/i,
  );
  assert.match(
    getAssessmentErrorMessage(
      { code: "23514", message: "assessment category is already used by grades" },
      "update",
      "category",
    ),
    /already has grades/i,
  );
  assert.match(
    getAssessmentErrorMessage({ message: "School is not active" }, "update", "assessment"),
    /inactive/i,
  );
});
