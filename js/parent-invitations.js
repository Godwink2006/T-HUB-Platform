let parentInviteStudents = [];
let parentInviteLinks = [];
let offlineParentContacts = [];
let parentInviteContext = { userId: null, schoolId: null, role: "" };
let parentInvitationsCacheKey = null;
let parentInvitationsChannel = null;
let parentInvitationsRefreshTimer = null;
const PARENT_LINKS_PAGE_SIZE = 30;
let parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
let offlineParentsVisibleCount = PARENT_LINKS_PAGE_SIZE;
let activeParentDirectoryView = "all";
let activeRelationshipFilter = "";

const DEFAULT_PARENT_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='44' height='44'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", initializeParentInvitations);
}

function formatParentRoleLabel(role) {
  const normalized = String(role || "").trim().toLowerCase();
  if (normalized === "admin") return "Administrator";
  if (normalized === "accountant") return "Accountant";
  return "Staff";
}

function summarizeParentInvitationCoverage(students = [], links = [], contacts = []) {
  const studentList = Array.isArray(students) ? students : [];
  const linkList = Array.isArray(links) ? links : [];
  const contactList = Array.isArray(contacts) ? contacts : [];

  const validStudentIds = new Set();
  const studentIdByCode = new Map();
  const nameMatches = new Map();

  for (const student of studentList) {
    const id = String(student?.id || "").trim();
    if (!id) continue;
    validStudentIds.add(id);

    const code = String(student?.student_id || "").trim().toLowerCase();
    if (code && !studentIdByCode.has(code)) {
      studentIdByCode.set(code, id);
    }

    const fullName = String(student?.profiles?.full_name || "").trim().toLowerCase();
    if (fullName) {
      if (!nameMatches.has(fullName)) nameMatches.set(fullName, []);
      nameMatches.get(fullName).push(id);
    }
  }

  const studentIdByUniqueName = new Map();
  for (const [name, ids] of nameMatches.entries()) {
    if (ids.length === 1) {
      studentIdByUniqueName.set(name, ids[0]);
    }
  }

  const resolveCoveredStudentKey = (item) => {
    const directId = String(item?.student_id || "").trim();
    if (directId && (validStudentIds.size === 0 || validStudentIds.has(directId))) {
      return directId;
    }

    const codeKey = String(item?.student_code || "").trim().toLowerCase();
    if (codeKey) {
      if (studentIdByCode.has(codeKey)) return studentIdByCode.get(codeKey);
      if (validStudentIds.size === 0) return `code:${codeKey}`;
    }

    const nameKey = String(item?.student_name || "").trim().toLowerCase();
    if (nameKey && studentIdByUniqueName.has(nameKey)) {
      return studentIdByUniqueName.get(nameKey);
    }
    return "";
  };

  const coveredStudentIds = new Set();
  const uniqueParents = new Set();

  for (const link of linkList) {
    const email = String(link?.parent_email || "").trim().toLowerCase();
    const userId = String(link?.parent_user_id || "").trim();
    const name = String(link?.parent_name || "").trim().toLowerCase();
    const parentKey = email || userId || name;
    if (parentKey) uniqueParents.add(parentKey);

    const resolvedKey = resolveCoveredStudentKey(link);
    if (resolvedKey) coveredStudentIds.add(resolvedKey);
  }

  for (const contact of contactList) {
    const resolvedKey = resolveCoveredStudentKey(contact);
    if (resolvedKey) coveredStudentIds.add(resolvedKey);
  }

  const totalStudents = studentList.length;
  const coveredStudentsCount = coveredStudentIds.size;
  const missingStudentsCount = Math.max(0, totalStudents - coveredStudentsCount);
  const coveragePercent =
    totalStudents > 0
      ? Math.min(100, Math.round((coveredStudentsCount / totalStudents) * 100))
      : 0;

  return {
    totalStudents,
    linkedCount: linkList.length,
    uniqueLinkedParents: uniqueParents.size,
    offlineCount: contactList.length,
    coveredStudentsCount,
    missingStudentsCount,
    coveragePercent,
    coveredStudentIds,
  };
}

function filterParentInviteStudents(students = [], query = "", options = {}) {
  const list = Array.isArray(students) ? students : [];
  const normalizedQuery = String(query || "")
    .trim()
    .toLocaleLowerCase();
  const uncoveredOnly = Boolean(options?.uncoveredOnly);
  const coveredIds = options?.coveredStudentIds;

  return list.filter((student) => {
    if (uncoveredOnly && coveredIds?.has?.(String(student?.id || "").trim())) {
      return false;
    }
    if (!normalizedQuery) return true;
    const searchableText =
      `${student.profiles?.full_name || ""} ${student.student_id || ""}`.toLocaleLowerCase();
    return searchableText.includes(normalizedQuery);
  });
}

