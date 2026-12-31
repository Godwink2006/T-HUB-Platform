let activeSettingsCategory = "all";
let clearDataDialogTrigger = null;

function normalizeSettingsRoleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  const labels = {
    admin: "Administrator",
    accountant: "Accountant",
    teacher: "Teacher",
    librarian: "Librarian",
    receptionist: "Receptionist",
  };
  return labels[key] || "Staff";
}

function normalizeSettingsScopeDescription(role) {
  const key = String(role || "").trim().toLowerCase();
  if (key === "admin") return "Full school setup, billing, and user controls";
  if (key === "accountant") return "Fee structures, school profile, docs, and alerts";
  return "Profile, user guides, device alerts, and sign-out";
}

function matchesSettingCardFilter(card = {}, query = "", category = "all") {
  const selectedCategory = String(category || "all").trim().toLowerCase() || "all";
  const cardCategory = String(card.category || "").trim().toLowerCase();
  if (selectedCategory !== "all" && cardCategory !== selectedCategory) {
    return false;
  }

  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (!normalizedQuery) return true;

  const haystack = [
    card.title,
    card.description,
    card.actionLabel,
    card.categoryLabel,
    card.category,
    card.keywords,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(normalizedQuery);
}

function summarizeSettingsCards(cards = [], role = "staff") {
  const byCategory = {
    academic: 0,
    school: 0,
    compliance: 0,
    device: 0,
  };

  cards.forEach((card) => {
    const key = String(card?.category || "").trim().toLowerCase();
    if (key in byCategory) {
      byCategory[key] += 1;
    }
  });

  return {
    total: cards.length,
    byCategory,
    roleLabel: normalizeSettingsRoleLabel(role),
    scopeSummary: normalizeSettingsScopeDescription(role),
  };
}

function collectRenderedSettingCards(containerEl) {
  if (!containerEl) return [];
  return Array.from(containerEl.querySelectorAll(".setting-card")).map((el) => ({
    el,
    category: el.dataset.category || "",
    categoryLabel: el.querySelector(".set-card-badge")?.textContent?.trim() || "",
    title: el.querySelector("h4")?.textContent?.trim() || "",
    description: el.querySelector("p")?.textContent?.trim() || "",
    actionLabel: el.querySelector(".manage-btn")?.textContent?.trim() || "",
    keywords: el.dataset.search || "",
  }));
}

function syncSettingsCategoryTabs(byCategory) {
  const tabButtons = Array.from(
    document.querySelectorAll("#settingsCategoryTabs .set-tab-btn"),
  );
  if (tabButtons.length === 0) return;

  const activeCategoryCount =
    activeSettingsCategory === "all"
      ? 1
      : byCategory[activeSettingsCategory] || 0;
  if (activeCategoryCount === 0) {
    activeSettingsCategory = "all";
  }

  tabButtons.forEach((button) => {
    const category = button.dataset.settingsCategory || "all";
    const count = category === "all" ? 1 : byCategory[category] || 0;
    button.hidden = category !== "all" && count === 0;
    const isActive = category === activeSettingsCategory;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-selected", String(isActive));
  });
}

function applySettingsFilters() {
  const containerEl = document.getElementById("settingsContainer");
  if (!containerEl) return;

  const cards = collectRenderedSettingCards(containerEl);
  cards.forEach((card) => {
    card.el.hidden = !matchesSettingCardFilter(
      card,
      "",
      activeSettingsCategory,
    );
  });
}

function bindSettingsFilterControls() {
  const tabsContainer = document.getElementById("settingsCategoryTabs");
  if (tabsContainer && !tabsContainer.dataset.bound) {
    tabsContainer.dataset.bound = "true";
    tabsContainer.addEventListener("click", (event) => {
      const button = event.target.closest(".set-tab-btn");
      if (!button || button.hidden) return;
      activeSettingsCategory = button.dataset.settingsCategory || "all";
      tabsContainer.querySelectorAll(".set-tab-btn").forEach((tab) => {
        const isActive = tab === button;
        tab.classList.toggle("is-active", isActive);
        tab.setAttribute("aria-selected", String(isActive));
      });
      applySettingsFilters();
    });
  }
}

async function resolveSettingsAuth(forceRefresh = false) {
  if (typeof window.getAuthContext === "function") {
    const ctx = await window.getAuthContext(forceRefresh);
    if (ctx?.user && ctx?.profile) return ctx;
  }

  const {
    data: { user },
    error: userError,
  } = await supabaseClient.auth.getUser();
  if (userError || !user) return null;

  const { data: profile, error: profileError } = await supabaseClient
    .from("profiles")
    .select("role, school_id")
    .eq("id", user.id)
    .single();

  if (profileError) {
    console.error("Error fetching user role:", profileError);
  }
  return { user, profile: profile || null };
}

async function initSettingsPage(options = {}) {
  const skeletonEl = document.getElementById("settingsSkeleton");
  const containerEl = document.getElementById("settingsContainer");

  try {
    const authCtx = await resolveSettingsAuth(options === true || options?.refresh === true);
    if (!authCtx?.user) {
      console.warn("No authenticated user found.");
      return;
    }

    const userRole = authCtx.profile?.role;
    const isAdmin = userRole === "admin";
    const isAccountant = userRole === "accountant";

    if (containerEl) {
      const allCardsHTML = `
        ${
          isAdmin
            ? `
        <div
          id="nav-semesters"
          class="setting-card"
          data-category="academic"
          data-search="semester term calendar schedule dates"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--blue" aria-hidden="true">
                <i class="fa-solid fa-calendar-days"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Semester</h4>
            <p>Create and manage Semesters.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-layer-group" aria-hidden="true"></i> Term dates &amp; active session
            </span>
            <button type="button" data-nav="semester.html" class="manage-btn">
              Manage Semesters <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-academic-years"
          class="setting-card"
          data-category="academic"
          data-search="academic year session calendar promotion"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--indigo" aria-hidden="true">
                <i class="fa-solid fa-calendar"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Academic Year</h4>
            <p>Create and manage Academic Year.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> School year lifecycle
            </span>
            <button type="button" data-nav="academic-year.html" class="manage-btn">
              Manage Academic Year <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-system-users"
          class="setting-card"
          data-category="school"
          data-search="users staff accounts roles permissions login parent teacher admin"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--indigo" aria-hidden="true">
                <i class="fa-solid fa-users"></i>
              </span>
              <span class="set-card-badge">Users &amp; School</span>
            </div>
            <h4>System Users</h4>
            <p>Manage and create users.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-user-shield" aria-hidden="true"></i> Staff &amp; portal accounts
            </span>
            <button type="button" data-nav="system-users.html" class="manage-btn">
              Manage Users <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>
        `
            : ""
        }

        <div
          class="setting-card"
          data-category="device"
          data-search="profile password account name email phone avatar"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--blue" aria-hidden="true">
                <i class="fa-solid fa-user"></i>
              </span>
              <span class="set-card-badge">Account</span>
            </div>
            <h4>My Profile</h4>
            <p>Manage profile.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-id-badge" aria-hidden="true"></i> Personal details &amp; credentials
            </span>
            <button type="button" data-nav="my-profile.html" class="manage-btn">
              Manage Profile <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        ${
          isAdmin
            ? `
        <div
          class="setting-card"
          data-category="academic"
          data-search="subjects curriculum courses department syllabus"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--emerald" aria-hidden="true">
                <i class="fa-solid fa-book-open"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Subjects</h4>
            <p>Create and manage all school subjects.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-book" aria-hidden="true"></i> Subject catalog &amp; codes
            </span>
            <button type="button" data-nav="subjects.html" class="manage-btn">
              Manage Subjects <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          class="setting-card"
          data-category="academic"
          data-search="classes rooms grades capacity sections"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--teal" aria-hidden="true">
                <i class="fa-solid fa-chalkboard"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Classes</h4>
            <p>Create and manage all school classes.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-door-open" aria-hidden="true"></i> Homerooms &amp; seat capacity
            </span>
            <button type="button" data-nav="classes.html" class="manage-btn">
              Manage Classes <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-departments"
          class="setting-card"
          data-category="school"
          data-search="department faculty office staff units"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--slate" aria-hidden="true">
                <i class="fa-solid fa-building"></i>
              </span>
              <span class="set-card-badge">Users &amp; School</span>
            </div>
            <h4>Department</h4>
            <p>Manage and create departments.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-sitemap" aria-hidden="true"></i> Academic &amp; office units
            </span>
            <button type="button" data-nav="department.html" class="manage-btn">
              Manage Departments <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-periods"
          class="setting-card"
          data-category="academic"
          data-search="periods bell schedule timetable breaks slots"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--amber" aria-hidden="true">
                <i class="fa-solid fa-clock"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Periods</h4>
            <p>Manage and create periods.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-bell" aria-hidden="true"></i> Daily bell &amp; break times
            </span>
            <button type="button" data-nav="periods.html" class="manage-btn">
              Manage Periods <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-assessments"
          class="setting-card"
          data-category="academic"
          data-search="assessment grading windows maximum marks weights exam quiz"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--violet" aria-hidden="true">
                <i class="fa-solid fa-file-pen"></i>
              </span>
              <span class="set-card-badge">Academic</span>
            </div>
            <h4>Assessment</h4>
            <p>Create and manage assessments.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-sliders" aria-hidden="true"></i> Entry windows &amp; max marks
            </span>
            <button type="button" data-nav="assessments.html" class="manage-btn">
              Manage Assessments <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>
        `
            : ""
        }

        ${
          isAdmin || isAccountant
            ? `
        <div
          class="setting-card"
          data-category="school"
          data-search="fee structures tuition billing finance charges invoice"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--emerald" aria-hidden="true">
                <i class="fa-solid fa-money-check-dollar"></i>
              </span>
              <span class="set-card-badge">Finance Setup</span>
            </div>
            <h4>Fee Structures</h4>
            <p>Create and manage fee structures.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-receipt" aria-hidden="true"></i> Class fee templates &amp; items
            </span>
            <button type="button" data-nav="structures.html" class="manage-btn">
              Manage Structures <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>
        `
            : ""
        }

        <div
          class="setting-card"
          data-category="school"
          data-search="school information logo address motto contact branding"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--blue" aria-hidden="true">
                <i class="fa-solid fa-school"></i>
              </span>
              <span class="set-card-badge">School</span>
            </div>
            <h4>School Information</h4>
            <p>Manage or view school information.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-circle-info" aria-hidden="true"></i> Campus identity &amp; branding
            </span>
            <button type="button" data-nav="school-information.html" class="manage-btn">
              View School Information <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-user-guide"
          class="setting-card"
          data-category="compliance"
          data-search="user guide docs documentation csv bulk import mid-year help"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--teal" aria-hidden="true">
                <i class="fa-solid fa-book-open-reader"></i>
              </span>
              <span class="set-card-badge">Documentation</span>
            </div>
            <h4>User Guide &amp; Page Docs</h4>
            <p>Searchable guide for every page, action button, CSV bulk import, and mid-year workflow.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> Searchable workflows &amp; help
            </span>
            <button type="button" data-nav="user-guide.html" class="manage-btn">
              Open User Guide <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-legal-privacy"
          class="setting-card"
          data-category="compliance"
          data-search="legal privacy terms agreement pilot beta sign-off compliance"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--slate" aria-hidden="true">
                <i class="fa-solid fa-file-contract"></i>
              </span>
              <span class="set-card-badge">Governance</span>
            </div>
            <h4>Pilot Terms &amp; Privacy</h4>
            <p>Pilot School Beta Agreement, student/parent data privacy rules, and printable sign-off.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Privacy terms &amp; sign-off
            </span>
            <button type="button" data-nav="legal.html?from=settings" class="manage-btn">
              View Agreement &amp; Privacy <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-feedback"
          class="setting-card"
          data-category="compliance"
          data-search="feedback bug report feature suggestion support issue super admin"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--blue" aria-hidden="true">
                <i class="fa-solid fa-comment-dots"></i>
              </span>
              <span class="set-card-badge">Support</span>
            </div>
            <h4>Platform Feedback</h4>
            <p>Submit bug reports or feature requests anytime; submissions stay private for Super Admin review.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-lock-open" aria-hidden="true"></i> Always open · Private inbox
            </span>
            <button type="button" data-nav="feedback.html?from=settings" class="manage-btn">
              Open Feedback <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        ${
          isAdmin
            ? `
        <div
          id="nav-subscription"
          class="setting-card"
          data-category="compliance"
          data-search="subscription plan billing tier trial renewal portal access"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--violet" aria-hidden="true">
                <i class="fa-solid fa-credit-card"></i>
              </span>
              <span class="set-card-badge">Billing</span>
            </div>
            <h4>Subscription &amp; Plan</h4>
            <p>View your school's active tier, 30-day trial status, renewal dates, and portal access.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-crown" aria-hidden="true"></i> Plan status &amp; tier limits
            </span>
            <button type="button" data-nav="subscription.html" class="manage-btn">
              View Subscription <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>

        <div
          id="nav-onboarding-guide"
          class="setting-card"
          data-category="compliance"
          data-search="onboarding setup guide checklist pdf launch new school"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--amber" aria-hidden="true">
                <i class="fa-solid fa-list-check"></i>
              </span>
              <span class="set-card-badge">Onboarding</span>
            </div>
            <h4>School Setup Guide</h4>
            <p>Step-by-step onboarding checklist and printable PDF guide for new schools.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-rocket" aria-hidden="true"></i> Printable launch checklist
            </span>
            <button type="button" data-nav="school-onboarding-guide.html" class="manage-btn">
              Open Setup Guide <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>
        `
            : ""
        }

        ${
          isAdmin
            ? `
        <div
          id="nav-audit-logs"
          class="setting-card"
          data-category="compliance"
          data-search="audit logs security history activity trail changes"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--indigo" aria-hidden="true">
                <i class="fa-solid fa-clipboard-list"></i>
              </span>
              <span class="set-card-badge">Security</span>
            </div>
            <h4>Audit Logs</h4>
            <p>View audit logs.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-fingerprint" aria-hidden="true"></i> Immutable activity trail
            </span>
            <button type="button" data-nav="audit-logs.html" class="manage-btn">
              View Audit Logs <i class="fa-solid fa-chevron-right"></i>
            </button>
          </div>
        </div>
        `
            : ""
        }

        <div
          class="setting-card"
          data-category="device"
          data-search="push notifications alerts browser subscription grades attendance library"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--amber" aria-hidden="true">
                <i class="fa-solid fa-bell"></i>
              </span>
              <span class="set-card-badge">Alerts</span>
            </div>
            <h4>Push Notifications</h4>
            <p id="pushNotificationStatus">Choose whether <span data-platform-short-name>T-HUB</span> notifications are enabled on this device. Tip: turn them off before logging out on a shared device.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-mobile-screen" aria-hidden="true"></i> Browser device subscription
            </span>
            <button id="enablePushNotificationsBtn" type="button" class="manage-btn">
              Enable on This Device <i class="fa-solid fa-bell"></i>
            </button>
          </div>
        </div>

        <div
          class="setting-card set-card-danger"
          data-category="device"
          data-search="log out sign out clear browser data cache storage session"
        >
          <div class="set-card-body">
            <div class="set-card-top">
              <span class="set-card-icon set-tone--rose" aria-hidden="true">
                <i class="fa-solid fa-right-from-bracket"></i>
              </span>
              <span class="set-card-badge">Session</span>
            </div>
            <h4>Log Out</h4>
            <p>Sign out on this device, turn off push alerts, and remove saved data for this site.</p>
          </div>
          <div class="set-card-footer">
            <span class="set-card-meta">
              <i class="fa-solid fa-broom" aria-hidden="true"></i> Turns off alerts &amp; clears session
            </span>
            <button id="clearBrowserDataBtn" type="button" class="manage-btn clear-browser-data-btn">
              Log Out <i class="fa-solid fa-right-from-bracket"></i>
            </button>
          </div>
        </div>
      `;

      containerEl.innerHTML = allCardsHTML;
      window.applyPlatformBrandingToDocument?.();

      const renderedCards = collectRenderedSettingCards(containerEl);
      const summary = summarizeSettingsCards(renderedCards, userRole);

      const roleChipEl = document.getElementById("settingsRoleChip");
      if (roleChipEl) {
        roleChipEl.textContent = summary.roleLabel;
        roleChipEl.hidden = false;
      }

      syncSettingsCategoryTabs(summary.byCategory);
      bindSettingsFilterControls();
      applySettingsFilters();

      document
        .getElementById("clearBrowserDataBtn")
        ?.addEventListener("click", openClearDataDialog);

      initPushNotificationSetup();

      const cancelClearBtn = document.getElementById("cancelClearDataBtn");
      if (cancelClearBtn && !cancelClearBtn.dataset.bound) {
        cancelClearBtn.dataset.bound = "true";
        cancelClearBtn.addEventListener("click", closeClearDataDialog);
      }

      const confirmClearBtn = document.getElementById("confirmClearDataBtn");
      if (confirmClearBtn && !confirmClearBtn.dataset.bound) {
        confirmClearBtn.dataset.bound = "true";
        confirmClearBtn.addEventListener("click", clearCurrentBrowserData);
      }

      const clearDialogEl = document.getElementById("clearDataDialog");
      if (clearDialogEl && !clearDialogEl.dataset.bound) {
        clearDialogEl.dataset.bound = "true";
        clearDialogEl.addEventListener("click", (event) => {
          if (event.target.id === "clearDataDialog") closeClearDataDialog();
        });
      }

      if (!window.__settingsKeydownBound) {
        window.__settingsKeydownBound = true;
        document.addEventListener("keydown", handleClearDataDialogKeydown);
      }

      if (typeof renderNavigation === "function") {
        renderNavigation(userRole);
      }
    }
  } catch (err) {
    console.error("Initialization error:", err);
  } finally {
    if (skeletonEl) skeletonEl.style.display = "none";
    if (containerEl) containerEl.style.display = "grid";
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    initSettingsPage();
    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshSettingsBtn", initSettingsPage);
    }
  });
}

