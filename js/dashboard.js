const filterBtn = document.querySelector(".filter-btn");
const filterMenu = document.querySelector(".filter-menu");
const customDate = document.querySelector(".custom-date");

let dashboardAnnouncementSchoolId = null;
let dashboardCanDeleteAnnouncements = false;
let editingAnnouncementId = null;
let dashboardAnnouncementItems = new Map();
let dashboardAnnouncementsChannel = null;
let dashboardAnnouncementsRefreshTimer = null;
let resolveAnnouncementDeleteConfirmation = null;
let announcementDeleteFocusReturn = null;
let dashboardAvailabilityCheck = null;
const DASHBOARD_SEPARATE_APP_ROLES = new Set(["student", "parent", "librarian"]);

function insightElement(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function insightMetric(label, value) {
  const row = insightElement("div", "", "insight-row");
  row.append(insightElement("span", label), insightElement("strong", value));
  return row;
}

function insightHeadline(value, label, icon) {
  const block = insightElement("div", "", "insight-headline");
  const text = insightElement("div", "", "insight-headline-text");
  text.append(insightElement("strong", value), insightElement("span", label));
  const symbol = document.createElement("i");
  symbol.className = `fa-solid ${icon} insight-headline-icon`;
  symbol.setAttribute("aria-hidden", "true");
  block.append(text, symbol);
  return block;
}

function insightBar(label, percentage) {
  const row = insightElement("div", "", "insight-bar-row");
  row.append(insightMetric(label, `${Number(percentage).toFixed(1)}%`));
  const track = insightElement("div", "", "insight-bar-track");
  const fill = document.createElement("span");
  fill.style.width = `${Math.max(0, Math.min(100, Number(percentage) || 0))}%`;
  track.setAttribute("aria-hidden", "true");
  track.append(fill);
  row.append(track);
  return row;
}

function renderInsightRank(container, high, low, unit) {
  for (const [label, record] of [["Highest", high], ["Lowest", low]]) {
    const row = insightElement("div", "", `insight-rank ${label === "Highest" ? "rank-high" : "rank-low"}`);
    const top = insightElement("div", "", "insight-rank-top");
    top.append(insightElement("span", label, "insight-rank-label"));
    if (record) {
      const initials = String(record.name || "Student").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
      const person = insightElement("div", "", "insight-person");
      const identity = insightElement("div", "", "insight-identity");
      identity.append(insightElement("strong", record.name || "Student"),
        insightElement("small", `${record.student_code || "Student"} · ${record.marks} ${unit}`),
        insightElement("small", `Class: ${record.class_name || "Not recorded"}`));
      const avatar = insightElement("span", initials, "insight-avatar");
      if (record.photo_url) {
        const photo = document.createElement("img");
        photo.alt = "";
        photo.loading = "lazy";
        photo.decoding = "async";
        photo.addEventListener("load", () => avatar.classList.add("has-photo"));
        photo.addEventListener("error", () => photo.remove());
        photo.src = record.photo_url;
        avatar.append(photo);
      }
      person.append(avatar, identity);
      top.append(insightElement("b", `${Number(record.percentage).toFixed(1)}%`, "insight-rank-score"));
      row.append(top, person);
      const track = insightElement("div", "", "insight-bar-track");
      const fill = document.createElement("span");
      fill.style.width = `${Math.max(0, Math.min(100, Number(record.percentage) || 0))}%`;
      track.setAttribute("aria-hidden", "true");
      track.append(fill);
      row.append(track);
    } else {
      row.append(top, insightElement("small", "No submitted records"));
    }
    container.append(row);
  }
}

function renderSchoolInsights(data) {
  const byId = (id) => document.getElementById(id);
  const pending = byId("insightPending");
  pending.replaceChildren(
    insightHeadline(String(Number(data.pending_grades || 0) + Number(data.pending_attendance || 0)), "sessions awaiting submission", "fa-clipboard-list"),
    insightMetric("Draft grade sessions", String(data.pending_grades ?? 0)),
    insightMetric("Draft attendance sessions", String(data.pending_attendance ?? 0)),
  );
  const performance = byId("insightPerformance");
  performance.replaceChildren();
  const rows = data.performance || [];
  if (!rows.length) {
    performance.append(insightElement("small", "No submitted grades for this year."));
  } else {
    const terms = [...new Set(rows.map((row) => row.term_name || "Unspecified semester"))];
    const select = document.createElement("select");
    select.className = "insight-select";
    select.setAttribute("aria-label", "Academic performance semester");
    for (const term of terms) select.add(new Option(term, term));
    const list = insightElement("div", "", "insight-performance-list");
    const update = () => {
      const matching = rows.filter((row) => (row.term_name || "Unspecified semester") === select.value);
      list.replaceChildren(...matching.map((row) =>
        insightBar(row.class_name || "Class not recorded", row.percentage)));
    };
    select.addEventListener("change", update);
    performance.append(select, list);
    update();
  }
  const capacity = byId("insightCapacity");
  capacity.replaceChildren();
  if (data.capacity) {
    capacity.append(
      insightHeadline(String(data.capacity.available), "available seats", "fa-chair"),
      insightElement("small", data.term || "Selected semester"),
    );
  } else capacity.append(insightElement("small", "No semester available for capacity."));
  for (const [id, high, low, unit] of [
    ["insightGrades", data.grades_high, data.grades_low, "assessments"],
    ["insightAttendance", data.attendance_high, data.attendance_low, "marks"],
  ]) {
    const container = byId(id);
    container.replaceChildren();
    renderInsightRank(container, high, low, unit);
  }
}

async function loadSchoolInsights(schoolId, role) {
  const section = document.getElementById("schoolInsights");
  const message = document.getElementById("insightsMessage");
  const normalizedRole = String(role || "").toLowerCase();
  const academic = normalizedRole === "admin";
  if (!section || !academic) return;
  section.hidden = false;
  section.querySelectorAll("[data-insight]").forEach((card) => {
    card.hidden = card.dataset.insight !== "academic";
  });
  try {
    const yearResult = await window.supabaseClient.from("academic_years")
      .select("id,year_label").eq("school_id", schoolId).ilike("status", "active")
      .limit(1).maybeSingle();
    if (yearResult.error) throw yearResult.error;
    if (!yearResult.data) {
      message.textContent = "No active academic year has been set.";
      section.querySelector(".insights-grid").hidden = true;
      return;
    }
    document.getElementById("insightsYear").textContent = yearResult.data.year_label || "Active academic year";
    const { data, error } = await window.supabaseClient.rpc("get_dashboard_school_insights", {
      p_school_id: schoolId,
      p_academic_year_id: yearResult.data.id,
      p_include_finance: false,
    });
    if (error) throw error;
    const leaderRecords = [data?.grades_high, data?.grades_low, data?.attendance_high, data?.attendance_low]
      .filter(Boolean);
    const studentIds = [...new Set(leaderRecords.map((record) => record.student_id).filter(Boolean))];
    if (studentIds.length) {
      const { data: enrollments, error: enrollmentError } = await window.supabaseClient
        .from("student_enrollments")
        .select("student_id,class_id,created_at,classes(name)")
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearResult.data.id)
        .in("student_id", studentIds)
        .order("created_at", { ascending: false });
      if (enrollmentError) {
        console.warn("Could not load leader classes:", enrollmentError);
      } else {
        const classByStudent = new Map();
        for (const enrollment of enrollments || []) {
          if (!classByStudent.has(enrollment.student_id) && enrollment.classes?.name) {
            classByStudent.set(enrollment.student_id, enrollment.classes.name);
          }
        }
        for (const record of leaderRecords) {
          record.class_name = record.class_name || classByStudent.get(record.student_id) || null;
        }
      }
    }
    renderSchoolInsights(data || {});
    message.hidden = true;
  } catch (error) {
    console.error("Could not load school insights:", error);
    message.textContent = "School insights are unavailable. Please try again later.";
    section.querySelector(".insights-grid").hidden = true;
  }
}

