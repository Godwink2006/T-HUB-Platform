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

    // 1. Verify Requesting User's Admin Privileges
    const { data: { user }, error: authError } = await authClient.auth.getUser();

    if (authError || !user) {
      return Response.json(
        { success: false, message: "Invalid session." },
        { status: 401, headers: corsHeaders }
      );
    }

    const { data: adminProfile, error: adminError } = await adminClient
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();

    if (adminError || !adminProfile || adminProfile.role !== "admin" || adminProfile.status !== "active") {
      return Response.json(
        { success: false, message: "Permission denied." },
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
    { success: false, message: "This school is inactive. Teacher creation is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    let body;
    try {
      body = await request.json();
    } catch (_err) {
      return Response.json(
        { success: false, message: "Invalid or empty JSON body." },
        { status: 400, headers: corsHeaders }
      );
    }
    const {
      full_name,
      email,
      phone_number,
      password,
      status,
      photo,
      staff_id,
      gender,
      date_of_birth,
      department_id,
      qualification,
      address,
    } = body;

    const fullName = (full_name ?? "").trim();
    const emailAddress = (email ?? "").trim().toLowerCase();
    const phoneNumber = (phone_number ?? "").trim();

    // 3. Validations
    if (!fullName || !emailAddress || !password) {
      return Response.json(
        { success: false, message: "Missing required fields." },
        { status: 400, headers: corsHeaders }
      );
    }

    // Full Name Word Count Validation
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

    // Email Domain Validation
    const emailRegex = new RegExp(
      `^[a-zA-Z0-9._-]+@${SCHOOL_DOMAIN.replace(".", "\\.")}$`
    );

    if (!emailRegex.test(emailAddress)) {
      return Response.json(
        { success: false, message: `Email must end with @${SCHOOL_DOMAIN}.` },
        { status: 400, headers: corsHeaders }
      );
    }

   const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{12,20}$/;
    if (!password || /\s/.test(password) || !passwordRegex.test(password)) {
      return Response.json(
        {
          success: false,
          message:
            "Password must be 12-20 characters long and include at least one uppercase letter, one lowercase letter, and one special character with no spaces.",
        },
        { status: 400, headers: corsHeaders }
      );
    }

    // Phone Format Validation
    if (!phoneNumber || !/^(077|088)\d{7}$/.test(phoneNumber)) {
      return Response.json(
        {
          success: false,
          message:
            "Invalid phone number. Must start with 077 or 088 and contain 10 digits",
        },
        { status: 400, headers: corsHeaders }
      );
    }

// 1. Ensure date_of_birth is present
if (!date_of_birth || typeof date_of_birth !== "string" || date_of_birth.trim() === "") {
  return Response.json(
    { success: false, message: "Date of birth is required." },
    { status: 400, headers: corsHeaders }
  );
}

// 2. Validate format and ensure it is not in the future
const parsedDate = new Date(date_of_birth);
if (isNaN(parsedDate.getTime()) || parsedDate > new Date()) {
  return Response.json(
    { success: false, message: "Please provide a valid date of birth that is not in the future." },
    { status: 400, headers: corsHeaders }
  );
}

    // Check duplicate email or phone in profiles table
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

    // Check duplicate phone or staff_id in teachers table
    const { data: existingStaff } = await adminClient
      .from("teachers")
      .select("staff_id")
      .eq("school_id", adminProfile.school_id)
      .eq("staff_id", staff_id)
      .maybeSingle();

    if (existingStaff) {
      return Response.json(
        { success: false, message: "Staff ID already exists." },
        { status: 409, headers: corsHeaders }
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
    { success: false, message: "This school is inactive. Teacher creation is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    // 4. Create Auth User
    const { data: authData, error: createAuthError } =
      await adminClient.auth.admin.createUser({
        email: emailAddress,
        password,
        email_confirm: true,
        user_metadata: { school_id: adminProfile.school_id },
      });

    if (createAuthError || !authData.user) {
      return Response.json(
        { success: false, message: createAuthError?.message ?? "Auth creation failed." },
        { status: 400, headers: corsHeaders }
      );
    }

    const userId = authData.user.id;

    // 5. Upload the optional photo
let photoUrl: string | null = null;
let uploadedPhotoName: string | null = null;

const cleanupStorage = async () => {
  if (uploadedPhotoName) {
    await adminClient.storage.from("avatars").remove([uploadedPhotoName]);
  }
};

if (photo) {
  try {
    if (typeof photo !== "string" || !photo.startsWith("data:image/")) {
      throw new Error("The selected photo is not a valid image.");
    }

    const base64Data = photo.split(",")[1];
    const mimeType = photo.split(";")[0].split(":")[1];

    if (!base64Data || !mimeType?.startsWith("image/")) {
      throw new Error("The selected photo is not a valid image.");
    }

    const fileExt = mimeType.split("/")[1] || "jpeg";
    const fileName = `${userId}-${Date.now()}.${fileExt}`;
    const binaryData = Uint8Array.from(atob(base64Data), (c) =>
      c.charCodeAt(0),
    );

    const { error: uploadError } = await adminClient.storage
      .from("avatars")
      .upload(fileName, binaryData, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadError) throw uploadError;

    uploadedPhotoName = fileName;
    photoUrl = adminClient.storage
      .from("avatars")
      .getPublicUrl(fileName).data.publicUrl;
  } catch (error) {
    console.error("Teacher photo upload failed:", error);
    await cleanupStorage();
    await adminClient.auth.admin.deleteUser(userId);

    return Response.json(
      { success: false, message: "Photo upload failed. Please try again." },
      { status: 500, headers: corsHeaders },
    );
  }
}

const finalDepartmentId =
  typeof department_id === "string" && department_id.trim() !== ""
    ? department_id.trim()
    : null;

// This RPC must run whether or not a photo was selected.
const { error: teacherCreateError } = await adminClient.rpc(
  "create_teacher_with_audit_actor",
  {
    p_actor_id: user.id,
    p_user_id: userId,
    p_school_id: adminProfile.school_id,
    p_full_name: fullName,
    p_email: emailAddress,
    p_phone_number: phoneNumber,
    p_status: status ?? "active",
    p_photo_url: photoUrl,
    p_staff_id: staff_id,
    p_gender: gender,
    p_date_of_birth: date_of_birth,
    p_department_id: finalDepartmentId,
    p_qualification: qualification,
    p_address: address || null,
  },
);

if (teacherCreateError) {
  console.error("Teacher database insert failed:", teacherCreateError);
  await cleanupStorage();
  await adminClient.auth.admin.deleteUser(userId);

  return Response.json(
    {
      success: false,
      message: "Could not save the teacher record. Please try again.",
    },
    { status: 500, headers: corsHeaders },
  );
}

if (teacherCreateError) {
  await cleanupStorage();
  await adminClient.auth.admin.deleteUser(userId);

  }

  return Response.json(
    {
      success: true,
      message: "Teacher created successfully.",
      user_id: userId,
    },
    { status: 201, headers: corsHeaders },
  );
} catch (error) {
  console.error("Create teacher failed:", error);

  return Response.json(
    {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Internal server error.",
    },
    { status: 500, headers: corsHeaders },
  );
}
});