async function initPushNotificationSetup() {
  const button = document.getElementById("enablePushNotificationsBtn");
  const status = document.getElementById("pushNotificationStatus");
  if (!button || !status) return;

  const supported =
    "serviceWorker" in navigator &&
    "Notification" in window &&
    "PushManager" in window;
  if (!supported || !window.isSecureContext) {
    button.disabled = true;
    status.textContent =
      "Push notifications need a supported browser and a secure HTTPS connection.";
    return;
  }

  let registration;
  let isEnabled = false;

  const renderState = () => {
    if (Notification.permission === "denied") {
      button.disabled = true;
      button.innerHTML = `Blocked in Browser <i class="fa-solid fa-ban"></i>`;
      status.textContent =
        "Notifications are blocked for this site. Change the site permission in your browser settings to enable them.";
      return;
    }
    button.disabled = false;
    button.innerHTML = isEnabled
      ? `Disable on This Device <i class="fa-solid fa-bell-slash"></i>`
      : `Enable on This Device <i class="fa-solid fa-bell"></i>`;
    status.textContent = isEnabled
      ? "This device subscription is saved. Grades, attendance, library, and other updates will be delivered. Tip: Turn off push notifications before logging out of a shared device."
      : "Notifications are off on this device. Enable them whenever ready, and turn them off before logging out on shared devices.";
  };

  try {
    registration = await navigator.serviceWorker.register("/service-worker.js");
    const currentSubscription = await registration.pushManager.getSubscription();
    if (currentSubscription && Notification.permission === "granted") {
      const {
        data: { user },
        error: userError,
      } = await supabaseClient.auth.getUser();
      if (userError) throw userError;
      if (user) {
        const { data, error } = await supabaseClient
          .from("push_subscriptions")
          .select("id")
          .eq("user_id", user.id)
          .eq("endpoint", currentSubscription.endpoint)
          .maybeSingle();
        if (error) throw error;
        isEnabled = Boolean(data);
      }
    }
  } catch (error) {
    console.error("Could not check push notification setup:", error);
    status.textContent = "Could not check this device’s notification setup. Try again.";
  }
  renderState();

  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = isEnabled ? "Turning off…" : "Setting up…";
    try {
      if (isEnabled) {
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          const {
            data: { user },
            error: userError,
          } = await supabaseClient.auth.getUser();
          if (userError) throw userError;
          if (user) {
            const { error } = await supabaseClient
              .from("push_subscriptions")
              .delete()
              .eq("user_id", user.id)
              .eq("endpoint", subscription.endpoint);
            if (error) throw error;
          }
          await subscription.unsubscribe();
        }
        isEnabled = false;
      } else {
        let permission = Notification.permission;
        if (permission === "default") {
          permission = await Notification.requestPermission();
        }
        if (permission === "granted") {
          if (!registration) {
            registration = await navigator.serviceWorker.register("/service-worker.js");
          }
          let subscription = await registration.pushManager.getSubscription();
          if (!subscription) {
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: base64UrlToUint8Array(
                window.T_HUB_VAPID_PUBLIC_KEY,
              ),
            });
          }
          const {
            data: { user },
            error: userError,
          } = await supabaseClient.auth.getUser();
          if (userError) throw userError;
          if (!user) throw new Error("Sign in before enabling push notifications.");
          const subscriptionData = subscription.toJSON();
          const { error } = await supabaseClient.from("push_subscriptions").upsert(
            {
              user_id: user.id,
              endpoint: subscription.endpoint,
              p256dh: subscriptionData.keys?.p256dh,
              auth_key: subscriptionData.keys?.auth,
            },
            { onConflict: "endpoint" },
          );
          if (error) throw error;
          isEnabled = true;
          status.textContent = "This device is registered.";
        } else {
          status.textContent = "Notifications were not enabled.";
        }
      }
    } catch (error) {
      console.error("Could not set up push notifications:", error);
      status.textContent =
        error.message ||
        "Could not update notifications on this device. Check your connection and try again.";
    } finally {
      button.disabled = false;
      renderState();
    }
  });
}

