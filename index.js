/**
 * WhatsApp bot with QR login - Baileys (@whiskeysockets/baileys)
 *
 * First run  : a QR code appears in the terminal -> scan it with
 *              WhatsApp app > Settings > Linked devices > Link a device
 * Session    : saved in ./session, so you only scan ONCE.
 *              (To log out: delete the ./session folder and restart.)
 *
 * Run        : npm install && npm start
 * Deploy     : Railway / Render / VPS (NOT Vercel - Baileys needs a
 *              persistent WebSocket connection, which serverless cannot do)
 */

import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import http from "node:http";
import fs from "node:fs";
import pino from "pino";
import qrcode from "qrcode-terminal";
import QRCode from "qrcode";
import { handleManageRequest, setBotConnectionState, setWhatsAppSender, notifyPerson, recordChatMessage, recordAIEvent, isChatFocused } from "./lib/panel.js";

import { generateReply } from "./lib/reply.js";
import { learnPair, exportLearned, importLearned } from "./lib/ai.js";

const AUTH_DIR = "./session";
const PORT = process.env.PORT || 3000;

// Latest QR string from Baileys - served as a crisp image on the /qr page
let latestQR = null;

const logger = pino({ level: process.env.LOG_LEVEL || "silent" });

/* ---------- global error safety net ----------
 * Never let an unexpected error kill the process on Render:
 * we log it and keep the bot alive instead.
 */
process.on("uncaughtException", (err) =>
  console.error("[uncaughtException]", err)
);
process.on("unhandledRejection", (err) =>
  console.error("[unhandledRejection]", err)
);

/* ---------- keep-alive status server ----------
 * Render "Web Service" expects the app to listen on $PORT, otherwise it
 * reports "Application exited early" / port timeout and restarts forever.
 *
 *   /      -> status page (link to the QR page)
 *   /qr    -> big, crisp QR image for scanning in the browser
 *             (the terminal/log QR often looks broken on Render's log viewer)
 */
const server = http.createServer(async (req, res) => {
  if (await handleManageRequest(req, res)) return;
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/qr") {
    res.writeHead(200, { "Content-Type": "text/html" });
    if (!latestQR) {
      return res.end(
        `<html><head><meta http-equiv="refresh" content="5"></head>` +
          `<body style="font-family:sans-serif;background:#111;color:#eee;padding:2em">` +
          `<h1>Waiting for QR code...</h1><p>Page refreshes every 5 seconds automatically.</p></body></html>`
      );
    }
    const dataUrl = await QRCode.toDataURL(latestQR, { width: 512 });
    return res.end(
      `<html><head><meta http-equiv="refresh" content="30"></head>` +
        `<body style="font-family:sans-serif;background:#111;color:#eee;text-align:center;padding:2em">` +
        `<h1>Scan this QR with WhatsApp</h1>` +
        `<p>WhatsApp app &gt; Settings &gt; Linked devices &gt; Link a device</p>` +
        `<img src="${dataUrl}" alt="WhatsApp QR" style="background:#fff;padding:16px;border-radius:12px">` +
        `<p style="color:#888">Page refreshes every 30s to show the newest QR.</p>` +
        `</body></html>`
    );
  }

  // default: premium software-style status page
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#080d19"><title>WA Control · Bot Status</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:22px;background:radial-gradient(circle at 15% 10%,#164c5b 0,transparent 32%),radial-gradient(circle at 85% 80%,#243b76 0,transparent 30%),#080d19;color:#edf5ff;font:15px Inter,system-ui,Arial}.wrap{width:min(680px,100%);padding:clamp(24px,6vw,48px);border:1px solid #2b405c;border-radius:28px;background:linear-gradient(145deg,#17263bdf,#0c1525ed);box-shadow:0 35px 90px #0009;backdrop-filter:blur(20px);text-align:center;transform:perspective(1000px) rotateX(1deg)}.logo{margin:auto auto 18px;width:66px;height:66px;display:grid;place-items:center;border-radius:21px;background:linear-gradient(135deg,#39e6b0,#4ca9ff);color:#07131b;font-size:32px;box-shadow:0 12px 30px #39e6b044}h1{font-size:clamp(25px,5vw,36px);margin:0 0 9px}p{color:#9aacc5;line-height:1.7}.state{display:inline-flex;gap:9px;align-items:center;padding:9px 14px;border:1px solid #275e51;border-radius:30px;background:#12352e;color:#79efc5;font-size:12px;font-weight:800;margin:12px 0 18px}.dot{width:8px;height:8px;border-radius:50%;background:#39e6b0;box-shadow:0 0 12px #39e6b0}.actions{display:flex;gap:11px;justify-content:center;flex-wrap:wrap;margin-top:25px}a{padding:13px 18px;border-radius:12px;text-decoration:none;color:#edf5ff;border:1px solid #344a67;background:#1a2a40;font-weight:700;transition:.2s}a.primary{background:linear-gradient(135deg,#39e6b0,#4ca9ff);color:#06131a;border:0}a:hover{transform:translateY(-3px);box-shadow:0 12px 28px #0006}.foot{font-size:11px;margin-top:26px;color:#71839d}</style></head><body><main class="wrap"><div class="logo">◉</div><h1>WA Control Center</h1><p>Your WhatsApp automation system, connected to your business.</p><div class="state"><span class="dot"></span>${latestQR ? "LOGIN REQUIRED · QR READY" : "BOT SERVICE RUNNING"}</div><p>${latestQR ? "WhatsApp login is waiting. Open the QR page and scan it from Linked Devices." : "Your bot is online and waiting for incoming messages."}</p><div class="actions"><a class="primary" href="/manage">Open Manage Dashboard ↗</a><a href="/qr">WhatsApp QR Login</a></div><div class="foot">SECURE BOT STATUS · WA CONTROL</div></main></body></html>`);
});

