import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("teacher assignments provide a subject filter instead of a teacher filter", async () => {
  const html = await readFile(
    path.join(projectRoot, "html", "teacher-assignment.html"),
    "utf8",
  );
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );

  assert.match(html, /id="filterSubject"[^>]*aria-label="Filter by subject"/);
  assert.match(html, /<option value="">All Subjects<\/option>/);
  assert.doesNotMatch(html, /filterTeacher|All Teachers/);
  assert.doesNotMatch(source, /filterTeacher|All Teachers/);
  assert.match(source, /subjectsMap\.set\(item\.subjects\.id, item\.subjects\.name\)/);
});

test("assignment filtering uses subject, class, year, and status selections", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function filterAssignments\(\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "assignment filter function exists");

  const filterValues = {
    assignSearchInput: "",
    filterSubject: "subject-1",
    filterClass: "",
    filterAcademicYear: "",
    filterStatus: "",
  };
  const context = vm.createContext({
    document: {
      getElementById(id) {
        return { value: filterValues[id] || "" };
      },
    },
    globalAssignmentsData: [
      { subjects: { id: "subject-1", name: "Math" }, profiles: { id: "teacher-1" } },
      { subjects: { id: "subject-2", name: "Science" }, profiles: { id: "teacher-1" } },
    ],
    renderAssignmentsTable(rows) {
      context.rendered = rows;
    },
  });
  vm.runInContext(functionSource, context);
  vm.runInContext("filterAssignments()", context);

  assert.equal(context.rendered.length, 1);
  assert.equal(context.rendered[0].subjects.id, "subject-1");
});

test("assignment table includes teacher photo and staff ID with an unavailable-ID fallback", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );

  assert.match(
    source,
    /profiles!teacher_id\s*\([\s\S]*?photo_url,[\s\S]*?teachers\s*\(\s*staff_id\s*\)/,
  );
  assert.match(source, /class="app-person-avatar teacher-assignment-avatar"/);
  assert.match(source, /Staff ID: \$\{escapeHTML\(teacherStaffId\)\}/);
  assert.match(source, /assign\.profiles\?\.teachers\?\.staff_id \|\| "No ID found"/);
});

test("bulk assignment import HTML and modal expose template, import, and editable preview controls", async () => {
  const html = await readFile(
    path.join(projectRoot, "html", "teacher-assignment.html"),
    "utf8",
  );
  const css = await readFile(
    path.join(projectRoot, "css", "teacher-assignment.css"),
    "utf8",
  );

  assert.match(html, /id="downloadAssignmentTemplateBtn"/);
  assert.match(html, /id="importAssignmentsBtn"/);
  assert.match(html, /id="assignmentImportFile"/);
  assert.match(html, /id="assignmentImportPreviewModal"/);
  assert.match(html, /id="closeAssignmentImportPreviewBtn"[\s\S]*?data-no-auto-icon/);
  assert.match(html, /id="addAssignmentPreviewRowBtn"/);
  assert.match(html, /id="confirmAssignmentImportBtn"/);
  assert.match(css, /\.assign-import-preview-modal\.is-open/);
});

