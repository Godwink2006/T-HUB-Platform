let parentInviteStudents = [];
let parentInviteLinks = [];
let offlineParentContacts = [];
let parentInviteContext = { userId: null, schoolId: null };
let parentInvitationsCacheKey = null;
let parentInvitationsChannel = null;
let parentInvitationsRefreshTimer = null;
const PARENT_LINKS_PAGE_SIZE = 30;
let parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
let offlineParentsVisibleCount = PARENT_LINKS_PAGE_SIZE;
document.addEventListener("DOMContentLoaded", initializeParentInvitations);

async function initializeParentInvitations() {
  setupParentUnlinkDialog();
  setupParentActionDialogs();

  const client = window.supabaseClient;
  const form = document.getElementById("parentInviteForm");
  const select = document.getElementById("parentStudentSelect");
  const search = document.getElementById("parentStudentSearch");
  if (!client || !form || !select || !search) return;

  try {
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError || !user) {
      window.location.replace("/index.html");
      return;
    }
    const { data: profile, error: profileError } = await client
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;
    if (
      !(
        ["admin", "accountant"].includes(profile.role) &&
        String(profile.status).toLowerCase() === "active"
      )
    ) {
      document.getElementById("parentInviteMessage").textContent =
        "Only active administrators and accountants can invite parents.";
      form.hidden = true;
      document.querySelector(".parent-invite-actions")?.setAttribute("hidden", "");
      return;
    }

    parentInviteContext = { userId: user.id, schoolId: profile.school_id };
    parentInvitationsCacheKey = `parent-invitations:${user.id}:${profile.school_id}`;
    const cached = window.PageDataCache?.get(parentInvitationsCacheKey);
    const hasCachedPage = Boolean(cached && typeof cached === "object");
    if (hasCachedPage) {
      parentInviteStudents = cached.students || [];
      parentInviteLinks = cached.links || [];
      offlineParentContacts = cached.contacts || [];
      renderParentInviteStudentOptions(select, search.value);
      renderParentLinks(document.getElementById("parentLinkSearch")?.value || "");
      renderOfflineParentContacts(document.getElementById("offlineParentSearch")?.value || "");
    }

    const offlineSelect = document.getElementById("offlineParentStudentSelect");
    const offlineSearch = document.getElementById("offlineParentStudentSearch");
    if (offlineSelect) renderParentInviteStudentOptions(offlineSelect, offlineSearch?.value || "");
    offlineSearch?.addEventListener("input", () => {
      if (offlineSelect) renderParentInviteStudentOptions(offlineSelect, offlineSearch.value);
    });
    search.addEventListener("input", () =>
      renderParentInviteStudentOptions(select, search.value),
    );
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
        const offlineSearch = document.getElementById("offlineParentSearch");
        renderOfflineParentContacts(offlineSearch?.value || "");
      });
    document
      .getElementById("offlineParentForm")
      ?.addEventListener("submit", saveOfflineParentContact);
    window.bindPageRefreshButton?.("refreshParentInvitationsBtn", async () => {
      await refreshParentInvitationData();
    });
    subscribeToParentInvitationChanges(profile.school_id);
    await Promise.all([
      loadParentInviteStudents({ silent: hasCachedPage }),
      loadParentLinks({ silent: hasCachedPage }),
      loadOfflineParentContacts({ silent: hasCachedPage }),
    ]);
  } catch (error) {
    console.error("Could not initialize parent invitations:", error);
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
      if (dialog && !dialog.open) dialog.showModal();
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
    renderParentInviteStudentOptions(
      select,
      document.getElementById("parentStudentSearch")?.value || "",
    );
    const offlineSelect = document.getElementById("offlineParentStudentSelect");
    if (offlineSelect) {
      renderParentInviteStudentOptions(
        offlineSelect,
        document.getElementById("offlineParentStudentSearch")?.value || "",
      );
    }
    cacheParentInvitationData();
  } catch (error) {
    console.error("Could not refresh invite-parent students:", error);
    if (!silent || !parentInviteStudents.length) {
      showParentInviteMessage("Could not load students. Refresh the page or contact an administrator.", true);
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
}

function subscribeToParentInvitationChanges(schoolId) {
  const client = window.supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function" || parentInvitationsChannel) return;
  const refresh = () => {
    clearTimeout(parentInvitationsRefreshTimer);
    parentInvitationsRefreshTimer = setTimeout(async () => {
      window.PageDataCache?.remove(parentInvitationsCacheKey);
      await window.invalidateSupabaseReadCache?.();
      await Promise.all([
        loadParentInviteStudents({ silent: true }),
        loadParentLinks({ silent: true }),
        loadOfflineParentContacts({ silent: true }),
      ]);
    }, 180);
  };
  parentInvitationsChannel = client.channel(`parent-invitations:${schoolId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "parent_student_links", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "parent_contacts", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "students", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "profiles", filter: `school_id=eq.${schoolId}`,
    }, refresh)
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
    if (!data?.success)
      throw new Error(data?.message || "Could not load parent links.");

    parentInviteLinks = data.links || [];
    cacheParentInvitationData();
    parentLinksVisibleCount = PARENT_LINKS_PAGE_SIZE;
    const search = document.getElementById("parentLinkSearch");
    if (search) search.hidden = parentInviteLinks.length === 0;
    renderParentLinks(search?.value || "");
  } catch (error) {
    console.error("Could not load parent links:", error);
    if (!silent || !parentInviteLinks.length) {
      const message = document.createElement("p");
      message.className = "parent-state is-error";
      message.textContent = `Error: ${error.message}`;
      list.replaceChildren(message);
    } else if (typeof showToast === "function") {
      showToast("Parent links could not be refreshed. Showing the saved list.", "error");
    }
  } finally {
    list.setAttribute("aria-busy", "false");
  }
}

function renderParentLinks(query = "") {
  const list = document.getElementById("parentLinksList");
  const nextButton = document.getElementById("nextParentLinksPage");
  if (!list) return;

  if (!parentInviteLinks.length) {
    if (nextButton) nextButton.hidden = true;
    list.innerHTML =
      '<p class="parent-state">No active parent links for this school.</p>';
    return;
  }

  const links = parentInviteLinks.filter((link) =>
    matchesParentLinkSearch(link, query),
  );

  if (!links.length) {
    if (nextButton) nextButton.hidden = true;
    list.innerHTML =
      '<p class="parent-state">No parent links match your search.</p>';
    return;
  }

  const visibleLinks = links.slice(0, parentLinksVisibleCount);
  if (nextButton) {
    nextButton.hidden = links.length <= parentLinksVisibleCount;
  }

  const DEFAULT_AVATAR =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='44' height='44'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

  list.replaceChildren(
    ...visibleLinks.map((link) => {
      const row = document.createElement("div");
      row.className = "parent-link-row";

      // 1. Stacked Avatars (Parent with small Student badge)
      const avatarStack = document.createElement("div");
      avatarStack.className = "parent-student-avatar-stack";
      avatarStack.style.cssText =
        "position: relative; width: 44px; height: 44px; flex-shrink: 0;";

      const parentAvatar = document.createElement("img");
      parentAvatar.src = link.parent_photo || DEFAULT_AVATAR;
      parentAvatar.alt = link.parent_name || "Parent";
      parentAvatar.title = `Parent: ${link.parent_name || link.parent_email}`;
      parentAvatar.style.cssText =
        "width: 44px; height: 44px; border-radius: 50%; object-fit: cover; display: block;";

      const studentAvatar = document.createElement("img");
      studentAvatar.src = link.student_photo || DEFAULT_AVATAR;
      studentAvatar.alt = link.student_name || "Student";
      studentAvatar.title = `Student: ${link.student_name || "Student"}`;
      studentAvatar.style.cssText =
        "position: absolute; bottom: -2px; right: -2px; width: 22px; height: 22px; border-radius: 50%; object-fit: cover; border: 0.5px solid #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.2); background-color: #f1f5f9;";

      avatarStack.append(parentAvatar, studentAvatar);

      // 2. Details (Declared BEFORE row.append)
      const details = document.createElement("div");

      const parent = document.createElement("strong");
      parent.textContent = link.parent_name || link.parent_email || "Parent";

      const contactInfo = document.createElement("small");
      contactInfo.style.cssText =
        "display: block; color: #64748b; font-size: 13px;";
      contactInfo.textContent = [link.parent_email, link.parent_phone]
        .filter(Boolean)
        .join(" · ");

      const student = document.createElement("span");
      student.textContent = `${link.student_name || "Student"}${link.student_code ? ` · ${link.student_code}` : ""} · ${link.relationship || "Parent"}`;

      details.append(parent, contactInfo, student);

      // 3. Unlink Button
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Unlink";
      button.setAttribute(
        "aria-label",
        `Unlink ${parent.textContent} from ${link.student_name || "student"}`,
      );
      button.addEventListener("click", () => unlinkParentStudent(link, button));

      // 4. Assemble row in correct order
      row.append(avatarStack, details, button);
      return row;
    }),
  );
}

function matchesParentLinkSearch(link, query) {
  const normalizedQuery = String(query || "")
    .trim()
    .toLocaleLowerCase();
  if (!normalizedQuery) return true;
  const searchableText = [
    link.parent_name,
    link.parent_email,
    link.parent_phone,
    link.student_name,
    link.student_code,
    link.relationship,
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
  return searchableText.includes(normalizedQuery);
}

async function unlinkParentStudent(link, button) {
  const parentLabel = link.parent_name || link.parent_email || "this parent";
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

    showParentInviteMessage(data.message || "Parent unlinked.", false, true);
    await window.invalidateSupabaseReadCache?.();
    await loadParentLinks();
  } catch (error) {
    console.error("Unlink failed:", error);
    showParentInviteMessage(error.message, true, true); // Displays the exact error message on your UI
  }

  button.disabled = false;
}

function confirmParentUnlink(link) {
  const dialog = document.getElementById("parentUnlinkDialog");
  const message = document.getElementById("parentUnlinkMessage");
  if (!dialog || !message || typeof dialog.showModal !== "function")
    return Promise.resolve(false);
  const parent = link.parent_name || link.parent_email || "this parent";
  const student = link.student_name || "this student";
  message.textContent = `Remove ${parent}'s access to ${student}? They will no longer be able to view this student's school records.`;
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
    dialog.showModal();
  });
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
    await window.invalidateSupabaseReadCache?.();
    form.reset();
    const select = document.getElementById("parentStudentSelect");
    select.selectedIndex = 0;
    renderParentInviteStudentOptions(select, "");
    await loadParentLinks();
  } catch (error) {
    let message = error?.message || "The invitation could not be sent.";
    showParentInviteMessage(message, true);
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

function filterParentInviteStudents(students, query) {
  const normalizedQuery = String(query || "")
    .trim()
    .toLocaleLowerCase();
  if (!normalizedQuery) return [...students];
  return students.filter((student) => {
    const searchableText =
      `${student.profiles?.full_name || ""} ${student.student_id || ""}`.toLocaleLowerCase();
    return searchableText.includes(normalizedQuery);
  });
}

function renderParentInviteStudentOptions(select, query) {
  const selectedId = select.value;
  const filteredStudents = filterParentInviteStudents(
    parentInviteStudents,
    query,
  );
  select.replaceChildren(new Option("Choose a student", ""));
  filteredStudents.forEach((student) => {
    const name = student.profiles?.full_name || "Student";
    const label = student.student_id ? `${name} · ${student.student_id}` : name;
    select.add(new Option(label, student.id));
  });
  if (!filteredStudents.length) {
    const emptyOption = new Option("No students match your search", "");
    emptyOption.disabled = true;
    select.add(emptyOption);
  }
  if (filteredStudents.some((student) => student.id === selectedId))
    select.value = selectedId;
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
  } catch (error) {
    console.error("Could not load offline parent contacts:", error);
    if (!silent || !offlineParentContacts.length) {
      const p = document.createElement("p");
      p.className = "parent-state is-error";
      p.textContent = "Could not load offline parent contacts. Ensure the parent_contacts table migration has been applied.";
      list.replaceChildren(p);
    } else if (typeof showToast === "function") {
      showToast("Offline parent contacts could not be refreshed. Showing the saved list.", "error");
    }
  } finally {
    list.setAttribute("aria-busy", "false");
  }
}

function renderOfflineParentContacts(query = "") {
  const list = document.getElementById("offlineParentsList");
  const nextBtn = document.getElementById("nextOfflineParentsPage");
  if (!list) return;

  const studentById = new Map(parentInviteStudents.map((s) => [s.id, s]));
  const normalizedQuery = String(query || "").trim().toLowerCase();

  const filtered = offlineParentContacts.filter((contact) => {
    if (!normalizedQuery) return true;
    const student = studentById.get(contact.student_id);
    const searchable = [
      contact.full_name,
      contact.phone,
      contact.relationship,
      contact.address,
      contact.notes,
      student?.profiles?.full_name,
      student?.student_id,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return searchable.includes(normalizedQuery);
  });

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "parent-state";
    empty.textContent = normalizedQuery
      ? "No offline parent contacts match your search."
      : "No offline parent contacts saved yet.";
    list.replaceChildren(empty);
    if (nextBtn) nextBtn.hidden = true;
    return;
  }

  const DEFAULT_AVATAR =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='44' height='44'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

  const visible = filtered.slice(0, offlineParentsVisibleCount);
  const rows = visible.map((contact) => {
    const student = studentById.get(contact.student_id);
    const studentName = student?.profiles?.full_name || "Student";
    const studentCode = student?.student_id || "";
    const studentPhoto = student?.profiles?.photo_url || DEFAULT_AVATAR;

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

    const studentLine = document.createElement("span");
    studentLine.textContent = `${studentName}${studentCode ? ` · ${studentCode}` : ""} · ${contact.relationship || "Parent"}`;

    details.append(title, contactInfo, studentLine);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i> Remove';
    removeBtn.setAttribute(
      "aria-label",
      `Remove ${contact.full_name || "contact"}`,
    );
    removeBtn.addEventListener("click", () => deleteOfflineParentContact(contact, removeBtn));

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
    relationship: String(formData.get("relationship") || "Parent").trim() || "Parent",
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
    form.reset();
    await loadOfflineParentContacts();
  } catch (error) {
    console.error("Failed to save offline parent contact:", error);
    showOfflineParentMessage(
      error?.message || "Could not save offline parent contact.",
      true,
    );
  } finally {
    if (button) button.disabled = false;
  }
}

async function deleteOfflineParentContact(contact, button) {
  const client = window.supabaseClient;
  if (!client || !contact?.id) return;

  if (button) button.disabled = true;
  try {
    const { error } = await client
      .from("parent_contacts")
      .delete()
      .eq("id", contact.id)
      .eq("school_id", parentInviteContext.schoolId);
    if (error) throw error;

    showOfflineParentMessage(`Removed ${contact.full_name}.`, false, true);
    await loadOfflineParentContacts();
  } catch (error) {
    console.error("Failed to delete offline parent contact:", error);
    showOfflineParentMessage(
      error?.message || "Could not remove offline parent contact.",
      true,
    );
    if (button) button.disabled = false;
  }
}
