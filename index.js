/**
 * WhatsApp Business Management Bot - Baileys (@whiskeysockets/baileys)
 *
 * First run  : a QR code appears in the terminal AND on the /qr web page ->
 *              scan it with WhatsApp app > Settings > Linked devices > Link a device
 * Session    : saved in ./session, so you only scan ONCE.
 *              (To log out: delete the ./session folder and restart.)
 *
 * Run        : npm install && npm start
 * Deploy     : Render (Web Service or Background Worker) / Railway / VPS
 *              (NOT Vercel - Baileys needs a persistent WebSocket connection,
 *              which serverless cannot do)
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

import { generateReply } from "./lib/reply.js";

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

  // default: status page
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(
    `<html><body style="font-family:sans-serif;background:#111;color:#4ade80;padding:2em">` +
      `<h1>WhatsApp Business Bot is running</h1>` +
      (latestQR
        ? `<p>QR login pending - <a href="/qr" style="color:#facc15">click here to open the QR page</a></p>`
        : `<p>Logged in and waiting for messages.</p>`)
  );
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

  /* ---------- connection lifecycle ---------- */

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      latestQR = qr;
      console.log("\n=== SCAN THIS QR WITH WHATSAPP ===");
      console.log(`(Or open the /qr page in a browser for a crisp image)`);
      console.log("(WhatsApp app > Settings > Linked devices > Link a device)\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "connecting") {
      console.log("Connecting to WhatsApp...");
    }

    if (connection === "open") {
      latestQR = null; // logged in - QR no longer needed
      console.log("Connected! Business bot is running. Waiting for messages...");
    }

    if (connection === "close") {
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

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      try {
        const jid = msg.key.remoteJid;
        if (!jid || jid === "status@broadcast") continue;
        const fromMe = !!msg.key.fromMe;
        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          "";
        if (!text.trim()) continue;

        const isCommand = text.trim().startsWith("/");
        // ignore the owner's own normal chats, but allow owner "/" commands
        if (fromMe && !isCommand) continue;
        // groups: answer only when ENABLE_GROUPS=true is set in the environment
        if (!fromMe && jid.endsWith("@g.us") && process.env.ENABLE_GROUPS !== "true") continue;

        const result = generateReply({
          from: jid,
          text: text.trim(),
          isAdmin: isAdminSender(jid, fromMe),
          name: msg.pushName || "Customer",
        });
        if (!result || !result.reply) continue;

        await sock.sendMessage(jid, { text: result.reply });
        console.log(`Replied to ${jid}: "${text.trim().slice(0, 40)}"`);

        // notify the shop owner about new orders etc.
        if (result.notify && process.env.ADMIN_NUMBER) {
          const adminJid =
            process.env.ADMIN_NUMBER.replace(/\D/g, "") + "@s.whatsapp.net";
          await sock
            .sendMessage(adminJid, { text: result.notify })
            .catch((err) =>
              console.error("Admin notify failed:", err.message)
            );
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