server.listen(PORT, () =>
  console.log(`Status page on port ${PORT} (QR page: http://localhost:${PORT}/qr)`)
);

async function startBot() {
  console.log("[bot] loading auth state...");
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  // Fetching the latest WA protocol version can fail on some hosts -
  // fall back to Baileys' bundled version instead of crashing.
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch (err) {
    console.warn("[bot] could not fetch latest WA version, using bundled:", err.message);
  }

  console.log("[bot] connecting...");
  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    browser: Browsers.ubuntu("Chrome"),
    // Mark incoming messages as read automatically
    markOnlineOnConnect: true,
    syncFullHistory: false,
  });

  setWhatsAppSender((jid, text) => sock.sendMessage(jid, { text }));
  /* ---------- connection lifecycle ---------- */

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      latestQR = qr;
      setBotConnectionState("qr_required", true);
      console.log("\n=== SCAN THIS QR WITH WHATSAPP ===");
      console.log(`(Or open the /qr page in a browser for a crisp image)`);
      console.log("(WhatsApp app > Settings > Linked devices > Link a device)\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "connecting") {
      setBotConnectionState(latestQR ? "qr_required" : "connecting", !!latestQR);
      console.log("Connecting to WhatsApp...");
    }

    if (connection === "open") {
      latestQR = null;
      setBotConnectionState("connected", false); // logged in - QR no longer needed
      console.log("Connected! Bot is running. Waiting for messages...");
    }

    if (connection === "close") {
      setBotConnectionState("disconnected", false);
      const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        console.error(
          "Logged out from WhatsApp. Resetting session so a fresh QR can be generated..."
        );
        try {
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        } catch {}
        return startBot();
      }
      console.log(`Connection closed (code ${statusCode}). Reconnecting...`);
      // reconnect with fresh socket, reusing the saved session
      startBot();
    }
  });

  /* ---------- incoming messages ---------- */

  // Owner = the WhatsApp account running the bot (fromMe "/..." commands)
  // OR extra numbers in ADMIN_NUMBERS env var (comma separated).
  const ADMIN_NUMBERS = (process.env.ADMIN_NUMBERS || "")
    .split(",")
    .map((s) => s.replace(/\D/g, ""))
    .filter(Boolean);

  function isAdminSender(jid, fromMe) {
    if (fromMe) return true;
    const digits = (jid || "").split("@")[0].replace(/\D/g, "");
    return ADMIN_NUMBERS.includes(digits);
  }

  /* ---------- self-learning AI state ----------
   * pendingQuestions: the customer's last unanswered question per chat.
   * When the owner then replies in that same chat, the pair is saved
   * as a lesson (see lib/ai.js) - this is how the bot trains itself
   * from the owner's mobile, with no API key.
   */
  const pendingQuestions = new Map(); // jid -> { q: string, at: number }
  const LEARN_WINDOW_MS = 15 * 60 * 1000; // owner reply counts up to 15 min later

  // Message ids the BOT itself sent. They also arrive as "fromMe" events,
  // but must never be treated as the owner's training replies.
  const botSentIds = new Set();
  function rememberBotSent(id) {
    if (!id) return;
    botSentIds.add(id);
    if (botSentIds.size > 2000) {
      const it = botSentIds.values();
      for (let i = 0; i < 500; i++) botSentIds.delete(it.next().value);
    }
  }

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      try {
        const jid = msg.key.remoteJid;
        if (!jid || jid === "status@broadcast") continue;
        const fromMe = !!msg.key.fromMe;
        const isGroup = jid.endsWith("@g.us");
        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          "";

        /* ---- AI backup restore: owner sends learned.json as a document ---- */
        const doc = msg.message?.documentMessage;
        if (fromMe && doc?.fileName === "learned.json" && doc.data) {
          try {
            const json = Buffer.from(doc.data, "base64").toString("utf8");
            const n = importLearned(json);
            const sent = await sock.sendMessage(jid, {
              text: `Restored ${n} learned replies from learned.json`,
            });
            rememberBotSent(sent?.key?.id);
          } catch (err) {
            await sock
              .sendMessage(jid, { text: `Restore failed: ${err.message}` })
              .catch(() => {});
          }
          continue;
        }

        if (!text.trim()) continue;
        const trimmed = text.trim();
        if (!fromMe && !isGroup) recordChatMessage(jid, trimmed, "in", msg.pushName || jid.split("@")[0]);
        const isCommand = trimmed.startsWith("/");
        const isBotSent = fromMe && botSentIds.has(msg.key.id);

        /* ---------- OWNER messages (from the owner's mobile) ----------
         * The owner's plain-text reply to a customer trains the AI:
         *   customer question (quoted or last pending) -> owner's answer
         * Never auto-replies to the owner. */
        if (fromMe && !isBotSent && !isCommand) {
          if (!isGroup) {
            recordChatMessage(jid, trimmed, "out", jid.split("@")[0]);
            const quoted =
              msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
              msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ||
              "";
            const pending = pendingQuestions.get(jid);
            const fresh = pending && Date.now() - pending.at < LEARN_WINDOW_MS;
            const question = (quoted || "").trim() || (fresh ? pending.q : "");
            if (question) {
              if (learnPair(question, trimmed, "owner-chat")) {
                console.log(
                  `[ai] learned from owner: "${question.slice(0, 40)}" -> "${trimmed.slice(0, 40)}"`
                );
              }
            }
            pendingQuestions.delete(jid);
          }
          continue; // owner's own chats are never auto-replied
        }
        if (fromMe) {
          // owner command; /aibackup needs the socket, handle it here
          if (isAdminSender(jid, fromMe) && trimmed.startsWith("/aibackup")) {
            const buf = Buffer.from(exportLearned(), "utf8");
            const sent = await sock.sendMessage(jid, {
              document: buf,
              fileName: "learned.json",
              mimetype: "application/json",
            });
            rememberBotSent(sent?.key?.id);
            continue;
          }
          // other owner commands fall through to generateReply below
        }

        // groups: answer only when ENABLE_GROUPS=true is set in the environment
        if (!fromMe && isGroup && process.env.ENABLE_GROUPS !== "true") continue;

        if (!fromMe && !isGroup && isChatFocused(jid)) {
          recordAIEvent(jid, trimmed, "", "paused");
          console.log(`[ai] paused for ${jid}; admin has this chat open`);
          continue;
        }

        // remember the customer's question so the owner's next reply trains the AI
        if (!isGroup) {
          pendingQuestions.set(jid, { q: trimmed, at: Date.now() });
          if (pendingQuestions.size > 500) {
            const oldest = [...pendingQuestions.entries()].sort(
              (a, b) => a[1].at - b[1].at
            )[0];
            if (oldest) pendingQuestions.delete(oldest[0]);
          }
        }

        const result = await generateReply({
          from: jid,
          text: trimmed,
          isAdmin: isAdminSender(jid, fromMe),
          name: msg.pushName || "Customer",
        });
        // Re-check after AI generation in case the admin opened this chat meanwhile.
        if (!fromMe && !isGroup && isChatFocused(jid)) {
          recordAIEvent(jid, trimmed, "", "paused");
          console.log(`[ai] reply suppressed for ${jid}; admin opened the chat`);
          continue;
        }
        if (!result || !result.reply) { if (!fromMe && !isGroup) recordAIEvent(jid, trimmed, "", "no_reply"); continue; }

        if (!fromMe && !isGroup) recordAIEvent(jid, trimmed, result.reply, result.unanswered ? "fallback" : "replied");
        const sent = await sock.sendMessage(jid, { text: result.reply });
        if (!isGroup) recordChatMessage(jid, result.reply, "out", msg.pushName || jid.split("@")[0]);
        rememberBotSent(sent?.key?.id);
        console.log(`Replied to ${jid}: "${trimmed.slice(0, 40)}"`);

        // optionally forward questions the bot could not answer to the owner
        if (
          result.unanswered &&
          process.env.AI_NOTIFY_UNANSWERED === "true" &&
          process.env.ADMIN_NUMBER
        ) {
          const adminJid =
            process.env.ADMIN_NUMBER.replace(/\D/g, "") + "@s.whatsapp.net";
          await sock
            .sendMessage(adminJid, {
              text:
                `*Question the AI could not answer*\n` +
                `Customer: ${msg.pushName || "unknown"} (${jid})\n` +
                `Question: "${trimmed.slice(0, 200)}"\n\n` +
                `Reply to them in their chat and the AI will learn it automatically.`,
            })
            .catch((err) =>
              console.error("AI unanswered notify failed:", err.message)
            );
        }

        // Send business events to the configured Send Person recipient.
        if (result.notify) {
          await notifyPerson(result.notifyEvent || "orders", result.notify);
        }
      } catch (err) {
        console.error("Failed to handle message:", err.message);
      }
    }
  });
}

startBot().catch(async (err) => {
  console.error("[fatal startup error]", err);
  // corrupted session file can crash useMultiFileAuthState - reset and retry
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    console.log("[bot] session folder reset, retrying...");
    await startBot();
  } catch (retryErr) {
    console.error("[fatal] retry failed:", retryErr);
    process.exit(1);
  }
});
