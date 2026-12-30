import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("borrower selection includes active same-school profiles except parents", async () => {
  const source = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");
  const functionSource = source.match(
    /function filterBorrowerProfiles\(profiles, searchTerm = ""\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "borrower profile filter exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.filter = filterBorrowerProfiles;`,
    context,
  );

  const profiles = [
    { id: "student-1", full_name: "Student One", role: "student", status: "active", students: { student_id: "ST-001" } },
    { id: "teacher-1", full_name: "Teacher One", email: "teacher@example.test", role: "teacher", status: "active" },
    { id: "parent-1", full_name: "Parent One", role: "parent", status: "active" },
    { id: "inactive-1", full_name: "Inactive User", role: "teacher", status: "inactive" },
  ];

  assert.deepEqual(
    Array.from(context.filter(profiles), (profile) => profile.id),
    ["student-1", "teacher-1"],
  );
  assert.equal(context.filter(profiles, "teacher@example.test").length, 1);
  assert.equal(context.filter(profiles, "ST-001").length, 1);
  assert.equal(context.filter(profiles, "parent").length, 0);
});

test("checkout borrower list is school-scoped and borrowing history stays user-scoped", async () => {
  const library = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");
  const books = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");

  assert.match(library, /\.from\("profiles"\)[\s\S]{0,220}\.eq\("school_id", userProfile\.school_id\)/);
  assert.match(library, /\.select\("id, full_name, email, role, status, students\(student_id\)"\)/);
  assert.match(library, /\.select\(`\*, profiles \( full_name, role, photo_url, students \( student_id \) \)`\)/);
  assert.match(library, /loadTransferredStudentIdentitySnapshots/);
  assert.match(library, /identitySnapshot\?\.student_name_snapshot/);
  assert.match(library, /class="app-person-avatar"/);
  assert.match(books, /\.eq\("borrower_id", user\.id\)/);
});

test("library inventory filters by search text, department, and active status", async () => {
  const source = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "library.html"), "utf8");
  const functionSource = source.match(
    /function matchesLibraryBookFilters\(book, query = "", department = "", status = ""\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "library book filter helper exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.matches = matchesLibraryBookFilters;`,
    context,
  );

  const activeBook = {
    search: "BK-001 The Example Book Writer Arts",
    department: "Arts",
    status: "active",
  };
  assert.equal(context.matches(activeBook, "example", "arts", "active"), true);
  assert.equal(context.matches(activeBook, "missing", "", ""), false);
  assert.equal(context.matches(activeBook, "", "", "inactive"), false);
  assert.equal(context.matches(activeBook, "", "science", ""), false);
  assert.match(html, /id="libraryBookSearch"/);
  assert.match(html, /id="libraryDepartmentFilter"/);
  assert.match(html, /id="libraryStatusFilter"/);
  assert.match(html, /<option value="active">Active<\/option>/);
  assert.match(html, /<option value="inactive">Inactive<\/option>/);
  assert.doesNotMatch(html, /<option>Borrow<\/option>|<option>Return<\/option>/);
});

test("librarian transfer-snapshot policy is restricted to their school's borrowers", async () => {
  const policy = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "library_librarian_transfer_snapshot_access.sql",
    ),
    "utf8",
  );

  assert.match(policy, /on public\.student_enrollments[\s\S]*?for select[\s\S]*?to authenticated/i);
  assert.match(policy, /student_name_snapshot is not null/i);
  assert.match(
    policy,
    /school_id = public\.get_auth_user_school_id\(\)/i,
  );
  assert.match(
    policy,
    /lower\(coalesce\(public\.get_auth_user_role\(\), ''\)\) = 'librarian'/i,
  );
  assert.match(policy, /borrowing\.borrower_id = student_enrollments\.student_id/i);
  assert.match(policy, /borrowing\.school_id = student_enrollments\.school_id/i);
});

