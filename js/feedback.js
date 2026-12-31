const FEEDBACK_PAGE_SIZE = 25;

const FEEDBACK_CATEGORY_LABELS = {
  bug: "Bug Report",
  feature: "Feature Idea",
  ui_ux: "Design & UX",
  performance: "Speed / Performance",
  question: "Question / Help",
  general: "General",
};

const FEEDBACK_PRIORITY_LABELS = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

const FEEDBACK_STATUS_LABELS = {
  new: "New",
  in_review: "In Review",
  planned: "Planned",
  resolved: "Resolved",
  closed: "Closed",
};

const FEEDBACK_RATING_LABELS = {
  1: "1 / 5 · Needs major work",
  2: "2 / 5 · Below expectations",
  3: "3 / 5 · Good overall",
  4: "4 / 5 · Very good",
  5: "5 / 5 · Excellent",
};

const feedbackState = {
  auth: null,
  isSuperAdmin: false,
  schoolName: "",
  submissionsEnabled: true,
  supportEmail: "",
  supportPhone: "",
  platformName: "T-HUB Platform",
  activeMode: "submit",
  selectedCategory: "general",
  selectedPriority: "normal",
  selectedRating: null,
  allRows: [],
  rowsById: new Map(),
  filteredRows: [],
  page: 0,
  filters: {
    status: "",
    category: "",
    priority: "",
    query: "",
  },
  activeDetailId: null,
  pendingDeleteId: null,
  loadingInbox: false,
};

function resolveFeedbackBackDestination(fromParam = "") {
  const key = String(fromParam || "").trim().toLowerCase();
  if (key === "guide" || key === "user-guide") {
    return { href: "user-guide.html", label: "Back" };
  }
  return { href: "settings.html", label: "Back" };
}

function resolveFeedbackPageAreaParam(pageParam = "", availableOptions = []) {
  const raw = String(pageParam || "").trim().toLowerCase();
  if (!raw) return "";
  const slugMap = {
    dashboard: "Dashboard",
    "front-desk": "Front Desk",
    students: "Students",
    "parent-invitations": "Parent Invitations",
    "parent-messages": "Parent Messages",
    teachers: "Teachers",
    academics: "Academics",
    enrollment: "Enrollment",
    "teacher-assignment": "Teacher Assignment",
    timetable: "Timetable",
    "my-timetable": "Timetable",
    "my-assignments": "Teacher Assignment",
    attendance: "Attendance",
    grades: "Grades",
    finance: "Finance & Fee Structures",
    structures: "Finance & Fee Structures",
    library: "Library & Books",
    books: "Library & Books",
    reports: "Reports & Report Cards",
    "student-report-cards": "Reports & Report Cards",
    "student-reports": "Reports & Report Cards",
    "teacher-reports": "Reports & Report Cards",
    "class-report": "Reports & Report Cards",
    "subject-report": "Reports & Report Cards",
    "attendance-report": "Reports & Report Cards",
    "financial-report": "Reports & Report Cards",
    "library-reports": "Reports & Report Cards",
    settings: "Settings & System Users",
    "system-users": "Settings & System Users",
    "my-profile": "Settings & System Users",
    "school-information": "Settings & System Users",
    "user-guide": "Settings & System Users",
    "audit-logs": "Settings & System Users",
    subscription: "Subscription & Billing",
    feedback: "General / Whole Platform",
  };
  const mapped = slugMap[raw];
  if (mapped && (!availableOptions.length || availableOptions.includes(mapped))) {
    return mapped;
  }
  const exact = availableOptions.find((opt) => opt.toLowerCase() === raw);
  return exact || "";
}

function formatFeedbackRoleLabel(role, isSuperAdmin = false) {
  if (isSuperAdmin) return "Super Admin";
  const key = String(role || "").trim().toLowerCase();
  const labels = {
    admin: "Administrator",
    accountant: "Accountant",
    teacher: "Teacher",
    receptionist: "Receptionist",
    librarian: "Librarian",
    student: "Student",
    parent: "Parent",
    "super-admin": "Super Admin",
    super_admin: "Super Admin",
  };
  if (labels[key]) return labels[key];
  if (!key) return "Staff";
  return key.charAt(0).toUpperCase() + key.slice(1).replace(/[_-]+/g, " ");
}

function validateFeedbackDraft(draft = {}) {
  const category = String(draft.category || "general").trim().toLowerCase();
  if (!(category in FEEDBACK_CATEGORY_LABELS)) {
    return { valid: false, message: "Choose a valid feedback category." };
  }

  const priority = String(draft.priority || "normal").trim().toLowerCase();
  if (!(priority in FEEDBACK_PRIORITY_LABELS)) {
    return { valid: false, message: "Choose a valid urgency level." };
  }

  const rawRating = draft.rating;
  let rating = null;
  if (rawRating !== null && rawRating !== undefined && String(rawRating).trim() !== "") {
    const parsedRating = Number(rawRating);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return { valid: false, message: "Experience rating must be between 1 and 5 stars." };
    }
    rating = parsedRating;
  }

  const pageArea = String(draft.pageArea ?? draft.page_area ?? "").trim();
  if (pageArea.length > 120) {
    return { valid: false, message: "Page or module name must be 120 characters or fewer." };
  }

  const subject = String(draft.subject || "").trim();
  if (subject.length < 3 || subject.length > 160) {
    return {
      valid: false,
      message: "Please enter a clear subject between 3 and 160 characters.",
    };
  }

  const message = String(draft.message || "").trim();
  if (message.length < 5 || message.length > 4000) {
    return {
      valid: false,
      message: "Please enter feedback details between 5 and 4000 characters.",
    };
  }

  return {
    valid: true,
    payload: {
      category,
      priority,
      rating,
      page_area: pageArea || null,
      subject,
      message,
    },
  };
}

function getFeedbackShortPlatformName() {
  const raw =
    String(
      (typeof feedbackState !== "undefined" ? feedbackState?.platformName : "") ||
        (typeof window !== "undefined" &&
          typeof window.getPlatformBrandName === "function" &&
          window.getPlatformBrandName({ short: true })) ||
        "",
    ).trim() || "T-HUB";
  return raw.replace(/\s+Platform$/i, "").trim() || raw;
}

