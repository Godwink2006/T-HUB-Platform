import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();

test("HTML pages tag static platform titles and copy with data-platform attributes", () => {
  const sidebarPages = [
    "academics.html",
    "books.html",
    "dashboard.html",
    "finance.html",
    "front-desk.html",
    "library.html",
    "reports.html",
    "settings.html",
    "students.html",
    "teachers.html",
  ];

  for (const page of sidebarPages) {
    const html = fs.readFileSync(path.join(root, "html", page), "utf8");
    assert.match(
      html,
      /<h2>HSMS<\/h2>/,
      `Sidebar heading in html/${page} should display static HSMS`,
    );
  }

  const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(indexHtml, /<h1\s+data-platform-name>High School Management System<\/h1>/);
  assert.match(indexHtml, /<h1\s+data-platform-name>T-HUB HSMS<\/h1>/);
  assert.match(indexHtml, /Add <span data-platform-short-name>T-HUB<\/span> to your Home Screen/);

  const dashboardHtml = fs.readFileSync(path.join(root, "html", "dashboard.html"), "utf8");
  assert.doesNotMatch(dashboardHtml, /id="dashboardAuthLoading"/);
  assert.doesNotMatch(dashboardHtml, /class="dashboard-auth-checking"/);

  for (const page of [
    "feedback.html",
    "subscription.html",
    "user-guide.html",
    "school-onboarding-guide.html",
    "student-report-cards.html",
    "legal.html",
  ]) {
    const html = fs.readFileSync(path.join(root, "html", page), "utf8");
    const stripped = html
      .replace(/<head[\s\S]*?<\/head>/i, "")
      .replace(/<span[^>]*data-platform-(?:short-)?name[^>]*>[\s\S]*?<\/span>/gi, "")
      .replace(/<(?:h1|h2|strong)[^>]*data-platform-(?:short-)?name[^>]*>[\s\S]*?<\/(?:h1|h2|strong)>/gi, "");

    assert.doesNotMatch(
      stripped,
      /\b(?:T-HUB|HSMS|High School Management System)\b/,
      `html/${page} still contains untagged visible platform brand text`,
    );
  }
});

test("utils.js runtime branding updates elements, meta tag, titles across templates, and SPA navigation", async () => {
  const utilsJs = fs.readFileSync(path.join(root, "js", "utils.js"), "utf8");
  const spaRouterJs = fs.readFileSync(path.join(root, "js", "spa-router.js"), "utf8");

  assert.match(spaRouterJs, /delete document\.documentElement\.dataset\.platformTitleTemplate/);
  assert.match(spaRouterJs, /window\.applyPlatformBrandingToDocument\?\.\(\)/);
  assert.match(spaRouterJs, /window\.refreshPlatformRuntimeUi\?\.\(\)/);

  const marker = utilsJs.indexOf("const DEFAULT_PLATFORM_CONFIG = Object.freeze(");
  assert.notEqual(marker, -1, "Expected platform runtime config block in js/utils.js");
  const iifeStart = utilsJs.lastIndexOf("(() => {", marker);
  assert.notEqual(iifeStart, -1, "Expected IIFE start for platform runtime config");
  const runtimeSlice = utilsJs.slice(iifeStart);

  const store = new Map();
  const fullNodes = [{ textContent: "T-HUB Platform" }, { textContent: "High School Management System" }];
  const shortNodes = [{ textContent: "HSMS" }, { textContent: "T-HUB" }];
  const metaAttrs = new Map([["content", "T-HUB"]]);
  const domContentLoadedHandlers = [];
  let activePlatformName = "Nova Academy Platform";

  const mockDocument = {
    title: "Students - High School Management System",
    documentElement: { dataset: {} },
    body: {},
    querySelector(selector) {
      if (selector === 'meta[name="apple-mobile-web-app-title"]') {
        return {
          setAttribute(k, v) {
            metaAttrs.set(k, v);
          },
        };
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-platform-name]") return fullNodes;
      if (selector === "[data-platform-short-name]") return shortNodes;
      return [];
    },
    getElementById() {
      return null;
    },
    addEventListener(evt, fn) {
      if (evt === "DOMContentLoaded") domContentLoadedHandlers.push(fn);
    },
  };

  const sandbox = {
    document: mockDocument,
    window: {
      supabaseClient: {
        async rpc(name) {
          assert.equal(name, "get_platform_runtime_config");
          return {
            data: {
              platform_name: activePlatformName,
              platform_banner_enabled: false,
            },
            error: null,
          };
        },
      },
      localStorage: {
        getItem(k) {
          return store.has(k) ? store.get(k) : null;
        },
        setItem(k, v) {
          store.set(k, String(v));
        },
      },
      sessionStorage: {
        getItem() {
          return null;
        },
        setItem() {},
      },
    },
    Map,
    Set,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Promise,
  };
  sandbox.window.document = mockDocument;

  vm.createContext(sandbox);
  vm.runInContext(runtimeSlice, sandbox);

  await sandbox.window.refreshPlatformRuntimeUi();

  assert.equal(sandbox.window.getPlatformBrandName(), "Nova Academy Platform");
  assert.equal(sandbox.window.getPlatformBrandName({ short: true }), "Nova Academy");
  assert.deepEqual(
    fullNodes.map((n) => n.textContent),
    ["Nova Academy Platform", "Nova Academy Platform"],
  );
  assert.deepEqual(
    shortNodes.map((n) => n.textContent),
    ["Nova Academy", "Nova Academy"],
  );
  assert.equal(metaAttrs.get("content"), "Nova Academy");
  assert.equal(mockDocument.title, "Students - Nova Academy Platform");
  assert.equal(store.get("thub:platform-name-cache:v1"), "Nova Academy Platform");

  // Re-applying after a subsequent platform name change preserves template cleanly
  activePlatformName = "Starlight SMS";
  await sandbox.window.refreshPlatformRuntimeUi({ forceRefresh: true });
  assert.equal(mockDocument.title, "Students - Starlight SMS");
  assert.equal(shortNodes[0].textContent, "Starlight SMS");

  // Verify standalone and em-dash HSMS title patterns
  for (const [inputTitle, expectedTitle] of [
    ["High School Management System", "Starlight SMS"],
    ["Assessments & Categories — HSMS", "Assessments & Categories — Starlight SMS"],
    ["Notifications — T-HUB HSMS", "Notifications — Starlight SMS"],
    ["Platform Feedback - T-HUB HSMS", "Platform Feedback - Starlight SMS"],
  ]) {
    delete mockDocument.documentElement.dataset.platformTitleTemplate;
    mockDocument.title = inputTitle;
    sandbox.window.applyPlatformBrandingToDocument({ platform_name: "Starlight SMS" });
    assert.equal(mockDocument.title, expectedTitle);
  }
});

