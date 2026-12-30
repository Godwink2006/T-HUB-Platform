import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("reports hub exposes category tabs, all 8 routes, and skips KPI cards, module count, search, and count queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "reports.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "reports.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "reports.js"), "utf8");

  assert.match(html, /<body\s+class="reports-page"/);
  for (const id of [
    "reportsRoleChip",
    "reportsTermChip",
    "refreshReportsBtn",
    "reportCardsGrid",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/reports.html`);
  }

  for (const removedId of [
    "repKpiTerm",
    "repKpiStudents",
    "repKpiTeachers",
    "repKpiModules",
    "reportsSearchInput",
    "reportsCountPill",
    "reportsEmptyState",
    "clearReportsFilterBtn",
  ]) {
    assert.ok(!html.includes(`id="${removedId}"`), `Unexpected #${removedId} in html/reports.html`);
  }
  assert.doesNotMatch(html, /class="reports-kpis"/);

  for (const route of [
    "teacher-reports.html",
    "student-reports.html",
    "student-report-cards.html",
    "class-report.html",
    "subject-report.html",
    "attendance-report.html",
    "financial-report.html",
    "library-reports.html",
  ]) {
    assert.ok(html.includes(`data-nav="${route}"`), `Missing data-nav="${route}" in html/reports.html`);
  }

  assert.match(css, /body\.reports-page/);
  assert.doesNotMatch(css, /\.reports-kpis/);
  assert.match(css, /\.rep-controls-bar/);
  assert.match(css, /\.rep-tab-btn\.is-active/);
  assert.match(css, /\.rep-card-icon/);

  assert.doesNotMatch(source, /count:\s*["']exact["']/);
  assert.doesNotMatch(source, /\.maybeSingle\(\)\.catch\(/);
  assert.doesNotMatch(source, /\.catch\(/);
});

test("matchesReportCardFilter filters report modules by category and search text", async () => {
  const source = await readFile(path.join(projectRoot, "js", "reports.js"), "utf8");
  const filterFn = source.match(
    /function matchesReportCardFilter\(cardData = \{\}, query = "", category = "all"\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "matchesReportCardFilter helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(`${filterFn}\nglobalThis.matches = matchesReportCardFilter;`, ctx);

  const financialCard = {
    category: "operations",
    title: "Financial Reports",
    description: "Monitor billed tuition, fee collections, outstanding balances.",
    search: "financial reports revenue fees",
  };
  const cardsCard = {
    category: "academic",
    title: "Student Report Cards",
    description: "Combine submitted grades and attendance into a printable report card.",
    search: "student report cards grades publish",
  };

  assert.equal(ctx.matches(financialCard, "", "all"), true);
  assert.equal(ctx.matches(financialCard, "", "operations"), true);
  assert.equal(ctx.matches(financialCard, "", "academic"), false);
  assert.equal(ctx.matches(financialCard, "collections", "all"), true);
  assert.equal(ctx.matches(financialCard, "collections", "operations"), true);
  assert.equal(ctx.matches(financialCard, "grades", "all"), false);
  assert.equal(ctx.matches(cardsCard, "report cards", "academic"), true);
});

test("teacher reports page exposes modern KPIs, search/workload filters, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "teacher-reports.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "teacher-reports.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "teacher-reports.js"), "utf8");

  assert.match(html, /<body\s+class="teacher-reports-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "trScopeChip",
    "refreshTeacherReportsBtn",
    "trKpiTotal",
    "trKpiStatusSub",
    "trKpiActive",
    "trKpiActiveSub",
    "trKpiAssigned",
    "trKpiAssignedSub",
    "trKpiPeriods",
    "trKpiPeriodsSub",
    "teacherSearchInput",
    "filterDepartment",
    "filterStatus",
    "filterYear",
    "filterWorkload",
    "clearTeacherReportFiltersBtn",
    "teacherSummaryBody",
    "detailRecordCount",
    "teacherDetailBody",
    "teacherDetailSummaryFooter",
    "teacherPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/teacher-reports.html`);
  }

  assert.ok(html.includes('data-nav="reports.html"'));
  assert.ok(html.includes('data-report-fn="printTeacherReport"'));
  assert.ok(html.includes('data-report-fn="exportTeacherReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.teacher-reports-page/);
  assert.match(css, /\.tr-kpis/);
  assert.match(css, /\.tr-staff-pill/);
  assert.match(css, /\.tr-dept-pill/);
  assert.match(css, /@media print/);
  assert.match(css, /\.teacher-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterTeacherReportRows and summarizeTeacherReportRows filter and aggregate faculty workload", async () => {
  const source = await readFile(path.join(projectRoot, "js", "teacher-reports.js"), "utf8");
  const filterFn = source.match(
    /function filterTeacherReportRows\(teachers = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeTeacherReportRows\(teachers = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "filterTeacherReportRows helper exists");
  assert.ok(summaryFn, "summarizeTeacherReportRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${filterFn}\n${summaryFn}\nglobalThis.filterRows = filterTeacherReportRows;\nglobalThis.summarizeRows = summarizeTeacherReportRows;`,
    ctx,
  );

  const sampleTeachers = [
    {
      staff_id: "TCH-101",
      qualification: "B.Sc. Mathematics",
      departments: { name: "Mathematics" },
      profiles: { full_name: "Mary Cooper", email: "mary@school.edu", status: "active" },
      subjectsAssignedCount: 2,
      classesAssignedCount: 3,
      timetablePeriodsCount: 18,
    },
    {
      staff_id: "TCH-102",
      qualification: "M.A. English",
      departments: { name: "Languages" },
      profiles: { full_name: "Samuel Grant", email: "sam@school.edu", status: "inactive" },
      subjectsAssignedCount: 0,
      classesAssignedCount: 0,
      timetablePeriodsCount: 0,
    },
    {
      staff_id: "TCH-103",
      qualification: "B.Ed. Biology",
      departments: { name: "Science" },
      profiles: { full_name: "Grace Kollie", email: "grace@school.edu", status: "active" },
      subjectsAssignedCount: 1,
      classesAssignedCount: 2,
      timetablePeriodsCount: 8,
    },
  ];

  assert.equal(ctx.filterRows(sampleTeachers, { query: "mary" }).length, 1);
  assert.equal(ctx.filterRows(sampleTeachers, { query: "TCH-103" }).length, 1);
  assert.equal(ctx.filterRows(sampleTeachers, { workload: "assigned" }).length, 2);
  assert.equal(ctx.filterRows(sampleTeachers, { workload: "unassigned" }).length, 1);
  assert.equal(ctx.filterRows(sampleTeachers, { workload: "heavy" }).length, 1);
  assert.equal(ctx.filterRows(sampleTeachers, { query: "math", workload: "heavy" }).length, 1);

  const totals = ctx.summarizeRows(sampleTeachers);
  assert.equal(totals.totalTeachers, 3);
  assert.equal(totals.activeTeachers, 2);
  assert.equal(totals.inactiveTeachers, 1);
  assert.equal(totals.activeRate, 67);
  assert.equal(totals.totalSubjectsAssigned, 3);
  assert.equal(totals.totalClassesAssigned, 5);
  assert.equal(totals.totalPeriods, 26);
  assert.equal(totals.avgPeriods, 8.7);

  const emptyTotals = ctx.summarizeRows([]);
  assert.equal(emptyTotals.totalTeachers, 0);
  assert.equal(emptyTotals.activeRate, 0);
  assert.equal(emptyTotals.avgPeriods, 0);
});

test("student reports page exposes modern KPIs, search/status filters, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "student-reports.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "student-reports.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "student-reports.js"), "utf8");

  assert.match(html, /<body\s+class="student-reports-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "srScopeChip",
    "refreshStudentReportsBtn",
    "srKpiTotal",
    "srKpiStatusSub",
    "srKpiGenderSplit",
    "srKpiGenderSub",
    "srKpiActive",
    "srKpiActiveSub",
    "srKpiClasses",
    "srKpiClassesSub",
    "studentSearchInput",
    "filterYear",
    "filterClass",
    "filterGender",
    "filterStatus",
    "clearStudentReportFiltersBtn",
    "studentSummaryBody",
    "detailRecordCount",
    "studentDetailBody",
    "studentDetailSummaryFooter",
    "studentPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/student-reports.html`);
  }

  assert.ok(html.includes('data-nav-referrer="reports.html"'));
  assert.ok(html.includes('data-nav-fallback="students.html"'));
  assert.ok(html.includes('data-report-fn="printStudentReport"'));
  assert.ok(html.includes('data-report-fn="exportStudentReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.student-reports-page/);
  assert.match(css, /\.sr-kpis/);
  assert.match(css, /\.sr-id-pill/);
  assert.match(css, /\.sr-class-pill/);
  assert.match(css, /@media print/);
  assert.match(css, /\.student-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterStudentReportRows and summarizeStudentReportRows filter and aggregate student directory metrics", async () => {
  const source = await readFile(path.join(projectRoot, "js", "student-reports.js"), "utf8");
  const inactiveFn = source.match(
    /function isStudentReportAccountInactive\(rawStatus\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const filterFn = source.match(
    /function filterStudentReportRows\(students = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeStudentReportRows\(students = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(inactiveFn, "isStudentReportAccountInactive helper exists");
  assert.ok(filterFn, "filterStudentReportRows helper exists");
  assert.ok(summaryFn, "summarizeStudentReportRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${inactiveFn}\n${filterFn}\n${summaryFn}\nglobalThis.filterRows = filterStudentReportRows;\nglobalThis.summarizeRows = summarizeStudentReportRows;`,
    ctx,
  );

  const sampleStudents = [
    {
      student_id: "ST-2001",
      gender: "Male",
      class_id: "cls-10",
      classes: { id: "cls-10", name: "Grade 10" },
      academic_years: { year_label: "2026/2027" },
      profiles: { full_name: "Daniel Brooks", status: "active" },
    },
    {
      student_id: "ST-2002",
      gender: "Female",
      class_id: "cls-10",
      classes: { id: "cls-10", name: "Grade 10" },
      academic_years: { year_label: "2026/2027" },
      profiles: { full_name: "Grace Kollie", status: "inactive" },
    },
    {
      student_id: "ST-2003",
      gender: "Female",
      class_id: "cls-11",
      classes: { id: "cls-11", name: "Grade 11" },
      academic_years: { year_label: "2026/2027" },
      profiles: { full_name: "Esther Weah", status: "active" },
    },
  ];

  assert.equal(ctx.filterRows(sampleStudents, { query: "brooks" }).length, 1);
  assert.equal(ctx.filterRows(sampleStudents, { query: "ST-2002" }).length, 1);
  assert.equal(ctx.filterRows(sampleStudents, { status: "active" }).length, 2);
  assert.equal(ctx.filterRows(sampleStudents, { status: "inactive" }).length, 1);
  assert.equal(ctx.filterRows(sampleStudents, { query: "grade 10", status: "active" }).length, 1);

  const totals = ctx.summarizeRows(sampleStudents);
  assert.equal(totals.totalStudents, 3);
  assert.equal(totals.maleCount, 1);
  assert.equal(totals.femaleCount, 2);
  assert.equal(totals.activeCount, 2);
  assert.equal(totals.inactiveCount, 1);
  assert.equal(totals.activeRate, 67);
  assert.equal(totals.distinctClassCount, 2);

  const emptyTotals = ctx.summarizeRows([]);
  assert.equal(emptyTotals.totalStudents, 0);
  assert.equal(emptyTotals.activeRate, 0);
  assert.equal(emptyTotals.distinctClassCount, 0);
});

test("student report cards page exposes modern KPIs, filters, roster badges, and preserved print/historical workspaces", async () => {
  const html = await readFile(path.join(projectRoot, "html", "student-report-cards.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "student-report-cards.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "student-report-cards.js"), "utf8");

  assert.match(html, /<body\s+class="student-report-cards-body"/);
  for (const id of [
    "reportCardsScopeChip",
    "refreshReportCardsBtn",
    "rcKpiTotal",
    "rcKpiSelectedSub",
    "rcKpiMode",
    "rcKpiModeSub",
    "rcKpiSent",
    "rcKpiSentSub",
    "rcKpiUnsent",
    "rcKpiPendingSub",
    "studentSearch",
    "reportYear",
    "reportTerm",
    "reportAssessment",
    "reportClass",
    "reportSentFilter",
    "clearReportCardFiltersBtn",
    "openHistoricalRecords",
    "sendSelectedReports",
    "refreshRoster",
    "rcRosterFooterSummary",
    "confirmSendDialog",
    "historicalModal",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/student-report-cards.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.match(css, /\.rc-kpis/);
  assert.match(css, /\.rc-id-pill/);
  assert.match(css, /\.rc-class-pill/);
  assert.match(css, /@media print/);
  assert.match(css, /\.historical-body\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
  assert.doesNotMatch(source, /window\.confirm/);
  assert.doesNotMatch(source, /\.catch\(/);
});

test("filterReportCardRosterRows and summarizeReportCardRoster track sent status and search filters", async () => {
  const source = await readFile(path.join(projectRoot, "js", "student-report-cards.js"), "utf8");
  const filterFn = source.match(
    /function filterReportCardRosterRows\(students = \[\], filters = \{\}, getSentEntry = null\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeReportCardRoster\([\s\S]*?\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "filterReportCardRosterRows helper exists");
  assert.ok(summaryFn, "summarizeReportCardRoster helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${filterFn}\n${summaryFn}\nglobalThis.filterRows = filterReportCardRosterRows;\nglobalThis.summarizeRoster = summarizeReportCardRoster;`,
    ctx,
  );

  const sampleStudents = [
    {
      student_id: "s1",
      student_name_snapshot: "Mary Cooper",
      student_code_snapshot: "ST-301",
      classes: { name: "Grade 10" },
    },
    {
      student_id: "s2",
      student_name_snapshot: "Samuel Grant",
      student_code_snapshot: "ST-302",
      classes: { name: "Grade 11" },
    },
    {
      student_id: "s3",
      student_name_snapshot: "Esther Weah",
      student_code_snapshot: "ST-303",
      classes: { name: "Grade 10" },
    },
  ];
  const sentMap = { s1: { version: 2 }, s3: { version: 1 } };
  const getSent = (stu) => sentMap[stu.student_id] || null;

  assert.equal(ctx.filterRows(sampleStudents, { query: "grade 10" }, getSent).length, 2);
  assert.equal(ctx.filterRows(sampleStudents, { sentFilter: "sent" }, getSent).length, 2);
  assert.equal(ctx.filterRows(sampleStudents, { sentFilter: "unsent" }, getSent).length, 1);
  assert.equal(ctx.filterRows(sampleStudents, { query: "grant", sentFilter: "unsent" }, getSent).length, 1);
  assert.equal(ctx.filterRows(sampleStudents, { query: "grant", sentFilter: "sent" }, getSent).length, 0);

  const totals = ctx.summarizeRoster(sampleStudents, getSent, 1, "Report Card");
  assert.equal(totals.total, 3);
  assert.equal(totals.sent, 2);
  assert.equal(totals.unsent, 1);
  assert.equal(totals.sentRate, 67);
  assert.equal(totals.selected, 1);
  assert.equal(totals.reportTitle, "Report Card");
});

test("class reports page exposes modern KPIs, search/level/utilization filters, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "class-report.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "class-report.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "class-report.js"), "utf8");

  assert.match(html, /<body\s+class="class-report-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "crScopeChip",
    "refreshClassReportsBtn",
    "crKpiTotal",
    "crKpiStatusSub",
    "crKpiCapacity",
    "crKpiCapacitySub",
    "crKpiEnrolled",
    "crKpiEnrolledSub",
    "crKpiUtilization",
    "crKpiUtilSub",
    "classSearchInput",
    "filterLevel",
    "filterStatus",
    "filterYear",
    "filterUtilization",
    "clearClassReportFiltersBtn",
    "classSummaryBody",
    "detailRecordCount",
    "classDetailBody",
    "classDetailSummaryFooter",
    "classPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/class-report.html`);
  }

  assert.ok(html.includes('data-nav="reports.html"'));
  assert.ok(html.includes('data-report-fn="printClassReport"'));
  assert.ok(html.includes('data-report-fn="exportClassReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.class-report-page/);
  assert.match(css, /\.cr-kpis/);
  assert.match(css, /\.cr-class-pill/);
  assert.match(css, /\.progress-bar-fill/);
  assert.match(css, /@media print/);
  assert.match(css, /\.class-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("compareClassNamesNaturally, filterClassReportRows, and summarizeClassReportRows sort, filter, and aggregate classes", async () => {
  const source = await readFile(path.join(projectRoot, "js", "class-report.js"), "utf8");
  const sortFn = source.match(
    /function compareClassNamesNaturally\(a, b\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const filterFn = source.match(
    /function filterClassReportRows\(classes = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeClassReportRows\(classes = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(sortFn, "compareClassNamesNaturally helper exists");
  assert.ok(filterFn, "filterClassReportRows helper exists");
  assert.ok(summaryFn, "summarizeClassReportRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${sortFn}\n${filterFn}\n${summaryFn}\nglobalThis.sortClasses = compareClassNamesNaturally;\nglobalThis.filterClasses = filterClassReportRows;\nglobalThis.summarizeClasses = summarizeClassReportRows;`,
    ctx,
  );

  const sampleClasses = [
    { name: "Grade 10", school_level: "Senior High", capacity: 40, enrolled: 39, utilization: 97.5, status: "active" },
    { name: "Grade 2", school_level: "Elementary", capacity: 35, enrolled: 30, utilization: 85.7, status: "active" },
    { name: "Grade 1", school_level: "Elementary", capacity: 30, enrolled: 15, utilization: 50, status: "inactive" },
  ];

  const sortedNames = [...sampleClasses].sort(ctx.sortClasses).map((c) => c.name);
  assert.deepEqual(sortedNames, ["Grade 1", "Grade 2", "Grade 10"]);

  assert.equal(ctx.filterClasses(sampleClasses, { level: "elementary" }).length, 2);
  assert.equal(ctx.filterClasses(sampleClasses, { query: "grade 10" }).length, 1);
  assert.equal(ctx.filterClasses(sampleClasses, { utilization: "healthy" }).length, 1);
  assert.equal(ctx.filterClasses(sampleClasses, { utilization: "warning" }).length, 1);
  assert.equal(ctx.filterClasses(sampleClasses, { utilization: "critical" }).length, 1);

  const totals = ctx.summarizeClasses(sampleClasses);
  assert.equal(totals.totalClasses, 3);
  assert.equal(totals.activeClasses, 2);
  assert.equal(totals.inactiveClasses, 1);
  assert.equal(totals.totalCapacity, 105);
  assert.equal(totals.totalEnrolled, 84);
  assert.equal(totals.overallUtilization, 80);
  assert.equal(totals.avgEnrolledPerClass, 28);
  assert.equal(totals.nearCapacityCount, 2);
  assert.equal(totals.availableSeats, 21);

  const emptyTotals = ctx.summarizeClasses([]);
  assert.equal(emptyTotals.totalClasses, 0);
  assert.equal(emptyTotals.overallUtilization, 0);
  assert.equal(emptyTotals.availableSeats, 0);
});

test("subject reports page exposes modern KPIs, search/coverage filters, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "subject-report.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "subject-report.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "subject-report.js"), "utf8");

  assert.match(html, /<body\s+class="subject-report-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "subrScopeChip",
    "refreshSubjectReportsBtn",
    "subrKpiTotal",
    "subrKpiCoverageSub",
    "subrKpiAssigned",
    "subrKpiAssignedSub",
    "subrKpiUnassigned",
    "subrKpiUnassignedSub",
    "subrKpiClasses",
    "subrKpiClassesSub",
    "subjectSearchInput",
    "filterDepartment",
    "filterClass",
    "filterYear",
    "filterCoverage",
    "clearSubjectReportFiltersBtn",
    "subjectSummaryBody",
    "detailRecordCount",
    "subjectDetailBody",
    "subjectDetailSummaryFooter",
    "subjectPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/subject-report.html`);
  }

  assert.ok(html.includes('data-nav="reports.html"'));
  assert.ok(html.includes('data-report-fn="printSubjectReport"'));
  assert.ok(html.includes('data-report-fn="exportSubjectReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.subject-report-page/);
  assert.match(css, /\.subr-kpis/);
  assert.match(css, /\.subr-dept-pill/);
  assert.match(css, /\.subr-teacher-chip/);
  assert.match(css, /@media print/);
  assert.match(css, /\.subject-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterSubjectReportRows and summarizeSubjectReportRows filter and aggregate curriculum coverage", async () => {
  const source = await readFile(path.join(projectRoot, "js", "subject-report.js"), "utf8");
  const filterFn = source.match(
    /function filterSubjectReportRows\(subjects = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeSubjectReportRows\(subjects = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "filterSubjectReportRows helper exists");
  assert.ok(summaryFn, "summarizeSubjectReportRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${filterFn}\n${summaryFn}\nglobalThis.filterSubjects = filterSubjectReportRows;\nglobalThis.summarizeSubjects = summarizeSubjectReportRows;`,
    ctx,
  );

  const sampleSubjects = [
    {
      name: "Mathematics",
      description: "Core algebra and geometry",
      departments: { name: "Mathematics" },
      teachersList: ["Samuel Konneh", "Mary Cooper"],
      classesList: ["Grade 10", "Grade 12"],
      isAssigned: true,
    },
    {
      name: "Chemistry",
      description: "Lab sciences",
      departments: { name: "Science" },
      teachersList: ["Grace Kollie"],
      classesList: ["Grade 11", "Grade 12"],
      isAssigned: true,
    },
    {
      name: "French",
      description: "Foreign language",
      departments: { name: "Languages" },
      teachersList: [],
      classesList: [],
      isAssigned: false,
    },
  ];

  assert.equal(ctx.filterSubjects(sampleSubjects, { query: "samuel" }).length, 1);
  assert.equal(ctx.filterSubjects(sampleSubjects, { query: "grade 12" }).length, 2);
  assert.equal(ctx.filterSubjects(sampleSubjects, { coverage: "assigned" }).length, 2);
  assert.equal(ctx.filterSubjects(sampleSubjects, { coverage: "unassigned" }).length, 1);
  assert.equal(ctx.filterSubjects(sampleSubjects, { query: "languages", coverage: "assigned" }).length, 0);

  const totals = ctx.summarizeSubjects(sampleSubjects);
  assert.equal(totals.totalSubjects, 3);
  assert.equal(totals.assignedCount, 2);
  assert.equal(totals.unassignedCount, 1);
  assert.equal(totals.coverageRate, 67);
  assert.equal(totals.teacherCount, 3);
  assert.equal(totals.classCount, 3);
  assert.equal(totals.departmentCount, 3);

  const emptyTotals = ctx.summarizeSubjects([]);
  assert.equal(emptyTotals.totalSubjects, 0);
  assert.equal(emptyTotals.coverageRate, 0);
  assert.equal(emptyTotals.teacherCount, 0);
});

test("attendance reports page exposes modern KPIs, filters, pagination, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "attendance-report.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "attendance-report.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "attendance-report.js"), "utf8");

  assert.match(html, /<body\s+class="attendance-report-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "arScopeChip",
    "refreshAttendanceReportsBtn",
    "arKpiTotal",
    "arKpiSessionsSub",
    "arKpiPresent",
    "arKpiPresentSub",
    "arKpiAbsent",
    "arKpiAbsentSub",
    "arKpiRate",
    "arKpiDescriptor",
    "filterStudentSearch",
    "filterYear",
    "filterTerm",
    "filterClass",
    "filterMonth",
    "filterRecordStatus",
    "clearAttendanceReportFiltersBtn",
    "attendanceSummaryBody",
    "detailRecordCount",
    "attendanceDetailBody",
    "attendanceDetailSummaryFooter",
    "arPrevPageBtn",
    "arPageLabel",
    "arNextPageBtn",
    "attendancePrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/attendance-report.html`);
  }

  assert.ok(html.includes('data-nav="reports.html"'));
  assert.ok(html.includes('data-report-fn="printAttendanceReport"'));
  assert.ok(html.includes('data-report-fn="exportAttendanceReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.attendance-report-page/);
  assert.match(css, /\.ar-kpis/);
  assert.match(css, /\.ar-id-pill/);
  assert.match(css, /\.rate-badge\.high/);
  assert.match(css, /@media print/);
  assert.match(css, /\.attendance-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterAttendanceReportSessions and summarizeAttendanceReportSessions filter and summarize attendance rates", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance-report.js"), "utf8");
  const filterFn = source.match(
    /function filterAttendanceReportSessions\([\s\S]*?\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeAttendanceReportSessions\(sessions = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "filterAttendanceReportSessions helper exists");
  assert.ok(summaryFn, "summarizeAttendanceReportSessions helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${filterFn}\n${summaryFn}\nglobalThis.filterSessions = filterAttendanceReportSessions;\nglobalThis.summarizeSessions = summarizeAttendanceReportSessions;`,
    ctx,
  );

  const sessions = [
    {
      id: "att-1",
      date: "2026-10-05",
      classes: { name: "Grade 10" },
      subjects: { name: "Mathematics" },
      terms: { name: "1st Semester" },
      academic_years: { year_label: "2026/2027" },
    },
    {
      id: "att-2",
      date: "2026-10-06",
      classes: { name: "Grade 11" },
      subjects: { name: "English" },
      terms: { name: "1st Semester" },
      academic_years: { year_label: "2026/2027" },
    },
  ];
  const recordsBySession = new Map([
    [
      "att-1",
      [
        { attendance_id: "att-1", student_id: "stu-1", status: "present" },
        { attendance_id: "att-1", student_id: "stu-2", status: "late" },
      ],
    ],
    [
      "att-2",
      [
        { attendance_id: "att-2", student_id: "stu-1", status: "absent" },
        { attendance_id: "att-2", student_id: "stu-3", status: "excused" },
      ],
    ],
  ]);
  const studentInfo = new Map([
    ["stu-1", { displayName: "Mary Cooper", displayCode: "ST-101", photoUrl: "", name: "mary cooper", code: "st-101" }],
    ["stu-2", { displayName: "Samuel Grant", displayCode: "ST-102", photoUrl: "", name: "samuel grant", code: "st-102" }],
    ["stu-3", { displayName: "Grace Kollie", displayCode: "ST-103", photoUrl: "", name: "grace kollie", code: "st-103" }],
  ]);

  const all = ctx.filterSessions(sessions, recordsBySession, studentInfo, {});
  assert.equal(all.sessions.length, 2);
  assert.equal(all.records.length, 4);

  const maryOnly = ctx.filterSessions(sessions, recordsBySession, studentInfo, { query: "mary" });
  assert.equal(maryOnly.records.length, 2);

  const absentOnly = ctx.filterSessions(sessions, recordsBySession, studentInfo, { status: "absent" });
  assert.equal(absentOnly.sessions.length, 1);
  assert.equal(absentOnly.records.length, 1);

  const summary = ctx.summarizeSessions(all.sessions);
  assert.equal(summary.sessionCount, 2);
  assert.equal(summary.totalEnrolled, 4);
  assert.equal(summary.presentCount, 1);
  assert.equal(summary.lateCount, 1);
  assert.equal(summary.absentCount, 1);
  assert.equal(summary.excusedCount, 1);
  assert.equal(summary.totalPresent, 2);
  assert.equal(summary.totalAbsent, 2);
  assert.equal(summary.overallRate, 50);
  assert.equal(summary.descriptor, "Needs Attention");
  assert.equal(summary.badgeClass, "low");

  const emptySummary = ctx.summarizeSessions([]);
  assert.equal(emptySummary.totalEnrolled, 0);
  assert.equal(emptySummary.overallRate, 0);
});

test("financial reports page exposes modern KPIs, search/status/currency filters, pagination, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "financial-report.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "financial-report.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "financial-report.js"), "utf8");

  assert.match(html, /<body\s+class="financial-report-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "frScopeChip",
    "refreshFinancialReportsBtn",
    "frKpiExpected",
    "frKpiRecordsSub",
    "frKpiCollected",
    "frKpiCollectionSub",
    "frKpiBalance",
    "frKpiUnpaidSub",
    "frKpiPaidCount",
    "frKpiPaidRateSub",
    "financialSearchInput",
    "filterYear",
    "filterSemester",
    "filterClass",
    "filterPaymentStatus",
    "filterCurrency",
    "clearFinancialReportFiltersBtn",
    "financialSummaryBody",
    "detailRecordCount",
    "financialDetailBody",
    "financialDetailSummaryFooter",
    "frPrevPageBtn",
    "frPageLabel",
    "frNextPageBtn",
    "financialPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/financial-report.html`);
  }

  assert.ok(html.includes('data-nav-referrer="reports.html"'));
  assert.ok(html.includes('data-nav-fallback="finance.html"'));
  assert.ok(html.includes('data-report-fn="printFinancialReport"'));
  assert.ok(html.includes('data-report-fn="exportFinancialReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.financial-report-page/);
  assert.match(css, /\.fr-kpis/);
  assert.match(css, /\.fr-id-pill/);
  assert.match(css, /\.status-badge\.paid/);
  assert.match(css, /@media print/);
  assert.match(css, /\.financial-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterFinancialReportRows and summarizeFinancialReportRows filter and aggregate single and multi-currency fees", async () => {
  const source = await readFile(path.join(projectRoot, "js", "financial-report.js"), "utf8");
  const byCurrFn = source.match(
    /function computeFinancialSummaryByCurrency\(fees = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const filterFn = source.match(
    /function filterFinancialReportRows\(fees = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeFinancialReportRows\(fees = \[\], formatCurrencyFn = null\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(byCurrFn, "computeFinancialSummaryByCurrency helper exists");
  assert.ok(filterFn, "filterFinancialReportRows helper exists");
  assert.ok(summaryFn, "summarizeFinancialReportRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${byCurrFn}\n${filterFn}\n${summaryFn}\nglobalThis.filterFees = filterFinancialReportRows;\nglobalThis.summarizeFees = summarizeFinancialReportRows;`,
    ctx,
  );

  const sampleFees = [
    {
      studentCode: "ST-101",
      studentName: "Mary Cooper",
      currency_code: "USD",
      total_fees: 200,
      total_paid: 200,
      balance: 0,
      status: "paid",
      classes: { name: "Grade 10" },
      terms: { name: "1st Semester" },
    },
    {
      studentCode: "ST-102",
      studentName: "Samuel Grant",
      currency_code: "USD",
      total_fees: 200,
      total_paid: 100,
      balance: 100,
      status: "partial",
      classes: { name: "Grade 10" },
      terms: { name: "1st Semester" },
    },
    {
      studentCode: "ST-103",
      studentName: "Grace Kollie",
      currency_code: "LRD",
      total_fees: 15000,
      total_paid: 0,
      balance: 15000,
      status: "unpaid",
      classes: { name: "Grade 11" },
      terms: { name: "1st Semester" },
    },
  ];

  assert.equal(ctx.filterFees(sampleFees, { query: "mary" }).length, 1);
  assert.equal(ctx.filterFees(sampleFees, { status: "partial" }).length, 1);
  assert.equal(ctx.filterFees(sampleFees, { currency: "USD" }).length, 2);
  assert.equal(ctx.filterFees(sampleFees, { query: "grade 10", status: "paid" }).length, 1);

  const multiTotals = ctx.summarizeFees(sampleFees);
  assert.equal(multiTotals.totalRecords, 3);
  assert.equal(multiTotals.currencyCount, 2);
  assert.equal(multiTotals.paidCount, 1);
  assert.equal(multiTotals.partialCount, 1);
  assert.equal(multiTotals.unpaidCount, 1);
  assert.equal(multiTotals.paidRate, 33);
  assert.equal(multiTotals.collectionRate, null);

  const usdOnly = ctx.summarizeFees(sampleFees.slice(0, 2));
  assert.equal(usdOnly.currencyCount, 1);
  assert.equal(usdOnly.collectionRate, 75);
});

test("library reports page exposes modern KPIs, search/status filters, pagination, preserved print styles, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "library-reports.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "library-reports.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "library-reports.js"), "utf8");

  assert.match(html, /<body\s+class="library-report-page"/);
  assert.match(html, /href="\/css\/utils\.css"/);
  for (const id of [
    "lrScopeChip",
    "refreshLibraryReportsBtn",
    "lrKpiTotalCopies",
    "lrKpiTitlesSub",
    "lrKpiAvailable",
    "lrKpiAvailableSub",
    "lrKpiBorrowed",
    "lrKpiReturnedSub",
    "lrKpiOverdue",
    "lrKpiOverdueSub",
    "librarySearchInput",
    "filterDepartment",
    "filterStatus",
    "clearLibraryReportFiltersBtn",
    "librarySummaryBody",
    "detailRecordCount",
    "libraryDetailBody",
    "libraryDetailSummaryFooter",
    "lrPrevPageBtn",
    "lrPageLabel",
    "lrNextPageBtn",
    "libraryPrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/library-reports.html`);
  }

  assert.ok(html.includes('data-nav="reports.html"'));
  assert.ok(html.includes('data-report-fn="printLibraryReport"'));
  assert.ok(html.includes('data-report-fn="exportLibraryReport"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  assert.match(css, /body\.library-report-page/);
  assert.match(css, /\.lr-kpis/);
  assert.match(css, /\.lr-dept-pill/);
  assert.match(css, /\.status-badge\.overdue/);
  assert.match(css, /@media print/);
  assert.match(css, /\.library-print-sheet/);
  assert.doesNotMatch(css, /Shared presentation for report pages\./);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /onclick=/i);
});

test("filterLibraryReportBooks and summarizeLibraryReportBooks filter and aggregate catalog inventory", async () => {
  const source = await readFile(path.join(projectRoot, "js", "library-reports.js"), "utf8");
  const filterFn = source.match(
    /function filterLibraryReportBooks\(books = \[\], filters = \{\}\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeLibraryReportBooks\(books = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "filterLibraryReportBooks helper exists");
  assert.ok(summaryFn, "summarizeLibraryReportBooks helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${filterFn}\n${summaryFn}\nglobalThis.filterBooks = filterLibraryReportBooks;\nglobalThis.summarizeBooks = summarizeLibraryReportBooks;`,
    ctx,
  );

  const sampleBooks = [
    {
      title: "Calculus Fundamentals",
      author: "A. Stewart",
      book_code: "LIB-101",
      shelf_location: "A-2",
      departments: { name: "Mathematics" },
      totalCopies: 10,
      availableCopies: 7,
      borrowedCopies: 3,
      returnedCopies: 12,
      overdueCopies: 0,
    },
    {
      title: "Modern Biology",
      author: "K. Miller",
      book_code: "LIB-202",
      shelf_location: "B-4",
      departments: { name: "Science" },
      totalCopies: 5,
      availableCopies: 0,
      borrowedCopies: 5,
      returnedCopies: 8,
      overdueCopies: 2,
    },
    {
      title: "World History",
      author: "H. Roberts",
      book_code: "LIB-303",
      shelf_location: "C-1",
      departments: { name: "Humanities" },
      totalCopies: 4,
      availableCopies: 4,
      borrowedCopies: 0,
      returnedCopies: 1,
      overdueCopies: 0,
    },
  ];

  assert.equal(ctx.filterBooks(sampleBooks, { query: "calculus" }).length, 1);
  assert.equal(ctx.filterBooks(sampleBooks, { query: "B-4" }).length, 1);
  assert.equal(ctx.filterBooks(sampleBooks, { status: "available" }).length, 2);
  assert.equal(ctx.filterBooks(sampleBooks, { status: "borrowed" }).length, 2);
  assert.equal(ctx.filterBooks(sampleBooks, { status: "overdue" }).length, 1);
  assert.equal(ctx.filterBooks(sampleBooks, { query: "biology", status: "available" }).length, 0);

  const summary = ctx.summarizeBooks(sampleBooks);
  assert.equal(summary.titleCount, 3);
  assert.equal(summary.totalCopiesSum, 19);
  assert.equal(summary.totalAvailableSum, 11);
  assert.equal(summary.totalBorrowedSum, 8);
  assert.equal(summary.totalReturnedSum, 21);
  assert.equal(summary.totalOverdueSum, 2);
  assert.equal(summary.overdueTitleCount, 1);
  assert.equal(summary.availabilityRate, 58);

  const emptySummary = ctx.summarizeBooks([]);
  assert.equal(emptySummary.titleCount, 0);
  assert.equal(emptySummary.availabilityRate, 0);
});
