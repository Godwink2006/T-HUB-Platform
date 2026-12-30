import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const htmlPath = path.join(root, "html", "my-timetable.html");
const cssPath = path.join(root, "css", "my-timetable.css");
const jsPath = path.join(root, "js", "my-timetable.js");

const html = fs.readFileSync(htmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");
const js = fs.readFileSync(jsPath, "utf8");

function extractMyTimetableHelpers() {
  const startIdx = js.indexOf("const MT_WEEKDAYS =");
  const endIdx = js.indexOf('if (typeof document !== "undefined")');
  assert.notEqual(startIdx, -1, "Expected MT_WEEKDAYS in js/my-timetable.js");
  assert.notEqual(endIdx, -1, "Expected document guard boundary in js/my-timetable.js");

  const slice = js.slice(startIdx, endIdx);
  const context = {
    Map,
    Set,
    Math,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Date,
  };
  vm.createContext(context);
  vm.runInContext(
    `${slice}\nthis.__helpers = {
      MT_WEEKDAYS,
      formatClock12h,
      formatTimetableTimeRange,
      getWeekdayNameForDate,
      compareMtClassNames,
      summarizeMyTimetable,
      filterMyTimetableLessons,
      groupLessonsByWeekday,
      buildWeeklyMatrixSlots,
      escapeMtHtml
    };`,
    context,
  );
  return context.__helpers;
}

test("html/my-timetable.html exposes modern shell, fixed fonts URL, KPIs, views, print & CSP safety", () => {
  assert.match(html, /<body\s+class="my-timetable-page"/i);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts URL");
  assert.equal(html.includes("fontsgoogleapis.com"), false, "Fixed typo in Google Fonts domain");
  assert.ok(html.includes("@supabase/supabase-js@2.117.1"));

  for (const asset of [
    "/css/utils.css",
    "/css/app-visuals.css",
    "/css/my-timetable.css",
    "/js/supabase.js",
    "/js/utils.js",
    "/js/my-timetable.js",
    "/js/app-icons.js",
  ]) {
    assert.equal(html.includes(asset), true, `Missing asset: ${asset}`);
  }

  for (const id of [
    "mtTeacherChip",
    "mtTodayChip",
    "refreshTimetableBtn",
    "printTimetableBtn",
    "timetablePageNotice",
    "timetableContent",
    "mtKpiPeriods",
    "mtKpiToday",
    "mtKpiClasses",
    "mtKpiSubjects",
    "mtDayPills",
    "mtViewToggle",
    "mtSearchInput",
    "filterTimetableDays",
    "filterTimetableClass",
    "clearTimetableFilters",
    "timetableCardsGrid",
    "timetableMatrixSection",
    "timetableMatrixBody",
    "toastContainer",
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `Missing DOM id="${id}"`);
  }

  assert.match(
    html,
    /<button[^>]*id="refreshTimetableBtn"[^>]*class="[^"]*\bpage-refresh-button\b[^"]*"[^>]*>[\s\S]*?<i\s+class="fa-solid fa-rotate"\s+aria-hidden="true"><\/i>[\s\S]*?<\/button>/,
  );
  assert.match(html, /id="printTimetableBtn"[^>]*data-print-page="true"/);
  assert.match(html, /href="my-assignments\.html"/);
  assert.match(html, /data-nav="academics\.html"/);
  assert.match(html, /id="timetableMatrixSection"[^>]*\bhidden\b/);

  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /href\s*=\s*["']\s*javascript:/i);
});

test("css/my-timetable.css and js/my-timetable.js include responsive, print, and security patterns", () => {
  for (const selector of [
    "body.my-timetable-page",
    ".mt-topbar",
    ".mt-kpis",
    ".mt-controls",
    ".timetable-cards-grid",
    ".day-card.is-today",
    ".mt-matrix-table",
    "@media print",
  ]) {
    assert.equal(css.includes(selector), true, `Missing CSS rule ${selector}`);
  }

  assert.equal(js.includes(".catch("), false);
  assert.equal(js.includes("window.confirm"), false);
  assert.doesNotMatch(js, /\son[a-z]+\s*=/i);
  assert.equal(js.includes("window.getAuthContext(false)"), true);
  assert.equal(js.includes('from("timetable_lessons")'), true);
});

test("js/my-timetable.js pure helpers format times, summarize KPIs, filter, group, and build weekly matrix", () => {
  const {
    formatClock12h,
    formatTimetableTimeRange,
    getWeekdayNameForDate,
    summarizeMyTimetable,
    filterMyTimetableLessons,
    groupLessonsByWeekday,
    buildWeeklyMatrixSlots,
    escapeMtHtml,
  } = extractMyTimetableHelpers();

  assert.equal(formatClock12h("08:00:00"), "8:00 AM");
  assert.equal(formatClock12h("13:45:00"), "1:45 PM");
  assert.equal(formatTimetableTimeRange("08:00:00", "08:40:00"), "8:00 AM – 8:40 AM");
  assert.equal(formatTimetableTimeRange(null, null), "--:--");

  // 2026-12-30 is Wednesday
  assert.equal(getWeekdayNameForDate(new Date("2026-12-30T10:00:00")), "Wednesday");
  // 2026-12-27 is Sunday
  assert.equal(getWeekdayNameForDate(new Date("2026-12-27T10:00:00")), "");

  const lessons = [
    {
      id: "l1",
      day_of_week: "Wednesday",
      is_break: false,
      subject: { name: "Mathematics" },
      period: { name: "Period 2", start_time: "09:00:00", end_time: "09:40:00" },
      timetable: { status: "active", class: { name: "Grade 12" } },
    },
    {
      id: "l2",
      day_of_week: "Wednesday",
      is_break: false,
      subject: { name: "Physics" },
      period: { name: "Period 1", start_time: "08:00:00", end_time: "08:40:00" },
      timetable: { status: "active", class: { name: "Grade 2" } },
    },
    {
      id: "l3",
      day_of_week: "Monday",
      is_break: false,
      subject: { name: "Mathematics" },
      period: { name: "Period 1", start_time: "08:00:00", end_time: "08:40:00" },
      timetable: { status: "active", class: { name: "Grade 12" } },
    },
    {
      id: "l4",
      day_of_week: "Monday",
      is_break: true,
      subject: { name: "Recess" },
      period: { name: "Recess", start_time: "10:00:00", end_time: "10:15:00" },
      timetable: { status: "active", class: { name: "Grade 12" } },
    },
  ];

  const stats = summarizeMyTimetable(lessons, "Wednesday");
  assert.equal(stats.totalPeriods, 3);
  assert.equal(stats.todayPeriods, 2);
  assert.equal(stats.distinctClasses, 2);
  assert.equal(stats.distinctSubjects, 2);

  assert.deepEqual(
    Array.from(filterMyTimetableLessons(lessons, { day: "Wednesday", className: "Grade 12" }), (i) => i.id),
    ["l1"],
  );
  assert.deepEqual(
    Array.from(filterMyTimetableLessons(lessons, { query: "physics" }), (i) => i.id),
    ["l2"],
  );

  // Day grouping sorts Period 1 (08:00) before Period 2 (09:00)
  const { activeDays, grouped } = groupLessonsByWeekday(lessons, "Wednesday");
  assert.deepEqual(Array.from(activeDays), ["Wednesday"]);
  assert.deepEqual(Array.from(grouped.get("Wednesday"), (i) => i.id), ["l2", "l1"]);

  // Weekly matrix puts both Monday and Wednesday Period 1 on first row sorted by time
  const slots = buildWeeklyMatrixSlots(lessons);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].periodName, "Period 1");
  assert.equal(slots[0].byDay.Monday[0].id, "l3");
  assert.equal(slots[0].byDay.Wednesday[0].id, "l2");
  assert.equal(slots[1].periodName, "Period 2");
  assert.equal(slots[2].periodName, "Recess");

  assert.equal(escapeMtHtml('<script>"test"</script>'), "&lt;script&gt;&quot;test&quot;&lt;/script&gt;");
});