const dateRangeModal = document.getElementById("dateRangeModal");
const closeDateModal = document.getElementById("closeDateModal");
const cancelDateModal = document.getElementById("cancelDateModal");

filterBtn.addEventListener("click", function (e) {
  e.stopPropagation();
  if (filterMenu.style.display === "block") {
    filterMenu.style.display = "none";
  } else {
    filterMenu.style.display = "block";
  }
});

customDate.addEventListener("click", function (e) {
  e.preventDefault();

  filterMenu.style.display = "none";

  dateRangeModal.style.display = "flex";

  lockBodyScroll();
});

closeDateModal.addEventListener("click", function () {
  dateRangeModal.style.display = "none";

  unLockBodyScroll();
});

cancelDateModal.addEventListener("click", function () {
  dateRangeModal.style.display = "none";

  unLockBodyScroll();
});

window.addEventListener("click", (e) => {
  if (!filterBtn.contains(e.target) && !filterMenu.contains(e.target)) {
    filterMenu.style.display = "none";
  }

  if (e.target === dateRangeModal) {
    dateRangeModal.style.display = "none";

    unLockBodyScroll();
  }
});

const announcementModal = document.getElementById("announcementModal");

const cancelAnnouncementModal = document.getElementById(
  "cancelAnnouncementModal",
);

const openAnnouncementModal = document.getElementById("openAnnouncementModal");

const closeAnnouncementModal = document.getElementById(
  "closeAnnouncementModal",
);

openAnnouncementModal.addEventListener("click", () => {
  editingAnnouncementId = null;
  document.getElementById("announcementModalTitle").textContent = "Create Announcement";
  document.getElementById("announcementTitle").value = "";
  document.getElementById("announcementMessage").value = "";
  document.getElementById("announcementStatus").value = "Normal";
  document.getElementById("announcementExpiry").value = "";
  document.querySelectorAll('input[name="announcementAudience"]').forEach((box) => {
    box.checked = box.value === "All";
  });
  saveAnnouncementBtn.textContent = "Publish Announcements";
  announcementModal.style.display = "flex";

  lockBodyScroll();
});

closeAnnouncementModal.addEventListener("click", () => {
  announcementModal.style.display = "none";

  unLockBodyScroll();
});

cancelAnnouncementModal.addEventListener("click", () => {
  announcementModal.style.display = "none";

  unLockBodyScroll();
});

window.addEventListener("click", (e) => {
  if (e.target === announcementModal) {
    announcementModal.style.display = "none";

    unLockBodyScroll();
  }
});

const newAnnouncementTrigger = document.querySelector(".new-announcement-btn");
const closeAnnouncementBtn = document.getElementById("closeAnnouncementModal");
const cancelAnnouncementBtn = document.getElementById(
  "cancelAnnouncementModal",
);
const saveAnnouncementBtn = document.getElementById("saveAnnouncementBtn");

if (newAnnouncementTrigger) {
  newAnnouncementTrigger.addEventListener("click", () => {
    announcementModal.style.display = "flex";
  });
}

function closeAnnounceModal() {
  announcementModal.style.display = "none";
  unLockBodyScroll();
}

if (closeAnnouncementBtn)
  closeAnnouncementBtn.addEventListener("click", closeAnnounceModal);
if (cancelAnnouncementBtn)
  cancelAnnouncementBtn.addEventListener("click", closeAnnounceModal);

if (saveAnnouncementBtn) {
  saveAnnouncementBtn.addEventListener("click", async () => {
    const editId = editingAnnouncementId;
    const title = document.getElementById("announcementTitle").value.trim();
    const status = document.getElementById("announcementStatus").value;
    const expiry_date =
      document.getElementById("announcementExpiry").value || null;
    const message = document.getElementById("announcementMessage").value.trim();

    const checkedAudiences = Array.from(
      document.querySelectorAll('input[name="announcementAudience"]:checked'),
    ).map((cb) => cb.value);

    if (!title || !message) {
      if (typeof showToast === "function")
        showToast("Please fill in all required fields.", "error");
      return;
    }

    if (checkedAudiences.length === 0) {
      if (typeof showToast === "function")
        showToast("Please select at least one target audience.", "error");
      return;
    }

    const target_audience = checkedAudiences.join(", ");

    saveAnnouncementBtn.disabled = true;
    saveAnnouncementBtn.textContent = editId ? "Saving..." : "Publishing...";

    let schoolId = null;
    try {
      const {
        data: { user },
        error: authError,
      } = await window.supabaseClient.auth.getUser();
      if (authError) throw authError;
      if (!user) {
        const error = new Error("Sign in required");
        error.dashboardMessage = "Your sign-in session has ended. Sign in again to publish announcements.";
        throw error;
      }

      const { data: profile, error: profileError } = await window.supabaseClient
        .from("profiles")
        .select("school_id")
        .eq("id", user.id)
        .single();

      if (profileError || !profile) {
        throw profileError || new Error("Could not determine user school.");
      }

      schoolId = profile.school_id;
      await ensureDashboardSchoolActiveFor("publish announcements", schoolId);

      const values = {
        title,
        message,
        status,
        target_audience,
        expiry_date,
      };
      const result = editId
        ? await window.supabaseClient.from("announcements")
            .update(values)
            .eq("id", editId)
            .eq("school_id", schoolId)
            .select("id")
            .maybeSingle()
        : await window.supabaseClient.from("announcements").insert([{
            school_id: schoolId,
            ...values,
            created_by: user.id,
          }]);
      if (result.error) throw result.error;
      if (editId && !result.data) throw new Error("Announcement could not be updated.");

      await logActivity(
        schoolId,
        `${editId ? "Updated" : "New"} Announcement: ${title}`,
        "blue",
        target_audience,
      );

      if (typeof showToast === "function") {
        showToast(editId ? "Announcement updated." : "Announcement published successfully!", "success");
      }

      await loadRecentActivities(schoolId);
      subscribeToRecentActivities(schoolId);

      closeAnnounceModal();

      unLockBodyScroll();

      if (typeof loadDashboardAnnouncements === "function") {
        loadDashboardAnnouncements();
      }
    } catch (err) {
      console.error("Error publishing announcement:", err);
      if (typeof showToast === "function") {
        showToast(
          err.dashboardMessage ||
            (await getDashboardMutationErrorMessage(
              err,
              "publish announcements",
              schoolId,
              "publish this announcement",
            )),
          "error",
        );
      }
    } finally {
      saveAnnouncementBtn.disabled = false;
      saveAnnouncementBtn.textContent = editingAnnouncementId ? "Save changes" : "Publish Announcements";
    }
  });
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function finishDashboardAccessCheck() {
  window.clearAuthWelcome?.();
  document.documentElement.classList.remove("auth-welcome-open");
  document.documentElement.classList.remove("announcement-delete-open");
  document.body.classList.remove("dashboard-auth-checking");
  document.body.classList.remove("dashboard-auth-error-open");
  document.body.style.overflow = "";
  document.getElementById("dashboardAuthLoading")?.remove();
}

window.addEventListener("pageshow", () => {
  document.documentElement.classList.remove("announcement-delete-open");
  if (!sessionStorage.getItem("tHubAuthWelcomeStartedAt")) {
    document.documentElement.classList.remove("auth-welcome-open");
  }
  if (typeof unLockBodyScroll === "function") {
    unLockBodyScroll();
  }
  document.body.style.overflow = "";
});

function getDashboardErrorMessage(error, action = "load this dashboard information") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();

  if (
    code === "42501" ||
    status === 401 ||
    status === 403 ||
    /row-level security|permission denied|not allowed|insufficient privilege/.test(
      diagnostic,
    )
  ) {
    return `Your account cannot ${action}. Check that your account is active and belongs to this school, or ask a school administrator for help.`;
  }
  if (
    /failed to fetch|network|fetch error|connection|timeout|timed out/.test(
      diagnostic,
    )
  ) {
    return `We couldn’t connect to the school database to ${action}. Check your internet connection and try again.`;
  }
  if (code === "PGRST116") {
    return "Your school account profile could not be found. Ask a school administrator to check your account.";
  }
  if (code === "22023") {
    return "That date range is not valid. Choose a valid range and try again.";
  }
  if (code === "23505") {
    return "A record with these details already exists. Refresh the page and try again.";
  }
  if (code === "23503") {
    return "This record is linked to other school information and could not be changed.";
  }
  if (code === "23514" || code === "22P02") {
    return "Some of the information is invalid. Review your entries and try again.";
  }
  if (code.startsWith("PGRST") || code.startsWith("42")) {
    return `The dashboard data needed to ${action} is temporarily unavailable. Refresh the page or contact support if the problem continues.`;
  }
  return `We couldn’t ${action}. Please try again. If the problem continues, ask a school administrator for help.`;
}

