const express = require("express");
const crypto = require("crypto");
const axios = require("axios");

const app = express();

// ============================================================
//  ⚙️  הגדרות — מלא את כל הערכים האלה
// ============================================================
const CONFIG = {
  // Tebex
  TEBEX_SECRET: "YOUR_TEBEX_WEBHOOK_SECRET", // מ-Tebex Dashboard → Webhooks

  // Discord Bot
  DISCORD_BOT_TOKEN: "YOUR_DISCORD_BOT_TOKEN", // מ-Discord Developer Portal
  DISCORD_GUILD_ID: "YOUR_GUILD_ID",           // ID של הסרבר שלך
  DISCORD_LOG_CHANNEL_ID: "YOUR_CHANNEL_ID",   // ID של הערוץ לlogים

  // מיפוי: Package ID ב-Tebex → Role ID בדיסקורד
  // כדי למצוא Package ID: Tebex Dashboard → Packages → לחץ על החבילה → ה-ID ב-URL
  // כדי למצוא Role ID: דיסקורד → Settings → Roles → לחץ ימני על הרול → Copy ID
  PACKAGE_ROLE_MAP: {
    "111111": "DISCORD_ROLE_ID_1", // דרגה 1 — שנה לפי החבילות שלך
    "222222": "DISCORD_ROLE_ID_2", // דרגה 2
    "333333": "DISCORD_ROLE_ID_3", // דרגה 3
    "444444": "DISCORD_ROLE_ID_4", // דרגה 4
    "555555": "DISCORD_ROLE_ID_5", // דרגה 5
    "666666": "DISCORD_ROLE_ID_6", // דרגה 6
  },

  // צבע ה-Embed (hex ללא #, כמספר עשרוני)
  EMBED_COLOR: 0x5865f2, // סגול של דיסקורד — שנה אם תרצה
};
// ============================================================

// קורא raw body לצורך אימות חתימה
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// ── אימות חתימת Tebex ──────────────────────────────────────
function verifySignature(req) {
  const signature = req.headers["x-signature"];
  if (!signature) return false;
  const hmac = crypto
    .createHmac("sha256", CONFIG.TEBEX_SECRET)
    .update(req.rawBody)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(signature));
}

// ── שליחת Embed לדיסקורד ───────────────────────────────────
async function sendEmbed(data) {
  const { minecraftName, email, packageName, packageId, date, discordTag } =
    data;

  const embed = {
    title: "🛒 רכישה חדשה!",
    color: CONFIG.EMBED_COLOR,
    fields: [
      {
        name: "👤 שם Minecraft",
        value: `\`${minecraftName}\``,
        inline: true,
      },
      {
        name: "📧 אימייל",
        value: `\`${email}\``,
        inline: true,
      },
      {
        name: "📦 חבילה",
        value: `**${packageName}**`,
        inline: false,
      },
      {
        name: "🗓️ תאריך",
        value: `<t:${Math.floor(new Date(date).getTime() / 1000)}:F>`,
        inline: true,
      },
    ],
    footer: {
      text: `Package ID: ${packageId}`,
    },
    timestamp: new Date().toISOString(),
  };

  // אם יש Discord tag — הוסף לEmbed
  if (discordTag) {
    embed.fields.splice(1, 0, {
      name: "💬 דיסקורד",
      value: `\`${discordTag}\``,
      inline: true,
    });
  }

  await axios.post(
    `https://discord.com/api/v10/channels/${CONFIG.DISCORD_LOG_CHANNEL_ID}/messages`,
    { embeds: [embed] },
    {
      headers: {
        Authorization: `Bot ${CONFIG.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
      },
    }
  );
}

// ── נתינת רול בדיסקורד ─────────────────────────────────────
async function assignRole(discordUserId, packageId) {
  const roleId = CONFIG.PACKAGE_ROLE_MAP[String(packageId)];
  if (!roleId) {
    console.log(`⚠️ אין רול מוגדר לחבילה: ${packageId}`);
    return;
  }

  // מחפש את המשתמש בסרבר לפי Discord User ID
  await axios.put(
    `https://discord.com/api/v10/guilds/${CONFIG.DISCORD_GUILD_ID}/members/${discordUserId}/roles/${roleId}`,
    {},
    {
      headers: {
        Authorization: `Bot ${CONFIG.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
      },
    }
  );

  console.log(`✅ רול ${roleId} ניתן למשתמש ${discordUserId}`);
}

// ── Webhook endpoint ────────────────────────────────────────
app.post("/webhook/tebex", async (req, res) => {
  // 1. אמת חתימה
  if (!verifySignature(req)) {
    console.log("❌ חתימה לא תקינה — בקשה נדחתה");
    return res.status(401).json({ error: "Invalid signature" });
  }

  const body = req.body;

  // Tebex שולח "validation" בפעם הראשונה — עונים 200
  if (body.type === "validation.webhook") {
    console.log("✅ Webhook validated by Tebex");
    return res.status(200).json({ id: body.id });
  }

  // מטפלים רק באירוע של תשלום שהושלם
  if (body.type !== "payment.completed") {
    return res.status(200).json({ ok: true });
  }

  try {
    const payment = body.subject;

    // ── חלץ נתונים מהתשלום ──────────────────────────────────
    const email = payment.customer?.email || "לא ידוע";
    const date = payment.date || new Date().toISOString();

    // שם מיינקראפט — נמצא ב-username של ה-customer
    const minecraftName =
      payment.customer?.username || payment.customer?.name || "לא ידוע";

    // שדה מותאם שהמשתמש מילא בקופה (Discord Username / ID)
    // ב-Tebex Dashboard: Packages → Custom Fields → תוסיף שדה "discord"
    const discordTag =
      payment.custom?.discord ||
      payment.customer?.custom_fields?.discord ||
      null;

    // Discord User ID (אם הקונה חיבר חשבון דיסקורד דרך Tebex OAuth)
    const discordUserId =
      payment.customer?.discord?.id || null;

    // פרטי החבילה (ייתכן שנקנו מספר חבילות)
    const packages = payment.products || [];

    // שלח Embed אחד עבור כל חבילה שנקנתה
    for (const pkg of packages) {
      const packageId = String(pkg.id);
      const packageName = pkg.name || `חבילה #${packageId}`;

      // שלח embed לדיסקורד
      await sendEmbed({
        minecraftName,
        email,
        packageName,
        packageId,
        date,
        discordTag,
      });

      // תן רול אם יש Discord User ID
      if (discordUserId) {
        await assignRole(discordUserId, packageId);
      } else if (discordTag) {
        // אם יש רק username ולא ID — לוג אזהרה
        console.log(
          `⚠️ יש Discord tag (${discordTag}) אבל לא Discord ID. לא ניתן לתת רול אוטומטית.`
        );
        console.log(
          "💡 כדי לתת רול אוטומטי, הפעל Tebex Discord Integration (OAuth)."
        );
      }
    }

    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("❌ שגיאה בטיפול ב-webhook:", err.response?.data || err.message);
    res.status(500).json({ error: "Internal error" });
  }
});

// ── הפעלה ──────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Webhook server רץ על פורט ${PORT}`);
});