test("borrower photo URLs only allow HTTP(S) sources and otherwise use the default avatar", async () => {
  const source = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");
  const functionSource = source.match(
    /function getBorrowerPhotoUrl\(photoUrl\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "borrower photo URL helper exists");

  const context = vm.createContext({
    URL,
    window: {
      location: { href: "https://school.example.test/html/library.html" },
      DEFAULT_PROFILE_AVATAR: "default-avatar.svg",
    },
    console: { warn() {} },
  });
  vm.runInContext(`${functionSource}\nglobalThis.getPhoto = getBorrowerPhotoUrl;`, context);

  assert.equal(context.getPhoto("https://cdn.example.test/avatar.jpg"), "https://cdn.example.test/avatar.jpg");
  assert.equal(context.getPhoto("javascript:alert(1)"), "default-avatar.svg");
  assert.equal(context.getPhoto(null), "default-avatar.svg");
});

test("book catalog availability is derived from total copies minus active borrowings", async () => {
  const source = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");
  const functionSource = source.match(
    /function getAvailableBookCopies\(book, activeBorrowings\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "book availability calculator exists");

  const context = vm.createContext({});
  vm.runInContext(`${functionSource}\nglobalThis.getAvailable = getAvailableBookCopies;`, context);

  const book = { id: "book-1", total_copies: 3, available_copies: 2 };
  const borrowings = [
    { book_id: "book-1" },
    { book_id: "book-1" },
    { book_id: "book-1" },
    { book_id: "book-2" },
  ];
  assert.equal(context.getAvailable(book, borrowings), 0);
  assert.equal(context.getAvailable({ ...book, total_copies: 5 }, borrowings), 2);
  assert.equal(context.getAvailable({ ...book, total_copies: 1 }, borrowings), 0);
});

test("user book history loads book description and borrower profile details", async () => {
  const source = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");
  assert.match(source, /\.from\("profiles"\)[\s\S]{0,200}photo_url, role, students\(student_id\), teachers\(staff_id\)/);
  assert.match(source, /\.select\(`\*, books \( title, book_code, description \)`\)/);
  assert.match(source, /book\.description/);
  assert.match(source, /profile\.role/);
  assert.match(source, /function getBorrowerIdentity\(profile, student = null\)/);
  assert.match(source, /role === "student" && student\?\.student_id/);
  assert.match(source, /role === "teacher" && teacher\?\.staff_id/);
  assert.doesNotMatch(source, /Profile ID/);
  assert.match(source, /class="app-person-avatar"/);
  assert.match(source, /\.eq\("borrower_id", user\.id\)/);
});

test("borrower history identifies students and teachers with their school IDs only", async () => {
  const source = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");
  const functionSource = source.match(
    /function getBorrowerIdentity\(profile, student = null\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "role-specific borrower identity helper exists");

  const context = vm.createContext({});
  vm.runInContext(`${functionSource}\nglobalThis.getIdentity = getBorrowerIdentity;`, context);

  assert.deepEqual(
    JSON.parse(JSON.stringify(context.getIdentity(
      { role: "student" },
      { student_id: "ST-102" },
    ))),
    { label: "Student ID", value: "ST-102" },
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.getIdentity(
      { role: "teacher", teachers: { staff_id: "T-014" } },
    ))),
    { label: "Staff ID", value: "T-014" },
  );
  assert.equal(context.getIdentity({ role: "admin", id: "raw-profile-uuid" }), null);
});

test("user profile photos only accept HTTP(S) URLs or the trusted default avatar", async () => {
  const source = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");
  const functionSource = source.match(
    /function getSafeProfilePhotoUrl\(photoUrl\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "safe profile photo helper exists");

  const context = vm.createContext({
    URL,
    window: {
      location: { href: "https://school.example.test/html/books.html" },
      DEFAULT_PROFILE_AVATAR: "data:image/svg+xml,default",
    },
    console: { warn() {} },
  });
  vm.runInContext(
    `${functionSource}\nglobalThis.getPhoto = getSafeProfilePhotoUrl;`,
    context,
  );

  assert.equal(context.getPhoto("https://cdn.example.test/avatar.jpg"), "https://cdn.example.test/avatar.jpg");
  assert.equal(context.getPhoto("javascript:alert(1)"), "data:image/svg+xml,default");
  assert.equal(context.getPhoto(context.window.DEFAULT_PROFILE_AVATAR), "data:image/svg+xml,default");
});

test("library borrow and return helpers build and dispatch library notifications safely", async () => {
  const source = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");
  const resolveTitleFn = source.match(
    /^function resolveLibraryBookTitle\(bookId\) \{[\s\S]*?^\}\r?$/m,
  )?.[0];
  const resolveSchoolFn = source.match(
    /^async function resolveLibraryNotificationSchoolId\(preferredSchoolId = null\) \{[\s\S]*?^\}\r?$/m,
  )?.[0];
  const buildContentFn = source.match(
    /^function buildLibraryNotificationContent\([\s\S]*?^\}\r?$/m,
  )?.[0];
  const notifyFn = source.match(
    /^async function notifyLibraryBorrowAction\([\s\S]*?^\}\r?$/m,
  )?.[0];

  assert.ok(resolveTitleFn, "resolveLibraryBookTitle helper exists");
  assert.ok(resolveSchoolFn, "resolveLibraryNotificationSchoolId helper exists");
  assert.ok(buildContentFn, "buildLibraryNotificationContent helper exists");
  assert.ok(notifyFn, "notifyLibraryBorrowAction helper exists");

  const sentCalls = [];
  const context = vm.createContext({
    loadedLibraryBooks: [{ id: "book-1", title: "Clean Architecture" }],
    document: {
      getElementById(id) {
        if (id === "viewBookTitle") return { textContent: "Fallback View Title" };
        return null;
      },
    },
    window: {
      currentSchoolId: "school-fallback",
      async sendNotification(schoolId, userId, title, message, type) {
        sentCalls.push({ schoolId, userId, title, message, type });
        if (userId === "failing-user") return { success: false, error: new Error("RLS") };
        return { success: true };
      },
    },
    console: { warn() {} },
  });

  vm.runInContext(
    `${resolveTitleFn}\n${resolveSchoolFn}\n${buildContentFn}\n${notifyFn}\nglobalThis.notifyLibrary = notifyLibraryBorrowAction;`,
    context,
  );

  await context.notifyLibrary({
    schoolId: "school-1",
    borrowerId: "student-1",
    bookId: "book-1",
    action: "borrow",
    dueDate: "2026-12-24",
  });
  await context.notifyLibrary({
    schoolId: null,
    borrowerId: "teacher-1",
    bookId: "book-2",
    action: "return",
    returnDate: "2026-12-13",
  });
  await assert.doesNotReject(() =>
    context.notifyLibrary({
      schoolId: "school-1",
      borrowerId: "failing-user",
      bookId: "book-1",
      action: "return",
      returnDate: "2026-12-13",
    }),
  );

  assert.deepEqual(JSON.parse(JSON.stringify(sentCalls.slice(0, 2))), [
    {
      schoolId: "school-1",
      userId: "student-1",
      title: "Book Borrowed",
      message: 'The book "Clean Architecture" has been checked out to you. Due date: 2026-12-24.',
      type: "library",
    },
    {
      schoolId: "school-fallback",
      userId: "teacher-1",
      title: "Book Returned",
      message: 'The book "Fallback View Title" has been marked as returned on 2026-12-13.',
      type: "library",
    },
  ]);

  assert.match(
    source,
    /async function handleSaveBorrow\(\)[\s\S]*?action:\s*"borrow"[\s\S]*?dueDate/,
  );
  assert.match(
    source,
    /async function openReturnModal\(bookId\)[\s\S]*?\.from\("book_borrowings"\)[\s\S]*?school_id/,
  );
  assert.match(
    source,
    /returnForm\.addEventListener\("submit"[\s\S]*?action:\s*"return"[\s\S]*?returnDate:\s*todayStr/,
  );
});

test("books catalog filter matches search query, category, and availability", async () => {
  const source = await readFile(path.join(projectRoot, "js", "books.js"), "utf8");
  const functionSource = source.match(
    /function filterCatalogBooks\(query, filters = \{\}\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "catalog filter helper exists");

  const sampleBooks = [
    {
      id: "book-1",
      title: "Clean Code",
      author: "Robert Martin",
      book_code: "CS-101",
      available_copies: 3,
      departments: { name: "Computer Science" },
    },
    {
      id: "book-2",
      title: "World History",
      author: "Howard Zinn",
      book_code: "HIS-202",
      available_copies: 0,
      departments: { name: "History" },
    },
    {
      id: "book-3",
      title: "Algorithms Unlocked",
      author: "Thomas Cormen",
      book_code: "CS-102",
      available_copies: 0,
      departments: { name: "Computer Science" },
    },
  ];

  const context = vm.createContext({ allCatalogBooks: sampleBooks });
  vm.runInContext(
    `${functionSource}\nglobalThis.filterCatalogBooks = filterCatalogBooks;`,
    context,
  );

  assert.deepEqual(
    Array.from(context.filterCatalogBooks("CS-101", {}), (b) => b.id),
    ["book-1"],
  );
  assert.deepEqual(
    Array.from(context.filterCatalogBooks("clean", {}), (b) => b.id),
    ["book-1"],
  );
  assert.deepEqual(
    Array.from(
      context.filterCatalogBooks("", { category: "Computer Science" }),
      (b) => b.id,
    ),
    ["book-1", "book-3"],
  );
  assert.deepEqual(
    Array.from(
      context.filterCatalogBooks("", { availability: "available" }),
      (b) => b.id,
    ),
    ["book-1"],
  );
  assert.deepEqual(
    Array.from(
      context.filterCatalogBooks("", { availability: "unavailable" }),
      (b) => b.id,
    ),
    ["book-2", "book-3"],
  );
  assert.deepEqual(
    Array.from(
      context.filterCatalogBooks("", {
        category: "Computer Science",
        availability: "unavailable",
      }),
      (b) => b.id,
    ),
    ["book-3"],
  );
});

test("upgraded library workspace markup, valid upload icons, and KPI helper work", async () => {
  const html = await readFile(path.join(projectRoot, "html", "library.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "library.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "library.js"), "utf8");

  assert.match(html, /<body\s+class="library-page"/);
  assert.doesNotMatch(html, /<\/i(?:Add|Change)/);
  for (const id of [
    "libraryScopeChip",
    "refreshLibraryBtn",
    "libKpiTitles",
    "libKpiActive",
    "libKpiAvailable",
    "libKpiBorrowed",
    "clearLibraryFiltersBtn",
    "libraryTableSummary",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/library.html`);
  }

  assert.match(css, /body\.library-page/);
  assert.match(css, /\.library-kpis/);
  assert.match(css, /\.library-dept-pill/);
  assert.match(css, /\.library-code-pill/);

  assert.match(source, /library-dept-pill/);
  assert.match(source, /lib-avail-badge/);

  const summaryFn = source.match(
    /function summarizeLibraryRows\(rows = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(summaryFn, "summarizeLibraryRows helper exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${summaryFn}\nglobalThis.summarize = summarizeLibraryRows;`,
    context,
  );

  assert.deepEqual(
    { ...context.summarize([]) },
    {
      titles: 0,
      activeTitles: 0,
      totalCopies: 0,
      availableCopies: 0,
      borrowedCopies: 0,
    },
  );

  assert.deepEqual(
    {
      ...context.summarize([
        { dataset: { status: "active", totalCopies: "5", availableCopies: "3", borrowedCopies: "2" } },
        { dataset: { status: "inactive", totalCopies: "2", availableCopies: "2", borrowedCopies: "0" } },
        { status: "Active", total_copies: 4, available_copies: 1 },
      ]),
    },
    {
      titles: 3,
      activeTitles: 2,
      totalCopies: 11,
      availableCopies: 6,
      borrowedCopies: 5,
    },
  );
});
