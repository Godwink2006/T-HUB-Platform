/**
 * library-reports.js
 * Generates aggregated library inventory counts, borrowings, returns,
 * overdue items, and detailed book status tracking.
 */

document.addEventListener("DOMContentLoaded", async () => {
  const authCtx = await ReportsCommon.initAuth();
  if (!authCtx) return;

  const client = window.supabaseClient || supabaseClient;

  // DOM Elements
  const filterDepartment = document.getElementById("filterDepartment");
  const filterStatus = document.getElementById("filterStatus");
  const summaryBody = document.getElementById("librarySummaryBody");
  const detailBody = document.getElementById("libraryDetailBody");
  const detailCount = document.getElementById("detailRecordCount");

  let allBooksData = [];
  let displayedBooksData = [];
  let cachedSchoolProfile = null;

  // Populate lookups
  const lookups = await ReportsCommon.getLookups();
  ReportsCommon.populateSelect(filterDepartment, lookups.departments, {
    placeholder: "All Departments",
    valueKey: "id",
    labelKey: "name",
  });

  // Attach change listeners
  [filterDepartment, filterStatus].forEach((el) => {
    if (el) el.addEventListener("change", fetchAndRenderData);
  });

  // Initial Fetch
  await fetchAndRenderData();

  async function fetchAndRenderData() {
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
      const selectedStatus = filterStatus?.value;

      if (selectedDepartment) query = query.eq("department_id", selectedDepartment);

      const { data: books, error } = await query;
      if (error) throw error;

      if (!books || books.length === 0) {
        allBooksData = [];
        displayedBooksData = [];
        renderSummary([]);
        renderDetails([]);
        renderPrintSheet(cachedSchoolProfile || {});
        return;
      }

      // Fetch book borrowings
      const bookIds = books.map((b) => b.id);
      const { data: borrowings } = await client
        .from("book_borrowings")
        .select("id, book_id, borrower_id, borrow_date, due_date, return_date, status")
        .in("book_id", bookIds);

      const today = new Date().toISOString().split("T")[0];

      // Group borrowings by book_id
      const bookBorrowMap = new Map();
      let totalReturnedAll = 0;
      let totalOverdueAll = 0;

      (borrowings || []).forEach((b) => {
        if (!bookBorrowMap.has(b.book_id)) {
          bookBorrowMap.set(b.book_id, {
            borrowed: 0,
            returned: 0,
            overdue: 0,
          });
        }
        const counts = bookBorrowMap.get(b.book_id);
        const st = (b.status || "").toLowerCase();

        if (st === "returned") {
          counts.returned++;
          totalReturnedAll++;
        } else if (st === "overdue" || (st === "borrowed" && b.due_date && b.due_date < today)) {
          counts.overdue++;
          counts.borrowed++;
          totalOverdueAll++;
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

      // Filter by inventory status if selected
      let displayBooks = allBooksData;
      if (selectedStatus) {
        displayBooks = allBooksData.filter((b) => {
          if (selectedStatus === "available") return b.availableCopies > 0;
          if (selectedStatus === "borrowed") return b.borrowedCopies > 0;
          if (selectedStatus === "overdue") return b.overdueCopies > 0;
          return true;
        });
      }

      displayedBooksData = displayBooks;
      renderSummary(displayBooks, {
        totalReturnedAll,
        totalOverdueAll,
      });
      renderDetails(displayBooks);
      renderPrintSheet(cachedSchoolProfile || {});
    } catch (err) {
      console.error("Error fetching library reports:", err);
      if (summaryBody) {
        summaryBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load library metrics: ${ReportsCommon.escapeHTML(err.message)}</td></tr>`;
      }
      if (detailBody) {
        detailBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #dc2626; padding: 20px;">Failed to load catalog inventory.</td></tr>`;
      }
    }
  }

  function renderSummary(books, globals = {}) {
    if (!summaryBody) return;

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

    let totalCopiesSum = 0;
    let totalBorrowedSum = 0;
    let totalReturnedSum = 0;
    let totalOverdueSum = 0;
    let totalAvailableSum = 0;

    books.forEach((b) => {
      totalCopiesSum += b.totalCopies;
      totalBorrowedSum += b.borrowedCopies;
      totalReturnedSum += b.returnedCopies;
      totalOverdueSum += b.overdueCopies;
      totalAvailableSum += b.availableCopies;
    });

    summaryBody.innerHTML = `
      <tr>
        <td><strong>${ReportsCommon.formatNumber(totalCopiesSum)}</strong> <small style="color: #64748b;">(${books.length} titles)</small></td>
        <td><strong style="color: #854d0e;">${ReportsCommon.formatNumber(totalBorrowedSum)}</strong></td>
        <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(totalReturnedSum)}</strong></td>
        <td><strong style="color: #dc2626;">${ReportsCommon.formatNumber(totalOverdueSum)}</strong></td>
        <td><span class="status-badge available">${ReportsCommon.formatNumber(totalAvailableSum)}</span></td>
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

  function renderDetails(books) {
    if (!detailBody) return;

    if (detailCount) {
      detailCount.textContent = `${books.length} ${books.length === 1 ? "title" : "titles"}`;
    }

    if (!books || books.length === 0) {
      ReportsCommon.renderEmpty(detailBody, 7, "No books found matching the selected filters.");
      return;
    }

    detailBody.innerHTML = books
      .map((item) => {
        const title = item.title || "Untitled";
        const author = item.author || "Unknown";
        const department = item.departments?.name || "General";
        const status = item.derivedStatus || "available";

        return `
          <tr>
            <td><strong>${ReportsCommon.escapeHTML(title)}</strong></td>
            <td>${ReportsCommon.escapeHTML(author)}</td>
            <td>${ReportsCommon.escapeHTML(department)}</td>
            <td>${ReportsCommon.formatNumber(item.totalCopies)}</td>
            <td><strong style="color: #16a34a;">${ReportsCommon.formatNumber(item.availableCopies)}</strong></td>
            <td><strong style="color: #854d0e;">${ReportsCommon.formatNumber(item.borrowedCopies)}</strong></td>
            <td><span class="status-badge ${status}">${ReportsCommon.escapeHTML(status)}</span></td>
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
      if (!error && data) cachedSchoolProfile = data;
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
    const totals = books.reduce((sum, book) => {
      sum.copies += book.totalCopies;
      sum.available += book.availableCopies;
      sum.borrowed += book.borrowedCopies;
      sum.returned += book.returnedCopies;
      sum.overdue += book.overdueCopies;
      return sum;
    }, { copies: 0, available: 0, borrowed: 0, returned: 0, overdue: 0 });
    const schoolName = school.school_name || "School Library Report";
    const address = [school.address, school.city, school.country].filter(Boolean).join(", ");
    const logo = school.logo_url
      ? `<img class="libp-logo" src="${esc(school.logo_url)}" alt="${esc(schoolName)} logo">`
      : "";
    const departmentLabel = filterDepartment?.selectedOptions?.[0]?.text || "All Departments";
    const statusLabel = filterStatus?.selectedOptions?.[0]?.text || "All Inventory Statuses";
    const generatedAt = new Date().toLocaleString("en-US", {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
    const rows = books.length
      ? books.map((book) => `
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
          </tr>`).join("")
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
        ${[["Total copies", totals.copies, "total"], ["Available", totals.available, "available"], ["Borrowed", totals.borrowed, "borrowed"], ["Overdue", totals.overdue, "overdue"], ["Returned", totals.returned, "returned"]].map(([label, value, tone]) => `
          <div class="libp-metric ${tone}"><span>${label}</span><strong>${ReportsCommon.formatNumber(value)}</strong></div>`).join("")}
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
      Promise.all(images.map((img) => img.complete ? Promise.resolve() : new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      }))),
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

    const rows = allBooksData.map((b) => [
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
