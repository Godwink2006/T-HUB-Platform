import { createClient } from "jsr:@supabase/supabase-js@2";

function getCorsHeaders(request: Request): Record<string, string> | null {
  const allowlist = new Set<string>();
  for (const part of (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",")) {
    const raw = part.trim();
    if (!raw || raw === "*") continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowlist.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  const base = {
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (allowlist.size === 0) {
    return { ...base, "Access-Control-Allow-Origin": "*" };
  }
  const requestOrigin = request.headers.get("Origin");
  if (!requestOrigin) return { Vary: "Origin" };
  try {
    const parsed = new URL(requestOrigin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const normalized = parsed.origin.toLowerCase();
    return allowlist.has(normalized)
      ? { ...base, "Access-Control-Allow-Origin": normalized, Vary: "Origin" }
      : null;
  } catch {
    return null;
  }
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const SCHOOL_DOMAIN = "gmail.com";

Deno.serve(async (request) => {
  const corsHeaders = getCorsHeaders(request);
  if (!corsHeaders) {
    return request.method === "OPTIONS"
      ? new Response(null, { status: 403, headers: { Vary: "Origin" } })
      : Response.json(
          { success: false, message: "Origin not allowed." },
          { status: 403, headers: { Vary: "Origin" } },
        );
  }
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authorization = request.headers.get("Authorization");

    if (!authorization) {
      return Response.json(
        { success: false, message: "Missing authorization header." },
        { status: 401, headers: corsHeaders }
      );
    }

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
    });

    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Verify caller authentication
    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return Response.json(
        { success: false, message: "Invalid session." },
        { status: 401, headers: corsHeaders }
      );
    }

    // Verify caller privileges
    const { data: adminProfile, error: adminError } = await adminClient
      .from("profiles")
      .select("role,status,school_id") // <--- ADD school_id HERE
      .eq("id", user.id)
      .single();

    if (adminError || !adminProfile) {
      return Response.json(
        { success: false, message: "Admin profile not found." },
        { status: 404, headers: corsHeaders }
      );
    }

    if (adminProfile.status !== "active" || adminProfile.role !== "admin") {
      return Response.json(
        { success: false, message: "Permission denied. Admin access required." },
        { status: 403, headers: corsHeaders }
      );
    }

    if (!adminProfile.school_id) {
  return Response.json(
    { success: false, message: "Admin is not associated with a school." },
    { status: 400, headers: corsHeaders }
  );
}

const { data: schoolIsActive, error: schoolStatusError } =
  await authClient.rpc("is_school_active", {
    target_school_id: adminProfile.school_id,
  });

if (schoolStatusError) {
  console.error("Could not verify school status:", schoolStatusError.message);
  return Response.json(
    { success: false, message: "Could not verify the school's status. Try again." },
    { status: 503, headers: corsHeaders }
  );
}

if (schoolIsActive !== true) {
  return Response.json(
    { success: false, message: "This school is inactive. User updates are unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    const body = await request.json();
    const { userId, full_name, phone_number, role, status, photoUrl } = body;

    // 1. User ID check
    if (!userId) {
      return Response.json(
        { success: false, message: "User ID is required for updating." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 2. Validate Full Name
    const fullName = (full_name ?? "").trim();
    if (!fullName || fullName.length < 3 || fullName.length > 100) {
      return Response.json(
        { success: false, message: "Invalid full name length (3-100 characters required)." },
        { status: 400, headers: corsHeaders }
      );
    }

    const words = fullName.split(/\s+/);
    if (words.length < 2 || words.length > 4) {
      return Response.json(
        { success: false, message: "Full name must contain 2 to 4 words." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 3. Validate Phone Number (Liberian Format)
    const phoneNumber = (phone_number ?? "").trim();
    if (!phoneNumber || !/^(077|088)\d{7}$/.test(phoneNumber)) {
      return Response.json(
        {
          success: false,
          message: "Invalid phone number: Must start with 077 or 088 and contain 10 digits.",
        },
        { status: 400, headers: corsHeaders }
      );
    }

    // 4. Check for existing phone number on ANOTHER user
    const { data: existingPhone } = await adminClient
      .from("profiles")
      .select("id")
      .eq("phone_number", phoneNumber)
      .neq("id", userId)
      .maybeSingle();

    if (existingPhone) {
      return Response.json(
        { success: false, message: "Phone number is already in use by another user." },
        { status: 409, headers: corsHeaders }
      );
    }

    // 5. Validate Role & Status
    const allowedRoles = ["admin", "teacher", "receptionist", "accountant", "librarian"];
    const userRole = (role ?? "").trim().toLowerCase();
    const userStatus = (status ?? "").trim().toLowerCase();

    if (!allowedRoles.includes(userRole) || !["active", "inactive"].includes(userStatus)) {
      return Response.json(
        { success: false, message: "Invalid role or status provided." },
        { status: 400, headers: corsHeaders }
      );
    }
// 6. Singleton Active Role Validation (Scoped to School)
    const SINGLETON_ROLES = ["admin", "librarian", "receptionist", "accountant"];
    if (SINGLETON_ROLES.includes(userRole) && userStatus === "active") {
      const { data: activeRoleHolder } = await adminClient
        .from("profiles")
        .select("id")
        .eq("school_id", adminProfile.school_id) // <--- CRITICAL FIX
        .eq("role", userRole)
        .eq("status", "active")
        .neq("id", userId) // Ensures updating the same user won't trigger the error
        .maybeSingle();

      if (activeRoleHolder) {
        return Response.json(
          {
            success: false,
            message: `An active ${userRole} already exists in your school. Please deactivate the current ${userRole} first.`,
          },
          { status: 400, headers: corsHeaders }
        );
      }
    }

  const { error: dbError } = await adminClient
      .from("profiles")
      .update({
        full_name: fullName,
        phone_number: phoneNumber,
        role: userRole,
        status: userStatus,
        photo_url: photoUrl,
      })
      .eq("id", userId)
      .eq("school_id", adminProfile.school_id);

    if (dbError) {
      // LOG EXACT POSTGRES ERROR DETAILS TO DENO LOGS
      console.log("Database Update Error Raw:", JSON.stringify(dbError, null, 2));

      // Check PostgreSQL error code or message
      if (
        dbError.code === "23505" || 
        (dbError.message && dbError.message.includes("unique_active_singleton_roles")) ||
        (dbError.details && dbError.details.includes("unique_active_singleton_roles"))
      ) {
        return Response.json(
          {
            success: false,
            message: `An active ${userRole} already exists in your school. Please deactivate them first.`,
          },
          { status: 400, headers: corsHeaders }
        );
      }

      return Response.json(
        { success: false, message: dbError.message || "Database update failed." },
        { status: 400, headers: corsHeaders }
      );
    }
    return Response.json(
      { success: true, message: "User profile updated successfully." },
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    return Response.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Internal server error.",
      },
      { status: 500, headers: corsHeaders }
    );
  }
});
