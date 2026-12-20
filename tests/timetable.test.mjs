import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const timetableHtml = await readFile(
  path.join(projectRoot, "html", "timetable.html"),
  "utf8",
);
const timetableScript = await readFile(
  path.join(projectRoot, "js", "timetable.js"),
  "utf8",
);
const timetableStyles = await readFile(
  path.join(projectRoot, "css", "timetable.css"),
  "utf8",
);

function loadTimetablePeriodHelpers() {
  const snippetEnd = timetableScript.indexOf("const DRAFT_KEY");
  assert.ok(snippetEnd > 0, "expected timetable helper preamble before DRAFT_KEY");
  const helperCode = `${timetableScript.slice(0, snippetEnd)}
    globalThis.__timetableHelpers = {
      normalizeTimetableLevelKey,
      inferClassSchoolLevelKey,
      formatTimetableLevelLabel,
      getClassLevelKey,
      doesPeriodMatchClass,
      sortPeriodsChronologically,
      filterPeriodsForClass,
      formatPeriodTimeRange,
      formatPeriodOptionLabel,
    };
  `;
  const context = { globalThis: {} };
  vm.runInNewContext(helperCode, context);
  return context.globalThis.__timetableHelpers;
}

test("timetable teacher selectors and lesson tables show staff IDs", () => {
  assert.match(timetableScript, /\.select\("id, full_name, teachers\(staff_id\)"\)/);
  assert.match(timetableScript, /Staff ID: \$\{getTeacherStaffId\(teacher\)\}/);
  assert.match(timetableScript, /Staff ID: \$\{escapeHTML\(getTeacherStaffId\(t\)\)\}/);
  assert.match(timetableScript, /teacher: `[\s\S]*Staff ID: \$\{escapeHTML\(teacherStaffId\)\}/);
});

test("view timetable loads and displays teacher staff IDs", () => {
  assert.match(
    timetableScript,
    /teacher:profiles!teacher_id \( full_name, teachers\(staff_id\) \)/,
  );
  assert.match(timetableScript, /Staff ID: \$\{escapeHTML\(teacherStaffId\)\}/);
  assert.match(
    timetableScript,
    /\r?\nfunction getTeacherStaffId\(profile\) \{[\s\S]*?return teacherDetails\?\.staff_id \|\| "No ID found";\r?\n\}/,
  );
});

test("mobile timetable modals fit the viewport and scroll lesson tables horizontally", () => {
  assert.match(timetableStyles, /max-height: calc\(100dvh - 24px\)/);
  assert.match(timetableStyles, /\.timetable-table-card,[\s\S]*?overflow-x: auto/);
  assert.match(timetableStyles, /\.view-timetable-body[\s\S]*?overflow-x: hidden/);
});

test("mobile timetable header keeps Back left and Create Timetable right", () => {
  assert.match(timetableStyles, /\.topbar \{[\s\S]*?justify-content: space-between !important/);
  assert.match(timetableStyles, /\.top-right \{[\s\S]*?margin-left: auto !important/);
  assert.match(timetableStyles, /\.back-academics-btn \{[\s\S]*?width: auto !important/);
  assert.match(timetableStyles, /\.add-timetables-btn \{[\s\S]*?width: auto !important/);
});

test("filterPeriodsForClass filters by exact class, school level, and combined levels sorted by start_time", () => {
  const {
    filterPeriodsForClass,
    formatPeriodOptionLabel,
    inferClassSchoolLevelKey,
  } = loadTimetablePeriodHelpers();

  const periods = [
    { id: "p-late", name: "Period 5", start_time: "13:00:00", end_time: "13:45:00", school_level: "primary_secondary_and_high_school" },
    { id: "p-abc", name: "Circle Time", start_time: "08:00:00", end_time: "08:30:00", school_level: "ABC" },
    { id: "p-nurs", name: "Nap Time", start_time: "11:00:00", end_time: "11:30:00", school_level: "nursery" },
    { id: "p-jp", name: "Period 1", start_time: "08:00:00", end_time: "08:45:00", school_level: "Junior Primary" },
    { id: "p-sec", name: "Period 2", start_time: "08:45:00", end_time: "09:30:00", school_level: "secondary_and_high_school" },
    { id: "p-g10a", name: "Lab 10A", start_time: "10:30:00", end_time: "11:15:00", school_level: "Grade 10 A" },
    { id: "p-all", name: "Assembly", start_time: "07:45:00", end_time: "08:00:00", school_level: "all_levels" },
  ];

  const abcClass = { id: "c1", name: "ABC", school_level: "nursery" };
  assert.deepEqual(
    [...filterPeriodsForClass(periods, abcClass)].map((p) => p.id),
    ["p-all", "p-abc", "p-nurs"],
  );

  const grade2Class = { id: "c2", name: "Grade 2", school_level: "junior_primary" };
  assert.deepEqual(
    [...filterPeriodsForClass(periods, grade2Class)].map((p) => p.id),
    ["p-all", "p-jp", "p-late"],
  );

  const grade10AClass = { id: "c3", name: "Grade 10 A", school_level: "senior_secondary" };
  assert.deepEqual(
    [...filterPeriodsForClass(periods, grade10AClass)].map((p) => p.id),
    ["p-all", "p-sec", "p-g10a", "p-late"],
  );

  const grade10BClass = { id: "c4", name: "Grade 10 B", school_level: "" };
  assert.equal(inferClassSchoolLevelKey("Grade 10 B"), "senior_secondary");
  assert.deepEqual(
    [...filterPeriodsForClass(periods, grade10BClass)].map((p) => p.id),
    ["p-all", "p-sec", "p-late"],
  );

  assert.deepEqual(
    [...filterPeriodsForClass(periods, abcClass, { showAll: true })].map((p) => p.id),
    ["p-all", "p-abc", "p-jp", "p-sec", "p-g10a", "p-nurs", "p-late"],
  );
  assert.deepEqual(
    [...filterPeriodsForClass(periods, null, { showAll: true })].map((p) => p.id),
    ["p-all", "p-abc", "p-jp", "p-sec", "p-g10a", "p-nurs", "p-late"],
  );
  assert.deepEqual([...filterPeriodsForClass(periods, null)], []);

  assert.equal(
    formatPeriodOptionLabel(periods[4], true),
    "Period 2 (08:45 - 09:30) — Secondary & High School",
  );
});

test("add and edit lesson modals load school_level lookups and expose Show all toggle", () => {
  assert.match(timetableHtml, /id="addLessonShowAllPeriods"/);
  assert.match(timetableHtml, /id="addLessonPeriodFilterHint"/);
  assert.match(timetableHtml, /id="editLessonShowAllPeriods"/);
  assert.match(timetableHtml, /id="editLessonPeriodFilterHint"/);
  assert.match(timetableStyles, /\.period-filter-toggle input\[type="checkbox"\]/);

  assert.match(timetableScript, /\.from\("classes"\)[\s\S]*?\.select\("id, name, school_level"\)/);
  assert.match(timetableScript, /\.from\("periods"\)[\s\S]*?\.select\("id, name, start_time, end_time, school_level"\)/);
  assert.match(timetableScript, /updateLessonPeriodDropdown\(prefix, classId\)/);
});
