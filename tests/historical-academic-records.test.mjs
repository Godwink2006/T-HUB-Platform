import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const projectRoot = process.cwd();

async function loadCalculator() {
  const source = await readFile(
    path.join(projectRoot, "js", "student-report-calculator.js"),
    "utf8",
  );
  const context = {
    window: {},
    globalThis: {},
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  const plain = (value) => JSON.parse(JSON.stringify(value));
  return {
    buildReportData: (...args) => plain(context.StudentReportCalculator.buildReportData(...args)),
  };
}

function createFakeDomEnvironment() {
  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = "";
      this.children = [];
      this.attributes = {};
      this.colSpan = 1;
      this.rowSpan = 1;
      this._textContent = "";
    }

    get textContent() {
      if (this.children.length) {
        return this.children.map((child) => child.textContent).join("");
      }
      return this._textContent;
    }

    set textContent(value) {
      this._textContent = String(value ?? "");
    }

    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }

    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === "string") {
          const textNode = new FakeElement("#text");
          textNode.textContent = node;
          this.children.push(textNode);
        } else if (node) {
          this.children.push(node);
        }
      }
    }

    findAll(tagName) {
      const target = String(tagName).toUpperCase();
      const matches = [];
      if (this.tagName === target) matches.push(this);
      for (const child of this.children) {
        matches.push(...child.findAll(target));
      }
      return matches;
    }

    findByClass(className) {
      const matches = [];
      if (String(this.className).split(/\s+/).includes(className)) {
        matches.push(this);
      }
      for (const child of this.children) {
        matches.push(...child.findByClass(className));
      }
      return matches;
    }
  }

  const fakeDocument = {
    createElement(tag) {
      return new FakeElement(tag);
    },
    createTextNode(text) {
      const node = new FakeElement("#text");
      node.textContent = text;
      return node;
    },
    createDocumentFragment() {
      return new FakeElement("#fragment");
    },
  };

  return { fakeDocument };
}

