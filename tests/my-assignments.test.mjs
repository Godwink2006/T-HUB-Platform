import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const htmlPath = path.join(root, "html", "my-assignments.html");
const cssPath = path.join(root, "css", "my-assignments.css");
const jsPath = path.join(root, "js", "my-assignments.js");

const html = fs.readFileSync(htmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");
const js = fs.readFileSync(jsPath, "utf8");

function extractMyAssignmentHelpers() {
  const startIdx = js.indexOf("function compareClassNamesNaturally(");
  const endIdx = js.indexOf('if (typeof document !== "undefined")');
  assert.notEqual(startIdx, -1, "Expected compareClassNamesNaturally in js/my-assignments.js");
  assert.notEqual(endIdx, -1, "Expected document guard boundary in js/my-assignments.js");

  const slice = js.slice(startIdx, endIdx);
  const context = {
    Map,
    Set,
    Math,
    Array,
    Object,
    String,
    Boolean,
    encodeURIComponent,
  };
  vm.createContext(context);
  vm.runInContext(
    `${slice}\nthis.__helpers = {
      compareClassNamesNaturally,
      summarizeMyAssignments,
      filterMyAssignments,
      sortMyAssignments,
      collectAssignmentFilterOptions,
      escapeMaHtml,
      buildMyAssignmentCardHtml
    };`,
    context,
  );
  return context.__helpers;
}

test("html/my-assignments.html exposes modern workspace shell, fixed fonts URL, KPIs, filters, and CSP safety", () => {
  assert.match(html, /<body\s+class="my-assignments-page"/i);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid https://fonts.googleapis.com URL");
  assert.equal(html.includes("fontsgoogleapis.com"), false, "Fixed typo in Google Fonts domain");
  assert.ok(html.includes("@supabase/supabase-js@2.117.1"));

  for (const asset of [
    "/css/utils.css",
    "/css/app-visuals.css",
    "/css/my-assignments.css",
    "/js/supabase.js",
    "/js/utils.js",
    "/js/my-assignments.js",
    "/js/app-icons.js",
  ]) {
    assert.equal(html.includes(asset), true, `Missing asset: ${asset}`);
  }

  for (const id of [
    "maRoleChip",
    "maCountChip",
    "refreshAssignmentsBtn",
    "maKpiTotal",
    "maKpiHomeroom",
    "maKpiClasses",
    "maKpiSubjects",
    "maShownPill",
    "teacherSearchInput",
    "filterSubject",
    "filterClass",
    "filterAcademicYear",
    "clearAssignmentFilters",
    "assignmentsGrid",
    "toastContainer",
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `Missing DOM id="${id}"`);
  }

  assert.match(
    html,
    /<button[^>]*id="refreshAssignmentsBtn"[^>]*class="[^"]*\bpage-refresh-button\b[^"]*"[^>]*>[\s\S]*?<i\s+class="fa-solid fa-rotate"\s+aria-hidden="true"><\/i>[\s\S]*?<\/button>/,
  );
  assert.match(html, /href="my-timetable\.html"/);
  assert.match(html, /data-nav="academics\.html"/);
  assert.match(html, /data-ma-role="all"/);
  assert.match(html, /data-ma-role="class_teacher"/);
  assert.match(html, /data-ma-role="subject_teacher"/);

  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /href\s*=\s*["']\s*javascript:/i);
});

test("css/my-assignments.css and js/my-assignments.js uphold design tokens and security hygiene", () => {
  for (const selector of [
    "body.my-assignments-page",
    ".ma-topbar",
    ".ma-kpis",
    ".ma-controls",
    ".assignments-grid",
    ".assignment-card.is-homeroom",
    ".ma-state-card",
  ]) {
    assert.equal(css.includes(selector), true, `Missing CSS selector ${selector}`);
  }

  assert.equal(js.includes(".catch("), false);
  assert.equal(js.includes("window.confirm"), false);
  assert.doesNotMatch(js, /\son[a-z]+\s*=/i);
  assert.equal(js.includes("window.getAuthContext"), true);
  assert.equal(js.includes('from("teacher_assignments")'), true);
});

test("js/my-assignments.js pure helpers sort naturally, summarize KPIs, filter cleanly, and escape card HTML", () => {
  const {
    summarizeMyAssignments,
    filterMyAssignments,
    sortMyAssignments,
    collectAssignmentFilterOptions,
    buildMyAssignmentCardHtml,
  } = extractMyAssignmentHelpers();

  const sample = [
    {
      id: "a1",
      is_class_teacher: false,
      description: "Morning physics block",
      subjects: { id: "sub-phys", name: "Physics" },
      classes: { id: "cls-12", name: "Grade 12" },
      academic_years: { id: "yr-26", year_label: "2026/2027" },
    },
    {
      id: "a2",
      is_class_teacher: true,
      description: "Homeroom & mathematics",
      subjects: { id: "sub-math", name: "Mathematics" },
      classes: { id: "cls-2", name: "Grade 2" },
      academic_years: { id: "yr-26", year_label: "2026/2027" },
    },
    {
      id: "a3",
      is_class_teacher: false,
      description: "",
      subjects: { id: "sub-math", name: "Mathematics" },
      classes: { id: "cls-12", name: "Grade 12" },
      academic_years: { id: "yr-25", year_label: "2025/2026" },
    },
  ];

  const stats = summarizeMyAssignments(sample);
  assert.equal(stats.total, 3);
  assert.equal(stats.classTeacherCount, 1);
  assert.equal(stats.subjectTeacherCount, 2);
  assert.equal(stats.distinctClasses, 2);
  assert.equal(stats.distinctSubjects, 2);

  // Sorting places homeroom lead first, then natural class order
  const sorted = sortMyAssignments(sample);
  assert.equal(sorted[0].id, "a2");
  assert.equal(sorted[1].id, "a3");
  assert.equal(sorted[2].id, "a1");

  // Natural filter option order
  const opts = collectAssignmentFilterOptions(sample);
  assert.deepEqual(Array.from(opts.classes, ([, name]) => name), ["Grade 2", "Grade 12"]);
  assert.deepEqual(Array.from(opts.subjects, ([, name]) => name), ["Mathematics", "Physics"]);
  assert.deepEqual(Array.from(opts.academicYears, ([, label]) => label), ["2026/2027", "2025/2026"]);

  // Multi-filter checks
  assert.deepEqual(
    Array.from(filterMyAssignments(sample, { roleType: "class_teacher" }), (i) => i.id),
    ["a2"],
  );
  assert.deepEqual(
    Array.from(filterMyAssignments(sample, { roleType: "subject_teacher", subjectId: "sub-phys" }), (i) => i.id),
    ["a1"],
  );
  assert.deepEqual(
    Array.from(filterMyAssignments(sample, { academicYearId: "yr-25" }), (i) => i.id),
    ["a3"],
  );
  assert.deepEqual(
    Array.from(filterMyAssignments(sample, { query: "physics block" }), (i) => i.id),
    ["a1"],
  );

  // Card rendering + XSS escaping
  const xssItem = {
    is_class_teacher: true,
    description: '<img src=x onerror="alert(1)">',
    subjects: { id: "s1", name: "<script>alert(1)</script>Math" },
    classes: { id: "c1", name: "Grade 10 & Honors" },
    academic_years: { id: "y1", year_label: "2026/2027" },
  };
  const cardHtml = buildMyAssignmentCardHtml(xssItem);
  assert.equal(cardHtml.includes("<script>"), false);
  assert.equal(/<img\b/i.test(cardHtml), false);
  assert.equal(cardHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
  assert.match(cardHtml, /is-homeroom/);
  assert.match(cardHtml, /attendance\.html\?class=Grade%2010%20%26%20Honors/);
  assert.match(cardHtml, /grades\.html\?class=Grade%2010%20%26%20Honors/);
});
