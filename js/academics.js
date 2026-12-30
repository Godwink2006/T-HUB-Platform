function escapeAcadHtml(value) {
  if (typeof escapeHTML === "function") return escapeHTML(value);
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatAcadRoleLabel(role) {
  const normalized = String(role || "").trim().toLowerCase();
  if (normalized === "admin") return "Administrator";
  if (normalized === "teacher") return "Teacher";
  if (normalized === "accountant") return "Accountant";
  if (normalized === "receptionist") return "Receptionist";
  return "Staff";
}

function getAcademicSubtitle(role) {
  const normalized = String(role || "").trim().toLowerCase();
  if (normalized === "admin") {
    return "Manage student enrollment, teacher assignments, class timetables, attendance, and grading.";
  }
  if (normalized === "teacher") {
    return "Access your assigned classes, weekly timetable, attendance sessions, and gradebooks.";
  }
  if (normalized === "accountant") {
    return "Manage student enrollments, transfers, and term registration records.";
  }
  if (normalized === "receptionist") {
    return "Coordinate campus Front Desk traffic and review read-only school timetables.";
  }
  return "Configure and manage the school's academic structure and daily workflows.";
}

function formatCountMeta(count, singular, plural) {
  if (typeof count !== "number" || Number.isNaN(count)) return "";
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

function getAcademicModulesForRole(role, stats = {}) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const isAdmin = normalizedRole === "admin";
  const isTeacher = normalizedRole === "teacher";
  const isAccountant = normalizedRole === "accountant";
  const isReceptionist = normalizedRole === "receptionist";
  const isAdminOrTeacher = isAdmin || isTeacher;
  const isAdminOrAccountant = isAdmin || isAccountant;

  const cards = [];

  if (isReceptionist) {
    cards.push(
      {
        id: "nav-front-desk",
        route: "front-desk.html",
        title: "Front Desk",
        badge: "Campus Desk",
        icon: "fa-bell-concierge",
        tone: "blue",
        description:
          "Check visitors in and out, route arrivals to staff hosts, and print campus visitor logs.",
        meta: "Visitor sign-in & campus log",
        cta: "Open Front Desk",
      },
      {
        id: "nav-timetable-readonly",
        route: "timetable.html",
        title: "School Timetables",
        badge: "Read-Only",
        icon: "fa-calendar-days",
        tone: "indigo",
        description:
          "View and print published class timetables, subjects, and bell schedule periods.",
        meta:
          formatCountMeta(stats.timetables, "active timetable", "active timetables") ||
          "Read-only class schedules",
        cta: "View Timetables",
      },
    );
  }

  if (isAdminOrAccountant) {
    cards.push({
      id: "nav-enrollment",
      route: "enrollment.html",
      title: "Enrollment",
      badge: "Admissions",
      icon: "fa-user-plus",
      tone: "emerald",
      description:
        "Enroll students by academic year and semester, promote cohorts, and process transfers.",
      meta:
        formatCountMeta(stats.enrollments, "active enrollment", "active enrollments") ||
        "Student registration & transfers",
      cta: "Manage Enrollment",
    });
  }

  if (isAdmin) {
    cards.push(
      {
        id: "nav-teacher-assignment",
        route: "teacher-assignment.html",
        title: "Teacher Assignment",
        badge: "Faculty",
        icon: "fa-chalkboard-user",
        tone: "violet",
        description:
          "Assign teachers to classes and subjects, prevent conflicts, and bulk import schedules.",
        meta:
          formatCountMeta(stats.assignments, "active assignment", "active assignments") ||
          "Class & subject allocations",
        cta: "Assign Teachers",
      },
      {
        id: "nav-timetable",
        route: "timetable.html",
        title: "Timetable",
        badge: "Scheduling",
        icon: "fa-calendar-days",
        tone: "indigo",
        description:
          "Build, validate, and publish school class timetables alongside configured bell periods.",
        meta:
          formatCountMeta(stats.timetables, "active timetable", "active timetables") ||
          "Weekly class schedules",
        cta: "Manage Timetable",
      },
    );
  }

  if (isTeacher) {
    cards.push({
      id: "nav-my-assignments",
      route: "my-assignments.html",
      title: "My Assignments",
      badge: "Teaching",
      icon: "fa-clipboard-check",
      tone: "violet",
      description:
        "View your assigned classes, subjects, and current academic term workload.",
      meta:
        formatCountMeta(stats.assignments, "active assignment", "active assignments") ||
        "Your assigned subjects",
      cta: "View Assignments",
    });
  }

  if (isAdminOrTeacher) {
    cards.push(
      {
        id: "nav-attendance",
        route: "attendance.html",
        title: "Attendance",
        badge: "Daily Tracking",
        icon: "fa-user-check",
        tone: "teal",
        description:
          "Record session attendance by period, monitor student presence, and audit submissions.",
        meta: "Daily class session tracking",
        cta: "Manage Attendance",
      },
      {
        id: "nav-grades",
        route: "grades.html",
        title: "Grades",
        badge: "Assessment",
        icon: "fa-chart-line",
        tone: "amber",
        description:
          "Record student assessment marks, verify score limits, and submit term grade sheets.",
        meta: "Assessment marks & gradebooks",
        cta: "Manage Grades",
      },
    );
  }

  if (isTeacher) {
    cards.push({
      id: "nav-timetable",
      route: "my-timetable.html",
      title: "My Timetable",
      badge: "Schedule",
      icon: "fa-calendar-days",
      tone: "indigo",
      description:
        "Review your weekly class timetable, bell period timings, and assigned classrooms.",
      meta: "Weekly personal teaching schedule",
      cta: "View My Timetable",
    });
  }

  return cards;
}

function buildAcademicCardHtml(card) {
  return `
    <article
      id="${escapeAcadHtml(card.id)}"
      class="academic-card"
    >
      <div class="acad-card-body">
        <div class="acad-card-top">
          <span class="acad-card-icon acad-tone--${escapeAcadHtml(card.tone)}" aria-hidden="true">
            <i class="fa-solid ${escapeAcadHtml(card.icon)}"></i>
          </span>
          <span class="acad-card-badge">${escapeAcadHtml(card.badge)}</span>
        </div>
        <h4>${escapeAcadHtml(card.title)}</h4>
        <p>${escapeAcadHtml(card.description)}</p>
      </div>
      <div class="acad-card-footer">
        ${
          card.meta
            ? `<span class="acad-card-meta"><i class="fa-solid fa-circle-dot" aria-hidden="true"></i><span>${escapeAcadHtml(card.meta)}</span></span>`
            : ""
        }
        <button type="button" data-nav="${escapeAcadHtml(card.route)}" class="manage-btn">
          <span>${escapeAcadHtml(card.cta)}</span>
          <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
    </article>
  `;
}

async function resolveAcademicsAuth(forceRefresh = false) {
  if (typeof window.getAuthContext === "function") {
    const ctx = await window.getAuthContext(forceRefresh);
    if (ctx?.user) return ctx;
  }

  const {
    data: { user },
    error: userError,
  } = await supabaseClient.auth.getUser();
  if (userError || !user) return null;

  const { data: profile, error: profileError } = await supabaseClient
    .from("profiles")
    .select("id, full_name, role, status, school_id")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.warn("Error fetching academics user profile:", profileError);
  }
  return { user, profile: profile || null };
}