function buildFeedbackInsertPayload(draft = {}, context = {}) {
  const validated = validateFeedbackDraft(draft);
  if (!validated.valid) {
    return { error: validated.message, payload: null };
  }

  const userId = String(context.userId || "").trim();
  if (!userId) {
    return { error: "A signed-in account is required to submit feedback.", payload: null };
  }

  const submitterName =
    String(context.submitterName || "").trim().slice(0, 150) ||
    `${getFeedbackShortPlatformName()} User`;
  const submitterEmail =
    String(context.submitterEmail || "").trim().slice(0, 254) || null;
  const submitterRole =
    String(context.submitterRole || "staff").trim().slice(0, 50) || "staff";
  const schoolId = String(context.schoolId || "").trim() || null;
  const schoolNameSnapshot = schoolId
    ? String(context.schoolName || "").trim().slice(0, 200) || null
    : null;
  const pageUrl = String(context.pageUrl || "").trim().slice(0, 500) || null;

  return {
    error: null,
    payload: {
      user_id: userId,
      school_id: schoolId,
      submitter_name: submitterName,
      submitter_email: submitterEmail,
      submitter_role: submitterRole,
      school_name_snapshot: schoolNameSnapshot,
      category: validated.payload.category,
      priority: validated.payload.priority,
      rating: validated.payload.rating,
      page_area: validated.payload.page_area,
      subject: validated.payload.subject,
      message: validated.payload.message,
      page_url: pageUrl,
      status: "new",
    },
  };
}

function summarizeFeedbackRows(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  let newCount = 0;
  let inReviewCount = 0;
  let plannedCount = 0;
  let resolvedCount = 0;
  let urgentCount = 0;

  for (const row of list) {
    const status = String(row?.status || "new").trim().toLowerCase();
    const priority = String(row?.priority || "normal").trim().toLowerCase();

    if (status === "new") newCount += 1;
    else if (status === "in_review") inReviewCount += 1;
    else if (status === "planned") plannedCount += 1;
    else if (status === "resolved" || status === "closed") resolvedCount += 1;

    if (priority === "urgent" && status !== "resolved" && status !== "closed") {
      urgentCount += 1;
    }
  }

  return {
    total: list.length,
    newCount,
    inReviewCount,
    plannedCount,
    activeCount: inReviewCount + plannedCount,
    resolvedCount,
    urgentCount,
  };
}