function dashboardErrorRequiresSignIn(error) {
  const diagnostic = `${error?.message || ""} ${error?.code || ""}`.toLowerCase();
  return Number(error?.status || error?.statusCode || 0) === 401 ||
    /session.*(expired|missing|invalid)|invalid jwt|refresh token.*(expired|invalid)|sign in required/.test(
      diagnostic,
    );
}

async function checkDashboardAvailability(user, profile) {
  if (!user?.id || !profile?.school_id) return null;

  const cacheKey = `${user.id}:${profile.school_id}`;
  if (dashboardAvailabilityCheck?.key === cacheKey) {
    return dashboardAvailabilityCheck.promise;
  }

  const promise = (async () => {
    const profileStatus = String(profile.status || "active").trim().toLowerCase();
    if (profileStatus !== "active") {
      return "Your account is inactive. Contact your school administrator to restore access.";
    }

    return null;
  })();

  dashboardAvailabilityCheck = { key: cacheKey, promise };
  try {
    return await promise;
  } catch (error) {
    if (dashboardAvailabilityCheck?.promise === promise) {
      dashboardAvailabilityCheck = null;
    }
    throw error;
  }
}

async function ensureDashboardSchoolActiveFor(action, schoolId) {
  const { data: schoolIsActive, error } = await window.supabaseClient.rpc(
    "is_school_active",
    { target_school_id: schoolId },
  );
  if (error) throw error;
  if (schoolIsActive !== true) {
    const inactiveError = new Error("School is inactive");
    inactiveError.dashboardMessage = getDashboardInactiveSchoolMessage(action);
    throw inactiveError;
  }
}

function getDashboardInactiveSchoolMessage(action) {
  return `This school is inactive. You can still view dashboard information, but you can’t ${action} until the school is reactivated.`;
}

async function getDashboardMutationErrorMessage(
  error,
  action,
  schoolId,
  fallbackAction,
) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();
  const looksLikeRlsDenial =
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege/.test(
      diagnostic,
    );

  if (looksLikeRlsDenial && schoolId) {
    try {
      const { data: schoolIsActive, error: statusError } =
        await window.supabaseClient.rpc("is_school_active", {
          target_school_id: schoolId,
        });
      if (!statusError && schoolIsActive === false) {
        return getDashboardInactiveSchoolMessage(action);
      }
    } catch (statusError) {
      console.warn("Could not verify school status after RLS denied a dashboard action:", statusError);
    }
  }

  return getDashboardErrorMessage(error, fallbackAction);
}

function renderDashboardRetryMessage(container, message, retryLabel, retry) {
  if (!container) return;

  const wrapper = document.createElement(
    ["UL", "OL"].includes(container.tagName) ? "li" : "div",
  );
  wrapper.className = "dashboard-inline-error";
  wrapper.setAttribute("role", "alert");

  const text = document.createElement("p");
  text.textContent = message;
  wrapper.append(text);

  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dashboard-error-retry";
    button.textContent = retryLabel || "Try again";
    button.addEventListener("click", retry, { once: true });
    wrapper.append(button);
  }

  container.replaceChildren(wrapper);
}

function setDashboardMetricError(countId, detailId, error, action) {
  const count = document.getElementById(countId);
  const detail = document.getElementById(detailId);
  if (!count || !detail) return;

  count.textContent = "—";
  detail.textContent = getDashboardErrorMessage(error, action);
  detail.classList.add("dashboard-metric-error");
}

function clearDashboardMetricError(detailId) {
  document.getElementById(detailId)?.classList.remove("dashboard-metric-error");
}

async function loadDashboardRecentActivities(schoolId) {
  const listContainer = document.getElementById("recentActivitiesList");
  if (!listContainer) return;

  try {
    const { data, error } = await window.supabaseClient
      .from("recent_activities")
      .select("message, dot_color, created_at")
      .eq("school_id", schoolId)
      .order("created_at", { ascending: false })
      .limit(5);

    if (error) throw error;
    if (!listContainer.isConnected) return;

    if (!data?.length) {
      listContainer.innerHTML = `<li class="dashboard-activity-empty">No recent activities found.</li>`;
      return;
    }

    listContainer.innerHTML = data
      .map((activity) => {
        const color = /^(green|blue|red|yellow|orange)$/.test(activity.dot_color)
          ? activity.dot_color
          : "green";
        return `<li><i class="fas fa-bullhorn dashboard-icon ${color}" aria-hidden="true"></i>${escapeHtml(activity.message || "")}</li>`;
      })
      .join("");
  } catch (error) {
    console.error("Error loading dashboard activities:", error);
    renderDashboardRetryMessage(
      listContainer,
      getDashboardErrorMessage(error, "load recent activities"),
      "Retry",
      () => loadDashboardRecentActivities(schoolId),
    );
  }
}