async function safeSupabaseQuery(queryBuilder) {
  try {
    return await queryBuilder;
  } catch (err) {
    console.warn("Academics query failed:", err);
    return { data: null, count: null, error: err };
  }
}

async function loadAcademicOverviewStats(_userRole, schoolId) {
  const stats = {
    yearId: null,
    yearLabel: null,
    termLabel: null,
  };

  if (!schoolId || typeof supabaseClient === "undefined") return stats;

  const yearRes = await safeSupabaseQuery(
    supabaseClient
      .from("academic_years")
      .select("id, year_label")
      .eq("school_id", schoolId)
      .ilike("status", "active")
      .limit(1)
      .maybeSingle(),
  );

  if (!yearRes?.error && yearRes?.data) {
    stats.yearId = yearRes.data.id || null;
    stats.yearLabel = yearRes.data.year_label || null;
  }

  let termsQuery = supabaseClient
    .from("terms")
    .select("id, name")
    .eq("school_id", schoolId)
    .ilike("status", "active")
    .limit(1);
  if (stats.yearId) {
    termsQuery = termsQuery.eq("academic_year_id", stats.yearId);
  }
  const termRes = await safeSupabaseQuery(termsQuery.maybeSingle());
  if (!termRes?.error && termRes?.data?.name) {
    stats.termLabel = termRes.data.name;
  }

  return stats;
}

function updateAcademicOverviewUI(userRole, stats = {}) {
  const normalizedRole = String(userRole || "").trim().toLowerCase();

  const roleChip = document.getElementById("academicsRoleChip");
  if (roleChip) {
    roleChip.textContent = formatAcadRoleLabel(normalizedRole);
    roleChip.hidden = false;
  }

  const termChip = document.getElementById("academicsTermChip");
  if (termChip) {
    const label = [stats.yearLabel, stats.termLabel].filter(Boolean).join(" · ");
    termChip.textContent = label;
    termChip.hidden = !label;
  }

  const subtitleEl = document.getElementById("academicsSubtitle");
  if (subtitleEl) {
    subtitleEl.textContent = getAcademicSubtitle(normalizedRole);
  }
}

async function initAcademicsPage(options = {}) {
  const skeletonEl = document.getElementById("academicsSkeleton");
  const containerEl = document.getElementById("academicsContainer");

  try {
    const authCtx = await resolveAcademicsAuth(options.refresh === true);
    if (!authCtx?.user) {
      console.warn("No authenticated user found.");
      return;
    }

    const userRole = String(authCtx.profile?.role || "").trim().toLowerCase();
    const schoolId = authCtx.profile?.school_id || null;

    if (typeof renderNavigation === "function") {
      renderNavigation(userRole);
    }

    updateAcademicOverviewUI(userRole, {});
    const cards = getAcademicModulesForRole(userRole);
    if (containerEl) {
      containerEl.innerHTML = cards.map(buildAcademicCardHtml).join("");
      containerEl.hidden = false;
    }
    if (skeletonEl) skeletonEl.hidden = true;

    const stats = await loadAcademicOverviewStats(userRole, schoolId);
    updateAcademicOverviewUI(userRole, stats);
  } catch (err) {
    console.error("Initialization error:", err);
  } finally {
    if (skeletonEl) skeletonEl.hidden = true;
    if (containerEl) containerEl.hidden = false;
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    window.bindPageRefreshButton?.("refreshAcademicsBtn", async () => {
      await initAcademicsPage({ refresh: true });
    });

    initAcademicsPage();
  });
}
