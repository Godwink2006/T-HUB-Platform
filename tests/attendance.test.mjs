import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("attendance filters cover class, subject, academic year, semester, status, and date", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");
  const functionSource = source.match(
    /function matchesAttendanceFilters\(item, filters\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "attendance filter helper exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.matches = matchesAttendanceFilters;`,
    context,
  );

  const session = {
    class_id: "class-1",
    subject_id: "subject-1",
    academic_year_id: "year-1",
    term_id: "term-1",
    status: "submitted",
    date: "2026-10-14",
    classes: { id: "class-1", name: "Grade 10" },
    subjects: { id: "subject-1", name: "Mathematics" },
    academic_years: { id: "year-1", year_label: "2026/2027" },
    terms: { id: "term-1", name: "Semester 1" },
  };
  const filters = {
    search: "mathematics",
    classId: "class-1",
    subjectId: "subject-1",
    academicYearId: "year-1",
    semesterId: "term-1",
    status: "submitted",
    date: "2026-10-14",
  };

  assert.equal(context.matches(session, filters), true);
  for (const [filterName, value] of Object.entries({
    classId: "class-2",
    subjectId: "subject-2",
    academicYearId: "year-2",
    semesterId: "term-2",
    status: "drafted",
    date: "2026-10-13",
    search: "history",
  })) {
    assert.equal(context.matches(session, { ...filters, [filterName]: value }), false);
  }

  for (const id of [
    "attendanceSubjectFilter",
    "attendanceAcademicYearFilter",
    "attendanceSemesterFilter",
    "attendanceStatusFilter",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
});

test("admins can load drafted attendance while other staff remain submitted-only", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const functionSource = source.match(
    /function shouldFilterAttendanceToSubmitted\(role\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "attendance workflow visibility helper exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.shouldFilter = shouldFilterAttendanceToSubmitted;`,
    context,
  );

  assert.equal(context.shouldFilter("admin"), false);
  assert.equal(context.shouldFilter("ADMIN"), false);
  assert.equal(context.shouldFilter("teacher"), false);
  assert.equal(context.shouldFilter("accountant"), true);
  assert.equal(context.shouldFilter("receptionist"), true);
});

test("attendance history uses transfer photo snapshots and teacher staff identity", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const utils = await readFile(path.join(projectRoot, "js", "utils.js"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");

  assert.match(utils, /student_code_snapshot, student_photo_snapshot/);
  assert.match(source, /snapshot\?\.student_photo_snapshot/);
  assert.match(source, /profiles:teacher_id\(full_name, photo_url, teachers\(staff_id\)\)/);
  assert.match(source, /Staff ID: \$\{escapeHtml\(teacherStaffId\)\}/);
  assert.match(html, /id="viewModalTeacherName"/);
});

test("attendance edit modal shows record creator identity and has no date-clear button", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "attendance.css"), "utf8");

  assert.match(html, /id="editAttendanceCreator"/);
  assert.doesNotMatch(html, /clearDateFilterBtn/);
  assert.doesNotMatch(source, /clearDateFilterBtn/);
  assert.doesNotMatch(css, /clearDateFilterBtn/);
  assert.match(source, /\.select\([\s\S]*?profiles:teacher_id\(full_name, photo_url, teachers\(staff_id\)\)/);
  assert.match(source, /creatorElement\.innerHTML =/);
  assert.match(source, /No ID found/);
});

test("take-attendance roster displays each student's school ID and profile photo", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const rosterFunction = source.match(
    /async function loadRosterIntoModal\(classId\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(rosterFunction, "attendance roster loader exists");
  assert.match(rosterFunction, /\.from\("profiles"\)[\s\S]*?\.select\("id, photo_url"\)/);
  assert.match(rosterFunction, /student\.student_id \|\| "Not assigned"/);
  assert.match(rosterFunction, /Student ID: \$\{studentCode\}/);
  assert.match(rosterFunction, /getAttendancePhotoUrl\(studentPhotoById\.get\(student\.id\)\)/);
  assert.match(rosterFunction, /class="app-person-avatar"/);
});

test("take-attendance modal displays the current teacher photo and staff ID", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");

  assert.match(source, /\.select\("[^"]*full_name, school_id, photo_url, teachers\(staff_id\)"\)/);
  assert.match(source, /teacherStaffId: profile\?\.teachers\?\.staff_id/);
  assert.match(source, /teacherPhotoUrl: profile\?\.photo_url/);
  assert.match(source, /Staff ID: \$\{escapeHtml\(currentAttendanceSession\.teacherStaffId/);
  assert.match(source, /getAttendancePhotoUrl\(currentAttendanceSession\.teacherPhotoUrl\)/);
  assert.ok(html.includes('id="stModalTeacherName"'));
});

test("attendance modals fit within small screens and keep their content scrollable", async () => {
  const css = await readFile(path.join(projectRoot, "css", "attendance.css"), "utf8");
  const mobileStyles = css.slice(css.lastIndexOf("@media screen and (max-width: 768px)"));

  assert.match(mobileStyles, /width:\s*calc\(100vw - 24px\)/);
  assert.match(mobileStyles, /max-height:\s*calc\(100dvh - 24px\)/);
  assert.match(mobileStyles, /#editAttendanceModal \.edit-draft-modal-content/);
  assert.match(mobileStyles, /\.studentAttendance-modal-body,[\s\S]*?min-height:\s*0;/);
  assert.match(mobileStyles, /\.studentAttendance-modal-body \.studentAttendance-table-card,[\s\S]*?overflow:\s*auto;/);
});

test("attendance transfer snapshots are readable only for a teacher's own school sessions", async () => {
  const policy = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "attendance_teacher_transfer_snapshot_access.sql",
    ),
    "utf8",
  );

  assert.match(policy, /on public\.student_enrollments[\s\S]*?for select[\s\S]*?to authenticated/i);
  assert.match(policy, /school_id = public\.get_auth_user_school_id\(\)/i);
  assert.match(policy, /lower\(coalesce\(public\.get_auth_user_role\(\), ''\)\) = 'teacher'/i);
  assert.match(policy, /attendance_session\.teacher_id = \(select auth\.uid\(\)\)/i);
  assert.match(policy, /attendance_record\.school_id = student_enrollments\.school_id/i);
});

test("attendance semester filter restores All Semesters option and preserves selection across years", async () => {
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");

  assert.match(
    html,
    /<select id="attendanceSemesterFilter"[^>]*>\s*<option value="all">All Semesters<\/option>\s*<\/select>/,
  );
  assert.match(source, /new Option\("All Semesters", "all"\)/);

  const helperNames = [
    "isAttendanceLookupActive",
    "populateAttendanceTermFilterForYear",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const createSelect = (initialOptions = []) => ({
    options: initialOptions,
    _value: initialOptions[0]?.value ?? "",
    disabled: true,
    selectedIndex: 0,
    get value() {
      return this._value;
    },
    set value(v) {
      const idx = this.options.findIndex((o) => String(o.value) === String(v));
      if (idx >= 0) {
        this.selectedIndex = idx;
        this._value = String(v);
      }
    },
    get selectedOptions() {
      return this.options[this.selectedIndex] ? [this.options[this.selectedIndex]] : [];
    },
    replaceChildren(...opts) {
      this.options = opts;
      this.selectedIndex = 0;
      this._value = opts[0]?.value ?? "";
    },
  });

  const termSelect = createSelect([{ textContent: "All Semesters", value: "all" }]);
  const attendanceAllTerms = [
    { id: "t1", name: "1st Semester", academic_year_id: "y1", status: "Inactive" },
    { id: "t2", name: "2nd Semester", academic_year_id: "y1", status: "Inactive" },
    { id: "t3", name: "1st Semester", academic_year_id: "y2", status: "Active" },
    { id: "t4", name: "2nd Semester", academic_year_id: "y2", status: "Inactive" },
  ];

  const ctx = vm.createContext({
    attendanceAllTerms,
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    document: {
      getElementById: (id) => (id === "attendanceSemesterFilter" ? termSelect : null),
    },
  });
  vm.runInContext(
    `${extracted.join("\n")}\nglobalThis.populateTerms = populateAttendanceTermFilterForYear;`,
    ctx,
  );

  ctx.populateTerms("y2");
  assert.equal(termSelect.disabled, false);
  assert.equal(termSelect.value, "all");
  assert.deepEqual(
    termSelect.options.map((o) => [o.textContent, o.value]),
    [
      ["All Semesters", "all"],
      ["1st Semester", "t3"],
      ["2nd Semester", "t4"],
    ],
  );

  termSelect.value = "t3";
  ctx.populateTerms("y1");
  assert.equal(termSelect.value, "t1");

  termSelect.value = "all";
  ctx.populateTerms("y2");
  assert.equal(termSelect.value, "all");
});

test("attendance summary calculates student percentages and selected student breakdown safely", async () => {
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");

  assert.match(html, /id="attendanceStudentSelect"/);
  assert.match(html, /id="attendanceStudentSummary"/);

  const helperNames = [
    "escapeHtml",
    "formatAttendancePercentage",
    "summarizeAttendanceRecords",
    "renderAttendanceStudentSummaryHtml",
    "resetAttendanceStudentControls",
    "updateAttendanceStudentSelection",
    "renderAttendanceSummaryView",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([\\s\\S]*?\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const createRowEl = (studentId) => {
    const classes = new Set();
    const attrs = new Map();
    return {
      dataset: { studentId },
      classList: {
        toggle: (cls, force) => (force ? classes.add(cls) : classes.delete(cls)),
        contains: (cls) => classes.has(cls),
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
    };
  };

  let renderedRows = [];
  const elements = {
    attendanceSummaryHead: { innerHTML: "" },
    attendanceSummaryBody: {
      _innerHTML: "",
      get innerHTML() {
        return this._innerHTML;
      },
      set innerHTML(val) {
        this._innerHTML = val;
        renderedRows = [...val.matchAll(/data-student-id="([^"]+)"/g)].map((m) =>
          createRowEl(m[1]),
        );
      },
      querySelectorAll: () => renderedRows,
    },
    attendanceSummaryHint: { textContent: "" },
    attendanceStudentSelect: {
      options: [],
      value: "",
      disabled: true,
      replaceChildren(...opts) {
        this.options = opts;
      },
    },
    attendanceStudentSummary: {
      innerHTML: "",
      hidden: true,
    },
  };

  const ctx = vm.createContext({
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    document: {
      getElementById: (id) => elements[id] || null,
    },
  });

  vm.runInContext(
    `
      let selectedAttendanceStudentId = "";
      let currentAttendanceSummary = null;
      ${extracted.join("\n")}
      globalThis.api = {
        formatAttendancePercentage,
        summarizeAttendanceRecords,
        renderAttendanceStudentSummaryHtml,
        renderAttendanceSummaryView,
        updateAttendanceStudentSelection,
      };
    `,
    ctx,
  );

  const sessions = [
    { id: "a1", date: "2026-10-01", status: "submitted", subject_id: "sub-1", subjects: { name: "Math <1>" } },
    { id: "a2", date: "2026-10-02", status: "submitted", subject_id: "sub-1", subjects: { name: "Math <1>" } },
    { id: "a3", date: "2026-10-03", status: "drafted", subject_id: "sub-2", subjects: { name: "English" } },
  ];
  const records = [
    { attendance_id: "a1", student_id: "stu-1", status: "present" },
    { attendance_id: "a2", student_id: "stu-1", status: "absent" },
    { attendance_id: "a3", student_id: "stu-1", status: "present" },
    { attendance_id: "a1", student_id: "stu-2", status: "absent" },
    { attendance_id: "a2", student_id: "stu-2", status: "absent" },
  ];
  const studentMap = new Map([
    ["stu-1", { id: "stu-1", student_id: "ST-1", profiles: { full_name: "Alice <One>" } }],
  ]);
  const identitySnapshots = new Map([
    ["stu-2", { student_name_snapshot: "Bob Snapshot", student_code_snapshot: "ST-2" }],
  ]);

  const summary = ctx.api.summarizeAttendanceRecords(
    sessions,
    records,
    studentMap,
    identitySnapshots,
  );
  ctx.api.renderAttendanceSummaryView(summary, { classId: "c1", subjectId: "all" });

  assert.match(
    elements.attendanceSummaryHead.innerHTML,
    /<th>Student<\/th><th>Present<\/th><th>Absent<\/th><th>Sessions<\/th><th>Attendance %<\/th>/,
  );
  assert.match(elements.attendanceSummaryBody.innerHTML, /Alice &lt;One&gt;/);
  assert.doesNotMatch(elements.attendanceSummaryBody.innerHTML, /Alice <One>/);
  assert.match(elements.attendanceSummaryBody.innerHTML, /66\.7%/);
  assert.match(elements.attendanceSummaryBody.innerHTML, /Bob Snapshot/);
  assert.match(elements.attendanceSummaryBody.innerHTML, /0%/);
  assert.equal(elements.attendanceStudentSelect.disabled, false);
  assert.equal(elements.attendanceStudentSelect.options.length, 3);
  assert.match(elements.attendanceSummaryHint.textContent, /Overall attendance: 40%/);
  assert.match(elements.attendanceSummaryHint.textContent, /Includes 1 draft/);
  assert.equal(elements.attendanceStudentSummary.hidden, true);

  ctx.api.updateAttendanceStudentSelection("stu-1");
  assert.equal(elements.attendanceStudentSummary.hidden, false);
  assert.equal(elements.attendanceStudentSelect.value, "stu-1");
  assert.equal(renderedRows[0].classList.contains("attendance-row-selected"), true);
  assert.match(elements.attendanceStudentSummary.innerHTML, /Alice &lt;One&gt;/);
  assert.match(elements.attendanceStudentSummary.innerHTML, /66\.7%/);
  assert.match(elements.attendanceStudentSummary.innerHTML, /Math &lt;1&gt;: 1\/2 \(<strong>50%<\/strong>\)/);
  assert.match(elements.attendanceStudentSummary.innerHTML, /English: 1\/1 \(<strong>100%<\/strong>\)/);

  ctx.api.updateAttendanceStudentSelection("");
  assert.equal(elements.attendanceStudentSummary.hidden, true);
  assert.equal(renderedRows[0].classList.contains("attendance-row-selected"), false);
});

test("attendance summary batches record fetches in parallel and reuses cached session counts", async () => {
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");
  const fetchFn = source.match(/async function fetchAttendanceRecordsInParallel\([\s\S]*?\n\}/)?.[0];
  const countsFn = source.match(/async function ensureAttendanceStudentCounts\([\s\S]*?\n\}/)?.[0];
  assert.ok(fetchFn, "parallel attendance record loader exists");
  assert.ok(countsFn, "attendance count helper exists");

  const queriedBatches = [];
  let countQueries = 0;
  const ctx = vm.createContext({
    attendanceSessionRecordCountCache: new Map([["sess-cached", 42]]),
    supabaseClient: {
      from: () => ({
        select: () => ({
          in: (_col, ids) => {
            queriedBatches.push(ids);
            const data = ids.map((id) => ({
              attendance_id: id,
              student_id: `stu-${id}`,
              status: "present",
            }));
            return {
              data,
              error: null,
              order: () => ({
                range: async () => ({ data, error: null }),
              }),
            };
          },
        }),
      }),
    },
  });
  vm.runInContext(
    `${fetchFn}\n${countsFn}\nglobalThis.fetchRecords = fetchAttendanceRecordsInParallel;\nglobalThis.ensureCounts = ensureAttendanceStudentCounts;`,
    ctx,
  );

  const sessionIds = Array.from({ length: 60 }, (_, idx) => `s-${idx}`);
  const records = await ctx.fetchRecords(sessionIds, () => false);
  assert.equal(records.length, 60);
  assert.equal(queriedBatches.length, 3);
  assert.deepEqual(
    queriedBatches.map((b) => b.length),
    [25, 25, 10],
  );

  const preQueriedCount = queriedBatches.length;
  const rows = [{ id: "sess-cached" }];
  await ctx.ensureCounts(rows);
  assert.equal(rows[0]._studentCount, 42);
  assert.equal(queriedBatches.length, preQueriedCount + countQueries);
});

test("upgraded attendance workspace markup, quick mark controls, and KPI helper work", async () => {
  const html = await readFile(path.join(projectRoot, "html", "attendance.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "attendance.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "attendance.js"), "utf8");

  assert.match(html, /<body\s+class="attendance-page"/);
  for (const id of [
    "attendanceScopeChip",
    "refreshAttendanceBtn",
    "attKpiTotal",
    "attKpiSubmitted",
    "attKpiDrafts",
    "attKpiStudents",
    "clearAttendanceFiltersBtn",
    "attendanceTableSummary",
    "markAllPresentBtn",
    "markAllAbsentBtn",
    "editMarkAllPresentBtn",
    "editMarkAllAbsentBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/attendance.html`);
  }

  assert.match(css, /body\.attendance-page/);
  assert.match(css, /\.attendances-kpis/);
  assert.match(css, /\.att-class-pill/);
  assert.match(css, /\.att-roster-quick-actions/);

  const summaryFn = source.match(
    /function summarizeAttendanceSessionRows\(list = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(summaryFn, "summarizeAttendanceSessionRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${summaryFn}\nglobalThis.summarize = summarizeAttendanceSessionRows;`,
    ctx,
  );

  assert.deepEqual(
    { ...ctx.summarize([]) },
    {
      total: 0,
      submitted: 0,
      drafted: 0,
      totalStudents: 0,
    },
  );

  assert.deepEqual(
    {
      ...ctx.summarize([
        { status: "submitted", _studentCount: 28 },
        { status: "Submitted", _studentCount: 22 },
        { status: "drafted", _studentCount: 15 },
        { status: "drafted" },
      ]),
    },
    {
      total: 4,
      submitted: 2,
      drafted: 2,
      totalStudents: 65,
    },
  );
});