test("assignment CSV parser, matcher, template builder, and validator handle valid rows, conflicts, and duplicates", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );

  const fnNames = [
    "normalizeAssignmentImportKey",
    "parseAssignmentCsv",
    "normalizeAssignmentClassTeacherCell",
    "normalizeAssignmentStatusCell",
    "buildAssignmentLookupMaps",
    "resolveTeacherCellMatch",
    "resolveSingleNamedLookup",
    "buildAssignmentImportRowsFromCsv",
    "buildAssignmentTemplateData",
    "validateAndResolveAssignmentImportRows",
  ];

  const extracted = fnNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const ctx = vm.createContext({});
  vm.runInContext(
    `${extracted.join("\n\n")}\nglobalThis.__helpers = { ${fnNames.join(", ")} };`,
    ctx,
  );
  const h = ctx.__helpers;

  const lookups = {
    teachers: [
      { id: "t1", staff_id: "TCH-2601", full_name: "Esther Benson" },
      { id: "t2", staff_id: "TCH-2602", full_name: "Martha Tolbert" },
    ],
    subjects: [
      { id: "s1", name: "Phonics & Reading" },
      { id: "s2", name: "Numeracy" },
      { id: "s3", name: "Mathematics" },
    ],
    classes: [
      { id: "c1", name: "ABC" },
      { id: "c2", name: "Grade 1" },
    ],
    years: [{ id: "y1", year_label: "2026/2027" }],
    existingAssignments: [
      {
        id: "existing-1",
        teacher_id: "t1",
        subject_id: "s1",
        class_id: "c1",
        academic_year_id: "y1",
        is_class_teacher: true,
        status: "active",
        profiles: { full_name: "Esther Benson" },
      },
    ],
  };

  const tpl = h.buildAssignmentTemplateData(lookups);
  assert.equal(tpl.filename, "teacher-assignments-template-2026-2027.csv");
  assert.equal(tpl.lines[0].join(","), "staff_id,teacher,subject,class,academic_year,class_teacher,status,description");
  assert.equal(tpl.rowCount, 2);

  const csvText = [
    "staff_id,teacher,subject,class,academic_year,class_teacher,status,description",
    "TCH-2601,Esther Benson,Phonics & Reading,ABC,2026/2027,Yes,Active,Already exists",
    ",Esther Benson,Numeracy,ABC,2026/2027,No,Active,Homeroom numeracy",
    "TCH-2602,,Mathematics,Grade 1,2026/2027,Yes,Active,Math homeroom",
  ].join("\n");

  const parsed = h.parseAssignmentCsv(csvText);
  const previewRows = h.buildAssignmentImportRowsFromCsv(parsed[0], parsed.slice(1), lookups);
  assert.equal(previewRows.length, 3);
  assert.equal(previewRows[0].teacherId, "t1");
  assert.equal(previewRows[1].teacherId, "t1");
  assert.equal(previewRows[2].teacherId, "t2");
  assert.equal(previewRows[2].classTeacherValue, "true");

  const resolved = h.validateAndResolveAssignmentImportRows(previewRows, lookups);
  assert.equal(resolved.valid, true);
  assert.equal(resolved.skippedCount, 1);
  assert.equal(resolved.toCreate.length, 2);
  assert.deepEqual({ ...resolved.toCreate[0] }, {
    teacher_id: "t1",
    subject_id: "s2",
    class_id: "c1",
    academic_year_id: "y1",
    is_class_teacher: false,
    status: "active",
    description: "Homeroom numeracy",
  });

  // Duplicate Class Teacher in same preview fails validation
  const conflictPreview = h.buildAssignmentImportRowsFromCsv(
    parsed[0],
    [
      ["TCH-2602", "Martha Tolbert", "Mathematics", "Grade 1", "2026/2027", "Yes", "Active", ""],
      ["TCH-2601", "Esther Benson", "Numeracy", "Grade 1", "2026/2027", "Yes", "Active", ""],
    ],
    lookups,
  );
  const conflictResult = h.validateAndResolveAssignmentImportRows(conflictPreview, lookups);
  assert.equal(conflictResult.valid, false);
  assert.equal(conflictResult.issues[0].field, "classTeacherValue");

  // Unknown teacher stays editable in preview instead of throwing at parse time
  const unknownRows = h.buildAssignmentImportRowsFromCsv(
    parsed[0],
    [["TCH-9999", "Unknown Teacher", "Mathematics", "Grade 1", "2026/2027", "No", "Active", ""]],
    lookups,
  );
  assert.equal(unknownRows[0].teacherId, "");
  assert.equal(unknownRows[0].teacherUnmatchedLabel, "Unknown Teacher / TCH-9999");
  const unknownResult = h.validateAndResolveAssignmentImportRows(unknownRows, lookups);
  assert.equal(unknownResult.valid, false);
  assert.equal(unknownResult.issues[0].field, "teacherId");
});

