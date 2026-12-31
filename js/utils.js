window.formatSchoolMoney = function (amount, currencyCode) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return "—";

  const normalizedCode = String(currencyCode || "").trim().toUpperCase();
  const currencyLabel =
    normalizedCode === "LRD" || normalizedCode === "LD"
      ? "LD"
      : normalizedCode === "USD"
        ? "USD"
        : "Currency not set";
  const formattedAmount = numericAmount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${currencyLabel} ${formattedAmount}`;
};

function renderNavigation(userRole) {
  const isAdmin = userRole === "admin";
  const isAccountant = userRole === "accountant";
  const isTeacher = userRole === "teacher";
  const isReceptionist = userRole === "receptionist";

  if (isAdmin) {
    document.querySelectorAll(".admin-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isAccountant) {
    document.querySelectorAll(".admin-accountant-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isReceptionist) {
    document.querySelectorAll(".admin-receptionist-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isTeacher) {
    document.querySelectorAll(".admin-teacher-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isTeacher) {
    document.querySelectorAll(".teacher-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  document.querySelectorAll(".parent-messages-role-only").forEach((el) => {
    if (PARENT_MESSAGE_ROLES.has(userRole)) {
      el.style.setProperty("display", "list-item", "important");
    } else {
      el.style.removeProperty("display");
    }
  });
}

const ADMIN_ONLY_PAGES = [
  "subjects.html",
  "department.html",
  "academic-year.html",
  "classes.html",
  "audit-logs.html",
  "periods.html",
  "assessments.html",
  "semester.html",
  "system-users.html",
  "teacher-assignment.html",
  "teachers.html",
  "library.html",
  "library-reports.html",
  "reports.html",
  "student-report-cards.html",
  "attendance-report.html",
  "class-report.html",
  "subject-report.html",
  "teacher-reports.html",
  "school-onboarding-guide.html",
  "subscription.html",
];

const ADMIN_ACCOUNTANT_PAGES = [
  "students.html",
  "student-reports.html",
  "parent-invitations.html",
  "finance.html",
  "enrollment.html",
  "structures.html",
  "financial-report.html",
];

const ADMIN_TEACHER_PAGES = [
  "attendance.html",
  "grades.html",
];

const TEACHER_ONLY_PAGES = ["my-assignments.html", "my-timetable.html"];
const ADMIN_RECEPTIONIST_PAGES = ["front-desk.html", "timetable.html"];
const PARENT_MESSAGE_PAGE = "parent-messages.html";
const PARENT_MESSAGE_ROLES = new Set(["admin", "teacher", "accountant", "librarian"]);
// Student, parent, and librarian accounts use their own dedicated apps.
const SEPARATE_APP_ROLES = new Set(["student", "parent", "librarian"]);

window.DEFAULT_PROFILE_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='128' height='128'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

function isLoginPage() {
  const path = window.location.pathname.toLowerCase();
  return (
    path.endsWith("/index.html") ||
    path.endsWith("index.html") ||
    path === "/" ||
    path === "" ||
    path.endsWith("/login.html")
  );
}

let bodyScrollLockedByModal = false;
let bodyOverflowBeforeModalLock = "";

const MODAL_CONTAINER_SELECTOR =
  '[class*="modal"], [class*="Modal"], [id*="modal"], [id*="Modal"], [role="dialog"], dialog[open]';

function hasVisibleModal() {
  if (!document.body) return false;

  if (
    document.body.classList.contains("modal-open") ||
    document.body.classList.contains("settings-modal-open")
  ) {
    return true;
  }

  return Array.from(
    document.body.querySelectorAll(MODAL_CONTAINER_SELECTOR),
  ).some((modal) => {
    if (modal === document.body || modal.hidden) return false;
    if (modal.getAttribute("aria-hidden") === "true") return false;

    const isDialogElement =
      modal.tagName?.toLowerCase() === "dialog" ||
      modal.getAttribute("role") === "dialog";
    let element = modal;
    let position = "";
    while (element && element !== document.body) {
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      if (element === modal) position = style.position;
      element = element.parentElement;
    }

    return isDialogElement || position === "fixed";
  });
}

function syncBodyScrollLock(forceLock = false) {
  if (!document.body) return;

  const shouldLock = forceLock || hasVisibleModal();
  if (shouldLock) {
    if (!bodyScrollLockedByModal) {
      bodyOverflowBeforeModalLock =
        document.body.style.overflow === "hidden"
          ? ""
          : document.body.style.overflow;
      bodyScrollLockedByModal = true;
    }
    document.body.style.overflow = "hidden";
    return;
  }

  if (bodyScrollLockedByModal) {
    document.body.style.overflow = bodyOverflowBeforeModalLock;
    bodyOverflowBeforeModalLock = "";
    bodyScrollLockedByModal = false;
  }
}

function lockBodyScroll() {
  syncBodyScrollLock(true);
}

function unLockBodyScroll() {
  syncBodyScrollLock();
}

function observeModalScrollState() {
  if (!document.body || typeof MutationObserver === "undefined") return;

  const observer = new MutationObserver(() => syncBodyScrollLock());
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["aria-hidden", "class", "hidden", "open", "style"],
    childList: true,
    subtree: true,
  });
  syncBodyScrollLock();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observeModalScrollState, {
    once: true,
  });
} else {
  observeModalScrollState();
}

function showToast(message, type = "success", duration = 5000) {
  let container = document.getElementById("toastContainer");

  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.className = "toast-container";
    document.body.appendChild(container);
  } else if (container.parentElement !== document.body) {
    document.body.appendChild(container);
  }
  container.style.zIndex = "2147483647";

  const messageText = String(message);
  const existingToast = Array.from(container.children).find(
    (item) =>
      item.classList.contains(`toast-${type}`) &&
      item.textContent === messageText,
  );

  if (existingToast) {
    clearTimeout(existingToast.dismissTimer);
    existingToast.classList.add("show");
    existingToast.dismissTimer = setTimeout(() => {
      existingToast.classList.remove("show");
      existingToast.addEventListener("transitionend", () => existingToast.remove(), {
        once: true,
      });
    }, duration);
    return existingToast;
  }

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = messageText;

  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add("show");
  });

  toast.dismissTimer = setTimeout(() => {
    toast.classList.remove("show");
    toast.addEventListener("transitionend", () => toast.remove(), { once: true });
  }, duration);

  return toast;
}

let _authContextPromise = null;

window.getAuthContext = function (forceRefresh = false) {
  if (!forceRefresh && _authContextPromise) {
    return _authContextPromise;
  }

  _authContextPromise = (async () => {
    if (!window.supabaseClient) return null;

    try {
      // This is a browser-only context helper. The signed JWT is still validated
      // by Supabase for every database request, and profile/role data comes from
      // the RLS-protected profiles table.
      const {
        data: { session },
        error: sessionError,
      } = await window.supabaseClient.auth.getSession();

      if (sessionError || !session?.user) {
        return null;
      }
      const user = session.user;

      const { data: profile, error: profileError } = await window.supabaseClient
        .from("profiles")
        .select("id, full_name, role, status, school_id, photo_url")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) {
        console.warn("Could not load user profile:", profileError);
      }
      if (profileError || !profile) {
        // Let an explicit retry perform a fresh RLS-protected profile lookup.
        window.clearAuthContext?.();
      }

      return { user, profile: profile || null, profileError: profileError || null };
    } catch (err) {
      console.error("Error retrieving auth context:", err);
      return null;
    }
  })();

  return _authContextPromise;
};

window.clearAuthContext = function () {
  _authContextPromise = null;
};

window.loadTransferredStudentIdentitySnapshots = async function (studentIds) {
  const ids = [...new Set((studentIds || []).filter(Boolean))];
  if (ids.length === 0) return new Map();

  const client = window.supabaseClient;
  const authContext = await window.getAuthContext();
  const schoolId = authContext?.profile?.school_id;
  if (!client || !schoolId) return new Map();

  const { data, error } = await client
    .from("student_enrollments")
    .select(
      "student_id, student_name_snapshot, student_code_snapshot, student_photo_snapshot",
    )
    .eq("school_id", schoolId)
    .in("student_id", ids)
    .not("student_name_snapshot", "is", null);

  if (error) {
    console.error("Could not load transferred student identity snapshots:", error);
    return new Map();
  }

  const snapshots = new Map();
  (data || []).forEach((row) => {
    if (!snapshots.has(row.student_id)) snapshots.set(row.student_id, row);
  });
  return snapshots;
};

const APP_PHOTO_VIEWER_SELECTOR = [
  ".student-photo",
  ".teacher-photo",
  ".systemUser-photo",
  ".app-person-avatar",
  ".view-student-photo",
  ".view-teacher-photo",
  ".finance-student-avatar",
  ".audit-image-preview",
  ".book-photo",
  ".view-book-cover",
  ".parent-student-avatar-stack img",
  "#appHeaderLogo",
  "#schoolLogoPreview",
  "#profileAvatar",
  "#viewStudentPhoto",
  "#viewTeacherPhoto",
  "#modal-student-photo",
  "#studentPhotoPreview",
  "#editStudentPhotoPreview",
  "#teacherPhotoPreview",
  "#editTeacherPhotoPreview",
  "#addAvatarPreview",
  "#editAvatarPreview",
  "#viewBookCover",
].join(",");

function initializeAppPhotoViewer() {
  if (
    document.documentElement.dataset.photoViewerInitialized === "true" &&
    document.querySelector(".app-photo-viewer")
  ) return;
  document.documentElement.dataset.photoViewerInitialized = "true";

  const dialog = document.createElement("dialog");
  dialog.className = "app-photo-viewer";
  dialog.setAttribute("aria-label", "Photo preview");
  dialog.innerHTML = `
    <button class="app-photo-viewer-close" type="button" aria-label="Close photo preview" data-no-auto-icon>&times;</button>
    <div class="app-photo-viewer-image" role="img" aria-label=""></div>
    <p class="app-photo-viewer-caption"></p>
  `;
  document.body.append(dialog);

  const previewImage = dialog.querySelector(".app-photo-viewer-image");
  const caption = dialog.querySelector(".app-photo-viewer-caption");
  const closeButton = dialog.querySelector(".app-photo-viewer-close");

  closeButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    previewImage.style.backgroundImage = "";
    previewImage.style.width = "";
    previewImage.style.height = "";
    previewImage.setAttribute("aria-label", "");
    caption.textContent = "";
  });

  const markPhotoImages = (root) => {
    if (root instanceof HTMLImageElement && root.matches(APP_PHOTO_VIEWER_SELECTOR)) {
      root.tabIndex = 0;
      root.setAttribute("role", "button");
      if (!root.hasAttribute("aria-label")) {
        root.setAttribute("aria-label", `View photo${root.alt ? ` of ${root.alt}` : ""}`);
      }
    }
    root.querySelectorAll?.(APP_PHOTO_VIEWER_SELECTOR).forEach((image) => {
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      if (!image.hasAttribute("aria-label")) {
        image.setAttribute("aria-label", `View photo${image.alt ? ` of ${image.alt}` : ""}`);
      }
    });
  };

  const openImage = (image) => {
    if (!image || image.hidden || !image.currentSrc && !image.src) return;
    const imageUrl = image.currentSrc || image.src;
    const personMeta = image.closest(".app-person-cell")
      ?.querySelector(".app-person-meta")?.textContent?.trim();
    const imageCaption = image.alt || image.title || personMeta || "Photo";
    const maxWidth = Math.min(window.innerWidth * 0.88, 1040);
    const maxHeight = Math.min(window.innerHeight * 0.78, 900);
    const sourceWidth = image.naturalWidth || image.clientWidth || 600;
    const sourceHeight = image.naturalHeight || image.clientHeight || 400;
    const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
    previewImage.style.width = `${Math.max(1, Math.round(sourceWidth * scale))}px`;
    previewImage.style.height = `${Math.max(1, Math.round(sourceHeight * scale))}px`;
    previewImage.style.backgroundImage = `url(${JSON.stringify(imageUrl)})`;
    previewImage.setAttribute("aria-label", imageCaption);
    caption.textContent = imageCaption;
    dialog.showModal();
  };

  const bindPersistent = (target, type, listener, options) => {
    if (typeof window.addPersistentListener === "function") {
      return window.addPersistentListener(target, type, listener, options);
    }
    return target.addEventListener(type, listener, options);
  };

  bindPersistent(document, "click", (event) => {
    const image = event.target.closest?.(APP_PHOTO_VIEWER_SELECTOR);
    if (!image) return;
    event.preventDefault();
    event.stopPropagation();
    openImage(image);
  }, true);
  bindPersistent(document, "keydown", (event) => {
    if ((event.key !== "Enter" && event.key !== " ") ||
        !event.target.matches?.(APP_PHOTO_VIEWER_SELECTOR)) return;
    event.preventDefault();
    event.stopPropagation();
    openImage(event.target);
  });

  markPhotoImages(document);
  if (document.documentElement.dataset.photoViewerObserverInitialized !== "true") {
    document.documentElement.dataset.photoViewerObserverInitialized = "true";
    new MutationObserver((records) => {
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) markPhotoImages(node);
        }),
      );
    }).observe(document.body, { childList: true, subtree: true });
  }
}

window.initializeAppPhotoViewer = initializeAppPhotoViewer;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeAppPhotoViewer, { once: true });
} else {
  initializeAppPhotoViewer();
}

function racePushCleanupTimeout(task, ms = 3500) {
  let timerId;
  const timeout = new Promise((resolve) => {
    timerId = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([Promise.resolve(task), timeout]).finally(() =>
    clearTimeout(timerId),
  );
}

window.disablePushNotificationsForCurrentUser = async function (
  client = window.supabaseClient,
) {
  const summary = { removedCount: 0, unsubscribedCount: 0 };
  if (typeof navigator === "undefined" || !navigator.serviceWorker || !client) {
    return summary;
  }

  let userId = null;
  if (typeof client.auth?.getSession === "function") {
    try {
      const sessionRes = await racePushCleanupTimeout(client.auth.getSession());
      userId = sessionRes?.data?.session?.user?.id || null;
    } catch {
      userId = null;
    }
  }
  if (!userId && typeof client.auth?.getUser === "function") {
    try {
      const userRes = await racePushCleanupTimeout(client.auth.getUser());
      userId = userRes?.data?.user?.id || null;
    } catch {
      userId = null;
    }
  }

  let registrations = [];
  try {
    if (typeof navigator.serviceWorker.getRegistrations === "function") {
      registrations =
        (await racePushCleanupTimeout(navigator.serviceWorker.getRegistrations())) || [];
    }
    if (
      !registrations.length &&
      typeof navigator.serviceWorker.getRegistration === "function"
    ) {
      const single = await racePushCleanupTimeout(
        navigator.serviceWorker.getRegistration("/service-worker.js"),
      );
      if (single) registrations = [single];
    }
  } catch (error) {
    console.warn("Could not inspect service worker registrations on sign-out:", error);
    return summary;
  }

  const subscriptions = [];
  for (const registration of registrations) {
    if (!registration?.pushManager?.getSubscription) continue;
    try {
      const subscription = await racePushCleanupTimeout(
        registration.pushManager.getSubscription(),
      );
      if (subscription?.endpoint) {
        subscriptions.push(subscription);
      }
    } catch (error) {
      console.warn("Could not read push subscription on sign-out:", error);
    }
  }

  if (!subscriptions.length) return summary;

  const endpoints = [
    ...new Set(subscriptions.map((item) => item.endpoint).filter(Boolean)),
  ];
  if (userId && endpoints.length && typeof client.from === "function") {
    try {
      const deleteResult = await racePushCleanupTimeout(
        client
          .from("push_subscriptions")
          .delete()
          .eq("user_id", userId)
          .in("endpoint", endpoints),
      );
      if (deleteResult?.error) {
        console.warn("Could not delete push subscription on sign-out:", deleteResult.error);
      } else if (deleteResult) {
        summary.removedCount = endpoints.length;
      }
    } catch (error) {
      console.warn("Push subscription cleanup query failed on sign-out:", error);
    }
  }

  for (const subscription of subscriptions) {
    try {
      if (typeof subscription.unsubscribe === "function") {
        const unsubscribed = await racePushCleanupTimeout(subscription.unsubscribe());
        if (unsubscribed) summary.unsubscribedCount += 1;
      }
    } catch (error) {
      console.warn("Could not unsubscribe browser push on sign-out:", error);
    }
  }

  return summary;
};

window.forceLogout = async function () {
  if (window.supabaseClient) {
    try {
      await window.disablePushNotificationsForCurrentUser?.(window.supabaseClient);
    } catch (e) {
      console.warn("Push cleanup error ignored:", e);
    }
  }
  window.clearAuthContext?.();
  if (window.supabaseClient) {
    try {
      await window.supabaseClient.auth.signOut();
    } catch (e) {
      console.warn("SignOut error ignored:", e);
    }
  }

  if (!isLoginPage()) {
    window.location.replace("/index.html");
  }
};

window.isAccountExplicitlyInactive = function (status) {
  return ["inactive", "disabled", "deactivated", "suspended"].includes(
    String(status || "").trim().toLowerCase(),
  );
};
async function checkPageAccess() {
  const rawPage = window.location.pathname.split("/").pop() || "";
  const currentPage =
    rawPage && !rawPage.includes(".") ? `${rawPage}.html` : rawPage;

  const isAdminOnly = ADMIN_ONLY_PAGES.includes(currentPage);
  const isAdminOrAccountantOnly = ADMIN_ACCOUNTANT_PAGES.includes(currentPage);
  const isAdminOrTeacherOnly = ADMIN_TEACHER_PAGES.includes(currentPage);
  const isTeacherOnly = TEACHER_ONLY_PAGES.includes(currentPage);
  const isAdminOrReceptionistOnly = ADMIN_RECEPTIONIST_PAGES.includes(currentPage);
  const isParentMessagePage = currentPage === PARENT_MESSAGE_PAGE;

  const isProtectedPage =
    isAdminOnly ||
    isAdminOrAccountantOnly ||
    isAdminOrTeacherOnly ||
    isTeacherOnly ||
    isAdminOrReceptionistOnly ||
    isParentMessagePage;

  if (!isProtectedPage) {
    return;
  }

  document.documentElement.style.visibility = "hidden";

  if (!window.supabaseClient) {
    window.location.replace("/index.html?error=service_unavailable");
    return;
  }

  const authCtx = await window.getAuthContext();
  const user = authCtx?.user;
  const profile = authCtx?.profile;

  if (!user) {
    window.location.replace("/index.html?error=session_required");
    return;
  }

  if (profile && window.isAccountExplicitlyInactive(profile.status)) {
    await window.forceLogout();
    return;
  }

  if (!profile) {
    document.documentElement.style.visibility = "";
    showToast("Could not verify your account right now. Please retry the page.", "error");
    return;
  }

  const role = profile?.role;

  if (isParentMessagePage && !PARENT_MESSAGE_ROLES.has(role)) {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  if (isAdminOnly && role !== "admin") {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  if (isAdminOrAccountantOnly && role !== "admin" && role !== "accountant") {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  if (isAdminOrTeacherOnly && role !== "admin" && role !== "teacher") {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  if (isTeacherOnly && role !== "teacher") {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  if (isAdminOrReceptionistOnly && role !== "admin" && role !== "receptionist") {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  document.documentElement.style.visibility = "";
}

checkPageAccess();

document.addEventListener("DOMContentLoaded", async () => {
  const menuToggle = document.getElementById("menuToggle");
  const sidebar = document.querySelector(".sidebar");
  const overlay = document.getElementById("sidebarOverlay");

  function toggleMenu() {
    sidebar.classList.toggle("active");
    overlay.classList.toggle("active");
  }

  function closeMenu() {
    sidebar.classList.remove("active");
    overlay.classList.remove("active");
  }

  if (menuToggle) menuToggle.addEventListener("click", toggleMenu);
  if (overlay) overlay.addEventListener("click", closeMenu);

  if (sidebar && !sidebar.querySelector(".sidebar-guide-wrap")) {
    const guideWrap = document.createElement("div");
    guideWrap.className = "sidebar-guide-wrap";
    const guideLink = document.createElement("a");
    guideLink.className = "sidebar-guide-link";
    guideLink.href = "/html/user-guide.html";
    guideLink.dataset.spa = "false";
    guideLink.innerHTML =
      '<i class="fa-solid fa-book-open-reader" aria-hidden="true"></i><span>User Guide &amp; Docs</span>';
    guideLink.addEventListener("click", closeMenu);
    guideWrap.appendChild(guideLink);
    sidebar.appendChild(guideWrap);
  }

  document.querySelectorAll(".menu a").forEach((link) => {
    link.addEventListener("click", closeMenu);
  });

  const bindPersistent = (target, type, listener, options) => {
    if (typeof window.addPersistentListener === "function") {
      return window.addPersistentListener(target, type, listener, options);
    }
    return target.addEventListener(type, listener, options);
  };

  bindPersistent(
    document,
    "error",
    (event) => {
      const image = event.target;
      if (
        image instanceof HTMLImageElement &&
        image.matches(
          ".student-photo, .teacher-photo, .systemUser-photo, .app-person-avatar, #profileAvatar, .view-student-photo, .view-teacher-photo",
        ) &&
        image.src !== window.DEFAULT_PROFILE_AVATAR
      ) {
        image.src = window.DEFAULT_PROFILE_AVATAR;
      }
    },
    true,
  );

  const modalIds = [
    "periodModal",
    "editPeriodModal",
    "editSystemUserModal",
    "systemUserModal",
    "editSubjectModal",
    "subjectModal",
    "structureModal",
    "editStructureModal",
    "viewStructureModal",
    "termModal",
    "editTermModal",
    "editDepartmentModal",
    "departmentModal",
    "classModal",
    "editClassModal",
    "academicYearModal",
    "editAcademicYearModal",
  ];

  bindPersistent(document, "click", (event) => {
    modalIds.forEach((id) => {
      const modal = document.getElementById(id);
      if (modal && event.target === modal) {
        modal.classList.remove("active");
        unLockBodyScroll();
      }
    });
  });

  if (!window.supabaseClient) return;

  await loadHeaderSchoolLogo();

  const authCtx = await window.getAuthContext();
  if (typeof renderNavigation === "function") {
    renderNavigation(authCtx?.profile?.role || null);
  }
});

async function loadHeaderSchoolLogo() {
  const logoImg = document.getElementById("appHeaderLogo");
  if (!logoImg || !window.supabaseClient) return;

  const DEFAULT_AVATAR =
    "https://api.dicebear.com/7.x/initials/svg?seed=School";

  try {
    const authCtx = await window.getAuthContext();
    if (!authCtx?.user) return;

    let schoolNameEl = document.querySelector(".sidebar-school-name");
    const logo = logoImg.closest(".logo");
    if (logo) {
      if (!schoolNameEl) {
        schoolNameEl = document.createElement("p");
        schoolNameEl.className = "sidebar-school-name";
        schoolNameEl.setAttribute("aria-live", "polite");
        logo.insertAdjacentElement("afterend", schoolNameEl);
      }
      schoolNameEl.textContent = "";
      schoolNameEl.hidden = true;
    }

    if (!authCtx.profile?.school_id) {
      logoImg.src = DEFAULT_AVATAR;
      return;
    }

    const { data, error } = await window.supabaseClient
      .from("schools")
      .select("school_name, logo_url")
      .eq("id", authCtx.profile.school_id)
      .maybeSingle();

    if (error) {
      console.error("Could not load the signed-in user's school:", error);
      logoImg.src = DEFAULT_AVATAR;
      return;
    }

    logoImg.src = data?.logo_url ? data.logo_url : DEFAULT_AVATAR;
    if (schoolNameEl) {
      schoolNameEl.textContent = data?.school_name || "";
      schoolNameEl.hidden = !data?.school_name;
    }
  } catch (err) {
    console.error("Unexpected error loading header logo:", err);
    logoImg.src = DEFAULT_AVATAR;
  }
}

(window.addPersistentListener || ((t, ...a) => t.addEventListener(...a)))(
  window,
  "pageshow",
  async (event) => {
    if (!event.persisted || !isLoginPage() || !window.supabaseClient?.auth) return;
    const { data: { session } = {} } = await window.supabaseClient.auth.getSession();
    if (session?.user) window.location.replace("/html/dashboard.html");
  },
);

(async function initPageGuard() {
  if (document.readyState === "loading") {
    await new Promise((resolve) =>
      document.addEventListener("DOMContentLoaded", resolve),
    );
  }

  const path = window.location.pathname.toLowerCase();
  const isLogin =
    path.endsWith("index.html") || path === "/" || path.endsWith("/login.html");
  if (!window.supabaseClient) {
    console.error("Supabase client not initialized in window.supabaseClient");
    if (!isLogin)
      window.location.replace("/index.html?error=service_unavailable");
    return;
  }

  const authCtx = await window.getAuthContext();
  const user = authCtx?.user;
  const role = String(authCtx?.profile?.role || "").trim().toLowerCase();

  if (
    !isLogin &&
    user &&
    SEPARATE_APP_ROLES.has(role) &&
    !(path.endsWith(PARENT_MESSAGE_PAGE) && role === "librarian")
  ) {
    window.location.replace("/index.html?error=separate_app_role");
    return;
  }

  if (!isLogin && !user) {
    console.warn("Session expired or invalid user. Redirecting to login...");
    window.location.replace("/index.html");
    return;
  }

  window.supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
      window.clearAuthContext?.();
    }
    if ((event === "SIGNED_OUT" || !session) && !isLogin) {
      window.clearAuthContext?.();
      window.location.replace("/index.html");
    }
  });
})();

window.escapeHTML = function (str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

function escapeAttribute(str) {
  if (!str) return "";
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
async function logActivity(
  schoolId,
  description,
  color,
  targetAudience = "Everyone",
) {
  const { error } = await window.supabaseClient
    .from("recent_activities")
    .insert([
      {
        school_id: schoolId,
        message: description,
        dot_color: color,
        target_audience: targetAudience,
      },
    ]);

  if (error) console.error("Error logging activity:", error);
}

async function loadRecentActivities(schoolId) {
  const listContainer = document.getElementById("recentActivitiesList");
  if (!listContainer) return;

  try {
    const { data: activities, error } = await window.supabaseClient
      .from("recent_activities")
      .select("message, dot_color, created_at")
      .eq("school_id", schoolId)
      .order("created_at", { ascending: false })
      .limit(5);

    if (!error && activities && activities.length > 0) {
      listContainer.innerHTML = activities
        .map(
          (act) => `
  <li>
  <i class="fas fa-bullhorn fa-2x dashboard-icon ${/^(green|blue|red|yellow|orange)$/.test(act.dot_color) ? act.dot_color : "green"}"></i>
  ${escapeHTML(act.message || "")}
