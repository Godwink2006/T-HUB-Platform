let allCatalogBooks = [];
const BOOKS_PAGE_SIZE = 30;
let booksOffset = 0;
let booksHasMore = false;
let booksLoading = false;
let booksAccessLoading = false;
let booksGraduatedAccess = false;
let booksReloadRequested = false;
let booksCacheKey = null;
let booksRealtimeChannel = null;
let booksRealtimeRefreshTimer = null;

function booksErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again, then reopen Books.";
  }
  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive. Books are unavailable until the school is reactivated.";
  }
  if (code === "42501" || status === 403 || /row-level security|permission denied|not authorized|access denied|insufficient privilege/.test(diagnostic)) {
    return action === "history"
      ? "You do not have permission to view this borrowing history. Contact your school administrator if you need access."
      : "You do not have permission to view the library catalog. Contact your school administrator for help.";
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(diagnostic)) {
    return `${action === "history" ? "Borrowing history" : "Books"} could not be loaded because the connection failed. Check your internet connection and try again.`;
  }
  if (code === "pgrst116") return "The account or book information could not be found. Refresh the page and try again.";
  return action === "history"
    ? "Your borrowing history could not be loaded. Please try again."
    : "The library catalog could not be loaded. Please try again.";
}

function showBooksNotice(message, type = "info", onRetry = null) {
  const notice = document.getElementById("booksPageNotice");
  if (!notice) return;
  notice.replaceChildren();
  notice.dataset.type = type;

  const icon = document.createElement("i");
  icon.className = type === "info"
    ? "fa-solid fa-spinner fa-spin"
    : type === "graduated"
      ? "fa-solid fa-graduation-cap"
      : "fa-solid fa-triangle-exclamation";
  icon.setAttribute("aria-hidden", "true");

  const content = document.createElement("div");
  content.className = "books-notice-content";
  const text = document.createElement("span");
  text.textContent = message;
  content.appendChild(text);

  if (onRetry) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", onRetry, { once: true });
    content.appendChild(retry);
  }

  notice.append(icon, content);
  notice.hidden = false;
}

function hideBooksNotice() {
  const notice = document.getElementById("booksPageNotice");
  if (notice) {
    notice.hidden = true;
    notice.replaceChildren();
    delete notice.dataset.type;
  }
}

async function initializeBooksPage() {
  if (booksAccessLoading) return;
  booksAccessLoading = true;
  booksGraduatedAccess = false;
  const catalog = document.getElementById("booksCatalog");
  const mainContent = document.querySelector(".students-main-content");
  if (catalog) catalog.hidden = true;
  mainContent?.classList.add("books-access-checking");
  hideBooksNotice();

  try {
    if (!window.supabaseClient) throw new Error("The database client is unavailable.");
    const authContext = await window.getAuthContext();
    const user = authContext?.user;
    const profile = authContext?.profile;
    if (!user?.id) {
      const error = new Error("Your session has expired.");
      error.status = 401;
      throw error;
    }

    if (!profile) throw new Error("Your account profile could not be loaded.");

    if (String(profile?.role || "").trim().toLowerCase() === "student") {
      let enrollmentQuery = window.supabaseClient
        .from("student_enrollments")
        .select("enrollment_status")
        .eq("student_id", user.id);
      if (profile.school_id) enrollmentQuery = enrollmentQuery.eq("school_id", profile.school_id);

      const { data: enrollments, error: enrollmentError } = await enrollmentQuery;
      if (enrollmentError) throw enrollmentError;
      booksGraduatedAccess = (enrollments || []).some((enrollment) =>
        ["graduated", "transferred", "transfered"].includes(
          String(enrollment.enrollment_status || "").trim().toLowerCase(),
        ),
      );
    }

    if (booksGraduatedAccess) {
      window.PageDataCache?.remove(booksCacheKey);
      mainContent?.classList.remove("books-access-checking");
      showBooksNotice(
        "Books are unavailable because your enrollment at this school is marked as graduated or transferred. Contact your school administrator if you think this is a mistake.",
        "graduated",
      );
      return;
    }

    mainContent?.classList.remove("books-access-checking");
    hideBooksNotice();
    if (catalog) catalog.hidden = false;
    booksCacheKey = `books-catalog:${user.id}:${profile.school_id || "none"}`;
    const cachedCatalog = window.PageDataCache?.get(booksCacheKey);
    if (Array.isArray(cachedCatalog?.books)) {
      allCatalogBooks = cachedCatalog.books;
      booksOffset = allCatalogBooks.length;
      booksHasMore = cachedCatalog.hasMore === true;
      populateCatalogCategoryFilter();
      updateBooksSummaryKpis(allCatalogBooks.length);
      applyBooksFilters();
      const nextButton = document.getElementById("nextBooksPage");
      if (nextButton) nextButton.hidden = !booksHasMore;
    }
    subscribeToBooksRealtime(user.id, profile.school_id);
    await loadBookCatalog({ silent: Array.isArray(cachedCatalog?.books) });
  } catch (error) {
    console.error("Could not determine Books page access:", error);
    mainContent?.classList.remove("books-access-checking");
    showBooksNotice(booksErrorMessage(error), "error", initializeBooksPage);
  } finally {
    booksAccessLoading = false;
  }
}