test("resolvePlatformBannerHost and renderBannerNode avoid .dashboard-container and wiped/hidden main containers", async () => {
  const utilsJs = fs.readFileSync(path.join(root, "js", "utils.js"), "utf8");
  const utilsCss = fs.readFileSync(path.join(root, "css", "utils.css"), "utf8");

  assert.doesNotMatch(
    utilsJs.slice(utilsJs.indexOf("BANNER_HOST_SELECTORS")),
    /querySelector\(["']\.dashboard-container["']\)/,
    "Banner host selection must never target flex .dashboard-container",
  );
  assert.match(utilsCss, /\.thub-runtime-banner\s*\{[\s\S]*width:\s*100%\s*!important;/);
  assert.match(utilsCss, /body\.app-dark\s+\.thub-runtime-banner/);

  const marker = utilsJs.indexOf("const DEFAULT_PLATFORM_CONFIG = Object.freeze(");
  const iifeStart = utilsJs.lastIndexOf("(() => {", marker);
  const runtimeSlice = utilsJs.slice(iifeStart);

  function createFakeNode(name, extra = {}) {
    return {
      name,
      children: [],
      id: extra.id || "",
      hidden: Boolean(extra.hidden),
      hasAttribute(attr) {
        return attr === "hidden" && Boolean(extra.hiddenAttr);
      },
      prepend(child) {
        this.children.unshift(child);
      },
      appendChild(child) {
        this.children.push(child);
      },
      setAttribute() {},
      addEventListener() {},
      remove() {},
    };
  }

  let selectorsMap = {};
  const createdById = new Map();
  const mockDocument = {
    title: "Dashboard - High School Management System",
    documentElement: { dataset: {} },
    body: createFakeNode("body"),
    querySelector(selector) {
      return Object.prototype.hasOwnProperty.call(selectorsMap, selector) ? selectorsMap[selector] : null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById(id) {
      return createdById.get(id) || null;
    },
    createElement(tag) {
      const el = createFakeNode(tag);
      let storedId = "";
      Object.defineProperty(el, "id", {
        get() {
          return storedId;
        },
        set(v) {
          storedId = v;
          if (v) createdById.set(v, el);
        },
      });
      return el;
    },
    addEventListener() {},
  };

  const sandbox = {
    document: mockDocument,
    window: {
      supabaseClient: {
        async rpc() {
          return {
            data: {
              platform_name: "T-HUB HSMS",
              platform_banner_enabled: true,
              platform_banner_tone: "warning",
              platform_banner_title: "Maintenance",
              platform_banner_message: "System update tonight.",
            },
            error: null,
          };
        },
      },
      localStorage: { getItem: () => null, setItem() {} },
      sessionStorage: { getItem: () => null, setItem() {} },
    },
    Map,
    Set,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Promise,
  };
  sandbox.window.document = mockDocument;

  vm.createContext(sandbox);
  vm.runInContext(runtimeSlice, sandbox);

  // 1. dashboard.html: .dashboard-container MUST NOT receive banner; .dashboard-main-content MUST
  const dashboardContainer = createFakeNode(".dashboard-container");
  const dashboardMain = createFakeNode(".dashboard-main-content");
  selectorsMap = {
    ".dashboard-container": dashboardContainer,
    ".dashboard-main-content": dashboardMain,
    '[class*="-main-content"]': dashboardMain,
    main: dashboardMain,
  };
  await sandbox.window.refreshPlatformRuntimeUi({ forceRefresh: true });
  assert.equal(dashboardContainer.children.length, 0);
  assert.equal(dashboardMain.children.length, 1);
  assert.equal(dashboardMain.children[0].id, "thubGlobalBanner");

  // 2. my-timetable.html: .mt-shell wins over #timetableCardsGrid <main>
  const mtShell = createFakeNode(".mt-shell");
  const timetableGrid = createFakeNode("#timetableCardsGrid", { id: "timetableCardsGrid" });
  selectorsMap = { ".mt-shell": mtShell, main: timetableGrid };
  assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), mtShell);

  // 3. user-guide.html: .ug-shell wins over #guideContent <main>
  const ugShell = createFakeNode(".ug-shell");
  const guideContent = createFakeNode("#guideContent", { id: "guideContent" });
  selectorsMap = { ".ug-shell": ugShell, main: guideContent };
  assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), ugShell);

  // 4. subscription.html: .sub-shell wins over hidden <main id="subscriptionContent">
  const subShell = createFakeNode(".sub-shell");
  const subMainHidden = createFakeNode("#subscriptionContent", { hidden: true, hiddenAttr: true });
  selectorsMap = { ".sub-shell": subShell, main: subMainHidden };
  assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), subShell);

  // 5. Generic sidebar module page: [class*="-main-content"]
  const academicsMain = createFakeNode(".academics-main-content");
  selectorsMap = { '[class*="-main-content"]': academicsMain, main: academicsMain };
  assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), academicsMain);

  // 6. notifications.html, parent-messages.html, parent-invitations.html, feedback.html, legal.html
  for (const selector of [".main-content", ".fb-main", ".ma-main", ".pm-shell", ".pi-shell", ".lg-sheet", ".og-shell"]) {
    const node = createFakeNode(selector);
    selectorsMap = { [selector]: node };
    assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), node, `Expected host for ${selector}`);
  }

  // 7. Hidden/wiped <main> without shell falls back to document.body
  selectorsMap = { main: guideContent };
  assert.equal(sandbox.window.resolvePlatformBannerHost(mockDocument), mockDocument.body);
});

test("dashboard removes blocking #dashboardAuthLoading splash and 5s auth welcome delay", async () => {
  const dashboardHtml = fs.readFileSync(path.join(root, "html", "dashboard.html"), "utf8");
  const dashboardJs = fs.readFileSync(path.join(root, "js", "dashboard.js"), "utf8");
  const utilsJs = fs.readFileSync(path.join(root, "js", "utils.js"), "utf8");
  const loginJs = fs.readFileSync(path.join(root, "js", "login.js"), "utf8");

  assert.doesNotMatch(dashboardHtml, /id="dashboardAuthLoading"/);
  assert.doesNotMatch(dashboardHtml, /class="dashboard-auth-checking"/);
  assert.doesNotMatch(dashboardJs, /beginAuthWelcome/);
  assert.doesNotMatch(dashboardJs, /completeAuthWelcome/);
  assert.match(dashboardJs, /dashParams\.get\("error"\)\s*===\s*"access_denied"/);

  assert.doesNotMatch(utilsJs, /5000\s*-\s*\(Date\.now\(\)\s*-\s*startedAt\)/);
  assert.doesNotMatch(loginJs, /beginAuthWelcome/);
});
