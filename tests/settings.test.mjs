import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("settings page exposes fast category tabs, cards, modal, and omits KPI cards, module counts, search, and school queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "settings.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "settings.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "settings.js"), "utf8");

  assert.match(html, /<body\s+class="settings-page"/);
  assert.match(html, /<div\s+class="settings-container"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "menuToggle",
    "sidebarOverlay",
    "settingsRoleChip",
    "settingsUserGuideBtn",
    "refreshSettingsBtn",
    "settingsCategoryTabs",
    "settingsSkeleton",
    "settingsContainer",
    "clearDataDialog",
    "cancelClearDataBtn",
    "confirmClearDataBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/settings.html`);
  }

  for (const removedId of [
    "settingsCardCountChip",
    "setKpiTools",
    "setKpiRole",
    "setKpiPushCard",
    "setKpiPush",
    "setKpiSchool",
    "settingsSearchInput",
    "settingsCountPill",
    "settingsEmptyState",
    "clearSettingsFilterBtn",
  ]) {
    assert.ok(!html.includes(`id="${removedId}"`), `Unexpected #${removedId} in html/settings.html`);
  }
  assert.doesNotMatch(html, /class="settings-kpis"/);

  for (const category of ["all", "academic", "school", "compliance", "device"]) {
    assert.ok(
      html.includes(`data-settings-category="${category}"`),
      `Missing data-settings-category="${category}" tab`,
    );
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/settings.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/settings.html");

  assert.match(css, /body\.settings-page/);
  assert.doesNotMatch(css, /\.settings-kpis/);
  assert.match(css, /\.set-controls-bar/);
  assert.match(css, /\.set-tab-btn\.is-active/);
  assert.match(css, /\.set-card-icon/);
  assert.match(css, /\.set-tone--rose/);
  assert.match(css, /\.clear-data-modal/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(source, /\.from\("schools"\)/);
  assert.match(source, /window\.getAuthContext/);

  assert.match(source, /isAdmin[\s\S]*id="nav-semesters"[\s\S]*data-nav="semester\.html"/);
  assert.match(source, /isAdmin[\s\S]*id="nav-subscription"[\s\S]*data-nav="subscription\.html"/);
  assert.match(source, /isAdmin \|\| isAccountant[\s\S]*data-nav="structures\.html"/);
  assert.match(source, /id="nav-user-guide"[\s\S]*data-nav="user-guide\.html"/);
  assert.match(source, /id="nav-legal-privacy"[\s\S]*data-nav="legal\.html\?from=settings"/);
  assert.match(source, /id="enablePushNotificationsBtn"/);
  assert.match(source, /id="clearBrowserDataBtn"/);
  assert.match(source, /window\.bindPageRefreshButton(?:\?\.)?\("refreshSettingsBtn",\s*initSettingsPage\)/);
});

test("matchesSettingCardFilter filters cards by category and search keywords", async () => {
  const source = await readFile(path.join(projectRoot, "js", "settings.js"), "utf8");
  const filterFn = source.match(
    /function matchesSettingCardFilter\(card = \{\}, query = "", category = "all"\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(filterFn, "matchesSettingCardFilter helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(`${filterFn}\nglobalThis.matches = matchesSettingCardFilter;`, ctx);

  const semesterCard = {
    category: "academic",
    categoryLabel: "Academic",
    title: "Semester",
    description: "Create and manage Semesters.",
    actionLabel: "Manage Semesters",
    keywords: "semester term calendar schedule dates",
  };
  const pushCard = {
    category: "device",
    categoryLabel: "Alerts",
    title: "Push Notifications",
    description: "Choose whether T-HUB notifications are enabled on this device.",
    actionLabel: "Enable on This Device",
    keywords: "push notifications alerts browser subscription grades attendance library",
  };

  assert.equal(ctx.matches(semesterCard, "", "all"), true);
  assert.equal(ctx.matches(semesterCard, "", "academic"), true);
  assert.equal(ctx.matches(semesterCard, "", "device"), false);
  assert.equal(ctx.matches(semesterCard, "calendar", "all"), true);
  assert.equal(ctx.matches(semesterCard, "grades", "all"), false);
  assert.equal(ctx.matches(pushCard, "attendance", "device"), true);
  assert.equal(ctx.matches(pushCard, "ATTENDANCE", "all"), true);
});

test("summarizeSettingsCards and role label helpers summarize visible tools accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "settings.js"), "utf8");
  const roleLabelFn = source.match(
    /function normalizeSettingsRoleLabel\(role\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const scopeDescFn = source.match(
    /function normalizeSettingsScopeDescription\(role\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  const summaryFn = source.match(
    /function summarizeSettingsCards\(cards = \[\], role = "staff"\) \{[\s\S]*?\r?\n\}/,
  )?.[0];

  assert.ok(roleLabelFn && scopeDescFn && summaryFn, "Summary helpers exist in js/settings.js");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${roleLabelFn}\n${scopeDescFn}\n${summaryFn}\nglobalThis.summarize = summarizeSettingsCards;`,
    ctx,
  );

  const sampleCards = [
    { category: "academic" },
    { category: "academic" },
    { category: "school" },
    { category: "compliance" },
    { category: "device" },
    { category: "device" },
  ];

  const adminSummary = ctx.summarize(sampleCards, "admin");
  assert.equal(adminSummary.total, 6);
  assert.equal(adminSummary.byCategory.academic, 2);
  assert.equal(adminSummary.byCategory.school, 1);
  assert.equal(adminSummary.byCategory.compliance, 1);
  assert.equal(adminSummary.byCategory.device, 2);
  assert.equal(adminSummary.roleLabel, "Administrator");
  assert.match(adminSummary.scopeSummary, /Full school setup/);

  const accountantSummary = ctx.summarize([{ category: "school" }, { category: "device" }], "accountant");
  assert.equal(accountantSummary.roleLabel, "Accountant");
  assert.match(accountantSummary.scopeSummary, /Fee structures/);
});

test("logout paths disable push notifications before signing out and clean up subscriptions", async () => {
  const [settingsHtml, settingsJs, utilsJs, loginJs] = await Promise.all([
    readFile(path.join(projectRoot, "html", "settings.html"), "utf8"),
    readFile(path.join(projectRoot, "js", "settings.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "utils.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "login.js"), "utf8"),
  ]);

  assert.match(settingsHtml, /Push notifications on this device will be turned off/i);
  assert.match(settingsHtml, /before logging out (?:on|of) a shared device/i);
  assert.match(settingsJs, /Turn off push notifications before logging out/i);

  const clearIdx = settingsJs.indexOf("async function clearCurrentBrowserData()");
  const disableInClearIdx = settingsJs.indexOf("disablePushNotificationsForCurrentUser", clearIdx);
  const signOutInClearIdx = settingsJs.indexOf("auth.signOut", clearIdx);
  assert.ok(clearIdx !== -1 && disableInClearIdx !== -1 && signOutInClearIdx !== -1);
  assert.ok(
    disableInClearIdx < signOutInClearIdx,
    "clearCurrentBrowserData must disable push subscriptions before auth.signOut()",
  );

  assert.match(
    loginJs,
    /isAccountExplicitlyInactive\?\.\(profile\.status\)[\s\S]{0,160}disablePushNotificationsForCurrentUser[\s\S]{0,160}signOut\(\)/,
  );

  const raceFnMatch = utilsJs.match(/function racePushCleanupTimeout\(task, ms = 3500\) \{[\s\S]*?\r?\n\}/);
  const disableFnMatch = utilsJs.match(
    /window\.disablePushNotificationsForCurrentUser = async function \([\s\S]*?\r?\n\};/,
  );
  const forceLogoutMatch = utilsJs.match(/window\.forceLogout = async function \(\) \{[\s\S]*?\r?\n\};/);
  assert.ok(raceFnMatch && disableFnMatch && forceLogoutMatch, "Push cleanup helpers exist in js/utils.js");

  const callOrder = [];
  let deleteArgs = null;
  let unsubscribeCount = 0;

  const mockClient = {
    auth: {
      async getSession() {
        return { data: { session: { user: { id: "user-123" } } } };
      },
      async signOut() {
        callOrder.push("signOut");
        return { error: null };
      },
    },
    from(table) {
      assert.equal(table, "push_subscriptions");
      return {
        delete() {
          return {
            eq(col, val) {
              assert.equal(col, "user_id");
              assert.equal(val, "user-123");
              return {
                async in(inCol, vals) {
                  callOrder.push("deletePushRows");
                  deleteArgs = { inCol, vals };
                  return { error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const sandbox = {
    window: {
      supabaseClient: mockClient,
      clearAuthContext() {
        callOrder.push("clearAuthContext");
      },
      location: {
        pathname: "/html/settings.html",
        replace(url) {
          callOrder.push(`replace:${url}`);
        },
      },
    },
    navigator: {
      serviceWorker: {
        async getRegistrations() {
          return [
            {
              pushManager: {
                async getSubscription() {
                  return {
                    endpoint: "https://push.example.test/sub-1",
                    async unsubscribe() {
                      callOrder.push("unsubscribe");
                      unsubscribeCount += 1;
                      return true;
                    },
                  };
                },
              },
            },
          ];
        },
      },
    },
    isLoginPage: () => false,
    console: { warn() {} },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
  };

  vm.createContext(sandbox);
  vm.runInContext(
    `${raceFnMatch[0]}\n${disableFnMatch[0]}\n${forceLogoutMatch[0]}`,
    sandbox,
  );

  await sandbox.window.forceLogout();

  assert.equal(deleteArgs?.inCol, "endpoint");
  assert.deepEqual(Array.from(deleteArgs?.vals || []), ["https://push.example.test/sub-1"]);
  assert.equal(unsubscribeCount, 1);
  assert.deepEqual(callOrder, [
    "deletePushRows",
    "unsubscribe",
    "clearAuthContext",
    "signOut",
    "replace:/index.html",
  ]);

  // Verify database cleanup failures still unsubscribe locally and allow forceLogout to finish
  const failOrder = [];
  sandbox.window.clearAuthContext = () => failOrder.push("clearAuthContext");
  sandbox.window.location.replace = (url) => failOrder.push(`replace:${url}`);
  sandbox.window.supabaseClient = {
    auth: {
      async getUser() {
        return { data: { user: { id: "user-999" } } };
      },
      async signOut() {
        failOrder.push("signOut");
        return { error: null };
      },
    },
    from() {
      return {
        delete() {
          return {
            eq() {
              return {
                async in() {
                  failOrder.push("deleteAttempted");
                  return { error: new Error("RLS or network failure") };
                },
              };
            },
          };
        },
      };
    },
  };
  sandbox.navigator.serviceWorker = {
    async getRegistrations() {
      return [];
    },
    async getRegistration(scope) {
      assert.equal(scope, "/service-worker.js");
      return {
        pushManager: {
          async getSubscription() {
            return {
              endpoint: "https://push.example.test/sub-fallback",
              async unsubscribe() {
                failOrder.push("unsubscribe");
                return true;
              },
            };
          },
        },
      };
    },
  };

  await sandbox.window.forceLogout();
  assert.deepEqual(failOrder, [
    "deleteAttempted",
    "unsubscribe",
    "clearAuthContext",
    "signOut",
    "replace:/index.html",
  ]);

  // Verify settings.js clearCurrentBrowserData runs disablePushNotificationsForCurrentUser before signOut and unregister
  const clearFnMatch = settingsJs.match(/async function clearCurrentBrowserData\(\) \{[\s\S]*?\r?\n\}/);
  assert.ok(clearFnMatch, "clearCurrentBrowserData exists in js/settings.js");
  const settingsOrder = [];
  const dialogEl = { dataset: {} };
  const confirmEl = { disabled: false, textContent: "Log Out" };
  const cancelEl = { disabled: false };
  const settingsSandbox = {
    document: {
      cookie: "",
      getElementById(id) {
        if (id === "clearDataDialog") return dialogEl;
        if (id === "confirmClearDataBtn") return confirmEl;
        if (id === "cancelClearDataBtn") return cancelEl;
        return null;
      },
    },
    window: {
      supabaseClient: {
        auth: {
          async signOut(opts) {
            settingsOrder.push(`signOut:${opts?.scope || ""}`);
            return { error: null };
          },
        },
      },
      async disablePushNotificationsForCurrentUser() {
        settingsOrder.push("disablePush");
      },
      localStorage: { clear() { settingsOrder.push("localStorage.clear"); } },
      sessionStorage: { clear() { settingsOrder.push("sessionStorage.clear"); } },
      caches: {
        async keys() { return ["v1"]; },
        async delete(name) { settingsOrder.push(`caches.delete:${name}`); return true; },
      },
      location: {
        replace(url) { settingsOrder.push(`replace:${url}`); },
      },
    },
    navigator: {
      serviceWorker: {
        async getRegistrations() {
          return [{ async unregister() { settingsOrder.push("sw.unregister"); return true; } }];
        },
      },
    },
    console: { warn() {} },
    Promise,
  };
  vm.createContext(settingsSandbox);
  vm.runInContext(`${clearFnMatch[0]}\nglobalThis.clearCurrentBrowserData = clearCurrentBrowserData;`, settingsSandbox);
  await settingsSandbox.clearCurrentBrowserData();

  assert.deepEqual(settingsOrder, [
    "disablePush",
    "signOut:local",
    "localStorage.clear",
    "sessionStorage.clear",
    "caches.delete:v1",
    "sw.unregister",
    "replace:/index.html",
  ]);
});
