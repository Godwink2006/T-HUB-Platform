function getNotificationMeta(type) {
  const normalized = String(type || "")
    .trim()
    .toLowerCase();

  if (normalized === "front_desk_visitor") {
    return {
      category: "front_desk",
      label: "Front Desk",
      icon: "fa-bell-concierge",
    };
  }
  if (normalized === "parent_front_desk_pickup") {
    return {
      category: "front_desk",
      label: "Campus Visitor Alert",
      icon: "fa-shield-halved",
    };
  }
  if (normalized === "receptionist_late_arrival") {
    return {
      category: "front_desk",
      label: "Late Arrival / Excuse",
      icon: "fa-user-clock",
    };
  }
  if (normalized === "front_desk_closing_reminder") {
    return {
      category: "front_desk",
      label: "Closing Reminder",
      icon: "fa-right-from-bracket",
    };
  }
  if (normalized === "front_desk_student_onboarding") {
    return {
      category: "front_desk",
      label: "Student Onboarding",
      icon: "fa-id-card",
    };
  }
  if (normalized.startsWith("parent_message")) {
    const label =
      normalized === "parent_message_overdue_admin"
        ? "Overdue Message"
        : normalized === "parent_message_sla"
          ? "Message SLA"
          : "Parent Message";
    const icon =
      normalized === "parent_message_overdue_admin"
        ? "fa-triangle-exclamation"
        : normalized === "parent_message_sla"
          ? "fa-clock-rotate-left"
          : "fa-envelope-open-text";
    return {
      category: "messages",
      label,
      icon,
    };
  }
  if (normalized === "teacher_assignment") {
    return {
      category: "academics",
      label: "Teaching Load",
      icon: "fa-chalkboard-user",
    };
  }
  if (normalized === "timetable_update" || normalized === "student_timetable_update") {
    return {
      category: "academics",
      label: "Timetable",
      icon: "fa-table-cells",
    };
  }
  if (normalized === "deadline_reminder") {
    return {
      category: "academics",
      label: "Deadline Alert",
      icon: "fa-hourglass-half",
    };
  }
  if (normalized === "class_roster") {
    return {
      category: "academics",
      label: "Class Roster",
      icon: "fa-user-plus",
    };
  }
  if (normalized === "admin_submission_digest") {
    return {
      category: "academics",
      label: "Submission Digest",
      icon: "fa-clipboard-check",
    };
  }
  if (normalized === "term_readiness_reminder") {
    return {
      category: "academics",
      label: "Term Readiness",
      icon: "fa-hourglass-end",
    };
  }
  if (normalized === "transfer_action_alert" || normalized === "enrollment") {
    return {
      category: "enrollment",
      label: normalized === "transfer_action_alert" ? "Transfer Action" : "Enrollment",
      icon: normalized === "transfer_action_alert" ? "fa-right-left" : "fa-user-graduate",
    };
  }
  if (normalized === "subscription_expiry_warning") {
    return {
      category: "subscription",
      label: "Subscription",
      icon: "fa-credit-card",
    };
  }
  if (
    normalized === "academic" ||
    normalized === "academic_bulk_student_summary" ||
    normalized === "report_card" ||
    normalized === "grade_sheet"
  ) {
    return {
      category: "academics",
      label: normalized === "report_card"
        ? "Report Card"
        : normalized === "grade_sheet"
          ? "Grade Sheet"
          : "Academics",
      icon: "fa-graduation-cap",
    };
  }
  if (normalized === "attendance_absence_streak") {
    return {
      category: "attendance",
      label: "Absence Alert",
      icon: "fa-triangle-exclamation",
    };
  }
  if (normalized === "attendance_absent") {
    return {
      category: "attendance",
      label: "Absence",
      icon: "fa-triangle-exclamation",
    };
  }
  if (normalized === "attendance_present") {
    return {
      category: "attendance",
      label: "Present",
      icon: "fa-calendar-check",
    };
  }
  if (normalized.startsWith("attendance")) {
    return {
      category: "attendance",
      label: "Attendance",
      icon: "fa-calendar-check",
    };
  }
  if (normalized === "parent_fee_due_reminder" || normalized === "student_fee_due_reminder") {
    return {
      category: "fees",
      label: "Fee Due Reminder",
      icon: "fa-file-invoice-dollar",
    };
  }
  if (normalized === "accountant_unpaid_bills_digest") {
    return {
      category: "fees",
      label: "Unpaid Term Bills",
      icon: "fa-file-invoice-dollar",
    };
  }
  if (normalized === "overdue_fees_digest") {
    return {
      category: "fees",
      label: "Overdue Fees Digest",
      icon: "fa-clock",
    };
  }
  if (normalized === "missing_fee_structure") {
    return {
      category: "fees",
      label: "Missing Fee Structure",
      icon: "fa-layer-group",
    };
  }
  if (normalized === "payment_audit_alert") {
    return {
      category: "fees",
      label: "Payment Audit Alert",
      icon: "fa-shield-halved",
    };
  }
  if (["fee", "fees", "finance", "financial"].includes(normalized)) {
    return {
      category: "fees",
      label: "Finance & Fees",
      icon: "fa-wallet",
    };
  }
  if (normalized === "library_daily_due_digest") {
    return {
      category: "library",
      label: "Due Digest",
      icon: "fa-book-open-reader",
    };
  }
  if (normalized === "library_leaving_student_unreturned") {
    return {
      category: "library",
      label: "Unreturned Books",
      icon: "fa-user-xmark",
    };
  }
  if (normalized === "library_out_of_stock") {
    return {
      category: "library",
      label: "Out of Stock",
      icon: "fa-box-open",
    };
  }
  if (normalized === "library_due_alert" || normalized === "student_library_due_alert") {
    return {
      category: "library",
      label: "Library Due Alert",
      icon: "fa-book-open",
    };
  }
  if (["library", "book", "books"].includes(normalized)) {
    return {
      category: "library",
      label: "Library",
      icon: "fa-book-open",
    };
  }
  return {
    category: "general",
    label: normalized === "parent_link" ? "Parent Link" : "School Alert",
    icon: "fa-bell",
  };
}

