# laclarc-bot — بوت صفحة Laclarc (Messenger + تعليقات، ردود AI)

Cloudflare Worker يرد تلقائياً على رسائل وتعليقات صفحة Laclarc على فيسبوك.

- **المحرك**: Gemini أو Claude للردود الذكية حسب المفاتيح المتوفرة، وإلا رد ترحيبي احتياطي (fallback).
- **الحالة**: dedupe + سجل محادثة في KV (`STATE`) — يصمد عبر إعادة تشغيل العزل (isolate churn).
- **الأمان**: تحقق `X-Hub-Signature-256` بـ HMAC-SHA256 ومقارنة بزمن ثابت.
- **النشر**: حالياً عبر API مباشرة — لا يوجد ربط Git تلقائي فعّال (Builds فارغ). أي push هنا مرآة فقط.

## المسارات

| المسار | الوظيفة |
|---|---|
| `GET /` | فحص الحيّة — "Laclarc Bot is online and active!" |
| `GET /webhook` | تحقق Meta الأولي (hub.challenge) |
| `POST /webhook` | استقبال الرسائل/التعليقات مع فحص التوقيع، ثم رد عبر Send API |
| `POST /data-deletion` | غير منفذ في النسخة الحية الحالية — يُطلب عند التقديم لـ App Review |

## الأسرار في Cloudflare (المفعّلة حالياً)

**Workers & Pages → laclarc-bot → Settings → Variables and Secrets**:

| الاسم | الوظيفة |
|---|---|
| `FB_APP_SECRET` | التحقق من توقيع webhook — نفس App Secret من App Dashboard > Settings > Basic |
| `FB_VERIFY_TOKEN` | نفس القيمة المدخلة في إعدادات webhook في Meta |
| `FB_PAGE_ID` | معرف صفحة Laclarc |
| `FB_PAGE_ACCESS_TOKEN` | توكن الصفحة الدائم (نوع PAGE، `expires_at=0`) |
| `ANTHROPIC_API_KEY` | مفتاح Claude للردود الذكية (مفعّل منذ 2026-12-20) |
| `STATE` | KV namespace: dedupe (`ev:*`) + سجل المحادثة (`hist:*`) |

اختيارية: `CLAUDE_MODEL` (الافتراضي `claude-sonnet-4-5`)، `GEMINI_API_KEY` (له الأولوية إن وُجد)، `GEMINI_MODEL` (الافتراضي `gemini-2.5-flash`).

## منطق الرد

- **الرسائل**: تجاهل echo/postback، dedupe بالـ `mid`، cooldown ‏2.5s لكل مستخدم، ثم AI أو fallback.
- **التعليقات (feed)**: نفس المنطق + سياسة أمان صارمة: لا أسعار ولا تفاصيل طلبات في التعليقات — توجيه لرسالة خاصة.
- إذا ذكر الزبون رقم طلب، يُمرر كسياق للنظام دون اختراع حالة الطلب.
- سجل المحادثة: آخر 6 رسائل لكل مستخدم (TTL 45 دقيقة).

## ربط webhook في Meta

App Dashboard → **Messenger → Settings → Webhooks**:

1. Callback URL: `https://bot.laclarc.com/webhook`
2. Verify token: قيمة `FB_VERIFY_TOKEN`
3. Subscribe الحقول: **messages**, **messaging_postbacks**, **feed** — وتأكد أن اشتراك التطبيق نفسه **Active**

ثم اشتراك الصفحة نفسها (بدونه لا يصل أي حدث):

```bash
curl -X POST "https://graph.facebook.com/v26.0/PAGE_ID/subscribed_apps" \
  -d "subscribed_fields=messages,messaging_postbacks,feed" \
  -d "access_token=PAGE_ACCESS_TOKEN"
```

## التوكن الدائم للصفحة

1. Graph API Explorer → اختر التطبيق واطلب: `pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`, `pages_manage_posts`
2. حوّل التوكن القصير لطويل العمر (fb_exchange_token)، ثم اجلب توكن الصفحة من `/me/accounts` — توكن الصفحة المشتق من توكن نظام/طويل لا ينتهي.
3. حدّث السر `FB_PAGE_ACCESS_TOKEN` في Cloudflare.

## إعدادات التطبيق المطلوبة

Settings > Basic:
- أطفئ `Native or desktop app?` و `Is app secret embedded in the client?`
- `Server IP allowlist`: **فارغ** (الـ Worker لا يملك IP ثابت)
- Data Deletion Callback: يُضبط قبل App Review (النسخة الحية لا تنفذ `/data-deletion` بعد)

## الاختبار (وضع Development)

- البوت يرد فقط على حسابات Admin/Developer/Tester قبل القبول في App Review.
- أرسل رسالة لصفحتك وعلّق على منشور — يجب أن تصل الردود في ثوانٍ.
- السجلات: Cloudflare → laclarc-bot → Logs (أو `wrangler tail laclarc-bot`).

## التشغيل للجمهور

App Review يحتاج: **Business Verification** + الصلاحيات:
`pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`.

## ملاحظات تشغيلية

- Meta قد تعيد إرسال نفس الحدث؛ dedupe في KV يقلل التكرار لكن الاتساق النهائي لـ KV قد يسمح بتكرار نادر خلال أول ~60 ثانية.
- بعد رد البوت، نافذة الرد الحر للمستخدم 24 ساعة.
- إذا كانت الردود تجيك بنص الترحيب العام (fallback) بدل رد ذكي → راجع `ANTHROPIC_API_KEY`/`GEMINI_API_KEY` (صلاحية المفتاح والـ billing والمنطقة).
- لا ترفع أي توكن أو سر إلى هذا الريبو أبداً.