async function showDashboardAccessCheckError(message, requiresSignIn = false) {
  settleDashboardWidgetsForAccessIssue();

  if (requiresSignIn) {
    window.location.replace("/index.html?error=session_required");
    return;
  }

  await finishDashboardAccessCheck();
  if (typeof showToast === "function") showToast(message, "error");
}

function startDashboardSubscription(startSubscription, label) {
  try {
    Promise.resolve(startSubscription()).catch((error) => {
      console.warn(`Dashboard ${label} updates are unavailable:`, error);
    });
  } catch (error) {
    console.warn(`Dashboard ${label} updates are unavailable:`, error);
  }
}

function settleDashboardWidgetsForAccessIssue() {
  for (const [countId, detailId] of [
    ["totalStudentsCount", "studentSubtext"],
    ["totalTeachersCount", "teacherSubtext"],
    ["totalClassesCount", "classSubtext"],
    ["attendanceCount", "attendanceSubtext"],
  ]) {
    const count = document.getElementById(countId);
    const detail = document.getElementById(detailId);
    if (count) count.textContent = "—";
    if (detail) {
      detail.textContent = "Unavailable for this account.";
      detail.classList.add("dashboard-metric-error");
    }
  }

  const activities = document.getElementById("recentActivitiesList");
  if (activities) {
    const item = document.createElement("li");
    item.className = "dashboard-activity-empty";
    item.textContent = "Recent activities are unavailable for this account.";
    activities.replaceChildren(item);
  }

  const announcements = document.getElementById("announcementPreviewContainer");
  if (announcements) {
    const message = document.createElement("p");
    message.className = "dashboard-activity-empty";
    message.textContent = "Announcements are unavailable for this account.";
    announcements.replaceChildren(message);
  }

  const enrollmentError = document.getElementById("enrollmentStatsError");
  if (enrollmentError) {
    enrollmentError.textContent = "Enrollment statistics are unavailable for this account.";
    enrollmentError.hidden = false;
  }
  for (const id of [
    "totalEnrollmentCount",
    "activeEnrollmentCount",
    "genderBreakdownCount",
  ]) {
    const metric = document.getElementById(id);
    if (metric) metric.textContent = "—";
  }
}

async function loadDashboardAnnouncements(options = {}) {
  const silent = options.silent === true;
  const previewContainer = document.querySelector(".announcement-preview");
  const openAnnouncementBtn = document.getElementById("openAnnouncementModal");
  const openClassBtn = document.getElementById("class-dashboard-card");
  const openStudentBtn = document.getElementById("student-dashboard-card");
  const openTeacherBtn = document.getElementById("teacher-dashboard-card");
  const openAttendanceBtn = document.getElementById(
    "attendance-dashboard-card",
  );
  const openEnrollmentBtn = document.getElementById(
    "enrollment-dashboard-card",
  );
  const welcomeText = document.getElementById("welcomeUserText");
  if (!previewContainer) return;

  if (!silent) previewContainer.innerHTML = `

     <div class="dashboard-announcements-loading">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading announcements...
      </div>
  `;

  let accessVerified = false;
  try {

    const authContext = await window.getAuthContext();
    const user = authContext?.user;
    const profile = authContext?.profile;
    if (DASHBOARD_SEPARATE_APP_ROLES.has(String(profile?.role || "").toLowerCase())) {
      finishDashboardAccessCheck();
      window.location.replace("/index.html?error=separate_app_role");
      return;
    }
    if (!user) {
      const error = new Error("Sign in required");
      error.dashboardMessage = "Your sign-in session has ended. Sign in again to view the dashboard.";
      error.requiresSignIn = true;
      throw error;
    }
    if (!profile) {
      const error = new Error("Profile is missing");
      error.dashboardMessage = getDashboardErrorMessage(
        error,
        "verify your school account",
      );
      throw error;
    }

    if (!profile.role) {
      const error = new Error("Role is missing from profile");
      error.dashboardMessage = "Your school account is missing a role. Ask a school administrator to check your account.";
      throw error;
    }

    const availabilityIssue = await checkDashboardAvailability(user, profile);
    if (availabilityIssue) {
      showDashboardAccessCheckError(availabilityIssue);
      return;
    }

    accessVerified = true;
    finishDashboardAccessCheck();

    dashboardAnnouncementSchoolId = profile.school_id;
    dashboardCanDeleteAnnouncements = profile.role === "admin";
    subscribeToDashboardAnnouncementChanges(profile.school_id);

    if (welcomeText) {
      welcomeText.textContent = `Welcome back, ${profile.full_name || "User"}`;
    }
    const roleChip = document.getElementById("dashboardRoleChip");
    if (roleChip && profile.role) {
      const cleanRole = String(profile.role).trim().toLowerCase();
      const roleTitles = {
        admin: "Administrator",
        teacher: "Teacher",
        accountant: "Accountant",
        receptionist: "Receptionist",
        librarian: "Librarian",
      };
      roleChip.textContent = roleTitles[cleanRole] || cleanRole;
      roleChip.hidden = false;
    }
    const todayChip = document.getElementById("dashboardTodayChip");
    if (todayChip) {
      todayChip.textContent = new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date());
      todayChip.hidden = false;
    }

    if (profile.role === "admin") {
      if (openAnnouncementBtn) openAnnouncementBtn.style.display = "flex";
      if (openClassBtn) openClassBtn.style.display = "block";
      if (openStudentBtn) openStudentBtn.style.display = "block";
      if (openTeacherBtn) openTeacherBtn.style.display = "block";
    } else if (String(profile.role || "").toLowerCase() === "receptionist") {
      if (openClassBtn) openClassBtn.style.display = "block";
      if (openStudentBtn) openStudentBtn.style.display = "block";
      if (openTeacherBtn) openTeacherBtn.style.display = "block";
      if (openAttendanceBtn) {
        openAttendanceBtn.style.display = "block";
        const cardTitle = openAttendanceBtn.querySelector("h4");
        if (cardTitle) {
          cardTitle.innerHTML = '<i class="fa-solid fa-bell-concierge" aria-hidden="true"></i> Visitors Today';
        }
      }
    }

    const allowedStaffRoles = ["admin", "teacher", "accountant"];

    if (allowedStaffRoles.includes(profile.role)) {
      if (openEnrollmentBtn) openEnrollmentBtn.style.display = "block";
    }

    const allowedAttendanceRoles = ["admin", "teacher"];

    if (allowedAttendanceRoles.includes(profile.role)) {
      if (openAttendanceBtn) openAttendanceBtn.style.display = "block";
    }

    const today = new Date().toISOString().split("T")[0];

    const { data: announcements, error: fetchError } =
      await window.supabaseClient
        .from("announcements")
        .select("*")
        .eq("school_id", profile.school_id)
        .is("target_parent_user_id", null)
        .or(`expiry_date.is.null,expiry_date.gte.${today}`)
        .order("created_at", { ascending: false });

    if (fetchError) {
      fetchError.dashboardMessage = getDashboardErrorMessage(
        fetchError,
        "view announcements for this school",
      );
      throw fetchError;
    }

    const filteredAnnouncements = (announcements || []).filter((ann) => {
      if (profile.role === "admin") return true;
      const audiences = (ann.target_audience || "").split(",").map((a) => {
        let clean = a.trim().toLowerCase();
        if (clean.endsWith("s")) clean = clean.slice(0, -1);
        return clean;
      });
      const userRole = (profile.role || "").trim().toLowerCase();
      return audiences.includes("all") || audiences.includes(userRole);
    });
    dashboardAnnouncementItems = new Map(filteredAnnouncements.map((ann) => [ann.id, ann]));

    if (filteredAnnouncements.length === 0) {
      previewContainer.innerHTML = `
     <div class="announcement-item empty-state dashboard-announcement-empty">
  <i class="fas fa-bullhorn fa-7x" aria-hidden="true"></i>
  <h4>No announcements found</h4>
  <p>Published announcements will appear here.</p>
</div>
      `;
      return;
    }

    previewContainer.innerHTML = filteredAnnouncements
      .map((ann) => {

        let statusBg = "#475569";
        let statusColor = "#ffff";
        let borderColor = "#3b82f6";

        if (ann.status === "Important") {
          statusBg = "#d97706";
          statusColor = "#ffff";
          borderColor = "#f59e0b";
        } else if (ann.status === "Urgent") {
          statusBg = "#dc2626";
          statusColor = "#ffff";
          borderColor = "#ef4444";
        }

        return `
        <div class="announcement-item dashboard-announcement" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; margin-bottom: 12px; box-shadow: inset 3.5px 0 0 ${borderColor};">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;">
            <h4 style="margin: 0; font-size: 1.02rem; font-weight: 600;">${escapeHtml(ann.title)}</h4>
            <span class="announcement-status" style="font-size: 0.72rem; padding: 4px 11px; border-radius: 999px; background: ${statusBg}; color: ${statusColor}; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;">${escapeHtml(ann.status)}</span>
          </div>
          <p style="margin: 0; font-size: 0.95rem; line-height: 1.7; white-space: pre-wrap;">${escapeHtml(ann.message)}</p>
          <div class="dashboard-announcement-footer" style="display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-top: 12px; font-size: 0.8rem;">
            <span><i class="fa-solid fa-users" style="margin-right: 4px;"></i> Target: ${escapeHtml(ann.target_audience)}</span>
            <span><i class="fa-regular fa-calendar" style="margin-right: 4px;"></i> ${ann.expiry_date || "No expiry date"}</span>
            ${dashboardCanDeleteAnnouncements ? `<div class="announcement-item-actions">
              <button type="button" class="announcement-edit-btn" data-edit-announcement="${escapeHtml(ann.id)}" aria-label="Edit announcement: ${escapeHtml(ann.title)}"><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit</button>
              <button type="button" class="announcement-delete-btn" data-announcement-id="${escapeHtml(ann.id)}" aria-label="Delete announcement: ${escapeHtml(ann.title)}"><i class="fa-solid fa-trash" aria-hidden="true"></i> Delete</button>
            </div>` : ""}
          </div>
        </div>
      `;
      })
      .join("");
  } catch (err) {
    console.error("Error loading announcements:", err);
    if (silent) return;
    const message = err.dashboardMessage || getDashboardErrorMessage(
      err,
      "load announcements",
    );
    if (!accessVerified) {
      showDashboardAccessCheckError(
        message,
        err.requiresSignIn === true,
      );
    } else {
      renderDashboardRetryMessage(
        previewContainer,
        message,
        "Retry",
        loadDashboardAnnouncements,
      );
    }
  }
}

