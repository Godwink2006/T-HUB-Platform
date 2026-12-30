import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("department page exposes modern layout, KPIs, search/status filters, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "department.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "department.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "department.js"), "utf8");

  assert.match(html, /<body\s+class="department-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "deptActiveChip",
    "deptCountChip",
    "refreshDepartmentsBtn",
    "addDepartment",
    "deptKpiTotal",
    "deptKpiActiveCard",
    "deptKpiActive",
    "deptKpiSubjects",
    "deptKpiTeachers",
    "deptSearchInput",
    "deptStatusFilter",
    "deptResetFiltersBtn",
    "deptShownPill",
    "departmentsTableBody",
    "deptTableFooter",
    "deptFooterSummary",
    "departmentModal",
    "departmentForm",
    "departmentName",
    "departmentDescription",
    "departmentStatus",
    "editDepartmentModal",
    "editDepartmentForm",
    "editDepartmentId",
    "editDepartmentName",
    "editDescription",
    "editStatus",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/department.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/department.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/department.html");

  assert.match(css, /body\.department-page/);
  assert.match(css, /\.dept-kpis/);
  assert.match(css, /\.dept-table-scroll/);
  assert.match(css, /\.dept-res-pill/);
  assert.match(css, /\.departments-status-active/);
  assert.match(css, /\.departments-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton\("refreshDepartmentsBtn",\s*loadDepartments\)/);
});

test("department summary and filter helpers compute linked subject/teacher counts accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "department.js"), "utf8");
  const start = source.indexOf("function summarizeDepartmentRecords(");
  const end = source.indexOf("function showDepartmentError(");
  assert.ok(start !== -1 && end > start, "Pure department helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { summarizeDepartmentRecords, filterDepartmentRecords, getDepartmentErrorMessage };`,
    ctx,
  );

  const sampleDepts = [
    { id: "d1", name: "Sciences", description: "Physics, Chemistry, Biology", status: "active" },
    { id: "d2", name: "Humanities", description: "History and Literature", status: "active" },
    { id: "d3", name: "Vocational", description: "Technical skills", status: "inactive" },
  ];
  const sampleSubjects = [
    { id: "s1", department_id: "d1" },
    { id: "s2", department_id: "d1" },
    { id: "s3", department_id: "d2" },
  ];
  const sampleTeachers = [
    { id: "t1", department_id: "d1" },
    { id: "t2", department_id: "d2" },
    { id: "t3", department_id: "d2" },
  ];

  const summary = ctx.api.summarizeDepartmentRecords(
    sampleDepts,
    sampleSubjects,
    sampleTeachers,
  );
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.totalLinkedSubjects, 3);
  assert.equal(summary.totalLinkedTeachers, 3);
  assert.equal(summary.subjectCountsByDept.get("d1"), 2);
  assert.equal(summary.teacherCountsByDept.get("d2"), 2);

  assert.equal(ctx.api.filterDepartmentRecords(sampleDepts, {}).length, 3);
  assert.equal(ctx.api.filterDepartmentRecords(sampleDepts, { status: "active" }).length, 2);
  assert.equal(ctx.api.filterDepartmentRecords(sampleDepts, { query: "physics" }).length, 1);
  assert.match(ctx.api.getDepartmentErrorMessage({ code: "23505" }, "create"), /already exists/i);
});