async function loadSnapshotRenderer() {
  const source = await readFile(
    path.join(projectRoot, "js", "student-report-snapshot.js"),
    "utf8",
  );
  const { fakeDocument } = createFakeDomEnvironment();
  const context = {
    window: {},
    globalThis: {},
    document: fakeDocument,
    URL,
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return { renderer: context.StudentReportSnapshot, fakeDocument };
}

const TERMS = [
  { id: "term-1", name: "1st Semester", start_date: "2026-09-01" },
  { id: "term-2", name: "2nd Semester", start_date: "2027-02-01" },
];

test("combines historical 1st semester and live 2nd semester with equal semester weighting", async () => {
  const calc = await loadCalculator();
  const result = calc.buildReportData({
    student: {
      student_id: "stu-1",
      student_name_snapshot: "Mary Johnson",
      student_code_snapshot: "TH-101",
      enrollment_status: "Enrolled",
      classes: { name: "Grade 10" },
    },
    school: { school_name: "Greenfield High School" },
    terms: TERMS,
    selectedTermId: "",
    selectedAssessmentId: "",
    yearLabel: "2026/2027",
    termLabel: "Full academic year",
    assessmentLabel: null,
    reportTitle: "Report Card",
    historicalSummaries: [
      {
        id: "sum-1",
        term_id: "term-1",
        assessment_id: "ass-1",
        present_count: 42,
        absent_count: 3,
        assessments: { id: "ass-1", name: "1st Period", maximum_marks: 100 },
      },
      {
        id: "sum-2",
        term_id: "term-1",
        assessment_id: "ass-2",
        present_count: 43,
        absent_count: 2,
        assessments: { id: "ass-2", name: "2nd Period", maximum_marks: 100 },
      },
    ],
    historicalResults: [
      {
        summary_id: "sum-1",
        term_id: "term-1",
        assessment_id: "ass-1",
        subject_id: "sub-math",
        score: 76,
        maximum_marks: 100,
        subjects: { id: "sub-math", name: "Mathematics" },
        assessments: { id: "ass-1", name: "1st Period", maximum_marks: 100 },
      },
      {
        summary_id: "sum-2",
        term_id: "term-1",
        assessment_id: "ass-2",
        subject_id: "sub-math",
        score: 80,
        maximum_marks: 100,
        subjects: { id: "sub-math", name: "Mathematics" },
        assessments: { id: "ass-2", name: "2nd Period", maximum_marks: 100 },
      },
    ],
    gradeRows: [
      {
        score: 82,
        remarks: "Steady progress",
        grades: {
          term_id: "term-2",
          subject_id: "sub-math",
          assessment_id: "ass-3",
          subjects: { name: "Mathematics" },
          assessments: { name: "3rd Period", maximum_marks: 100 },
          assessment_categories: { name: "Exam", marks: 100 },
        },
      },
    ],
    attendanceRows: [
      {
        date: "2027-02-10",
        status: "Present",
        term_id: "term-2",
        assessment_id: "ass-3",
        assessment_name: "3rd Period",
      },
      {
        date: "2027-02-11",
        status: "Present",
        term_id: "term-2",
        assessment_id: "ass-3",
        assessment_name: "3rd Period",
      },
      {
        date: "2027-02-12",
        status: "Absent",
        term_id: "term-2",
        assessment_id: "ass-3",
        assessment_name: "3rd Period",
      },
    ],
  });

  assert.equal(result.hasHistoricalGrades, true);
  assert.equal(result.hasHistoricalAttendance, true);
  assert.deepEqual(
    result.data.columns.map((c) => c.name),
    ["1st Period", "2nd Period", "3rd Period"],
  );
  assert.deepEqual(
    result.data.summary_columns.map((c) => c.name),
    ["1st Semester Avg", "2nd Semester Avg", "Annual Avg"],
  );

  // 1st Sem = (76 + 80) / 2 = 78.0; 2nd Sem = 82.0; Equal-weighted Annual = (78 + 82) / 2 = 80.0
  const mathSummaries = Object.fromEntries(
    result.data.subject_summaries
      .filter((entry) => entry.subject_id === "sub-math")
      .map((entry) => [entry.key, entry.percentage]),
  );
  assert.equal(mathSummaries["term:1st semester"], 78);
  assert.equal(mathSummaries["term:2nd semester"], 82);
  assert.equal(mathSummaries.annual_avg, 80);
  assert.equal(result.data.overall_average, 80);

  // Combined attendance: 85+2 = 87 present, 5+1 = 6 absent, 93 total
  assert.deepEqual(result.data.attendance, {
    present: 87,
    absent: 6,
    total_marks: 93,
  });
  assert.match(result.data.grade_note, /historical/i);
});

test("never double-counts live submitted grades or attendance that overlap a historical scope", async () => {
  const calc = await loadCalculator();
  const result = calc.buildReportData({
    student: {
      student_id: "stu-2",
      student_name_snapshot: "Daniel Toe",
      classes: { name: "Grade 11" },
    },
    school: { school_name: "Greenfield High School" },
    terms: TERMS,
    selectedTermId: "term-2",
    selectedAssessmentId: "",
    yearLabel: "2026/2027",
    termLabel: "2nd Semester",
    assessmentLabel: null,
    reportTitle: "Report Card",
    historicalSummaries: [
      {
        id: "sum-overlap",
        term_id: "term-2",
        assessment_id: "ass-3",
        present_count: 50,
        absent_count: 10,
        assessments: { id: "ass-3", name: "3rd Period", maximum_marks: 100 },
      },
    ],
    historicalResults: [
      {
        summary_id: "sum-overlap",
        term_id: "term-2",
        assessment_id: "ass-3",
        subject_id: "sub-eng",
        score: 40,
        maximum_marks: 100,
        subjects: { id: "sub-eng", name: "English" },
        assessments: { id: "ass-3", name: "3rd Period", maximum_marks: 100 },
      },
    ],
    gradeRows: [
      {
        score: 90,
        grades: {
          term_id: "term-2",
          subject_id: "sub-eng",
          assessment_id: "ass-3",
          subjects: { name: "English" },
          assessments: { name: "3rd Period", maximum_marks: 100 },
          assessment_categories: { name: "Exam", marks: 100 },
        },
      },
    ],
    attendanceRows: [
      {
        date: "2027-02-10",
        status: "Present",
        term_id: "term-2",
        assessment_id: "ass-3",
        assessment_name: "3rd Period",
      },
    ],
  });

  assert.equal(result.hasHistoricalGrades, false);
  assert.equal(result.hasHistoricalAttendance, false);
  assert.equal(result.data.grades.length, 1);
  assert.equal(result.data.grades[0].score, 90);
  assert.equal(result.data.overall_average, 90);
  assert.deepEqual(result.data.attendance, {
    present: 1,
    absent: 0,
    total_marks: 1,
  });
});

test("keeps single-period Grade Sheets free of summary columns", async () => {
  const calc = await loadCalculator();
  const result = calc.buildReportData({
    student: { student_id: "stu-3", student_name_snapshot: "Grace Kollie" },
    school: { school_name: "Greenfield High School" },
    terms: TERMS,
    selectedTermId: "term-2",
    selectedAssessmentId: "ass-3",
    yearLabel: "2026/2027",
    termLabel: "2nd Semester",
    assessmentLabel: "3rd Period",
    reportTitle: "Grade Sheet",
    gradeRows: [
      {
        score: 88,
        grades: {
          term_id: "term-2",
          subject_id: "sub-bio",
          assessment_id: "ass-3",
          subjects: { name: "Biology" },
          assessments: { name: "3rd Period", maximum_marks: 100 },
          assessment_categories: { name: "Exam", marks: 100 },
        },
      },
    ],
    attendanceRows: [],
  });

  assert.equal(result.data.summary_columns, undefined);
  assert.equal(result.data.overall_average, 88);
});

test("StudentReportSnapshot renders summary columns cleanly and remains compatible with v1 snapshots", async () => {
  const { renderer } = await loadSnapshotRenderer();
  const calc = await loadCalculator();

  const { data: annualSnapshot } = calc.buildReportData({
    student: {
      student_id: "stu-1",
      student_name_snapshot: "Mary Johnson",
      classes: { name: "Grade 10" },
    },
    school: { school_name: "Greenfield High School" },
    terms: TERMS,
    selectedTermId: "",
    selectedAssessmentId: "",
    yearLabel: "2026/2027",
    termLabel: "Full academic year",
    assessmentLabel: null,
    reportTitle: "Report Card",
    historicalSummaries: [
      {
        id: "sum-1",
        term_id: "term-1",
        assessment_id: "ass-1",
        present_count: 45,
        absent_count: 0,
        assessments: { id: "ass-1", name: "1st Period", maximum_marks: 100 },
      },
    ],
    historicalResults: [
      {
        summary_id: "sum-1",
        term_id: "term-1",
        assessment_id: "ass-1",
        subject_id: "sub-math",
        score: 70,
        maximum_marks: 100,
        subjects: { id: "sub-math", name: "Mathematics" },
        assessments: { id: "ass-1", name: "1st Period", maximum_marks: 100 },
      },
    ],
    gradeRows: [
      {
        score: 90,
        grades: {
          term_id: "term-2",
          subject_id: "sub-math",
          assessment_id: "ass-3",
          subjects: { name: "Mathematics" },
          assessments: { name: "3rd Period", maximum_marks: 100 },
          assessment_categories: { name: "Exam", marks: 100 },
        },
      },
    ],
  });

  const article = renderer.render(annualSnapshot);
  const gradeTable = article.findByClass("grade-table")[0];
  assert.ok(gradeTable, "grade table rendered");

  const headerRows = gradeTable.findAll("thead")[0].findAll("tr");
  assert.equal(headerRows.length, 2);
  // 2 assessment cols + 3 summary cols
  assert.equal(headerRows[1].findAll("th").length, 5);
  const avgRow = gradeTable.findByClass("overall-average-row")[0];
  // 1 label + 2 empty data cells + 3 summary avg cells = 6 total columns matching 1 Subject + 5 data/summary cols
  assert.equal(avgRow.children.length, 6);
  assert.equal(avgRow.children[avgRow.children.length - 1].textContent, "80.0%");

  // Verify legacy v1 snapshot without summary_columns renders with exact column count
  const legacyArticle = renderer.render({
    format_version: 1,
    school: { name: "Greenfield High School" },
    student: { name: "Legacy Student", class_name: "Grade 9" },
    period: { year_label: "2026/2027", term_label: "1st Semester" },
    title: "Grade Sheet",
    columns: [
      { key: "t1:1st period", name: "1st Period" },
      { key: "t1:2nd period", name: "2nd Period" },
    ],
    column_groups: [{ label: "Assessment periods", count: 2 }],
    subjects: [{ id: "sub-1", name: "English" }],
    grades: [
      { subject_id: "sub-1", column_key: "t1:1st period", score: 80, maximum_marks: 100, percentage: 80 },
      { subject_id: "sub-1", column_key: "t1:2nd period", score: 90, maximum_marks: 100, percentage: 90 },
    ],
    overall_average: 85,
    attendance: { present: 20, absent: 0, total_marks: 20 },
  });
  const legacyTable = legacyArticle.findByClass("grade-table")[0];
  const legacyAvgRow = legacyTable.findByClass("overall-average-row")[0];
  assert.equal(legacyAvgRow.children.length, 3);
  assert.equal(legacyAvgRow.children[2].textContent, "85.0%");
});

test("historical academic migration and report cards UI/JS wire secure RPCs, FK indexes, and zero notifications", async () => {
  const migration = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20261227001000_historical_academic_records.sql",
    ),
    "utf8",
  );
  const html = await readFile(
    path.join(projectRoot, "html", "student-report-cards.html"),
    "utf8",
  );
  const css = await readFile(
    path.join(projectRoot, "css", "student-report-cards.css"),
    "utf8",
  );
  const js = await readFile(
    path.join(projectRoot, "js", "student-report-cards.js"),
    "utf8",
  );

  assert.match(css, /\.historical-body\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(css, /\.historical-table-wrap\s*\{[^}]*flex:\s*0\s+0\s+auto/);

  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.historical_academic_summaries/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.historical_subject_results/i);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.save_historical_academic_batch\(p_batch jsonb\)/i);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.delete_historical_academic_summary\(p_summary_id uuid\)/i);
  assert.match(migration, /tenant_active_guard_insert/);
  assert.match(migration, /parent_portal_read_only_historical_academic_summaries_insert/);
  assert.match(migration, /INSERT INTO public\.audit_logs/i);
  assert.doesNotMatch(migration, /INSERT INTO public\.notifications/i);

  // Every foreign key constraint on both historical tables must have an index
  for (const col of [
    "class_id",
    "academic_year_id",
    "term_id",
    "assessment_id",
    "created_by",
    "updated_by",
    "student_id",
    "subject_id",
  ]) {
    assert.match(migration, new RegExp(`\\b${col}\\b[\\s\\S]*?_idx`));
  }

  const calcIndex = html.indexOf("/js/student-report-calculator.js");
  const snapIndex = html.indexOf("/js/student-report-snapshot.js");
  const pageIndex = html.indexOf("/js/student-report-cards.js");
  assert.ok(calcIndex !== -1 && snapIndex !== -1 && pageIndex !== -1);
  assert.ok(calcIndex < snapIndex && snapIndex < pageIndex);

  assert.match(html, /id="openHistoricalRecords"/);
  assert.match(html, /id="historicalModal" class="report-modal no-print"/);
  assert.match(js, /save_historical_academic_batch/);
  assert.match(js, /delete_historical_academic_summary/);
  assert.match(js, /StudentReportCalculator\.buildReportData/);
});