function subscribeToDashboardAnnouncementChanges(schoolId) {
  const client = window.supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function") return;
  if (dashboardAnnouncementsChannel) return;

  dashboardAnnouncementsChannel = client
    .channel(`dashboard-announcements:${schoolId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "announcements",
        filter: `school_id=eq.${schoolId}`,
      },
      () => {
        clearTimeout(dashboardAnnouncementsRefreshTimer);
        dashboardAnnouncementsRefreshTimer = setTimeout(async () => {
          await window.invalidateSupabaseReadCache?.();
          await loadDashboardAnnouncements({ silent: true });
        }, 150);
      },
    )
    .subscribe();

  const cleanup = () => {
    clearTimeout(dashboardAnnouncementsRefreshTimer);
    if (!dashboardAnnouncementsChannel) return;
    void client.removeChannel(dashboardAnnouncementsChannel);
    dashboardAnnouncementsChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function closeAnnouncementDeleteConfirmation(confirmed) {
  const dialog = document.getElementById("announcementDeleteConfirm");
  if (!dialog || !resolveAnnouncementDeleteConfirmation) return;

  dialog.hidden = true;
  document.documentElement.classList.remove("announcement-delete-open");
  unLockBodyScroll();

  const resolve = resolveAnnouncementDeleteConfirmation;
  resolveAnnouncementDeleteConfirmation = null;
  resolve(confirmed);

  if (!confirmed && announcementDeleteFocusReturn?.isConnected) {
    announcementDeleteFocusReturn.focus();
  }
  announcementDeleteFocusReturn = null;
}

function requestAnnouncementDeleteConfirmation(title) {
  const dialog = document.getElementById("announcementDeleteConfirm");
  const message = document.getElementById("announcementDeleteMessage");
  const cancelButton = document.getElementById("cancelAnnouncementDelete");
  if (!dialog || !message || !cancelButton) return Promise.resolve(false);

  message.textContent = title
    ? `Delete “${title}”? This action cannot be undone.`
    : "This action cannot be undone.";
  announcementDeleteFocusReturn = document.activeElement;
  dialog.hidden = false;
  document.documentElement.classList.add("announcement-delete-open");
  lockBodyScroll();
  cancelButton.focus();

  return new Promise((resolve) => {
    resolveAnnouncementDeleteConfirmation = resolve;
  });
}

document.getElementById("cancelAnnouncementDelete")?.addEventListener("click", () => {
  closeAnnouncementDeleteConfirmation(false);
});

document.getElementById("confirmAnnouncementDelete")?.addEventListener("click", () => {
  closeAnnouncementDeleteConfirmation(true);
});

document.getElementById("announcementDeleteConfirm")?.addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeAnnouncementDeleteConfirmation(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && resolveAnnouncementDeleteConfirmation) {
    closeAnnouncementDeleteConfirmation(false);
  }
});

document.querySelector(".announcement-preview")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-edit-announcement]");
  if (!button || !dashboardCanDeleteAnnouncements) return;
  const announcement = dashboardAnnouncementItems.get(button.dataset.editAnnouncement);
  if (!announcement) return;
  editingAnnouncementId = announcement.id;
  document.getElementById("announcementModalTitle").textContent = "Edit Announcement";
  document.getElementById("announcementTitle").value = announcement.title || "";
  document.getElementById("announcementMessage").value = announcement.message || "";
  document.getElementById("announcementStatus").value = announcement.status || "Normal";
  document.getElementById("announcementExpiry").value = (announcement.expiry_date || "").slice(0, 10);
  const audiences = new Set(String(announcement.target_audience || "").split(",").map((value) => value.trim().toLowerCase()));
  document.querySelectorAll('input[name="announcementAudience"]').forEach((box) => {
    box.checked = audiences.has(box.value.toLowerCase());
  });
  saveAnnouncementBtn.textContent = "Save changes";
  announcementModal.style.display = "flex";
  lockBodyScroll();
  document.getElementById("announcementTitle").focus();
});

document.querySelector(".announcement-preview")?.addEventListener("click", async (event) => {
  const deleteButton = event.target.closest(".announcement-delete-btn");
  if (!deleteButton || !dashboardCanDeleteAnnouncements || !dashboardAnnouncementSchoolId) return;

  const announcementId = deleteButton.dataset.announcementId;
  if (!announcementId) return;

  const confirmed = await requestAnnouncementDeleteConfirmation(
    deleteButton.closest(".announcement-item")?.querySelector("h4")?.textContent.trim(),
  );
  if (!confirmed) return;

  deleteButton.disabled = true;
  deleteButton.textContent = "Deleting...";

  try {
    await ensureDashboardSchoolActiveFor(
      "delete announcements",
      dashboardAnnouncementSchoolId,
    );

    const { data, error } = await window.supabaseClient
      .from("announcements")
      .delete()
      .eq("id", announcementId)
      .eq("school_id", dashboardAnnouncementSchoolId)
      .select("id")
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      const notDeletedError = new Error("No announcement was deleted");
      notDeletedError.dashboardMessage = "This announcement may already be deleted, or your access may have changed. Refresh the dashboard and try again.";
      throw notDeletedError;
    }

    if (typeof showToast === "function") showToast("Announcement deleted.", "success");
    await loadDashboardAnnouncements();
  } catch (err) {
    console.error("Error deleting announcement:", err);
    if (typeof showToast === "function") {
      showToast(
        err.dashboardMessage ||
          (await getDashboardMutationErrorMessage(
            err,
            "delete announcements",
            dashboardAnnouncementSchoolId,
            "delete this announcement",
          )),
        "error",
      );
    }
    deleteButton.disabled = false;
    deleteButton.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete';
  }
});

document.addEventListener("DOMContentLoaded", () => {
  loadDashboardAnnouncements();
});

document.addEventListener("DOMContentLoaded", async () => {
  const avatarImg = document.getElementById("profileAvatar");
  if (!avatarImg) return;
  avatarImg.src = window.DEFAULT_PROFILE_AVATAR || avatarImg.src;

  const authContext = await window.getAuthContext();
  if (authContext?.profile?.photo_url) {
    avatarImg.src = authContext.profile.photo_url;
  }
});

function setDashboardMetricProgress(cardId, value) {
  const card = document.getElementById(cardId);
  if (!card) return;
  const percentage = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  card.style.setProperty("--metric-progress", `${percentage}%`);
}

async function loadDashboardStats(schoolId, userRole = "") {
  try {
    const dashboardMarker = document.getElementById("totalStudentsCount");
    if (!dashboardMarker) return;
    const normalizedRole = String(userRole || "").trim().toLowerCase();
    const isReceptionist = normalizedRole === "receptionist";
    const today = new Date().toISOString().split("T")[0];

    const [
      studentsTotalRes,
      studentsActiveRes,
      teachersTotalRes,
      teachersActiveRes,
      classesTotalRes,
      classesActiveRes,
      fourthCardResult,
    ] = await Promise.all([
      window.supabaseClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("role", "student"),
      window.supabaseClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("role", "student")
        .ilike("status", "active"),
      window.supabaseClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("role", "teacher"),
      window.supabaseClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("role", "teacher")
        .ilike("status", "active"),
      window.supabaseClient
        .from("classes")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId),
      window.supabaseClient
        .from("classes")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .ilike("status", "active"),
      isReceptionist
        ? window.supabaseClient
            .from("front_desk_visits")
            .select("status, checked_in_at")
            .eq("school_id", schoolId)
            .order("checked_in_at", { ascending: false })
            .limit(200)
        : window.supabaseClient
            .from("attendance_records")
            .select("status, attendance:attendance_id ( status )")
            .eq("school_id", schoolId)
            .gte("created_at", `${today}T00:00:00`)
            .lte("created_at", `${today}T23:59:59`),
    ]);
    if (!dashboardMarker.isConnected) return;

    const studentError = studentsTotalRes.error || studentsActiveRes.error;
    const teacherError = teachersTotalRes.error || teachersActiveRes.error;
    const classError = classesTotalRes.error || classesActiveRes.error;
    const attendanceResult = isReceptionist ? { data: null, error: null } : fourthCardResult;
    const { data: attendanceData, error: attError } = attendanceResult;

    if (studentError) {
      setDashboardMetricError(
        "totalStudentsCount",
        "studentSubtext",
        studentError,
        "load student totals",
      );
    } else {
      clearDashboardMetricError("studentSubtext");
      const totalStudents = studentsTotalRes.count || 0;
      const activeStudents = studentsActiveRes.count || 0;

      document.getElementById("totalStudentsCount").textContent = totalStudents;
      document.getElementById("studentSubtext").textContent =
        `${activeStudents} Active / ${totalStudents} Total`;
      setDashboardMetricProgress("student-dashboard-card", totalStudents ? activeStudents / totalStudents * 100 : 0);
    }

    if (teacherError) {
      setDashboardMetricError(
        "totalTeachersCount",
        "teacherSubtext",
        teacherError,
        "load teacher totals",
      );
    } else {
      clearDashboardMetricError("teacherSubtext");
      const totalTeachers = teachersTotalRes.count || 0;
      const activeTeachers = teachersActiveRes.count || 0;

      document.getElementById("totalTeachersCount").textContent = totalTeachers;
      document.getElementById("teacherSubtext").textContent =
        `${activeTeachers} Active / ${totalTeachers} Total`;
      setDashboardMetricProgress("teacher-dashboard-card", totalTeachers ? activeTeachers / totalTeachers * 100 : 0);
    }

    if (classError) {
      setDashboardMetricError(
        "totalClassesCount",
        "classSubtext",
        classError,
        "load class totals",
      );
    } else {
      clearDashboardMetricError("classSubtext");
      const totalClasses = classesTotalRes.count || 0;
      const activeClasses = classesActiveRes.count || 0;

      document.getElementById("totalClassesCount").textContent = totalClasses;
      document.getElementById("classSubtext").textContent =
        `${activeClasses} Active / ${totalClasses} Total`;
      setDashboardMetricProgress("class-dashboard-card", totalClasses ? activeClasses / totalClasses * 100 : 0);
    }

    if (isReceptionist) {
      const visitsRes = fourthCardResult;
      const countEl = document.getElementById("attendanceCount");
      const subtextEl = document.getElementById("attendanceSubtext");
      clearDashboardMetricError("attendanceSubtext");
      if (visitsRes?.error) {
        if (countEl) countEl.textContent = "0";
        if (subtextEl) {
          subtextEl.textContent = "Front Desk ready";
          subtextEl.style.color = "#64748b";
          subtextEl.style.fontWeight = "normal";
        }
        setDashboardMetricProgress("attendance-dashboard-card", 0);
        return;
      }
      const rows = visitsRes?.data || [];
      const now = new Date();
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const arrivalsToday = rows.filter((row) => {
        const d = new Date(row.checked_in_at || "");
        if (Number.isNaN(d.getTime())) return false;
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        return key === todayKey;
      }).length;
      const onCampusNow = rows.filter((row) => row.status === "checked_in").length;
      if (countEl) countEl.textContent = String(arrivalsToday);
      if (subtextEl) {
        subtextEl.textContent = `${onCampusNow} On Campus Now`;
        subtextEl.style.color = onCampusNow > 0 ? "#047857" : "#64748b";
        subtextEl.style.fontWeight = "600";
      }
      setDashboardMetricProgress(
        "attendance-dashboard-card",
        arrivalsToday ? Math.round((onCampusNow / arrivalsToday) * 100) : 0,
      );
      return;
    }

    if (attError) {
      setDashboardMetricError(
        "attendanceCount",
        "attendanceSubtext",
        attError,
        "load today’s attendance summary",
      );
      return;
    }

    clearDashboardMetricError("attendanceSubtext");
    if (attendanceData && attendanceData.length > 0) {

      const submittedRecords = attendanceData.filter(
        (row) => (row.attendance?.status || "").toLowerCase() === "submitted",
      );

      if (submittedRecords.length > 0) {
        const presentCount = submittedRecords.filter(
          (row) => (row.status || "").toLowerCase() === "present",
        ).length;

        const percentage = Math.round(
          (presentCount / submittedRecords.length) * 100,
        );
        setDashboardMetricProgress("attendance-dashboard-card", percentage);
        document.getElementById("attendanceCount").textContent =
          `${percentage}%`;

        let statusLabel = "Normal";
        let statusColor = "#475569";

        if (percentage >= 90) {
          statusLabel = "Excellent";
          statusColor = "#16a34a";
        } else if (percentage >= 75) {
          statusLabel = "Normal";
          statusColor = "#2563eb";
        } else if (percentage >= 50) {
          statusLabel = "Needs Attention";
          statusColor = "#d97706";
        } else {
          statusLabel = "Bad";
          statusColor = "#dc2626";
        }

        const subtextEl = document.getElementById("attendanceSubtext");
        subtextEl.textContent = statusLabel;
        subtextEl.style.color = statusColor;
        subtextEl.style.fontWeight = "600";
      } else {

        setDashboardMetricProgress("attendance-dashboard-card", 0);
        document.getElementById("attendanceCount").textContent = "0%";
        const subtextEl = document.getElementById("attendanceSubtext");
        subtextEl.textContent = "No submitted records";
        subtextEl.style.color = "#64748b";
        subtextEl.style.fontWeight = "normal";
      }
    } else {

      setDashboardMetricProgress("attendance-dashboard-card", 0);
      document.getElementById("attendanceCount").textContent = "0%";
      const subtextEl = document.getElementById("attendanceSubtext");
      subtextEl.textContent = "No records today";
      subtextEl.style.color = "#64748b";
      subtextEl.style.fontWeight = "normal";
    }
  } catch (err) {
    console.error("Error loading dashboard stats:", err);
    for (const [countId, detailId, action] of [
      ["totalStudentsCount", "studentSubtext", "load student totals"],
      ["totalTeachersCount", "teacherSubtext", "load teacher totals"],
      ["totalClassesCount", "classSubtext", "load class totals"],
      ["attendanceCount", "attendanceSubtext", "load today’s attendance summary"],
    ]) {
      setDashboardMetricError(countId, detailId, err, action);
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  window.clearAuthWelcome?.();
  try {
    const dashParams = new URLSearchParams(window.location.search);
    if (dashParams.get("error") === "access_denied") {
      if (typeof showToast === "function") {
        showToast("Access denied. You do not have permission to view that page.", "error");
      }
      dashParams.delete("error");
      const cleanQuery = dashParams.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash || ""}`,
      );
    }

    const authContext = await window.getAuthContext();
    const user = authContext?.user;
    const profile = authContext?.profile;
    if (DASHBOARD_SEPARATE_APP_ROLES.has(String(profile?.role || "").toLowerCase())) {
      finishDashboardAccessCheck();
      window.location.replace("/index.html?error=separate_app_role");
      return;
    }
    if (!user) {
      showDashboardAccessCheckError(
        "Your sign-in session has ended. Sign in again to view the dashboard.",
        true,
      );
      return;
    }

    if (!profile?.school_id) {
      console.error("Could not determine user school ID from the cached auth context.");
      showDashboardAccessCheckError(
        "Your account is not linked to a school. Ask a school administrator to check your profile.",
      );
      return;
    }

    const availabilityIssue = await checkDashboardAvailability(user, profile);
    if (availabilityIssue) {
      showDashboardAccessCheckError(availabilityIssue);
      return;
    }

    const schoolId = profile.school_id;
    window.currentSchoolId = schoolId;

    const enrollmentCard = document.getElementById("enrollment-dashboard-card");
    const canViewEnrollmentStats = ["admin", "teacher", "accountant"]
      .includes(profile.role);
    if (enrollmentCard) enrollmentCard.hidden = !canViewEnrollmentStats;
    const dashboardLoads = [
      loadDashboardRecentActivities(schoolId),
      loadDashboardStats(schoolId, profile.role),
      loadSchoolInsights(schoolId, profile.role),
    ];
    if (canViewEnrollmentStats) dashboardLoads.push(loadEnrollmentStats("year"));
    window.bindPageRefreshButton?.("refreshDashboardBtn", async () => {
      const tasks = [
        loadDashboardAnnouncements({ silent: true }),
        loadDashboardRecentActivities(schoolId),
        loadDashboardStats(schoolId, profile.role),
        loadSchoolInsights(schoolId, profile.role),
        updateNotificationBadge(user.id),
      ];
      if (canViewEnrollmentStats) tasks.push(loadEnrollmentStats("year"));
      await Promise.allSettled(tasks);
    });
    startDashboardSubscription(
      () => subscribeToRecentActivities(schoolId, profile.role),
      "recent activity",
    );
    startDashboardSubscription(
      () => subscribeToNotificationBadge(user.id),
      "notification badge",
    );
    await Promise.allSettled(dashboardLoads);
  } catch (err) {
    console.error("Error loading dashboard data:", err);
    showDashboardAccessCheckError(
      getDashboardErrorMessage(err, "load your dashboard"),
    );
  }
});

