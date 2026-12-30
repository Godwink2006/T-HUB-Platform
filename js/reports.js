/**
 * reports.js
 * Controls the main Reports Hub dashboard.
 */

function matchesReportCardFilter(cardData = {}, query = "", category = "all") {
  const normalizedCat = String(category || "all").trim().toLowerCase();
  const cardCat = String(cardData.category || "").trim().toLowerCase();
  if (normalizedCat !== "all" && cardCat !== normalizedCat) {
    return false;
  }

  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (!normalizedQuery) return true;

  const haystack = [cardData.title, cardData.description, cardData.search]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(normalizedQuery);
}

async function safeReportQuery(queryPromise) {
  try {
    const res = await queryPromise;
    return res?.error ? null : (res?.data ?? null);
  } catch (_err) {
    return null;
  }
}

let activeReportsCategory = "all";

function filterReportCards() {
  const grid = document.getElementById("reportCardsGrid");
  if (!grid) return;
  const cards = [...grid.querySelectorAll(".report-card")];

  cards.forEach((card) => {
    const matches = matchesReportCardFilter(
      {
        category: card.dataset.category || "",
        title: card.querySelector("h4")?.textContent || "",
        description: card.querySelector("p")?.textContent || "",
        search: card.dataset.search || "",
      },
      "",
      activeReportsCategory,
    );
    card.hidden = !matches;
  });
}

function bindReportsHubControls() {
  const tabs = document.querySelectorAll(".rep-tab-btn[data-report-category]");
  tabs.forEach((tab) => {
    if (tab.dataset.repBound) return;
    tab.dataset.repBound = "true";
    tab.addEventListener("click", () => {
      activeReportsCategory = tab.dataset.reportCategory || "all";
      tabs.forEach((btn) =>
        btn.classList.toggle("is-active", btn === tab),
      );
      filterReportCards();
    });
  });
}

function updateReportsOverviewUI(role = "", stats = {}) {
  const roleChip = document.getElementById("reportsRoleChip");
  const termChip = document.getElementById("reportsTermChip");

  if (roleChip) {
    const normalized = String(role || "").trim();
    if (normalized) {
      roleChip.textContent =
        normalized.charAt(0).toUpperCase() + normalized.slice(1);
      roleChip.hidden = false;
    } else {
      roleChip.hidden = true;
    }
  }

  if (termChip) {
    const chipParts = [stats.yearLabel, stats.termName].filter(Boolean);
    termChip.textContent = chipParts.join(" · ");
    termChip.hidden = chipParts.length === 0;
  }
}

async function loadReportsOverviewStats(schoolId) {
  const client = window.supabaseClient;
  if (!client || !schoolId) return {};

  const activeYear = await safeReportQuery(
    client
      .from("academic_years")
      .select("id, year_label")
      .eq("school_id", schoolId)
      .ilike("status", "active")
      .limit(1)
      .maybeSingle(),
  );

  let termQuery = client
    .from("terms")
    .select("id, name")
    .eq("school_id", schoolId)
    .ilike("status", "active")
    .limit(1);
  if (activeYear?.id) {
    termQuery = termQuery.eq("academic_year_id", activeYear.id);
  }
  const activeTerm = await safeReportQuery(termQuery.maybeSingle());

  return {
    yearLabel: activeYear?.year_label || "",
    termName: activeTerm?.name || "",
  };
}

async function initReportsHub() {
  try {
    bindReportsHubControls();
    filterReportCards();

    const authCtx = await ReportsCommon.initAuth();
    if (!authCtx) return;

    const schoolNameEl = document.querySelector(".sidebar-school-name");
    if (schoolNameEl && authCtx.school?.name) {
      schoolNameEl.textContent = authCtx.school.name;
      schoolNameEl.removeAttribute("hidden");
    }

    const role = (authCtx.profile?.role || "").toLowerCase();
    const isLibrarian = role === "librarian";

    document.querySelectorAll(".report-card").forEach((card) => {
      const title = card.querySelector("h4")?.textContent.toLowerCase() || "";
      card.classList.toggle("is-dimmed", isLibrarian && !title.includes("library"));
    });

    updateReportsOverviewUI(role, {});
    const schoolId = authCtx.profile?.school_id || null;
    const stats = await loadReportsOverviewStats(schoolId);
    updateReportsOverviewUI(role, stats);
  } catch (err) {
    console.error("Reports page initialization error:", err);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    window.bindPageRefreshButton?.("refreshReportsBtn", async () => {
      await initReportsHub();
    });
    void initReportsHub();
  });
}
