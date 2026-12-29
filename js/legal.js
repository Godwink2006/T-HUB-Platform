(function () {
  "use strict";

  async function initLegalPage() {
    const backLink = document.getElementById("legalBackLink");
    const backLabel = document.getElementById("legalBackLabel");
    const schoolNameEl = document.getElementById("legalSchoolName");
    const supportEl = document.getElementById("legalSupportContact");
    const sigSchoolEl = document.getElementById("legalSigSchool");
    const sigDateEl = document.getElementById("legalSigDate");

    if (sigDateEl && !sigDateEl.textContent.trim()) {
      sigDateEl.textContent = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    }

    const params = new URLSearchParams(window.location.search);
    const fromParam = (params.get("from") || "").trim().toLowerCase();

    try {
      const authCtx = await window.getAuthContext?.();
      if (authCtx?.user && authCtx?.profile) {
        if (backLink && backLabel) {
          if (fromParam === "subscription") {
            backLink.href = "/html/subscription.html";
            backLabel.textContent = "Back to Subscription";
          } else if (fromParam === "guide") {
            backLink.href = "/html/user-guide.html";
            backLabel.textContent = "Back to User Guide";
          } else {
            backLink.href = "/html/settings.html";
            backLabel.textContent = "Back to Settings";
          }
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
              .select("support_email")
              .eq("id", "global")
              .maybeSingle(),
          ]);

          const schoolName = schoolRes.data?.school_name;
          if (schoolName) {
            if (schoolNameEl) schoolNameEl.textContent = schoolName;
            if (sigSchoolEl) sigSchoolEl.textContent = schoolName;
          }

          if (supportEl && settingsRes.data?.support_email) {
            supportEl.textContent = settingsRes.data.support_email;
          }
        }
      }
    } catch (error) {
      console.warn("Could not resolve optional legal context:", error);
    }
  }

  document.addEventListener("DOMContentLoaded", initLegalPage);
})();
