document.addEventListener("DOMContentLoaded", async () => {
  const notificationList = document.getElementById("fullNotificationList");
  const markAllReadBtn = document.getElementById("markAllReadBtn");
  const tabs = document.querySelectorAll(".notif-tab");

  let currentFilter = "all";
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
  let notificationsChannel = null;
  let notificationsRefreshTimer = null;
  let latestFetchRequestId = 0;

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
      if (!silent) {
        notificationList.innerHTML = `<div style="padding: 24px; text-align: center; color: #ef4444;">Failed to load notifications.</div>`;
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

  function renderNotifications() {
    let filtered = notificationsData;

    if (currentFilter === "unread") {
      filtered = notificationsData.filter((n) => !n.is_read);
    } else if (currentFilter === "read") {
      filtered = notificationsData.filter((n) => n.is_read);
    }

    if (filtered.length === 0) {
      notificationList.innerHTML = `<div style="padding: 32px; text-align: center; color: #6b7280; font-size: 14px;">No notifications found.</div>`;
      return;
    }

    notificationList.innerHTML = filtered
      .map(
        (item) => `
            <div data-id="${escapeHTML(item.id)}" class="notif-item" style="padding: 16px 20px; border-bottom: 1px solid #f3f4f6; background: ${item.is_read ? "white" : "#f8fafc"}; display: flex; justify-content: space-between; align-items: flex-start; transition: background 0.2s; cursor: pointer;">
                <div style="display: flex; gap: 12px; align-items: flex-start;">
                    <div style="margin-top: 4px; flex-shrink: 0; width: 12px; height: 12px; border-radius: 50%; background: ${item.is_read ? "transparent" : "#2563eb"};"></div>
                    <div>
                        <h4 style="margin: 0 0 4px 0; font-size: 14px; font-weight: ${item.is_read ? "500" : "600"}; color: #111827;">${escapeHTML(item.title || "")}</h4>
                        <p style="margin: 0 0 6px 0; font-size: 13px; color: #4b5563; line-height: 1.4;">${escapeHTML(item.message || "")}</p>
                        <span style="font-size: 11px; color: #9ca3af;">${new Date(item.created_at).toLocaleString()}</span>
                    </div>
                </div>
                <div class="notification-item-actions">
                    ${!item.is_read ? `<button class="mark-read-single notification-action-btn" data-id="${escapeHTML(item.id)}">Mark as read</button>` : ""}
                    <button class="delete-notification notification-action-btn" data-id="${escapeHTML(item.id)}" aria-label="Delete notification" title="Delete notification">
                      <i class="fa-solid fa-trash" aria-hidden="true"></i>
                    </button>
                </div>
            </div>
        `,
      )
      .join("");
    filtered.filter((item) => String(item.type || "").startsWith("parent_message")).forEach((item) => {
      const row = notificationList.querySelector(".notif-item[data-id=\"" + CSS.escape(String(item.id)) + "\"]");
      const actions = row?.querySelector(".notification-item-actions");
      if (!actions) return;
      const openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "notification-action-btn open-parent-message-inbox";
      openButton.textContent = "Open inbox";
      openButton.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (!item.is_read) await markAsRead(item.id);
        window.location.href = "parent-messages.html";
      });
      actions.prepend(openButton);
    });

    document.querySelectorAll(".mark-read-single").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute("data-id");
        await markAsRead(id);
      });
    });

    document.querySelectorAll(".delete-notification").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await deleteNotification(btn.getAttribute("data-id"), btn);
      });
    });
  }

  async function deleteNotification(id, button) {
    if (!id || !userId) return;
    button.disabled = true;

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
      button.disabled = false;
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

  markAllReadBtn.addEventListener("click", async () => {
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
    } catch (err) {
      console.error("Error marking all as read:", err);
    }
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => {
        t.classList.remove("active");
        t.style.background = "#f3f4f6";
        t.style.color = "#4b5563";
        t.style.fontWeight = "500";
      });

      tab.classList.add("active");
      tab.style.background = "#eff6ff";
      tab.style.color = "#2563eb";
      tab.style.fontWeight = "600";

      currentFilter = tab.getAttribute("data-filter");
      renderNotifications();
    });
  });

  window.addEventListener("pagehide", cleanupNotificationsSubscription);
  window.addEventListener("thub:page-dispose", cleanupNotificationsSubscription);
  fetchNotifications({ fresh: true });
  subscribeToNotificationsRealtime();
});
