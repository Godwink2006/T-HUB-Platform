import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frontDeskSource = await readFile(path.join(projectRoot, "js", "front-desk.js"), "utf8");

function loadFrontDeskHelpers() {
  const ctx = {
    globalThis: {},
    Intl,
    Date,
    Map,
    Set,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${frontDeskSource}
    globalThis.__fdHelpers = {
      FRONT_DESK_PAGE_SIZE,
      filterFrontDeskVisits,
      formatFrontDeskStudentLabel,
      getFrontDeskDateBounds,
      buildFrontDeskSearchOrClause,
      computeFrontDeskPaginationState,
      summarizeFrontDeskVisits,
      validateFrontDeskDraft,
      buildFrontDeskInsertPayload,
      frontDeskErrorMessage,
    };`,
    ctx,
  );
  return ctx.globalThis.__fdHelpers;
}

const {
  FRONT_DESK_PAGE_SIZE,
  filterFrontDeskVisits,
  formatFrontDeskStudentLabel,
  getFrontDeskDateBounds,
  buildFrontDeskSearchOrClause,
  computeFrontDeskPaginationState,
  summarizeFrontDeskVisits,
  validateFrontDeskDraft,
  buildFrontDeskInsertPayload,
  frontDeskErrorMessage,
} = loadFrontDeskHelpers();

test("validateFrontDeskDraft enforces required visitor name, purpose, and length limits", () => {
  assert.equal(validateFrontDeskDraft({ visitorName: "   ", visitPurpose: "Pickup" }).valid, false);
  assert.equal(validateFrontDeskDraft({ visitorName: "Mary Doe", visitPurpose: "" }).valid, false);
  assert.equal(
    validateFrontDeskDraft({
      visitorName: "Mary Doe",
      visitPurpose: "Meet teacher",
      visitorPhone: "0".repeat(41),
    }).valid,
    false,
  );
  assert.equal(
    validateFrontDeskDraft({
      visitorName: "Mary Doe",
      visitPurpose: "a".repeat(501),
    }).valid,
    false,
  );

  const ok = validateFrontDeskDraft({
    visitorName: "  Mary Doe  ",
    visitorPhone: " 0770123456 ",
    visitPurpose: " Fee inquiry ",
    department: " Finance ",
    hostProfileId: "host-1",
    studentId: "",
    notes: " Left ID badge #4 ",
  });
  assert.equal(ok.valid, true);
  assert.deepEqual({ ...ok.values }, {
    visitorName: "Mary Doe",
    visitorPhone: "0770123456",
    visitPurpose: "Fee inquiry",
    hostProfileId: "host-1",
    department: "Finance",
    studentId: null,
    notes: "Left ID badge #4",
  });
});

test("buildFrontDeskInsertPayload enforces checked_in initial state and clears checked_out_at", () => {
  const payload = buildFrontDeskInsertPayload(
    {
      visitorName: "John Kollie",
      visitorPhone: null,
      visitPurpose: "Admissions inquiry",
      hostProfileId: null,
      department: "Front Office",
      studentId: "stu-1",
      notes: null,
    },
    "school-1",
    "user-1",
  );
  assert.equal(payload.school_id, "school-1");
  assert.equal(payload.created_by, "user-1");
  assert.equal(payload.status, "checked_in");
  assert.equal(payload.checked_out_at, null);
  assert.equal(payload.student_id, "stu-1");
});

test("filterFrontDeskVisits and summarizeFrontDeskVisits filter by status, date window, and host/student text", () => {
  const now = new Date("2026-12-29T12:00:00");
  const visits = [
    {
      id: "v1",
      visitor_name: "Sarah Cooper",
      visitor_phone: "0771112222",
      visit_purpose: "Parent inquiry",
      department: "Academics",
      host_profile_id: "h1",
      student_id: "s1",
      status: "checked_in",
      checked_in_at: "2026-12-29T09:15:00",
      checked_out_at: null,
      notes: "Badge #1",
    },
    {
      id: "v2",
      visitor_name: "Peter Flomo",
      visitor_phone: "0885556666",
      visit_purpose: "Fee payment check",
      department: "Finance",
      host_profile_id: "h2",
      student_id: null,
      status: "checked_out",
      checked_in_at: "2026-12-29T08:00:00",
      checked_out_at: "2026-12-29T08:40:00",
      notes: "",
    },
    {
      id: "v3",
      visitor_name: "Old Visitor",
      visitor_phone: "",
      visit_purpose: "Delivery",
      department: "Front Office",
      host_profile_id: null,
      student_id: null,
      status: "checked_out",
      checked_in_at: "2026-11-10T10:00:00",
      checked_out_at: "2026-11-10T10:25:00",
      notes: "",
    },
  ];
  const lookups = {
    hostById: new Map([
      ["h1", { full_name: "Grace Teacher" }],
      ["h2", { full_name: "Samuel Accountant" }],
    ]),
    studentById: new Map([
      ["s1", { full_name: "David Student", student_code: "ST-2606" }],
    ]),
  };

  assert.equal(
    formatFrontDeskStudentLabel({ full_name: "David Student", student_code: "ST-2606" }),
    "David Student (ST-2606)",
  );
  assert.equal(formatFrontDeskStudentLabel({ full_name: "David Student" }), "David Student");
  assert.equal(formatFrontDeskStudentLabel(null), "");

  const todayAll = filterFrontDeskVisits(
    visits,
    { status: "all", dateRange: "today", search: "" },
    lookups,
    now,
  );
  assert.deepEqual(
    todayAll.map((v) => v.id),
    ["v1", "v2"],
  );

  const byStudent = filterFrontDeskVisits(
    visits,
    { status: "checked_in", dateRange: "today", search: "david" },
    lookups,
    now,
  );
  assert.deepEqual(
    byStudent.map((v) => v.id),
    ["v1"],
  );

  const byStudentId = filterFrontDeskVisits(
    visits,
    { status: "checked_in", dateRange: "today", search: "st-2606" },
    lookups,
    now,
  );
  assert.deepEqual(
    byStudentId.map((v) => v.id),
    ["v1"],
  );

  const bySpecificDate = filterFrontDeskVisits(
    visits,
    { status: "all", dateRange: "custom", specificDate: "2026-11-10", search: "" },
    lookups,
    now,
  );
  assert.deepEqual(
    bySpecificDate.map((v) => v.id),
    ["v3"],
  );

  const summary = summarizeFrontDeskVisits(visits, byStudent, now);
  assert.deepEqual({ ...summary }, {
    checkedInNow: 1,
    arrivalsToday: 2,
    checkedOutToday: 1,
    matchingCount: 1,
  });
});

test("frontDeskErrorMessage surfaces friendly diagnostics for missing table, RLS, and inactive school", () => {
  assert.match(
    frontDeskErrorMessage({ code: "42P01", message: 'relation "front_desk_visits" does not exist' }),
    /SQL migration/i,
  );
  assert.match(
    frontDeskErrorMessage({ code: "42501", message: "permission denied" }, "load"),
    /administrators and receptionists/i,
  );
  assert.match(
    frontDeskErrorMessage({ message: "This school is inactive" }, "check in"),
    /inactive/i,
  );
});

test("front-desk table pagination defaults to 30 rows and builds safe DB bounds/search filters", () => {
  assert.equal(FRONT_DESK_PAGE_SIZE, 30);

  const page1 = computeFrontDeskPaginationState(0, 65);
  assert.deepEqual({ ...page1 }, {
    page: 0,
    pageSize: 30,
    pageCount: 3,
    totalCount: 65,
    firstRow: 1,
    lastRow: 30,
    hasPrevious: false,
    hasNext: true,
  });

  const page3 = computeFrontDeskPaginationState(5, 65);
  assert.deepEqual({ ...page3 }, {
    page: 2,
    pageSize: 30,
    pageCount: 3,
    totalCount: 65,
    firstRow: 61,
    lastRow: 65,
    hasPrevious: true,
    hasNext: false,
  });

  const empty = computeFrontDeskPaginationState(0, 0);
  assert.equal(empty.firstRow, 0);
  assert.equal(empty.hasNext, false);
  assert.equal(empty.hasPrevious, false);

  const specificBounds = getFrontDeskDateBounds("custom", "2026-12-20");
  assert.ok(specificBounds.startIso && specificBounds.endIso);
  assert.ok(new Date(specificBounds.endIso) > new Date(specificBounds.startIso));

  const allBounds = getFrontDeskDateBounds("all", "");
  assert.deepEqual({ ...allBounds }, { startIso: null, endIso: null });

  const lookupMapArgs = {
    hostById: new Map([["11111111-1111-4111-8111-111111111111", { full_name: "Grace" }]]),
    studentById: new Map([
      [
        "22222222-2222-4222-8222-222222222222",
        { full_name: "David Student", student_code: "ST-2606" },
      ],
    ]),
  };
  const orClause = buildFrontDeskSearchOrClause("ST-2606", lookupMapArgs);
  assert.match(orClause, /visitor_name\.ilike\.%ST-2606%/);
  assert.match(orClause, /student_id\.in\.\(22222222-2222-4222-8222-222222222222\)/);
  assert.doesNotMatch(orClause, /host_profile_id\.in/);

  const sanitizedClause = buildFrontDeskSearchOrClause("Mary,(test)*", lookupMapArgs);
  assert.match(sanitizedClause, /visitor_name\.ilike\.%Mary test%/);
});
