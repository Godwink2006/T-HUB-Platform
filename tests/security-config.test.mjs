import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("vercel.json and _headers define matching baseline security headers and enforced CSP", async () => {
  const vercelRaw = await readFile(path.join(projectRoot, "vercel.json"), "utf8");
  const cfHeadersRaw = await readFile(path.join(projectRoot, "_headers"), "utf8");

  const vercelConfig = JSON.parse(vercelRaw);
  assert.ok(Array.isArray(vercelConfig.headers), "vercel.json defines headers");

  const globalRule = vercelConfig.headers.find((rule) => rule.source === "/(.*)");
  assert.ok(globalRule, "global /(.*) header rule exists in vercel.json");

  const swRule = vercelConfig.headers.find(
    (rule) => rule.source === "/service-worker.js",
  );
  assert.ok(swRule, "/service-worker.js cache rule exists in vercel.json");
  const swCache = swRule.headers.find(
    (header) => header.key.toLowerCase() === "cache-control",
  );
  assert.equal(swCache?.value, "no-cache, no-store, must-revalidate");

  const headerMap = Object.fromEntries(
    globalRule.headers.map((header) => [header.key, header.value]),
  );

  assert.equal(headerMap["X-Content-Type-Options"], "nosniff");
  assert.equal(headerMap["X-Frame-Options"], "DENY");
  assert.equal(headerMap["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.equal(
    headerMap["Permissions-Policy"],
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  assert.equal(
    headerMap["Strict-Transport-Security"],
    "max-age=31536000; includeSubDomains",
  );

  assert.equal(headerMap["Content-Security-Policy-Report-Only"], undefined);
  const csp = headerMap["Content-Security-Policy"];
  assert.ok(csp, "enforced Content-Security-Policy header is configured");
  assert.doesNotMatch(
    csp,
    /script-src[^;]*'unsafe-inline'/,
    "script-src never allows 'unsafe-inline'",
  );
  for (const requiredDirective of [
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "https://cdn.jsdelivr.net",
    "https://cdnjs.cloudflare.com",
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
    "https://*.supabase.co",
    "wss://*.supabase.co",
  ]) {
    assert.ok(
      csp.includes(requiredDirective),
      `CSP includes ${requiredDirective}`,
    );
  }

  for (const [key, value] of Object.entries(headerMap)) {
    assert.ok(
      cfHeadersRaw.includes(`${key}: ${value}`),
      `_headers stays in sync with vercel.json for ${key}`,
    );
  }
  assert.ok(
    cfHeadersRaw.includes("/service-worker.js") &&
      cfHeadersRaw.includes("Cache-Control: no-cache, no-store, must-revalidate"),
  );
});

test(".assetsignore, Dependabot, and GitHub CI workflow are present and exclude repo metadata", async () => {
  const assetsIgnore = await readFile(
    path.join(projectRoot, ".assetsignore"),
    "utf8",
  );
  const dependabot = await readFile(
    path.join(projectRoot, ".github", "dependabot.yml"),
    "utf8",
  );
  const ci = await readFile(
    path.join(projectRoot, ".github", "workflows", "ci.yml"),
    "utf8",
  );

  assert.match(assetsIgnore, /^\.github\/$/m);
  assert.match(assetsIgnore, /^vercel\.json$/m);

  assert.match(dependabot, /package-ecosystem:\s*"npm"/);
  assert.match(dependabot, /package-ecosystem:\s*"github-actions"/);

  assert.match(ci, /Check JavaScript syntax/);
  assert.match(ci, /tests\/security-config\.test\.mjs/);
  assert.match(ci, /tests\/historical-academic-records\.test\.mjs/);
  assert.match(ci, /tests\/student-report-snapshot\.test\.mjs/);
});

test("self-contained Edge Function CORS allowlist logic works consistently across all browser functions", async () => {
  const { stripTypeScriptTypes } = await import("node:module");
  const vm = await import("node:vm");

  const fnNames = [
    "admin-update-user",
    "create-admin-account",
    "create-school-tenant",
    "create-student",
    "create-student-login",
    "create-teacher",
    "create-user",
    "delete-student",
    "invite-parent",
    "manage-parent-links",
    "promote-grade9-to-10",
    "promote-grade9-to-10-yearly",
    "send-fee-reminder",
    "update-student",
    "update-teacher",
  ];

  let baselineHelper = null;
  const allowlistRaw =
    " https://staff.thub.com/path/ignored, https://thub-platform-for-parents.vercel.app , *, http://127.0.0.1:5502 ";

  for (const fnName of fnNames) {
    const fnSource = await readFile(
      path.join(projectRoot, "supabase", "functions", fnName, "index.ts"),
      "utf8",
    );

    assert.doesNotMatch(
      fnSource,
      /_shared\/cors/,
      `${fnName} stays self-contained for single-file Dashboard edits`,
    );
    assert.doesNotMatch(
      fnSource,
      /const corsHeaders\s*=\s*\{/,
      `${fnName} does not hardcode a static wildcard corsHeaders object`,
    );
    assert.match(
      fnSource,
      /const corsHeaders = getCorsHeaders\(request\);\s*if \(!corsHeaders\)/,
      `${fnName} enforces getCorsHeaders and rejects disallowed origins`,
    );

    const helperMatch = fnSource.match(
      /function getCorsHeaders\(request: Request\): Record<string, string> \| null \{[\s\S]*?\n\}/,
    );
    assert.ok(helperMatch?.[0], `${fnName} defines getCorsHeaders`);

    const normalizedHelper = helperMatch[0].replace(/\r\n/g, "\n");
    if (!baselineHelper) {
      baselineHelper = normalizedHelper;
    } else {
      assert.equal(
        normalizedHelper,
        baselineHelper,
        `${fnName} keeps getCorsHeaders identical to create-student`,
      );
    }

    const helperJs = stripTypeScriptTypes(helperMatch[0], { mode: "strip" });
    const runHelper = (allowedEnv, origin) => {
      const ctx = {
        URL,
        Deno: { env: { get: (k) => (k === "ALLOWED_ORIGINS" ? allowedEnv : undefined) } },
      };
      vm.createContext(ctx);
      vm.runInContext(`${helperJs}\nglobalThis.getCorsHeaders = getCorsHeaders;`, ctx);
      const headers = origin !== undefined ? { Origin: origin } : {};
      return ctx.getCorsHeaders(new Request(`https://fn.example/${fnName}`, { headers }));
    };

    // Empty ALLOWED_ORIGINS falls back to "*" so functions keep working prior to configuring secrets
    const fallback = runHelper("", "https://any.example.com");
    assert.equal(fallback["Access-Control-Allow-Origin"], "*");

    // Disallowed browser origin returns null
    assert.equal(runHelper(allowlistRaw, "https://evil-site.vercel.app"), null);
    assert.equal(runHelper(allowlistRaw, "ftp://staff.thub.com"), null);

    // Allowed origins match normalized origin and include Vary: Origin
    const parentAllowed = runHelper(
      allowlistRaw,
      "https://thub-platform-for-parents.vercel.app",
    );
    assert.equal(
      parentAllowed["Access-Control-Allow-Origin"],
      "https://thub-platform-for-parents.vercel.app",
    );
    assert.equal(parentAllowed.Vary, "Origin");

    const localAllowed = runHelper(allowlistRaw, "http://127.0.0.1:5502");
    assert.equal(localAllowed["Access-Control-Allow-Origin"], "http://127.0.0.1:5502");

    // Non-browser calls without Origin omit ACAO while keeping Vary
    const serverCall = runHelper(allowlistRaw, undefined);
    assert.equal(serverCall["Access-Control-Allow-Origin"], undefined);
    assert.equal(serverCall.Vary, "Origin");
  }
});

test("HTML pages and JS templates contain no inline scripts or inline event handler attributes", async () => {
  const htmlFiles = [
    path.join(projectRoot, "index.html"),
    ...(await readdir(path.join(projectRoot, "html")))
      .filter((name) => name.endsWith(".html"))
      .map((name) => path.join(projectRoot, "html", name)),
  ];

  const htmlInlineHandlerRe =
    /<[^>]*\s+on(?:abort|blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|mouseover|reset|select|submit|touchstart)\s*=/is;
  const inlineScriptTagRe = /<script(?![^>]*\bsrc=)[^>]*>/i;
  const jsUrlRe = /href\s*=\s*["']\s*javascript:/i;

  for (const filePath of htmlFiles) {
    const content = await readFile(filePath, "utf8");
    const rel = path.relative(projectRoot, filePath);
    assert.doesNotMatch(content, htmlInlineHandlerRe, `${rel} avoids inline on* attributes`);
    assert.doesNotMatch(content, inlineScriptTagRe, `${rel} avoids inline <script> blocks`);
    assert.doesNotMatch(content, jsUrlRe, `${rel} avoids javascript: URLs`);
  }

  const jsFiles = (await readdir(path.join(projectRoot, "js")))
    .filter((name) => name.endsWith(".js"))
    .map((name) => path.join(projectRoot, "js", name));

  const templateInlineHandlerRe =
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i;

  for (const filePath of jsFiles) {
    const content = await readFile(filePath, "utf8");
    const rel = path.relative(projectRoot, filePath);
    assert.doesNotMatch(
      content,
      templateInlineHandlerRe,
      `${rel} avoids inline on* attributes in HTML templates`,
    );
    assert.doesNotMatch(
      content,
      inlineScriptTagRe,
      `${rel} avoids injecting inline <script> tags`,
    );
    assert.doesNotMatch(content, jsUrlRe, `${rel} avoids javascript: URLs`);
  }
});

test("CSP-safe UI delegation handlers handle navigation, passwords, negative input, images, reports, and strict SPA fallback", async () => {
  const vm = await import("node:vm");
  const utilsSource = await readFile(path.join(projectRoot, "js", "utils.js"), "utf8");
  const reportsCommonSource = await readFile(
    path.join(projectRoot, "js", "reports-common.js"),
    "utf8",
  );
  const spaRouterSource = await readFile(
    path.join(projectRoot, "js", "spa-router.js"),
    "utf8",
  );

  const listeners = new Map();
  class ElementMock {
    constructor(attrs = {}, dataset = {}) {
      this.attrs = { ...attrs };
      this.dataset = { ...dataset };
    }
    hasAttribute(name) {
      return name in this.attrs || name.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase()) in this.dataset;
    }
    getAttribute(name) {
      return this.attrs[name];
    }
    setAttribute(name, val) {
      this.attrs[name] = val;
    }
    removeAttribute(name) {
      delete this.attrs[name];
      const camel = name.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      delete this.dataset[camel];
    }
    closest(selector) {
      const selectors = selector.split(",").map((s) => s.trim().slice(1, -1));
      for (const attr of selectors) {
        if (this.hasAttribute(attr)) return this;
      }
      return null;
    }
  }
  class InputElementMock extends ElementMock {}
  class ImageElementMock extends ElementMock {
    constructor(attrs = {}, dataset = {}, nextSibling = null) {
      super(attrs, dataset);
      this.hidden = false;
      this.src = "";
      this.nextElementSibling = nextSibling;
    }
  }

  const pwdInput = new InputElementMock();
  pwdInput.type = "password";

  const ctx = {
    Element: ElementMock,
    HTMLInputElement: InputElementMock,
    HTMLImageElement: ImageElementMock,
    document: {
      referrer: "https://staff.thub.com/html/reports.html",
      addEventListener(type, fn) {
        listeners.set(type, [...(listeners.get(type) || []), fn]);
      },
      getElementById(id) {
        return id === "pwd" ? pwdInput : null;
      },
    },
    window: {
      DEFAULT_PROFILE_AVATAR: "data:image/svg+xml;utf8,avatar",
      location: { href: "" },
      printed: false,
      print() {
        this.printed = true;
      },
      printAttendanceReportCalled: false,
      printAttendanceReport() {
        this.printAttendanceReportCalled = true;
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    utilsSource.slice(utilsSource.indexOf("(function installCspSafeUiHandlers()")),
    ctx,
  );
  vm.runInContext(
    reportsCommonSource.slice(reportsCommonSource.indexOf("(function bindReportActionButtons()")),
    ctx,
  );

  // Navigation via data-nav and referrer fallback
  const clickHandlers = listeners.get("click") || [];
  const navBtn = new ElementMock({ "data-nav": "settings.html" }, { nav: "settings.html" });
  clickHandlers.forEach((fn) => fn({ target: navBtn }));
  assert.equal(ctx.window.location.href, "settings.html");

  const refBtn = new ElementMock(
    { "data-nav-referrer": "reports.html", "data-nav-fallback": "finance.html" },
    { navReferrer: "reports.html", navFallback: "finance.html" },
  );
  clickHandlers.forEach((fn) => fn({ target: refBtn }));
  assert.equal(ctx.window.location.href, "reports.html");

  // Rejects unsafe navigation scheme
  ctx.window.location.href = "unchanged.html";
  const evilBtn = new ElementMock({ "data-nav": "javascript:alert(1)" }, { nav: "javascript:alert(1)" });
  clickHandlers.forEach((fn) => fn({ target: evilBtn }));
  assert.equal(ctx.window.location.href, "unchanged.html");

  // Password visibility toggle & print page
  const pwdBtn = new ElementMock(
    { "data-toggle-password": "pwd", "aria-pressed": "false" },
    { togglePassword: "pwd" },
  );
  clickHandlers.forEach((fn) => fn({ target: pwdBtn }));
  assert.equal(pwdInput.type, "text");
  assert.equal(pwdBtn.getAttribute("aria-pressed"), "true");

  const printBtn = new ElementMock({ "data-print-page": "true" }, { printPage: "true" });
  clickHandlers.forEach((fn) => fn({ target: printBtn }));
  assert.equal(ctx.window.printed, true);

  // Allowlisted report action vs disallowed global
  const reportBtn = new ElementMock(
    { "data-report-fn": "printAttendanceReport" },
    { reportFn: "printAttendanceReport" },
  );
  clickHandlers.forEach((fn) => fn({ target: reportBtn }));
  assert.equal(ctx.window.printAttendanceReportCalled, true);

  // Negative number blocking via data-no-negative
  const numInput = new InputElementMock({ "data-no-negative": "true" });
  numInput.value = "-42";
  (listeners.get("input") || []).forEach((fn) => fn({ target: numInput }));
  assert.equal(numInput.value, "");

  // Image error fallbacks (capture-phase error listener)
  const errHandlers = listeners.get("error") || [];
  const avatarImg = new ImageElementMock({ "data-fallback-avatar": "true" });
  errHandlers.forEach((fn) => fn({ target: avatarImg }));
  assert.equal(avatarImg.src, "data:image/svg+xml;utf8,avatar");

  const fallbackNext = { hidden: true };
  const auditImg = new ImageElementMock({ "data-hide-show-next": "true" }, {}, fallbackNext);
  errHandlers.forEach((fn) => fn({ target: auditImg }));
  assert.equal(auditImg.hidden, true);
  assert.equal(fallbackNext.hidden, false);

  // SPA router falls back cleanly instead of throwing mid-navigation when CSP blocks eval
  assert.match(
    spaRouterSource,
    /const safe = initialScriptOrderIsSafe\(\) && canEvaluateScripts\(\);/,
  );
  const cspBlockedEval = vm.runInContext(
    "(() => { " +
      spaRouterSource.match(/function canEvaluateScripts\(\) \{[\s\S]*?\n  \}/)[0] +
      " return canEvaluateScripts(); })()",
    vm.createContext({ Function: undefined }),
    { codeGeneration: { strings: false } },
  );
  assert.equal(cspBlockedEval, false);
});

test("HTML pages load utils before spa-router and persistent delegation survives SPA pauseScope", async () => {
  const vm = await import("node:vm");
  const htmlFiles = [
    path.join(projectRoot, "index.html"),
    ...(await readdir(path.join(projectRoot, "html")))
      .filter((name) => name.endsWith(".html"))
      .map((name) => path.join(projectRoot, "html", name)),
  ];

  for (const filePath of htmlFiles) {
    const html = await readFile(filePath, "utf8");
    const rel = path.relative(projectRoot, filePath);
    const routerIdx = html.indexOf("/js/spa-router.js");
    const utilsIdx = html.indexOf("/js/utils.js");
    if (routerIdx !== -1 && utilsIdx !== -1) {
      assert.ok(
        utilsIdx < routerIdx,
        `${rel} loads /js/utils.js before /js/spa-router.js`,
      );
    }
  }

  const spaRouterSource = await readFile(
    path.join(projectRoot, "js", "spa-router.js"),
    "utf8",
  );
  const utilsSource = await readFile(
    path.join(projectRoot, "js", "utils.js"),
    "utf8",
  );
  const reportsCommonSource = await readFile(
    path.join(projectRoot, "js", "reports-common.js"),
    "utf8",
  );

  // Verify SPA scope disposal preserves listeners registered via addPersistentListener
  const docListeners = new Map();
  const winListeners = new Map();
  const routerTag = { src: "https://www.thubhsms.com/js/spa-router.js", textContent: "" };

  const spaCtx = {
    URL,
    Event,
    Map,
    Set,
    location: { href: "https://www.thubhsms.com/html/dashboard.html", origin: "https://www.thubhsms.com" },
    history: { replaceState() {}, pushState() {} },
    document: {
      readyState: "complete",
      currentScript: routerTag,
      title: "Dashboard",
      scripts: [
        { src: "https://www.thubhsms.com/js/supabase.js", textContent: "" },
        { src: "https://www.thubhsms.com/js/utils.js", textContent: "" },
        routerTag,
        { src: "https://www.thubhsms.com/js/dashboard.js", textContent: "" },
      ],
      head: { querySelectorAll: () => [] },
      querySelectorAll: () => [],
      addEventListener(type, fn) {
        docListeners.set(type, [...(docListeners.get(type) || []), fn]);
      },
      removeEventListener(type, fn) {
        docListeners.set(
          type,
          (docListeners.get(type) || []).filter((candidate) => candidate !== fn),
        );
      },
    },
    window: {
      location: { href: "https://www.thubhsms.com/html/dashboard.html", origin: "https://www.thubhsms.com" },
      addEventListener(type, fn) {
        winListeners.set(type, [...(winListeners.get(type) || []), fn]);
      },
      removeEventListener(type, fn) {
        winListeners.set(
          type,
          (winListeners.get(type) || []).filter((candidate) => candidate !== fn),
        );
      },
    },
  };
  spaCtx.window.document = spaCtx.document;
  vm.createContext(spaCtx);
  vm.runInContext(
    `${spaRouterSource.slice(0, spaRouterSource.lastIndexOf("init();"))}\ninit();\nglobalThis.__pauseActive = () => pauseScope(activeScope);\n})();`,
    spaCtx,
  );

  // Run installCspSafeUiHandlers and bindReportActionButtons AFTER spa-router wrapped addEventListener
  class ElementMock {
    constructor(dataset = {}) {
      this.dataset = { ...dataset };
    }
    hasAttribute(name) {
      const camel = name.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return camel in this.dataset;
    }
    closest(selector) {
      return selector
        .split(",")
        .map((s) => s.trim().slice(1, -1))
        .some((attr) => this.hasAttribute(attr))
        ? this
        : null;
    }
  }
  spaCtx.Element = ElementMock;
  spaCtx.HTMLInputElement = class extends ElementMock {};
  spaCtx.HTMLImageElement = class extends ElementMock {};
  spaCtx.window.printTeacherReport = () => {
    spaCtx.window.teacherReportPrinted = true;
  };
  vm.runInContext(
    utilsSource.slice(utilsSource.indexOf("(function installCspSafeUiHandlers()")),
    spaCtx,
  );
  vm.runInContext(
    reportsCommonSource.slice(reportsCommonSource.indexOf("(function bindReportActionButtons()")),
    spaCtx,
  );

  // Page-specific listener should be tracked and disposed by pauseScope, while persistent ones remain
  const trackedPageClick = () => {};
  spaCtx.document.addEventListener("click", trackedPageClick);
  assert.ok((docListeners.get("click") || []).includes(trackedPageClick));

  spaCtx.__pauseActive();
  assert.equal((docListeners.get("click") || []).includes(trackedPageClick), false);

  const navBtn = new ElementMock({ nav: "semester.html" });
  (docListeners.get("click") || []).forEach((fn) => fn({ target: navBtn }));
  assert.equal(spaCtx.window.location.href, "semester.html");

  const reportBtn = new ElementMock({ reportFn: "printTeacherReport" });
  (docListeners.get("click") || []).forEach((fn) => fn({ target: reportBtn }));
  assert.equal(spaCtx.window.teacherReportPrinted, true);
});

test("in-app user guide and onboarding guide cover all staff modules and remain accessible to all staff", async () => {
  const [userGuideHtml, userGuideJs, onboardingHtml, settingsJs, utilsJs] = await Promise.all([
    readFile(path.join(projectRoot, "html/user-guide.html"), "utf8"),
    readFile(path.join(projectRoot, "js/user-guide.js"), "utf8"),
    readFile(path.join(projectRoot, "html/school-onboarding-guide.html"), "utf8"),
    readFile(path.join(projectRoot, "js/settings.js"), "utf8"),
    readFile(path.join(projectRoot, "js/utils.js"), "utf8"),
  ]);

  assert.match(userGuideHtml, /<script[^>]+src="\/js\/utils\.js"/);
  assert.match(userGuideHtml, /<script[^>]+src="\/js\/user-guide\.js"/);

  // Filter chips opt out of auto-icons so app-icons.js does not inject stray icons onto category pills
  const filterChips = userGuideHtml.match(/<button[^>]*class="ug-chip[^"]*"[^>]*>/g) || [];
  assert.ok(filterChips.length >= 10);
  for (const chipTag of filterChips) {
    assert.match(chipTag, /data-no-auto-icon="true"/);
  }

  // User Guide must stay accessible to every signed-in staff role (never placed in ADMIN_ONLY_PAGES)
  const adminOnlyBlock = utilsJs.match(/const ADMIN_ONLY_PAGES = \[([\s\S]*?)\];/);
  assert.ok(adminOnlyBlock);
  assert.doesNotMatch(adminOnlyBlock[1], /"user-guide\.html"/);

  // Settings card for User Guide is rendered outside the isAdmin ternary branch
  assert.match(settingsJs, /id="nav-user-guide"[\s\S]*?data-nav="user-guide\.html"/);
  assert.ok(settingsJs.indexOf('id="nav-user-guide"') < settingsJs.indexOf('id="nav-onboarding-guide"'));

  // Setup checklist removes duplicate Subjects bullet and links to full User Guide
  assert.equal(
    (onboardingHtml.match(/<li><strong>Subjects<\/strong>/g) || []).length,
    1,
    "school-onboarding-guide.html should not duplicate the Subjects bullet",
  );
  assert.match(onboardingHtml, /href="user-guide\.html"/);
  assert.match(onboardingHtml, /Joining Mid-Year \(2nd Semester\)/);

  // Staff workflow pages have either direct guide section IDs or explicit aliasMap entries
  const expectedSlugs = [
    "first-time-setup",
    "subscription-plans",
    "mid-year-onboarding",
    "dashboard",
    "front-desk",
    "notifications",
    "my-profile",
    "students",
    "parent-invitations",
    "parent-messages",
    "enrollment",
    "teachers",
    "teacher-assignment",
    "timetable",
    "my-assignments",
    "my-timetable",
    "attendance",
    "grades",
    "finance",
    "structures",
    "library",
    "books",
    "student-report-cards",
    "operational-reports",
    "school-information",
    "calendar-curriculum",
    "system-users",
    "audit-logs",
    "security-privacy",
    "settings-hub",
    "troubleshooting",
  ];
  for (const slug of expectedSlugs) {
    assert.match(userGuideJs, new RegExp(`id:\\s*"${slug}"`), `Missing guide section: ${slug}`);
  }
  assert.match(userGuideJs, /profile:\s*"my-profile"/);
  assert.match(userGuideJs, /Standard Plan/);
  assert.match(userGuideJs, /Premium Plan/);
  assert.match(userGuideJs, /WASSCE or WAEC/);
  assert.doesNotMatch(userGuideJs, /Late, Excused/);
  assert.doesNotMatch(onboardingHtml, /Receptionists cover front-desk\/parent messaging/);

  // navigateSafely permits safe .html?page= and #hash navigation while rejecting external origins
  const { default: vm } = await import("node:vm");
  const navFnMatch = utilsJs.match(/function navigateSafely\(targetPath\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(navFnMatch);
  const navSandbox = { window: { location: { href: "" } } };
  vm.createContext(navSandbox);
  vm.runInContext(`${navFnMatch[0]}; globalThis.__nav = navigateSafely;`, navSandbox);
  navSandbox.__nav("user-guide.html?page=finance#section-finance");
  assert.equal(navSandbox.window.location.href, "user-guide.html?page=finance#section-finance");
  navSandbox.__nav("user-guide.html#section-students");
  assert.equal(navSandbox.window.location.href, "user-guide.html#section-students");
  navSandbox.window.location.href = "";
  navSandbox.__nav("https://evil.example/phish.html");
  navSandbox.__nav("//evil.example/phish.html");
  navSandbox.__nav("javascript:alert(1)");
  assert.equal(navSandbox.window.location.href, "");
});

test("admin-only subscription page, Settings card, and RLS migration stay properly gated", async () => {
  const [subHtml, subCss, subJs, utilsJs, settingsJs, guideJs, migrationSql] = await Promise.all([
    readFile(path.join(projectRoot, "html/subscription.html"), "utf8"),
    readFile(path.join(projectRoot, "css/subscription.css"), "utf8"),
    readFile(path.join(projectRoot, "js/subscription.js"), "utf8"),
    readFile(path.join(projectRoot, "js/utils.js"), "utf8"),
    readFile(path.join(projectRoot, "js/settings.js"), "utf8"),
    readFile(path.join(projectRoot, "js/user-guide.js"), "utf8"),
    readFile(
      path.join(
        projectRoot,
        "supabase/migrations/20261229000000_admin_read_own_school_subscriptions.sql",
      ),
      "utf8",
    ),
  ]);

  assert.match(subHtml, /<script[^>]+src="\/js\/utils\.js(?:\?[^"]*)?"/);
  assert.match(subHtml, /<script[^>]+src="\/js\/subscription\.js(?:\?[^"]*)?"/);
  assert.doesNotMatch(subHtml, /fa-shield-check/, "avoid Pro-only FA icon class");
  assert.match(subCss, /\.sub-skeleton-wrap\[hidden\][\s\S]*display:\s*none\s*!important/);

  const adminOnlyBlock = utilsJs.match(/const ADMIN_ONLY_PAGES = \[([\s\S]*?)\];/);
  assert.ok(adminOnlyBlock);
  assert.match(adminOnlyBlock[1], /"subscription\.html"/);

  const guideAdminBlock = guideJs.match(/const ADMIN_ONLY_PATHS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(guideAdminBlock);
  assert.match(guideAdminBlock[1], /"subscription\.html"/);

  assert.match(settingsJs, /isAdmin[\s\S]*id="nav-subscription"[\s\S]*data-nav="subscription\.html"/);
  assert.match(subJs, /role !== "admin"/);
  assert.match(subJs, /check_school_access/);
  assert.match(migrationSql, /for select/i);
  assert.match(migrationSql, /to authenticated/i);
  assert.match(migrationSql, /get_user_school_id\(\)/);
  assert.match(migrationSql, /is_admin\(\)/);
});

test("public pilot school beta agreement & privacy page is accessible without sign-in and linked across portals", async () => {
  const [legalHtml, legalJs, indexHtml, settingsJs, subHtml, utilsJs] = await Promise.all([
    readFile(path.join(projectRoot, "html/legal.html"), "utf8"),
    readFile(path.join(projectRoot, "js/legal.js"), "utf8"),
    readFile(path.join(projectRoot, "index.html"), "utf8"),
    readFile(path.join(projectRoot, "js/settings.js"), "utf8"),
    readFile(path.join(projectRoot, "html/subscription.html"), "utf8"),
    readFile(path.join(projectRoot, "js/utils.js"), "utf8"),
  ]);

  assert.match(legalHtml, /Pilot School Beta Agreement/i);
  assert.match(legalHtml, /data-print-page="true"/);
  assert.match(legalHtml, /<script[^>]+src="\/js\/utils\.js"/);
  assert.match(legalHtml, /<script[^>]+src="\/js\/legal\.js"/);
  assert.match(legalJs, /getAuthContext/);

  assert.match(indexHtml, /href="\/html\/legal\.html"/);
  assert.match(settingsJs, /id="nav-legal-privacy"[\s\S]*data-nav="legal\.html\?from=settings"/);
  assert.match(subHtml, /href="legal\.html\?from=subscription"/);

  for (const listName of [
    "ADMIN_ONLY_PAGES",
    "ADMIN_ACCOUNTANT_PAGES",
    "ADMIN_TEACHER_PAGES",
    "TEACHER_ONLY_PAGES",
    "ADMIN_RECEPTIONIST_PAGES",
  ]) {
    const block = utilsJs.match(new RegExp(`const ${listName} = \\[([\\s\\S]*?)\\];`));
    assert.ok(block, `${listName} exists`);
    assert.doesNotMatch(block[1], /"legal\.html"/, `legal.html must stay public (not in ${listName})`);
  }
});

test("receptionist Front Desk workflow, navigation gating, read-only Academics, and SQL stay aligned", async () => {
  const [
    frontDeskHtml,
    frontDeskCss,
    frontDeskJs,
    utilsJs,
    utilsCss,
    academicsJs,
    timetableJs,
    dashboardJs,
    migrationSql,
  ] = await Promise.all([
    readFile(path.join(projectRoot, "html/front-desk.html"), "utf8"),
    readFile(path.join(projectRoot, "css/front-desk.css"), "utf8"),
    readFile(path.join(projectRoot, "js/front-desk.js"), "utf8"),
    readFile(path.join(projectRoot, "js/utils.js"), "utf8"),
    readFile(path.join(projectRoot, "css/utils.css"), "utf8"),
    readFile(path.join(projectRoot, "js/academics.js"), "utf8"),
    readFile(path.join(projectRoot, "js/timetable.js"), "utf8"),
    readFile(path.join(projectRoot, "js/dashboard.js"), "utf8"),
    readFile(
      path.join(
        projectRoot,
        "supabase/migrations/20261229010000_receptionist_workflow_and_front_desk.sql",
      ),
      "utf8",
    ),
  ]);

  assert.match(frontDeskHtml, /<script[^>]+src="\/js\/utils\.js"/);
  assert.match(frontDeskHtml, /<script[^>]+src="\/js\/front-desk\.js"/);
  assert.match(frontDeskCss, /@media print/);
  assert.match(utilsCss, /\.admin-receptionist-only/);
  assert.match(utilsJs, /ADMIN_RECEPTIONIST_PAGES\s*=\s*\[\s*"front-desk\.html",\s*"timetable\.html"\s*\]/);
  assert.match(academicsJs, /isReceptionist/);
  const vm = await import("node:vm");
  const acadCtx = vm.createContext({});
  vm.runInContext(`${academicsJs.split("async function resolveAcademicsAuth")[0]}`, acadCtx);
  const receptionistModules = acadCtx.getAcademicModulesForRole("receptionist");
  const receptionistHtml = receptionistModules.map(acadCtx.buildAcademicCardHtml).join("\n");
  assert.deepEqual(
    Array.from(receptionistModules, (card) => card.route),
    ["front-desk.html", "timetable.html"],
  );
  assert.match(receptionistHtml, /data-nav="front-desk\.html"/);
  assert.match(receptionistHtml, /data-nav="timetable\.html"/);
  assert.match(timetableJs, /isReadOnlyViewer/);
  assert.match(dashboardJs, /"receptionist"/);
  assert.match(frontDeskJs, /validateFrontDeskDraft/);

  assert.match(migrationSql, /create table if not exists public\.front_desk_visits/i);
  assert.match(migrationSql, /private\.front_desk_student_in_school/i);
  assert.match(migrationSql, /grant execute on function private\.front_desk_student_in_school\(uuid, uuid\)[\s\S]*to authenticated/i);
  assert.match(migrationSql, /audit_log_front_desk_visits/i);
  assert.match(migrationSql, /'admin'::text,\s*'receptionist'::text/);

  const notifyAndStudentIdSql = await readFile(
    path.join(
      projectRoot,
      "supabase/migrations/20261229020000_front_desk_notifications_and_student_ids.sql",
    ),
    "utf8",
  );
  assert.match(frontDeskJs, /rpc\("get_front_desk_students"\)/);
  assert.match(frontDeskJs, /formatFrontDeskStudentLabel/);
  assert.match(notifyAndStudentIdSql, /function public\.get_front_desk_students\(\)/i);
  assert.doesNotMatch(notifyAndStudentIdSql, /medical_notes|date_of_birth|select\s+\*/i);
  assert.match(notifyAndStudentIdSql, /grant execute on function public\.get_front_desk_students\(\) to authenticated/i);
  assert.match(notifyAndStudentIdSql, /function private\.notify_front_desk_host\(\)/i);
  assert.match(notifyAndStudentIdSql, /'front_desk_visitor'/i);
  assert.match(notifyAndStudentIdSql, /pg_trigger_depth\(\) > 0/i);
});
