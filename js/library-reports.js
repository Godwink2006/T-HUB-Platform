/**
 * library-reports.js
 * Generates aggregated library inventory counts, borrowings, returns,
 * overdue items, and detailed book status tracking.
 */

function getSafeLibraryReportLogoUrl(url) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? trimmed : "";
  } catch {
    return "";
  }
}

function filterLibraryReportBooks(books = [], filters = {}) {
  const normalized = typeof filters === "string" ? { query: filters } : filters || {};
  const query = String(normalized.query || "").trim().toLowerCase();
  const statusFilter = String(normalized.status || "").trim().toLowerCase();

  return (Array.isArray(books) ? books : []).filter((b) => {
    if (statusFilter === "available" && (Number(b?.availableCopies) || 0) <= 0) return false;
    if (statusFilter === "borrowed" && (Number(b?.borrowedCopies) || 0) <= 0) return false;
    if (statusFilter === "overdue" && (Number(b?.overdueCopies) || 0) <= 0) return false;

    if (!query) return true;

    const searchable = [
      b?.title,
      b?.author,
      b?.book_code,
      b?.shelf_location,
      b?.departments?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return searchable.includes(query);
  });
}

function summarizeLibraryReportBooks(books = []) {
  const rows = Array.isArray(books) ? books : [];
  const titleCount = rows.length;
  let totalCopiesSum = 0;
  let totalAvailableSum = 0;
  let totalBorrowedSum = 0;
  let totalReturnedSum = 0;
  let totalOverdueSum = 0;
  let overdueTitleCount = 0;

  rows.forEach((b) => {
    totalCopiesSum += Number(b?.totalCopies) || 0;
    totalAvailableSum += Number(b?.availableCopies) || 0;
    totalBorrowedSum += Number(b?.borrowedCopies) || 0;
    totalReturnedSum += Number(b?.returnedCopies) || 0;
    const overdueCopies = Number(b?.overdueCopies) || 0;
    totalOverdueSum += overdueCopies;
    if (overdueCopies > 0) overdueTitleCount += 1;
  });

  const availabilityRate =
    totalCopiesSum > 0 ? Math.round((totalAvailableSum / totalCopiesSum) * 100) : 0;

  return {
    titleCount,
    totalCopiesSum,
    totalAvailableSum,
    totalBorrowedSum,
    totalReturnedSum,
    totalOverdueSum,
    overdueTitleCount,
    availabilityRate,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;
  const PAGE_SIZE = 50;

  // DOM Elements
  const searchInput = document.getElementById("librarySearchInput");
  const filterDepartment = document.getElementById("filterDepartment");
  const filterStatus = document.getElementById("filterStatus");
  const clearFiltersBtn = document.getElementById("clearLibraryReportFiltersBtn");
  const scopeChip = document.getElementById("lrScopeChip");

  const kpiTotalCopiesEl = document.getElementById("lrKpiTotalCopies");
  const kpiTitlesSubEl = document.getElementById("lrKpiTitlesSub");
  const kpiAvailableEl = document.getElementById("lrKpiAvailable");
  const kpiAvailableSubEl = document.getElementById("lrKpiAvailableSub");
  const kpiBorrowedEl = document.getElementById("lrKpiBorrowed");
  const kpiReturnedSubEl = document.getElementById("lrKpiReturnedSub");
  const kpiOverdueEl = document.getElementById("lrKpiOverdue");
  const kpiOverdueSubEl = document.getElementById("lrKpiOverdueSub");

  const summaryBody = document.getElementById("librarySummaryBody");
  const detailBody = document.getElementById("libraryDetailBody");
  const detailCount = document.getElementById("detailRecordCount");
  const detailFooter = document.getElementById("libraryDetailSummaryFooter");
  const prevPageBtn = document.getElementById("lrPrevPageBtn");
  const nextPageBtn = document.getElementById("lrNextPageBtn");
  const pageLabel = document.getElementById("lrPageLabel");

  let allBooksData = [];
  let displayedBooksData = [];
  let cachedSchoolProfile = null;
  let currentPage = 0;

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterDepartment, lookups.departments, {
    placeholder: "All Departments",
    valueKey: "id",
    labelKey: "name",
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshLibraryReportsBtn", async () => {
      cachedSchoolProfile = null;
      await fetchAndRenderData();
    });
  }

  // Attach change listeners
  if (filterDepartment) {
    filterDepartment.addEventListener("change", fetchAndRenderData);
  }
  if (filterStatus) {
    filterStatus.addEventListener("change", () => {
      currentPage = 0;
      applyLocalFiltersAndRender();
    });
  }
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentPage = 0;
      applyLocalFiltersAndRender();
    });
  }
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", async () => {
      if (searchInput) searchInput.value = "";
      if (filterDepartment) filterDepartment.value = "";
      if (filterStatus) filterStatus.value = "";
      currentPage = 0;
      await fetchAndRenderData();
    });
  }
  if (prevPageBtn) {
    prevPageBtn.addEventListener("click", () => {
      if (currentPage > 0) {
        currentPage -= 1;
        renderDetails(displayedBooksData);
      }
    });
  }
  if (nextPageBtn) {
    nextPageBtn.addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(displayedBooksData.length / PAGE_SIZE));
      if (currentPage + 1 < totalPages) {
        currentPage += 1;
        renderDetails(displayedBooksData);
      }
    });
  }

  // Initial Fetch
  await fetchAndRenderData();

  function syncClearButton() {
    if (!clearFiltersBtn) return;
    const hasFilter = Boolean(
      searchInput?.value.trim() || filterDepartment?.value || filterStatus?.value,
    );
    clearFiltersBtn.hidden = !hasFilter;
  }

  function updateScopeAndMeta(visibleBooks) {
    const deptLabel = filterDepartment?.value
      ? filterDepartment.selectedOptions?.[0]?.text || "Selected Department"
      : "All Departments";
    const statusLabel = filterStatus?.value
      ? filterStatus.selectedOptions?.[0]?.text || "Filtered Inventory"
      : "All Inventory";
    if (scopeChip) {
      scopeChip.textContent = `${deptLabel} · ${statusLabel}`;
    }

    const summary = summarizeLibraryReportBooks(visibleBooks);
    if (kpiTotalCopiesEl) {
      kpiTotalCopiesEl.textContent = ReportsCommon.formatNumber(summary.totalCopiesSum);
    }
    if (kpiTitlesSubEl) {
      kpiTitlesSubEl.textContent = `${ReportsCommon.formatNumber(summary.titleCount)} ${summary.titleCount === 1 ? "title" : "titles"} in catalog`;
    }
    if (kpiAvailableEl) {
      kpiAvailableEl.textContent = ReportsCommon.formatNumber(summary.totalAvailableSum);
    }
    if (kpiAvailableSubEl) {
      kpiAvailableSubEl.textContent = `${summary.availabilityRate}% copies ready on shelf`;
    }
    if (kpiBorrowedEl) {
      kpiBorrowedEl.textContent = ReportsCommon.formatNumber(summary.totalBorrowedSum);
    }
    if (kpiReturnedSubEl) {
      kpiReturnedSubEl.textContent = `${ReportsCommon.formatNumber(summary.totalReturnedSum)} returned copies logged`;
    }
    if (kpiOverdueEl) {
      kpiOverdueEl.textContent = ReportsCommon.formatNumber(summary.totalOverdueSum);
    }
    if (kpiOverdueSubEl) {
      kpiOverdueSubEl.textContent = `${ReportsCommon.formatNumber(summary.overdueTitleCount)} ${summary.overdueTitleCount === 1 ? "title" : "titles"} with overdue items`;
    }

    if (detailFooter) {
      const totalTitles = summary.titleCount;
      const totalPages = Math.max(1, Math.ceil(totalTitles / PAGE_SIZE));
      const safePage = Math.min(currentPage, totalPages - 1);
      const start = totalTitles > 0 ? safePage * PAGE_SIZE + 1 : 0;
      const end = Math.min(totalTitles, (safePage + 1) * PAGE_SIZE);
      detailFooter.textContent = `Showing ${ReportsCommon.formatNumber(start)}–${ReportsCommon.formatNumber(end)} of ${ReportsCommon.formatNumber(totalTitles)} ${totalTitles === 1 ? "title" : "titles"} across ${ReportsCommon.formatNumber(summary.totalCopiesSum)} total copies.`;
    }
  }

  function applyLocalFiltersAndRender() {
    syncClearButton();
    displayedBooksData = filterLibraryReportBooks(allBooksData, {
      query: searchInput?.value || "",
      status: filterStatus?.value || "",
    });

    const totalPages = Math.max(1, Math.ceil(displayedBooksData.length / PAGE_SIZE));
    if (currentPage >= totalPages) {
      currentPage = Math.max(0, totalPages - 1);
    }

    updateScopeAndMeta(displayedBooksData);
    renderSummary(displayedBooksData);
    renderDetails(displayedBooksData);
    renderPrintSheet(cachedSchoolProfile || {});
  }

  async function fetchAndRenderData() {
    syncClearButton();
    currentPage = 0;
    ReportsCommon.renderLoading(summaryBody, 6, "Loading library metrics...");
    ReportsCommon.renderLoading(detailBody, 7, "Loading book catalog...");

    try {
      let query = client
        .from("books")
        .select(
          `
          id,
          title,
          author,
          book_code,
          total_copies,
          shelf_location,
          status,
          department_id,
          departments (
            id,
            name
          )
        `,
        )
        .order("title", { ascending: true });

      const selectedDepartment = filterDepartment?.value;

      if (selectedDepartment) query = query.eq("department_id", selectedDepartment);

      const { data: books, error } = await query;
      if (error) throw error;

      if (!books || books.length === 0) {
        allBooksData = [];
        applyLocalFiltersAndRender();
        return;
      }

      // Fetch book borrowings in batched 100-book parallel chunks
      const bookIds = books.map((b) => b.id);
      const borrowBatches = [];
      for (let i = 0; i < bookIds.length; i += 100) {
        borrowBatches.push(
          client
            .from("book_borrowings")
            .select("id, book_id, borrower_id, borrow_date, due_date, return_date, status")
            .in("book_id", bookIds.slice(i, i + 100)),
        );
      }
      const borrowResults = await Promise.all(borrowBatches);
      const borrowings = [];
      for (const res of borrowResults) {
        if (res.error) {
          console.warn("Could not load book borrowings batch:", res.error);
        } else if (res.data) {
          borrowings.push(...res.data);
        }
      }

      const today = new Date().toISOString().split("T")[0];

      // Group borrowings by book_id
      const bookBorrowMap = new Map();
      borrowings.forEach((b) => {
        if (!bookBorrowMap.has(b.book_id)) {
          bookBorrowMap.set(b.book_id, {
            borrowed: 0,
            returned: 0,
            overdue: 0,
          });
        }
        const counts = bookBorrowMap.get(b.book_id);
        const st = String(b.status || "").trim().toLowerCase();

        if (st === "returned") {
          counts.returned++;
        } else if (st === "overdue" || (st === "borrowed" && b.due_date && b.due_date < today)) {
          counts.overdue++;
          counts.borrowed++;
        } else if (st === "borrowed") {
          counts.borrowed++;
        }
      });

      // Combine book stats
      allBooksData = books.map((b) => {
        const counts = bookBorrowMap.get(b.id) || {
          borrowed: 0,
          returned: 0,
          overdue: 0,
        };
        const totalCopies = Number(b.total_copies) || 0;
        const availableCopies = Math.max(0, totalCopies - counts.borrowed);

        let derivedStatus = "available";
        if (availableCopies === 0 && totalCopies > 0) derivedStatus = "borrowed";
        if (counts.overdue > 0) derivedStatus = "overdue";

        return {
          ...b,
          totalCopies,
          availableCopies,
          borrowedCopies: counts.borrowed,
          returnedCopies: counts.returned,
          overdueCopies: counts.overdue,
          derivedStatus,
        };
      });

      applyLocalFiltersAndRender();
    } catch (err) {
      console.error("Error fetching library reports:", err);
      allBooksData = [];
      displayedBooksData = [];
      updateScopeAndMeta([]);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load library metrics: ${ReportsCommon.escapeHTML(err.message)}</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load catalog inventory.</td></tr>`;
      }
    }
  }

  function renderSummary(books) {
    if (!summaryBody) return;

    const summary = summarizeLibraryReportBooks(books);

    if (!books || books.length === 0) {
      summaryBody.innerHTML = `
        <tr>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>0</td>
          <td>
            <button type="button" class="librarys-report-actions-btn btn-print" data-report-fn="printLibraryReport">
              <i class="fa-solid fa-print"></i> Print
            </button>
            <button type="button" class="librarys-report-actions-btn btn-excel" data-report-fn="exportLibraryReport">
              <i class="fa-solid fa-file-excel"></i> Export Excel
            </button>
          </td>
        </tr>
      `;
      return;
    }

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(summary.totalCopiesSum)}</strong> <small style="color: #64748b;">(${ReportsCommon.formatNumber(summary.titleCount)} titles)</small></td>
        <td><strong style="color: #854d0e;">${ReportsCommon.formatNumber(summary.totalBorrowedSum)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(summary.totalReturnedSum)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(summary.totalOverdueSum)}</strong></td>
        <td><span class="status-badge available">${ReportsCommon.formatNumber(summary.totalAvailableSum)}</span></td>
        <td>
          <button type="button" class="librarys-report-actions-btn btn-print" title="Print Report" data-report-fn="printLibraryReport">
            <i class="fa-solid fa-print"></i> Print
          </button>
          <button type="button" class="librarys-report-actions-btn btn-pdf" title="Export PDF" data-report-fn="printLibraryReport">
            <i class="fa-solid fa-file-pdf"></i> PDF
          </button>
          <button type="button" class="librarys-report-actions-btn btn-excel" title="Export Excel" data-report-fn="exportLibraryReport">
            <i class="fa-solid fa-file-excel"></i> Excel
          </button>
        </td>
      </tr>
    `;
  }

  function updatePaginationControls(totalTitles) {
    const totalPages = Math.max(1, Math.ceil(totalTitles / PAGE_SIZE));
    const displayPage = Math.min(currentPage + 1, totalPages);
    if (pageLabel) pageLabel.textContent = `Page ${displayPage} of ${totalPages}`;
    if (prevPageBtn) prevPageBtn.disabled = currentPage <= 0;
    if (nextPageBtn) nextPageBtn.disabled = currentPage + 1 >= totalPages;
  }

  function renderDetails(books) {
    if (!detailBody) return;

    const totalTitles = Array.isArray(books) ? books.length : 0;
    if (detailCount) {
      detailCount.textContent = `${ReportsCommon.formatNumber(totalTitles)} ${totalTitles === 1 ? "title" : "titles"}`;
    }

    updatePaginationControls(totalTitles);
    updateScopeAndMeta(books);

    if (!books || totalTitles === 0) {
      ReportsCommon.renderEmpty(detailBody, 7, "No books found matching the selected filters.");
      return;
    }

    const pageBooks = books.slice(
      currentPage * PAGE_SIZE,
      (currentPage + 1) * PAGE_SIZE,
    );
    const esc = ReportsCommon.escapeHTML;

    detailBody.innerHTML = pageBooks
      .map((item) => {
        const title = item.title || "Untitled";
        const metaText = [item.book_code, item.shelf_location ? `Shelf ${item.shelf_location}` : ""]
          .filter(Boolean)
          .join(" · ");
        const author = item.author || "Unknown";
        const department = item.departments?.name || "General";
        const status = item.derivedStatus || "available";
        const availClass =
          item.availableCopies > 0 ? " lr-copy-pill--available" : " lr-copy-pill--zero";
        const borrowClass =
          item.borrowedCopies > 0 ? " lr-copy-pill--borrowed" : " lr-copy-pill--zero";

        return `
          <tr>
            <td>
              <div class="lr-book-cell">
                <strong class="lr-book-title">${esc(title)}</strong>
                ${metaText ? `<span class="lr-book-meta">${esc(metaText)}</span>` : ""}
              </div>
            </td>
            <td>${esc(author)}</td>
            <td><span class="lr-dept-pill">${esc(department)}</span></td>
            <td><span class="lr-copy-pill">${ReportsCommon.formatNumber(item.totalCopies)}</span></td>
            <td><span class="lr-copy-pill${availClass}">${ReportsCommon.formatNumber(item.availableCopies)}</span></td>
            <td><span class="lr-copy-pill${borrowClass}">${ReportsCommon.formatNumber(item.borrowedCopies)}</span></td>
            <td><span class="status-badge ${esc(status)}">${esc(status)}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  async function getSchoolProfileForPrint() {
    if (cachedSchoolProfile) return cachedSchoolProfile;
    const schoolId = authCtx?.schoolId || authCtx?.profile?.school_id;
    try {
      let query = client
        .from("schools")
        .select("school_name, school_motto, logo_url, address, city, country");
      query = schoolId ? query.eq("id", schoolId) : query.limit(1);
      const { data, error } = await query.maybeSingle();
      if (!error && data) {
        cachedSchoolProfile = data;
        const safeLogoUrl = getSafeLibraryReportLogoUrl(data.logo_url);
        if (safeLogoUrl) {
          const preload = new Image();
          preload.src = safeLogoUrl;
        }
      }
    } catch (err) {
      console.warn("Could not load school profile for library print:", err);
    }
    return cachedSchoolProfile || {};
  }

  function renderPrintSheet(school = {}) {
    const sheet = document.getElementById("libraryPrintSheet");
    if (!sheet) return;

    const esc = ReportsCommon.escapeHTML;
    const books = displayedBooksData;
    const summary = summarizeLibraryReportBooks(books);
    const schoolName = school.school_name || "School Library Report";
    const address = [school.address, school.city, school.country].filter(Boolean).join(", ");
    const safeLogoUrl = getSafeLibraryReportLogoUrl(school.logo_url);
    const logo = safeLogoUrl
      ? `<img class="libp-logo" src="${esc(safeLogoUrl)}" alt="${esc(schoolName)} logo">`
      : "";
    const departmentLabel = filterDepartment?.selectedOptions?.[0]?.text || "All Departments";
    const statusLabel = filterStatus?.selectedOptions?.[0]?.text || "All Inventory Statuses";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const rows = books.length
      ? books
          .map(
            (book) => `
          <tr>
            <td><strong>${esc(book.title || "Untitled")}</strong>${book.book_code ? `<small>${esc(book.book_code)}</small>` : ""}</td>
            <td>${esc(book.author || "Unknown")}</td>
            <td>${esc(book.departments?.name || "General")}</td>
            <td class="libp-number">${ReportsCommon.formatNumber(book.totalCopies)}</td>
            <td class="libp-number">${ReportsCommon.formatNumber(book.availableCopies)}</td>
            <td class="libp-number">${ReportsCommon.formatNumber(book.borrowedCopies)}</td>
            <td class="libp-number">${ReportsCommon.formatNumber(book.returnedCopies)}</td>
            <td class="libp-number">${ReportsCommon.formatNumber(book.overdueCopies)}</td>
            <td><span class="libp-status ${esc(book.derivedStatus)}">${esc(book.derivedStatus)}</span></td>
          </tr>`,
          )
          .join("")
      : `<tr><td colspan="9" class="libp-empty">No books found matching the selected filters.</td></tr>`;

    sheet.innerHTML = `
      <header class="libp-header">
        <div class="libp-brand">${logo}<div><h1>${esc(schoolName)}</h1>
          ${school.school_motto ? `<p class="libp-motto">${esc(school.school_motto)}</p>` : ""}
          ${address ? `<p>${esc(address)}</p>` : ""}</div></div>
        <div class="libp-report-title"><span>Library report</span><h2>Inventory &amp; Borrowing</h2><p>Generated ${esc(generatedAt)}</p></div>
      </header>
      <section class="libp-meta">
        <div><span>Department</span><strong>${esc(departmentLabel)}</strong></div>
        <div><span>Inventory status</span><strong>${esc(statusLabel)}</strong></div>
        <div><span>Titles shown</span><strong>${ReportsCommon.formatNumber(books.length)}</strong></div>
      </section>
      <section class="libp-summary">
        ${[
          ["Total copies", summary.totalCopiesSum, "total"],
          ["Available", summary.totalAvailableSum, "available"],
          ["Borrowed", summary.totalBorrowedSum, "borrowed"],
          ["Overdue", summary.totalOverdueSum, "overdue"],
          ["Returned", summary.totalReturnedSum, "returned"],
        ]
          .map(
            ([label, value, tone]) => `
          <div class="libp-metric ${tone}"><span>${label}</span><strong>${ReportsCommon.formatNumber(value)}</strong></div>`,
          )
          .join("")}
      </section>
      <section class="libp-catalog"><div class="libp-section-heading"><h3>Catalog &amp; borrowing details</h3><span>${ReportsCommon.formatNumber(books.length)} ${books.length === 1 ? "title" : "titles"}</span></div>
        <table class="libp-table"><thead><tr><th>Book title</th><th>Author</th><th>Department</th><th>Total</th><th>Available</th><th>Borrowed</th><th>Returned</th><th>Overdue</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
      </section>
      <footer class="libp-footer"><span>Prepared from the school library records</span><span>Authorized signature &amp; date ____________________</span></footer>`;
  }

  function waitForPrintImages(container, timeoutMs = 2500) {
    const images = [...(container?.querySelectorAll("img") || [])];
    if (!images.length) return Promise.resolve();
    return Promise.race([
      Promise.all(
        images.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                img.addEventListener("load", resolve, { once: true });
                img.addEventListener("error", resolve, { once: true });
              }),
        ),
      ),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  getSchoolProfileForPrint().then((school) => renderPrintSheet(school));
  window.addEventListener("beforeprint", () => renderPrintSheet(cachedSchoolProfile || {}));
  window.printLibraryReport = async function () {
    const school = await getSchoolProfileForPrint();
    renderPrintSheet(school);
    await waitForPrintImages(document.getElementById("libraryPrintSheet"));
    window.print();
  };

  // Global Excel Export
  window.exportLibraryReport = function () {
    const headers = [
      "Book Title",
      "Author",
      "Department",
      "Shelf Location",
      "Total Copies",
      "Available Copies",
      "Currently Borrowed",
      "Returned Copies",
      "Overdue Copies",
      "Status",
    ];

    const rows = displayedBooksData.map((b) => [
      b.title || "Untitled",
      b.author || "Unknown",
      b.departments?.name || "General",
      b.shelf_location || "N/A",
      b.totalCopies,
      b.availableCopies,
      b.borrowedCopies,
      b.returnedCopies,
      b.overdueCopies,
      b.derivedStatus,
    ]);

    ReportsCommon.exportToCSV("Library_Report", headers, rows);
  };
});