async function loadBookCatalog(options = {}) {
  const gridContainer = document.getElementById("bookCardGrid");
  if (!gridContainer) return;
  const append = options.append === true;
  const silent = options.silent === true;
  const nextButton = document.getElementById("nextBooksPage");

  if (booksLoading) {
    if (!append) booksReloadRequested = true;
    return;
  }
  if (append && !booksHasMore) return;
  booksLoading = true;

  if (!append) {
    booksOffset = 0;
    if (!silent) {
      booksHasMore = false;
      allCatalogBooks = [];
    }
    if (nextButton) {
      nextButton.hidden = silent ? !booksHasMore : true;
      nextButton.disabled = false;
      nextButton.textContent = "Load more books";
    }
    if (!silent) gridContainer.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem; font-size: 1.2rem;"></i>
        Loading library catalog...
      </div>
    `;
  } else if (nextButton) {
    nextButton.disabled = true;
    nextButton.textContent = "Loading...";
  }
  hideBooksNotice();

  try {
    const [{ data: page, error }, countRes] = await Promise.all([
      window.supabaseClient
        .from("books")
        .select(
          `
          *,
          departments ( name )
        `,
        )
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(booksOffset, booksOffset + BOOKS_PAGE_SIZE),
      !append
        ? window.supabaseClient
            .from("books")
            .select("id", { count: "exact", head: true })
            .eq("status", "active")
        : Promise.resolve({ count: null, error: null }),
    ]);

    if (error) throw error;

    const books = page || [];
    const visibleBooks = books.slice(0, BOOKS_PAGE_SIZE);
    booksHasMore = books.length > BOOKS_PAGE_SIZE;

    if (visibleBooks.length === 0) {
      if (!append) {
        allCatalogBooks = [];
        window.PageDataCache?.set(booksCacheKey, { books: [], hasMore: false });
        populateCatalogCategoryFilter();
        updateBooksSummaryKpis(0, countRes?.error ? 0 : (countRes?.count ?? 0));
        renderBookCards([]);
      }
      return;
    }

    const { data: borrowings, error: borrowingsError } = await window.supabaseClient
        .from("book_borrowings")
        .select("book_id")
        .eq("status", "borrowed")
        .in("book_id", visibleBooks.map((book) => book.id));

    if (borrowingsError) throw borrowingsError;

    booksOffset += visibleBooks.length;
    const catalogPage = visibleBooks.map((book) => ({
      ...book,
      available_copies: getAvailableBookCopies(book, borrowings || []),
    }));
    allCatalogBooks = append
      ? allCatalogBooks.concat(catalogPage)
      : catalogPage;
    window.PageDataCache?.set(booksCacheKey, {
      books: allCatalogBooks.slice(0, BOOKS_PAGE_SIZE),
      hasMore: booksHasMore || allCatalogBooks.length > BOOKS_PAGE_SIZE,
    });
    populateCatalogCategoryFilter();
    updateBooksSummaryKpis(
      allCatalogBooks.length,
      !countRes?.error && typeof countRes?.count === "number" ? countRes.count : null,
    );
    applyBooksFilters();
  } catch (err) {
    console.error("Error loading catalog:", err);
    if (!silent) showBooksNotice(booksErrorMessage(err), "error", () => loadBookCatalog({ append }));
    if (!append && !silent) {
      gridContainer.replaceChildren();
    }
  } finally {
    booksLoading = false;
    if (nextButton) {
      nextButton.hidden = !booksHasMore;
      nextButton.disabled = false;
      nextButton.textContent = "Load more books";
    }
    if (booksReloadRequested) {
      booksReloadRequested = false;
      queueMicrotask(() => { void loadBookCatalog({ silent: true }); });
    }
  }
}

function subscribeToBooksRealtime(userId, schoolId) {
  const client = window.supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function" || booksRealtimeChannel) return;
  const scheduleRefresh = () => {
    clearTimeout(booksRealtimeRefreshTimer);
    booksRealtimeRefreshTimer = setTimeout(async () => {
      await window.invalidateSupabaseReadCache?.();
      await loadBookCatalog({ silent: true });
    }, 150);
  };
  booksRealtimeChannel = client.channel(`books-catalog:${schoolId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "books", filter: `school_id=eq.${schoolId}`,
    }, scheduleRefresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "book_borrowings", filter: `school_id=eq.${schoolId}`,
    }, scheduleRefresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "student_enrollments", filter: `student_id=eq.${userId}`,
    }, () => {
      window.PageDataCache?.remove(booksCacheKey);
      void initializeBooksPage();
    })
    .subscribe();
  const cleanup = () => {
    clearTimeout(booksRealtimeRefreshTimer);
    if (!booksRealtimeChannel) return;
    void client.removeChannel(booksRealtimeChannel);
    booksRealtimeChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function populateCatalogCategoryFilter() {
  const select = document.getElementById("catalogCategoryFilter");
  if (!select) return;
  const previous = select.value;
  const categories = [...new Set(
    allCatalogBooks
      .map((book) => String(book.departments?.name || "").trim())
      .filter(Boolean),
  )].sort((a, b) => a.localeCompare(b));

  select.replaceChildren(new Option("All Categories", ""));
  categories.forEach((cat) => select.add(new Option(cat, cat)));
  if (categories.includes(previous)) {
    select.value = previous;
  }
}

function updateBooksSummaryKpis(loadedCount, totalCatalogCount = null) {
  const totalEl = document.getElementById("bookKpiTotal");
  const totalSubEl = document.getElementById("bookKpiTotalSub");
  const availableEl = document.getElementById("bookKpiAvailable");
  const outEl = document.getElementById("bookKpiOut");

  if (totalEl && typeof totalCatalogCount === "number") {
    totalEl.textContent = totalCatalogCount.toLocaleString();
  } else if (totalEl && totalEl.textContent === "--") {
    totalEl.textContent = String(loadedCount);
  }
  if (totalSubEl) {
    totalSubEl.textContent = `${loadedCount} loaded in view`;
  }

  const availableCount = allCatalogBooks.filter(
    (b) => (Number(b.available_copies) || 0) > 0,
  ).length;
  const outCount = Math.max(0, allCatalogBooks.length - availableCount);
  if (availableEl) availableEl.textContent = String(availableCount);
  if (outEl) outEl.textContent = String(outCount);
}

function filterCatalogBooks(query, filters = {}) {
  const q = String(query || "").toLowerCase().trim();
  const categoryValue =
    filters.category ??
    (typeof document !== "undefined"
      ? document.getElementById("catalogCategoryFilter")?.value
      : "") ??
    "";
  const category = String(categoryValue).trim();
  const availabilityValue =
    filters.availability ??
    (typeof document !== "undefined"
      ? document.getElementById("catalogAvailabilityFilter")?.value
      : "") ??
    "";
  const availability = String(availabilityValue).trim().toLowerCase();

  return allCatalogBooks.filter((book) => {
    const title = (book.title || "").toLowerCase();
    const author = (book.author || "").toLowerCase();
    const deptName = String(book.departments?.name || "").trim();
    const dept = deptName.toLowerCase();
    const code = (book.book_code || "").toLowerCase();

    const matchesSearch =
      !q ||
      title.includes(q) ||
      author.includes(q) ||
      dept.includes(q) ||
      code.includes(q);
    if (!matchesSearch) return false;

    if (category && deptName !== category) return false;
    const isAvail = (Number(book.available_copies) || 0) > 0;
    if (availability === "available" && !isAvail) return false;
    if (availability === "unavailable" && isAvail) return false;

    return true;
  });
}

function applyBooksFilters() {
  const searchEl = document.getElementById("catalogSearchInput");
  const categoryEl = document.getElementById("catalogCategoryFilter");
  const availEl = document.getElementById("catalogAvailabilityFilter");
  const clearBtn = document.getElementById("clearBooksFiltersBtn");
  const matchingEl = document.getElementById("bookKpiMatching");
  const matchingSubEl = document.getElementById("bookKpiMatchingSub");
  const summaryEl = document.getElementById("booksCatalogSummary");

  const query = searchEl?.value.toLowerCase().trim() || "";
  const category = categoryEl?.value || "";
  const availability = availEl?.value || "";

  const filtered = filterCatalogBooks(query, { category, availability });
  if (clearBtn) clearBtn.hidden = !query && !category && !availability;
  if (matchingEl) matchingEl.textContent = String(filtered.length);
  if (matchingSubEl) {
    matchingSubEl.textContent =
      filtered.length === allCatalogBooks.length
        ? `of ${allCatalogBooks.length} loaded`
        : `filtered from ${allCatalogBooks.length} loaded`;
  }
  if (summaryEl) {
    summaryEl.textContent =
      filtered.length === allCatalogBooks.length
        ? `Showing ${filtered.length} loaded book${filtered.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${allCatalogBooks.length} loaded books`;
  }

  renderBookCards(filtered);
}

function getAvailableBookCopies(book, activeBorrowings) {
  const totalCopies = Number(book.total_copies) || 0;
  const borrowedCopies = activeBorrowings.filter(
    (borrowing) => borrowing.book_id === book.id,
  ).length;
  return Math.max(0, totalCopies - borrowedCopies);
}

function renderBookCards(booksToRender) {
  const gridContainer = document.getElementById("bookCardGrid");
  if (!gridContainer) return;

  gridContainer.innerHTML = "";

  if (!booksToRender || booksToRender.length === 0) {
    gridContainer.innerHTML = `
     <div style="grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 5rem 2rem; min-height: 250px; text-align: center; color: #64748b;">
  <i class="fa-solid fa-book-open" style="font-size: 10rem; margin-bottom: 1rem; color: #cbd5e1; display: block;"></i>
  <span style="font-size: 1.1rem; font-weight: 800; color: #334155;">No books available.</span>
</div>
    `;
    return;
  }

  booksToRender.forEach((book) => {
    const card = document.createElement("div");
    card.className = "book-card";

    const coverSrc =
      book.cover_image_url ||
      "https://cdn-icons-png.flaticon.com/512/29/29302.png";
    const departmentName = book.departments ? book.departments.name : "-";
    const availableCopies = Number(book.available_copies) || 0;

    const isAvailable = availableCopies > 0;
    const badgeClass = isAvailable ? "badge-available" : "badge-unavailable";
    const badgeText = isAvailable
      ? `${availableCopies} Available`
      : "Out of Stock";

    card.innerHTML = `
      <div class="book-card-img-wrapper">
        <span class="book-card-badge ${badgeClass}">${badgeText}</span>
        <img
          src="${escapeHtml(coverSrc)}"
          alt="${escapeHtml(book.title)}"
          data-fallback-src="https://cdn-icons-png.flaticon.com/512/149/149071.png"
        />
      </div>
      <div class="book-card-body">
        <div class="book-card-meta-top">
          <span class="book-card-category">${escapeHtml(departmentName)}</span>
          ${book.book_code ? `<span class="book-card-code">${escapeHtml(book.book_code)}</span>` : ""}
        </div>
        <h3 class="book-card-title">${escapeHtml(book.title)}</h3>
        <p class="book-card-author">By ${escapeHtml(book.author || "Unknown")}</p>
        <div class="book-card-footer">
          <span class="book-copies-text">Shelf: <strong>${escapeHtml(book.shelf_location || "N/A")}</strong></span>
<button type="button" class="book-view-details-btn" data-book-id="${escapeHtml(book.id)}">
  <i class="fa-solid fa-eye" aria-hidden="true"></i> View
</button>
        </div>
      </div>
    `;

    gridContainer.appendChild(card);
  });
}

const catalogSearchInput = document.getElementById("catalogSearchInput");
if (catalogSearchInput) {
  catalogSearchInput.addEventListener("input", applyBooksFilters);
}

document.addEventListener("DOMContentLoaded", () => {
  document
    .getElementById("catalogCategoryFilter")
    ?.addEventListener("change", applyBooksFilters);
  document
    .getElementById("catalogAvailabilityFilter")
    ?.addEventListener("change", applyBooksFilters);
  document
    .getElementById("clearBooksFiltersBtn")
    ?.addEventListener("click", () => {
      const searchEl = document.getElementById("catalogSearchInput");
      const categoryEl = document.getElementById("catalogCategoryFilter");
      const availEl = document.getElementById("catalogAvailabilityFilter");
      if (searchEl) searchEl.value = "";
      if (categoryEl) categoryEl.value = "";
      if (availEl) availEl.value = "";
      applyBooksFilters();
    });
  window.bindPageRefreshButton?.("refreshBooksBtn", async () => {
    if (!booksCacheKey || booksGraduatedAccess) return;
    window.PageDataCache?.remove(booksCacheKey);
    await loadBookCatalog();
  });
  document
    .getElementById("nextBooksPage")
    ?.addEventListener("click", () => loadBookCatalog({ append: true }));
  document
    .getElementById("closeStudentHistoryModalBtn")
    ?.addEventListener("click", closeStudentHistoryModal);
  document
    .getElementById("bookCardGrid")
    ?.addEventListener("click", (event) => {
      const btn = event.target.closest(".book-view-details-btn[data-book-id]");
      if (btn?.dataset.bookId) {
        openStudentBookHistoryModal(btn.dataset.bookId);
      }
    });
  initializeBooksPage();
});

async function openStudentBookHistoryModal(bookId) {
  if (booksGraduatedAccess) {
    showToast("Borrowing history is unavailable because your enrollment is marked as graduated or transferred.", "error");
    return;
  }
  const studentModal = document.getElementById("studentHistoryModal");
  if (!studentModal) {
    if (typeof showToast === "function") {
      showToast("Modal element not found.", "error");
    }
    return;
  }

  studentModal.style.display = "flex";
  if (typeof lockBodyScroll === "function") lockBodyScroll();

  const historyContainer = document.getElementById("studentHistoryContent");
  if (historyContainer) {
    historyContainer.innerHTML = `
      <div class="book-history-loading" role="status">
        <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
        <span>Loading your borrowing history…</span>
      </div>
    `;
  }

  try {
    const {
      data: { user },
      error: authError,
    } = await window.supabaseClient.auth.getUser();
    if (authError || !user) throw new Error("Not authenticated");

    const { data: profile, error: profileError } = await window.supabaseClient
      .from("profiles")
      .select("id, full_name, email, photo_url, role, students(student_id), teachers(staff_id)")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;

    const { data: history, error } = await window.supabaseClient
      .from("book_borrowings")
      .select(`*, books ( title, book_code, description )`)
      .eq("book_id", bookId)
      .eq("borrower_id", user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    if (!historyContainer) return;

    const book =
      allCatalogBooks.find((item) => item.id === bookId) ||
      history?.[0]?.books ||
      {};
    const student = Array.isArray(profile.students)
      ? profile.students[0]
      : profile.students;
    const borrowerIdentity = getBorrowerIdentity(profile, student);
    const borrowerName = profile.full_name || profile.email || "User";
    const photoUrl = getSafeProfilePhotoUrl(profile.photo_url);
    const bookDetails = `
      <section class="book-history-book">
        <h4>${escapeHtml(book.title || "Book details")}</h4>
        ${book?.book_code ? `<p><strong>Book ID:</strong> ${escapeHtml(book.book_code)}</p>` : ""}
        <p><strong>Description:</strong> ${escapeHtml(book.description || "No description available.")}</p>
      </section>
      <section class="book-history-borrower" aria-label="Borrower profile">
        <img class="app-person-avatar" src="${escapeHtml(photoUrl)}" alt="" aria-hidden="true" data-fallback-avatar="true" />
        <span class="app-person-meta">
          <strong>${escapeHtml(borrowerName)}</strong>
          <small>${escapeHtml(profile.role || "User")}</small>
          ${borrowerIdentity ? `<small>${escapeHtml(borrowerIdentity.label)}: ${escapeHtml(borrowerIdentity.value)}</small>` : ""}
        </span>
      </section>
      <h4 class="book-history-section-title">Borrowing History</h4>
    `;

    if (!history || history.length === 0) {
      historyContainer.innerHTML = `${bookDetails}
        <div class="empty-state-card">
          <i class="fa-solid fa-book-open-reader empty-icon"></i>
          <p>You have no borrowing history for this book yet.</p>
        </div>`;
      return;
    }

    historyContainer.innerHTML = `${bookDetails}${history
      .map((record) => `
     <article class="book-history-record">
        <div><span>Borrowed</span><strong>${formatDate(record.borrow_date)}</strong></div>
        <div><span>Due date</span><strong>${formatDate(record.due_date)}</strong></div>
        <div><span>Returned</span><strong>${record.return_date ? formatDate(record.return_date) : "Not returned yet"}</strong></div>
        <div class="book-history-record-status"><span>Status</span><span class="status-${escapeHtml(record.status)}">${escapeHtml(record.status)}</span></div>
      </article>
    `).join("")}`;
  } catch (err) {
    console.error("Error loading student history:", err);
    if (historyContainer) {
      historyContainer.replaceChildren();
      const message = document.createElement("p");
      message.style.cssText = "text-align:center;color:#dc2626;padding:2rem;";
      message.textContent = booksErrorMessage(err, "history");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "book-view-details-btn";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => openStudentBookHistoryModal(bookId), { once: true });
      historyContainer.append(message, retry);
    }
  }
}

function getBorrowerIdentity(profile, student = null) {
  const role = String(profile?.role || "").toLowerCase();
  const teacher = Array.isArray(profile?.teachers)
    ? profile.teachers[0]
    : profile?.teachers;

  if (role === "student" && student?.student_id) {
    return { label: "Student ID", value: student.student_id };
  }
  if (role === "teacher" && teacher?.staff_id) {
    return { label: "Staff ID", value: teacher.staff_id };
  }
  return null;
}

function getSafeProfilePhotoUrl(photoUrl) {
  if (!photoUrl) return window.DEFAULT_PROFILE_AVATAR || "";
  try {
    const parsedPhotoUrl = new URL(photoUrl, window.location.href);
    if (
      ["https:", "http:"].includes(parsedPhotoUrl.protocol) ||
      photoUrl === window.DEFAULT_PROFILE_AVATAR
    ) {
      return parsedPhotoUrl.href;
    }
  } catch (error) {
    console.warn("Ignoring invalid profile photo URL:", error);
  }
  return window.DEFAULT_PROFILE_AVATAR || "";
}

function formatDate(dateString) {
  if (!dateString) return "-";
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return escapeHtml(dateString);

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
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

function closeStudentHistoryModal() {
  const studentModal = document.getElementById("studentHistoryModal");
  if (studentModal) {
    studentModal.style.display = "none";
  }
  if (typeof unLockBodyScroll === "function") {
    unLockBodyScroll();
  }
}

window.addEventListener("click", (e) => {
  const studentModal = document.getElementById("studentHistoryModal");
  if (studentModal && e.target === studentModal) {
    closeStudentHistoryModal();
  }
});
