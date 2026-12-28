import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("vercel.json and _headers define matching baseline security headers and safe Report-Only CSP", async () => {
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

  const csp = headerMap["Content-Security-Policy-Report-Only"];
  assert.ok(csp, "Content-Security-Policy-Report-Only header is configured");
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