</li>
      `,
        )
        .join("");
    } else {
      listContainer.innerHTML = `
        <div class="empty-state">
          <i class="fas fa-bullhorn fa-10x"></i>
          <p>No recent activities found</p>
        </div>
      `;
    }
  } catch (err) {
    console.error("Error loading recent activities:", err);
  }
}

async function subscribeToRecentActivities(schoolId, userRole) {
  const existingChannel = window.supabaseClient
    .getChannels()
    .find((c) => c.topic === "realtime:public:recent_activities");

  if (existingChannel) {
    await window.supabaseClient.removeChannel(existingChannel);
  }

  window.supabaseClient
    .channel("public:recent_activities")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "recent_activities",
        filter: `school_id=eq.${schoolId}`,
      },
      (payload) => {
        const activity = payload.new;
        const targetAudience = activity.target_audience || "Everyone";

        const allowedAudiences = targetAudience.split(",").map((a) => a.trim());

        if (
          allowedAudiences.includes("Everyone") ||
          allowedAudiences.includes("All") ||
          allowedAudiences.includes(userRole)
        ) {
          prependActivityToUI(activity);
        }
      },
    )
    .subscribe();
}

function getAssessmentPeriodNumber(name) {
  const value = String(name || "").trim().toLowerCase();
  const wordNumbers = {
    first: 1,
    one: 1,
    second: 2,
    two: 2,
    third: 3,
    three: 3,
    fourth: 4,
    four: 4,
    fifth: 5,
    five: 5,
    sixth: 6,
    six: 6,
  };
  const match =
    value.match(/\bperiod\s*(\d+|first|one|second|two|third|three|fourth|four|fifth|five|sixth|six)\b/) ||
    value.match(/\b(\d+)(?:st|nd|rd|th)?\s*period\b/) ||
    value.match(/\b(first|one|second|two|third|three|fourth|four|fifth|five|sixth|six)\s+period\b/);
  if (!match) return null;

  const token = match[1] ?? match[0].match(/\d+|first|one|second|two|third|three|fourth|four|fifth|five|sixth|six/)?.[0];
  const number = /^\d+$/.test(token) ? Number(token) : wordNumbers[token];
  return Number.isInteger(number) ? number : null;
}

function getAssessmentPeriodKey(name) {
  const number = getAssessmentPeriodNumber(name);
  if (number !== null) return `period-${number}`;
  return `name-${String(name || "").trim().toLocaleLowerCase()}`;
}

function getAssessmentPeriodLabel(name) {
  const number = getAssessmentPeriodNumber(name);
  if (number === null) return String(name || "Assessment period");
  const suffix =
    number % 100 >= 11 && number % 100 <= 13
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th";
  return `${number}${suffix} Period`;
}

function groupAssessmentPeriods(assessments) {
  const groups = new Map();
  (assessments || []).forEach((assessment) => {
    if (!assessment?.id || !assessment?.name) return;
    const number = getAssessmentPeriodNumber(assessment.name);
    if (number !== null && (number < 1 || number > 6)) return;

    const key = getAssessmentPeriodKey(assessment.name);
    const group = groups.get(key) || {
      key,
      number,
      label: getAssessmentPeriodLabel(assessment.name),
      ids: [],
    };
    const id = String(assessment.id);
    if (!group.ids.includes(id)) group.ids.push(id);
    groups.set(key, group);
  });

  return [...groups.values()]
    .sort((a, b) => {
      if (a.number !== null && b.number !== null) return a.number - b.number;
      if (a.number !== null) return -1;
      if (b.number !== null) return 1;
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    })
    .slice(0, 6);
}

function setAssessmentPeriodOptions(
  select,
  assessments,
  placeholder,
  placeholderValue = "",
) {
  if (!select) return;
  const previousValue = select.value;
  select.replaceChildren(new Option(placeholder, placeholderValue));
  groupAssessmentPeriods(assessments).forEach((group) => {
    select.add(new Option(group.label, JSON.stringify(group.ids)));
  });
  if ([...select.options].some((option) => option.value === previousValue)) {
    select.value = previousValue;
  }
}

function parseAssessmentPeriodIds(value) {
  if (!value) return [];
  try {
    const ids = JSON.parse(value);
    return Array.isArray(ids) ? ids.map(String) : [String(value)];
  } catch {
    return [String(value)];
  }
}

const AUTH_WELCOME_STARTED_AT_KEY = "tHubAuthWelcomeStartedAt";
let authWelcomeCompletionPromise = null;

window.beginAuthWelcome = function () {
  document.documentElement.classList.add("auth-welcome-open");
  try {
    if (!sessionStorage.getItem(AUTH_WELCOME_STARTED_AT_KEY)) {
      sessionStorage.setItem(AUTH_WELCOME_STARTED_AT_KEY, String(Date.now()));
    }
  } catch (error) {
    console.warn("Could not record the welcome screen start time:", error);
  }
};

window.clearAuthWelcome = function () {
  document.documentElement.classList.remove("auth-welcome-open");
  try {
    sessionStorage.removeItem(AUTH_WELCOME_STARTED_AT_KEY);
  } catch (error) {
    console.warn("Could not clear the welcome screen start time:", error);
  }
};

window.completeAuthWelcome = function () {
  if (authWelcomeCompletionPromise) return authWelcomeCompletionPromise;

  let startedAt = 0;
  try {
    startedAt = Number(sessionStorage.getItem(AUTH_WELCOME_STARTED_AT_KEY)) || 0;
  } catch (error) {
    console.warn("Could not read the welcome screen start time:", error);
  }
  if (!startedAt) {
    window.clearAuthWelcome();
    return Promise.resolve();
  }

  const remainingMs = Math.max(0, 5000 - (Date.now() - startedAt));
  authWelcomeCompletionPromise = new Promise((resolve) => {
    window.setTimeout(resolve, remainingMs);
  }).finally(() => {
    window.clearAuthWelcome();
    authWelcomeCompletionPromise = null;
  });
  return authWelcomeCompletionPromise;
};

function prependActivityToUI(activity) {
  const listContainer = document.getElementById("recentActivitiesList");
  if (!listContainer) return;

  if (listContainer.innerHTML.includes("No recent activities")) {
    listContainer.innerHTML = "";
  }

  const li = document.createElement("li");
  li.innerHTML = `
    <span class="dashboard-dot ${/^(green|blue|red|yellow|orange)$/.test(activity.dot_color) ? activity.dot_color : "green"}"></span>
    ${escapeHTML(activity.message || "")}
  `;

  listContainer.prepend(li);

  const items = listContainer.getElementsByTagName("li");
  if (items.length > 5) {
    listContainer.removeChild(items[items.length - 1]);
  }
}

window.sendNotification = async function (
  schoolId,
  userId,
  title,
  message,
  type = "general",
) {
  try {
    const payload = {
      user_id: userId,
      title: title,
      message: message,
      type: type,
      is_read: false,
    };

    if (schoolId) {
      payload.school_id = schoolId;
    }

    const { data, error } = await window.supabaseClient
      .from("notifications")
      .insert([payload]);

    if (error) throw error;
    return { success: true, data };
  } catch (err) {
    console.error("Failed to send notification:", err);
    return { success: false, error: err };
  }
};

// Load the client-side router before page-specific scripts when the document
// is still being parsed. That lets it manage each page's existing listeners.
(function loadSPARouter() {
  if (window.SPARouter || window.__spaRouterLoading) return;
  window.__spaRouterLoading = true;

  if (document.readyState === "loading" && document.currentScript) {
    document.write('<script src="/js/spa-router.js"><\/script>');
    return;
  }

  const routerScript = document.createElement("script");
  routerScript.src = "/js/spa-router.js";
  document.head.appendChild(routerScript);
})();
window.PageDataCache = window.PageDataCache || (() => {
  const prefix = "thub:page-data:v1:";
  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;

  function get(key) {
    try {
      const raw = localStorage.getItem(prefix + key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!entry || Date.now() - entry.savedAt > maxAgeMs) {
        localStorage.removeItem(prefix + key);
        return null;
      }
      return entry.data;
    } catch {
      return null;
    }
  }

  function set(key, data) {
    try {
      localStorage.setItem(prefix + key, JSON.stringify({ savedAt: Date.now(), data }));
    } catch {
      // Cached page data is optional; the live database request remains available.
    }
  }

  function remove(key) {
    try { localStorage.removeItem(prefix + key); } catch { /* Storage may be disabled. */ }
  }

  function clear() {
    try {
      Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .forEach((key) => localStorage.removeItem(key));
    } catch { /* Storage may be disabled. */ }
  }

  return { get, set, remove, clear };
})();

window.bindPageRefreshButton = function (buttonId, refreshPage) {
  const button = document.getElementById(buttonId);
  if (!button || typeof refreshPage !== "function" || button.dataset.refreshBound) return;
  button.dataset.refreshBound = "true";

  const icon = button.querySelector("i");
  const label = button.getAttribute("aria-label") || "Refresh page";
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.setAttribute("aria-label", "Refreshing page");
    icon?.classList.add("fa-spin");
    try {
      await window.invalidateSupabaseReadCache?.();
      await refreshPage();
    } catch (error) {
      console.error("Could not refresh page data:", error);
      if (typeof window.showToast === "function") {
        window.showToast("Could not refresh this page. Please try again.", "error");
      }
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.setAttribute("aria-label", label);
      icon?.classList.remove("fa-spin");
    }
  });
};

if (window.supabaseClient?.auth?.onAuthStateChange) {
  window.supabaseClient.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") window.PageDataCache.clear();
  });
}

(function installCspSafeUiHandlers() {
  if (typeof document === "undefined" || window.__cspSafeUiHandlersBound) return;
  window.__cspSafeUiHandlersBound = true;

  const bindPersistent = (target, type, listener, options) => {
    if (typeof window.addPersistentListener === "function") {
      return window.addPersistentListener(target, type, listener, options);
    }
    return target.addEventListener(type, listener, options);
  };

  function navigateSafely(targetPath) {
    const trimmed = typeof targetPath === "string" ? targetPath.trim() : "";
    if (
      !trimmed ||
      trimmed.startsWith("//") ||
      !/^[a-z0-9._/-]+\.html(?:\?[a-z0-9._=&%/-]+)?(?:#[a-z0-9._/-]+)?$/i.test(trimmed)
    ) {
      return;
    }
    window.location.href = trimmed;
  }

  bindPersistent(document, "click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const guideLink = target.closest(".sidebar-guide-link");
    if (guideLink && typeof guideLink.getAttribute === "function") {
      const pageSlug = (window.location?.pathname || "")
        .split("/")
        .pop()
        .replace(/\.html$/i, "")
        .toLowerCase();
      guideLink.href =
        pageSlug && pageSlug !== "user-guide"
          ? `/html/user-guide.html?page=${encodeURIComponent(pageSlug)}`
          : "/html/user-guide.html";
      return;
    }

    const navTrigger = target.closest("[data-nav], [data-nav-fallback]");
    if (navTrigger) {
      const explicitTarget = navTrigger.dataset.nav;
      if (explicitTarget) {
        navigateSafely(explicitTarget);
        return;
      }
      const referrerMatch = navTrigger.dataset.navReferrer || "";
      const fallback = navTrigger.dataset.navFallback || "";
      const dest =
        referrerMatch && document.referrer.includes(referrerMatch)
          ? referrerMatch
          : fallback;
      navigateSafely(dest);
      return;
    }

    if (target.closest("[data-print-page]")) {
      window.print();
      return;
    }

    const passwordBtn = target.closest("[data-toggle-password]");
    if (passwordBtn) {
      const inputId = passwordBtn.dataset.togglePassword;
      const input = inputId ? document.getElementById(inputId) : null;
      if (!input) return;
      const wasVisible = input.type === "text";
      input.type = wasVisible ? "password" : "text";
      if (passwordBtn.hasAttribute("aria-pressed")) {
        passwordBtn.setAttribute("aria-pressed", String(!wasVisible));
        passwordBtn.setAttribute(
          "aria-label",
          wasVisible ? "Show password" : "Hide password",
        );
      }
    }
  });

  bindPersistent(document, "input", (event) => {
    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      target.hasAttribute("data-no-negative") &&
      target.value.startsWith("-")
    ) {
      target.value = "";
    }
  });

  bindPersistent(
    document,
    "error",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;

      if (target.hasAttribute("data-hide-show-next")) {
        target.hidden = true;
        if (target.nextElementSibling) {
          target.nextElementSibling.hidden = false;
        }
        return;
      }

      if (target.hasAttribute("data-fallback-avatar")) {
        target.removeAttribute("data-fallback-avatar");
        if (window.DEFAULT_PROFILE_AVATAR) {
          target.src = window.DEFAULT_PROFILE_AVATAR;
        }
        return;
      }

      const fallbackSrc = target.dataset.fallbackSrc;
      if (fallbackSrc) {
        target.removeAttribute("data-fallback-src");
        target.src = fallbackSrc;
      }
    },
    true,
  );
})();

(() => {
  const DEFAULT_PLATFORM_CONFIG = Object.freeze({
    platform_name: "T-HUB Platform",
    support_email: "",
    support_phone: "",
    billing_email: "",
    support_hours: "",
    default_school_plan: "trial",
    default_trial_days: 30,
    renewal_warning_days: 14,
    grace_period_days: 3,
    auto_deactivate_expired_schools: true,
    feedback_submissions_enabled: true,
    default_max_upload_mb: 10,
    legal_notice_version: "2026.1",
    platform_banner_enabled: false,
    platform_banner_tone: "info",
    platform_banner_title: "",
    platform_banner_message: "",
  });

  let cachedConfig = null;
  let pendingConfigPromise = null;

  function clampInt(value, fallback, min, max) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function normalizePlatformConfig(raw) {
    const row =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const toneRaw = String(row.platform_banner_tone || "").trim().toLowerCase();
    const tone = ["info", "warning", "critical"].includes(toneRaw) ? toneRaw : "info";
    return {
      platform_name:
        String(row.platform_name || "").trim() || DEFAULT_PLATFORM_CONFIG.platform_name,
      support_email: String(row.support_email || "").trim(),
      support_phone: String(row.support_phone || "").trim(),
      billing_email: String(row.billing_email || "").trim(),
      support_hours: String(row.support_hours || "").trim(),
      default_school_plan:
        String(row.default_school_plan || "").trim().toLowerCase() ||
        DEFAULT_PLATFORM_CONFIG.default_school_plan,
      default_trial_days: clampInt(
        row.default_trial_days,
        DEFAULT_PLATFORM_CONFIG.default_trial_days,
        1,
        365,
      ),
      renewal_warning_days: clampInt(
        row.renewal_warning_days,
        DEFAULT_PLATFORM_CONFIG.renewal_warning_days,
        1,
        90,
      ),
      grace_period_days: clampInt(
        row.grace_period_days,
        DEFAULT_PLATFORM_CONFIG.grace_period_days,
        0,
        60,
      ),
      auto_deactivate_expired_schools:
        row.auto_deactivate_expired_schools === undefined
          ? DEFAULT_PLATFORM_CONFIG.auto_deactivate_expired_schools
          : Boolean(row.auto_deactivate_expired_schools),
      feedback_submissions_enabled:
        row.feedback_submissions_enabled === undefined
          ? DEFAULT_PLATFORM_CONFIG.feedback_submissions_enabled
          : Boolean(row.feedback_submissions_enabled),
      default_max_upload_mb: clampInt(
        row.default_max_upload_mb,
        DEFAULT_PLATFORM_CONFIG.default_max_upload_mb,
        1,
        50,
      ),
      legal_notice_version:
        String(row.legal_notice_version || "").trim() ||
        DEFAULT_PLATFORM_CONFIG.legal_notice_version,
      platform_banner_enabled: Boolean(row.platform_banner_enabled),
      platform_banner_tone: tone,
      platform_banner_title: String(row.platform_banner_title || "").trim(),
      platform_banner_message: String(row.platform_banner_message || "").trim(),
    };
  }

  function isConfigObject(candidate) {
    return Boolean(
      candidate &&
        typeof candidate === "object" &&
        !Array.isArray(candidate) &&
        ("platform_name" in candidate ||
          "support_email" in candidate ||
          "renewal_warning_days" in candidate ||
          "grace_period_days" in candidate ||
          "feedback_submissions_enabled" in candidate ||
          "default_max_upload_mb" in candidate ||
          "platform_banner_enabled" in candidate),
    );
  }

  const PLATFORM_NAME_CACHE_KEY = "thub:platform-name-cache:v1";

  function deriveShortPlatformName(platformName) {
    const full =
      String(platformName || "").trim() || DEFAULT_PLATFORM_CONFIG.platform_name;
    return full.replace(/\s+Platform$/i, "").trim() || full;
  }

  function readCachedPlatformName() {
    try {
      return String(window.localStorage?.getItem(PLATFORM_NAME_CACHE_KEY) || "").trim();
    } catch {
      return "";
    }
  }

  function writeCachedPlatformName(platformName) {
    const normalized = String(platformName || "").trim();
    if (!normalized) return;
    try {
      window.localStorage?.setItem(PLATFORM_NAME_CACHE_KEY, normalized);
    } catch {
      // Ignore storage quota or private-mode restrictions.
    }
  }

  function formatPlatformDocumentTitle(currentTitle, platformName, existingTemplate = "") {
    const fullBrand =
      String(platformName || "").trim() || DEFAULT_PLATFORM_CONFIG.platform_name;
    let template = String(existingTemplate || "");
    if (!template) {
      const rawTitle = String(currentTitle || "").trim();
      if (!rawTitle) {
        return { title: fullBrand, template: "{{PLATFORM_NAME}}" };
      }
      template = rawTitle.replace(
        /\bT-HUB\s+High School Management System\b|\bT-HUB\s+HSMS\b|\bT-HUB\s+Platform\b|\bHigh School Management System\b|\bHSMS\b|\bT-HUB\b/g,
        "{{PLATFORM_NAME}}",
      );
    }
    return {
      title: template.replace(/\{\{PLATFORM_NAME\}\}/g, fullBrand),
      template,
    };
  }

  window.getPlatformBrandName = function getPlatformBrandName({ short = false } = {}) {
    const full =
      String(cachedConfig?.platform_name || "").trim() ||
      readCachedPlatformName() ||
      DEFAULT_PLATFORM_CONFIG.platform_name;
    return short ? deriveShortPlatformName(full) : full;
  };

  window.applyPlatformBrandingToDocument = function applyPlatformBrandingToDocument(
    cfg = null,
  ) {
    if (typeof document === "undefined") return;
    const fullBrand =
      String(cfg?.platform_name || "").trim() ||
      window.getPlatformBrandName({ short: false });
    const shortBrand = deriveShortPlatformName(fullBrand);

    document.querySelectorAll?.("[data-platform-name]")?.forEach((el) => {
      el.textContent = fullBrand;
    });
    document.querySelectorAll?.("[data-platform-short-name]")?.forEach((el) => {
      el.textContent = shortBrand;
    });

    const appleTitleMeta = document.querySelector?.('meta[name="apple-mobile-web-app-title"]');
    if (appleTitleMeta?.setAttribute) {
      appleTitleMeta.setAttribute("content", shortBrand);
    }

    if (typeof document.title === "string") {
      const existingTemplate =
        document.documentElement?.dataset?.platformTitleTemplate || "";
      const formatted = formatPlatformDocumentTitle(
        document.title,
        fullBrand,
        existingTemplate,
      );
      if (document.documentElement?.dataset && !existingTemplate) {
        document.documentElement.dataset.platformTitleTemplate = formatted.template;
      }
      if (formatted.title && document.title !== formatted.title) {
        document.title = formatted.title;
      }
    }
  };

  window.getPlatformRuntimeConfig = async function getPlatformRuntimeConfig({
    forceRefresh = false,
  } = {}) {
    if (!forceRefresh && cachedConfig) return cachedConfig;
    if (!forceRefresh && pendingConfigPromise) return pendingConfigPromise;

    const load = async () => {
      const client = window.supabaseClient;
      if (!client) return normalizePlatformConfig(null);

      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("get_platform_runtime_config");
          if (!error && isConfigObject(data)) {
            cachedConfig = normalizePlatformConfig(data);
            writeCachedPlatformName(cachedConfig.platform_name);
            return cachedConfig;
          }
        }
      } catch (_err) {
        // Fallback below when RPC is absent.
      }

      try {
        if (typeof client.from === "function") {
          const { data, error } = await client
            .from("cp_platform_settings")
            .select("*")
            .eq("id", "global")
            .maybeSingle();
          if (!error && isConfigObject(data)) {
            cachedConfig = normalizePlatformConfig(data);
            writeCachedPlatformName(cachedConfig.platform_name);
            return cachedConfig;
          }
        }
      } catch (_err) {
        // Safe offline/mock default.
      }

      return normalizePlatformConfig(cachedConfig);
    };

    try {
      pendingConfigPromise = load();
      return await pendingConfigPromise;
    } finally {
      pendingConfigPromise = null;
    }
  };

  const BANNER_HOST_SELECTORS = Object.freeze([
    ".main-content",
    ".dashboard-main-content",
    '[class*="-main-content"]',
    ".fb-main",
    ".ma-main",
    ".pm-shell",
    ".pi-shell",
    ".mt-shell",
    ".sub-shell",
    ".sub-main",
    ".ug-shell",
    ".og-shell",
    ".report-cards-page",
    ".lg-sheet",
    ".guide-sheet",
    ".my-profiles-page",
    ".settings-page",
  ]);

  function isUsableBannerHost(node) {
    if (!node) return false;
    if (node.id === "timetableCardsGrid" || node.id === "guideContent") return false;
    if (node.hidden === true || node.hasAttribute?.("hidden")) return false;
    return true;
  }

  function resolveBannerHost(doc = typeof document !== "undefined" ? document : null) {
    if (!doc || typeof doc.querySelector !== "function") return null;

    for (const selector of BANNER_HOST_SELECTORS) {
      const candidate = doc.querySelector(selector);
      if (isUsableBannerHost(candidate)) return candidate;
    }

    const mainEl = doc.querySelector("main");
    if (isUsableBannerHost(mainEl)) return mainEl;

    return doc.body || null;
  }

  window.resolvePlatformBannerHost = resolveBannerHost;

  function renderBannerNode(cfg, { toneOverride, titleOverride, messageOverride, id }) {
    const existing = document.getElementById(id);
    if (existing) existing.remove();

    const tone = toneOverride || cfg.platform_banner_tone || "info";
    const title = titleOverride ?? cfg.platform_banner_title;
    const message = messageOverride ?? cfg.platform_banner_message;
    if (!title && !message) return;

    const dismissKey = `thub_banner_dismissed_${id}_${tone}_${title}_${message}`;
    try {
      if (id === "thubGlobalBanner" && window.sessionStorage?.getItem(dismissKey) === "1") {
        return;
      }
    } catch (_err) {
      // Ignore storage access failures.
    }

    const host = resolveBannerHost(document);
    if (!host || typeof document.createElement !== "function") return;

    const banner = document.createElement("div");
    banner.id = id;
    banner.className = `thub-runtime-banner thub-runtime-banner--${tone}`;
    banner.setAttribute("role", tone === "critical" ? "alert" : "status");

    const main = document.createElement("div");
    main.className = "thub-runtime-banner-main";

    const icon = document.createElement("i");
    const iconMap = {
      info: "fa-solid fa-bullhorn",
      warning: "fa-solid fa-triangle-exclamation",
      critical: "fa-solid fa-circle-exclamation",
    };
    icon.className = `${iconMap[tone] || iconMap.info} thub-runtime-banner-icon`;
    icon.setAttribute("aria-hidden", "true");
    main.appendChild(icon);

    const copy = document.createElement("div");
    copy.className = "thub-runtime-banner-copy";
    if (title) {
      const strong = document.createElement("strong");
      strong.textContent = title;
      copy.appendChild(strong);
    }
    if (message) {
      const bodySpan = document.createElement("span");
      bodySpan.textContent = message;
      copy.appendChild(bodySpan);
    }
    main.appendChild(copy);
    banner.appendChild(main);

    if (id === "thubGlobalBanner") {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "thub-runtime-banner-close";
      closeBtn.setAttribute("aria-label", "Dismiss announcement");
      const closeIcon = document.createElement("i");
      closeIcon.className = "fa-solid fa-xmark";
      closeIcon.setAttribute("aria-hidden", "true");
      closeBtn.appendChild(closeIcon);
      closeBtn.addEventListener("click", () => {
        try {
          window.sessionStorage?.setItem(dismissKey, "1");
        } catch (_err) {
          // Ignore storage access failures.
        }
        banner.remove();
      });
      banner.appendChild(closeBtn);
    }

    if (typeof host.prepend === "function") {
      host.prepend(banner);
    } else if (typeof host.appendChild === "function") {
      host.appendChild(banner);
    }
  }

  window.refreshPlatformRuntimeUi = async function refreshPlatformRuntimeUi(options = {}) {
    const cfg = await window.getPlatformRuntimeConfig(options);
    if (typeof document === "undefined") return cfg;

    window.applyPlatformBrandingToDocument?.(cfg);

    if (cfg.platform_banner_enabled && (cfg.platform_banner_title || cfg.platform_banner_message)) {
      renderBannerNode(cfg, { id: "thubGlobalBanner" });
    } else {
      document.getElementById?.("thubGlobalBanner")?.remove();
    }

    return cfg;
  };

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("DOMContentLoaded", () => {
      window.applyPlatformBrandingToDocument?.();
      void window.refreshPlatformRuntimeUi?.();
    });
  }
})();
