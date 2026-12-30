import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("classes page exposes modern layout, KPIs, level/status filters, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "classes.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "classes.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "classes.js"), "utf8");

  assert.match(html, /<body\s+class="classes-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "clsActiveChip",
    "clsCountChip",
    "refreshClassesBtn",
    "addClass",
    "clsKpiTotal",
    "clsKpiActiveCard",
    "clsKpiActive",
    "clsKpiCapacity",
    "clsKpiLevels",
    "classSearchInput",
    "levelFilter",
    "statusFilter",
    "clsResetFiltersBtn",
    "clsShownPill",
    "classesTableBody",
    "clsTableFooter",
    "clsFooterSummary",
    "classModal",
    "classForm",
    "className",
    "schoolLevel",
    "schoolLevelHidden",
    "capacity",
    "status",
    "description",
    "editClassModal",
    "editClassForm",
    "editClassId",
    "editClassName",
    "editSchoolLevel",
    "editCapacity",
    "editStatus",
    "editDescription",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/classes.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/classes.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/classes.html");

  assert.match(css, /body\.classes-page/);
  assert.match(css, /\.cls-kpis/);
  assert.match(css, /\.cls-table-scroll/);
  assert.match(css, /\.cls-level-pill--senior_secondary/);
  assert.match(css, /\.classes-status-active/);
  assert.match(css, /\.classes-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton\("refreshClassesBtn",\s*loadClasses\)/);
  assert.match(source, /compareClassRecordsNaturally/);
});

test("classes natural sorting, level detection, filtering, and KPI summary helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "classes.js"), "utf8");
  const start = source.indexOf("function getSchoolLevelFromClass(className)");
  const end = source.indexOf("function showClassError(error, action)");
  assert.ok(start !== -1 && end > start, "Pure classes helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { getSchoolLevelFromClass, formatSchoolLevel, compareClassRecordsNaturally, filterClassRecords, summarizeClassRecords };`,
    ctx,
  );

  assert.equal(ctx.api.getSchoolLevelFromClass("ABC"), "nursery");
  assert.equal(ctx.api.getSchoolLevelFromClass("Grade 2"), "junior_primary");
  assert.equal(ctx.api.getSchoolLevelFromClass("Grade 5"), "senior_primary");
  assert.equal(ctx.api.getSchoolLevelFromClass("Grade 8 B"), "junior_secondary");
  assert.equal(ctx.api.getSchoolLevelFromClass("Grade 12 A"), "senior_secondary");

  const unsorted = [
    { id: "c4", name: "Grade 12", school_level: "senior_secondary", capacity: 35, status: "active" },
    { id: "c1", name: "Grade 2", school_level: "junior_primary", capacity: 40, status: "active" },
    { id: "c0", name: "ABC", school_level: "nursery", capacity: 25, status: "active" },
    { id: "c3", name: "Grade 10 B", school_level: "senior_secondary", capacity: 30, status: "inactive", description: "Science track" },
    { id: "c2", name: "Grade 10 A", school_level: "senior_secondary", capacity: 30, status: "active" },
  ];

  const sortedNames = [...unsorted]
    .sort(ctx.api.compareClassRecordsNaturally)
    .map((c) => c.name);
  assert.deepEqual(sortedNames, ["ABC", "Grade 2", "Grade 10 A", "Grade 10 B", "Grade 12"]);

  const summary = ctx.api.summarizeClassRecords(unsorted);
  assert.equal(summary.total, 5);
  assert.equal(summary.activeCount, 4);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.totalActiveCapacity, 130);
  assert.equal(summary.totalCapacity, 160);
  assert.equal(summary.activeLevelsCount, 3);

  assert.equal(ctx.api.filterClassRecords(unsorted, { level: "senior_secondary" }).length, 3);
  assert.equal(ctx.api.filterClassRecords(unsorted, { status: "inactive" }).length, 1);
  assert.equal(ctx.api.filterClassRecords(unsorted, { query: "science track" }).length, 1);
});