function matchesParentLinkSearch(link, query, relationship = "") {
  const normalizedRel = String(relationship || "").trim().toLowerCase();
  if (
    normalizedRel &&
    String(link?.relationship || "Parent").trim().toLowerCase() !== normalizedRel
  ) {
    return false;
  }

  const normalizedQuery = String(query || "")
    .trim()
    .toLocaleLowerCase();
  if (!normalizedQuery) return true;

  const searchableText = [
    link?.parent_name,
    link?.parent_email,
    link?.parent_phone,
    link?.student_name,
    link?.student_code,
    link?.relationship,
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
  return searchableText.includes(normalizedQuery);
}

function matchesOfflineContactSearch(contact, studentById, query = "", relationship = "") {
  const normalizedRel = String(relationship || "").trim().toLowerCase();
  if (
    normalizedRel &&
    String(contact?.relationship || "Parent").trim().toLowerCase() !== normalizedRel
  ) {
    return false;
  }

  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (!normalizedQuery) return true;

  const student = studentById?.get?.(contact?.student_id);
  const searchable = [
    contact?.full_name,
    contact?.phone,
    contact?.relationship,
    contact?.address,
    contact?.notes,
    student?.profiles?.full_name,
    student?.student_id,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return searchable.includes(normalizedQuery);
}

async function resolveParentInvitationsAuth(forceRefresh = false) {
  const client = window.supabaseClient;
  if (typeof window.getAuthContext === "function") {
    const ctx = await window.getAuthContext(forceRefresh);
    if (ctx?.user && ctx?.profile) return ctx;
  }

  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (authError || !user) return null;

  const { data: profile, error: profileError } = await client
    .from("profiles")
    .select("role, status, school_id")
    .eq("id", user.id)
    .single();
  if (profileError) throw profileError;

  return { user, profile: profile || null };
}

function updateParentInvitationOverviewUI() {
  const summary = summarizeParentInvitationCoverage(
    parentInviteStudents,
    parentInviteLinks,
    offlineParentContacts,
  );

  const roleChip = document.getElementById("piRoleChip");
  if (roleChip && parentInviteContext.role) {
    roleChip.textContent = formatParentRoleLabel(parentInviteContext.role);
    roleChip.hidden = false;
  }

  const totalChip = document.getElementById("piTotalFamiliesChip");
  if (totalChip) {
    totalChip.hidden = summary.totalStudents === 0 && summary.coveredStudentsCount === 0;
    totalChip.textContent = `${summary.coveredStudentsCount} ${summary.coveredStudentsCount === 1 ? "student" : "students"} covered`;
  }

  const kpiLinked = document.getElementById("piKpiLinked");
  const kpiLinkedSub = document.getElementById("piKpiLinkedSub");
  const kpiOffline = document.getElementById("piKpiOffline");
  const kpiOfflineSub = document.getElementById("piKpiOfflineSub");
  const kpiCovered = document.getElementById("piKpiCovered");
  const kpiCoveredSub = document.getElementById("piKpiCoveredSub");
  const kpiMissingCard = document.getElementById("piKpiMissingCard");
  const kpiMissing = document.getElementById("piKpiMissing");
  const kpiMissingSub = document.getElementById("piKpiMissingSub");
  const coveragePill = document.getElementById("piCoveragePill");

  if (kpiLinked) kpiLinked.textContent = summary.linkedCount.toLocaleString();
  if (kpiLinkedSub) {
    kpiLinkedSub.textContent = `${summary.uniqueLinkedParents.toLocaleString()} unique guardian ${summary.uniqueLinkedParents === 1 ? "account" : "accounts"}`;
  }

  if (kpiOffline) kpiOffline.textContent = summary.offlineCount.toLocaleString();
  if (kpiOfflineSub) {
    kpiOfflineSub.textContent =
      summary.offlineCount === 0
        ? "No offline contacts yet"
        : `${summary.offlineCount.toLocaleString()} saved offline ${summary.offlineCount === 1 ? "record" : "records"}`;
  }

  if (kpiCovered) kpiCovered.textContent = `${summary.coveragePercent}%`;
  if (kpiCoveredSub) {
    kpiCoveredSub.textContent = summary.totalStudents
      ? `${summary.coveredStudentsCount.toLocaleString()} of ${summary.totalStudents.toLocaleString()} students have contact`
      : "No active students loaded";
  }

  if (kpiMissingCard) {
    kpiMissingCard.classList.toggle(
      "is-complete",
      summary.totalStudents > 0 && summary.missingStudentsCount === 0,
    );
  }
  if (kpiMissing) kpiMissing.textContent = summary.missingStudentsCount.toLocaleString();
  if (kpiMissingSub) {
    kpiMissingSub.textContent =
      summary.totalStudents > 0 && summary.missingStudentsCount === 0
        ? "All students have a parent contact"
        : "Missing portal link and offline phone";
  }

  if (coveragePill) {
    coveragePill.hidden = summary.missingStudentsCount === 0;
    coveragePill.textContent = `${summary.missingStudentsCount.toLocaleString()} missing contact`;
  }
}

function updateParentDirectoryVisibility() {
  const columns = document.getElementById("piDirectoryColumns");
  const linkedSection = document.getElementById("piLinkedSection");
  const offlineSection = document.getElementById("piOfflineSection");

  if (linkedSection) {
    linkedSection.hidden = activeParentDirectoryView === "offline";
  }
  if (offlineSection) {
    offlineSection.hidden = activeParentDirectoryView === "linked";
  }
  if (columns) {
    columns.classList.toggle("is-single", activeParentDirectoryView !== "all");
  }
}

function refreshStudentPickers() {
  const portalSelect = document.getElementById("parentStudentSelect");
  const portalSearch = document.getElementById("parentStudentSearch");
  const portalUncovered = document.getElementById("inviteUncoveredOnly");
  const portalBadge = document.getElementById("parentStudentCountBadge");
  if (portalSelect) {
    renderParentInviteStudentOptions(
      portalSelect,
      portalSearch?.value || "",
      Boolean(portalUncovered?.checked),
      portalBadge,
    );
  }

  const offlineSelect = document.getElementById("offlineParentStudentSelect");
  const offlineSearch = document.getElementById("offlineParentStudentSearch");
  const offlineUncovered = document.getElementById("offlineUncoveredOnly");
  const offlineBadge = document.getElementById("offlineStudentCountBadge");
  if (offlineSelect) {
    renderParentInviteStudentOptions(
      offlineSelect,
      offlineSearch?.value || "",
      Boolean(offlineUncovered?.checked),
      offlineBadge,
    );
  }
}

async function initializeParentInvitations() {
  setupParentUnlinkDialog();
  setupParentActionDialogs();

  const client = window.supabaseClient;
  const form = document.getElementById("parentInviteForm");
  const select = document.getElementById("parentStudentSelect");
  const search = document.getElementById("parentStudentSearch");
  if (!client || !form || !select || !search) return;

  try {
    const authCtx = await resolveParentInvitationsAuth(false);
    if (!authCtx?.user) {
      window.location.replace("/index.html");
      return;
    }

    const profile = authCtx.profile || {};
    if (
      !(
        ["admin", "accountant"].includes(String(profile.role || "").toLowerCase()) &&
        String(profile.status || "").toLowerCase() === "active"
      )
    ) {
      const accessMsg = "Only active administrators and accountants can invite parents.";
      const alertBanner = document.getElementById("parentAccessAlert");
      if (alertBanner) {
        alertBanner.textContent = accessMsg;
        alertBanner.hidden = false;
      }
      const msgEl = document.getElementById("parentInviteMessage");
      if (msgEl) msgEl.textContent = accessMsg;
      form.hidden = true;
      document.querySelector(".parent-invite-actions")?.setAttribute("hidden", "");
      return;
    }

    parentInviteContext = {
      userId: authCtx.user.id,
      schoolId: profile.school_id,
      role: String(profile.role || "").toLowerCase(),
    };
    parentInvitationsCacheKey = `parent-invitations:${authCtx.user.id}:${profile.school_id}`;
    const cached = window.PageDataCache?.get(parentInvitationsCacheKey);
    const hasCachedPage = Boolean(cached && typeof cached === "object");
    if (hasCachedPage) {
      parentInviteStudents = cached.students || [];
      parentInviteLinks = cached.links || [];
      offlineParentContacts = cached.contacts || [];
      refreshStudentPickers();
      renderParentLinks(document.getElementById("parentLinkSearch")?.value || "");
      renderOfflineParentContacts(document.getElementById("offlineParentSearch")?.value || "");
      updateParentInvitationOverviewUI();
    }

    const offlineSearch = document.getElementById("offlineParentStudentSearch");
    const inviteUncovered = document.getElementById("inviteUncoveredOnly");
    const offlineUncovered = document.getElementById("offlineUncoveredOnly");

    [search, offlineSearch].forEach((input) => {
      input?.addEventListener("input", refreshStudentPickers);
    });
    [inviteUncovered, offlineUncovered].forEach((checkbox) => {
      checkbox?.addEventListener("change", refreshStudentPickers);
    });

    document
      .getElementById("parentLinkSearch")
      ?.addEventListener("input", (event) => {
        parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
        renderParentLinks(event.currentTarget.value);
      });
    document
      .getElementById("nextParentLinksPage")
      ?.addEventListener("click", () => {
        parentLinksVisibleCount += PARENT_LINKS_PAGE_SIZE;
        const linkSearch = document.getElementById("parentLinkSearch");
        renderParentLinks(linkSearch?.value || "");
      });
    document
      .getElementById("offlineParentSearch")
      ?.addEventListener("input", (event) => {
        offlineParentsVisibleCount = PARENT_LINKS_PAGE_SIZE;
        renderOfflineParentContacts(event.currentTarget.value);
      });
    document
      .getElementById("nextOfflineParentsPage")
      ?.addEventListener("click", () => {
        offlineParentsVisibleCount += PARENT_LINKS_PAGE_SIZE;
        const offlineSearchInput = document.getElementById("offlineParentSearch");
        renderOfflineParentContacts(offlineSearchInput?.value || "");
      });

    document.querySelectorAll("[data-pi-view]").forEach((tab) => {
      tab.addEventListener("click", () => {
        activeParentDirectoryView = tab.dataset.piView || "all";
        document.querySelectorAll("[data-pi-view]").forEach((btn) => {
          const isActive = btn === tab;
          btn.classList.toggle("is-active", isActive);
          btn.setAttribute("aria-selected", String(isActive));
        });
        updateParentDirectoryVisibility();
      });
    });

    document
      .getElementById("piRelationshipFilter")
      ?.addEventListener("change", (event) => {
        activeRelationshipFilter = event.currentTarget.value || "";
        parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
        offlineParentsVisibleCount = PARENT_LINKS_PAGE_SIZE;
        renderParentLinks(document.getElementById("parentLinkSearch")?.value || "");
        renderOfflineParentContacts(document.getElementById("offlineParentSearch")?.value || "");
      });

    document
      .getElementById("offlineParentForm")
      ?.addEventListener("submit", saveOfflineParentContact);
    window.bindPageRefreshButton?.("refreshParentInvitationsBtn", async () => {
      await refreshParentInvitationData();
    });

    updateParentDirectoryVisibility();
    subscribeToParentInvitationChanges(profile.school_id);
    await Promise.all([
      loadParentInviteStudents({ silent: hasCachedPage }),
      loadParentLinks({ silent: hasCachedPage }),
      loadOfflineParentContacts({ silent: hasCachedPage }),
    ]);
    updateParentInvitationOverviewUI();
  } catch (error) {
    console.error("Could not initialize parent invitations:", error);
    const alertBanner = document.getElementById("parentAccessAlert");
    if (alertBanner) {
      alertBanner.textContent =
        "Could not load students. Refresh the page or contact an administrator.";
      alertBanner.hidden = false;
    }
    showParentInviteMessage(
      "Could not load students. Refresh the page or contact an administrator.",
      true,
    );
    return;
  }

  form.addEventListener("submit", sendParentInvitation);
}

function setupParentActionDialogs() {
  document.querySelectorAll("[data-open-parent-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const dialog = document.getElementById(button.dataset.openParentAction);
      if (dialog && !dialog.open) {
        refreshStudentPickers();
        dialog.showModal();
      }
    });
  });

  document.querySelectorAll(".parent-action-dialog").forEach((dialog) => {
    dialog.querySelectorAll("[data-close-parent-action]").forEach((button) => {
      button.addEventListener("click", () => dialog.close());
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  });
}

function cacheParentInvitationData() {
  if (!parentInvitationsCacheKey) return;
  window.PageDataCache?.set(parentInvitationsCacheKey, {
    students: parentInviteStudents,
    links: parentInviteLinks,
    contacts: offlineParentContacts,
  });
}

async function loadParentInviteStudents({ silent = false } = {}) {
  const client = window.supabaseClient;
  const select = document.getElementById("parentStudentSelect");
  if (!client || !select || !parentInviteContext.schoolId) return;
  try {
    const { data, error } = await client
      .from("students")
      .select("id, student_id, profiles(full_name, photo_url)")
      .eq("school_id", parentInviteContext.schoolId);
    if (error) throw error;
    parentInviteStudents = [...(data || [])].sort((a, b) =>
      String(a.profiles?.full_name || "").localeCompare(
        String(b.profiles?.full_name || ""),
        undefined,
        { sensitivity: "base" },
      ),
    );
    refreshStudentPickers();
    updateParentInvitationOverviewUI();
    cacheParentInvitationData();
  } catch (error) {
    console.error("Could not refresh invite-parent students:", error);
    if (!silent || !parentInviteStudents.length) {
      showParentInviteMessage(
        "Could not load students. Refresh the page or contact an administrator.",
        true,
      );
    }
  }
}

async function refreshParentInvitationData() {
  window.PageDataCache?.remove(parentInvitationsCacheKey);
  await Promise.all([
    loadParentInviteStudents({ silent: true }),
    loadParentLinks({ silent: true }),
    loadOfflineParentContacts({ silent: true }),
  ]);
  updateParentInvitationOverviewUI();
}

function subscribeToParentInvitationChanges(schoolId) {
  const client = window.supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function" || parentInvitationsChannel) return;
  const refresh = () => {
    clearTimeout(parentInvitationsRefreshTimer);
    parentInvitationsRefreshTimer = setTimeout(async () => {
      window.PageDataCache?.remove(parentInvitationsCacheKey);
      await window.invalidateSupabaseReadCache?.();
      await refreshParentInvitationData();
    }, 180);
  };
  parentInvitationsChannel = client
    .channel(`parent-invitations:${schoolId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "parent_student_links",
        filter: `school_id=eq.${schoolId}`,
      },
      refresh,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "parent_contacts",
        filter: `school_id=eq.${schoolId}`,
      },
      refresh,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "students",
        filter: `school_id=eq.${schoolId}`,
      },
      refresh,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "profiles",
        filter: `school_id=eq.${schoolId}`,
      },
      refresh,
    )
    .subscribe();
  const cleanup = () => {
    clearTimeout(parentInvitationsRefreshTimer);
    if (!parentInvitationsChannel) return;
    void client.removeChannel(parentInvitationsChannel);
    parentInvitationsChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function setupParentUnlinkDialog() {
  const dialog = document.getElementById("parentUnlinkDialog");
  if (!dialog) return;

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close("cancel");
  });
}

async function loadParentLinks({ silent = false } = {}) {
  const list = document.getElementById("parentLinksList");
  if (!list) return;
  list.setAttribute("aria-busy", "true");
  try {
    const { data, error } = await window.supabaseClient.functions.invoke(
      "manage-parent-links",
      {
        body: { action: "list" },
      },
    );
    if (error) {
      let detailedMsg = error.message;
      try {
        const errContext = await error.context?.json();
        if (errContext?.message) detailedMsg = errContext.message;
      } catch (_) {}
      throw new Error(detailedMsg);
    }
    if (!data?.success) {
      throw new Error(data?.message || "Could not load parent links.");
    }

    parentInviteLinks = data.links || [];
    cacheParentInvitationData();
    parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
    const search = document.getElementById("parentLinkSearch");
    if (search) search.hidden = parentInviteLinks.length === 0;
    renderParentLinks(search?.value || "");
    refreshStudentPickers();
    updateParentInvitationOverviewUI();
  } catch (error) {
    console.error("Could not load parent links:", error);
    if (!silent || !parentInviteLinks.length) {
      const message = document.createElement("p");
      message.className = "parent-state is-error";
      message.textContent = `Error: ${error.message}`;
      list.replaceChildren(message);
    } else if (typeof window.showToast === "function") {
      window.showToast(
        "Parent links could not be refreshed. Showing the saved list.",
        "error",
      );
    }
  } finally {
    list.setAttribute("aria-busy", "false");
  }
}

function renderParentLinks(query = "") {
  const list = document.getElementById("parentLinksList");
  const nextButton = document.getElementById("nextParentLinksPage");
  const countBadge = document.getElementById("piLinkedCountBadge");
  if (!list) return;

  if (!parentInviteLinks.length) {
    if (countBadge) countBadge.textContent = "0";
    if (nextButton) nextButton.hidden = true;
    list.innerHTML =
      '<p class="parent-state">No active parent links for this school.</p>';
    return;
  }

  const links = parentInviteLinks.filter((link) =>
    matchesParentLinkSearch(link, query, activeRelationshipFilter),
  );

  if (countBadge) {
    countBadge.textContent =
      links.length === parentInviteLinks.length
        ? String(links.length)
        : `${links.length} / ${parentInviteLinks.length}`;
  }

  if (!links.length) {
    if (nextButton) nextButton.hidden = true;
    list.innerHTML =
      '<p class="parent-state">No parent links match your current filter.</p>';
    return;
  }

  const visibleLinks = links.slice(0, parentLinksVisibleCount);
  if (nextButton) {
    nextButton.hidden = links.length <= parentLinksVisibleCount;
  }

  list.replaceChildren(
    ...visibleLinks.map((link) => {
      const row = document.createElement("div");
      row.className = "parent-link-row";

      const avatarStack = document.createElement("div");
      avatarStack.className = "parent-student-avatar-stack";
      avatarStack.style.cssText =
        "position: relative; width: 44px; height: 44px; flex-shrink: 0;";

      const parentAvatar = document.createElement("img");
      parentAvatar.src = link.parent_photo || DEFAULT_PARENT_AVATAR;
      parentAvatar.alt = link.parent_name || "Parent";
      parentAvatar.title = `Parent: ${link.parent_name || link.parent_email}`;
      parentAvatar.style.cssText =
        "width: 44px; height: 44px; border-radius: 50%; object-fit: cover; display: block;";

      const studentAvatar = document.createElement("img");
      studentAvatar.src = link.student_photo || DEFAULT_PARENT_AVATAR;
      studentAvatar.alt = link.student_name || "Student";
      studentAvatar.title = `Student: ${link.student_name || "Student"}`;
      studentAvatar.style.cssText =
        "position: absolute; bottom: -2px; right: -2px; width: 22px; height: 22px; border-radius: 50%; object-fit: cover; border: 0.5px solid #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.2); background-color: #f1f5f9;";

      avatarStack.append(parentAvatar, studentAvatar);

      const details = document.createElement("div");

      const parent = document.createElement("strong");
      parent.textContent = link.parent_name || link.parent_email || "Parent";

      const contactInfo = document.createElement("small");
      contactInfo.style.cssText =
        "display: block; color: #64748b; font-size: 13px;";
      contactInfo.textContent = [link.parent_email, link.parent_phone]
        .filter(Boolean)
        .join(" · ");

      const metaBadges = document.createElement("div");
      metaBadges.className = "pi-meta-badges";

      const student = document.createElement("span");
      student.textContent = `${link.student_name || "Student"}${link.student_code ? ` · ${link.student_code}` : ""}`;

      const relPill = document.createElement("span");
      relPill.className = "pi-rel-pill";
      relPill.textContent = link.relationship || "Parent";

      metaBadges.append(student, relPill);
      details.append(parent, contactInfo, metaBadges);

      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Unlink";
      button.setAttribute(
        "aria-label",
        `Unlink ${parent.textContent} from ${link.student_name || "student"}`,
      );
      button.addEventListener("click", () => unlinkParentStudent(link, button));

      row.append(avatarStack, details, button);
      return row;
    }),
  );
}

function showParentActionConfirmDialog({ title, text, confirmLabel }) {
  const dialog = document.getElementById("parentUnlinkDialog");
  const titleEl = document.getElementById("parentUnlinkTitle");
  const messageEl = document.getElementById("parentUnlinkMessage");
  const confirmBtn = document.getElementById("parentUnlinkConfirmBtn");

  if (!dialog || !messageEl || typeof dialog.showModal !== "function") {
    return Promise.resolve(false);
  }
  if (titleEl && title) titleEl.textContent = title;
  if (confirmBtn && confirmLabel) confirmBtn.textContent = confirmLabel;
  messageEl.textContent = text;

  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
    dialog.showModal();
  });
}

function confirmParentUnlink(link) {
  const parent = link.parent_name || link.parent_email || "this parent";
  const student = link.student_name || "this student";
  return showParentActionConfirmDialog({
    title: "Unlink parent?",
    text: `Remove ${parent}'s access to ${student}? They will no longer be able to view this student's school records.`,
    confirmLabel: "Unlink parent",
  });
}

async function unlinkParentStudent(link, button) {
  if (!(await confirmParentUnlink(link))) return;
  button.disabled = true;
  try {
    const { data, error } = await window.supabaseClient.functions.invoke(
      "manage-parent-links",
      {
        body: { action: "unlink", link_id: link.id },
      },
    );
    if (error) {
      let detailedMsg = error.message;
      try {
        const errContext = await error.context?.json();
        if (errContext?.message) detailedMsg = errContext.message;
      } catch (_) {}
      throw new Error(detailedMsg);
    }

    if (!data?.success) {
      throw new Error(data?.message || "Could not unlink the parent.");
    }

    window.showToast?.(data.message || "Parent unlinked.", "success");
    await window.invalidateSupabaseReadCache?.();
    await loadParentLinks();
  } catch (error) {
    console.error("Unlink failed:", error);
    window.showToast?.(error?.message || "Could not unlink parent.", "error");
    showParentInviteMessage(error.message, true, false);
  } finally {
    button.disabled = false;
  }
}

async function sendParentInvitation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;

  const client = window.supabaseClient;
  const button = document.getElementById("sendParentInvite");
  const body = Object.fromEntries(new FormData(form).entries());
  body.email = String(body.email || "")
    .trim()
    .toLowerCase();
  body.phone = (
    document.getElementById("parentPhone")?.value ||
    body.phone ||
    ""
  ).trim();

  showParentInviteMessage("Sending the invitation…");
  button.disabled = true;

  try {
    const { data, error } = await client.functions.invoke("invite-parent", {
      body,
    });
    if (error) {
      let detailedMsg = error.message;
      try {
        const errContext = await error.context?.json();
        if (errContext?.message) detailedMsg = errContext.message;
      } catch (_) {}
      throw new Error(detailedMsg);
    }

    if (!data?.success) {
      throw new Error(data?.message || "The invitation could not be sent.");
    }

    showParentInviteMessage(data.message, false, true);
    window.showToast?.(data.message || "Invitation sent.", "success");
    await window.invalidateSupabaseReadCache?.();
    form.reset();
    refreshStudentPickers();
    await loadParentLinks();
  } catch (error) {
    const message = error?.message || "The invitation could not be sent.";
    showParentInviteMessage(message, true);
    window.showToast?.(message, "error");
  } finally {
    button.disabled = false;
  }
}

function showParentInviteMessage(message, isError = false, isSuccess = false) {
  const element = document.getElementById("parentInviteMessage");
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("is-error", isError);
  element.classList.toggle("is-success", isSuccess);
}

function renderParentInviteStudentOptions(
  select,
  query,
  uncoveredOnly = false,
  countBadge = null,
) {
  const selectedId = select.value;
  const summary = summarizeParentInvitationCoverage(
    parentInviteStudents,
    parentInviteLinks,
    offlineParentContacts,
  );
  const filteredStudents = filterParentInviteStudents(parentInviteStudents, query, {
    uncoveredOnly,
    coveredStudentIds: summary.coveredStudentIds,
  });

  if (countBadge) {
    countBadge.textContent = `${filteredStudents.length} ${filteredStudents.length === 1 ? "student" : "students"}`;
  }

  select.replaceChildren(new Option("Choose a student", ""));
  filteredStudents.forEach((student) => {
    const name = student.profiles?.full_name || "Student";
    const isCovered = summary.coveredStudentIds.has(String(student.id || "").trim());
    const suffix = isCovered ? "" : " (No contact yet)";
    const label = student.student_id
      ? `${name} · ${student.student_id}${suffix}`
      : `${name}${suffix}`;
    select.add(new Option(label, student.id));
  });
  if (!filteredStudents.length) {
    const emptyOption = new Option(
      uncoveredOnly
        ? "All matching students already have a contact"
        : "No students match your search",
      "",
    );
    emptyOption.disabled = true;
    select.add(emptyOption);
  }
  if (filteredStudents.some((student) => student.id === selectedId)) {
    select.value = selectedId;
  }
}

function escapeParentInvite(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function showOfflineParentMessage(message, isError = false, isSuccess = false) {
  const box = document.getElementById("offlineParentMessage");
  if (!box) return;
  box.textContent = message;
  box.className = `parent-form-message${isError ? " is-error" : ""}${isSuccess ? " is-success" : ""}`;
}

async function loadOfflineParentContacts({ silent = false } = {}) {
  const list = document.getElementById("offlineParentsList");
  const client = window.supabaseClient;
  if (!list || !client || !parentInviteContext.schoolId) return;
  list.setAttribute("aria-busy", "true");

  try {
    const { data, error } = await client
      .from("parent_contacts")
      .select("id, student_id, full_name, phone, relationship, address, notes, created_at")
      .eq("school_id", parentInviteContext.schoolId)
      .order("created_at", { ascending: false });

    if (error) throw error;
    offlineParentContacts = data || [];
    cacheParentInvitationData();
    offlineParentsVisibleCount = PARENT_LINKS_PAGE_SIZE;
    const searchEl = document.getElementById("offlineParentSearch");
    renderOfflineParentContacts(searchEl?.value || "");
    refreshStudentPickers();
    updateParentInvitationOverviewUI();
  } catch (error) {
    console.error("Could not load offline parent contacts:", error);
    if (!silent || !offlineParentContacts.length) {
      const p = document.createElement("p");
      p.className = "parent-state is-error";
      p.textContent =
        "Could not load offline parent contacts. Ensure the parent_contacts table migration has been applied.";
      list.replaceChildren(p);
    } else if (typeof window.showToast === "function") {
      window.showToast(
        "Offline parent contacts could not be refreshed. Showing the saved list.",
        "error",
      );
    }
  } finally {
    list.setAttribute("aria-busy", "false");
  }
}

function renderOfflineParentContacts(query = "") {
  const list = document.getElementById("offlineParentsList");
  const nextBtn = document.getElementById("nextOfflineParentsPage");
  const countBadge = document.getElementById("piOfflineCountBadge");
  if (!list) return;

  const studentById = new Map(parentInviteStudents.map((s) => [s.id, s]));
  const filtered = offlineParentContacts.filter((contact) =>
    matchesOfflineContactSearch(contact, studentById, query, activeRelationshipFilter),
  );

  if (countBadge) {
    countBadge.textContent =
      filtered.length === offlineParentContacts.length
        ? String(filtered.length)
        : `${filtered.length} / ${offlineParentContacts.length}`;
  }

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "parent-state";
    empty.textContent =
      String(query || "").trim() || activeRelationshipFilter
        ? "No offline parent contacts match your current filter."
        : "No offline parent contacts saved yet.";
    list.replaceChildren(empty);
    if (nextBtn) nextBtn.hidden = true;
    return;
  }

  const visible = filtered.slice(0, offlineParentsVisibleCount);
  const rows = visible.map((contact) => {
    const student = studentById.get(contact.student_id);
    const studentName = student?.profiles?.full_name || "Student";
    const studentCode = student?.student_id || "";
    const studentPhoto = student?.profiles?.photo_url || DEFAULT_PARENT_AVATAR;

    const row = document.createElement("div");
    row.className = "parent-link-row";

    const avatarStack = document.createElement("div");
    avatarStack.className = "parent-student-avatar-stack";
    avatarStack.style.cssText =
      "position: relative; width: 44px; height: 44px; flex-shrink: 0;";

    const studentAvatar = document.createElement("img");
    studentAvatar.src = studentPhoto;
    studentAvatar.alt = studentName;
    studentAvatar.title = `Student: ${studentName}`;
    studentAvatar.style.cssText =
      "width: 44px; height: 44px; border-radius: 50%; object-fit: cover; display: block;";

    avatarStack.appendChild(studentAvatar);

    const details = document.createElement("div");

    const title = document.createElement("strong");
    title.textContent = contact.full_name || "Parent";

    const contactInfo = document.createElement("small");
    contactInfo.style.cssText =
      "display: block; color: #64748b; font-size: 13px;";
    contactInfo.textContent = [contact.phone, contact.address, contact.notes]
      .filter(Boolean)
      .join(" · ");

    const metaBadges = document.createElement("div");
    metaBadges.className = "pi-meta-badges";

    const studentLine = document.createElement("span");
    studentLine.textContent = `${studentName}${studentCode ? ` · ${studentCode}` : ""}`;

    const relPill = document.createElement("span");
    relPill.className = "pi-rel-pill";
    relPill.textContent = contact.relationship || "Parent";

    metaBadges.append(studentLine, relPill);
    details.append(title, contactInfo, metaBadges);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.innerHTML =
      '<i class="fa-solid fa-trash" aria-hidden="true"></i> Remove';
    removeBtn.setAttribute(
      "aria-label",
      `Remove ${contact.full_name || "contact"}`,
    );
    removeBtn.addEventListener("click", () =>
      deleteOfflineParentContact(contact, removeBtn),
    );

    row.append(avatarStack, details, removeBtn);
    return row;
  });

  list.replaceChildren(...rows);
  if (nextBtn) {
    nextBtn.hidden = filtered.length <= offlineParentsVisibleCount;
  }
}

async function saveOfflineParentContact(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;

  const client = window.supabaseClient;
  const button = document.getElementById("saveOfflineParentBtn");
  if (!client || !parentInviteContext.schoolId) return;

  const formData = new FormData(form);
  const payload = {
    school_id: parentInviteContext.schoolId,
    student_id: String(formData.get("student_id") || "").trim(),
    full_name: String(formData.get("full_name") || "").trim(),
    phone: String(formData.get("phone") || "").trim(),
    relationship:
      String(formData.get("relationship") || "Parent").trim() || "Parent",
    address: String(formData.get("address") || "").trim() || null,
    notes: String(formData.get("notes") || "").trim() || null,
    created_by: parentInviteContext.userId,
  };

  showOfflineParentMessage("Saving contact…");
  if (button) button.disabled = true;

  try {
    const { error } = await client.from("parent_contacts").insert(payload);
    if (error) throw error;

    showOfflineParentMessage("Offline parent contact saved.", false, true);
    window.showToast?.("Offline parent contact saved.", "success");
    form.reset();
    refreshStudentPickers();
    await loadOfflineParentContacts();
  } catch (error) {
    console.error("Failed to save offline parent contact:", error);
    const msg = error?.message || "Could not save offline parent contact.";
    showOfflineParentMessage(msg, true);
    window.showToast?.(msg, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

async function deleteOfflineParentContact(contact, button) {
  const client = window.supabaseClient;
  if (!client || !contact?.id) return;

  const confirmed = await showParentActionConfirmDialog({
    title: "Remove offline contact?",
    text: `Delete offline contact record for ${contact.full_name || "this guardian"}?`,
    confirmLabel: "Remove contact",
  });
  if (!confirmed) return;

  if (button) button.disabled = true;
  try {
    const { error } = await client
      .from("parent_contacts")
      .delete()
      .eq("id", contact.id)
      .eq("school_id", parentInviteContext.schoolId);
    if (error) throw error;

    showOfflineParentMessage(`Removed ${contact.full_name}.`, false, true);
    window.showToast?.(`Removed ${contact.full_name}.`, "success");
    await loadOfflineParentContacts();
  } catch (error) {
    console.error("Failed to delete offline parent contact:", error);
    const msg = error?.message || "Could not remove offline parent contact.";
    showOfflineParentMessage(msg, true);
    window.showToast?.(msg, "error");
  } finally {
    if (button) button.disabled = false;
  }
}
