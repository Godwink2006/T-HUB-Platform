(function () {
  "use strict";

  const TIER_DEFINITIONS = [
    {
      key: "basic",
      name: "Basic",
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
    if (loader) loader.hidden = !loading;
    if (content) content.hidden = loading;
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
            <h3 class="sub-tier-name">${escapeText(tier.name)}</h3>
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
    if (!tbody) return;

    if (readBlockedMessage) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sub-table-empty">${escapeText(readBlockedMessage)}</td>
        </tr>
      `;
      return;
    }

    if (!rows.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="sub-table-empty">
            No subscription rows have been recorded for this school yet.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = rows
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

      const [schoolRes, subsRes, settingsRes, accessFlags] = await Promise.all([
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
          .select("platform_name, support_email, default_trial_days")
          .eq("id", "global")
          .maybeSingle(),
        checkTierAccess(schoolId),
      ]);

      if (schoolRes.error) throw schoolRes.error;
      const school = schoolRes.data || {};
      const trialDays = Number(settingsRes.data?.default_trial_days) || 30;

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
        if (subsRes.error.code === "42501" || msg.includes("row-level security") || msg.includes("permission")) {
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

      let displayPlanTitle = "No Active Plan";
      let displayPlanDesc =
        "No active paid subscription was found for this school. Contact your T-HUB Control Panel administrator to activate or renew a plan.";
      let badgeLabel = "Inactive";
      let badgeClass = "sub-status-pill--expired";

      if (isInTrialWindow) {
        if (activeSub && rawPlan && rawPlan !== "trial") {
          displayPlanTitle = `${PLAN_LABELS[rawPlan] || rawPlan} (Trial Bonus Active)`;
          displayPlanDesc = `Your school has an active ${PLAN_LABELS[rawPlan] || rawPlan} and is within 30 days of creation, so all tiers remain unlocked until ${formatDateDisplay(trialEndsDate)}.`;
        } else {
          displayPlanTitle = `${trialDays}-Day Automatic Free Trial`;
          displayPlanDesc = `Your school is within ${trialDays} days of creation, so Basic, Standard, and Premium portals are unlocked automatically until ${formatDateDisplay(trialEndsDate)}.`;
        }
        badgeLabel = "Trial Active";
        badgeClass = "sub-status-pill--trial";
      } else if (activeSub) {
        displayPlanTitle = PLAN_LABELS[rawPlan] || rawPlan || "Active Subscription";
        displayPlanDesc = `Your school's active ${displayPlanTitle} grants ${effectiveTier} tier access across T-HUB portals.`;
        const subDays = daysBetweenNowAnd(activeSub.end_date);
        if (subDays !== null && subDays < 0) {
          badgeLabel = "Renewal Overdue";
          badgeClass = "sub-status-pill--expired";
        } else if (subDays !== null && subDays <= 7) {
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

      // When on a trial subscription, anchor the hero countdown/date to the
      // 30-day automatic trial window enforced by check_school_access so all
      // trial dates match cleanly; paid plans use the subscription's end_date.
      const relevantEndDate = isInTrialWindow
        ? activeSub && rawPlan && rawPlan !== "trial" && activeSubEndDate
          ? activeSubEndDate
          : trialEndsDate
        : latestSubEndDate || trialEndsDate;
      const relevantDaysLeft = relevantEndDate ? daysBetweenNowAnd(relevantEndDate) : null;

      if (periodEndEl) periodEndEl.textContent = formatDateDisplay(relevantEndDate);
      if (daysRemainingEl) daysRemainingEl.textContent = formatDaysRemaining(relevantDaysLeft);

      const schoolNameEl = document.getElementById("subSchoolName");
      const schoolCodeEl = document.getElementById("subSchoolCode");
      const schoolStatusEl = document.getElementById("subSchoolStatus");
      const trialEndsEl = document.getElementById("subTrialEndsAt");
      const supportEmailEl = document.getElementById("subSupportEmail");

      if (schoolNameEl) schoolNameEl.textContent = school.school_name || "Your School";
      if (schoolCodeEl) schoolCodeEl.textContent = school.code || "—";
      if (schoolStatusEl) schoolStatusEl.textContent = school.status || "Active";
      if (trialEndsEl) {
        trialEndsEl.textContent = trialEndsDate
          ? `${formatDateDisplay(trialEndsDate)} (${isInTrialWindow ? "Active" : "Ended"})`
          : "—";
      }
      if (supportEmailEl) {
        supportEmailEl.textContent =
          settingsRes.data?.support_email || "Contact Control Panel Admin";
      }

      const schoolStatusLower = String(school.status || "").trim().toLowerCase();
      if (schoolStatusLower !== "active") {
        showNotice(
          `Your school status is currently "${school.status}". Creating, editing, deleting, importing, and portal writes remain paused until reactivated in the Control Panel.`,
          "error",
        );
      } else if (subsReadWarning) {
        showNotice(subsReadWarning, "warning");
      } else if (relevantDaysLeft !== null && relevantDaysLeft <= 7) {
        showNotice(
          relevantDaysLeft < 0
            ? "Your latest subscription end date has passed. Contact your Control Panel administrator to renew and avoid automatic school deactivation."
            : `Heads up: Your current period ends soon (${formatDaysRemaining(relevantDaysLeft)}).`,
          "warning",
        );
      }

      renderTierCards(accessFlags, rawPlan, isInTrialWindow);
      renderHistoryTable(subscriptions, subsReadWarning ? "Subscription history requires the admin SELECT policy." : "");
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
    loadSubscriptionDetails();
  }

  document.addEventListener("DOMContentLoaded", initSubscriptionPage);
})();
