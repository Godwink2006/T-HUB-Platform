import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("notifications page subscribes to Supabase Realtime and refreshes safely on changes", async () => {
  const source = await readFile(path.join(projectRoot, "js", "notifications.js"), "utf8");

  const docListeners = new Map();
  const winListeners = new Map();
  const changeHandlers = [];
  let statusHandler = null;
  const removedChannels = [];
  let fetchCount = 0;

  let currentRows = [
    {
      id: "notif-1",
      user_id: "user-123",
      title: "Welcome",
      message: "Initial notification",
      created_at: "2026-12-13T10:00:00Z",
      is_read: false,
    },
  ];

  const listEl = { innerHTML: "" };
  const markAllReadBtn = {
    disabled: false,
    style: {},
    addEventListener() {},
  };
  const tabs = [
    {
      dataset: { filter: "all" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
    {
      dataset: { filter: "unread" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
    {
      dataset: { filter: "read" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
  ];

  const channelObj = {
    topic: "realtime:notifications-page:user-123",
    on(kind, spec, cb) {
      assert.equal(kind, "postgres_changes");
      changeHandlers.push({ spec, cb });
      return this;
    },
    subscribe(cb) {
      statusHandler = cb;
      return this;
    },
  };

  const consoleErrors = [];
  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    Intl,
    console: {
      log() {},
      warn() {},
      error(...args) {
        consoleErrors.push(args.map(String).join(" "));
      },
    },
    escapeHTML(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    },
    document: {
      addEventListener(type, cb) {
        docListeners.set(type, cb);
      },
      getElementById(id) {
        if (id === "fullNotificationList") return listEl;
        if (id === "markAllReadBtn") return markAllReadBtn;
        return {
          disabled: false,
          textContent: "",
          innerHTML: "",
          style: {},
          classList: { toggle() {}, add() {}, remove() {} },
          addEventListener() {},
        };
      },
      querySelectorAll(selector) {
        if (selector === ".notif-tab") return tabs;
        return [];
      },
      createElement() {
        return {
          className: "",
          textContent: "",
          innerHTML: "",
          dataset: {},
          classList: { toggle() {}, add() {}, remove() {} },
          appendChild() {},
          addEventListener() {},
          querySelector() { return null; },
          querySelectorAll() { return []; },
        };
      },
    },
    window: {
      escapeHTML(val) {
        return String(val ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      },
      addEventListener(type, cb) {
        winListeners.set(type, cb);
      },
      supabaseClient: {
        auth: {
          async getSession() {
            return { data: { session: { user: { id: "user-123" } } } };
          },
        },
        getChannels() {
          return [];
        },
        removeChannel(ch) {
          removedChannels.push(ch);
          return Promise.resolve("ok");
        },
        channel(name) {
          assert.equal(name, "notifications-page:user-123");
          return channelObj;
        },
        from(table) {
          assert.equal(table, "notifications");
          const chain = {
            select() {
              return this;
            },
            eq(col, val) {
              assert.equal(col, "user_id");
              assert.equal(val, "user-123");
              return this;
            },
            order() {
              fetchCount += 1;
              return Promise.resolve({ data: currentRows, error: null });
            },
          };
          return chain;
        },
      },
      location: { href: "" },
    },
  });

  vm.runInContext(source, context);
  const readyHandler = docListeners.get("DOMContentLoaded");
  assert.ok(readyHandler, "DOMContentLoaded handler should be registered");
  await readyHandler();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(consoleErrors, []);
  assert.equal(fetchCount, 1);
  assert.match(listEl.innerHTML, /Initial notification/);

  assert.deepEqual(
    changeHandlers.map((h) => ({ event: h.spec.event, table: h.spec.table, filter: h.spec.filter })),
    [
      { event: "INSERT", table: "notifications", filter: "user_id=eq.user-123" },
      { event: "UPDATE", table: "notifications", filter: "user_id=eq.user-123" },
      { event: "DELETE", table: "notifications", filter: undefined },
    ],
  );

  currentRows = [
    {
      id: "notif-2",
      user_id: "user-123",
      title: "Book Borrowed",
      message: 'The book "<Clean Code>" has been checked out to you.',
      created_at: "2026-12-13T10:05:00Z",
      is_read: false,
    },
    ...currentRows,
  ];
  changeHandlers[0].cb({ new: currentRows[0] });
  await new Promise((resolve) => setTimeout(resolve, 180));

  assert.equal(fetchCount, 2);
  assert.match(listEl.innerHTML, /Book Borrowed/);
  assert.match(listEl.innerHTML, /&lt;Clean Code&gt;/);

  currentRows = [currentRows[1]];
  changeHandlers[2].cb({ old: { id: "notif-2" } });
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(fetchCount, 3);
  assert.doesNotMatch(listEl.innerHTML, /Book Borrowed/);

  assert.ok(typeof statusHandler === "function");
  const pagehideHandler = winListeners.get("pagehide");
  assert.ok(pagehideHandler, "pagehide cleanup should be registered");
  pagehideHandler();
  assert.equal(removedChannels.length, 1);
});

test("push notification edge function supports library notifications without sign-in/view prompts for parents", async () => {
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );
  const settings = await readFile(path.join(projectRoot, "js", "settings.js"), "utf8");

  assert.match(pushFn, /library:\s*\{\s*category:\s*"library",\s*parentTitle:\s*"Library Update"\s*\}/);
  assert.match(pushFn, /book:\s*\{\s*category:\s*"library",\s*parentTitle:\s*"Library Update"\s*\}/);
  assert.match(pushFn, /url:\s*"\/html\/notifications\.html"/);
  assert.match(settings, /Grades, attendance, library, and other updates/);

  const helperTs = pushFn.match(
    /function buildParentLibraryBody\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(helperTs, "buildParentLibraryBody helper exists");
  const helperJs = helperTs.replace(
    "function buildParentLibraryBody(studentName: string, message?: string): string {",
    "function buildParentLibraryBody(studentName, message) {",
  );

  const context = vm.createContext({});
  vm.runInContext(
    `${helperJs}\nglobalThis.buildParentLibraryBody = buildParentLibraryBody;`,
    context,
  );

  const borrowed = context.buildParentLibraryBody(
    "Alice",
    'The book "Clean Code" has been checked out to you. Due date: 2026-12-24.',
  );
  assert.equal(
    borrowed,
    'The book "Clean Code" was checked out to Alice. Due date: 2026-12-24.',
  );
  assert.doesNotMatch(borrowed, /sign in|view it|to you/i);

  const returned = context.buildParentLibraryBody(
    "Alice",
    'The book "Clean Code" has been marked as returned on 2026-12-13.',
  );
  assert.equal(
    returned,
    'The book "Clean Code" borrowed by Alice was marked as returned on 2026-12-13.',
  );
  assert.doesNotMatch(returned, /sign in|view it/i);

  const emptyFallback = context.buildParentLibraryBody("Alice", "");
  assert.equal(emptyFallback, "There is a new library update for Alice.");
  assert.doesNotMatch(emptyFallback, /sign in|view it/i);

  const customMessage = context.buildParentLibraryBody(
    "Alice",
    'Overdue reminder for "Clean Code". Sign in to T-HUB to view it.',
  );
  assert.equal(customMessage, 'Alice: Overdue reminder for "Clean Code".');
  assert.doesNotMatch(customMessage, /sign in|view it/i);
});
