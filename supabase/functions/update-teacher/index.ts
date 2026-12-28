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

    // 1. Verify Requesting User's Admin Privileges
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

    const { data: adminProfile, error: adminError } = await adminClient
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();

    if (
      adminError ||
      !adminProfile ||
      adminProfile.role !== "admin" ||
      adminProfile.status !== "active"
    ) {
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
    { success: false, message: "This school is inactive. Teacher updates are unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

   // 2. Parse Payload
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
      teacher_id,
      full_name,
      phone_number,
      status,
      photo,
      photoUrl: directPhotoUrl,
      gender,
      date_of_birth,
      department_id,
      qualification,
      address,
    } = body;

    if (!teacher_id) {
      return Response.json(
        { success: false, message: "Teacher ID is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    const fullName = (full_name ?? "").trim();
    const phoneNumber = (phone_number ?? "").trim();

    // 3. Validations
    if (!fullName) {
      return Response.json(
        { success: false, message: "Full name is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (fullName.length < 3 || fullName.length > 100) {
      return Response.json(
        { success: false, message: "Invalid full name length." },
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

    if (date_of_birth && new Date(date_of_birth) > new Date()) {
      return Response.json(
        { success: false, message: "Date of birth cannot be in the future." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 4. Resolve Target Teacher Record
    const { data: teacherRecord, error: fetchErr } = await adminClient
      .from("teachers")
      .select("id, school_id")
      .eq("id", teacher_id)
      .maybeSingle();

    if (fetchErr || !teacherRecord) {
      return Response.json(
        { success: false, message: "Teacher record not found." },
        { status: 404, headers: corsHeaders }
      );
    }

    // Ensure the teacher belongs to the same school as the admin
    if (teacherRecord.school_id !== adminProfile.school_id) {
      return Response.json(
        { success: false, message: "Teacher does not belong to your school." },
        { status: 403, headers: corsHeaders }
      );
    }

    const targetUserId = teacherRecord.id;

    // Check duplicate phone number across other profiles
    const { data: existingPhone } = await adminClient
      .from("profiles")
      .select("id")
      .eq("phone_number", phoneNumber)
      .neq("id", targetUserId)
      .maybeSingle();

    if (existingPhone) {
      return Response.json(
        { success: false, message: "Phone number is already in use by another account." },
        { status: 409, headers: corsHeaders }
      );
    }

    // 5. Handle Photo Storage & URL Resolution
    let finalPhotoUrl: string | undefined = directPhotoUrl;

    if (photo && typeof photo === "string" && photo.startsWith("data:image")) {
      try {
        const base64Data = photo.split(",")[1];
        const mimeType = photo.split(";")[0].split(":")[1] || "image/jpeg";
        
        // Fixed file path overwrites existing file for this specific user/teacher
        const fileName = `${targetUserId}/avatar.jpg`;
        
        const binaryData = Uint8Array.from(atob(base64Data), (c) =>
          c.charCodeAt(0)
        );

        const { error: uploadError } = await adminClient.storage
          .from("avatars")
          .upload(fileName, binaryData, { 
            contentType: mimeType, 
            upsert: true 
          });

        if (!uploadError) {
          const publicUrl = adminClient.storage
            .from("avatars")
            .getPublicUrl(fileName).data.publicUrl;
            
          // Cache buster guarantees instant refresh on client frontend
          finalPhotoUrl = `${publicUrl}?t=${Date.now()}`;
        }
      } catch (err) {
        console.error("Photo processing failed:", err);
      }
    }

    // 6. Update `profiles` table
    if (finalPhotoUrl) {
      if (!finalPhotoUrl.includes("?t=")) {
        finalPhotoUrl = `${finalPhotoUrl}?t=${Date.now()}`;
      }
    }

    const profileUpdates: Record<string, any> = {
      full_name: fullName,
      phone_number: phoneNumber,
      status: (status ?? "active").toLowerCase(),
      updated_at: new Date().toISOString(),
    };

    if (finalPhotoUrl) {
      profileUpdates.photo_url = finalPhotoUrl;
    }

    const { error: profileUpdateError } = await adminClient
      .from("profiles")
      .update(profileUpdates)
      .eq("id", targetUserId);

    if (profileUpdateError) {
      return Response.json(
        {
          success: false,
          message: `Profile update error: ${profileUpdateError.message}`,
        },
        { status: 500, headers: corsHeaders }
      );
    }

    // 7. Update `teachers` table
    const finalDepartmentId =
      department_id && typeof department_id === "string" && department_id.trim() !== ""
        ? department_id
        : null;

    const { error: teacherUpdateError } = await adminClient
      .from("teachers")
      .update({
        gender,
        date_of_birth,
        department_id: finalDepartmentId,
        qualification,
        address,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUserId);

    if (teacherUpdateError) {
      return Response.json(
        {
          success: false,
          message: `Teacher update error: ${teacherUpdateError.message}`,
        },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json(
      { success: true, message: "Teacher updated successfully." },
      { status: 200, headers: corsHeaders }
    );
  } catch (error) {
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
