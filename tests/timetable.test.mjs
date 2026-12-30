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
      TIMETABLE_WEEKDAYS,
      normalizeTimetableImportKey,
      parseTimetableCsv,
      normalizeTimetableImportDay,
      normalizeTimetableBreakCell,
      normalizeTimetableImportStatus,
      extractTimetableTeacherStaffId,
      buildTimetableImportLookupMaps,
      getAssignmentsForTimetableClass,
      findMatchingTeacherAssignment,
      resolveTimetablePeriodForClass,
      resolveTimetableTeacherMatch,
      buildTimetableImportGroupsFromCsv,
      buildTimetableTemplateData,
      validateAndResolveTimetableImportGroups,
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

test("bulk timetable import HTML and CSS expose template, import, and editable preview modal", () => {
  assert.match(timetableHtml, /id="downloadTimetableTemplateBtn"/);
  assert.match(timetableHtml, /id="importTimetableCsvBtn"/);
  assert.match(timetableHtml, /id="timetableImportFile"/);
  assert.match(timetableHtml, /id="timetableImportPreviewModal"/);
  assert.match(timetableHtml, /id="closeTimetableImportPreviewBtn"[\s\S]*?data-no-auto-icon/);
  assert.match(timetableHtml, /id="addTimetablePreviewGroupBtn"/);
  assert.match(timetableHtml, /id="confirmTimetableImportBtn"/);
  assert.match(timetableStyles, /\.timetable-import-preview-modal\.is-open/);
  assert.match(timetableStyles, /@media print[\s\S]*?\.timetable-import-preview-modal/);
});