test("reverse overlap migration blocks live grades and attendance when historical records exist", async () => {
  const migration = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20261227130000_block_live_overlap_with_historical.sql",
    ),
    "utf8",
  );
  const gradesJs = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");
  const attendanceJs = await readFile(
    path.join(projectRoot, "js", "attendance.js"),
    "utf8",
  );

  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.ensure_no_historical_grade_overlap/i);
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.ensure_no_historical_attendance_overlap/i);
  assert.match(migration, /BEFORE INSERT OR UPDATE ON public\.grade_records/i);
  assert.match(migration, /ON public\.grades/i);
  assert.match(migration, /BEFORE INSERT OR UPDATE ON public\.attendance_records/i);
  assert.match(migration, /ON public\.attendance/i);
  assert.match(migration, /\(summary\.present_count > 0 OR summary\.absent_count > 0\)/i);
  assert.match(migration, /SET search_path = ''/i);
  assert.match(migration, /SET row_security = off/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\.ensure_no_historical_grade_overlap[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION private\.ensure_no_historical_attendance_overlap[\s\S]*FROM PUBLIC, anon, authenticated/i);

  assert.match(gradesJs, /if \(\/historical\/i\.test\(String\(err\?\.message \|\| ""\)\)\)/);
  assert.match(attendanceJs, /if \(\/historical\/\.test\(details\) && error\?\.message\)/);
});