function getNotificationDayGroup(dateInput, now = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return "Earlier";

  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((dayStart - itemStart) / 86_400_000);

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return "Earlier";
}

function formatNotificationRelativeTime(dateInput, now = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return "";

  const diffSec = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400 && getNotificationDayGroup(date, now) === "Today") {
    return `${Math.floor(diffSec / 3600)}h ago`;
  }

  const timePart = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  const group = getNotificationDayGroup(date, now);
  if (group === "Yesterday") return `Yesterday at ${timePart}`;

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function filterNotificationItems(items, filters = {}) {
  const status = String(filters.status || "all").trim().toLowerCase();
  const category = String(filters.category || "all").trim().toLowerCase();
  const search = String(filters.search || "").trim().toLowerCase();

  return (items || []).filter((item) => {
    if (status === "unread" && item.is_read) return false;
    if (status === "read" && !item.is_read) return false;

    const meta = getNotificationMeta(item.type);
    if (category !== "all" && meta.category !== category) return false;

    if (!search) return true;
    const haystack = [item.title, item.message, meta.label]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(search);
  });
}

function getNotificationAction(item, userRole = "") {
  const normalized = String(item?.type || "")
    .trim()
    .toLowerCase();
  const role = String(userRole || "").trim().toLowerCase();

  if (normalized.startsWith("parent_message")) {
    return {
      href: "parent-messages.html",
      label: "Open inbox",
      icon: "fa-envelope-open-text",
      className: "open-parent-message-inbox",
    };
  }
  if (normalized === "front_desk_visitor" && ["admin", "receptionist"].includes(role)) {
    return {
      href: "front-desk.html",
      label: "Front Desk",
      icon: "fa-bell-concierge",
      className: "open-front-desk-link",
    };
  }
  if (normalized === "teacher_assignment" && role === "teacher") {
    return {
      href: "my-assignments.html",
      label: "My Assignments",
      icon: "fa-chalkboard-user",
      className: "open-teacher-assignment-link",
    };
  }
  if (normalized === "timetable_update" && role === "teacher") {
    return {
      href: "my-timetable.html",
      label: "My Timetable",
      icon: "fa-table-cells",
      className: "open-teacher-timetable-link",
    };
  }
  if (normalized === "deadline_reminder") {
    const context = `${item?.title || ""} ${item?.message || ""}`.toLowerCase();
    if (context.includes("grade")) {
      return {
        href: "grades.html",
        label: "Open Grades",
        icon: "fa-pen-to-square",
        className: "open-deadline-target-link",
      };
    }
    return {
      href: "attendance.html",
      label: "Open Attendance",
      icon: "fa-calendar-check",
      className: "open-deadline-target-link",
    };
  }
  if (normalized === "class_roster" && role === "teacher") {
    return {
      href: "attendance.html",
      label: "Take Attendance",
      icon: "fa-user-check",
      className: "open-roster-target-link",
    };
  }
  if (normalized === "admin_submission_digest" && role === "admin") {
    const context = `${item?.title || ""} ${item?.message || ""}`.toLowerCase();
    if (context.includes("attendance")) {
      return {
        href: "attendance.html",
        label: "Review Attendance",
        icon: "fa-calendar-check",
        className: "open-submission-digest-link",
      };
    }
    return {
      href: "grades.html",
      label: "Review Grades",
      icon: "fa-clipboard-check",
      className: "open-submission-digest-link",
    };
  }
  if (normalized === "subscription_expiry_warning" && role === "admin") {
    return {
      href: "subscription.html",
      label: "View Plan",
      icon: "fa-credit-card",
      className: "open-subscription-link",
    };
  }
  if (normalized === "transfer_action_alert" && role === "admin") {
    return {
      href: "enrollment.html",
      label: "Open Enrollment",
      icon: "fa-right-left",
      className: "open-transfer-link",
    };
  }
  if (normalized === "term_readiness_reminder" && role === "admin") {
    return {
      href: "grades.html",
      label: "Review Grades",
      icon: "fa-list-check",
      className: "open-readiness-link",
    };
  }
  if (normalized === "accountant_unpaid_bills_digest" && role === "accountant") {
    return {
      href: "finance.html",
      label: "Open Finance",
      icon: "fa-file-invoice-dollar",
      className: "open-finance-link",
    };
  }
  if (normalized === "overdue_fees_digest" && role === "accountant") {
    return {
      href: "finance.html",
      label: "Send Reminders",
      icon: "fa-bell",
      className: "open-overdue-fees-link",
    };
  }
  if (normalized === "missing_fee_structure" && role === "accountant") {
    return {
      href: "structures.html",
      label: "Fee Structures",
      icon: "fa-layer-group",
      className: "open-fee-structures-link",
    };
  }
  if (normalized === "payment_audit_alert" && role === "accountant") {
    return {
      href: "finance.html",
      label: "Review Finance",
      icon: "fa-shield-halved",
      className: "open-payment-audit-link",
    };
  }
  if (normalized === "receptionist_late_arrival" && role === "receptionist") {
    return {
      href: "front-desk.html",
      label: "Front Desk",
      icon: "fa-bell-concierge",
      className: "open-receptionist-frontdesk-link",
    };
  }
  if (normalized === "front_desk_closing_reminder" && role === "receptionist") {
    return {
      href: "front-desk.html",
      label: "Check Out Visitors",
      icon: "fa-right-from-bracket",
      className: "open-receptionist-closing-link",
    };
  }
  if (normalized === "front_desk_student_onboarding" && role === "receptionist") {
    return {
      href: "front-desk.html",
      label: "Front Desk",
      icon: "fa-id-card",
      className: "open-receptionist-onboarding-link",
    };
  }
  if (
    [
      "attendance_absence_streak",
      "library_due_alert",
      "parent_fee_due_reminder",
      "parent_front_desk_pickup",
    ].includes(normalized) &&
    role === "parent"
  ) {
    return {
      href: "parent-dashboard.html",
      label: "Open Dashboard",
      icon: "fa-house",
      className: "open-parent-dashboard-link",
    };
  }
  if (normalized === "student_timetable_update" && role === "student") {
    return {
      href: "my-timetable.html",
      label: "My Timetable",
      icon: "fa-table-cells",
      className: "open-student-timetable-link",
    };
  }
  if (normalized === "student_library_due_alert" && role === "student") {
    return {
      href: "books.html",
      label: "Open Library",
      icon: "fa-book-open",
      className: "open-student-library-link",
    };
  }
  if (normalized === "student_fee_due_reminder" && role === "student") {
    return {
      href: "finance.html",
      label: "View Fees",
      icon: "fa-file-invoice-dollar",
      className: "open-student-fees-link",
    };
  }
  if (
    [
      "library_daily_due_digest",
      "library_leaving_student_unreturned",
      "library_out_of_stock",
    ].includes(normalized) &&
    ["librarian", "admin"].includes(role)
  ) {
    return {
      href: "library.html",
      label: normalized === "library_out_of_stock" ? "View Inventory" : "Open Circulation",
      icon: "fa-book-open",
      className: "open-librarian-library-link",
    };
  }
  return null;
}

