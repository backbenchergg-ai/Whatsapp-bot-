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
import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import pino from "pino";
import qrcode from "qrcode-terminal";
import QRCode from "qrcode";
import { handleManageRequest, setBotConnectionState, setWhatsAppSender, notifyPerson, recordChatMessage, recordAIEvent, isChatFocused, getChatSettings } from "./lib/panel.js";

import { generateReply } from "./lib/reply.js";
import { matchAutomationReply } from "./lib/auto-responder.js";
import { learnPair, exportLearned, importLearned } from "./lib/ai.js";

const AUTH_DIR = "./session";
const PORT = process.env.PORT || 3000;

// Latest QR string from Baileys - served as a crisp image on the /qr page
let latestQR = null;
let activeSocket = null;
let lastPairingRequestAt = 0;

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

  if (url.pathname === "/download") {
    res.writeHead(302, { Location: "https://github.com/backbenchergg-ai/Whatsapp-bot-/releases/latest/download/WA-Control.apk", "Cache-Control": "no-store" });
    return res.end();
  }

  if (url.pathname === "/pair" && req.method === "POST") {
    const expectedPassword = String(process.env.ADMIN_PANEL_PASSWORD || "@bbarmy01");
    let body = "";
    for await (const chunk of req) { body += chunk; if (body.length > 4096) { res.writeHead(413, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Request too large." })); } }
    let input;
    try { input = JSON.parse(body || "{}"); } catch { res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Invalid request." })); }
    const suppliedPassword = String(input.password || "");
    const suppliedBuffer = Buffer.from(suppliedPassword);
    const expectedBuffer = Buffer.from(expectedPassword);
    if (suppliedBuffer.length !== expectedBuffer.length || !timingSafeEqual(suppliedBuffer, expectedBuffer)) { res.writeHead(401, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Wrong admin password." })); }
    const phone = String(input.phone || "").replace(/\D/g, "");
    if (phone.length < 10 || phone.length > 15) { res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Enter the phone number with country code, digits only." })); }
    if (!activeSocket || activeSocket.ws?.readyState !== 1) { res.writeHead(503, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "WhatsApp connection is not ready yet. Wait a few seconds and retry." })); }
    if (Date.now() - lastPairingRequestAt < 60000) { res.writeHead(429, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Please wait one minute before requesting another code." })); }
    lastPairingRequestAt = Date.now();
    try {
      const code = await activeSocket.requestPairingCode(phone);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ code }));
    } catch (err) { console.error("[pairing] code request failed:", err.message); res.writeHead(500, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Could not create pairing code. Check Render logs and try again." })); }
  }

  if (url.pathname === "/qr") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    const page = (inner, seconds) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#04060d"><meta http-equiv="refresh" content="${seconds}"><title>WA Control · QR Login</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:18px;background:#04060d;color:#eef4ff;font:15px system-ui,Arial;overflow-x:hidden}
body:before{content:"";position:fixed;inset:-25%;z-index:-2;pointer-events:none;filter:blur(30px);background:radial-gradient(36% 40% at 16% 10%,rgba(57,230,176,.2),transparent 62%),radial-gradient(40% 44% at 84% 24%,rgba(76,169,255,.16),transparent 62%),radial-gradient(46% 46% at 52% 104%,rgba(146,102,255,.14),transparent 62%);animation:aurora 18s ease-in-out infinite alternate}
@keyframes aurora{0%{transform:scale(1) rotate(0deg)}50%{transform:scale(1.07) rotate(1.6deg)}100%{transform:scale(1.04) rotate(-1.6deg)}}
.bg3d{position:fixed;inset:0;z-index:-1;pointer-events:none}.bg3d span{position:absolute;border-radius:50%;filter:blur(52px);opacity:.45;animation:drift 15s ease-in-out infinite alternate}.bg3d span:nth-child(1){width:280px;height:280px;left:-80px;top:12%;background:rgba(57,230,176,.2)}.bg3d span:nth-child(2){width:230px;height:230px;right:-70px;bottom:16%;background:rgba(76,169,255,.28);animation-delay:-5s}.bg3d span:nth-child(3){width:200px;height:200px;left:34%;top:-70px;background:rgba(146,102,255,.24);animation-delay:-9s}.bg3d span:nth-child(4){width:170px;height:170px;right:14%;top:-60px;background:rgba(37,211,102,.18);animation-delay:-3s}.bg3d span:nth-child(5){width:150px;height:150px;left:8%;bottom:-60px;background:rgba(76,169,255,.22);animation-delay:-12s}
@keyframes drift{from{transform:translate3d(0,16px,0)}to{transform:translate3d(26px,-20px,0) scale(1.12)}}
.card{width:min(520px,100%);padding:clamp(24px,5vw,38px);text-align:center;border:1px solid transparent;border-radius:26px;background:linear-gradient(150deg,rgba(255,255,255,.06),rgba(255,255,255,.01)),linear-gradient(160deg,rgba(26,37,60,.85),rgba(14,21,37,.92)) padding-box,linear-gradient(140deg,rgba(57,230,176,.6),rgba(76,169,255,.4),transparent 80%) border-box;box-shadow:0 30px 70px -18px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.1);backdrop-filter:blur(18px);animation:cardIn .6s ease}
@keyframes cardIn{from{opacity:0;transform:translateY(18px) scale(.97)}to{opacity:1;transform:none}}
.brand{color:#9fb4c9;font-size:12px;font-weight:800;letter-spacing:2px;margin-bottom:22px}.logo{display:inline-grid;place-items:center;width:44px;height:44px;margin-right:9px;border-radius:14px;background:linear-gradient(135deg,#25d366,#9af0c1);color:#062719;font-size:24px;vertical-align:middle;box-shadow:0 10px 26px rgba(37,211,102,.35),inset 0 1px 2px rgba(255,255,255,.5);animation:float 5s ease-in-out infinite,logoglow 3s ease-in-out infinite}
@keyframes logoglow{0%,100%{box-shadow:0 10px 26px rgba(37,211,102,.35),0 0 0 0 rgba(57,230,176,.4),inset 0 1px 2px rgba(255,255,255,.5)}70%{box-shadow:0 10px 30px rgba(37,211,102,.6),0 0 0 12px rgba(57,230,176,0),inset 0 1px 2px rgba(255,255,255,.5)}}
@keyframes float{50%{transform:translateY(-4px)}}
h1{font-size:clamp(26px,6vw,34px);margin:0 0 10px;background:linear-gradient(120deg,#eef4ff 30%,#39e6b0 75%);background-size:200% auto;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:shimmer 4.5s linear infinite}
@keyframes shimmer{to{background-position:200% center}}
.sub{color:#a9bbce;line-height:1.6}
.pill{display:inline-flex;align-items:center;gap:8px;margin:8px 0 18px;padding:8px 14px;border-radius:30px;background:rgba(18,59,48,.5);border:1px solid rgba(40,107,83,.8);color:#8df0b9;font-size:11px;font-weight:800;letter-spacing:1px;box-shadow:0 8px 22px -10px rgba(57,230,176,.4)}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#36df8b;margin-right:4px;box-shadow:0 0 12px #36df8b;animation:pulse 1.6s infinite}
@keyframes pulse{50%{opacity:.35}}
.qr{display:inline-block;position:relative;padding:14px;background:linear-gradient(145deg,#fff,#eef4f8);border-radius:22px;box-shadow:0 18px 44px -12px rgba(57,230,176,.45),0 8px 22px rgba(0,0,0,.5),inset 0 2px 3px rgba(255,255,255,.8);transition:transform .3s}
.qr:hover{transform:perspective(900px) rotateX(3deg) translateY(-3px)}
.qr:after{content:"";position:absolute;left:6%;right:6%;top:10%;height:3px;border-radius:4px;background:linear-gradient(90deg,transparent,#25d366,transparent);box-shadow:0 0 16px rgba(37,211,102,.9);animation:scan 2.8s ease-in-out infinite alternate}
@keyframes scan{from{top:10%}to{top:88%}}
.qr img{display:block;width:min(68vw,290px);height:auto}
.steps{margin-top:20px;padding:16px;text-align:left;line-height:1.9;color:#c9d6e4;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}
.steps b{color:white}
.pairbox{margin-top:22px;padding:18px;text-align:left;border:1px solid rgba(255,255,255,.14);border-radius:18px;background:rgba(255,255,255,.05)}
.pairbox h2{font-size:18px;margin:0 0 8px}
.pairbox input{width:100%;padding:13px;margin:7px 0;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(4,8,16,.65);color:#fff;font:inherit;outline:none;transition:.2s}
.pairbox input:focus{border-color:#39e6b0;box-shadow:0 0 0 3px rgba(57,230,176,.2)}
.pairbox button{width:100%;padding:13px;margin-top:7px;border:0;border-radius:12px;background:linear-gradient(135deg,#25d366,#9af0c1);color:#062719;font-weight:800;font:inherit;cursor:pointer;position:relative;overflow:hidden;box-shadow:0 12px 28px -10px rgba(37,211,102,.5);transition:.18s}
.pairbox button:hover{transform:translateY(-2px)}
.pairbox button:active{transform:scale(.97)}
.pairbox button:after{content:"";position:absolute;top:0;left:-70%;width:45%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.65),transparent);transform:skewX(-18deg);animation:shine 3.2s ease-in-out infinite}
@keyframes shine{0%{left:-70%}55%,100%{left:135%}}
.pairbox small{display:block;color:#9fb4c9;line-height:1.5;margin-top:9px}
#pairResult{font-weight:800;word-break:break-word;line-height:1.7}
#pairResult.ok{color:#39e6b0;text-shadow:0 0 18px rgba(57,230,176,.55);animation:pop .55s cubic-bezier(.22,1.4,.36,1)}
#pairResult.err{color:#ff6b86}
@keyframes pop{0%{transform:scale(.55);opacity:0}70%{transform:scale(1.06)}100%{transform:scale(1)}}
.links{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:20px}
a{padding:12px 16px;border-radius:13px;text-decoration:none;color:#edf5ff;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.15);font-weight:700;transition:.2s;box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}
a:hover{transform:translateY(-3px);box-shadow:0 14px 30px -10px rgba(57,230,176,.4);border-color:#39e6b0}
a:first-child{background:linear-gradient(135deg,#25d366,#9af0c1);color:#062719;border:0}
.foot{font-size:11px;color:#8196ad;margin-top:18px}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body><div class="bg3d" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><main class="card"><div class="brand"><span class="logo">◉</span> WA CONTROL CENTER</div>${inner}<section class="pairbox"><h2>Login with phone number</h2><p class="sub">No QR scan needed. Enter your WhatsApp number with country code (example: 91XXXXXXXXXX).</p><form id="pairForm"><input id="pairPhone" inputmode="numeric" autocomplete="tel" placeholder="Country code + mobile number" required><input id="pairToken" type="password" autocomplete="off" placeholder="Admin dashboard password" required><button type="submit">Get Pairing Code</button></form><p id="pairResult" role="status"></p><small>Enter the code in WhatsApp → Linked devices → Link a device → Link with phone number instead.</small></section><script>document.getElementById('pairForm').addEventListener('submit',async e=>{e.preventDefault();const out=document.getElementById('pairResult');out.textContent='Generating code…';try{const r=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone:document.getElementById('pairPhone').value,password:document.getElementById('pairToken').value})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');out.className='ok';out.innerHTML='Your pairing code:<br><b style="display:inline-block;font-size:36px;letter-spacing:7px;margin:8px 0">'+d.code+'</b><br>Enter it in WhatsApp → Linked devices → Link with phone number instead.';}catch(err){out.className='err';out.textContent=err.message;}});</script><div class="links"><a href="/">Bot Status</a><a href="/manage">Manage Dashboard ↗</a><a href="/download">Download Android APK</a></div><div class="foot">QR refreshes automatically · Keep this page private</div></main></body></html>`;
    if (!latestQR) return res.end(page(`<div class="pill"><span class="dot"></span>WAITING FOR QR</div><h1>Preparing secure login</h1><p class="sub">Your WhatsApp QR code will appear here automatically when the bot is ready.</p><div class="steps">1. Keep this page open.<br>2. Wait for the QR code to appear.<br>3. Scan it from WhatsApp → Linked devices → Link a device.</div>`, 5));
    const dataUrl = await QRCode.toDataURL(latestQR, { width: 640, margin: 1, errorCorrectionLevel: "H" });
    return res.end(page(`<div class="pill"><span class="dot"></span>LOGIN REQUIRED · QR READY</div><h1>Connect WhatsApp</h1><p class="sub">Scan this code using the WhatsApp account you want to connect.</p><div class="qr"><img src="${dataUrl}" alt="WhatsApp QR code"></div><div class="steps"><b>How to scan</b><br>1. Open WhatsApp on your phone.<br>2. Go to <b>Settings → Linked devices</b>.<br>3. Tap <b>Link a device</b> and scan this QR.</div>`, 30));
  }
  // default: premium 3D software-style status page
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#04060d"><title>WA Control · Bot Status</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:22px;background:#04060d;color:#edf5ff;font:15px Inter,system-ui,Arial;overflow-x:hidden}
body:before{content:"";position:fixed;inset:-25%;z-index:-2;pointer-events:none;filter:blur(30px);background:radial-gradient(36% 40% at 16% 10%,rgba(57,230,176,.2),transparent 62%),radial-gradient(40% 44% at 84% 24%,rgba(76,169,255,.16),transparent 62%),radial-gradient(46% 46% at 52% 104%,rgba(146,102,255,.14),transparent 62%);animation:aurora 18s ease-in-out infinite alternate}
@keyframes aurora{0%{transform:scale(1) rotate(0deg)}50%{transform:scale(1.07) rotate(1.6deg)}100%{transform:scale(1.04) rotate(-1.6deg)}}
.bg3d{position:fixed;inset:0;z-index:-1;pointer-events:none}.bg3d span{position:absolute;border-radius:50%;filter:blur(52px);opacity:.45;animation:drift 15s ease-in-out infinite alternate}.bg3d span:nth-child(1){width:280px;height:280px;left:-80px;top:14%;background:rgba(57,230,176,.2)}.bg3d span:nth-child(2){width:230px;height:230px;right:-70px;bottom:20%;background:rgba(76,169,255,.28);animation-delay:-5s}.bg3d span:nth-child(3){width:210px;height:210px;left:30%;bottom:-80px;background:rgba(146,102,255,.24);animation-delay:-9s}.bg3d span:nth-child(4){width:160px;height:160px;right:18%;top:-60px;background:rgba(37,211,102,.18);animation-delay:-3s}.bg3d span:nth-child(5){width:140px;height:140px;left:-50px;bottom:8%;background:rgba(76,169,255,.2);animation-delay:-12s}
@keyframes drift{from{transform:translate3d(0,16px,0)}to{transform:translate3d(26px,-20px,0) scale(1.12)}}
.wrap{width:min(680px,100%);padding:clamp(26px,6vw,50px);text-align:center;border:1px solid transparent;border-radius:28px;background:linear-gradient(150deg,rgba(255,255,255,.07),rgba(255,255,255,.012) 55%),linear-gradient(160deg,rgba(26,37,60,.85),rgba(14,21,37,.93)) padding-box,linear-gradient(140deg,rgba(57,230,176,.65),rgba(76,169,255,.45),transparent 80%) border-box;box-shadow:0 35px 80px -18px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.1);backdrop-filter:blur(20px);animation:cardIn .6s ease;transform:perspective(1200px) rotateX(1deg)}
@keyframes cardIn{from{opacity:0;transform:translateY(18px) scale(.97)}to{opacity:1;transform:perspective(1200px) rotateX(1deg)}}
.wrap>*:not(.logo){animation:rise .7s cubic-bezier(.22,1,.36,1) backwards}
.wrap>*:nth-child(2){animation-delay:.08s}.wrap>*:nth-child(3){animation-delay:.16s}.wrap>*:nth-child(4){animation-delay:.24s}.wrap>*:nth-child(5){animation-delay:.32s}.wrap>*:nth-child(6){animation-delay:.4s}
@keyframes rise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
.logo{margin:auto auto 18px;width:68px;height:68px;display:grid;place-items:center;position:relative;border-radius:22px;background:linear-gradient(135deg,#39e6b0,#4ca9ff);color:#07131b;font-size:33px;box-shadow:0 14px 34px rgba(57,230,176,.35),inset 0 2px 4px rgba(255,255,255,.5),inset 0 -3px 6px rgba(0,0,0,.25);animation:float 5s ease-in-out infinite}
@keyframes float{50%{transform:translateY(-5px)}}
.logo:after{content:"";position:absolute;inset:-2px;border-radius:24px;border:2px solid rgba(57,230,176,.55);animation:ping 2.6s cubic-bezier(0,0,.2,1) infinite}
@keyframes ping{0%{transform:scale(1);opacity:.7}80%,100%{transform:scale(1.6);opacity:0}}
h1{font-size:clamp(25px,5vw,36px);margin:0 0 9px;background:linear-gradient(120deg,#eef4ff 30%,#39e6b0 78%);background-size:200% auto;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:shimmer 4.5s linear infinite}
@keyframes shimmer{to{background-position:200% center}}
p{color:#9aacc5;line-height:1.7}
.state{display:inline-flex;gap:9px;align-items:center;padding:9px 15px;border:1px solid rgba(57,230,176,.4);border-radius:30px;background:rgba(18,53,46,.55);color:#79efc5;font-size:12px;font-weight:800;margin:12px 0 18px;box-shadow:0 10px 26px -12px rgba(57,230,176,.5)}
.dot{width:8px;height:8px;border-radius:50%;background:#39e6b0;box-shadow:0 0 12px #39e6b0;animation:pulse 1.6s infinite}
@keyframes pulse{50%{opacity:.35}}
.actions{display:flex;gap:11px;justify-content:center;flex-wrap:wrap;margin-top:25px}
a{padding:13px 18px;border-radius:13px;text-decoration:none;color:#edf5ff;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);font-weight:700;transition:.2s;box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}
a.primary{position:relative;overflow:hidden;background:linear-gradient(135deg,#39e6b0,#4ca9ff);color:#06131a;border:0;box-shadow:0 14px 32px -10px rgba(57,230,176,.5)}
a.primary:after{content:"";position:absolute;top:0;left:-70%;width:45%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-18deg);animation:shine 3.4s ease-in-out infinite}
@keyframes shine{0%{left:-70%}55%,100%{left:135%}}
a:hover{transform:translateY(-3px);box-shadow:0 16px 34px -12px rgba(57,230,176,.4)}
.foot{font-size:11px;margin-top:26px;color:#71839d}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body><div class="bg3d" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><main class="wrap"><div class="logo">◉</div><h1>WA Control Center</h1><p>Your WhatsApp automation system, connected to your business.</p><div class="state"><span class="dot"></span>${latestQR ? "LOGIN REQUIRED · QR READY" : "BOT SERVICE RUNNING"}</div><p>${latestQR ? "WhatsApp login is waiting. Open the QR page and scan it from Linked Devices." : "Your bot is online and waiting for incoming messages."}</p><div class="actions"><a class="primary" href="/manage">Open Manage Dashboard ↗</a><a href="/qr">WhatsApp QR Login</a><a href="/download">Download Android APK</a></div><div class="foot">SECURE BOT STATUS · WA CONTROL</div></main></body></html>`);
});

server.listen(PORT, () =>
  console.log(`Status page on port ${PORT} (QR page: http://localhost:${PORT}/qr)`)
);

// Never die on a transient listen error - Render would report
// "Application exited early" and keep restarting the service.
server.on("error", (err) => {
  console.error("[server] error:", err.message);
});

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

  activeSocket = sock;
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

        if (!fromMe && !isGroup && getChatSettings(jid).replyMode === "manual") {\n          recordAIEvent(jid, trimmed, "", "manual_only");\n          console.log(`[ai] manual-only mode for ${jid}; auto-reply skipped`);\n          continue;\n        }\n\n        if (!fromMe && !isGroup && isChatFocused(jid)) {
          recordAIEvent(jid, trimmed, "", "paused");
          console.log(`[ai] paused for ${jid}; admin has this chat open`);
          continue;
        }

        // Run approved keyword auto-replies before the conversational AI.
        if (!fromMe && !isGroup) {
          const rule = matchAutomationReply(jid, trimmed);
          if (rule && rule.reply) {
            if (rule.delay) await new Promise(resolve => setTimeout(resolve, rule.delay * 1000));
            const sent = await sock.sendMessage(jid, { text: rule.reply });
            rememberBotSent(sent?.key?.id);
            recordChatMessage(jid, rule.reply, "out", jid.split("@")[0]);
            recordAIEvent(jid, trimmed, rule.reply, "rule:" + rule.rule);
            continue;
          }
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
        // Payment replies can carry a UPI QR image - send it as a photo with caption.
        const sent = result.image
          ? await sock.sendMessage(jid, { image: result.image, caption: result.reply })
          : await sock.sendMessage(jid, { text: result.reply });
        if (!isGroup) recordChatMessage(jid, result.reply, "out", msg.pushName || jid.split("@")[0]);
        rememberBotSent(sent?.key?.id);
        console.log(`Replied to ${jid}: "${trimmed.slice(0, 40)}"`);

        // Payment verification/rejection also informs the customer directly.
        if (result.dm?.jid && result.dm.text) {
          await sock
            .sendMessage(result.dm.jid, { text: result.dm.text })
            .catch((err) => console.error("Customer dm failed:", err.message));
        }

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

startBot().catch((err) => {
  // A transient startup error (disk hiccup, network) must NOT kill the
  // process - Render would show "Application exited early". Keep the HTTP
  // status page alive and retry the WhatsApp connection every 10 seconds.
  console.error("[fatal startup error] Session files were preserved. Retrying in 10s:", err.message);
  const retry = () =>
    startBot().catch((e) => {
      console.error("[startup retry failed] Trying again in 10s:", e.message);
      setTimeout(retry, 10000);
    });
  setTimeout(retry, 10000);
});
