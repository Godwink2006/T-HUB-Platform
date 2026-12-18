const STAFF_PARENT_MESSAGE_BUCKET = "parent-message-attachments";
let staffParentMessages = [];
let staffMessageUser = null;

document.addEventListener("DOMContentLoaded", initializeStaffParentMessages);

async function initializeStaffParentMessages() {
  const client = window.supabaseClient;
  const list = document.getElementById("parentMessagesList");
  if (!client || !list) return;

  try {
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError || !authData?.user) {
      window.location.replace("/index.html");
      return;
    }
    staffMessageUser = authData.user;

    const { data: profile, error: profileError } = await client.from("profiles")
      .select("role, status").eq("id", staffMessageUser.id).single();
    if (profileError) throw profileError;
    const role = String(profile?.role || "").toLowerCase();
    if (!["admin", "teacher"].includes(role) ||
        String(profile?.status || "").toLowerCase() !== "active") {
      window.location.replace("/index.html");
      return;
    }

    document.getElementById("messageStatusFilter").addEventListener("change", renderStaffParentMessages);
    document.getElementById("messageCategoryFilter").addEventListener("change", renderStaffParentMessages);
    initializeStaffAttachmentPreview();
    await fetchStaffParentMessages();
  } catch (error) {
    console.error("Could not load parent messages:", error);
    showStaffMessageNotice(error.message || "Parent messages could not be loaded.", true);
    list.innerHTML = '<p class="pm-empty">Could not load assigned messages. Refresh and try again.</p>';
    list.setAttribute("aria-busy", "false");
  }
}

