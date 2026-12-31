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
    trial: "30-Day Trial",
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
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function daysBetweenNowAnd(targetValue) {
    if (!targetValue) return null;
    const parsed = new Date(targetValue);
    if (Number.isNaN(parsed.getTime())) return null;
    const diffMs = parsed.getTime() - Date.now();
    return Math.ceil(diffMs / 86_400_000);
  }

  function formatDaysRemaining(days) {
    if (days === null || !Number.isFinite(days)) return "Open / Not set";
    if (days > 1) return `${days} days left`;
    if (days === 1) return "1 day left";
    if (days === 0) return "Expires today";
    const overdue = Math.abs(days);
    return overdue === 1 ? "Expired 1 day ago" : `Expired ${overdue} days ago`;
  }

  function filterSubscriptionHistory(rows = [], statusFilter = "") {
    const list = Array.isArray(rows) ? rows : [];
    const filter = String(statusFilter || "").trim().toLowerCase();
    if (!filter) return list;
    return list.filter((row) => {
      const status = String(row?.status || "").trim().toLowerCase();
      if (filter === "active") return status === "active";
      return status !== "active";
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
    trialDays = 30,
    isInTrialWindow = false,
    trialDaysRemaining = null,
  } = {}) {
    const flags = accessFlags || {};
    const rows = Array.isArray(subscriptions) ? subscriptions : [];
    const unlockedTierCount = ["basic", "standard", "premium"].filter(
      (tier) => flags[tier] === true,
    ).length;

    const activeRecordsCount = rows.filter(
      (row) => String(row?.status || "").trim().toLowerCase() === "active",
    ).length;
    const pastRecordsCount = Math.max(rows.length - activeRecordsCount, 0);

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
        ? `${formatDaysRemaining(trialDaysRemaining)} (${trialDays}-day grace)`
        : `${trialDays}-day trial window closed`,
      totalRecordsCount: rows.length,
      activeRecordsCount,
      pastRecordsCount,
      complianceLabel: isSchoolActive ? "Verified Active" : String(school?.status || "Inactive"),
      complianceSub: isSchoolActive
        ? "Tenant writes enabled"
        : "Read-only guard active",
      isSchoolActive,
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

    const statusFilter = document.getElementById("subHistoryStatusFilter")?.value || "";
    const filtered = filterSubscriptionHistory(rows, statusFilter);

    if (!filtered.length) {
      if (footerEl) footerEl.hidden = rows.length === 0;
      if (footerTextEl && rows.length > 0) {
        footerTextEl.textContent = `Showing 0 of ${rows.length} subscription record${rows.length === 1 ? "" : "s"}`;
      }
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sub-table-empty">
            ${rows.length ? "No subscription records match the selected status filter." : "No subscription rows have been recorded for this school yet."}
          </td>
        </tr>
      `;
      return;
    }

    if (footerEl) footerEl.hidden = false;
    if (footerTextEl) {
      footerTextEl.textContent = statusFilter
        ? `Showing ${filtered.length} of ${rows.length} subscription record${rows.length === 1 ? "" : "s"}`
        : `Showing all ${rows.length} subscription record${rows.length === 1 ? "" : "s"}`;
    }

    tbody.innerHTML = filtered
      .map((row) => {
        const planRaw = String(row.plan || "unknown").trim().toLowerCase();
        const planText = PLAN_LABELS[planRaw] || (planRaw ? planRaw : "Unknown");
        const statusRaw = String(row.status || "unknown").trim().toLowerCase();
        const days = daysBetweenNowAnd(row.end_date);
        const remainingNote =
          statusRaw === "active"
            ? formatDaysRemaining(days)
            : statusRaw === "expired"
              ? "Expired"
              : "Inactive";
        const pillClass =
          statusRaw === "active"
            ? days !== null && days < 0
              ? "sub-status-pill--expired"
              : days !== null && days <= 7
                ? "sub-status-pill--warning"
                : "sub-status-pill--active"
            : "sub-status-pill--expired";

        return `
          <tr>
            <td><strong>${escapeText(planText)}</strong></td>
            <td><span class="sub-status-pill ${pillClass}">${escapeText(statusRaw)}</span></td>
            <td>${escapeText(formatDateDisplay(row.start_date))}</td>
            <td>${escapeText(formatDateDisplay(row.end_date))}</td>
            <td>${escapeText(remainingNote)}</td>
            <td>${escapeText(formatDateDisplay(row.created_at))}</td>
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

      const [schoolRes, subsRes, settingsRes, runtimeConfig, accessFlags] = await Promise.all([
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
      const trialDays = Number(cfg.default_trial_days) || 30;
      const renewalWarningDays = Math.max(
        1,
        Math.min(90, Number.parseInt(cfg.renewal_warning_days, 10) || 14),
      );
      const gracePeriodDays = Math.max(
        0,
        Math.min(60, Number.parseInt(cfg.grace_period_days, 10) || 3),
      );
      const autoDeactivateExpired = cfg.auto_deactivate_expired_schools !== false;

      const schoolCreatedAt = school.created_at ? new Date(school.created_at) : null;
      const trialEndsDate =
        schoolCreatedAt && !Number.isNaN(schoolCreatedAt.getTime())
          ? new Date(schoolCreatedAt.getTime() + trialDays * 86_400_000)
          : null;
      const trialDaysRemaining = trialEndsDate ? daysBetweenNowAnd(trialEndsDate) : null;
      const isInTrialWindow = Boolean(
        trialEndsDate && Date.now() <= trialEndsDate.getTime(),
      );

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

      const activeSub =
        subscriptions.find((row) => String(row.status || "").toLowerCase() === "active") || null;
      const latestSub = activeSub || subscriptions[0] || null;
      const rawPlan = String(latestSub?.plan || "").trim().toLowerCase();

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

      const activeSubEndDate = activeSub?.end_date ? new Date(activeSub.end_date) : null;
      const latestSubEndDate = latestSub?.end_date ? new Date(latestSub.end_date) : null;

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
      let badgeLabel = "Inactive";
      let badgeClass = "sub-status-pill--expired";

      if (isInTrialWindow) {
        if (activeSub && rawPlan && rawPlan !== "trial") {
          displayPlanTitle = `${PLAN_LABELS[rawPlan] || rawPlan} (Trial Bonus Active)`;
          displayPlanDesc = `Your school has an active ${PLAN_LABELS[rawPlan] || rawPlan} and is within ${trialDays} days of creation, so all tiers remain unlocked until ${formatDateDisplay(trialEndsDate)}.`;
        } else {
          displayPlanTitle = `${trialDays}-Day Automatic Free Trial`;
          displayPlanDesc = `Your school is within ${trialDays} days of creation, so Basic, Standard, and Premium portals are unlocked automatically until ${formatDateDisplay(trialEndsDate)}.`;
        }
        badgeLabel = "Trial Active";
        badgeClass = "sub-status-pill--trial";
      } else if (activeSub) {
        displayPlanTitle = PLAN_LABELS[rawPlan] || rawPlan || "Active Subscription";
        displayPlanDesc = `Your school's active ${displayPlanTitle} grants ${effectiveTier} tier access across ${runtimePlatformName} portals.`;
        const subDays = daysBetweenNowAnd(activeSub.end_date);
        if (subDays !== null && subDays < 0) {
          badgeLabel = "Renewal Overdue";
          badgeClass = "sub-status-pill--expired";
        } else if (subDays !== null && subDays <= renewalWarningDays) {
          badgeLabel = "Expiring Soon";
          badgeClass = "sub-status-pill--warning";
        } else {
          badgeLabel = "Active";
          badgeClass = "sub-status-pill--active";
        }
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
        effectiveTierEl.textContent = isInTrialWindow
          ? `${effectiveTier} (Trial)`
          : effectiveTier;
      }

      const relevantEndDate = isInTrialWindow
        ? activeSub && rawPlan && rawPlan !== "trial" && activeSubEndDate
          ? activeSubEndDate
          : trialEndsDate
        : latestSubEndDate || trialEndsDate;
      const relevantStartDate = isInTrialWindow
        ? schoolCreatedAt
        : activeSub?.start_date || latestSub?.start_date || schoolCreatedAt;
      const relevantDaysLeft = relevantEndDate ? daysBetweenNowAnd(relevantEndDate) : null;

      if (periodEndEl) periodEndEl.textContent = formatDateDisplay(relevantEndDate);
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
        trialEndsEl.textContent = trialEndsDate
          ? `${formatDateDisplay(trialEndsDate)} (${isInTrialWindow ? "Active" : "Ended"})`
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

      cachedHistoryRows = subscriptions;
      cachedHistoryBlockedMessage = subsReadWarning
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