test("timetable bulk import resolves level-specific periods, detects teacher conflicts, and validates assignments", () => {
  const h = loadTimetablePeriodHelpers();

  const lookups = {
    classes: [
      { id: "c-abc", name: "ABC", school_level: "nursery" },
      { id: "c-g11", name: "Grade 11", school_level: "senior_secondary" },
      { id: "c-g12", name: "Grade 12", school_level: "senior_secondary" },
    ],
    years: [{ id: "y1", year_label: "2026/2027" }],
    periods: [
      { id: "p-n1", name: "Period 1", start_time: "08:00:00", end_time: "08:35:00", school_level: "nursery" },
      { id: "p-nb", name: "Morning Break", start_time: "09:45:00", end_time: "10:15:00", school_level: "nursery" },
      { id: "p-s1", name: "Period 1", start_time: "08:00:00", end_time: "08:45:00", school_level: "secondary_and_high_school" },
      { id: "p-s7", name: "Period 7", start_time: "13:30:00", end_time: "14:15:00", school_level: "secondary_and_high_school" },
      { id: "p-sb", name: "Morning Break", start_time: "10:15:00", end_time: "10:35:00", school_level: "secondary_and_high_school" },
    ],
    subjects: [
      { id: "s-ph", name: "Phonics & Reading" },
      { id: "s-ma", name: "Mathematics" },
      { id: "s-en", name: "English Language" },
    ],
    teachers: [
      { id: "t-es", full_name: "Esther Benson", teachers: { staff_id: "TCH-2601" } },
      { id: "t-sa", full_name: "Samuel Konneh", teachers: [{ staff_id: "TCH-2608" }] },
    ],
    teacherAssignments: [
      { id: "a1", class_id: "c-abc", subject_id: "s-ph", teacher_id: "t-es", academic_year_id: "y1" },
      { id: "a2", class_id: "c-g11", subject_id: "s-ma", teacher_id: "t-sa", academic_year_id: "y1" },
      { id: "a3", class_id: "c-g12", subject_id: "s-ma", teacher_id: "t-sa", academic_year_id: "y1" },
      { id: "a4", class_id: "c-g12", subject_id: "s-en", teacher_id: "t-sa", academic_year_id: "y1" },
    ],
    existingTimetables: [],
    existingLessons: [],
  };

  const tpl = h.buildTimetableTemplateData(lookups);
  assert.equal(tpl.filename, "timetable-template-2026-2027.csv");
  assert.equal(tpl.classCount, 3);
  assert.equal(tpl.lines[0].join(","), "class,academic_year,day,period,is_break,subject,teacher,status");

  // Teacher blank auto-fills when a single assignment exists for (class, subject);
  // Period 1 maps to p-n1 for ABC and p-s1 for Grade 12; Break maps to Morning Break p-sb / p-nb.
  const csvText = [
    "class,academic_year,day,period,is_break,subject,teacher,status",
    "ABC,2026/2027,Mon,Period 1,No,Phonics & Reading,,Active",
    "ABC,2026/2027,All,Morning Break,Yes,,,Active",
    "Grade 12,2026/2027,Monday,Period 1,No,Mathematics,Samuel Konneh,Active",
    "Grade 12,2026/2027,Monday,Period 7,No,English Language,TCH-2608,Active",
    "Grade 12,2026/2027,All,Morning Break,Yes,,,Active",
  ].join("\n");

  const parsed = h.parseTimetableCsv(csvText);
  const groups = h.buildTimetableImportGroupsFromCsv(parsed[0], parsed.slice(1), lookups);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].lessons[0].periodId, "p-n1");
  assert.equal(groups[0].lessons[0].teacherId, "t-es");
  assert.equal(groups[0].lessons[1].periodId, "p-nb");
  assert.equal(groups[0].lessons[1].isBreak, true);
  assert.equal(groups[1].lessons[0].periodId, "p-s1");
  assert.equal(groups[1].lessons[1].periodId, "p-s7");
  assert.equal(groups[1].lessons[1].teacherId, "t-sa");
  assert.equal(groups[1].lessons[2].periodId, "p-sb");

  const validRes = h.validateAndResolveTimetableImportGroups(groups, lookups);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.toCreate.length, 2);

  // Detect teacher conflict across two classes on Monday Period 1
  const conflictCsv = [
    "class,academic_year,day,period,is_break,subject,teacher,status",
    "Grade 11,2026/2027,Monday,Period 1,No,Mathematics,Samuel Konneh,Active",
    "Grade 12,2026/2027,Monday,Period 1,No,Mathematics,Samuel Konneh,Active",
  ].join("\n");
  const conflictParsed = h.parseTimetableCsv(conflictCsv);
  const conflictGroups = h.buildTimetableImportGroupsFromCsv(
    conflictParsed[0],
    conflictParsed.slice(1),
    lookups,
  );
  const conflictRes = h.validateAndResolveTimetableImportGroups(conflictGroups, lookups);
  assert.equal(conflictRes.valid, false);
  assert.equal(conflictRes.issues[0].field, "teacherId");
  assert.match(conflictRes.issues[0].message, /teacher conflict/i);

  // Reject unassigned subject/teacher pair
  const unassignedCsv = [
    "class,academic_year,day,period,is_break,subject,teacher,status",
    "Grade 12,2026/2027,Monday,Period 1,No,Mathematics,Esther Benson,Active",
  ].join("\n");
  const unassignedParsed = h.parseTimetableCsv(unassignedCsv);
  const unassignedGroups = h.buildTimetableImportGroupsFromCsv(
    unassignedParsed[0],
    unassignedParsed.slice(1),
    lookups,
  );
  const unassignedRes = h.validateAndResolveTimetableImportGroups(unassignedGroups, lookups);
  assert.equal(unassignedRes.valid, false);
  assert.equal(unassignedRes.issues[0].field, "teacherId");
  assert.match(unassignedRes.issues[0].message, /not actively assigned/i);
});