document.addEventListener("DOMContentLoaded", async () => {
  const notificationList = document.getElementById("fullNotificationList");
  const markAllReadBtn = document.getElementById("markAllReadBtn");
  const searchInput = document.getElementById("notificationSearchInput");
  const categoryFilterEl = document.getElementById("notificationCategoryFilter");
  const clearFiltersBtn = document.getElementById("clearNotifFiltersBtn");
  const tabs = document.querySelectorAll(".notif-tab");

  let currentFilter = "all";
  let currentCategory = "all";
  let currentSearch = "";
  let notificationsData = [];

  const {
    data: { session },
    error: sessionError,
  } = await window.supabaseClient.auth.getSession();
  if (sessionError || !session) {
    window.location.href = "login.html";
    return;
  }
  const userId = session.user.id;
  let userRole = "";
  let notificationsChannel = null;
  let notificationsRefreshTimer = null;
  let latestFetchRequestId = 0;

  if (typeof window.getAuthContext === "function") {
    Promise.resolve(window.getAuthContext())
      .then((authCtx) => {
        const nextRole = String(authCtx?.profile?.role || "").trim().toLowerCase();
        if (nextRole && nextRole !== userRole) {
          userRole = nextRole;
          if (notificationsData.length > 0) renderNotifications();
        }
      })
      .catch(() => {});
  }

  function escapeText(value) {
    if (typeof escapeHTML === "function") return escapeHTML(value);
    if (typeof window.escapeHTML === "function") return window.escapeHTML(value);
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  async function fetchNotifications({ silent = false, fresh = false } = {}) {
    const requestId = ++latestFetchRequestId;
    try {
      if (fresh) await window.invalidateSupabaseReadCache?.();
      if (requestId !== latestFetchRequestId) return;
      const { data, error } = await window.supabaseClient
        .from("notifications")
        .select("id, user_id, title, message, type, created_at, is_read")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (error) throw error;
      if (requestId !== latestFetchRequestId) return;
      notificationsData = data || [];
      renderNotifications();
    } catch (err) {
      if (requestId !== latestFetchRequestId) return;
      console.error("Error fetching notifications:", err);
      if (!silent && notificationList) {
        notificationList.innerHTML = `<div class="notif-empty-state"><strong>Could not load notifications</strong><span>Please refresh and try again.</span></div>`;
      }
    }
  }

  function refreshNotificationsSoon({ fresh = false } = {}) {
    clearTimeout(notificationsRefreshTimer);
    notificationsRefreshTimer = setTimeout(() => {
      void fetchNotifications({ silent: true, fresh });
    }, 120);
  }

  function cleanupNotificationsSubscription() {
    clearTimeout(notificationsRefreshTimer);
    if (!notificationsChannel) return;
    const channelToRemove = notificationsChannel;
    notificationsChannel = null;
    if (typeof window.supabaseClient?.removeChannel === "function") {
      void window.supabaseClient.removeChannel(channelToRemove);
    }
  }

  function subscribeToNotificationsRealtime() {
    const client = window.supabaseClient;
    if (!client || !userId || typeof client.channel !== "function") return;
    if (notificationsChannel) return;

    const channelName = `notifications-page:${userId}`;
    if (typeof client.getChannels === "function") {
      client
        .getChannels()
        .filter((channel) => channel?.topic === `realtime:${channelName}`)
        .forEach((channel) => {
          void client.removeChannel(channel);
        });
    }

    notificationsChannel = client
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const notification = payload?.new;
          if (notification?.user_id !== userId || !notification.id) return;
          upsertNotification(notification);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const notification = payload?.new;
          if (notification?.id && notification.user_id === userId) {
            upsertNotification(notification);
          } else if (notification?.id) {
            notificationsData = notificationsData.filter((item) => item.id !== notification.id);
            renderNotifications();
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "notifications",
        },
        (payload) => {
          const deletedId = payload?.old?.id;
          if (deletedId && notificationsData.some((item) => item.id === deletedId)) {
            notificationsData = notificationsData.filter((item) => item.id !== deletedId);
            renderNotifications();
          }
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          refreshNotificationsSoon({ fresh: true });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(
            `Notifications page realtime subscription status: ${status}`,
          );
        }
      });
  }

  function upsertNotification(notification) {
    const index = notificationsData.findIndex((item) => item.id === notification.id);
    if (index >= 0) {
      notificationsData[index] = { ...notificationsData[index], ...notification };
    } else {
      notificationsData.push(notification);
    }
    notificationsData.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    renderNotifications();
  }

  function updateSummaryIndicators() {
    const now = new Date();
    const totalCount = notificationsData.length;
    const unreadCount = notificationsData.filter((n) => !n.is_read).length;
    const readCount = totalCount - unreadCount;
    const todayCount = notificationsData.filter(
      (n) => getNotificationDayGroup(n.created_at, now) === "Today",
    ).length;

    const setElText = (id, value) => {
      const node = document.getElementById(id);
      if (node) node.textContent = String(value);
    };
    setElText("notifKpiUnread", unreadCount);
    setElText("notifKpiToday", todayCount);
    setElText("notifKpiTotal", totalCount);
    setElText("notifCountAll", totalCount);
    setElText("notifCountUnread", unreadCount);
    setElText("notifCountRead", readCount);

    if (markAllReadBtn) {
      markAllReadBtn.disabled = unreadCount === 0;
    }
    if (clearFiltersBtn) {
      const dirty =
        currentFilter !== "all" ||
        currentCategory !== "all" ||
        currentSearch.trim() !== "";
      clearFiltersBtn.hidden = !dirty;
    }
  }

  function renderNotifications() {
    updateSummaryIndicators();
    if (!notificationList) return;

    const now = new Date();
    const filtered = filterNotificationItems(notificationsData, {
      status: currentFilter,
      category: currentCategory,
      search: currentSearch,
    });

    if (filtered.length === 0) {
      const emptyMessage = notificationsData.length
        ? "No notifications match your active filters."
        : "You're all caught up. New alerts will appear here in real time.";
      notificationList.innerHTML = `
        <div class="notif-empty-state">
          <div class="notif-empty-icon"><i class="fa-regular fa-bell-slash" aria-hidden="true"></i></div>
          <strong>No notifications found</strong>
          <span>${escapeText(emptyMessage)}</span>
        </div>
      `;
      return;
    }

    const showDayHeaders = filtered.length > 1;
    let lastGroup = "";
    const parts = [];

    for (const item of filtered) {
      const groupLabel = getNotificationDayGroup(item.created_at, now);
      if (showDayHeaders && groupLabel !== lastGroup) {
        lastGroup = groupLabel;
        parts.push(`<div class="notif-group-heading">${escapeText(groupLabel)}</div>`);
      }

      const meta = getNotificationMeta(item.type);
      const itemId = escapeText(item.id);
      const relativeTime = formatNotificationRelativeTime(item.created_at, now);
      const exactTime = item.created_at ? new Date(item.created_at).toLocaleString() : "";
      const action = getNotificationAction(item, userRole);

      parts.push(`
        <div data-id="${itemId}" class="notif-item ${item.is_read ? "is-read" : "is-unread"}">
          <div class="notif-item-main">
            <div class="notif-icon-badge notif-icon-badge--${escapeText(meta.category)}" aria-hidden="true">
              <i class="fa-solid ${escapeText(meta.icon)}"></i>
            </div>
            <div class="notif-item-content">
              <div class="notif-item-top">
                <h4 class="notif-item-title">${escapeHTML(item.title || "Notification")}</h4>
                ${!item.is_read ? `<span class="notif-unread-pill">New</span>` : ""}
                <span class="notif-category-pill">${escapeText(meta.label)}</span>
              </div>
              <p class="notif-item-message">${escapeHTML(item.message || "")}</p>
              <span class="notif-item-time" title="${escapeText(exactTime)}">
                <i class="fa-regular fa-clock" aria-hidden="true"></i>
                ${escapeText(relativeTime || exactTime)}
              </span>
            </div>
          </div>
          <div class="notification-item-actions">
            ${
              action
                ? `<button type="button" class="${escapeText(action.className)} open-notification-target notification-action-btn" data-id="${itemId}" data-href="${escapeText(action.href)}"><i class="fa-solid ${escapeText(action.icon)}" aria-hidden="true"></i> ${escapeText(action.label)}</button>`
                : ""
            }
            ${
              !item.is_read
                ? `<button type="button" class="mark-read-single notification-action-btn" data-id="${itemId}"><i class="fa-solid fa-check" aria-hidden="true"></i> Mark read</button>`
                : ""
            }
            <button type="button" class="delete-notification notification-action-btn" data-id="${itemId}" aria-label="Delete notification" title="Delete notification">
              <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      `);
    }

    notificationList.innerHTML = parts.join("");

    document.querySelectorAll(".notif-item.is-unread").forEach((row) => {
      row.addEventListener?.("click", async () => {
        const id = row.getAttribute?.("data-id");
        if (id) await markAsRead(id);
      });
    });

    document.querySelectorAll(".open-notification-target").forEach((btn) => {
      btn.addEventListener?.("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute?.("data-id");
        const href = btn.getAttribute?.("data-href");
        const target = notificationsData.find((n) => n.id === id);
        if (target && !target.is_read) await markAsRead(target.id);
        if (href) window.location.href = href;
      });
    });

    document.querySelectorAll(".mark-read-single").forEach((btn) => {
      btn.addEventListener?.("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute?.("data-id");
        await markAsRead(id);
      });
    });

    document.querySelectorAll(".delete-notification").forEach((btn) => {
      btn.addEventListener?.("click", async (e) => {
        e.stopPropagation();
        await deleteNotification(btn.getAttribute?.("data-id"), btn);
      });
    });
  }

  async function deleteNotification(id, button) {
    if (!id || !userId) return;
    if (button) button.disabled = true;

    try {
      const { data, error } = await window.supabaseClient
        .from("notifications")
        .delete()
        .eq("id", id)
        .eq("user_id", userId)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error("This notification could not be deleted.");

      notificationsData = notificationsData.filter((item) => item.id !== id);
      renderNotifications();
      if (typeof showToast === "function") {
        showToast("Notification deleted.", "success");
      }
    } catch (err) {
      console.error("Error deleting notification:", err);
      if (button) button.disabled = false;
      if (typeof showToast === "function") {
        showToast(err.message || "Could not delete notification.", "error");
      }
    }
  }

  async function markAsRead(id) {
    if (!id || !userId) return;
    try {
      const { error } = await window.supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .eq("id", id)
        .eq("user_id", userId);

      if (error) throw error;

      notificationsData = notificationsData.map((n) =>
        n.id === id ? { ...n, is_read: true } : n,
      );
      renderNotifications();
    } catch (err) {
      console.error("Error updating notification:", err);
    }
  }

  markAllReadBtn?.addEventListener("click", async () => {
    try {
      const unreadIds = notificationsData
        .filter((n) => !n.is_read)
        .map((n) => n.id);
      if (unreadIds.length === 0) return;

      const { error } = await window.supabaseClient
        .from("notifications")
        .update({ is_read: true })
        .in("id", unreadIds);

      if (error) throw error;

      notificationsData = notificationsData.map((n) => ({
        ...n,
        is_read: true,
      }));
      renderNotifications();
      if (typeof showToast === "function") {
        showToast("All notifications marked as read.", "success");
      }
    } catch (err) {
      console.error("Error marking all as read:", err);
    }
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      currentFilter = tab.getAttribute?.("data-filter") || tab.dataset?.filter || "all";
      renderNotifications();
    });
  });

  searchInput?.addEventListener("input", (event) => {
    currentSearch = String(event.target?.value || "");
    renderNotifications();
  });

  categoryFilterEl?.addEventListener("change", (event) => {
    currentCategory = String(event.target?.value || "all");
    renderNotifications();
  });

  clearFiltersBtn?.addEventListener("click", () => {
    currentFilter = "all";
    currentCategory = "all";
    currentSearch = "";
    if (searchInput) searchInput.value = "";
    if (categoryFilterEl) categoryFilterEl.value = "all";
    tabs.forEach((t) => {
      const isAll = (t.getAttribute?.("data-filter") || t.dataset?.filter) === "all";
      t.classList.toggle("active", isAll);
    });
    renderNotifications();
  });

  window.bindPageRefreshButton?.("refreshNotificationsBtn", async () => {
    await fetchNotifications({ silent: true, fresh: true });
  });

  window.addEventListener("pagehide", cleanupNotificationsSubscription);
  window.addEventListener("thub:page-dispose", cleanupNotificationsSubscription);
  fetchNotifications({ fresh: true });
  subscribeToNotificationsRealtime();
});
