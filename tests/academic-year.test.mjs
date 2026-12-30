import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("academic year page exposes modern layout, KPIs, filters, modal accessibility, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "academic-year.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "academic-year.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "academic-year.js"), "utf8");

  assert.match(html, /<body\s+class="academic-year-page"/);
  assert.ok(html.includes('href="/css/academic-year.css"'), "Loads dedicated academic-year stylesheet");
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "ayActiveChip",
    "ayCountChip",
    "refreshAcademicYearsBtn",
    "addAcademicYear",
    "ayKpiActiveCard",
    "ayKpiActiveName",
    "ayKpiTotal",
    "ayKpiTerms",
    "ayKpiLatest",
    "aySearchInput",
    "ayStatusFilter",
    "ayResetFiltersBtn",
    "ayShownPill",
    "ayTableFooter",
    "ayFooterSummary",
    "academicYearModal",
    "academicYearForm",
    "addYearSelect",
    "addStatusSelect",
    "closeAcademicYearModal",
    "cancelAcademicYearModal",
    "editAcademicYearModal",
    "editAcademicYearForm",
    "editYearSelect",
    "editStatusSelect",
    "closeEditAcademicYearModal",
    "cancelEditAcademicYearModal",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/academic-year.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/academic-year.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/academic-year.html");

  assert.match(css, /body\.academic-year-page/);
  assert.match(css, /\.ay-kpis/);
  assert.match(css, /\.ay-controls-bar/);
  assert.match(css, /\.ay-table-scroll/);
  assert.match(css, /\.academic-years-status-active/);
  assert.match(css, /\.academic-years-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton\("refreshAcademicYearsBtn",\s*loadAcademicYears\)/);
  assert.match(source, /handleSingleActiveStatus/);
});

test("academic year summary, filter, and option helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "academic-year.js"), "utf8");
  const start = source.indexOf("function summarizeAcademicYearRecords(");
  const end = source.indexOf("function getAcademicYearFilters()");
  assert.ok(start !== -1 && end > start, "Pure academic-year helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { summarizeAcademicYearRecords, filterAcademicYearRecords, buildAddYearOptionStates };`,
    ctx,
  );

  const sampleYears = [
    { id: "y2", year_label: "2026/2027", status: "Active" },
    { id: "y1", year_label: "2025/2026", status: "Inactive" },
  ];
  const sampleTerms = [
    { id: "t1", academic_year_id: "y2", name: "1st Semester", status: "Active" },
    { id: "t2", academic_year_id: "y2", name: "2nd Semester", status: "Inactive" },
    { id: "t3", academic_year_id: "y1", name: "1st Semester", status: "Inactive" },
  ];

  const summary = ctx.api.summarizeAcademicYearRecords(sampleYears, sampleTerms);
  assert.equal(summary.total, 2);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.activeYear?.id, "y2");
  assert.equal(summary.latestYear?.year_label, "2026/2027");
  assert.equal(summary.totalLinkedTerms, 3);
  assert.equal(summary.termSummaryByYearId.get("y2")?.total, 2);

  assert.equal(
    ctx.api.filterAcademicYearRecords(sampleYears, {}, summary.termSummaryByYearId).length,
    2,
  );
  assert.equal(
    ctx.api.filterAcademicYearRecords(
      sampleYears,
      { status: "Active" },
      summary.termSummaryByYearId,
    ).length,
    1,
  );
  assert.equal(
    ctx.api.filterAcademicYearRecords(
      sampleYears,
      { query: "2nd semester" },
      summary.termSummaryByYearId,
    ).length,
    1,
  );

  const optionStates = ctx.api.buildAddYearOptionStates(
    ["2027/2028", "2026/2027", "2025/2026"],
    sampleYears,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(optionStates)), [
    { value: "2027/2028", exists: false },
    { value: "2026/2027", exists: true },
    { value: "2025/2026", exists: true },
  ]);
});
