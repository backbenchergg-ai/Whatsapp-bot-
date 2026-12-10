/**
 * WhatsApp bot with QR login - Baileys (@whiskeysockets/baileys)
 *
 * First run  : a QR code appears in the terminal/logs -> scan it with
 *              WhatsApp app > Settings > Linked devices > Link a device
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

import { generateReply } from "./lib/reply.js";

const AUTH_DIR = "./session";
const PORT = process.env.PORT || 3000;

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
 * This tiny server satisfies the health check AND gives you a status page.
 * It works on Background Workers too (PORT is just unused there).
 */
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(
      `<html><body style="font-family:sans-serif;background:#111;color:#4ade80;padding:2em">` +
        `<h1>WhatsApp bot is running</h1><p>Scan the QR code from the service Logs page.</p></body></html>`
    );
  })
  .listen(PORT, () => console.log(`Status page listening on port ${PORT}`));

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
      console.log("\n=== SCAN THIS QR WITH WHATSAPP ===");
      console.log("(WhatsApp app > Settings > Linked devices > Link a device)\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "connecting") {
      console.log("Connecting to WhatsApp...");
    }

    if (connection === "open") {
      console.log("Connected! Bot is running. Waiting for messages...");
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

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      try {
        // skip our own messages and status broadcasts
        if (msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid === "status@broadcast") continue;
        // groups: answer only when ENABLE_GROUPS=true is set in the environment
        const isGroup = jid.endsWith("@g.us");
        if (isGroup && process.env.ENABLE_GROUPS !== "true") continue;

        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          "";
        if (!text.trim()) continue;

        const replyText = generateReply({ from: jid, text: text.trim() });
        if (!replyText) continue;

        await sock.sendMessage(jid, { text: replyText });
        console.log(`Replied to ${jid}: "${text.trim().slice(0, 40)}"`);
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