async function updateNotificationBadge(userId) {
  try {

    const { error, count } = await window.supabaseClient
      .from("notifications")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("is_read", false);

    const badge = document.getElementById("sidebarNotificationBadge");
    if (!badge) return;

    if (error) {
      console.error("Error fetching dashboard notifications:", error);
      badge.textContent = "";
      badge.style.display = "none";
      const notificationLink = document.getElementById("navNotifications");
      if (notificationLink) {
        notificationLink.title = getDashboardErrorMessage(
          error,
          "load the notification count",
        );
      }
      return;
    }

    const unreadCount = count ?? 0;

    if (unreadCount > 0) {
      badge.textContent = unreadCount;
      badge.style.display = "inline-block";
      const notificationLink = document.getElementById("navNotifications");
      if (notificationLink) notificationLink.removeAttribute("title");
    } else {
      badge.style.display = "none";
      const notificationLink = document.getElementById("navNotifications");
      if (notificationLink) notificationLink.removeAttribute("title");
    }
  } catch (err) {
    console.error("Error fetching notifications:", err);
  }
}

let notificationBadgeChannel = null;
let notificationBadgeUserId = null;
let notificationBadgeRefreshTimer = null;

function subscribeToNotificationBadge(userId) {
  const client = window.supabaseClient;
  if (!client || !userId) return;
  if (notificationBadgeChannel && notificationBadgeUserId === userId) return;

  if (notificationBadgeChannel) {
    void client.removeChannel(notificationBadgeChannel);
    notificationBadgeChannel = null;
  }

  notificationBadgeUserId = userId;
  notificationBadgeChannel = client
    .channel(`notification-badge:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      },
      () => refreshNotificationBadgeSoon(userId),
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      },
      () => refreshNotificationBadgeSoon(userId),
    )
    .on(
      "postgres_changes",
      {
        event: "DELETE",
        schema: "public",
        table: "notifications",
      },
      (payload) => {
        if (!payload?.old?.user_id || payload.old.user_id === userId) {
          refreshNotificationBadgeSoon(userId);
        }
      },
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        refreshNotificationBadgeSoon(userId);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn(`Notification badge realtime subscription status: ${status}`);
      }
    });
}

function refreshNotificationBadgeSoon(userId) {
  clearTimeout(notificationBadgeRefreshTimer);
  notificationBadgeRefreshTimer = setTimeout(async () => {
    await window.invalidateSupabaseReadCache?.();
    await updateNotificationBadge(userId);
  }, 120);
}

async function loadEnrollmentStats(
  filterType = "year",
  customStart = null,
  customEnd = null,
) {
  try {
    const totalElement = document.getElementById("totalEnrollmentCount");
    const activeElement = document.getElementById("activeEnrollmentCount");
    const genderElement = document.getElementById("genderBreakdownCount");
    const errorElement = document.getElementById("enrollmentStatsError");
    if (!totalElement || !activeElement || !genderElement) return;

    const activeSchoolId = window.currentSchoolId;

    if (!activeSchoolId) {
      console.warn("Active school ID not found yet.");
      return;
    }

    const authContext = await window.getAuthContext?.();
    let user = authContext?.user || null;
    let userRole = authContext?.profile?.role || null;

    if (!user) {
      const {
        data: { user: fetchedUser },
        error: authError,
      } = await window.supabaseClient.auth.getUser();
      if (authError) throw authError;
      user = fetchedUser;
    }

    if (!user) {
      const error = new Error("Sign in required");
      error.code = "42501";
      throw error;
    }

    if (!userRole) {
      const { data: profile, error: profileError } = await window.supabaseClient
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();

      if (profileError || !profile) {
        throw profileError || new Error("Could not verify the signed-in user's role.");
      }
      userRole = profile.role;
    }

    const formattedStart = customStart ? `${customStart}T00:00:00` : null;
    const formattedEnd = customEnd ? `${customEnd}T23:59:59` : null;

    const { data: stats, error } = await window.supabaseClient.rpc(
      "get_dashboard_stats",
      {
        p_school_id: activeSchoolId,
        p_user_id: user.id,
        p_role: userRole,
        p_filter_type: filterType,
        p_custom_start: formattedStart,
        p_custom_end: formattedEnd,
      },
    );

    if (error) throw error;

    // The request may finish after SPA navigation has removed the dashboard.
    if (
      !totalElement.isConnected ||
      !activeElement.isConnected ||
      !genderElement.isConnected
    ) {
      return;
    }

    totalElement.textContent = (stats.total || 0).toLocaleString();
    activeElement.textContent = (stats.active || 0).toLocaleString();
    genderElement.textContent = `${stats.boys || 0} / ${stats.girls || 0}`;
    if (errorElement) {
      errorElement.hidden = true;
      errorElement.textContent = "";
    }
  } catch (err) {
    console.error("Error loading enrollment stats:", err);
    const totalElement = document.getElementById("totalEnrollmentCount");
    const activeElement = document.getElementById("activeEnrollmentCount");
    const genderElement = document.getElementById("genderBreakdownCount");
    const errorElement = document.getElementById("enrollmentStatsError");
    if (!totalElement?.isConnected) return;
    totalElement.textContent = "—";
    if (activeElement) activeElement.textContent = "—";
    if (genderElement) genderElement.textContent = "— / —";
    if (errorElement) {
      errorElement.textContent = getDashboardErrorMessage(
        err,
        "load enrollment statistics",
      );
      errorElement.hidden = false;
    }
  }
}

const dateModal = document.getElementById("dateRangeModal");
const closeDateModalBtn = document.getElementById("closeDateModal");
const cancelDateModalBtn = document.getElementById("cancelDateModal");
const applyDateBtn = document.getElementById("applyDateBtn");

document
  .querySelector(".filter-menu a.custom-date")
  .addEventListener("click", (e) => {
    e.preventDefault();
    dateModal.style.display = "flex";
  });

closeDateModalBtn.addEventListener("click", closeDateModal);
cancelDateModalBtn.addEventListener("click", closeDateModal);

applyDateBtn.addEventListener("click", async () => {
  const startDate = document.getElementById("startDateInput").value;
  const endDate = document.getElementById("endDateInput").value;

  if (!startDate || !endDate) {
    showToast("Please select both start and end dates.", "error");
    return;
  }

  if (startDate > endDate) {
    showToast("Start date cannot be after end date.", "error");
    return;
  }

  const btnSpan = document.querySelector(".filter-dropdown .selected-filter");
  if (btnSpan) btnSpan.textContent = `${startDate} to ${endDate}`;

  dateModal.style.display = "none";

  unLockBodyScroll();

  await loadEnrollmentStats("custom", startDate, endDate);
});

document.querySelectorAll(".filter-menu a").forEach((link) => {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    const filterText = e.target.textContent;
    const filterType = e.target.getAttribute("data-filter");

    // The custom option opens the date-range modal; it must not query without dates.
    if (filterType === "custom") return;

    const btnSpan = e.target
      .closest(".filter-dropdown")
      .querySelector(".selected-filter");
    if (btnSpan) btnSpan.textContent = filterText;

    loadEnrollmentStats(filterType);
  });
});
