// laclarc-bot — Cloudflare Worker
// بوت الصفحة: رد تلقائي على رسائل Messenger وتعليقات المنشورات
// Graph API v26.0 — لا تغير المسارات "/webhook" و "/data-deletion"

const GRAPH = "https://graph.facebook.com/v26.0";

// ================= النصوص — عدّل هنا =================
// الرد الافتراضي على الرسائل (Messenger)
const DEFAULT_MESSAGE_REPLY =
  "شكراً على تواصلك مع Laclarc. كيفاش نقدر نعاونك؟";

// الرد الافتراضي على التعليقات
const DEFAULT_COMMENT_REPLY =
  "شكراً على تعليقك! للتفاصيل أكثر تواصل معنا عبر الرسائل.";

// ردود حسب الكلمات المفتاحية (اختياري) — أضف أو احذف أسطراً بحرية
const KEYWORD_REPLIES = [
  // مثال:
  // { keywords: ["سعر", "ثمن", "price", "شحال"], reply: "الأسعار كاملة في الموقع: https://laclarc.com" },
  // { keywords: ["أوقات", "ساعات", "horaire", "open"], reply: "من الاثنين إلى السبت: 9:00 - 18:00" },
];
// =====================================================

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/webhook") {
      if (request.method === "GET") return verifyWebhook(request, env);
      if (request.method === "POST") return receiveWebhook(request, env, ctx);
      return new Response("Method not allowed", { status: 405 });
    }

    if (url.pathname === "/data-deletion" && request.method === "POST") {
      return handleDataDeletion(request, env);
    }

    return new Response("Not found", { status: 404 });
  },
};

// ---------- 1) التحقق الأولي للـ webhook (Meta يرسل GET مع hub.challenge) ----------
function verifyWebhook(request, env) {
  const p = new URL(request.url).searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === env.META_VERIFY_TOKEN) {
    return new Response(p.get("hub.challenge"), {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

// ---------- 2) استقبال الأحداث ----------
async function receiveWebhook(request, env, ctx) {
  const raw = await request.text();

  // التحقق من التوقيع X-Hub-Signature-256 (مطلوب تفعيل "Require app secret" في الإعدادات)
  const ok = await signatureValid(request, env, raw);
  if (!ok) return new Response("Invalid signature", { status: 403 });

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (body.object !== "page") return new Response("EVENT_RECEIVED");

  // المعالجة بعد الرد على Meta فوراً (Meta تعيد الإرسال إن تأخرنا)
  ctx.waitUntil(processEntries(body.entry || [], env).catch(() => {}));
  return new Response("EVENT_RECEIVED", { status: 200 });
}

// ---------- 3) منطق البوت ----------
async function processEntries(entries, env) {
  for (const entry of entries) {
    // رسائل Messenger
    for (const m of entry.messaging || []) {
      if (m.message && !m.message.is_echo && m.message.text) {
        const text = pickReply(m.message.text, DEFAULT_MESSAGE_REPLY);
        await sendMessage(m.sender.id, text, env);
      }
    }
    // تعليقات (webhook feed)
    for (const c of entry.changes || []) {
      if (c.field === "feed" && c.value && c.value.item === "comment" && c.value.verb === "add") {
        const pageId = (c.value.post_id || env.PAGE_ID || "").split("_")[0];
        // تجاهل تعليقات الصفحة نفسها (منع الحلقات اللانهائية)
        if (c.value.from && pageId && c.value.from.id === pageId) continue;
        const text = pickReply(c.value.message || "", DEFAULT_COMMENT_REPLY);
        await replyToComment(c.value.comment_id, text, env);
      }
    }
  }
}

function pickReply(text, fallback) {
  const t = (text || "").toLowerCase();
  for (const r of KEYWORD_REPLIES) {
    if (r.keywords.some((k) => t.includes(k.toLowerCase()))) return r.reply;
  }
  return fallback;
}

// ---------- 4) استدعاءات Graph API ----------
async function sendMessage(recipientId, text, env) {
  await graphCall(
    "/me/messages",
    {
      messaging_type: "RESPONSE",
      recipient: JSON.stringify({ id: recipientId }),
      message: JSON.stringify({ text }),
    },
    env
  );
}

async function replyToComment(commentId, text, env) {
  await graphCall(`/${commentId}/comments`, { message: text }, env);
}

async function graphCall(path, params, env) {
  const proof = await hmacHex(env.META_APP_SECRET, env.PAGE_ACCESS_TOKEN);
  const qs = new URLSearchParams({
    ...params,
    access_token: env.PAGE_ACCESS_TOKEN,
    appsecret_proof: proof,
  });
  try {
    const res = await fetch(`${GRAPH}${path}?${qs.toString()}`, { method: "POST" });
    if (!res.ok) {
      // سجل الخطأ (يظهر في سجل البناء/التيل في Cloudflare)
      console.error("Graph API error", path, await res.text());
    }
    return res;
  } catch (e) {
    console.error("fetch failed", path, e);
    return null;
  }
}

// ---------- 5) التوقيعات و التشفير ----------
async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function signatureValid(request, env, rawBody) {
  const header = request.headers.get("x-hub-signature-256") || "";
  if (!header.startsWith("sha256=")) return false;
  const expected = "sha256=" + (await hmacHex(env.META_APP_SECRET, rawBody));
  // مقارنة بزمن ثابت
  const a = header;
  const b = expected;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- 6) حذف بيانات المستخدم (Data Deletion Callback) ----------
// رابطه في App Dashboard: Settings > Basic > User data deletion > "Data deletion callback URL"
// = https://bot.laclarc.com/data-deletion
async function handleDataDeletion(request, env) {
  const form = await request.formData();
  const sr = form.get("signed_request") || "";
  const [sigB64, payloadB64] = sr.split(".");
  if (!sigB64 || !payloadB64) {
    return Response.json({ error: "malformed signed_request" }, { status: 400 });
  }
  const b64url = (s) => s.replace(/-/g, "+").replace(/_/g, "/");

  // التحقق من صحة التوقيع بمفتاح app secret
  const expectedHex = await hmacHex(env.META_APP_SECRET, payloadB64);
  const sigBytes = Uint8Array.from(atob(b64url(sigB64)), (ch) => ch.charCodeAt(0));
  if (bytesToHex(sigBytes) !== expectedHex) {
    return Response.json({ error: "invalid signature" }, { status: 400 });
  }

  // البوت لا يخزن أي بيانات في قاعدة بيانات — نؤكد الحذف فقط
  const code = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return Response.json({
    url: env.DATA_DELETION_URL || "https://laclarc.com/privacy",
    confirmation_code: code,
  });
}