test("teacher-assignments-2026-2027.csv validates cleanly with 13 class teachers and zero conflicts", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );
  const csvContent = await readFile(
    path.join(projectRoot, "teacher-assignments-2026-2027.csv"),
    "utf8",
  );

  const fnNames = [
    "normalizeAssignmentImportKey",
    "parseAssignmentCsv",
    "normalizeAssignmentClassTeacherCell",
    "normalizeAssignmentStatusCell",
    "buildAssignmentLookupMaps",
    "resolveTeacherCellMatch",
    "resolveSingleNamedLookup",
    "buildAssignmentImportRowsFromCsv",
    "validateAndResolveAssignmentImportRows",
  ];
  const extracted = fnNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const ctx = vm.createContext({});
  vm.runInContext(
    `${extracted.join("\n\n")}\nglobalThis.__helpers = { ${fnNames.join(", ")} };`,
    ctx,
  );
  const h = ctx.__helpers;

  const rosterLookups = {
    teachers: [
      { id: "t1", staff_id: "TCH-2601", full_name: "Esther Benson" },
      { id: "t2", staff_id: "TCH-2602", full_name: "Martha Tolbert" },
      { id: "t3", staff_id: "TCH-2603", full_name: "Grace Flomo" },
      { id: "t4", staff_id: "TCH-2604", full_name: "Joseph Kanneh" },
      { id: "t5", staff_id: "TCH-2605", full_name: "Rebecca Sherman" },
      { id: "t6", staff_id: "TCH-2606", full_name: "Daniel Weah" },
      { id: "t7", staff_id: "TCH-2607", full_name: "Ruth Barclay" },
      { id: "t8", staff_id: "TCH-2608", full_name: "Samuel Konneh" },
      { id: "t9", staff_id: "TCH-2609", full_name: "Beatrice Harmon" },
      { id: "t10", staff_id: "TCH-2610", full_name: "Moses Zinnah" },
      { id: "t11", staff_id: "TCH-2611", full_name: "Victoria Greaves" },
      { id: "t12", staff_id: "TCH-2612", full_name: "Peter Dolo" },
      { id: "t13", staff_id: "TCH-2613", full_name: "Emmanuel Pewee" },
    ],
    subjects: [
      "Phonics & Reading",
      "Numeracy",
      "Mathematics",
      "English Language",
      "Literature-in-English",
      "French",
      "General Science",
      "Biology",
      "Chemistry",
      "Physics",
      "Agricultural Science",
      "Health Science",
      "Social Studies",
      "Civics",
      "History",
      "Geography",
      "Government",
      "Religious & Moral Education",
      "Economics",
      "Principles of Accounting",
      "Business Studies",
      "Computer Science / ICT",
      "Creative Arts",
      "Physical Education",
    ].map((name, idx) => ({ id: `s${idx + 1}`, name })),
    classes: [
      "ABC",
      "Grade 1",
      "Grade 2",
      "Grade 3",
      "Grade 4",
      "Grade 5",
      "Grade 6",
      "Grade 7",
      "Grade 8",
      "Grade 9",
      "Grade 10",
      "Grade 11",
      "Grade 12",
    ].map((name, idx) => ({ id: `c${idx + 1}`, name })),
    years: [{ id: "y1", year_label: "2026/2027" }],
    existingAssignments: [],
  };

  const parsed = h.parseAssignmentCsv(csvContent);
  const preview = h.buildAssignmentImportRowsFromCsv(parsed[0], parsed.slice(1), rosterLookups);
  const result = h.validateAndResolveAssignmentImportRows(preview, rosterLookups);

  assert.equal(result.valid, true);
  assert.equal(result.issues.length, 0);
  assert.equal(result.toCreate.length, preview.length);
  const classTeacherRows = result.toCreate.filter((row) => row.is_class_teacher);
  assert.equal(classTeacherRows.length, 13);
});

test("teacher assignment page exposes modern KPIs, scope chip, summary footer, and summarizes rows accurately", async () => {
  const html = await readFile(
    path.join(projectRoot, "html", "teacher-assignment.html"),
    "utf8",
  );
  const source = await readFile(
    path.join(projectRoot, "js", "teacher-assignment.js"),
    "utf8",
  );

  assert.match(html, /<body class="teacher-assignment-page">/);
  assert.match(html, /id="assignScopeChip"/);
  assert.match(html, /id="refreshAssignmentsBtn"/);
  assert.match(html, /class="assigns-kpis"/);
  assert.match(html, /id="assignKpiTotal"/);
  assert.match(html, /id="assignKpiActive"/);
  assert.match(html, /id="assignKpiClassTeachers"/);
  assert.match(html, /id="assignKpiSubjects"/);
  assert.match(html, /id="clearAssignmentFiltersBtn"/);
  assert.match(html, /id="assignmentsTableSummary"/);
  assert.doesNotMatch(html, /fontsgoogleapis\.com/);

  const summaryFn = source.match(
    /function summarizeTeacherAssignments\(rows = \[\]\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(summaryFn, "expected summarizeTeacherAssignments helper");

  const ctx = vm.createContext({});
  vm.runInContext(`${summaryFn}\nglobalThis.summarize = summarizeTeacherAssignments;`, ctx);

  const summary = ctx.summarize([
    {
      status: "active",
      is_class_teacher: true,
      subjects: { id: "s1" },
      classes: { id: "c1" },
    },
    {
      status: "active",
      is_class_teacher: false,
      subjects: { id: "s2" },
      classes: { id: "c1" },
    },
    {
      status: "inactive",
      is_class_teacher: false,
      subjects: { id: "s1" },
      classes: { id: "c2" },
    },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(summary)), {
    total: 3,
    active: 2,
    inactive: 1,
    classTeachers: 1,
    subjectCount: 2,
    classCount: 2,
  });
});