function filterFeedbackRows(rows = [], filters = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const statusFilter = String(filters.status || "").trim().toLowerCase();
  const categoryFilter = String(filters.category || "").trim().toLowerCase();
  const priorityFilter = String(filters.priority || "").trim().toLowerCase();
  const query = String(filters.query || "").trim().toLowerCase();

  return list.filter((row) => {
    const rowStatus = String(row?.status || "new").trim().toLowerCase();
    const rowCategory = String(row?.category || "general").trim().toLowerCase();
    const rowPriority = String(row?.priority || "normal").trim().toLowerCase();

    if (statusFilter && rowStatus !== statusFilter) return false;
    if (categoryFilter && rowCategory !== categoryFilter) return false;
    if (priorityFilter && rowPriority !== priorityFilter) return false;

    if (!query) return true;

    const haystack = [
      row?.subject,
      row?.message,
      row?.submitter_name,
      row?.submitter_email,
      row?.submitter_role,
      row?.school_name_snapshot,
      row?.page_area,
      row?.admin_notes,
      FEEDBACK_CATEGORY_LABELS[rowCategory],
      FEEDBACK_STATUS_LABELS[rowStatus],
      FEEDBACK_PRIORITY_LABELS[rowPriority],
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function sanitizeFeedbackCsvCell(value) {
  const raw = String(value ?? "");
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const safe = /^[=+\-@\t]/.test(normalized) ? `'${normalized}` : normalized;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildFeedbackCsvContent(rows = []) {
  const headers = [
    "Submitted At",
    "Sender Name",
    "Sender Email",
    "Role",
    "School",
    "Category",
    "Priority",
    "Rating",
    "Module",
    "Status",
    "Subject",
    "Message",
    "Admin Notes",
  ];
  const lines = [headers.map((h) => sanitizeFeedbackCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.created_at || "",
        row.submitter_name || "",
        row.submitter_email || "",
        row.submitter_role || "",
        row.school_name_snapshot || "No School",
        FEEDBACK_CATEGORY_LABELS[row.category] || row.category || "",
        FEEDBACK_PRIORITY_LABELS[row.priority] || row.priority || "",
        row.rating ?? "",
        row.page_area || "",
        FEEDBACK_STATUS_LABELS[row.status] || row.status || "",
        row.subject || "",
        row.message || "",
        row.admin_notes || "",
      ]
        .map((val) => sanitizeFeedbackCsvCell(val))
        .join(","),
    );
  }
  return lines.join("\r\n");
}

function formatFeedbackErrorMessage(error, action = "submit") {
  const code = String(error?.code || "").trim();
  const message = String(error?.message || "").toLowerCase();

  if (code === "42P01" || (message.includes("feedback") && message.includes("does not exist"))) {
    return "The feedback database table is not deployed yet. Run the latest feedback migration SQL in Supabase.";
  }
  if (code === "42501" || message.includes("row-level security") || message.includes("permission denied")) {
    if (action === "submit" && !feedbackState.submissionsEnabled && !feedbackState.isSuperAdmin) {
      const contact = [feedbackState.supportEmail, feedbackState.supportPhone].filter(Boolean).join(" / ");
      return contact
        ? `Platform feedback submissions are currently paused. Please contact ${contact}.`
        : "Platform feedback submissions are currently disabled by the Super Admin.";
    }
    return action === "submit"
      ? "Could not save your feedback because session permissions are unavailable. Please refresh or sign in again."
      : "Only verified platform Super Admins can view or manage submitted feedback rows.";
  }
  if (code === "23514" || message.includes("check constraint")) {
    return "Some feedback fields fell outside allowed length or option rules. Please review your entry and try again.";
  }
  return error?.message || `Could not ${action} feedback right now. Please try again.`;
}

function escapeFbHtml(value) {
  if (typeof window.escapeHTML === "function") return window.escapeHTML(value);
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatFbDateTime(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function resolveFeedbackSuperAdmin(client, user) {
  if (!client || !user?.id) return false;

  try {
    const { data: cpAdmin, error: cpError } = await client
      .from("cp_admins")
      .select("id, role, status")
      .eq("id", user.id)
      .maybeSingle();

    if (!cpError && cpAdmin) {
      const status = String(cpAdmin.status || "").trim().toLowerCase();
      const role = String(cpAdmin.role || "").trim().toLowerCase().replace(/_/g, "-");
      if (status === "active" && role === "super-admin") {
        return true;
      }
    }
  } catch (err) {
    console.warn("cp_admins check skipped:", err);
  }

  try {
    const { data, error } = await client.rpc("is_super_admin");
    if (!error && data === true) return true;
  } catch (err) {
    console.warn("is_super_admin RPC check skipped:", err);
  }

  return false;
}

async function resolveFeedbackContext(forceRefresh = false) {
  const client = window.supabaseClient;
  if (!client) return null;

  let user = null;
  let profile = null;

  if (typeof window.getAuthContext === "function") {
    const ctx = await window.getAuthContext(forceRefresh);
    user = ctx?.user || null;
    profile = ctx?.profile || null;
  }

  if (!user) {
    const { data: userData, error: userErr } = await client.auth.getUser();
    if (userErr || !userData?.user) return null;
    user = userData.user;
  }

  const isSuperAdmin = await resolveFeedbackSuperAdmin(client, user);

  let schoolName = "";
  const schoolId = profile?.school_id || null;
  if (schoolId) {
    try {
      const { data: schoolData } = await client
        .from("schools")
        .select("school_name")
        .eq("id", schoolId)
        .maybeSingle();
      schoolName = String(schoolData?.school_name || "").trim();
    } catch {
      schoolName = "";
    }
  }

  const submitterName =
    String(profile?.full_name || "").trim() ||
    String(user.user_metadata?.full_name || "").trim() ||
    String(user.email || "").split("@")[0] ||
    `${getFeedbackShortPlatformName()} User`;

  return {
    user,
    profile,
    isSuperAdmin,
    schoolId,
    schoolName,
    submitterName,
    submitterEmail: String(user.email || "").trim(),
    rawRole: isSuperAdmin ? "super-admin" : String(profile?.role || "staff").trim().toLowerCase(),
  };
}

function showFeedbackFormAlert(message = "", type = "info") {
  const box = document.getElementById("feedbackFormAlert");
  if (!box) return;
  const text = String(message || "").trim();
  if (!text) {
    box.hidden = true;
    box.textContent = "";
    box.className = "fb-alert";
    return;
  }

  const icon =
    type === "success"
      ? "fa-circle-check"
      : type === "error"
        ? "fa-circle-exclamation"
        : "fa-circle-info";
  box.className = `fb-alert is-${type}`;
  box.innerHTML = `<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${escapeFbHtml(text)}</span>`;
  box.hidden = false;
}

function readSessionFeedbackHistory(userId) {
  if (!userId || typeof window.sessionStorage === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(`thub_feedback_session_${userId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function pushSessionFeedbackHistory(userId, item) {
  if (!userId || typeof window.sessionStorage === "undefined") return;
  try {
    const current = readSessionFeedbackHistory(userId);
    const updated = [item, ...current].slice(0, 5);
    window.sessionStorage.setItem(`thub_feedback_session_${userId}`, JSON.stringify(updated));
  } catch {
    // Session history is convenience-only.
  }
}

function renderSessionFeedbackHistory(userId) {
  const card = document.getElementById("fbSessionHistoryCard");
  const listEl = document.getElementById("fbSessionHistoryList");
  const countEl = document.getElementById("fbSessionCountPill");
  if (!card || !listEl) return;

  const items = readSessionFeedbackHistory(userId);
  if (!items.length) {
    card.hidden = true;
    listEl.innerHTML = "";
    return;
  }

  if (countEl) countEl.textContent = String(items.length);
  listEl.innerHTML = items
    .map(
      (item) => `
    <li class="fb-session-item">
      <div class="fb-session-item-top">
        <span>${escapeFbHtml(item.subject || "Feedback submitted")}</span>
        <span class="fb-badge fb-badge--${escapeFbHtml(item.category || "general")}">${escapeFbHtml(
          FEEDBACK_CATEGORY_LABELS[item.category] || item.category || "General",
        )}</span>
      </div>
      <small>${escapeFbHtml(FEEDBACK_PRIORITY_LABELS[item.priority] || "Normal")} · ${escapeFbHtml(
        formatFbDateTime(item.createdAt),
      )}</small>
    </li>
  `,
    )
    .join("");
  card.hidden = false;
}

function syncCategorySelection(category) {
  const normalized = category in FEEDBACK_CATEGORY_LABELS ? category : "general";
  feedbackState.selectedCategory = normalized;
  const hiddenInput = document.getElementById("fbCategoryInput");
  if (hiddenInput) hiddenInput.value = normalized;
  document.querySelectorAll("#fbCategoryPills [data-fb-category]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.fbCategory === normalized);
  });
}

function syncPrioritySelection(priority) {
  const normalized = priority in FEEDBACK_PRIORITY_LABELS ? priority : "normal";
  feedbackState.selectedPriority = normalized;
  const hiddenInput = document.getElementById("fbPriorityInput");
  if (hiddenInput) hiddenInput.value = normalized;
  document.querySelectorAll("#fbPriorityPills [data-fb-priority]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.fbPriority === normalized);
  });
}

function syncRatingSelection(ratingValue) {
  const parsed = ratingValue ? Number(ratingValue) : null;
  const validRating =
    Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : null;
  feedbackState.selectedRating = validRating;

  const hiddenInput = document.getElementById("fbRatingInput");
  const textEl = document.getElementById("fbRatingText");
  const clearBtn = document.getElementById("fbClearRatingBtn");

  if (hiddenInput) hiddenInput.value = validRating ? String(validRating) : "";
  if (textEl) {
    textEl.textContent = validRating
      ? FEEDBACK_RATING_LABELS[validRating]
      : "Not rated";
  }
  if (clearBtn) clearBtn.hidden = !validRating;

  document.querySelectorAll("#fbRatingPills [data-fb-rating]").forEach((btn) => {
    const val = Number(btn.dataset.fbRating);
    btn.classList.toggle("is-active", Boolean(validRating && val <= validRating));
  });
}

function syncCharacterCounters() {
  const subjectInput = document.getElementById("fbSubject");
  const subjectCount = document.getElementById("fbSubjectCount");
  const messageInput = document.getElementById("fbMessage");
  const messageCount = document.getElementById("fbMessageCount");

  if (subjectInput && subjectCount) {
    subjectCount.textContent = `${subjectInput.value.length} / 160`;
  }
  if (messageInput && messageCount) {
    messageCount.textContent = `${messageInput.value.length} / 4000`;
  }
}

function applyFeedbackMode(mode) {
  const nextMode = feedbackState.isSuperAdmin && mode === "inbox" ? "inbox" : "submit";
  feedbackState.activeMode = nextMode;

  const submitSection = document.getElementById("fbSubmitSection");
  const inboxSection = document.getElementById("fbInboxSection");
  const standardOverview = document.getElementById("fbStandardOverview");
  const adminKpis = document.getElementById("fbAdminKpis");
  const tabSubmit = document.getElementById("fbTabSubmit");
  const tabInbox = document.getElementById("fbTabInbox");

  if (submitSection) submitSection.hidden = nextMode !== "submit";
  if (inboxSection) inboxSection.hidden = !feedbackState.isSuperAdmin || nextMode !== "inbox";
  if (standardOverview) standardOverview.hidden = feedbackState.isSuperAdmin && nextMode === "inbox";
  if (adminKpis) adminKpis.hidden = !feedbackState.isSuperAdmin || nextMode !== "inbox";

  if (tabSubmit) {
    const active = nextMode === "submit";
    tabSubmit.classList.toggle("is-active", active);
    tabSubmit.setAttribute("aria-selected", String(active));
  }
  if (tabInbox) {
    const active = nextMode === "inbox";
    tabInbox.classList.toggle("is-active", active);
    tabInbox.setAttribute("aria-selected", String(active));
  }
}

function updateAdminKpisUI(rows = []) {
  const stats = summarizeFeedbackRows(rows);
  const setText = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };

  setText("fbKpiTotal", String(stats.total));
  setText(
    "fbKpiTotalSub",
    stats.total === 1 ? "1 submission stored" : `${stats.total} submissions stored`,
  );
  setText("fbKpiNew", String(stats.newCount));
  setText(
    "fbKpiNewSub",
    stats.urgentCount > 0
      ? `${stats.urgentCount} open urgent item${stats.urgentCount === 1 ? "" : "s"}`
      : "Awaiting initial Super Admin review",
  );
  setText("fbKpiActive", String(stats.activeCount));
  setText(
    "fbKpiActiveSub",
    `${stats.inReviewCount} in review · ${stats.plannedCount} planned`,
  );
  setText("fbKpiResolved", String(stats.resolvedCount));
  setText("fbKpiResolvedSub", "Resolved or closed feedback");

  const badge = document.getElementById("fbInboxBadge");
  if (badge) {
    badge.textContent = String(stats.newCount);
    badge.hidden = stats.newCount <= 0;
  }
}

function renderStarsMarkup(rating) {
  const count = Number(rating);
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    return '<span class="fb-cell-sub">No rating</span>';
  }
  let stars = "";
  for (let i = 1; i <= 5; i += 1) {
    stars += i <= count
      ? '<i class="fa-solid fa-star" aria-hidden="true"></i>'
      : '<i class="fa-regular fa-star" aria-hidden="true"></i>';
  }
  return `<span class="fb-stars-display" aria-label="${count} out of 5 stars">${stars}</span>`;
}

function renderFeedbackInboxTable() {
  const tbody = document.getElementById("feedbackTableBody");
  const showingPill = document.getElementById("fbShowingPill");
  const summaryEl = document.getElementById("fbPageSummary");
  const prevBtn = document.getElementById("fbPrevPageBtn");
  const nextBtn = document.getElementById("fbNextPageBtn");
  const exportBtn = document.getElementById("fbExportCsvBtn");

  if (!tbody) return;

  const filtered = filterFeedbackRows(feedbackState.allRows, feedbackState.filters);
  feedbackState.filteredRows = filtered;

  const totalPages = Math.max(1, Math.ceil(filtered.length / FEEDBACK_PAGE_SIZE));
  if (feedbackState.page >= totalPages) feedbackState.page = totalPages - 1;
  if (feedbackState.page < 0) feedbackState.page = 0;

  const start = feedbackState.page * FEEDBACK_PAGE_SIZE;
  const pageRows = filtered.slice(start, start + FEEDBACK_PAGE_SIZE);

  if (showingPill) {
    showingPill.textContent = `${filtered.length} matching`;
  }
  if (exportBtn) {
    exportBtn.disabled = filtered.length === 0;
  }

  if (summaryEl) {
    if (filtered.length === 0) {
      summaryEl.textContent = "0 matching records";
    } else {
      summaryEl.textContent = `Showing ${start + 1}–${start + pageRows.length} of ${filtered.length} submissions`;
    }
  }
  if (prevBtn) prevBtn.disabled = feedbackState.page <= 0;
  if (nextBtn) nextBtn.disabled = feedbackState.page + 1 >= totalPages;

  if (!pageRows.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="fb-table-empty">
          ${
            feedbackState.loadingInbox
              ? "Loading feedback submissions…"
              : "No feedback submissions match your active filters."
          }
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = pageRows
    .map((row) => {
      const category = String(row.category || "general").toLowerCase();
      const priority = String(row.priority || "normal").toLowerCase();
      const status = String(row.status || "new").toLowerCase();
      const message = String(row.message || "");
      const snippet = message.length > 130 ? `${message.slice(0, 127)}…` : message;

      return `
      <tr>
        <td>
          <div class="fb-cell-primary">${escapeFbHtml(formatFbDateTime(row.created_at))}</div>
        </td>
        <td>
          <div class="fb-cell-primary">${escapeFbHtml(row.submitter_name || "Unknown user")}</div>
          <div class="fb-cell-sub">${escapeFbHtml(row.submitter_email || "No email")}</div>
          <div class="fb-cell-sub">${escapeFbHtml(row.school_name_snapshot || "Platform / No School")} · ${escapeFbHtml(
            formatFeedbackRoleLabel(row.submitter_role),
          )}</div>
        </td>
        <td>
          <span class="fb-badge fb-badge--${escapeFbHtml(category)}">${escapeFbHtml(
            FEEDBACK_CATEGORY_LABELS[category] || category,
          )}</span>
          <div class="fb-cell-sub">${escapeFbHtml(row.page_area || "General")}</div>
        </td>
        <td>
          <span class="fb-badge fb-priority-badge--${escapeFbHtml(priority)}">${escapeFbHtml(
            FEEDBACK_PRIORITY_LABELS[priority] || priority,
          )}</span>
          <div>${renderStarsMarkup(row.rating)}</div>
        </td>
        <td>
          <div class="fb-cell-primary">${escapeFbHtml(row.subject || "Untitled feedback")}</div>
          <div class="fb-cell-snippet">${escapeFbHtml(snippet)}</div>
        </td>
        <td>
          <span class="fb-badge fb-status-badge--${escapeFbHtml(status)}">${escapeFbHtml(
            FEEDBACK_STATUS_LABELS[status] || status,
          )}</span>
        </td>
        <td>
          <button
            type="button"
            class="fb-row-inspect-btn"
            data-fb-inspect="${escapeFbHtml(row.id)}"
            data-no-auto-icon="true"
          >
            <i class="fa-solid fa-eye" aria-hidden="true"></i>
            <span>Inspect</span>
          </button>
        </td>
      </tr>
    `;
    })
    .join("");
}

async function loadSuperAdminInbox() {
  if (!feedbackState.isSuperAdmin || !window.supabaseClient) return;

  feedbackState.loadingInbox = true;
  renderFeedbackInboxTable();

  try {
    const { data, error } = await window.supabaseClient
      .from("feedback")
      .select(
        "id, user_id, school_id, submitter_name, submitter_email, submitter_role, school_name_snapshot, category, priority, rating, page_area, subject, message, page_url, status, admin_notes, reviewed_by, reviewed_at, created_at, updated_at",
      )
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) {
      window.showToast?.(formatFeedbackErrorMessage(error, "load"), "error");
      return;
    }

    feedbackState.allRows = Array.isArray(data) ? data : [];
    feedbackState.rowsById = new Map(
      feedbackState.allRows.map((row) => [String(row.id), row]),
    );
    updateAdminKpisUI(feedbackState.allRows);
  } catch (err) {
    console.error("Failed loading super-admin feedback inbox:", err);
    window.showToast?.(formatFeedbackErrorMessage(err, "load"), "error");
  } finally {
    feedbackState.loadingInbox = false;
    renderFeedbackInboxTable();
  }
}

function openFeedbackDetailModal(feedbackId) {
  const row = feedbackState.rowsById.get(String(feedbackId || ""));
  const modal = document.getElementById("feedbackDetailModal");
  if (!row || !modal) return;

  feedbackState.activeDetailId = String(row.id);

  const titleEl = document.getElementById("fbModalTitle");
  const subtitleEl = document.getElementById("fbModalSubtitle");
  const metaEl = document.getElementById("fbModalMeta");
  const messageEl = document.getElementById("fbModalMessage");
  const statusSelect = document.getElementById("fbModalStatusSelect");
  const notesInput = document.getElementById("fbModalAdminNotes");
  const reviewedAtEl = document.getElementById("fbModalReviewedAt");

  if (titleEl) titleEl.textContent = row.subject || "Feedback Details";
  if (subtitleEl) {
    subtitleEl.textContent = `Submitted ${formatFbDateTime(row.created_at)} · ${
      FEEDBACK_CATEGORY_LABELS[row.category] || row.category || "General"
    }`;
  }
  if (metaEl) {
    metaEl.innerHTML = `
      <div class="fb-modal-meta-item">
        <span>Sender</span>
        <strong>${escapeFbHtml(row.submitter_name || "Unknown")} (${escapeFbHtml(
          formatFeedbackRoleLabel(row.submitter_role),
        )})</strong>
      </div>
      <div class="fb-modal-meta-item">
        <span>Email</span>
        <strong>${escapeFbHtml(row.submitter_email || "Not recorded")}</strong>
      </div>
      <div class="fb-modal-meta-item">
        <span>School</span>
        <strong>${escapeFbHtml(row.school_name_snapshot || "Platform / No School")}</strong>
      </div>
      <div class="fb-modal-meta-item">
        <span>Module &amp; Urgency</span>
        <strong>${escapeFbHtml(row.page_area || "General")} · ${escapeFbHtml(
          FEEDBACK_PRIORITY_LABELS[row.priority] || row.priority || "Normal",
        )}${row.rating ? ` (${row.rating}/5★)` : ""}</strong>
      </div>
    `;
  }
  if (messageEl) messageEl.textContent = row.message || "";
  if (statusSelect) statusSelect.value = row.status || "new";
  if (notesInput) notesInput.value = row.admin_notes || "";
  if (reviewedAtEl) {
    reviewedAtEl.textContent = row.reviewed_at
      ? formatFbDateTime(row.reviewed_at)
      : "Not yet reviewed";
  }

  modal.hidden = false;
  window.lockBodyScroll?.();
}

function closeFeedbackDetailModal() {
  const modal = document.getElementById("feedbackDetailModal");
  if (!modal) return;
  feedbackState.activeDetailId = null;
  modal.hidden = true;
  window.unLockBodyScroll?.();
}

async function handleSaveTriage(event) {
  event.preventDefault();
  if (!feedbackState.isSuperAdmin || !feedbackState.activeDetailId) return;

  const statusSelect = document.getElementById("fbModalStatusSelect");
  const notesInput = document.getElementById("fbModalAdminNotes");
  const saveBtn = document.getElementById("fbModalSaveBtn");

  const status = String(statusSelect?.value || "new").trim();
  const adminNotes = String(notesInput?.value || "").trim().slice(0, 2000) || null;

  if (saveBtn) saveBtn.disabled = true;

  try {
    const { data, error } = await window.supabaseClient
      .from("feedback")
      .update({
        status,
        admin_notes: adminNotes,
      })
      .eq("id", feedbackState.activeDetailId)
      .select(
        "id, user_id, school_id, submitter_name, submitter_email, submitter_role, school_name_snapshot, category, priority, rating, page_area, subject, message, page_url, status, admin_notes, reviewed_by, reviewed_at, created_at, updated_at",
      )
      .maybeSingle();

    if (error) {
      window.showToast?.(formatFeedbackErrorMessage(error, "update"), "error");
      return;
    }

    if (data) {
      feedbackState.allRows = feedbackState.allRows.map((item) =>
        item.id === data.id ? data : item,
      );
      feedbackState.rowsById.set(String(data.id), data);
      updateAdminKpisUI(feedbackState.allRows);
      renderFeedbackInboxTable();
    } else {
      await loadSuperAdminInbox();
    }

    window.showToast?.("Feedback status updated.", "success");
    closeFeedbackDetailModal();
  } catch (err) {
    console.error("Failed updating feedback triage:", err);
    window.showToast?.(formatFeedbackErrorMessage(err, "update"), "error");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

function openDeleteConfirmDialog(feedbackId) {
  const row = feedbackState.rowsById.get(String(feedbackId || ""));
  const dialog = document.getElementById("feedbackDeleteDialog");
  const msgEl = document.getElementById("fbDeleteDialogMessage");
  if (!row || !dialog) return;

  feedbackState.pendingDeleteId = String(row.id);
  if (msgEl) {
    msgEl.textContent = `Permanently delete "${row.subject || "this feedback entry"}" from ${
      row.submitter_name || "the sender"
    }?`;
  }

  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "true");
  }
}

function closeDeleteConfirmDialog() {
  const dialog = document.getElementById("feedbackDeleteDialog");
  feedbackState.pendingDeleteId = null;
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

async function handleConfirmDeleteFeedback() {
  const id = feedbackState.pendingDeleteId;
  if (!feedbackState.isSuperAdmin || !id) return;

  const confirmBtn = document.getElementById("fbDeleteConfirmBtn");
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const { error } = await window.supabaseClient
      .from("feedback")
      .delete()
      .eq("id", id);

    if (error) {
      window.showToast?.(formatFeedbackErrorMessage(error, "delete"), "error");
      return;
    }

    feedbackState.allRows = feedbackState.allRows.filter((item) => String(item.id) !== id);
    feedbackState.rowsById.delete(id);
    updateAdminKpisUI(feedbackState.allRows);
    renderFeedbackInboxTable();
    closeDeleteConfirmDialog();
    closeFeedbackDetailModal();
    window.showToast?.("Feedback entry deleted.", "success");
  } catch (err) {
    console.error("Failed deleting feedback:", err);
    window.showToast?.(formatFeedbackErrorMessage(err, "delete"), "error");
  } finally {
    if (confirmBtn) confirmBtn.disabled = false;
  }
}

async function handleFeedbackSubmit(event) {
  event.preventDefault();
  showFeedbackFormAlert("");

  const ctx = feedbackState.auth;
  if (!ctx?.user || !window.supabaseClient) {
    showFeedbackFormAlert("Please sign in first to submit feedback.", "error");
    return;
  }
  if (!feedbackState.submissionsEnabled && !ctx.isSuperAdmin) {
    const contact = [feedbackState.supportEmail, feedbackState.supportPhone].filter(Boolean).join(" / ");
    showFeedbackFormAlert(
      contact
        ? `Platform feedback submissions are currently paused by the administrator. Reach support at ${contact}.`
        : "Platform feedback submissions are currently paused by the administrator.",
      "error",
    );
    return;
  }

  const pageAreaEl = document.getElementById("fbPageArea");
  const subjectEl = document.getElementById("fbSubject");
  const messageEl = document.getElementById("fbMessage");
  const submitBtn = document.getElementById("fbSubmitBtn");

  const draft = {
    category: feedbackState.selectedCategory,
    priority: feedbackState.selectedPriority,
    rating: feedbackState.selectedRating,
    pageArea: pageAreaEl?.value || "General / Whole Platform",
    subject: subjectEl?.value || "",
    message: messageEl?.value || "",
  };

  const { error: prepError, payload } = buildFeedbackInsertPayload(draft, {
    userId: ctx.user.id,
    schoolId: ctx.schoolId,
    schoolName: ctx.schoolName,
    submitterName: ctx.submitterName,
    submitterEmail: ctx.submitterEmail,
    submitterRole: ctx.rawRole,
    pageUrl: window.location?.href || "",
  });

  if (prepError || !payload) {
    showFeedbackFormAlert(prepError || "Please complete the required fields.", "error");
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML =
      '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i><span>Submitting…</span>';
  }

  try {
    // Do NOT chain .select() here: regular signed-in users have INSERT access
    // without SELECT access (SELECT is restricted strictly to Super Admins).
    const { error } = await window.supabaseClient
      .from("feedback")
      .insert([payload]);

    if (error) {
      const msg = formatFeedbackErrorMessage(error, "submit");
      showFeedbackFormAlert(msg, "error");
      window.showToast?.(msg, "error");
      return;
    }

    pushSessionFeedbackHistory(ctx.user.id, {
      subject: payload.subject,
      category: payload.category,
      priority: payload.priority,
      createdAt: new Date().toISOString(),
    });
    renderSessionFeedbackHistory(ctx.user.id);

    if (subjectEl) subjectEl.value = "";
    if (messageEl) messageEl.value = "";
    syncRatingSelection(null);
    syncPrioritySelection("normal");
    syncCategorySelection("general");
    syncCharacterCounters();

    showFeedbackFormAlert(
      `Thank you! Your feedback has been delivered privately to the ${getFeedbackShortPlatformName()} Super Admin team.`,
      "success",
    );
    window.showToast?.("Feedback submitted to Super Admin inbox.", "success");

    if (feedbackState.isSuperAdmin) {
      await loadSuperAdminInbox();
    }
  } catch (err) {
    console.error("Unexpected feedback submission failure:", err);
    const msg = formatFeedbackErrorMessage(err, "submit");
    showFeedbackFormAlert(msg, "error");
    window.showToast?.(msg, "error");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML =
        '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i><span>Submit Feedback</span>';
    }
  }
}

function exportFilteredFeedbackCsv() {
  const rows = feedbackState.filteredRows || [];
  if (!rows.length) {
    window.showToast?.("No matching feedback rows to export.", "info");
    return;
  }

  const csvContent = `\uFEFF${buildFeedbackCsvContent(rows)}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `thub-feedback-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  window.showToast?.(`Exported ${rows.length} feedback submission(s) to CSV.`, "success");
}

function bindFeedbackEvents() {
  if (document.body.dataset.feedbackEventsBound === "true") return;
  document.body.dataset.feedbackEventsBound = "true";

  document.getElementById("fbCategoryPills")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-fb-category]");
    if (!btn) return;
    syncCategorySelection(btn.dataset.fbCategory);
  });

  document.getElementById("fbPriorityPills")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-fb-priority]");
    if (!btn) return;
    syncPrioritySelection(btn.dataset.fbPriority);
  });

  document.getElementById("fbRatingPills")?.addEventListener("click", (event) => {
    const starBtn = event.target.closest("[data-fb-rating]");
    if (starBtn) {
      syncRatingSelection(starBtn.dataset.fbRating);
      return;
    }
    if (event.target.closest("#fbClearRatingBtn")) {
      syncRatingSelection(null);
    }
  });

  document.getElementById("fbSubject")?.addEventListener("input", syncCharacterCounters);
  document.getElementById("fbMessage")?.addEventListener("input", syncCharacterCounters);

  document.getElementById("fbResetBtn")?.addEventListener("click", () => {
    document.getElementById("feedbackForm")?.reset();
    syncCategorySelection("general");
    syncPrioritySelection("normal");
    syncRatingSelection(null);
    syncCharacterCounters();
    showFeedbackFormAlert("");
  });

  document.getElementById("feedbackForm")?.addEventListener("submit", handleFeedbackSubmit);

  document.getElementById("fbModeTabs")?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-fb-mode]");
    if (!tab) return;
    applyFeedbackMode(tab.dataset.fbMode);
  });

  document.getElementById("fbStatusChips")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-fb-status-chip]");
    if (!chip) return;
    feedbackState.filters.status = chip.dataset.fbStatusChip || "";
    feedbackState.page = 0;
    document.querySelectorAll("#fbStatusChips .fb-chip").forEach((el) => {
      el.classList.toggle("is-active", el === chip);
    });
    renderFeedbackInboxTable();
  });

  document.getElementById("fbAdminSearch")?.addEventListener("input", (event) => {
    feedbackState.filters.query = event.target.value || "";
    feedbackState.page = 0;
    renderFeedbackInboxTable();
  });

  document.getElementById("fbFilterCategory")?.addEventListener("change", (event) => {
    feedbackState.filters.category = event.target.value || "";
    feedbackState.page = 0;
    renderFeedbackInboxTable();
  });

  document.getElementById("fbFilterPriority")?.addEventListener("change", (event) => {
    feedbackState.filters.priority = event.target.value || "";
    feedbackState.page = 0;
    renderFeedbackInboxTable();
  });

  document.getElementById("fbClearFiltersBtn")?.addEventListener("click", () => {
    feedbackState.filters = { status: "", category: "", priority: "", query: "" };
    feedbackState.page = 0;
    const searchInput = document.getElementById("fbAdminSearch");
    const catSelect = document.getElementById("fbFilterCategory");
    const prioSelect = document.getElementById("fbFilterPriority");
    if (searchInput) searchInput.value = "";
    if (catSelect) catSelect.value = "";
    if (prioSelect) prioSelect.value = "";
    document.querySelectorAll("#fbStatusChips .fb-chip").forEach((el) => {
      el.classList.toggle("is-active", (el.dataset.fbStatusChip || "") === "");
    });
    renderFeedbackInboxTable();
  });

  document.getElementById("fbExportCsvBtn")?.addEventListener("click", exportFilteredFeedbackCsv);

  document.getElementById("fbPrevPageBtn")?.addEventListener("click", () => {
    if (feedbackState.page > 0) {
      feedbackState.page -= 1;
      renderFeedbackInboxTable();
    }
  });

  document.getElementById("fbNextPageBtn")?.addEventListener("click", () => {
    feedbackState.page += 1;
    renderFeedbackInboxTable();
  });

  document.getElementById("feedbackTableBody")?.addEventListener("click", (event) => {
    const inspectBtn = event.target.closest("[data-fb-inspect]");
    if (!inspectBtn) return;
    openFeedbackDetailModal(inspectBtn.dataset.fbInspect);
  });

  document.getElementById("fbModalCloseBtn")?.addEventListener("click", closeFeedbackDetailModal);
  document.getElementById("fbModalCancelBtn")?.addEventListener("click", closeFeedbackDetailModal);
  document.getElementById("feedbackDetailModal")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) {
      closeFeedbackDetailModal();
    }
  });

  document.getElementById("fbTriageForm")?.addEventListener("submit", handleSaveTriage);

  document.getElementById("fbModalDeleteBtn")?.addEventListener("click", () => {
    if (feedbackState.activeDetailId) {
      openDeleteConfirmDialog(feedbackState.activeDetailId);
    }
  });

  document.getElementById("fbDeleteCancelBtn")?.addEventListener("click", closeDeleteConfirmDialog);
  document.getElementById("fbDeleteConfirmBtn")?.addEventListener("click", handleConfirmDeleteFeedback);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && feedbackState.activeDetailId) {
      closeFeedbackDetailModal();
    }
  });
}

function hydrateFeedbackPageChrome() {
  const params = new URLSearchParams(window.location.search);
  const backDest = resolveFeedbackBackDestination(params.get("from") || "");
  const backBtn = document.getElementById("feedbackBackBtn");
  const backLabel = document.getElementById("feedbackBackLabel");
  if (backBtn) backBtn.dataset.nav = backDest.href;
  if (backLabel) backLabel.textContent = backDest.label;

  const pageSelect = document.getElementById("fbPageArea");
  if (pageSelect && !feedbackState.pageAreaPreselected) {
    const options = Array.from(pageSelect.options).map((o) => o.value);
    const resolvedArea = resolveFeedbackPageAreaParam(params.get("page") || "", options);
    if (resolvedArea) {
      pageSelect.value = resolvedArea;
    }
    feedbackState.pageAreaPreselected = true;
  }
}

function renderSenderContextUI(ctx) {
  const roleLabel = formatFeedbackRoleLabel(ctx.rawRole, ctx.isSuperAdmin);
  const roleChip = document.getElementById("fbRoleChip");
  const kpiValue = document.getElementById("fbContextKpiValue");
  const kpiSub = document.getElementById("fbContextKpiSub");
  const ctxName = document.getElementById("fbCtxName");
  const ctxEmail = document.getElementById("fbCtxEmail");
  const ctxRole = document.getElementById("fbCtxRole");
  const ctxSchool = document.getElementById("fbCtxSchool");

  if (roleChip) {
    roleChip.textContent = ctx.isSuperAdmin ? "Super Admin View" : roleLabel;
    roleChip.classList.toggle("is-super-admin", Boolean(ctx.isSuperAdmin));
    roleChip.hidden = false;
  }
  if (kpiValue) kpiValue.textContent = roleLabel;
  if (kpiSub) {
    kpiSub.textContent = ctx.schoolName || "Platform account · Ready to submit";
  }
  if (ctxName) {
    ctxName.textContent = ctx.submitterName || `${getFeedbackShortPlatformName()} User`;
  }
  if (ctxEmail) ctxEmail.textContent = ctx.submitterEmail || "—";
  if (ctxRole) ctxRole.textContent = roleLabel;
  if (ctxSchool) {
    ctxSchool.textContent =
      ctx.schoolName || (ctx.schoolId ? "Linked school" : "Platform / No School");
  }
}

async function syncFeedbackRuntimePreferences() {
  if (typeof window.getPlatformRuntimeConfig !== "function") return;
  try {
    const cfg = await window.getPlatformRuntimeConfig();
    if (cfg && typeof cfg === "object") {
      feedbackState.submissionsEnabled = cfg.feedback_submissions_enabled !== false;
      feedbackState.supportEmail = String(cfg.support_email || "").trim();
      feedbackState.supportPhone = String(cfg.support_phone || "").trim();
      feedbackState.platformName = String(cfg.platform_name || "T-HUB Platform").trim();
    }
  } catch (_err) {
    // Keep default availability when runtime config helper is unavailable.
  }
}

function applyFeedbackSubmissionAvailability() {
  const form = document.getElementById("feedbackForm");
  const isBlocked = !feedbackState.submissionsEnabled && !feedbackState.isSuperAdmin;
  if (form) {
    form.querySelectorAll?.("input, select, textarea, button")?.forEach((field) => {
      if (field instanceof HTMLButtonElement || "disabled" in field) {
        field.disabled = isBlocked;
      }
    });
  }
  if (isBlocked) {
    const contact = [feedbackState.supportEmail, feedbackState.supportPhone].filter(Boolean).join(" · ");
    showFeedbackFormAlert(
      contact
        ? `Platform feedback submissions are temporarily paused by the ${feedbackState.platformName} administrator. Contact support: ${contact}.`
        : `Platform feedback submissions are temporarily paused by the ${feedbackState.platformName} administrator.`,
      "info",
    );
  }
}

async function initFeedbackPage(options = {}) {
  bindFeedbackEvents();
  hydrateFeedbackPageChrome();
  syncCategorySelection(feedbackState.selectedCategory);
  syncPrioritySelection(feedbackState.selectedPriority);
  syncRatingSelection(feedbackState.selectedRating);
  syncCharacterCounters();

  const forceRefresh = options === true || options?.refresh === true;
  const ctx = await resolveFeedbackContext(forceRefresh);
  if (!ctx?.user) {
    return;
  }

  feedbackState.auth = ctx;
  feedbackState.isSuperAdmin = ctx.isSuperAdmin;
  feedbackState.schoolName = ctx.schoolName;
  await syncFeedbackRuntimePreferences();

  renderSenderContextUI(ctx);
  renderSessionFeedbackHistory(ctx.user.id);

  const modeTabs = document.getElementById("fbModeTabs");
  if (modeTabs) {
    modeTabs.hidden = !ctx.isSuperAdmin;
  }

  if (ctx.isSuperAdmin) {
    applyFeedbackMode(feedbackState.activeMode === "submit" && !forceRefresh ? "inbox" : feedbackState.activeMode);
    await loadSuperAdminInbox();
  } else {
    applyFeedbackMode("submit");
  }
  applyFeedbackSubmissionAvailability();
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    window.bindPageRefreshButton?.("refreshFeedbackBtn", () =>
      initFeedbackPage({ refresh: true }),
    );
    void initFeedbackPage();
  });
}