function base64UrlToUint8Array(value) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function openClearDataDialog(event) {
  const dialog = document.getElementById("clearDataDialog");
  if (!dialog) return;

  clearDataDialogTrigger = event.currentTarget;
  dialog.hidden = false;
  dialog.setAttribute("aria-hidden", "false");
  document.body.classList.add("settings-modal-open");
  requestAnimationFrame(() => {
    document.getElementById("cancelClearDataBtn")?.focus();
  });
}

function closeClearDataDialog() {
  const dialog = document.getElementById("clearDataDialog");
  if (!dialog || dialog.dataset.busy === "true") return;

  dialog.hidden = true;
  dialog.setAttribute("aria-hidden", "true");
  document.body.classList.remove("settings-modal-open");
  clearDataDialogTrigger?.focus();
}

function handleClearDataDialogKeydown(event) {
  const dialog = document.getElementById("clearDataDialog");
  if (!dialog || dialog.hidden) return;

  if (event.key === "Escape") {
    event.preventDefault();
    closeClearDataDialog();
    return;
  }

  if (event.key === "Tab") {
    const buttons = [
      document.getElementById("cancelClearDataBtn"),
      document.getElementById("confirmClearDataBtn"),
    ].filter((button) => button && !button.disabled);
    if (buttons.length === 0) return;

    const firstButton = buttons[0];
    const lastButton = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton.focus();
    }
  }
}

