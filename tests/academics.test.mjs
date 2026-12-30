import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("academics page HTML keeps a fast workspace layout without KPI cards, setup grid, module count badge, or search bar", async () => {
  const html = await readFile(path.join(projectRoot, "html", "academics.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "academics.js"), "utf8");

  assert.match(html, /<body class="academics-page">/);
  assert.match(html, /id="refreshAcademicsBtn"/);
  assert.match(html, /id="academicsRoleChip"/);
  assert.match(html, /id="academicsTermChip"/);
  assert.match(html, /id="academicsContainer"/);
  assert.doesNotMatch(html, /class="academics-kpis"/);
  assert.doesNotMatch(html, /id="acadKpiYear"/);
  assert.doesNotMatch(html, /id="academicsCountBadge"/);
  assert.doesNotMatch(html, /id="academicsSearchInput"/);
  assert.doesNotMatch(html, /id="academicsSetupSection"/);
  assert.doesNotMatch(html, /fontsgoogleapis\.com/);

  assert.doesNotMatch(source, /count:\s*["']exact["']/);
  assert.doesNotMatch(source, /\.catch\(/);
});

test("getAcademicModulesForRole scopes modules by role and renders escaped cards cleanly", async () => {
  const source = await readFile(path.join(projectRoot, "js", "academics.js"), "utf8");
  const splitIndex = source.indexOf("async function resolveAcademicsAuth");
  assert.ok(splitIndex > 0, "expected helper section in academics.js");

  const ctx = vm.createContext({});
  vm.runInContext(source.slice(0, splitIndex), ctx);

  const adminRoutes = Array.from(
    ctx.getAcademicModulesForRole("admin"),
    (m) => m.route,
  );
  assert.deepEqual(adminRoutes, [
    "enrollment.html",
    "teacher-assignment.html",
    "timetable.html",
    "attendance.html",
    "grades.html",
  ]);

  const teacherRoutes = Array.from(
    ctx.getAcademicModulesForRole("teacher"),
    (m) => m.route,
  );
  assert.deepEqual(teacherRoutes, [
    "my-assignments.html",
    "attendance.html",
    "grades.html",
    "my-timetable.html",
  ]);

  const accountantRoutes = Array.from(
    ctx.getAcademicModulesForRole("accountant"),
    (m) => m.route,
  );
  assert.deepEqual(accountantRoutes, ["enrollment.html"]);

  const cardHtml = ctx.buildAcademicCardHtml({
    id: "nav-test",
    route: "grades.html",
    title: "<Grades>",
    badge: "Assessment",
    icon: "fa-chart-line",
    tone: "amber",
    description: "Score & limit review",
    meta: "3 <active>",
    cta: "Open Grades",
  });
  assert.match(cardHtml, /<h4>&lt;Grades&gt;<\/h4>/);
  assert.match(cardHtml, /3 &lt;active&gt;/);
  assert.match(cardHtml, /data-nav="grades\.html"/);
  assert.doesNotMatch(cardHtml, /<Grades>/);
});

test("academics overview handles Postgrest thenables without .catch() method", async () => {
  const source = await readFile(path.join(projectRoot, "js", "academics.js"), "utf8");
  const splitStart = source.indexOf("async function safeSupabaseQuery(");
  const splitEnd = source.indexOf("function updateAcademicOverviewUI(");
  assert.ok(splitStart >= 0 && splitEnd > splitStart, "expected stats helper block");

  const makeThenable = (result) => ({
    then(onFulfilled) {
      return Promise.resolve(result).then(onFulfilled);
    },
  });
  const makeQueryChain = (result) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      ilike: () => chain,
      not: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => makeThenable(result),
      then(onFulfilled, onRejected) {
        return Promise.resolve(result).then(onFulfilled, onRejected);
      },
    };
    return chain;
  };

  const ctx = vm.createContext({
    supabaseClient: {
      from(table) {
        if (table === "academic_years") {
          return makeQueryChain({ data: { id: "y1", year_label: "2026/2027" }, error: null });
        }
        if (table === "terms") {
          return makeQueryChain({ data: { id: "t1", name: "1st Semester" }, error: null });
        }
        throw new Error(`Unexpected query on table ${table}`);
      },
    },
  });
  vm.runInContext(source.slice(splitStart, splitEnd), ctx);

  const stats = await ctx.loadAcademicOverviewStats("admin", "school-1");
  assert.equal(stats.yearLabel, "2026/2027");
  assert.equal(stats.termLabel, "1st Semester");
});