test("timetable-2026-2027.csv builds 13 conflict-free timetables with Samuel Konneh on Grade 12 Math & English", async () => {
  const h = loadTimetablePeriodHelpers();
  const timetableCsv = await readFile(
    path.join(projectRoot, "timetable-2026-2027.csv"),
    "utf8",
  );
  const assignCsv = await readFile(
    path.join(projectRoot, "teacher-assignments-2026-2027.csv"),
    "utf8",
  );

  const assignParsed = h.parseTimetableCsv(assignCsv);
  const assignRows = assignParsed.slice(1);

  const classes = [
    { id: "c-abc", name: "ABC", school_level: "nursery" },
    { id: "c-g1", name: "Grade 1", school_level: "junior_primary" },
    { id: "c-g2", name: "Grade 2", school_level: "junior_primary" },
    { id: "c-g3", name: "Grade 3", school_level: "junior_primary" },
    { id: "c-g4", name: "Grade 4", school_level: "senior_primary" },
    { id: "c-g5", name: "Grade 5", school_level: "senior_primary" },
    { id: "c-g6", name: "Grade 6", school_level: "senior_primary" },
    { id: "c-g7", name: "Grade 7", school_level: "junior_secondary" },
    { id: "c-g8", name: "Grade 8", school_level: "junior_secondary" },
    { id: "c-g9", name: "Grade 9", school_level: "junior_secondary" },
    { id: "c-g10", name: "Grade 10", school_level: "senior_secondary" },
    { id: "c-g11", name: "Grade 11", school_level: "senior_secondary" },
    { id: "c-g12", name: "Grade 12", school_level: "senior_secondary" },
  ];

  const teacherRoster = [
    { id: "t1", full_name: "Esther Benson", teachers: { staff_id: "TCH-2601" } },
    { id: "t2", full_name: "Martha Tolbert", teachers: { staff_id: "TCH-2602" } },
    { id: "t3", full_name: "Grace Flomo", teachers: { staff_id: "TCH-2603" } },
    { id: "t4", full_name: "Joseph Kanneh", teachers: { staff_id: "TCH-2604" } },
    { id: "t5", full_name: "Rebecca Sherman", teachers: { staff_id: "TCH-2605" } },
    { id: "t6", full_name: "Daniel Weah", teachers: { staff_id: "TCH-2606" } },
    { id: "t7", full_name: "Ruth Barclay", teachers: { staff_id: "TCH-2607" } },
    { id: "t8", full_name: "Samuel Konneh", teachers: { staff_id: "TCH-2608" } },
    { id: "t9", full_name: "Beatrice Harmon", teachers: { staff_id: "TCH-2609" } },
    { id: "t10", full_name: "Moses Zinnah", teachers: { staff_id: "TCH-2610" } },
    { id: "t11", full_name: "Victoria Greaves", teachers: { staff_id: "TCH-2611" } },
    { id: "t12", full_name: "Peter Dolo", teachers: { staff_id: "TCH-2612" } },
    { id: "t13", full_name: "Emmanuel Pewee", teachers: { staff_id: "TCH-2613" } },
  ];

  const subjects = [...new Set(assignRows.map((r) => r[2].trim()))].map((name, idx) => ({
    id: `sub-${idx + 1}`,
    name,
  }));

  const periods = [
    // Nursery
    { id: "pn-1", name: "Period 1", start_time: "08:00:00", end_time: "08:35:00", school_level: "nursery" },
    { id: "pn-2", name: "Period 2", start_time: "08:35:00", end_time: "09:10:00", school_level: "nursery" },
    { id: "pn-3", name: "Period 3", start_time: "09:10:00", end_time: "09:45:00", school_level: "nursery" },
    { id: "pn-b1", name: "Morning Break", start_time: "09:45:00", end_time: "10:15:00", school_level: "nursery" },
    { id: "pn-4", name: "Period 4", start_time: "10:15:00", end_time: "10:50:00", school_level: "nursery" },
    { id: "pn-5", name: "Period 5", start_time: "10:50:00", end_time: "11:25:00", school_level: "nursery" },
    { id: "pn-b2", name: "Rest & Lunch Break", start_time: "11:25:00", end_time: "11:55:00", school_level: "nursery" },
    { id: "pn-6", name: "Period 6", start_time: "11:55:00", end_time: "12:30:00", school_level: "nursery" },
    // Junior Primary
    { id: "pjp-1", name: "Period 1", start_time: "08:00:00", end_time: "08:40:00", school_level: "junior_primary" },
    { id: "pjp-2", name: "Period 2", start_time: "08:40:00", end_time: "09:20:00", school_level: "junior_primary" },
    { id: "pjp-3", name: "Period 3", start_time: "09:20:00", end_time: "10:00:00", school_level: "junior_primary" },
    { id: "pjp-b1", name: "Morning Break", start_time: "10:00:00", end_time: "10:20:00", school_level: "junior_primary" },
    { id: "pjp-4", name: "Period 4", start_time: "10:20:00", end_time: "11:00:00", school_level: "junior_primary" },
    { id: "pjp-5", name: "Period 5", start_time: "11:00:00", end_time: "11:40:00", school_level: "junior_primary" },
    { id: "pjp-b2", name: "Lunch Break", start_time: "11:40:00", end_time: "12:20:00", school_level: "junior_primary" },
    { id: "pjp-6", name: "Period 6", start_time: "12:20:00", end_time: "13:00:00", school_level: "junior_primary" },
    // Senior Primary
    { id: "psp-1", name: "Period 1", start_time: "08:00:00", end_time: "08:40:00", school_level: "senior_primary" },
    { id: "psp-2", name: "Period 2", start_time: "08:40:00", end_time: "09:20:00", school_level: "senior_primary" },
    { id: "psp-3", name: "Period 3", start_time: "09:20:00", end_time: "10:00:00", school_level: "senior_primary" },
    { id: "psp-b1", name: "Morning Break", start_time: "10:00:00", end_time: "10:20:00", school_level: "senior_primary" },
    { id: "psp-4", name: "Period 4", start_time: "10:20:00", end_time: "11:00:00", school_level: "senior_primary" },
    { id: "psp-5", name: "Period 5", start_time: "11:00:00", end_time: "11:40:00", school_level: "senior_primary" },
    { id: "psp-b2", name: "Lunch Break", start_time: "11:40:00", end_time: "12:20:00", school_level: "senior_primary" },
    { id: "psp-6", name: "Period 6", start_time: "12:20:00", end_time: "13:00:00", school_level: "senior_primary" },
    // Secondary & High School
    { id: "ps-1", name: "Period 1", start_time: "08:00:00", end_time: "08:45:00", school_level: "secondary_and_high_school" },
    { id: "ps-2", name: "Period 2", start_time: "08:45:00", end_time: "09:30:00", school_level: "secondary_and_high_school" },
    { id: "ps-3", name: "Period 3", start_time: "09:30:00", end_time: "10:15:00", school_level: "secondary_and_high_school" },
    { id: "ps-b1", name: "Morning Break", start_time: "10:15:00", end_time: "10:35:00", school_level: "secondary_and_high_school" },
    { id: "ps-4", name: "Period 4", start_time: "10:35:00", end_time: "11:20:00", school_level: "secondary_and_high_school" },
    { id: "ps-5", name: "Period 5", start_time: "11:20:00", end_time: "12:05:00", school_level: "secondary_and_high_school" },
    { id: "ps-b2", name: "Lunch Break", start_time: "12:05:00", end_time: "12:45:00", school_level: "secondary_and_high_school" },
    { id: "ps-6", name: "Period 6", start_time: "12:45:00", end_time: "13:30:00", school_level: "secondary_and_high_school" },
    { id: "ps-7", name: "Period 7", start_time: "13:30:00", end_time: "14:15:00", school_level: "secondary_and_high_school" },
    { id: "ps-8", name: "Period 8", start_time: "14:15:00", end_time: "15:00:00", school_level: "secondary_and_high_school" },
  ];

  const classIdByName = new Map(classes.map((c) => [c.name, c.id]));
  const subjectIdByName = new Map(subjects.map((s) => [s.name, s.id]));
  const teacherIdByName = new Map(teacherRoster.map((t) => [t.full_name, t.id]));

  const teacherAssignments = assignRows.map((r, idx) => ({
    id: `ta-${idx + 1}`,
    teacher_id: teacherIdByName.get(r[1].trim()),
    subject_id: subjectIdByName.get(r[2].trim()),
    class_id: classIdByName.get(r[3].trim()),
    academic_year_id: "y1",
  }));

  const lookups = {
    classes,
    years: [{ id: "y1", year_label: "2026/2027" }],
    periods,
    subjects,
    teachers: teacherRoster,
    teacherAssignments,
    existingTimetables: [],
    existingLessons: [],
  };

  const parsed = h.parseTimetableCsv(timetableCsv);
  const groups = h.buildTimetableImportGroupsFromCsv(parsed[0], parsed.slice(1), lookups);
  const res = h.validateAndResolveTimetableImportGroups(groups, lookups);

  assert.equal(res.valid, true, JSON.stringify(res.issues));
  assert.equal(res.issues.length, 0);
  assert.equal(res.toCreate.length, 13);

  const g12 = res.toCreate.find((g) => g.classObj.name === "Grade 12");
  const enId = subjectIdByName.get("English Language");
  const maId = subjectIdByName.get("Mathematics");
  const samuelId = teacherIdByName.get("Samuel Konneh");
  assert.equal(
    g12.lessons.filter((l) => l.subject_id === maId && l.teacher_id === samuelId).length,
    5,
  );
  assert.equal(
    g12.lessons.filter((l) => l.subject_id === enId && l.teacher_id === samuelId).length,
    5,
  );

  // Also verify sibling fallback when only nursery + junior_primary + secondary_and_high_school periods exist (no senior_primary)
  const sharedPrimaryPeriods = periods.filter((p) => p.school_level !== "senior_primary");
  const sharedLookups = { ...lookups, periods: sharedPrimaryPeriods };
  const sharedParsed = h.parseTimetableCsv(timetableCsv);
  const sharedGroups = h.buildTimetableImportGroupsFromCsv(
    sharedParsed[0],
    sharedParsed.slice(1),
    sharedLookups,
  );
  const sharedRes = h.validateAndResolveTimetableImportGroups(sharedGroups, sharedLookups);
  assert.equal(sharedRes.valid, true, JSON.stringify(sharedRes.issues));
  assert.equal(sharedRes.toCreate.length, 13);
  const g4 = sharedRes.toCreate.find((g) => g.classObj.name === "Grade 4");
  assert.ok(g4.lessons.length > 0 && g4.lessons[0].period_id.startsWith("pjp-"));
});

