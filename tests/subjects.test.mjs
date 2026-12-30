import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("subjects page exposes modern layout, KPIs, filters, modal accessibility, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "subjects.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "subjects.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "subjects.js"), "utf8");

  assert.match(html, /<body\s+class="subjects-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "subActiveChip",
    "subCountChip",
    "refreshSubjectsBtn",
    "addSubject",
    "subKpiTotal",
    "subKpiActiveCard",
    "subKpiActive",
    "subKpiDepts",
    "subKpiDescriptions",
    "searchSubjectInput",
    "filterDepartmentSelect",
    "filterStatusSelect",
    "subResetFiltersBtn",
    "subShownPill",
    "subjectsTableBody",
    "subTableFooter",
    "subFooterSummary",
    "subjectModal",
    "subjectForm",
    "subjectNameInput",
    "departmentSelect",
    "statusSelect",
    "descriptionInput",
    "editSubjectModal",
    "editSubjectForm",
    "editSubjectId",
    "editSubjectNameInput",
    "editDepartmentSelect",
    "editStatusSelect",
    "editDescriptionInput",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/subjects.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/subjects.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/subjects.html");

  assert.match(css, /body\.subjects-page/);
  assert.match(css, /\.sub-kpis/);
  assert.match(css, /\.sub-table-scroll/);
  assert.match(css, /\.sub-dept-pill/);
  assert.match(css, /\.subjects-status-active/);
  assert.match(css, /\.subjects-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton\("refreshSubjectsBtn",\s*refreshSubjectsPage\)/);
  assert.match(source, /only its status can be changed/);
});

test("subjects filter, summary, and error helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "subjects.js"), "utf8");
  const start = source.indexOf("function escapeHTML(str)");
  const end = source.indexOf("function showSubjectError(");
  assert.ok(start !== -1 && end > start, "Pure subjects helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { filterSubjectRecords, summarizeSubjectRecords, getSubjectErrorMessage, formatDateTime };`,
    ctx,
  );

  const sampleSubjects = [
    {
      id: "s1",
      name: "Mathematics",
      department_id: "d1",
      departments: { id: "d1", name: "Sciences" },
      description: "Algebra and calculus.",
      status: "Active",
    },
    {
      id: "s2",
      name: "English Literature",
      department_id: "d2",
      departments: { id: "d2", name: "Humanities" },
      description: "",
      status: "Active",
    },
    {
      id: "s3",
      name: "Agriculture",
      department_id: null,
      departments: null,
      description: "Crop science.",
      status: "Inactive",
    },
  ];

  const summary = ctx.api.summarizeSubjectRecords(sampleSubjects);
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.linkedCount, 2);
  assert.equal(summary.distinctDepartmentsCount, 2);
  assert.equal(summary.withDescriptionCount, 2);

  assert.equal(ctx.api.filterSubjectRecords(sampleSubjects, {}).length, 3);
  assert.equal(ctx.api.filterSubjectRecords(sampleSubjects, { departmentId: "d1" }).length, 1);
  assert.equal(ctx.api.filterSubjectRecords(sampleSubjects, { status: "inactive" }).length, 1);
  assert.equal(ctx.api.filterSubjectRecords(sampleSubjects, { query: "humanities" }).length, 1);
  assert.equal(ctx.api.formatDateTime("bad-date"), "N/A");

  assert.match(
    ctx.api.getSubjectErrorMessage(
      { code: "23514", message: "only its status can be changed" },
      "update",
    ),
    /Only its status can be changed/,
  );
});
