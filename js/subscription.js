(function () {
  "use strict";

  const TIER_DEFINITIONS = [
    {
      key: "basic",
      name: "Basic",
      icon: "fa-layer-group",
      summary: "Core staff administration, academic records, finance & reporting.",
      features: [
        "Admin, Accountant, Teacher & Receptionist staff operations",
        "Students directory, Enrollments & Promotions, School Transfers",
        "Fee Structures (LRD/USD), Itemized Payments & Receipts",
        "Attendance, Grades, Student Report Cards & 7 Operational Reports",
        "Immutable Audit Logs & Historical Mid-Year Records",
      ],
    },
    {
      key: "standard",
      name: "Standard",
      icon: "fa-users",
      summary: "Adds full Parent Portal viewing and two-way Parent Messaging.",
      features: [
        "Everything included in Basic",
        "Active Parent–Student portal links",
        "Parents view Attendance, Submitted Grades, Fees & Receipts",
        "Parents view Published Report Cards, Historical Summaries & Timetables",
        "Two-way Parent Messages with up to 5 private file attachments (10 MB max)",
      ],
    },
    {
      key: "premium",
      name: "Premium",
      icon: "fa-graduation-cap",
      summary: "Full suite adding Student Self-Service Portal & Library Portal.",
      features: [
        "Everything included in Standard",
        "Student Portal for Senior High (Grades 10–12) timetables, attendance & grades",
        "Student access to Fee Balances, Receipts & Published Report Cards",
        "Dedicated Library Portal for Books Catalog & Book Borrowings",
        "Book cover storage & Librarian messaging access",
      ],
    },
  ];

  const PLAN_LABELS = {
    trial: "Trial Plan",
    basic: "Basic Plan",
    standard: "Standard Plan",
    premium: "Premium Plan",
  };

  function escapeText(value) {
    if (typeof window.escapeHTML === "function") return window.escapeHTML(value);
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatDateDisplay(value) {
    if (!value) return "—";
    const str = String(value).trim();
    const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const parsed = new Date(
        Date.UTC(
          Number(dateOnlyMatch[1]),
          Number(dateOnlyMatch[2]) - 1,
          Number(dateOnlyMatch[3]),
        ),
      );
      if (Number.isNaN(parsed.getTime())) return "—";
      return parsed.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function daysBetweenNowAnd(targetValue, nowMs = Date.now()) {
    if (!targetValue) return null;
    if (typeof targetValue === "string") {
      const dateOnlyMatch = targetValue.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (dateOnlyMatch) {
        const now = new Date(nowMs);
        const targetUtc = Date.UTC(
          Number(dateOnlyMatch[1]),
          Number(dateOnlyMatch[2]) - 1,
          Number(dateOnlyMatch[3]),
        );
        const todayUtc = Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate(),
        );
        return Math.round((targetUtc - todayUtc) / 86_400_000);
      }
    }
    const parsed = new Date(targetValue);
    if (Number.isNaN(parsed.getTime())) return null;
    const diffMs = parsed.getTime() - nowMs;
    const days = Math.ceil(diffMs / 86_400_000);
    return days === 0 ? 0 : days;
  }

  function formatDaysRemaining(days) {
    if (days === null || !Number.isFinite(days)) return "Open / Not set";
    if (days > 1) return `${days} days left`;
    if (days === 1) return "1 day left";
    if (days === 0) return "Expires today";
    const overdue = Math.abs(days);
    return overdue === 1 ? "Expired 1 day ago" : `Expired ${overdue} days ago`;
  }

  function formatSubscriptionEventSummary(row = {}) {
    if (!row || typeof row !== "object") return "";
    const eventType = String(row.event_type || "").trim().toLowerCase();
    const prevPlanRaw = String(row.previous_plan || "").trim().toLowerCase();
    const prevStatusRaw = String(row.previous_status || "").trim().toLowerCase();
    const nextStatusRaw = String(row.status || "").trim().toLowerCase();
    const planLabels =
      typeof PLAN_LABELS !== "undefined"
        ? PLAN_LABELS
        : {
            trial: "Trial Plan",
            basic: "Basic Plan",
            standard: "Standard Plan",
            premium: "Premium Plan",
          };
    const prevPlanLabel = planLabels[prevPlanRaw] || (prevPlanRaw ? prevPlanRaw : "");

    if (eventType === "plan_changed") {
      return prevPlanLabel ? `Changed from ${prevPlanLabel}` : "Plan changed";
    }
    if (eventType === "renewed") {
      return "Period renewed / extended";
    }
    if (eventType === "status_changed") {
      return prevStatusRaw && nextStatusRaw
        ? `Status: ${prevStatusRaw} → ${nextStatusRaw}`
        : "Status updated";
    }
    if (eventType === "dates_updated") {
      return "Subscription dates updated";
    }
    if (eventType === "created") {
      return "Initial subscription record";
    }
    return "";
  }

  function sortSubscriptionHistoryNewestFirst(rows = []) {
    const list = Array.isArray(rows) ? [...rows] : [];
    const toMs = (value) => {
      if (!value) return -Infinity;
      const ms = Date.parse(value);
      return Number.isFinite(ms) ? ms : -Infinity;
    };
    return list.sort((a, b) => {
      const recDiff =
        toMs(b?.recorded_at || b?.created_at) - toMs(a?.recorded_at || a?.created_at);
      if (recDiff !== 0) return recDiff;
      const aCreated = String(a?.event_type || "").toLowerCase() === "created" ? 1 : 0;
      const bCreated = String(b?.event_type || "").toLowerCase() === "created" ? 1 : 0;
      if (aCreated !== bCreated) return aCreated - bCreated;
      const endDiff = toMs(b?.end_date) - toMs(a?.end_date);
      if (endDiff !== 0) return endDiff;
      return toMs(b?.start_date) - toMs(a?.start_date);
    });
  }

  function filterSubscriptionHistory(rows = [], statusFilter = "") {
    const list = sortSubscriptionHistoryNewestFirst(rows);
    const filter = String(statusFilter || "").trim().toLowerCase();
    if (!filter) return list;
    const isHistoryStream = list.some((row) => Boolean(row?.recorded_at));
    return list.filter((row, index) => {
      const status = String(row?.status || "").trim().toLowerCase();
      const isLiveActive = isHistoryStream ? index === 0 && status === "active" : status === "active";
      if (filter === "active") return isLiveActive;
      return !isLiveActive;
    });
  }

  function computeWindowProgress(startDate, endDate, nowMs = Date.now()) {
    if (!startDate || !endDate) {
      return { percent: 0, label: "Open / Unscheduled Window", tone: "" };
    }
    const startMs = new Date(startDate).getTime();
    const endMs = new Date(endDate).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return { percent: 100, label: "Window Complete", tone: "is-expired" };
    }
    const total = endMs - startMs;
    const elapsed = Math.min(Math.max(nowMs - startMs, 0), total);
    const percent = Math.round((elapsed / total) * 100);
    const remainingDays = Math.ceil((endMs - nowMs) / 86_400_000);
    const tone = remainingDays < 0 ? "is-expired" : remainingDays <= 7 ? "is-warning" : "";
    return {
      percent,
      label:
        remainingDays < 0
          ? "Subscription / Trial Window Elapsed"
          : `${percent}% of current period elapsed`,
      tone,
    };
  }

  function summarizeSubscriptionState({
    school = {},
    accessFlags = {},
    subscriptions = [],
    subscriptionHistory = [],
    trialDays = 30,
    isInTrialWindow = false,
    trialDaysRemaining = null,
  } = {}) {
    const flags = accessFlags || {};
    const rows = Array.isArray(subscriptions) ? subscriptions : [];
    const historyRows = Array.isArray(subscriptionHistory) && subscriptionHistory.length
      ? subscriptionHistory
      : rows;
    const unlockedTierCount = ["basic", "standard", "premium"].filter(
      (tier) => flags[tier] === true,
    ).length;

    const activeRecordsCount = rows.filter(
      (row) => String(row?.status || "").trim().toLowerCase() === "active",
    ).length;
    const totalRecordsCount = historyRows.length;
    const pastRecordsCount = Math.max(totalRecordsCount - activeRecordsCount, 0);

    const schoolStatusNorm = String(school?.status || "Active").trim().toLowerCase();
    const isSchoolActive = schoolStatusNorm === "active";

    return {
      unlockedTierCount,
      unlockedSummary:
        unlockedTierCount === 3
          ? "All Staff, Parent, Student & Library portals"
          : unlockedTierCount === 2
            ? "Staff & Parent portals unlocked"
            : unlockedTierCount === 1
              ? "Core Staff portal unlocked"
              : "Portal writes restricted",
      trialSummary: isInTrialWindow ? "Trial Active" : "Trial Completed",
      trialSub: isInTrialWindow
        ? `${formatDaysRemaining(trialDaysRemaining)} (${trialDays}-day trial)`
        : `${trialDays}-day trial window closed`,
      totalRecordsCount,
      activeRecordsCount,
      pastRecordsCount,
      complianceLabel: isSchoolActive ? "Verified Active" : String(school?.status || "Inactive"),
      complianceSub: isSchoolActive
        ? "Tenant writes enabled"
        : "Read-only guard active",
      isSchoolActive,
    };
  }

  function parseSubscriptionBoundaryDate(value, endOfDayUtc = false) {
    if (!value) return null;
    if (typeof value === "string") {
      const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        return new Date(
          Date.UTC(
            Number(m[1]),
            Number(m[2]) - 1,
            Number(m[3]),
            endOfDayUtc ? 23 : 0,
            endOfDayUtc ? 59 : 0,
            endOfDayUtc ? 59 : 0,
            endOfDayUtc ? 999 : 0,
          ),
        );
      }
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function resolveSubscriptionWindow({
    school = {},
    subscriptions = [],
    trialDays = 30,
    renewalWarningDays = 14,
    nowMs = Date.now(),
  } = {}) {
    const rows = Array.isArray(subscriptions) ? subscriptions : [];
    const schoolCreatedAt = parseSubscriptionBoundaryDate(school?.created_at, false);
    const autoTrialEndsDate = schoolCreatedAt
      ? new Date(schoolCreatedAt.getTime() + trialDays * 86_400_000)
      : null;

    const activeSub =
      rows.find((row) => String(row?.status || "").trim().toLowerCase() === "active") || null;
    const latestSub = activeSub || rows[0] || null;
    const rawPlan = String(latestSub?.plan || "").trim().toLowerCase();

    const activeSubRawEnd = activeSub?.end_date ?? null;
    const activeSubEndDate = parseSubscriptionBoundaryDate(activeSubRawEnd, true);
    const activeSubStartDate = parseSubscriptionBoundaryDate(activeSub?.start_date, false);
    const latestSubRawEnd = latestSub?.end_date ?? null;
    const latestSubEndDate = parseSubscriptionBoundaryDate(latestSubRawEnd, true);
    const latestSubStartDate = parseSubscriptionBoundaryDate(latestSub?.start_date, false);

    // Automatic school-creation trial only applies when the school is on 'trial'
    // or has no subscription row yet; explicit paid plans apply immediately.
    const usesExplicitTrialEnd = Boolean(activeSub && rawPlan === "trial" && activeSubEndDate);
    const hasNoRecordedSubscription = !activeSub && !latestSub;
    const isTrialEligible =
      hasNoRecordedSubscription || Boolean(activeSub && rawPlan === "trial");
    const effectiveTrialEndRaw = usesExplicitTrialEnd
      ? activeSubRawEnd
      : isTrialEligible
        ? autoTrialEndsDate
        : null;
    const effectiveTrialEndDate = usesExplicitTrialEnd
      ? activeSubEndDate
      : isTrialEligible
        ? autoTrialEndsDate
        : null;
    const trialDaysRemaining = effectiveTrialEndRaw
      ? daysBetweenNowAnd(effectiveTrialEndRaw, nowMs)
      : null;
    const isInTrialWindow = Boolean(
      isTrialEligible && effectiveTrialEndDate && nowMs <= effectiveTrialEndDate.getTime(),
    );

    let relevantStartDate = schoolCreatedAt;
    let relevantEndRaw = autoTrialEndsDate;
    let relevantEndDate = autoTrialEndsDate;

    if (activeSub && activeSubEndDate) {
      relevantStartDate = activeSubStartDate || schoolCreatedAt;
      relevantEndRaw = activeSubRawEnd;
      relevantEndDate = activeSubEndDate;
    } else if (isInTrialWindow) {
      relevantStartDate = schoolCreatedAt;
      relevantEndRaw = autoTrialEndsDate;
      relevantEndDate = autoTrialEndsDate;
    } else if (latestSub && latestSubEndDate) {
      relevantStartDate = latestSubStartDate || schoolCreatedAt;
      relevantEndRaw = latestSubRawEnd;
      relevantEndDate = latestSubEndDate;
    }

    const relevantDaysLeft = relevantEndRaw ? daysBetweenNowAnd(relevantEndRaw, nowMs) : null;
    const autoTrialBonusActive = false;

    let badgeLabel = "Inactive";
    let badgeClass = "sub-status-pill--expired";
    if (isInTrialWindow && (!activeSub || rawPlan === "trial")) {
      if (relevantDaysLeft !== null && relevantDaysLeft < 0) {
        badgeLabel = "Renewal Overdue";
        badgeClass = "sub-status-pill--expired";
      } else if (relevantDaysLeft !== null && relevantDaysLeft <= renewalWarningDays) {
        badgeLabel = "Expiring Soon";
        badgeClass = "sub-status-pill--warning";
      } else {
        badgeLabel = "Trial Active";
        badgeClass = "sub-status-pill--trial";
      }
    } else if (activeSub) {
      if (relevantDaysLeft !== null && relevantDaysLeft < 0) {
        badgeLabel = "Renewal Overdue";
        badgeClass = "sub-status-pill--expired";
      } else if (relevantDaysLeft !== null && relevantDaysLeft <= renewalWarningDays) {
        badgeLabel = "Expiring Soon";
        badgeClass = "sub-status-pill--warning";
      } else {
        badgeLabel = "Active";
        badgeClass = "sub-status-pill--active";
      }
    }

    return {
      schoolCreatedAt,
      autoTrialEndsDate,
      activeSub,
      latestSub,
      rawPlan,
      effectiveTrialEndDate,
      trialDaysRemaining,
      isInTrialWindow,
      autoTrialBonusActive,
      relevantStartDate,
      relevantEndRaw,
      relevantEndDate,
      relevantDaysLeft,
      badgeLabel,
      badgeClass,
    };
  }

  let cachedHistoryRows = [];
  let cachedHistoryBlockedMessage = "";
  let cachedSchoolCode = "";

  function showNotice(message, type = "info") {
    const noticeEl = document.getElementById("subscriptionNotice");
    if (!noticeEl) return;
    if (!message) {
      noticeEl.hidden = true;
      noticeEl.textContent = "";
      noticeEl.removeAttribute("data-type");
      return;
    }
    noticeEl.dataset.type = type;
    noticeEl.textContent = message;
    noticeEl.hidden = false;
  }

  function setLoadingState(loading) {
    const loader = document.getElementById("subscriptionLoader");
    const content = document.getElementById("subscriptionContent");
    const refreshBtn = document.getElementById("refreshSubscriptionBtn");
    if (loader) loader.hidden = !loading;
    if (content) content.hidden = loading;
    if (refreshBtn) refreshBtn.disabled = loading;
  }

  function renderPortalAccessPills(accessFlags = {}) {
    const wrap = document.getElementById("subPortalAccessPills");
    if (!wrap) return;

    const portals = [
      { label: "Staff", unlocked: Boolean(accessFlags.basic) },
      { label: "Parent", unlocked: Boolean(accessFlags.standard) },
      { label: "Student", unlocked: Boolean(accessFlags.premium) },
      { label: "Library", unlocked: Boolean(accessFlags.premium) },
    ];

    wrap.innerHTML = portals
      .map(
        (portal) => `
          <span class="sub-portal-pill${portal.unlocked ? " is-unlocked" : ""}">
            <i class="fa-solid ${portal.unlocked ? "fa-circle-check" : "fa-lock"}" aria-hidden="true"></i>
            ${escapeText(portal.label)}
          </span>
        `,
      )
      .join("");
  }

  function renderTierCards(accessFlags, activePlanKey, isInTrialWindow) {
    const grid = document.getElementById("subTiersGrid");
    if (!grid) return;

    grid.innerHTML = TIER_DEFINITIONS.map((tier) => {
      const unlocked = Boolean(accessFlags[tier.key]);
      const isCurrentPlan = !isInTrialWindow && activePlanKey === tier.key;
      const badgeClass = isCurrentPlan
        ? "sub-tier-badge--current"
        : unlocked
          ? "sub-tier-badge--unlocked"
          : "sub-tier-badge--locked";
      const badgeIcon = unlocked ? "fa-circle-check" : "fa-lock";
      const badgeText = isCurrentPlan
        ? "Current Plan"
        : unlocked
          ? isInTrialWindow
            ? "Trial Unlocked"
            : "Unlocked"
          : "Locked";

      return `
        <article class="sub-tier-card${unlocked ? " is-unlocked" : ""}${isCurrentPlan ? " is-current" : ""}">
          <div class="sub-tier-top">
            <div class="sub-tier-title-wrap">
              <span class="sub-tier-icon" aria-hidden="true">
                <i class="fa-solid ${escapeText(tier.icon)}"></i>
              </span>
              <h3 class="sub-tier-name">${escapeText(tier.name)}</h3>
            </div>
            <span class="sub-tier-badge ${badgeClass}">
              <i class="fa-solid ${badgeIcon}" aria-hidden="true"></i>
              ${escapeText(badgeText)}
            </span>
          </div>
          <p class="sub-tier-summary">${escapeText(tier.summary)}</p>
          <ul class="sub-tier-features">
            ${tier.features.map((item) => `<li>${escapeText(item)}</li>`).join("")}
          </ul>
        </article>
      `;
    }).join("");
  }

  function renderHistoryTable(rows, readBlockedMessage) {
    const tbody = document.getElementById("subHistoryTableBody");
    const footerEl = document.getElementById("subHistoryFooter");
    const footerTextEl = document.getElementById("subHistoryFooterText");
    if (!tbody) return;

    if (readBlockedMessage) {
      if (footerEl) footerEl.hidden = true;
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sub-table-empty">${escapeText(readBlockedMessage)}</td>
        </tr>
      `;
      return;
    }

    const orderedRows = sortSubscriptionHistoryNewestFirst(rows);
    const isHistoryStream = orderedRows.some((row) => Boolean(row?.recorded_at));
    const latestId = isHistoryStream ? String(orderedRows[0]?.id || "") : "";
    const statusFilter = document.getElementById("subHistoryStatusFilter")?.value || "";
    const filtered = filterSubscriptionHistory(orderedRows, statusFilter);

    if (!filtered.length) {
      if (footerEl) footerEl.hidden = orderedRows.length === 0;
      if (footerTextEl && orderedRows.length > 0) {
        footerTextEl.textContent = `Showing 0 of ${orderedRows.length} subscription record${orderedRows.length === 1 ? "" : "s"}`;
      }
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sub-table-empty">
            ${orderedRows.length ? "No subscription records match the selected status filter." : "No subscription rows have been recorded for this school yet."}
          </td>
        </tr>
      `;
      return;
    }

    if (footerEl) footerEl.hidden = false;
    if (footerTextEl) {
      footerTextEl.textContent = statusFilter
        ? `Showing ${filtered.length} of ${orderedRows.length} subscription record${orderedRows.length === 1 ? "" : "s"}`
        : `Showing all ${orderedRows.length} subscription record${orderedRows.length === 1 ? "" : "s"}`;
    }

    tbody.innerHTML = filtered
      .map((row) => {
        const planRaw = String(row.plan || "unknown").trim().toLowerCase();
        const planText = PLAN_LABELS[planRaw] || (planRaw ? planRaw : "Unknown");
        const statusRaw = String(row.status || "unknown").trim().toLowerCase();
        const isSupersededSnapshot =
          isHistoryStream && latestId && String(row.id || "") !== latestId;
        const eventNote = formatSubscriptionEventSummary(row);
        const days = daysBetweenNowAnd(row.end_date);
        const remainingNote = isSupersededSnapshot
          ? eventNote || "Previous record"
          : [
              statusRaw === "active"
                ? formatDaysRemaining(days)
                : statusRaw === "expired"
                  ? "Expired"
                  : "Inactive",
              eventNote,
            ]
              .filter(Boolean)
              .join(" · ");
        const statusLabel = isSupersededSnapshot ? "Previous" : statusRaw;
        const pillClass = isSupersededSnapshot
          ? "sub-status-pill--superseded"
          : statusRaw === "active"
            ? days !== null && days < 0
              ? "sub-status-pill--expired"
              : days !== null && days <= 7
                ? "sub-status-pill--warning"
                : "sub-status-pill--active"
            : "sub-status-pill--expired";

        return `
          <tr>
            <td>
              <strong>${escapeText(planText)}</strong>
              ${eventNote ? `<span class="sub-history-event">${escapeText(eventNote)}</span>` : ""}
            </td>
            <td><span class="sub-status-pill ${pillClass}">${escapeText(statusLabel)}</span></td>
            <td>${escapeText(formatDateDisplay(row.start_date))}</td>
            <td>${escapeText(formatDateDisplay(row.end_date))}</td>
            <td>${escapeText(remainingNote)}</td>
            <td>${escapeText(formatDateDisplay(row.recorded_at || row.created_at))}</td>
          </tr>
        `;
      })
      .join("");
  }

  async function requireActiveAdmin() {
    const authCtx = await window.getAuthContext?.();
    const profile = authCtx?.profile;
    if (!authCtx?.user || !profile) {
      window.location.replace("/index.html?error=profile_unavailable");
      return null;
    }
    if (window.isAccountExplicitlyInactive?.(profile.status)) {
      await window.forceLogout?.();
      return null;
    }

    const role = String(profile.role || "").trim().toLowerCase();
    if (role !== "admin" || !profile.school_id) {
      window.location.replace("/html/dashboard.html?error=access_denied");
      return null;
    }

    return {
      user: authCtx.user,
      profile,
      schoolId: profile.school_id,
    };
  }

  async function checkTierAccess(schoolId) {
    const tiers = ["basic", "standard", "premium"];
    const results = await Promise.all(
      tiers.map(async (tier) => {
        const { data, error } = await window.supabaseClient.rpc("check_school_access", {
          target_school_id: schoolId,
          required_tier: tier,
        });
        if (error) {
          console.warn(`check_school_access(${tier}) failed:`, error.message);
          return [tier, false];
        }
        return [tier, data === true];
      }),
    );
    return Object.fromEntries(results);
  }

  async function loadSubscriptionDetails() {
    if (!window.supabaseClient) {
      showNotice("Database client is not initialized. Refresh the page and try again.", "error");
      return;
    }

    setLoadingState(true);
    showNotice("");

    try {
      const ctx = await requireActiveAdmin();
      if (!ctx) return;

      const schoolId = ctx.schoolId;

      const [schoolRes, subsRes, historyRes, settingsRes, runtimeConfig, accessFlags] = await Promise.all([
        window.supabaseClient
          .from("schools")
          .select("id, school_name, code, status, created_at")
          .eq("id", schoolId)
          .maybeSingle(),
        window.supabaseClient
          .from("subscriptions")
          .select("id, school_id, plan, status, start_date, end_date, created_at")
          .eq("school_id", schoolId)
          .order("end_date", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false }),
        window.supabaseClient
          .from("subscription_history")
          .select(
            "id, subscription_id, school_id, event_type, plan, previous_plan, status, previous_status, start_date, end_date, recorded_at",
          )
          .eq("school_id", schoolId)
          .order("recorded_at", { ascending: false })
          .order("id", { ascending: false }),
        window.supabaseClient
          .from("cp_platform_settings")
          .select("*")
          .eq("id", "global")
          .maybeSingle(),
        window.getPlatformRuntimeConfig ? window.getPlatformRuntimeConfig() : Promise.resolve(null),
        checkTierAccess(schoolId),
      ]);

      if (schoolRes.error) throw schoolRes.error;
      const school = schoolRes.data || {};
      const cfg =
        runtimeConfig && typeof runtimeConfig === "object"
          ? runtimeConfig
          : settingsRes.data || {};
      const parsedTrialDays = Number(cfg.default_trial_days);
      const trialDays = Number.isFinite(parsedTrialDays) && parsedTrialDays > 0 ? parsedTrialDays : 30;
      const parsedRenewalDays = Number.parseInt(cfg.renewal_warning_days, 10);
      const renewalWarningDays = Math.max(
        1,
        Math.min(90, Number.isFinite(parsedRenewalDays) ? parsedRenewalDays : 7),
      );
      const parsedGraceDays = Number.parseInt(cfg.grace_period_days, 10);
      const gracePeriodDays = Math.max(
        0,
        Math.min(60, Number.isFinite(parsedGraceDays) ? parsedGraceDays : 0),
      );
      const autoDeactivateExpired = cfg.auto_deactivate_expired_schools !== false;

      let subscriptions = [];
      let subsReadWarning = "";
      if (subsRes.error) {
        const msg = String(subsRes.error.message || "").toLowerCase();
        if (
          subsRes.error.code === "42501" ||
          msg.includes("row-level security") ||
          msg.includes("permission")
        ) {
          subsReadWarning =
            "Subscription history rows are currently restricted by database RLS. Apply migration 20261229000000_admin_read_own_school_subscriptions.sql to let school admins read their own subscription rows.";
        } else {
          throw subsRes.error;
        }
      } else {
        subscriptions = Array.isArray(subsRes.data) ? subsRes.data : [];
      }

      let subscriptionHistory = [];
      if (historyRes?.error) {
        const histCode = String(historyRes.error.code || "");
        const histMsg = String(historyRes.error.message || "").toLowerCase();
        const isMissingHistory =
          histCode === "42P01" ||
          histCode === "PGRST205" ||
          histCode === "42501" ||
          histMsg.includes("does not exist") ||
          histMsg.includes("could not find");
        if (!isMissingHistory) {
          console.warn("Could not load subscription_history:", historyRes.error.message);
        }
      } else {
        subscriptionHistory = Array.isArray(historyRes?.data) ? historyRes.data : [];
      }
      const historyRows = sortSubscriptionHistoryNewestFirst(
        subscriptionHistory.length ? subscriptionHistory : subscriptions,
      );

      const resolvedWindow = resolveSubscriptionWindow({
        school,
        subscriptions,
        trialDays,
        renewalWarningDays,
      });
      const {
        activeSub,
        latestSub,
        rawPlan,
        effectiveTrialEndDate,
        trialDaysRemaining,
        isInTrialWindow,
        autoTrialBonusActive,
        relevantStartDate,
        relevantEndDate,
        relevantDaysLeft,
        badgeLabel,
        badgeClass,
      } = resolvedWindow;

      const effectiveTier = accessFlags.premium
        ? "Premium"
        : accessFlags.standard
          ? "Standard"
          : accessFlags.basic
            ? "Basic"
            : "None (Locked)";

      const planHeadingEl = document.getElementById("subPlanHeading");
      const planSummaryEl = document.getElementById("subPlanSummary");
      const statusBadgeEl = document.getElementById("subStatusBadge");
      const effectiveTierEl = document.getElementById("subEffectiveTier");
      const periodEndEl = document.getElementById("subPeriodEnd");
      const daysRemainingEl = document.getElementById("subDaysRemaining");

      const runtimePlatformName =
        String(
          cfg.platform_name ||
            (typeof window.getPlatformBrandName === "function"
              ? window.getPlatformBrandName({ short: true })
              : "") ||
            "T-HUB",
        )
          .replace(/\s+Platform$/i, "")
          .trim() || "T-HUB";
      let displayPlanTitle = "No Active Plan";
      let displayPlanDesc =
        `No active paid subscription was found for this school. Contact your ${runtimePlatformName} Control Panel administrator to activate or renew a plan.`;

      if (activeSub && rawPlan === "trial") {
        displayPlanTitle = `${trialDays}-Day Free Trial`;
        displayPlanDesc = effectiveTrialEndDate
          ? `Your school's active trial plan grants ${effectiveTier} tier access until ${formatDateDisplay(activeSub.end_date || effectiveTrialEndDate)}.`
          : `Your school is on its ${trialDays}-day free trial across Basic, Standard, and Premium portals.`;
      } else if (isInTrialWindow && !activeSub) {
        displayPlanTitle = `${trialDays}-Day Automatic Free Trial`;
        displayPlanDesc = `Your school is within ${trialDays} days of creation, so Basic, Standard, and Premium portals are unlocked automatically until ${formatDateDisplay(effectiveTrialEndDate)}.`;
      } else if (activeSub) {
        const planTitle = PLAN_LABELS[rawPlan] || rawPlan || "Active Subscription";
        displayPlanTitle = planTitle;
        displayPlanDesc = `Your school's active ${planTitle} grants ${effectiveTier} tier access across ${runtimePlatformName} portals.`;
      } else if (rawPlan) {
        displayPlanTitle = `${PLAN_LABELS[rawPlan] || rawPlan} (${latestSub.status || "Expired"})`;
      }

      if (planHeadingEl) planHeadingEl.textContent = displayPlanTitle;
      if (planSummaryEl) planSummaryEl.textContent = displayPlanDesc;
      if (statusBadgeEl) {
        statusBadgeEl.className = `sub-status-pill ${badgeClass}`;
        statusBadgeEl.textContent = badgeLabel;
      }
      if (effectiveTierEl) {
        effectiveTierEl.textContent =
          isInTrialWindow || (activeSub && rawPlan === "trial")
            ? `${effectiveTier} (Trial)`
            : effectiveTier;
      }

      if (periodEndEl) periodEndEl.textContent = formatDateDisplay(activeSub?.end_date || latestSub?.end_date || relevantEndDate);
      if (daysRemainingEl) daysRemainingEl.textContent = formatDaysRemaining(relevantDaysLeft);

      const progressInfo = computeWindowProgress(relevantStartDate, relevantEndDate);
      const progressLabelEl = document.getElementById("subWindowProgressLabel");
      const progressPctEl = document.getElementById("subWindowProgressPct");
      const progressFillEl = document.getElementById("subWindowProgressFill");
      if (progressLabelEl) progressLabelEl.textContent = progressInfo.label;
      if (progressPctEl) progressPctEl.textContent = `${progressInfo.percent}%`;
      if (progressFillEl) {
        progressFillEl.style.width = `${progressInfo.percent}%`;
        progressFillEl.className = `sub-progress-fill${progressInfo.tone ? ` ${progressInfo.tone}` : ""}`;
      }

      const kpiSummary = summarizeSubscriptionState({
        school,
        accessFlags,
        subscriptions,
        subscriptionHistory: historyRows,
        trialDays,
        isInTrialWindow,
        trialDaysRemaining,
      });

      const historyChipEl = document.getElementById("subHistoryCountChip");
      const kpiUnlockedEl = document.getElementById("subKpiUnlocked");
      const kpiUnlockedSubEl = document.getElementById("subKpiUnlockedSub");
      const kpiTrialEl = document.getElementById("subKpiTrial");
      const kpiTrialSubEl = document.getElementById("subKpiTrialSub");
      const kpiRecordsEl = document.getElementById("subKpiRecords");
      const kpiRecordsSubEl = document.getElementById("subKpiRecordsSub");
      const kpiCompCard = document.getElementById("subKpiComplianceCard");
      const kpiCompEl = document.getElementById("subKpiCompliance");
      const kpiCompSubEl = document.getElementById("subKpiComplianceSub");

      if (historyChipEl) {
        historyChipEl.textContent = `${kpiSummary.totalRecordsCount} Record${kpiSummary.totalRecordsCount === 1 ? "" : "s"}`;
      }
      if (kpiUnlockedEl) kpiUnlockedEl.textContent = `${kpiSummary.unlockedTierCount} of 3`;
      if (kpiUnlockedSubEl) kpiUnlockedSubEl.textContent = kpiSummary.unlockedSummary;
      if (kpiTrialEl) kpiTrialEl.textContent = kpiSummary.trialSummary;
      if (kpiTrialSubEl) kpiTrialSubEl.textContent = kpiSummary.trialSub;
      if (kpiRecordsEl) kpiRecordsEl.textContent = String(kpiSummary.totalRecordsCount);
      if (kpiRecordsSubEl) {
        kpiRecordsSubEl.textContent = `${kpiSummary.activeRecordsCount} active · ${kpiSummary.pastRecordsCount} past`;
      }
      if (kpiCompCard) {
        kpiCompCard.classList.toggle("is-healthy", kpiSummary.isSchoolActive);
      }
      if (kpiCompEl) kpiCompEl.textContent = kpiSummary.complianceLabel;
      if (kpiCompSubEl) kpiCompSubEl.textContent = kpiSummary.complianceSub;

      const schoolNameEl = document.getElementById("subSchoolName");
      const schoolCodeEl = document.getElementById("subSchoolCode");
      const copyCodeBtn = document.getElementById("subCopyCodeBtn");
      const schoolStatusEl = document.getElementById("subSchoolStatus");
      const trialEndsEl = document.getElementById("subTrialEndsAt");
      const supportEmailEl = document.getElementById("subSupportEmail");

      cachedSchoolCode = school.code || "";
      if (schoolNameEl) schoolNameEl.textContent = school.school_name || "Your School";
      if (schoolCodeEl) schoolCodeEl.textContent = cachedSchoolCode || "—";
      if (copyCodeBtn) copyCodeBtn.hidden = !cachedSchoolCode;
      if (schoolStatusEl) schoolStatusEl.textContent = school.status || "Active";
      if (trialEndsEl) {
        const displayTrialEnd = activeSub && rawPlan === "trial" && activeSub.end_date
          ? activeSub.end_date
          : effectiveTrialEndDate;
        trialEndsEl.textContent = effectiveTrialEndDate
          ? `${formatDateDisplay(displayTrialEnd)} (${isInTrialWindow ? "Active" : "Ended"})`
          : "—";
      }
      if (supportEmailEl) {
        const supportParts = [
          cfg.billing_email || cfg.support_email,
          cfg.support_phone,
          cfg.support_hours,
        ]
          .map((item) => String(item || "").trim())
          .filter(Boolean);
        supportEmailEl.textContent =
          supportParts.length > 0
            ? supportParts.join(" · ")
            : `Contact ${cfg.platform_name || "Control Panel"} Admin`;
      }

      const supportContactHint =
        [cfg.billing_email || cfg.support_email, cfg.support_phone]
          .map((item) => String(item || "").trim())
          .filter(Boolean)
          .join(" / ") || `your ${cfg.platform_name || "T-HUB"} Control Panel administrator`;

      const schoolStatusLower = String(school.status || "").trim().toLowerCase();
      if (schoolStatusLower !== "active") {
        showNotice(
          `Your school status is currently "${school.status}". Creating, editing, deleting, importing, and portal writes remain paused until reactivated in the Control Panel.`,
          "error",
        );
      } else if (subsReadWarning) {
        showNotice(subsReadWarning, "warning");
      } else if (relevantDaysLeft !== null && relevantDaysLeft <= renewalWarningDays) {
        const overdueMessage = autoDeactivateExpired
          ? gracePeriodDays > 0
            ? `Your latest subscription end date has passed (${gracePeriodDays}-day grace period applies before automatic school deactivation). Contact ${supportContactHint} to renew.`
            : `Your latest subscription end date has passed and automatic deactivation is enabled. Contact ${supportContactHint} immediately to renew.`
          : `Your latest subscription end date has passed. Contact ${supportContactHint} to renew.`;
        showNotice(
          relevantDaysLeft < 0
            ? overdueMessage
            : `Heads up: Your current period ends within the ${renewalWarningDays}-day renewal window (${formatDaysRemaining(relevantDaysLeft)}).`,
          "warning",
        );
      }

      cachedHistoryRows = historyRows;
      cachedHistoryBlockedMessage = subsReadWarning && !subscriptionHistory.length
        ? "Subscription history requires the admin SELECT policy."
        : "";

      renderPortalAccessPills(accessFlags);
      renderTierCards(accessFlags, rawPlan, isInTrialWindow);
      renderHistoryTable(cachedHistoryRows, cachedHistoryBlockedMessage);
    } catch (error) {
      console.error("Failed to load subscription details:", error);
      showNotice(
        error?.message || "Could not load subscription details. Please refresh and try again.",
        "error",
      );
      if (typeof window.showToast === "function") {
        window.showToast("Could not load subscription details.", "error");
      }
    } finally {
      setLoadingState(false);
    }
  }

  function initSubscriptionPage() {
    document
      .getElementById("refreshSubscriptionBtn")
      ?.addEventListener("click", loadSubscriptionDetails);

    document
      .getElementById("subHistoryStatusFilter")
      ?.addEventListener("change", () => {
        renderHistoryTable(cachedHistoryRows, cachedHistoryBlockedMessage);
      });

    document
      .getElementById("subCopyCodeBtn")
      ?.addEventListener("click", async () => {
        if (!cachedSchoolCode) return;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(cachedSchoolCode);
            window.showToast?.("School code copied to clipboard.", "success");
          } else {
            window.showToast?.(`School Code: ${cachedSchoolCode}`, "info");
          }
        } catch {
          window.showToast?.(`School Code: ${cachedSchoolCode}`, "info");
        }
      });

    loadSubscriptionDetails();
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initSubscriptionPage);
  }
})();