async function fetchStaffParentMessages() {
  const client = window.supabaseClient;
  const list = document.getElementById("parentMessagesList");
  const { data: assignments, error: assignmentError } = await client
    .from("parent_message_recipients")
    .select("message_id, recipient_role")
    .eq("recipient_id", staffMessageUser.id)
    .order("created_at", { ascending: false })
    .limit(60);
  if (assignmentError) throw assignmentError;

  const recipientByMessage = new Map((assignments || []).map((item) => [item.message_id, item.recipient_role]));
  const messageIds = [...recipientByMessage.keys()];
  if (!messageIds.length) {
    staffParentMessages = [];
    list.innerHTML = '<p class="pm-empty">No parent messages are assigned to you.</p>';
    list.setAttribute("aria-busy", "false");
    return;
  }

  const { data: messages, error: messageError } = await client
    .from("parent_messages")
    .select("id, student_id, sender_id, school_id, category, topic, subject, body, event_date, estimated_arrival, status, created_at, updated_at")
    .in("id", messageIds)
    .order("created_at", { ascending: false });
  if (messageError) throw messageError;

  const ids = (messages || []).map((item) => item.id);
  const studentIds = [...new Set((messages || []).map((item) => item.student_id))];
  const senderIds = [...new Set((messages || []).map((item) => item.sender_id))];
  const [studentResult, replyResult, attachmentResult] = await Promise.all([
    studentIds.length
      ? client.from("students").select("id, student_id, profiles(full_name)").in("id", studentIds)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? client.from("parent_message_replies").select("id, message_id, author_id, body, created_at").in("message_id", ids).order("created_at", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? client.from("parent_message_attachments").select("id, message_id, object_path, file_name, content_type, size_bytes").in("message_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (studentResult.error) console.warn("Student labels unavailable:", studentResult.error);
  if (replyResult.error) throw replyResult.error;
  if (attachmentResult.error) throw attachmentResult.error;

  const replyAuthors = [...new Set((replyResult.data || []).map((item) => item.author_id))];
  const profileIds = [...new Set([...senderIds, ...replyAuthors])];
  const profileResult = profileIds.length
    ? await client.from("profiles").select("id, full_name, role").in("id", profileIds)
    : { data: [], error: null };
  if (profileResult.error) console.warn("Message author labels unavailable:", profileResult.error);

  const studentNames = new Map((studentResult.data || []).map((item) => [
    item.id,
    item.profiles?.full_name || item.student_id || "Student",
  ]));
  const authorNames = new Map((profileResult.data || []).map((item) => [item.id, item.full_name || "School staff"]));
  const repliesByMessage = new Map();
  (replyResult.data || []).forEach((reply) => {
    const group = repliesByMessage.get(reply.message_id) || [];
    group.push({ ...reply, author_name: authorNames.get(reply.author_id) || (reply.author_id === messages.find((item) => item.id === reply.message_id)?.sender_id ? "Parent" : "School staff") });
    repliesByMessage.set(reply.message_id, group);
  });

  const attachments = attachmentResult.data || [];
  let signedUrls = new Map();
  if (attachments.length) {
    const { data, error } = await client.storage.from(STAFF_PARENT_MESSAGE_BUCKET)
      .createSignedUrls(attachments.map((item) => item.object_path), 300);
    if (error) console.warn("Message attachments could not be signed:", error);
    signedUrls = new Map((data || []).map((item) => [item.path, item.signedUrl]));
  }

  const attachmentsByMessage = new Map();
  attachments.forEach((attachment) => {
    const group = attachmentsByMessage.get(attachment.message_id) || [];
    group.push({ ...attachment, signed_url: signedUrls.get(attachment.object_path) });
    attachmentsByMessage.set(attachment.message_id, group);
  });

  staffParentMessages = (messages || []).map((message) => ({
    ...message,
    recipient_role: recipientByMessage.get(message.id),
    student_label: studentNames.get(message.student_id) || message.student_id,
    sender_name: authorNames.get(message.sender_id) || "Parent",
    replies: repliesByMessage.get(message.id) || [],
    attachments: attachmentsByMessage.get(message.id) || [],
  }));
  renderStaffParentMessages();
  list.setAttribute("aria-busy", "false");
}

function renderStaffParentMessages() {
  const list = document.getElementById("parentMessagesList");
  const statusFilter = document.getElementById("messageStatusFilter")?.value || "open";
  const categoryFilter = document.getElementById("messageCategoryFilter")?.value || "all";
  const rows = staffParentMessages.filter((message) =>
    (statusFilter === "all" || message.status === statusFilter) &&
    (categoryFilter === "all" || message.category === categoryFilter),
  );
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "pm-empty";
    const statusLabel = statusFilter === "all" ? "" : statusFilter === "resolved" ? "resolved " : "open ";
    const typeLabels = {
      attendance: "attendance",
      grades: "grades and assessments",
      fees: "fee",
      library: "library",
      other: "other",
    };
    const typeLabel = categoryFilter === "all"
      ? "parent messages"
      : `${typeLabels[categoryFilter] || "parent"} messages`;
    empty.textContent = `No ${statusLabel}${typeLabel}.`;    list.append(empty);
    return;
  }
  rows.forEach((message) => list.append(renderStaffParentMessage(message)));
}

function renderStaffParentMessage(message) {
  const card = document.createElement("article");
  card.className = "pm-card";
  card.dataset.messageId = message.id;

  const header = document.createElement("header");
  header.className = "pm-card-header";
  const headingWrap = document.createElement("div");
  const title = document.createElement("h2");
  title.textContent = message.subject;
  const sub = document.createElement("p");
  const category = message.category.charAt(0).toUpperCase() + message.category.slice(1);
  const topic = formatParentMessageTopic(message.topic);
  const eventDate = message.event_date ? new Date(message.event_date + "T00:00:00").toLocaleDateString() : "";
  sub.textContent = [category, topic, "Student: " + message.student_label, eventDate].filter(Boolean).join(" · ");
  headingWrap.append(title, sub);
  const status = document.createElement("span");
  status.className = "pm-status " + (message.status === "resolved" ? "is-resolved" : "is-open");
  status.textContent = message.status === "resolved" ? "Resolved" : "Open";
  header.append(headingWrap, status);

  const sender = document.createElement("p");
  sender.className = "pm-sender";
  sender.textContent = "From " + message.sender_name + " · " + new Date(message.created_at).toLocaleString();

  const body = document.createElement("p");
  body.className = "pm-body";
  body.textContent = message.body;

  const details = document.createElement("p");
  details.className = "pm-details";
  details.textContent = message.estimated_arrival ? "Expected arrival: " + String(message.estimated_arrival).slice(0, 5) : "";

  card.append(header, sender, body);
  if (details.textContent) card.append(details);

  if (message.attachments.length) {
    const attachmentSection = document.createElement("section");
    attachmentSection.className = "pm-attachments-section";
    const attachmentTitle = document.createElement("h3");
    attachmentTitle.textContent = message.attachments.length === 1 ? "Attachment" : "Attachments";
    attachmentSection.append(attachmentTitle);
    const attachmentList = document.createElement("div");
    attachmentList.className = "pm-attachments";
    message.attachments.forEach((attachment) => {
      if (attachment.content_type?.startsWith("image/") && attachment.signed_url) {
        const preview = document.createElement("button");
        preview.type = "button";
        preview.className = "pm-image-preview";
        preview.setAttribute("aria-label", "Preview " + attachment.file_name);
        const image = document.createElement("img");
        image.src = attachment.signed_url;
        image.alt = attachment.file_name;
        image.loading = "lazy";
        image.addEventListener("error", () => {
          preview.classList.add("is-unavailable");
          image.removeAttribute("src");
          image.alt = "Image preview unavailable";
        }, { once: true });
        const caption = document.createElement("span");
        caption.textContent = attachment.file_name;
        preview.append(image, caption);
        preview.addEventListener("click", () => openStaffAttachmentPreview(attachment.signed_url, attachment.file_name));
        attachmentList.append(preview);
        return;
      }

      const link = document.createElement("a");
      link.className = "pm-attachment pm-file-attachment";
      link.innerHTML = '<i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i>';
      const fileName = document.createElement("span");
      fileName.textContent = attachment.file_name;
      const fileSize = document.createElement("small");
      fileSize.textContent = formatStaffAttachmentSize(attachment.size_bytes);
      link.append(fileName, fileSize);
      if (attachment.signed_url) {
        link.href = attachment.signed_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      } else {
        link.setAttribute("aria-disabled", "true");
      }
      attachmentList.append(link);
    });
    attachmentSection.append(attachmentList);
    card.append(attachmentSection);
  }

  const conversation = document.createElement("div");
  conversation.className = "pm-conversation";
  const conversationTitle = document.createElement("h3");
  conversationTitle.textContent = "Conversation";
  conversation.append(conversationTitle);
  if (!message.replies.length) {
    const none = document.createElement("p");
    none.className = "pm-no-replies";
    none.textContent = "No replies yet.";
    conversation.append(none);
  } else {
    message.replies.forEach((reply) => {
      const item = document.createElement("div");
      item.className = "pm-reply";
      const author = document.createElement("strong");
      author.textContent = reply.author_name + " · " + new Date(reply.created_at).toLocaleString();
      const text = document.createElement("p");
      text.textContent = reply.body;
      item.append(author, text);
      conversation.append(item);
    });
  }

  const form = document.createElement("form");
  form.className = "pm-reply-form";
  const textarea = document.createElement("textarea");
  textarea.name = "reply";
  textarea.rows = 3;
  textarea.maxLength = 5000;
  textarea.placeholder = "Write a reply to the parent…";
  textarea.required = true;
  const actions = document.createElement("div");
  actions.className = "pm-actions";
  const send = document.createElement("button");
  send.type = "submit";
  send.className = "pm-reply-button";
  send.textContent = "Send reply";
  actions.append(send);
  if (message.status !== "resolved") {
    const resolve = document.createElement("button");
    resolve.type = "button";
    resolve.className = "pm-resolve-button";
    resolve.textContent = "Mark resolved";
    resolve.addEventListener("click", () => resolveParentMessage(message.id, resolve));
    actions.append(resolve);
  }
  form.append(textarea, actions);
  form.addEventListener("submit", (event) => replyToParentMessage(event, message.id, send));
  conversation.append(form);
  card.append(conversation);
  return card;
}


function initializeStaffAttachmentPreview() {
  const dialog = document.getElementById("pmAttachmentPreview");
  document.getElementById("pmAttachmentPreviewClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function openStaffAttachmentPreview(src, caption) {
  const dialog = document.getElementById("pmAttachmentPreview");
  document.getElementById("pmAttachmentPreviewImage").src = src;
  document.getElementById("pmAttachmentPreviewCaption").textContent = caption;
  dialog.showModal();
}

function formatStaffAttachmentSize(bytes) {
  const size = Number(bytes) || 0;
  return size < 1024 * 1024 ? Math.max(1, Math.ceil(size / 1024)) + " KB" : (size / (1024 * 1024)).toFixed(1) + " MB";
}
async function replyToParentMessage(event, messageId, button) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = form.elements.reply.value.trim();
  if (!body) return;
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const { error } = await window.supabaseClient.rpc("reply_to_parent_message", {
      p_message_id: messageId,
      p_body: body,
    });
    if (error) throw error;
    showStaffMessageNotice("Reply sent to the parent.");
    await fetchStaffParentMessages();
  } catch (error) {
    showStaffMessageNotice(error.message || "Could not send this reply.", true);
    button.disabled = false;
    button.textContent = "Send reply";
  }
}

async function resolveParentMessage(messageId, button) {
  button.disabled = true;
  button.textContent = "Resolving…";
  try {
    const { error } = await window.supabaseClient.rpc("resolve_parent_message", {
      p_message_id: messageId,
    });
    if (error) throw error;
    showStaffMessageNotice("Message marked resolved.");
    await fetchStaffParentMessages();
  } catch (error) {
    showStaffMessageNotice(error.message || "Could not resolve this message.", true);
    button.disabled = false;
    button.textContent = "Mark resolved";
  }
}

function formatParentMessageTopic(topic) {
  const labels = {
    absence: "Absence",
    late_arrival: "Expected late arrival",
    attendance_question: "Attendance question",
    assessment_question: "Assessment question",
    fee_question: "Fees question",
    library_question: "Library question",
    general: "General",
  };
  return labels[topic] || "General";
}

function showStaffMessageNotice(text, isError = false) {
  const notice = document.getElementById("parentMessagesNotice");
  notice.textContent = text;
  notice.classList.toggle("is-error", isError);
  notice.classList.toggle("is-success", Boolean(text) && !isError);
}