async function clearCurrentBrowserData() {
  const dialog = document.getElementById("clearDataDialog");
  const confirmButton = document.getElementById("confirmClearDataBtn");
  const cancelButton = document.getElementById("cancelClearDataBtn");
  if (!dialog || !confirmButton || dialog.dataset.busy === "true") return;

  dialog.dataset.busy = "true";
  confirmButton.disabled = true;
  confirmButton.textContent = "Logging out...";
  if (cancelButton) cancelButton.disabled = true;

  try {
    if (window.supabaseClient) {
      await window.disablePushNotificationsForCurrentUser?.(window.supabaseClient);
    }
  } catch (error) {
    console.warn("Could not turn off push notifications before log out:", error);
  }

  try {
    if (window.supabaseClient?.auth) {
      const { error } = await window.supabaseClient.auth.signOut({
        scope: "local",
      });
      if (error) console.warn("Local Supabase sign-out returned an error:", error);
    }
  } catch (error) {
    console.warn("Supabase sign-out failed; clearing this site's local session anyway:", error);
  }

  try {
    window.localStorage.clear();
  } catch (error) {
    console.warn("Could not clear local storage:", error);
  }

  try {
    window.sessionStorage.clear();
  } catch (error) {
    console.warn("Could not clear session storage:", error);
  }

  try {
    const cacheNames = await window.caches?.keys();
    await Promise.all((cacheNames || []).map((name) => window.caches.delete(name)));
  } catch (error) {
    console.warn("Could not clear this site's cached files:", error);
  }

  try {
    const registrations = await navigator.serviceWorker?.getRegistrations();
    await Promise.all((registrations || []).map((registration) => registration.unregister()));
  } catch (error) {
    console.warn("Could not unregister this site's service workers:", error);
  }

  try {
    if (typeof window.indexedDB?.databases === "function") {
      const databases = await window.indexedDB.databases();
      await Promise.all(
        databases
          .filter((database) => database.name)
          .map(
            (database) =>
              new Promise((resolve) => {
                const request = window.indexedDB.deleteDatabase(database.name);
                request.onsuccess = resolve;
                request.onerror = resolve;
                request.onblocked = resolve;
              }),
          ),
      );
    }
  } catch (error) {
    console.warn("Could not clear this site's IndexedDB data:", error);
  }

  try {
    document.cookie.split(";").forEach((cookie) => {
      const cookieName = cookie.split("=")[0].trim();
      if (cookieName) {
        document.cookie = `${cookieName}=; Max-Age=0; path=/; SameSite=Lax`;
      }
    });
  } catch (error) {
    console.warn("Could not clear this site's accessible cookies:", error);
  }

  window.location.replace("/index.html");
}
