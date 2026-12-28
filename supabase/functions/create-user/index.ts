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
    return new Response("ok", {
      headers: corsHeaders,
    });
  }

  try {
    const authorization = request.headers.get("Authorization");

    if (!authorization) {
      return Response.json(
        {
          success: false,
          message: "Missing authorization header.",
        },
        {
          status: 401,
          headers: corsHeaders,
        }
      );
    }

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: {
        headers: {
          Authorization: authorization,
        },
      },
    });

    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return Response.json(
        {
          success: false,
          message: "Invalid session.",
        },
        {
          status: 401,
          headers: corsHeaders,
        }
      );
    }

   const { data: adminProfile, error: adminError } = await adminClient
  .from("profiles")
  .select("role,status,school_id")
  .eq("id", user.id)
  .single();

    if (adminError || !adminProfile) {
      return Response.json(
        {
          success: false,
          jwt_user_id: user?.id,
          jwt_email: user?.email,
          profile_error: adminError?.message,
        },
        {
          status: 404,
          headers: corsHeaders,
        }
      );
    }

    if (adminProfile.status !== "active") {
      return Response.json(
        {
          success: false,
          message: "Account is inactive.",
        },
        {
          status: 403,
          headers: corsHeaders,
        }
      );
    }

    if (adminProfile.role !== "admin") {
      return Response.json(
        {
          success: false,
          message: "Permission denied.",
        },
        {
          status: 403,
          headers: corsHeaders,
        }
      );
    }

    if (!adminProfile.school_id) {
  return Response.json(
    {
      success: false,
      message: "Admin is not associated with any school.",
    },
    {
      status: 400,
      headers: corsHeaders,
    }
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
    { success: false, message: "This school is inactive. Creating staff accounts is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    const body = await request.json();

    const {
      full_name,
      email,
      phone_number,
      password,
      role,
      status,
      photo, // Base64 string or URL
    } = body;

    const fullName = (full_name ?? "").trim();
    const emailAddress = (email ?? "").trim().toLowerCase();
    const phoneNumber = (phone_number ?? "").trim();

    if (!fullName || fullName.length < 3 || fullName.length > 100) {
      return Response.json(
        { success: false, message: "Invalid full name." },
        { status: 400, headers: corsHeaders }
      );
    }

    const words = fullName.split(/\s+/);
    if (words.length < 2 || words.length > 4) {
      return Response.json(
        { success: false, message: "Full name must contain 2-4 words." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (!emailAddress) {
      return Response.json(
        { success: false, message: "Email is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    const emailRegex = new RegExp(
      `^[a-zA-Z0-9._-]+@${SCHOOL_DOMAIN.replace(".", "\\.")}$`
    );

    if (!emailRegex.test(emailAddress)) {
      return Response.json(
        { success: false, message: `Email must end with @${SCHOOL_DOMAIN}.` },
        { status: 400, headers: corsHeaders }
      );
    }

    if (
      !password ||
      password.length < 12 ||
      password.length > 20 ||
      /\s/.test(password)
    ) {
      return Response.json(
        { success: false, message: "Invalid password requirements. Must include uppercase and lowercase and special character and not less then 12 and no more then 20 characters" },
        { status: 400, headers: corsHeaders }
      );
    }

    const allowedRoles = [
      "receptionist",
      "accountant",
      "librarian",
    ];

    if (!allowedRoles.includes(role) || !["active", "inactive"].includes(status)) {
      return Response.json(
        { success: false, message: "Invalid role or status." },
        { status: 400, headers: corsHeaders }
      );
    }

    // Check duplicate email or phone
    const { data: existingUsers } = await adminClient
      .from("profiles")
      .select("email, phone_number")
      .or(`email.eq.${emailAddress},phone_number.eq.${phoneNumber}`);

    if (existingUsers && existingUsers.length > 0) {
      if (existingUsers.some((u) => u.email === emailAddress)) {
        return Response.json(
          { success: false, message: "Email already exists." },
          { status: 409, headers: corsHeaders }
        );
      }
      if (existingUsers.some((u) => u.phone_number === phoneNumber)) {
        return Response.json(
          { success: false, message: "Phone number already exists." },
          { status: 409, headers: corsHeaders }
        );
      }
    }

    // Define roles that are strictly limited to 1 active user at a time
const SINGLETON_ROLES = ["admin", "librarian", "receptionist", "accountant"];

// Normalize incoming role and status
const userRole = (role ?? "").trim().toLowerCase();
const userStatus = (status ?? "").trim().toLowerCase();

if (SINGLETON_ROLES.includes(userRole) && userStatus === "active") {
  const { data: activeRoleHolder } = await adminClient
    .from("profiles")
    .select("id, role, status")
    .eq("school_id", adminProfile.school_id)
    .eq("role", userRole)
    .ilike("status", "active")
    .maybeSingle();

  if (activeRoleHolder) {
    return Response.json(
      {
        success: false,
        message: `An active ${userRole} already exists in the system. Please set the existing ${userRole} to inactive before creating a new one.`
      },
      { status: 400, headers: corsHeaders }
    );
  }
}

     if (!phoneNumber || !/^(077|088)\d{7}$/.test(phoneNumber)) {
  return Response.json(
    {
      success: false,
      message:
        "Invalid phone number. Must start with 077 or 088 and contain 10 digits",
    },
    {
      status: 400,
      headers: corsHeaders,
    },
  );
}

if (schoolStatusError) {
  console.error("Could not verify school status:", schoolStatusError.message);
  return Response.json(
    { success: false, message: "Could not verify the school's status. Try again." },
    { status: 503, headers: corsHeaders }
  );
}

if (schoolIsActive !== true) {
  return Response.json(
    { success: false, message: "This school is inactive. Creating staff accounts is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

const { data: authData, error: createAuthError } =
  await adminClient.auth.admin.createUser({
    email: emailAddress,
    password,
    email_confirm: true,
    user_metadata: {
      school_id: adminProfile.school_id,
    },
  });

    if (createAuthError || !authData.user) {
      return Response.json(
        {
          success: false,
          message: createAuthError?.message ?? "Failed to create user.",
        },
        { status: 400, headers: corsHeaders }
      );
    }

    // Handle Profile Photo Upload if provided
    let photoUrl: string | null = null;

    if (photo && typeof photo === "string") {
      try {
        // If photo is passed as a base64 string
        if (photo.startsWith("data:image")) {
          const base64Data = photo.split(",")[1];
          const mimeType = photo.split(";")[0].split(":")[1];
          const fileExt = mimeType.split("/")[1] || "jpeg";
          const fileName = `${authData.user.id}-${Date.now()}.${fileExt}`;

          // Convert Base64 to Uint8Array for Deno
          const binaryData = Uint8Array.from(atob(base64Data), (c) =>
            c.charCodeAt(0)
          );

          const { error: uploadError } = await adminClient.storage
            .from("avatars")
            .upload(fileName, binaryData, {
              contentType: mimeType,
              upsert: true,
            });

          if (!uploadError) {
            const { data: publicUrlData } = adminClient.storage
              .from("avatars")
              .getPublicUrl(fileName);
            photoUrl = publicUrlData.publicUrl;
          } else {
            console.error("Avatar Upload Error:", uploadError);
          }
        } else {
          photoUrl = photo; // If it's already a direct URL string
        }
      } catch (err) {
        console.error("Photo processing failed:", err);
      }
    }

 const { error: profileInsertError } = await adminClient
  .from("profiles")
  .insert({
    id: authData.user.id,
    school_id: adminProfile.school_id,
    full_name: fullName,
    email: emailAddress,
    phone_number: phoneNumber,
    role: userRole,
    status: userStatus,
    photo_url: photoUrl,
  });

    if (profileInsertError) {
      console.error("Profile Insert Error:", profileInsertError);
      await adminClient.auth.admin.deleteUser(authData.user.id);

      return Response.json(
        {
          success: false,
          message: `Failed to create user profile: ${profileInsertError.message}`,
        },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json(
      {
        success: true,
        message: "User created successfully.",
        user_id: authData.user.id,
      },
      { status: 201, headers: corsHeaders }
    );
  } catch (error) {
    console.error(error);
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