test("upgraded timetable workspace markup, grid classes, and KPI summary helper work", () => {
  assert.match(timetableHtml, /<body\s+class="timetable-page"/);
  for (const id of [
    "timetableScopeChip",
    "refreshTimetablesBtn",
    "ttKpiTotal",
    "ttKpiActive",
    "ttKpiClasses",
    "ttKpiYear",
    "clearTimetableFiltersBtn",
    "timetablesTableSummary",
  ]) {
    assert.ok(timetableHtml.includes(`id="${id}"`), `Missing #${id} in html/timetable.html`);
  }
  assert.match(timetableHtml, /tt-weekly-grid-card/);
  assert.match(timetableHtml, /tt-weekly-grid-table/);

  assert.match(timetableStyles, /body\.timetable-page/);
  assert.match(timetableStyles, /\.timetables-kpis/);
  assert.match(timetableStyles, /\.tt-break-pill/);
  assert.match(timetableStyles, /\.tt-lesson-card/);

  assert.match(timetableScript, /tt-break-pill/);
  assert.match(timetableScript, /tt-lesson-card/);

  const startMarker = "  function summarizeTimetableRows(list = []) {";
  const startIdx = timetableScript.indexOf(startMarker);
  assert.notEqual(startIdx, -1, "summarizeTimetableRows helper missing from js/timetable.js");
  const fnTailMatch = timetableScript.slice(startIdx).match(/\r?\n  \}\r?\n/);
  assert.ok(fnTailMatch, "Could not locate end of summarizeTimetableRows helper");
  const fnSource = timetableScript.slice(
    startIdx,
    startIdx + fnTailMatch.index + fnTailMatch[0].length,
  );
  const summarizeTimetableRows = new Function(`${fnSource}\nreturn summarizeTimetableRows;`)();

  assert.deepEqual(summarizeTimetableRows([]), {
    total: 0,
    active: 0,
    inactive: 0,
    classCount: 0,
  });

  assert.deepEqual(
    summarizeTimetableRows([
      { status: "Active", classes: { id: "c1", name: "Grade 10" } },
      { status: "active", classes: { id: "c1", name: "Grade 10" } },
      { status: "Inactive", classes: { id: "c2", name: "Grade 11" } },
      { status: "Active", classes: { name: "Grade 12" } },
    ]),
    {
      total: 4,
      active: 3,
      inactive: 1,
      classCount: 3,
    },
  );
});
