# laclarc-bot — بوت صفحة Laclarc (رسائل Messenger + تعليقات)

Cloudflare Worker يرد تلقائياً على رسائل وتعليقات صفحة Laclarc على فيسبوك.
**النشر تلقائي**: كل push إلى `main` ينشر عبر Workers Builds.

## المسارات

| المسار | الوظيفة |
|---|---|
| `GET /webhook` | تحقق Meta الأولي (hub.challenge) |
| `POST /webhook` | استقبال الرسائل والتعليقات مع فحص التوقيع X-Hub-Signature-256 |
| `POST /data-deletion` | Data Deletion Callback (حذف بيانات المستخدم) |

## الإعداد لمرة واحدة

### 1) الأسرار في Cloudflare (لا توضع في Git أبداً)

**Workers & Pages → laclarc-bot → Settings → Variables and Secrets → Add Secret**:

| الاسم | القيمة |
|---|---|
| `META_APP_SECRET` | App Secret من App Dashboard > Settings > Basic > Show |
| `META_VERIFY_TOKEN` | نص عشوائي: `openssl rand -hex 32` — احفظ نفس القيمة لخطوة webhook |
| `PAGE_ACCESS_TOKEN` | توكن صفحة Laclarc طويل العمر (الخطوات أدناه) |

### 2) ربط الريبو بـ Worker

في Cloudflare: **Workers & Pages → laclarc-bot → Settings → Build & deployments → Connect to Git** → اختر `Brozac/laclarc-bot-worker` فرع `main` (أو أنشئ Worker من الريبو إذا لم يكن موجوداً بعد).

### 3) توكن الصفحة طويل العمر

1. Graph API Explorer → اختر التطبيق واطلب: `pages_show_list`, `pages_messaging`, `pages_manage_engagement`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`
2. Generate Access Token → اختر صفحة Laclarc
3. حوّله لطويل العمر:

```bash
curl "https://graph.facebook.com/v26.0/oauth/access_token?grant_type=fb_exchange_token&client_id=APP_ID&client_secret=APP_SECRET&fb_exchange_token=SHORT_USER_TOKEN"
```

4. اجلب توكن الصفحة (توكن الصفحة من توكن طويل لا ينتهي):

```bash
curl "https://graph.facebook.com/v26.0/me/accounts?access_token=LONG_LIVED_USER_TOKEN"
```

5. انسخ `access_token` الخاص بالصفحة إلى `PAGE_ACCESS_TOKEN`، و`id` إلى `PAGE_ID` في wrangler.toml (اختياري)

## ربط الـ webhook في Meta

App Dashboard → **Messenger → Settings → Webhooks**:

1. Callback URL: `https://bot.laclarc.com/webhook`
2. Verify token: نفس قيمة `META_VERIFY_TOKEN`
3. Subscribe الحقول: **messages**, **messaging_postbacks**, **feed**

ثم اشتراك الصفحة نفسها (بدونه لا يصل أي حدث):

```bash
curl -X POST "https://graph.facebook.com/v26.0/PAGE_ID/subscribed_apps" \
  -d "subscribed_fields=messages,messaging_postbacks,feed" \
  -d "access_token=PAGE_ACCESS_TOKEN"
```

## إصلاحات مطلوبة في إعدادات التطبيق

Settings > Basic:
- أطفئ `Native or desktop app?` و `Is app secret embedded in the client?`
- فعّل `Require app secret`
- `Server IP allowlist`: **فارغ** (الـ Worker لا يملك IP ثابت)
- User data deletion → **Data deletion callback URL**: `https://bot.laclarc.com/data-deletion`

## الاختبار (وضع Development)

- البوت يرد فقط على حسابات Admin/Developer/Tester قبل القبول في App Review
- أرسل رسالة لصفحتك وعلّق على منشور — يجب أن تصل الردود
- السجلات: Cloudflare → laclarc-bot → Logs

## التشغيل للجمهور

App Review يحتاج: **Business Verification** (ربط الـ business portfolio المعتمد) + الصلاحيات:

`pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`

## تخصيص الردود

عدّل أعلى `worker.js`: `DEFAULT_MESSAGE_REPLY`, `DEFAULT_COMMENT_REPLY`, `KEYWORD_REPLIES`.

## ملاحظات

- Meta قد تعيد إرسال نفس الحدث؛ قد يحدث رد مكرر نادراً — للمنع الكامل أضف KV لتخزين المعرفات المعالجة.
- بعد رد البوت، نافذة الرد الحر للمستخدم 24 ساعة.
- لا ترفع أي توكن أو سر إلى هذا الريبو أبداً.
