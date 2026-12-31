(function () {
  "use strict";

  function resolveLegalBackDestination(fromParam = "", isSignedIn = false) {
    const normalized = String(fromParam || "").trim().toLowerCase();
    if (!isSignedIn) {
      return { href: "/index.html", label: "Back" };
    }
    if (normalized === "subscription") {
      return { href: "/html/subscription.html", label: "Back" };
    }
    if (normalized === "guide") {
      return { href: "/html/user-guide.html", label: "Back" };
    }
    return { href: "/html/settings.html", label: "Back" };
  }

  function matchesLegalClauseSearch(clauseText = "", query = "") {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return true;
    return String(clauseText || "").toLowerCase().includes(q);
  }

  function applyLegalClauseFilter(query = "") {
    const sections = Array.from(document.querySelectorAll(".lg-section"));
    const matchCountEl = document.getElementById("legalMatchCount");
    const clearBtn = document.getElementById("legalClearSearchBtn");
    const emptyEl = document.getElementById("legalSearchEmpty");

    const trimmed = String(query || "").trim();
    if (clearBtn) clearBtn.hidden = !trimmed;

    let visibleCount = 0;
    sections.forEach((sec) => {
      const matched = matchesLegalClauseSearch(sec.textContent || "", trimmed);
      sec.hidden = !matched;
      if (matched) visibleCount += 1;
    });

    if (matchCountEl) {
      matchCountEl.textContent = `${visibleCount} of ${sections.length} sections`;
    }
    if (emptyEl) {
      emptyEl.hidden = visibleCount > 0 || sections.length === 0;
    }
  }

  async function initLegalPage() {
    const backLink = document.getElementById("legalBackLink");
    const backLabel = document.getElementById("legalBackLabel");
    const accessChip = document.getElementById("legalAccessChip");
    const schoolNameEl = document.getElementById("legalSchoolName");
    const supportEl = document.getElementById("legalSupportContact");
    const supportKpiEl = document.getElementById("legalSupportKpi");
    const sigSchoolEl = document.getElementById("legalSigSchool");
    const sigPrincipalEl = document.getElementById("legalSigPrincipal");
    const sigDateEl = document.getElementById("legalSigDate");
    const signerInput = document.getElementById("legalSignerNameInput");
    const searchInput = document.getElementById("legalSearchInput");
    const clearSearchBtn = document.getElementById("legalClearSearchBtn");
    const resetEmptyBtn = document.getElementById("legalResetEmptyBtn");
    const copyPageBtn = document.getElementById("legalCopyLinkBtn");
    const backToTopBtn = document.getElementById("legalBackToTopBtn");

    if (sigDateEl && !sigDateEl.textContent.trim()) {
      sigDateEl.textContent = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    }

    searchInput?.addEventListener("input", () => {
      applyLegalClauseFilter(searchInput.value);
    });

    clearSearchBtn?.addEventListener("click", () => {
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      applyLegalClauseFilter("");
    });

    resetEmptyBtn?.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      applyLegalClauseFilter("");
    });

    signerInput?.addEventListener("input", () => {
      if (sigPrincipalEl) {
        sigPrincipalEl.textContent = signerInput.value.trim();
      }
    });

    const copyTextWithToast = async (text, toastMessage) => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          window.showToast?.(toastMessage, "success");
          return;
        }
      } catch {
        // Fallback notice below
      }
      window.showToast?.(text, "info");
    };

    copyPageBtn?.addEventListener("click", () => {
      const cleanUrl = `${window.location.origin}${window.location.pathname}`;
      void copyTextWithToast(cleanUrl, "Agreement link copied to clipboard.");
    });

    document.querySelector(".lg-sheet")?.addEventListener("click", (event) => {
      const copySecBtn = event.target.closest("[data-copy-legal]");
      if (!copySecBtn) return;
      const sectionId = copySecBtn.dataset.copyLegal;
      if (!sectionId) return;
      const anchorUrl = `${window.location.origin}${window.location.pathname}#${sectionId}`;
      void copyTextWithToast(anchorUrl, "Section link copied to clipboard.");
    });

    document.getElementById("legalTocNav")?.addEventListener("click", (event) => {
      const link = event.target.closest("a.lg-toc-link");
      if (!link) return;
      document
        .querySelectorAll("#legalTocNav .lg-toc-link")
        .forEach((item) => item.classList.remove("is-active"));
      link.classList.add("is-active");
    });

    backToTopBtn?.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    window.addEventListener(
      "scroll",
      () => {
        if (backToTopBtn) {
          backToTopBtn.hidden = window.scrollY < 320;
        }
      },
      { passive: true },
    );

    const params = new URLSearchParams(window.location.search);
    const fromParam = (params.get("from") || "").trim().toLowerCase();

    try {
      const runtimeCfg = window.getPlatformRuntimeConfig
        ? await window.getPlatformRuntimeConfig()
        : null;
      if (runtimeCfg) {
        const versionEl = document.getElementById("legalNoticeVersion");
        const maxUploadEl = document.getElementById("legalMaxUploadLabel");
        const supportSummary = [
          runtimeCfg.support_email,
          runtimeCfg.support_phone,
          runtimeCfg.support_hours,
        ]
          .filter(Boolean)
          .join(" · ");
        if (supportSummary) {
          if (supportEl) supportEl.textContent = supportSummary;
          if (supportKpiEl) supportKpiEl.textContent = runtimeCfg.support_email || supportSummary;
        }
        if (versionEl && runtimeCfg.legal_notice_version) {
          versionEl.textContent = `Beta Pilot · v${runtimeCfg.legal_notice_version}`;
        }
        if (maxUploadEl && runtimeCfg.default_max_upload_mb) {
          maxUploadEl.textContent = `${runtimeCfg.default_max_upload_mb} MB`;
        }
        document.querySelectorAll("[data-platform-name]").forEach((el) => {
          el.textContent = runtimeCfg.platform_name || "T-HUB Platform";
        });
        window.applyPlatformBrandingToDocument?.(runtimeCfg);
      }

      const authCtx = await window.getAuthContext?.();
      if (authCtx?.user && authCtx?.profile) {
        const dest = resolveLegalBackDestination(fromParam, true);
        if (backLink && backLabel) {
          backLink.href = dest.href;
          backLabel.textContent = dest.label;
        }
        if (accessChip) {
          accessChip.classList.add("is-signed-in");
          accessChip.innerHTML =
            '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Signed In View';
        }

        const schoolId = authCtx.profile.school_id;
        if (schoolId && window.supabaseClient) {
          const [schoolRes, settingsRes] = await Promise.all([
            window.supabaseClient
              .from("schools")
              .select("school_name")
              .eq("id", schoolId)
              .maybeSingle(),
            window.supabaseClient
              .from("cp_platform_settings")
              .select("*")
              .eq("id", "global")
              .maybeSingle(),
          ]);

          const schoolName = schoolRes.data?.school_name;
          if (schoolName) {
            if (schoolNameEl) schoolNameEl.textContent = schoolName;
            if (sigSchoolEl) sigSchoolEl.textContent = schoolName;
          }

          const row = settingsRes.data || runtimeCfg;
          const contact = [row?.support_email, row?.support_phone, row?.support_hours]
            .filter(Boolean)
            .join(" · ");
          if (contact) {
            if (supportEl) supportEl.textContent = contact;
            if (supportKpiEl) supportKpiEl.textContent = row?.support_email || contact;
          }
        }
      }
    } catch (error) {
      console.warn("Could not resolve optional legal context:", error);
    }

    applyLegalClauseFilter("");
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initLegalPage);
  }
})();
