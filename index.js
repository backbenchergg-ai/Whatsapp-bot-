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
import pino from "pino";
import qrcode from "qrcode-terminal";

import { generateReply } from "./lib/reply.js";

const AUTH_DIR = "./session";

const logger = pino({ level: process.env.LOG_LEVEL || "silent" });

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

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
          "Logged out from WhatsApp. Delete the ./session folder and restart to scan the QR again."
        );
        process.exit(1);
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

startBot().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
