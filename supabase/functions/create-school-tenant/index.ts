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

  const { data: { user }, error: authError } = await authClient.auth.getUser();
console.log("Authenticated User ID from JWT:", user?.id);

    if (authError || !user) {
      return Response.json(
        { success: false, message: "Invalid session." },
        { status: 401, headers: corsHeaders }
      );
    }

    // 2. Verify Super-Admin Status via cp_admins table
    const { data: cpAdmin, error: cpError } = await adminClient
      .from("cp_admins")
      .select("role, status")
      .eq("id", user.id)
      .maybeSingle();

   console.log("CP Admin Query Result:", { cpAdmin, cpError });

if (cpError || !cpAdmin || cpAdmin.status !== "active" || cpAdmin.role !== "super-admin") {
  return Response.json(
    { success: false, message: `Access denied. Reason: ${cpError?.message || "Not a super-admin"}` },
    { status: 403, headers: corsHeaders }
  );
}

    // 3. Parse Request Body
    const body = await request.json();
    const {
      school_name,
      school_motto,
      code,
      email,
      phone_number,
      alternative_phone,
      address,
      city,
      country,
      website,
      logo,
logo_url,
      principal_name,
      principal_email,
      principal_phone,
      school_type,
      education_level,
      plan,
      admin_password,
    } = body;

    const schoolName = (school_name ?? "").trim();
    const principalEmail = (principal_email ?? email ?? "").trim().toLowerCase();
    const adminPassword = admin_password ?? "Temporary123!";

    if (!schoolName) {
      return Response.json(
        { success: false, message: "School name is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (!principalEmail) {
      return Response.json(
        { success: false, message: "Principal/Admin email is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 4. Create User in Supabase Auth
    const { data: authData, error: createAuthError } =
      await adminClient.auth.admin.createUser({
        email: principalEmail,
        password: adminPassword,
        email_confirm: true,
        user_metadata: {
          full_name: principal_name,
        },
      });

    if (createAuthError || !authData.user) {
      return Response.json(
        {
          success: false,
          message: createAuthError?.message ?? "Failed to create admin auth user.",
        },
        { status: 400, headers: corsHeaders }
      );
    }

    const userId = authData.user.id;

    let finalLogoUrl = logo_url ?? null;

if (logo?.startsWith("data:image/")) {
  const match = logo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);

  if (!match) {
    return Response.json(
      { success: false, message: "Invalid school logo format." },
      { status: 400, headers: corsHeaders }
    );
  }

  const [, contentType, base64Data] = match;
  const bytes = Uint8Array.from(atob(base64Data), (char) => char.charCodeAt(0));
  const extension = contentType.split("/")[1].replace("jpeg", "jpg");
  const logoPath = `school-logos/${userId}/logo.${extension}`;

  const { error: uploadError } = await adminClient.storage
    .from("avatars")
    .upload(logoPath, bytes, {
      contentType,
      upsert: true,
    });

  if (uploadError) {
    await adminClient.auth.admin.deleteUser(userId);
    return Response.json(
      { success: false, message: `Logo upload failed: ${uploadError.message}` },
      { status: 500, headers: corsHeaders }
    );
  }

  const { data: publicUrlData } = adminClient.storage
    .from("avatars")
    .getPublicUrl(logoPath);

  finalLogoUrl = publicUrlData.publicUrl;
}

    // 5. Call PostgreSQL RPC Function to provision everything atomically
    const { data: rpcData, error: rpcError } = await adminClient.rpc(
      "provision_school_tenant",
      {
        p_user_id: userId,
        p_school_name: schoolName,
        p_school_motto: school_motto ?? null,
        p_code: code || schoolName.toLowerCase().replace(/\s+/g, "-"),
        p_email: email ?? principalEmail,
        p_phone_number: phone_number ?? "",
        p_alternative_phone: alternative_phone ?? null,
        p_address: address ?? "",
        p_city: city ?? "",
        p_country: country ?? "",
        p_website: website ?? null,
       p_logo_url: finalLogoUrl,
        p_principal_name: principal_name ?? "",
        p_principal_email: principalEmail,
        p_principal_phone: principal_phone ?? "",
        p_school_type: school_type ?? "day",
        p_education_level: education_level ?? "high_school",
        p_plan: plan ?? "trial",
      }
    );

    if (rpcError) {
      console.error("RPC Provisioning Error:", rpcError);
      // Rollback: Delete the auth user if database provisioning fails
      await adminClient.auth.admin.deleteUser(userId);

      return Response.json(
        {
          success: false,
          message: `Failed to provision school tenant: ${rpcError.message}`,
        },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json(
      {
        success: true,
        message: "School tenant provisioned successfully.",
        data: rpcData,
      },
      { status: 201, headers: corsHeaders }
    );
  } catch (error) {
    console.error("Internal Error:", error);
    return Response.json(
      {
        success: false,
        message:
          error instanceof Error ? error.message : "Internal server error.",
      },
      { status: 500, headers: corsHeaders }
    );
  }
});
