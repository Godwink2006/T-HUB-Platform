import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function escapeHtmlForTest(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

test("teachers page HTML exposes modern KPIs, filters, summary footer, and FontAwesome modal icons", async () => {
  const html = await readFile(path.join(projectRoot, "html", "teachers.html"), "utf8");

  assert.match(html, /<body class="teachers-page">/);
  assert.match(html, /id="refreshTeachersBtn"/);
  assert.match(html, /class="teachers-kpis"/);
  assert.match(html, /id="teaKpiTotal"/);
  assert.match(html, /id="teaKpiActive"/);
  assert.match(html, /id="teaKpiGender"/);
  assert.match(html, /id="teaKpiShowing"/);
  assert.match(html, /id="teacherDepartmentFilter"/);
  assert.match(html, /id="teacherGenderFilter"/);
  assert.match(html, /id="teacherStatusFilter"/);
  assert.match(html, /id="clearTeacherFiltersBtn"/);
  assert.match(html, /<th scope="col">Department<\/th>/);
  assert.match(html, /id="teachersTableSummary"/);
  assert.doesNotMatch(html, /fontsgoogleapis\.com/);
  assert.doesNotMatch(html, /bx bx-upload/);
  assert.doesNotMatch(html, /&times;/);
});

test("filterTeachersList filters safely by search text, department, gender, and status", async () => {
  const source = await readFile(path.join(projectRoot, "js", "teachers.js"), "utf8");
  const deptHelper = source.match(
    /function getTeacherDepartmentInfo\(teacher\) \{[\s\S]*?\n\}/,
  )?.[0];
  const filterHelper = source.match(
    /function filterTeachersList\(teachers, filters = \{\}\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(deptHelper && filterHelper, "expected teacher filter helpers");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${deptHelper}\n${filterHelper}\nglobalThis.getDept = getTeacherDepartmentInfo;\nglobalThis.filterList = filterTeachersList;`,
    ctx,
  );

  const sampleTeachers = [
    {
      id: "t-1",
      staff_id: "TCH-101",
      department_id: "dept-sci",
      gender: "Female",
      qualification: "Master of Education",
      departments: { id: "dept-sci", name: "Sciences" },
      profiles: {
        full_name: "Martha Flomo",
        email: "martha@example.test",
        status: "Active",
      },
    },
    {
      id: "t-2",
      staff_id: "TCH-102",
      department_id: "dept-hum",
      gender: "Male",
      qualification: "Bachelor of Education",
      departments: [{ id: "dept-hum", name: "Humanities" }],
      profiles: {
        full_name: "Joseph Kollie",
        email: "joseph@example.test",
        status: "Inactive",
      },
    },
  ];

  assert.deepEqual(
    Array.from(ctx.filterList(sampleTeachers, { query: "TCH-101" }), (t) => t.id),
    ["t-1"],
  );
  assert.deepEqual(
    Array.from(ctx.filterList(sampleTeachers, { query: "humanities" }), (t) => t.id),
    ["t-2"],
  );
  assert.deepEqual(
    Array.from(ctx.filterList(sampleTeachers, { departmentId: "dept-hum" }), (t) => t.id),
    ["t-2"],
  );
  assert.deepEqual(
    Array.from(ctx.filterList(sampleTeachers, { gender: "female" }), (t) => t.id),
    ["t-1"],
  );
  assert.deepEqual(
    Array.from(ctx.filterList(sampleTeachers, { status: "inactive" }), (t) => t.id),
    ["t-2"],
  );
});

test("buildTeacherRowHtml renders Department badge and escapes untrusted teacher fields", async () => {
  const source = await readFile(path.join(projectRoot, "js", "teachers.js"), "utf8");
  const deptHelper = source.match(
    /function getTeacherDepartmentInfo\(teacher\) \{[\s\S]*?\n\}/,
  )?.[0];
  const rowHelper = source.match(
    /function buildTeacherRowHtml\(teacher\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(deptHelper && rowHelper, "expected teacher row builder helper");

  const ctx = vm.createContext({
    DEFAULT_AVATAR: "/avatar.png",
    escapeHTML: escapeHtmlForTest,
  });
  vm.runInContext(
    `${deptHelper}\n${rowHelper}\nglobalThis.buildRow = buildTeacherRowHtml;`,
    ctx,
  );

  const html = ctx.buildRow({
    id: "t-xss",
    staff_id: "TCH-<99>",
    gender: "Female",
    qualification: "Doctor of Education",
    departments: { id: "d1", name: "<Science>" },
    profiles: {
      full_name: '<script>alert("x")</script>',
      email: "teacher+<1>@example.test",
      status: "inactive",
      photo_url: "https://example.test/photo.jpg",
    },
  });

  assert.match(html, /class="tea-dept-pill">&lt;Science&gt;<\/span>/);
  assert.match(html, /class="tea-qual-sub">Doctor of Education<\/small>/);
  assert.match(html, /class="teachers-status-inactive"[\s\S]*?Inactive/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<Science>/);
});
