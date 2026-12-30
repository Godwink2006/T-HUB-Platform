const STAFF_PARENT_MESSAGE_BUCKET = "parent-message-attachments";
const PM_ALLOWED_ROLES = new Set(["admin", "teacher", "accountant", "librarian"]);

const PM_CATEGORY_LABELS = {
  attendance: "Attendance",
  grades: "Grades & Assessments",
  fees: "Fees & Finance",
  library: "Library",
  other: "Other",
};

const PM_TOPIC_LABELS = {
  absence: "Absence",
  late_arrival: "Expected late arrival",
  attendance_question: "Attendance question",
  assessment_question: "Assessment question",
  fee_question: "Fees question",
  library_question: "Library question",
  general: "General",
};

const PM_ROLE_LABELS = {
  admin: "Administrator",
  teacher: "Teacher",
  accountant: "Accountant",
  librarian: "Librarian",
};

function escapePmHtml(value) {
  if (typeof window !== "undefined" && typeof window.escapeHTML === "function") {
    return window.escapeHTML(value);
  }
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatParentMessageCategory(category) {
  const key = String(category || "").trim().toLowerCase();
  return PM_CATEGORY_LABELS[key] || "Other";
}

function formatParentMessageTopic(topic) {
  return PM_TOPIC_LABELS[topic] || "General";
}

function formatParentMessageRole(role) {
  const key = String(role || "").trim().toLowerCase();
  return PM_ROLE_LABELS[key] || "Staff";
}

function getSafeParentMessageUrl(rawUrl, fallback = "") {
  if (!rawUrl) return fallback;
  try {
    const base =
      typeof window !== "undefined" && window.location?.href
        ? window.location.href
        : "https://t-hub.invalid/";
    const parsed = new URL(rawUrl, base);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : fallback;
  } catch {
    return fallback;
  }
}

function getSafeParentMessagePhotoUrl(photoUrl, fallback = "") {
  const resolvedFallback =
    fallback || (typeof window !== "undefined" ? window.DEFAULT_PROFILE_AVATAR || "" : "");
  return getSafeParentMessageUrl(photoUrl, resolvedFallback);
}

function formatStaffAttachmentSize(bytes) {
  const size = Number(bytes) || 0;
  return size < 1024 * 1024
    ? `${Math.max(1, Math.ceil(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPmRelativeTime(dateInput, nowMs = Date.now()) {
  if (!dateInput) return "";
  const ts = new Date(dateInput).getTime();
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.round((nowMs - ts) / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function isPmReplyFromParent(reply, message) {
  if (!reply) return false;
  if (typeof reply.is_parent === "boolean") return reply.is_parent;
  if (reply.author_id && message?.sender_id) {
    return reply.author_id === message.sender_id;
  }
  return false;
}

function isMessageAwaitingStaffReply(message) {
  if (!message || message.status === "resolved") return false;
  const replies = Array.isArray(message.replies) ? message.replies : [];
  return !replies.some((reply) => !isPmReplyFromParent(reply, message));
}

function summarizeParentMessages(messages = []) {
  const rows = Array.isArray(messages) ? messages : [];
  let open = 0;
  let resolved = 0;
  let awaitingReply = 0;
  let totalReplies = 0;

  for (const message of rows) {
    if (!message) continue;
    if (message.status === "resolved") {
      resolved += 1;
    } else {
      open += 1;
      if (isMessageAwaitingStaffReply(message)) {
        awaitingReply += 1;
      }
    }
    totalReplies += Array.isArray(message.replies) ? message.replies.length : 0;
  }

  return {
    total: rows.length,
    open,
    resolved,
    awaitingReply,
    repliedOpen: Math.max(0, open - awaitingReply),
    totalReplies,
  };
}

function filterStaffParentMessages(messages = [], options = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  const statusFilter = options.status || "open";
  const categoryFilter = options.category || "all";
  const needsReply = Boolean(options.needsReply);
  const query = String(options.query || "").trim().toLowerCase();

  return rows.filter((message) => {
    if (!message) return false;
    if (statusFilter !== "all" && message.status !== statusFilter) return false;
    if (categoryFilter !== "all" && message.category !== categoryFilter) return false;
    if (needsReply && !isMessageAwaitingStaffReply(message)) return false;

    if (!query) return true;
    const replyHaystack = Array.isArray(message.replies)
      ? message.replies.map((r) => `${r.author_name || ""} ${r.body || ""}`).join(" ")
      : "";
    const haystack = [
      message.subject,
      message.body,
      message.student_label,
      message.student_record?.student_id,
      message.category,
      formatParentMessageCategory(message.category),
      formatParentMessageTopic(message.topic),
      replyHaystack,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function getStaffParentMessageActionError(error, action) {
  const rawMessage = String(error?.message || "").trim();
  const normalizedMessage = rawMessage.toLowerCase();
  const schoolInactive =
    normalizedMessage.includes("school is not active") ||
    normalizedMessage.includes("school is inactive");

  if (schoolInactive && action === "reply") {
    return "This school is inactive, so the reply wasn’t sent. Replies will be available again when the school is active.";
  }
  if (schoolInactive && action === "resolve") {
    return "This school is inactive, so the message wasn’t marked resolved. You can resolve it when the school is active.";
  }
  if (rawMessage) return rawMessage;
  if (action === "reply") return "Could not send this reply. Please try again.";
  if (action === "resolve") return "Could not resolve this message. Please try again.";
  return "Could not load parent messages. Refresh and try again.";
}

if (typeof document !== "undefined") {
  let staffParentMessages = [];
  let staffMessageUser = null;
  let staffMessageRole = "";
  let selectedMessageId = null;
  let pmNeedsReplyOnly = false;
  let pmSearchQuery = "";
  let pmIsLoading = false;
  let pmRealtimeChannel = null;
  let pmRealtimeTimer = null;
  let pmDisposed = false;
  const pmReplyDrafts = new Map();

  const handlePageDispose = () => {
    pmDisposed = true;
    if (pmRealtimeTimer) {
      clearTimeout(pmRealtimeTimer);
      pmRealtimeTimer = null;
    }
    if (pmRealtimeChannel && window.supabaseClient?.removeChannel) {
      window.supabaseClient.removeChannel(pmRealtimeChannel);
      pmRealtimeChannel = null;
    }
  };

  window.addEventListener("pagehide", handlePageDispose, { once: true });
  window.addEventListener("thub:page-dispose", handlePageDispose, { once: true });

  document.addEventListener("DOMContentLoaded", initializeStaffParentMessages);

  async function resolveActiveStaffUserAndRole(client) {
    if (typeof window.getAuthContext === "function") {
      const authCtx = await window.getAuthContext();
      if (authCtx?.user && authCtx?.profile) {
        return {
          user: authCtx.user,
          role: String(authCtx.profile.role || "").trim().toLowerCase(),
          status: String(authCtx.profile.status || "").trim().toLowerCase(),
        };
      }
    }

    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError || !authData?.user) return null;

    const { data: profile, error: profileError } = await client
      .from("profiles")
      .select("role, status")
      .eq("id", authData.user.id)
      .single();
    if (profileError) throw profileError;

    return {
      user: authData.user,
      role: String(profile?.role || "").trim().toLowerCase(),
      status: String(profile?.status || "").trim().toLowerCase(),
    };
  }

  function configureNavigationForRole(role) {
    const isLibrarian = role === "librarian";
    const notifLink = document.getElementById("pmNotificationsLink");
    const backBtn = document.getElementById("pmBackBtn");
    const roleChip = document.getElementById("pmRoleChip");

    if (roleChip) {
      roleChip.textContent = formatParentMessageRole(role);
      roleChip.hidden = false;
    }

    if (notifLink) {
      notifLink.hidden = isLibrarian;
    }

    if (!backBtn) return;

    const hasSafeReferrer = Boolean(
      document.referrer &&
        !/\/(?:index|html\/index|html\/parent-messages)\.html(?:[?#]|$)/i.test(document.referrer),
    );

    if (isLibrarian && !hasSafeReferrer) {
      backBtn.hidden = true;
      return;
    }

    backBtn.hidden = false;
    backBtn.addEventListener("click", () => {
      if (isLibrarian) {
        if (window.history.length > 1 && hasSafeReferrer) {
          window.history.back();
        }
        return;
      }

      if (window.history.length > 1 && hasSafeReferrer) {
        try {
          const refUrl = new URL(document.referrer);
          if (refUrl.origin === window.location.origin) {
            window.history.back();
            return;
          }
        } catch {
          // Fall through to dashboard navigation
        }
      }

      if (typeof window.navigateSafely === "function") {
        window.navigateSafely("dashboard.html");
      } else {
        window.location.href = "dashboard.html";
      }
    });
  }

  function syncStatusTabs(activeStatus) {
    const tabs = document.querySelectorAll("#pmStatusTabs .pm-tab");
    tabs.forEach((tab) => {
      const isMatch = tab.dataset.status === activeStatus;
      tab.classList.toggle("is-active", isMatch);
      tab.setAttribute("aria-selected", String(isMatch));
    });
  }

  function syncFilterControlsUI() {
    const statusSelect = document.getElementById("messageStatusFilter");
    const categorySelect = document.getElementById("messageCategoryFilter");
    const needsReplyBtn = document.getElementById("pmNeedsReplyToggle");
    const resetBtn = document.getElementById("clearPmFilters");
    const currentStatus = statusSelect?.value || "open";
    const currentCategory = categorySelect?.value || "all";

    syncStatusTabs(currentStatus);

    if (needsReplyBtn) {
      needsReplyBtn.classList.toggle("is-active", pmNeedsReplyOnly);
      needsReplyBtn.setAttribute("aria-pressed", String(pmNeedsReplyOnly));
    }

    const hasNonDefaultFilters =
      currentStatus !== "open" ||
      currentCategory !== "all" ||
      pmNeedsReplyOnly ||
      Boolean(pmSearchQuery.trim());

    if (resetBtn) {
      resetBtn.hidden = !hasNonDefaultFilters;
    }
  }

  function updateSummaryAndKpis(filteredCount) {
    const summary = summarizeParentMessages(staffParentMessages);

    const kpiTotal = document.getElementById("pmKpiTotal");
    const kpiTotalSub = document.getElementById("pmKpiTotalSub");
    const kpiOpen = document.getElementById("pmKpiOpen");
    const kpiOpenSub = document.getElementById("pmKpiOpenSub");
    const kpiResolved = document.getElementById("pmKpiResolved");
    const kpiResolvedSub = document.getElementById("pmKpiResolvedSub");
    const kpiReplies = document.getElementById("pmKpiReplies");
    const kpiRepliesSub = document.getElementById("pmKpiRepliesSub");
    const openChip = document.getElementById("pmOpenChip");

    if (kpiTotal) kpiTotal.textContent = String(summary.total);
    if (kpiTotalSub) {
      kpiTotalSub.textContent =
        summary.total === 1 ? "1 assigned parent thread" : `${summary.total} assigned parent threads`;
    }

    if (kpiOpen) kpiOpen.textContent = String(summary.open);
    if (kpiOpenSub) {
      kpiOpenSub.textContent =
        summary.awaitingReply > 0
          ? `${summary.awaitingReply} awaiting staff reply`
          : summary.open > 0
            ? "All open threads have a staff reply"
            : "No open threads";
    }

    if (kpiResolved) kpiResolved.textContent = String(summary.resolved);
    if (kpiResolvedSub) {
      kpiResolvedSub.textContent =
        summary.resolved === 1 ? "1 resolved inquiry" : `${summary.resolved} resolved inquiries`;
    }

    if (kpiReplies) kpiReplies.textContent = String(summary.totalReplies);
    if (kpiRepliesSub) {
      kpiRepliesSub.textContent = `Showing ${filteredCount} matching thread${filteredCount === 1 ? "" : "s"}`;
    }

    if (openChip) {
      openChip.textContent = summary.open === 0 ? "All caught up" : `${summary.open} open`;
      openChip.classList.toggle("is-clear", summary.open === 0);
      openChip.hidden = false;
    }

    const setBadge = (id, count) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(count);
    };
    setBadge("pmCountOpen", summary.open);
    setBadge("pmCountResolved", summary.resolved);
    setBadge("pmCountAll", summary.total);
    setBadge("pmCountNeedsReply", summary.awaitingReply);
  }

  function updateResultsStatusLine(filteredRows) {
    const summaryEl = document.getElementById("pmResultsSummary");
    const statusFilter = document.getElementById("messageStatusFilter")?.value || "open";
    const categoryFilter = document.getElementById("messageCategoryFilter")?.value || "all";

    if (!summaryEl) return;

    if (!staffParentMessages.length) {
      summaryEl.textContent = "No parent messages are currently assigned to your role.";
      return;
    }

    const awaitingInView = filteredRows.filter((msg) => isMessageAwaitingStaffReply(msg)).length;
    const statusWord =
      statusFilter === "all" ? "" : statusFilter === "resolved" ? "resolved " : "open ";
    const categoryWord =
      categoryFilter === "all" ? "" : `${formatParentMessageCategory(categoryFilter)} `;

    const parts = [
      `Showing ${filteredRows.length} ${statusWord}${categoryWord}thread${filteredRows.length === 1 ? "" : "s"}`,
    ];
    if (pmNeedsReplyOnly) parts.push("awaiting staff reply");
    else if (awaitingInView > 0) parts.push(`${awaitingInView} awaiting reply`);
    if (pmSearchQuery.trim()) parts.push(`matching "${pmSearchQuery.trim()}"`);

    summaryEl.textContent = parts.join(" · ");
  }

  function bindToolbarEvents() {
    const statusSelect = document.getElementById("messageStatusFilter");
    const categorySelect = document.getElementById("messageCategoryFilter");
    const searchInput = document.getElementById("pmSearchInput");
    const needsReplyBtn = document.getElementById("pmNeedsReplyToggle");
    const resetBtn = document.getElementById("clearPmFilters");

    document.querySelectorAll("#pmStatusTabs .pm-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const nextStatus = tab.dataset.status || "open";
        if (statusSelect) statusSelect.value = nextStatus;
        if (nextStatus === "resolved") pmNeedsReplyOnly = false;
        closeMobileDetailView();
        renderStaffParentMessages();
      });
    });

    if (statusSelect) {
      statusSelect.addEventListener("change", () => {
        if (statusSelect.value === "resolved") pmNeedsReplyOnly = false;
        closeMobileDetailView();
        renderStaffParentMessages();
      });
    }

    if (categorySelect) {
      categorySelect.addEventListener("change", () => {
        closeMobileDetailView();
        renderStaffParentMessages();
      });
    }

    if (needsReplyBtn) {
      needsReplyBtn.addEventListener("click", () => {
        pmNeedsReplyOnly = !pmNeedsReplyOnly;
        if (pmNeedsReplyOnly && statusSelect && statusSelect.value === "resolved") {
          statusSelect.value = "open";
        }
        closeMobileDetailView();
        renderStaffParentMessages();
      });
    }

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        pmSearchQuery = searchInput.value || "";
        closeMobileDetailView();
        renderStaffParentMessages();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", resetFilters);
    }

    const refreshBtn = document.getElementById("refreshParentMessagesBtn");
    if (refreshBtn) {
      if (typeof window.bindPageRefreshButton === "function") {
        window.bindPageRefreshButton("refreshParentMessagesBtn", async () => {
          await fetchStaffParentMessages({ showToastOnSuccess: true });
        });
      } else {
        refreshBtn.addEventListener("click", () => fetchStaffParentMessages({ showToastOnSuccess: true }));
      }
    }
  }

  function resetFilters() {
    const statusSelect = document.getElementById("messageStatusFilter");
    const categorySelect = document.getElementById("messageCategoryFilter");
    const searchInput = document.getElementById("pmSearchInput");

    if (statusSelect) statusSelect.value = "open";
    if (categorySelect) categorySelect.value = "all";
    if (searchInput) searchInput.value = "";
    pmSearchQuery = "";
    pmNeedsReplyOnly = false;
    closeMobileDetailView();
    renderStaffParentMessages();
  }

  function closeMobileDetailView() {
    document.getElementById("pmWorkspace")?.classList.remove("is-mobile-detail");
  }

  function openMobileDetailView() {
    document.getElementById("pmWorkspace")?.classList.add("is-mobile-detail");
  }

  function setupRealtimeSubscription(client) {
    if (!client?.channel || !staffMessageUser?.id || pmRealtimeChannel) return;

    const scheduleSilentRefresh = () => {
      if (pmDisposed) return;
      if (pmRealtimeTimer) clearTimeout(pmRealtimeTimer);
      pmRealtimeTimer = setTimeout(() => {
        if (!pmDisposed && !pmIsLoading) {
          fetchStaffParentMessages({ silent: true });
        }
      }, 350);
    };

    try {
      pmRealtimeChannel = client
        .channel(`staff-parent-messages-${staffMessageUser.id}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "parent_message_recipients",
            filter: `recipient_id=eq.${staffMessageUser.id}`,
          },
          scheduleSilentRefresh,
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "parent_messages" },
          scheduleSilentRefresh,
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "parent_message_replies" },
          scheduleSilentRefresh,
        )
        .subscribe();
    } catch {
      pmRealtimeChannel = null;
    }
  }

  async function initializeStaffParentMessages() {
    const client = window.supabaseClient;
    const list = document.getElementById("parentMessagesList");
    if (!client || !list) return;

    try {
      const authState = await resolveActiveStaffUserAndRole(client);
      if (!authState?.user) {
        window.location.replace("/index.html");
        return;
      }

      if (!PM_ALLOWED_ROLES.has(authState.role) || authState.status !== "active") {
        window.location.replace("/index.html");
        return;
      }

      staffMessageUser = authState.user;
      staffMessageRole = authState.role;
      document.body.classList.remove("pm-access-checking");

      configureNavigationForRole(staffMessageRole);
      bindToolbarEvents();
      initializeStaffAttachmentPreview();
      await fetchStaffParentMessages();
      setupRealtimeSubscription(client);
    } catch (error) {
      document.body.classList.remove("pm-access-checking");
      console.error("Could not load parent messages:", error);
      const friendly = getStaffParentMessageActionError(error, "load");
      showStaffMessageNotice(friendly, true);
      list.replaceChildren(
        buildEmptyState({
          icon: "fa-circle-exclamation",
          title: "Could not load assigned messages",
          description: friendly,
        }),
      );
      list.setAttribute("aria-busy", "false");
    }
  }

  async function fetchStaffParentMessages({ showToastOnSuccess = false, silent = false } = {}) {
    const client = window.supabaseClient;
    const list = document.getElementById("parentMessagesList");
    const detailPane = document.getElementById("pmDetailPane");
    const workspace = document.getElementById("pmWorkspace");
    if (!client || !list || !staffMessageUser?.id) return;

    pmIsLoading = true;
    if (!silent && !staffParentMessages.length) {
      list.setAttribute("aria-busy", "true");
    }

    try {
      const { data: assignments, error: assignmentError } = await client
        .from("parent_message_recipients")
        .select("message_id, recipient_role")
        .eq("recipient_id", staffMessageUser.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (assignmentError) throw assignmentError;

      const recipientByMessage = new Map(
        (assignments || []).map((item) => [item.message_id, item.recipient_role]),
      );
      const messageIds = [...recipientByMessage.keys()];
      if (!messageIds.length) {
        staffParentMessages = [];
        selectedMessageId = null;
        if (detailPane) detailPane.hidden = true;
        if (workspace) workspace.classList.add("is-single-pane");
        renderStaffParentMessages();
        updateLastUpdatedStamp();
        list.setAttribute("aria-busy", "false");
        if (showToastOnSuccess) window.showToast?.("Parent inbox is up to date.", "info");
        return;
      }

      const { data: messages, error: messageError } = await client
        .from("parent_messages")
        .select(
          "id, student_id, sender_id, school_id, category, topic, subject, body, event_date, estimated_arrival, status, created_at, updated_at",
        )
        .in("id", messageIds)
        .order("created_at", { ascending: false });
      if (messageError) throw messageError;

      const ids = (messages || []).map((item) => item.id);
      const studentIds = [...new Set((messages || []).map((item) => item.student_id).filter(Boolean))];
      const [studentResult, replyResult, attachmentResult] = await Promise.all([
        studentIds.length
          ? client.from("students").select("id, student_id, profiles(full_name, photo_url)").in("id", studentIds)
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? client
              .from("parent_message_replies")
              .select("id, message_id, author_id, body, created_at")
              .in("message_id", ids)
              .order("created_at", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? client
              .from("parent_message_attachments")
              .select("id, message_id, object_path, file_name, content_type, size_bytes")
              .in("message_id", ids)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (studentResult.error) console.warn("Student labels unavailable:", studentResult.error);
      if (replyResult.error) throw replyResult.error;
      if (attachmentResult.error) throw attachmentResult.error;

      const replyAuthors = [...new Set((replyResult.data || []).map((item) => item.author_id).filter(Boolean))];
      const profileResult = replyAuthors.length
        ? await client.from("profiles").select("id, full_name, role").in("id", replyAuthors)
        : { data: [], error: null };
      if (profileResult.error) console.warn("Message author labels unavailable:", profileResult.error);

      const studentsById = new Map((studentResult.data || []).map((item) => [item.id, item]));
      const profilesById = new Map((profileResult.data || []).map((item) => [item.id, item]));
      const messageById = new Map((messages || []).map((item) => [item.id, item]));
      const repliesByMessage = new Map();

      (replyResult.data || []).forEach((reply) => {
        const parentMessage = messageById.get(reply.message_id);
        const authorProfile = profilesById.get(reply.author_id);
        const isParent = Boolean(parentMessage && reply.author_id === parentMessage.sender_id);
        const authorName =
          authorProfile?.full_name || (isParent ? "Parent" : "School staff");
        const group = repliesByMessage.get(reply.message_id) || [];
        group.push({
          ...reply,
          is_parent: isParent,
          author_role: isParent ? "parent" : String(authorProfile?.role || "").toLowerCase(),
          author_name: authorName,
        });
        repliesByMessage.set(reply.message_id, group);
      });

      const attachments = attachmentResult.data || [];
      let signedUrls = new Map();
      if (attachments.length) {
        const { data, error } = await client.storage
          .from(STAFF_PARENT_MESSAGE_BUCKET)
          .createSignedUrls(
            attachments.map((item) => item.object_path),
            300,
          );
        if (error) console.warn("Message attachments could not be signed:", error);
        signedUrls = new Map((data || []).map((item) => [item.path, item.signedUrl]));
      }

      const attachmentsByMessage = new Map();
      attachments.forEach((attachment) => {
        const group = attachmentsByMessage.get(attachment.message_id) || [];
        group.push({
          ...attachment,
          signed_url: getSafeParentMessageUrl(signedUrls.get(attachment.object_path)),
        });
        attachmentsByMessage.set(attachment.message_id, group);
      });

      staffParentMessages = (messages || []).map((message) => {
        const studentRecord = studentsById.get(message.student_id) || null;
        return {
          ...message,
          recipient_role: recipientByMessage.get(message.id),
          student_record: studentRecord,
          student_label:
            studentRecord?.profiles?.full_name || studentRecord?.student_id || "Student",
          sender_name: "Parent",
          replies: repliesByMessage.get(message.id) || [],
          attachments: attachmentsByMessage.get(message.id) || [],
        };
      });

      renderStaffParentMessages();
      updateLastUpdatedStamp();
      list.setAttribute("aria-busy", "false");
      if (showToastOnSuccess) {
        window.showToast?.("Parent messages refreshed.", "success");
      }
    } finally {
      pmIsLoading = false;
    }
  }

  function updateLastUpdatedStamp() {
    const stamp = document.getElementById("pmLastUpdated");
    if (!stamp) return;
    stamp.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    stamp.hidden = false;
  }

  function buildEmptyState({ icon = "fa-inbox", title, description, showReset = false }) {
    const box = document.createElement("div");
    box.className = "pm-empty";

    const iconWrap = document.createElement("span");
    iconWrap.className = "pm-empty-icon";
    iconWrap.setAttribute("aria-hidden", "true");
    const i = document.createElement("i");
    i.className = `fa-solid ${icon}`;
    iconWrap.append(i);

    const heading = document.createElement("strong");
    heading.textContent = title;

    const copy = document.createElement("p");
    copy.textContent = description;

    box.append(iconWrap, heading, copy);

    if (showReset) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-empty-reset";
      btn.setAttribute("data-no-auto-icon", "true");
      btn.textContent = "Reset filters";
      btn.addEventListener("click", resetFilters);
      box.append(btn);
    }

    return box;
  }

  function renderStaffParentMessages() {
    const list = document.getElementById("parentMessagesList");
    const detailPane = document.getElementById("pmDetailPane");
    const workspace = document.getElementById("pmWorkspace");
    if (!list) return;

    const statusFilter = document.getElementById("messageStatusFilter")?.value || "open";
    const categoryFilter = document.getElementById("messageCategoryFilter")?.value || "all";

    syncFilterControlsUI();

    const rows = filterStaffParentMessages(staffParentMessages, {
      status: statusFilter,
      category: categoryFilter,
      needsReply: pmNeedsReplyOnly,
      query: pmSearchQuery,
    });

    updateSummaryAndKpis(rows.length);
    updateResultsStatusLine(rows);

    list.replaceChildren();

    if (!rows.length) {
      selectedMessageId = null;
      if (detailPane) {
        detailPane.replaceChildren();
        detailPane.hidden = true;
      }
      if (workspace) {
        workspace.classList.add("is-single-pane");
        workspace.classList.remove("is-mobile-detail");
      }

      if (!staffParentMessages.length) {
        list.append(
          buildEmptyState({
            icon: "fa-inbox",
            title: "Your parent inbox is clear",
            description: "Messages routed to your school role from verified parents will appear here automatically.",
          }),
        );
      } else {
        const statusLabel = statusFilter === "all" ? "" : statusFilter === "resolved" ? "resolved " : "open ";
        const categoryLabel =
          categoryFilter === "all"
            ? ""
            : `${formatParentMessageCategory(categoryFilter).toLowerCase()} `;
        list.append(
          buildEmptyState({
            icon: "fa-filter-circle-xmark",
            title: `No ${statusLabel}${categoryLabel}messages found`,
            description:
              "Try switching status tabs, clearing your search text, or resetting active filters.",
            showReset: true,
          }),
        );
      }
      return;
    }

    if (workspace) workspace.classList.remove("is-single-pane");

    if (!selectedMessageId || !rows.some((row) => row.id === selectedMessageId)) {
      selectedMessageId = rows[0].id;
    }

    rows.forEach((message) => {
      list.append(buildThreadListItem(message, message.id === selectedMessageId));
    });

    const activeMessage = rows.find((row) => row.id === selectedMessageId) || rows[0];
    if (detailPane && activeMessage) {
      detailPane.hidden = false;
      detailPane.replaceChildren(renderStaffParentMessage(activeMessage));
    }
  }

  function buildThreadListItem(message, isSelected) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "pm-thread-item" + (isSelected ? " is-selected" : "");
    item.dataset.messageId = message.id;
    item.setAttribute("data-no-auto-icon", "true");
    item.setAttribute("aria-pressed", String(isSelected));

    const top = document.createElement("div");
    top.className = "pm-thread-top";

    const badges = document.createElement("div");
    badges.className = "pm-thread-badges";

    const catBadge = document.createElement("span");
    const safeCategory = ["attendance", "grades", "fees", "library", "other"].includes(message.category)
      ? message.category
      : "other";
    catBadge.className = `pm-cat-badge is-${safeCategory}`;
    catBadge.textContent = formatParentMessageCategory(message.category);
    badges.append(catBadge);

    if (isMessageAwaitingStaffReply(message)) {
      const waitPill = document.createElement("span");
      waitPill.className = "pm-reply-state-pill is-awaiting";
      waitPill.textContent = "Needs reply";
      badges.append(waitPill);
    } else if (message.status === "resolved") {
      const resolvedPill = document.createElement("span");
      resolvedPill.className = "pm-status is-resolved";
      resolvedPill.textContent = "Resolved";
      badges.append(resolvedPill);
    }

    const timeEl = document.createElement("span");
    timeEl.className = "pm-thread-time";
    timeEl.textContent = formatPmRelativeTime(message.updated_at || message.created_at);

    top.append(badges, timeEl);

    const subject = document.createElement("div");
    subject.className = "pm-thread-subject";
    subject.textContent = message.subject;

    const snippet = document.createElement("p");
    snippet.className = "pm-thread-snippet";
    snippet.textContent = message.body;

    const foot = document.createElement("div");
    foot.className = "pm-thread-foot";

    const studentWrap = document.createElement("span");
    studentWrap.className = "pm-thread-student";
    const studentName = document.createElement("strong");
    studentName.textContent = message.student_label;
    studentWrap.append(studentName);
    if (message.student_record?.student_id) {
      const sid = document.createElement("span");
      sid.textContent = `(${message.student_record.student_id})`;
      studentWrap.append(sid);
    }

    const countsWrap = document.createElement("span");
    countsWrap.className = "pm-thread-meta-counts";

    if (message.attachments.length) {
      const attCount = document.createElement("span");
      attCount.className = "pm-mini-count";
      const paperclip = document.createElement("i");
      paperclip.className = "fa-solid fa-paperclip";
      paperclip.setAttribute("aria-hidden", "true");
      attCount.append(paperclip, String(message.attachments.length));
      countsWrap.append(attCount);
    }

    const replyCount = document.createElement("span");
    replyCount.className = "pm-mini-count";
    const commentIcon = document.createElement("i");
    commentIcon.className = "fa-regular fa-comment-dots";
    commentIcon.setAttribute("aria-hidden", "true");
    replyCount.append(commentIcon, String(message.replies.length));
    countsWrap.append(replyCount);

    foot.append(studentWrap, countsWrap);
    item.append(top, subject, snippet, foot);

    item.addEventListener("click", () => {
      selectedMessageId = message.id;
      openMobileDetailView();
      renderStaffParentMessages();
    });

    return item;
  }

  function renderStaffParentMessage(message) {
    const card = document.createElement("article");
    card.className = "pm-card";
    card.dataset.messageId = message.id;

    const mobileBack = document.createElement("button");
    mobileBack.type = "button";
    mobileBack.className = "pm-mobile-back";
    mobileBack.setAttribute("data-no-auto-icon", "true");
    const backIcon = document.createElement("i");
    backIcon.className = "fa-solid fa-arrow-left";
    backIcon.setAttribute("aria-hidden", "true");
    const backText = document.createElement("span");
    backText.textContent = "All messages";
    mobileBack.append(backIcon, backText);
    mobileBack.addEventListener("click", closeMobileDetailView);
    card.append(mobileBack);

    const header = document.createElement("header");
    header.className = "pm-card-header";
    const headingWrap = document.createElement("div");

    const pills = document.createElement("div");
    pills.className = "pm-card-pills";
    const safeCategory = ["attendance", "grades", "fees", "library", "other"].includes(message.category)
      ? message.category
      : "other";
    const catPill = document.createElement("span");
    catPill.className = `pm-cat-badge is-${safeCategory}`;
    catPill.textContent = formatParentMessageCategory(message.category);
    pills.append(catPill);

    const topicPill = document.createElement("span");
    topicPill.className = "pm-topic-pill";
    topicPill.textContent = formatParentMessageTopic(message.topic);
    pills.append(topicPill);

    if (message.recipient_role) {
      const rolePill = document.createElement("span");
      rolePill.className = "pm-role-tag";
      rolePill.textContent = `Routed: ${formatParentMessageRole(message.recipient_role)}`;
      pills.append(rolePill);
    }

    if (isMessageAwaitingStaffReply(message)) {
      const awaitPill = document.createElement("span");
      awaitPill.className = "pm-reply-state-pill is-awaiting";
      awaitPill.textContent = "Awaiting staff reply";
      pills.append(awaitPill);
    } else if (message.status !== "resolved") {
      const repliedPill = document.createElement("span");
      repliedPill.className = "pm-reply-state-pill is-replied";
      repliedPill.textContent = "Staff replied";
      pills.append(repliedPill);
    }

    const title = document.createElement("h2");
    title.textContent = message.subject;

    const sub = document.createElement("p");
    sub.className = "pm-card-subline";
    sub.textContent = `Submitted ${new Date(message.created_at).toLocaleString()} · Updated ${formatPmRelativeTime(
      message.updated_at || message.created_at,
    )}`;

    headingWrap.append(pills, title, sub);

    const status = document.createElement("span");
    status.className = "pm-status " + (message.status === "resolved" ? "is-resolved" : "is-open");
    status.textContent = message.status === "resolved" ? "Resolved" : "Open";
    header.append(headingWrap, status);

    const student = message.student_record;
    const studentInfo = document.createElement("section");
    studentInfo.className = "pm-student-info";

    const studentPrimary = document.createElement("div");
    studentPrimary.className = "pm-student-primary";

    const studentPhoto = document.createElement("button");
    studentPhoto.type = "button";
    studentPhoto.className = "pm-student-photo";
    studentPhoto.setAttribute("data-no-auto-icon", "true");
    studentPhoto.setAttribute("aria-label", `View photo of ${message.student_label}`);
    const studentImage = document.createElement("img");
    const fallbackPhoto = window.DEFAULT_PROFILE_AVATAR || "";
    const studentPhotoUrl = getSafeParentMessagePhotoUrl(student?.profiles?.photo_url);
    studentImage.src = studentPhotoUrl;
    studentImage.alt = `${message.student_label} profile photo`;
    studentImage.loading = "lazy";
    studentImage.addEventListener("error", () => {
      if (studentImage.src !== fallbackPhoto && fallbackPhoto) {
        studentImage.src = fallbackPhoto;
        return;
      }
      studentPhoto.classList.add("is-unavailable");
    });
    studentPhoto.append(studentImage);
    studentPhoto.addEventListener("click", () => {
      if (!studentImage.src || studentPhoto.classList.contains("is-unavailable")) return;
      openStaffAttachmentPreview(
        studentImage.src,
        `${message.student_label}${student?.student_id ? ` · ID ${student.student_id}` : ""}`,
      );
    });

    const studentMeta = document.createElement("div");
    studentMeta.className = "pm-student-meta";
    const studentName = document.createElement("strong");
    studentName.textContent = message.student_label;
    const studentId = document.createElement("span");
    studentId.textContent = student?.student_id
      ? `Student ID: ${student.student_id}`
      : "Student ID unavailable";
    studentMeta.append(studentName, studentId);
    studentPrimary.append(studentPhoto, studentMeta);
    studentInfo.append(studentPrimary);

    const eventBadges = document.createElement("div");
    eventBadges.className = "pm-event-badges";
    if (message.event_date) {
      const dateBadge = document.createElement("span");
      dateBadge.className = "pm-event-pill";
      const calIcon = document.createElement("i");
      calIcon.className = "fa-regular fa-calendar";
      calIcon.setAttribute("aria-hidden", "true");
      dateBadge.append(
        calIcon,
        document.createTextNode(
          `Date: ${new Date(message.event_date + "T00:00:00").toLocaleDateString()}`,
        ),
      );
      eventBadges.append(dateBadge);
    }
    if (message.estimated_arrival) {
      const arrivalBadge = document.createElement("span");
      arrivalBadge.className = "pm-event-pill";
      const clockIcon = document.createElement("i");
      clockIcon.className = "fa-regular fa-clock";
      clockIcon.setAttribute("aria-hidden", "true");
      arrivalBadge.append(
        clockIcon,
        document.createTextNode(`ETA: ${String(message.estimated_arrival).slice(0, 5)}`),
      );
      eventBadges.append(arrivalBadge);
    }
    if (eventBadges.childNodes.length) {
      studentInfo.append(eventBadges);
    }

    const messageBox = document.createElement("section");
    messageBox.className = "pm-message-box";

    const sender = document.createElement("div");
    sender.className = "pm-sender";
    const fromLabel = document.createElement("span");
    fromLabel.textContent = `From ${message.sender_name}`;
    const sentAt = document.createElement("span");
    sentAt.textContent = new Date(message.created_at).toLocaleString();
    sender.append(fromLabel, sentAt);

    const body = document.createElement("p");
    body.className = "pm-body";
    body.textContent = message.body;

    messageBox.append(sender, body);
    card.append(header, studentInfo, messageBox);

    if (message.attachments.length) {
      const attachmentSection = document.createElement("section");
      attachmentSection.className = "pm-attachments-section";
      const attachmentTitle = document.createElement("h3");
      attachmentTitle.textContent =
        message.attachments.length === 1
          ? "Attachment (1)"
          : `Attachments (${message.attachments.length})`;
      attachmentSection.append(attachmentTitle);

      const attachmentList = document.createElement("div");
      attachmentList.className = "pm-attachments";
      message.attachments.forEach((attachment) => {
        if (attachment.content_type?.startsWith("image/") && attachment.signed_url) {
          const preview = document.createElement("button");
          preview.type = "button";
          preview.className = "pm-image-preview";
          preview.setAttribute("data-no-auto-icon", "true");
          preview.setAttribute("aria-label", "Preview " + attachment.file_name);
          const image = document.createElement("img");
          image.src = attachment.signed_url;
          image.alt = attachment.file_name;
          image.loading = "lazy";
          image.addEventListener(
            "error",
            () => {
              preview.classList.add("is-unavailable");
              image.removeAttribute("src");
              image.alt = "Image preview unavailable";
            },
            { once: true },
          );
          const caption = document.createElement("span");
          caption.textContent = attachment.file_name;
          preview.append(image, caption);
          preview.addEventListener("click", () =>
            openStaffAttachmentPreview(attachment.signed_url, attachment.file_name),
          );
          attachmentList.append(preview);
          return;
        }

        const link = document.createElement("a");
        link.className = "pm-attachment pm-file-attachment";
        const fileIcon = document.createElement("i");
        fileIcon.className = "fa-solid fa-file-arrow-down";
        fileIcon.setAttribute("aria-hidden", "true");
        const fileName = document.createElement("span");
        fileName.textContent = attachment.file_name;
        const fileSize = document.createElement("small");
        fileSize.textContent = formatStaffAttachmentSize(attachment.size_bytes);
        link.append(fileIcon, fileName, fileSize);
        if (attachment.signed_url) {
          link.href = attachment.signed_url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        } else {
          link.setAttribute("aria-disabled", "true");
        }
        attachmentList.append(link);
      });
      attachmentSection.append(attachmentList);
      card.append(attachmentSection);
    }

    const conversation = document.createElement("div");
    conversation.className = "pm-conversation";

    const convHeader = document.createElement("div");
    convHeader.className = "pm-conversation-header";
    const conversationTitle = document.createElement("h3");
    conversationTitle.textContent = "Conversation";
    const convCount = document.createElement("span");
    convCount.className = "pm-conversation-count";
    convCount.textContent = `${message.replies.length} ${
      message.replies.length === 1 ? "reply" : "replies"
    }`;
    convHeader.append(conversationTitle, convCount);
    conversation.append(convHeader);

    if (!message.replies.length) {
      const none = document.createElement("p");
      none.className = "pm-no-replies";
      none.textContent = "No replies yet. Send a reply below to update the parent.";
      conversation.append(none);
    } else {
      const replyList = document.createElement("div");
      replyList.className = "pm-reply-list";
      message.replies.forEach((reply) => {
        const item = document.createElement("div");
        const isParent = isPmReplyFromParent(reply, message);
        const isSelf = Boolean(staffMessageUser?.id && reply.author_id === staffMessageUser.id);
        item.className =
          "pm-reply " + (isParent ? "is-parent" : isSelf ? "is-staff-self" : "is-staff");

        const meta = document.createElement("div");
        meta.className = "pm-reply-meta";

        const authorWrap = document.createElement("span");
        authorWrap.className = "pm-reply-author";
        authorWrap.textContent = isSelf ? `${reply.author_name} (You)` : reply.author_name;

        const roleLabel = isParent
          ? "Parent"
          : reply.author_role
            ? formatParentMessageRole(reply.author_role)
            : "Staff";
        const badge = document.createElement("span");
        badge.className = "pm-role-tag";
        badge.textContent = roleLabel;
        authorWrap.append(badge);

        const time = document.createElement("span");
        time.className = "pm-reply-time";
        time.textContent = new Date(reply.created_at).toLocaleString();

        meta.append(authorWrap, time);

        const text = document.createElement("p");
        text.textContent = reply.body;
        item.append(meta, text);
        replyList.append(item);
      });
      conversation.append(replyList);
    }

    const form = document.createElement("form");
    form.className = "pm-reply-form";

    const textarea = document.createElement("textarea");
    textarea.name = "reply";
    textarea.rows = 3;
    textarea.maxLength = 5000;
    textarea.placeholder = "Write a clear reply to the parent…";
    textarea.required = true;
    textarea.value = pmReplyDrafts.get(message.id) || "";

    const composerFoot = document.createElement("div");
    composerFoot.className = "pm-composer-foot";

    const charHint = document.createElement("span");
    charHint.className = "pm-composer-hint";
    charHint.textContent = `${textarea.value.length} / 5,000 · Ctrl+Enter to send`;

    textarea.addEventListener("input", () => {
      pmReplyDrafts.set(message.id, textarea.value);
      charHint.textContent = `${textarea.value.length} / 5,000 · Ctrl+Enter to send`;
    });

    textarea.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        form.requestSubmit();
      }
    });

    const actions = document.createElement("div");
    actions.className = "pm-actions";

    const send = document.createElement("button");
    send.type = "submit";
    send.className = "pm-reply-button";
    send.setAttribute("data-no-auto-icon", "true");
    const sendIcon = document.createElement("i");
    sendIcon.className = "fa-solid fa-paper-plane";
    sendIcon.setAttribute("aria-hidden", "true");
    const sendText = document.createElement("span");
    sendText.textContent = "Send reply";
    send.append(sendIcon, sendText);
    actions.append(send);

    if (message.status !== "resolved") {
      const resolve = document.createElement("button");
      resolve.type = "button";
      resolve.className = "pm-resolve-button";
      resolve.setAttribute("data-no-auto-icon", "true");
      const resolveIcon = document.createElement("i");
      resolveIcon.className = "fa-solid fa-circle-check";
      resolveIcon.setAttribute("aria-hidden", "true");
      const resolveText = document.createElement("span");
      resolveText.textContent = "Mark resolved";
      resolve.append(resolveIcon, resolveText);
      resolve.addEventListener("click", () => resolveParentMessage(message.id, resolve));
      actions.append(resolve);
    }

    composerFoot.append(charHint, actions);
    form.append(textarea, composerFoot);
    form.addEventListener("submit", (event) => replyToParentMessage(event, message.id, send));
    conversation.append(form);
    card.append(conversation);
    return card;
  }

  function initializeStaffAttachmentPreview() {
    const dialog = document.getElementById("pmAttachmentPreview");
    const closeBtn = document.getElementById("pmAttachmentPreviewClose");
    if (!dialog || !closeBtn) return;
    closeBtn.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  function openStaffAttachmentPreview(src, caption) {
    const safeSrc = getSafeParentMessageUrl(src);
    if (!safeSrc) return;
    const dialog = document.getElementById("pmAttachmentPreview");
    const img = document.getElementById("pmAttachmentPreviewImage");
    const cap = document.getElementById("pmAttachmentPreviewCaption");
    if (!dialog || !img || !cap) return;
    img.src = safeSrc;
    cap.textContent = caption || "";
    dialog.showModal();
  }

  async function replyToParentMessage(event, messageId, button) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = form.elements.reply.value.trim();
    if (!body) return;

    const labelSpan = button.querySelector("span") || button;
    button.disabled = true;
    labelSpan.textContent = "Sending…";

    try {
      const { error } = await window.supabaseClient.rpc("reply_to_parent_message", {
        p_message_id: messageId,
        p_body: body,
      });
      if (error) throw error;

      pmReplyDrafts.delete(messageId);
      selectedMessageId = messageId;
      showStaffMessageNotice("Reply sent to the parent.");
      window.showToast?.("Reply sent to the parent.", "success");
      await fetchStaffParentMessages({ silent: true });
    } catch (error) {
      const friendly = getStaffParentMessageActionError(error, "reply");
      showStaffMessageNotice(friendly, true);
      window.showToast?.(friendly, "error");
      button.disabled = false;
      labelSpan.textContent = "Send reply";
    }
  }

  async function resolveParentMessage(messageId, button) {
    const labelSpan = button.querySelector("span") || button;
    button.disabled = true;
    labelSpan.textContent = "Resolving…";

    try {
      const { error } = await window.supabaseClient.rpc("resolve_parent_message", {
        p_message_id: messageId,
      });
      if (error) throw error;

      showStaffMessageNotice("Message marked resolved.");
      window.showToast?.("Message marked resolved.", "success");
      await fetchStaffParentMessages({ silent: true });
    } catch (error) {
      const friendly = getStaffParentMessageActionError(error, "resolve");
      showStaffMessageNotice(friendly, true);
      window.showToast?.(friendly, "error");
      button.disabled = false;
      labelSpan.textContent = "Mark resolved";
    }
  }

  function showStaffMessageNotice(text, isError = false) {
    const notice = document.getElementById("parentMessagesNotice");
    if (!notice) return;
    notice.textContent = text || "";
    notice.hidden = !text;
    notice.classList.toggle("is-error", isError);
    notice.classList.toggle("is-success", Boolean(text) && !isError);
  }
}
