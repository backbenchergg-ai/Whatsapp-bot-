import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import crypto from "node:crypto";
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server";

const execFileAsync = promisify(execFile);
const validAdminSessions = new Set();
import { aiStats, listLearned, setAutoReply, forgetPair, learnPair, exportLearned } from "./ai.js";
import { listPayments, verifyPayment, rejectPayment } from "./payments.js";
import { readAutomation, saveAutomation } from "./auto-responder.js";

let botConnection = { state: "starting", qrAvailable: false, updatedAt: new Date().toISOString() };
let whatsappSender = null;
const SETTINGS_FILE = path.resolve("./notify-settings.json");
function readNotifySettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    return { phone: String(s.phone || ""), events: { orders: s.events?.orders !== false, orderStatus: s.events?.orderStatus !== false, products: s.events?.products !== false, connection: s.events?.connection !== false } };
  } catch {
    return { phone: String(process.env.ADMIN_NUMBER || ""), events: { orders: true, orderStatus: true, products: true, connection: true } };
  }
}
function saveNotifySettings(s) { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2)); }
export function setWhatsAppSender(sender) { whatsappSender = sender; }
export async function notifyPerson(event, message) {
  const s = readNotifySettings();
  if (!s.phone || !s.events[event] || !whatsappSender) return false;
  const digits = s.phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;
  try { await whatsappSender(digits + "@s.whatsapp.net", message); return true; }
  catch (err) { console.error("[notify] WhatsApp update failed:", err.message); return false; }
}
export function setBotConnectionState(state, qrAvailable = false) {
  const changed = botConnection.state !== state;
  botConnection = { state, qrAvailable, updatedAt: new Date().toISOString() };
  if (changed && state !== "starting") notifyPerson("connection", "🤖 WhatsApp bot connection update: " + state.toUpperCase());
}

const DB_FILE = path.resolve("./data.json");
const CHAT_FILE = path.resolve("./chats.json");
const AI_LOG_FILE = path.resolve("./ai-activity.json");
const focusedChats = new Map();
const PASSKEY_FILE = path.resolve("./admin-passkeys.json");
const passkeyChallenges = new Map();
function readPasskeys(){try{return JSON.parse(fs.readFileSync(PASSKEY_FILE,"utf8"));}catch{return [];}}
function writePasskeys(x){fs.writeFileSync(PASSKEY_FILE,JSON.stringify(x,null,2),{mode:0o600});}
function webauthnSite(req){const host=String(req.headers["x-forwarded-host"]||req.headers.host||"localhost").split(",")[0].trim();const proto=String(req.headers["x-forwarded-proto"]||(host.startsWith("localhost")?"http":"https")).split(",")[0].trim();return {rpID:host.replace(/:\d+$/,""),origin:proto+"://"+host};}
function readAILogs(){try{return JSON.parse(fs.readFileSync(AI_LOG_FILE,"utf8"));}catch{return [];}}
export function recordAIEvent(jid,customer,reply,status="replied"){const logs=readAILogs();logs.push({jid,customer:String(customer||"").slice(0,1500),reply:String(reply||"").slice(0,3000),status,at:new Date().toISOString()});if(logs.length>500)logs.splice(0,logs.length-500);fs.writeFileSync(AI_LOG_FILE,JSON.stringify(logs,null,2));}
export function isChatFocused(jid){const until=focusedChats.get(jid)||0;if(until<Date.now()){focusedChats.delete(jid);return false;}return true;}
function readChats() { try { return JSON.parse(fs.readFileSync(CHAT_FILE,"utf8")); } catch { return {}; } }
function writeChats(x) { fs.writeFileSync(CHAT_FILE,JSON.stringify(x,null,2)); }
export function getChatSettings(jid) {
  const chat = readChats()[jid] || {};
  return { replyMode: chat.replyMode === "manual" ? "manual" : "ai", tags: Array.isArray(chat.tags) ? chat.tags : [] };
}
export function recordChatMessage(jid,text,direction,name="") {
 if(!jid || jid.endsWith("@g.us") || jid==="status@broadcast" || !String(text||"").trim()) return;
 const all=readChats(), chat=all[jid]||{jid,name:name||jid.split("@")[0],messages:[]};
 if(name) chat.name=name;
 chat.messages.push({text:String(text).slice(0,4000),direction,at:new Date().toISOString()});
 if(chat.messages.length>500) chat.messages=chat.messages.slice(-500);
 chat.updatedAt=new Date().toISOString(); all[jid]=chat;
 const keys=Object.keys(all).sort((a,b)=>String(all[b].updatedAt).localeCompare(String(all[a].updatedAt)));
 keys.slice(500).forEach(k=>delete all[k]); writeChats(all);
}

const SESSION_DIR = path.resolve("./session");
const html = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#04060d"><title>WA Control · Command Center</title>
<style>
:root{color-scheme:dark;--bg:#04060d;--panel:rgba(14,21,37,.72);--panel2:rgba(26,37,60,.6);--line:rgba(128,158,210,.18);--text:#eef4ff;--muted:#8ea0bc;--accent:#39e6b0;--accent2:#4ca9ff;--danger:#ff6b86;--shadow:0 26px 60px -14px rgba(0,0,0,.8);--glow:rgba(57,230,176,.2);--grid:rgba(140,165,210,.055);--ease:cubic-bezier(.22,1,.36,1)}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;min-height:100vh;color:var(--text);font:14px Inter,ui-sans-serif,system-ui,Arial;background:var(--bg);overflow-x:hidden}
body:before{content:"";position:fixed;inset:-25%;z-index:-2;pointer-events:none;filter:blur(30px);background:radial-gradient(36% 40% at 16% 10%,var(--glow),transparent 62%),radial-gradient(40% 44% at 84% 24%,rgba(76,169,255,.16),transparent 62%),radial-gradient(46% 46% at 52% 104%,rgba(146,102,255,.14),transparent 62%);animation:aurora 18s ease-in-out infinite alternate}
body:after{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:46px 46px;-webkit-mask-image:radial-gradient(ellipse 85% 70% at 50% 0,#000 25%,transparent 78%);mask-image:radial-gradient(ellipse 85% 70% at 50% 0,#000 25%,transparent 78%)}
@keyframes aurora{0%{transform:translate3d(0,0,0) scale(1) rotate(0deg)}50%{transform:translate3d(-2%,2%,0) scale(1.07) rotate(1.6deg)}100%{transform:translate3d(2%,-2%,0) scale(1.04) rotate(-1.6deg)}}
.bg3d{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden}
.bg3d span{position:absolute;border-radius:50%;filter:blur(52px);opacity:.45;animation:drift 15s ease-in-out infinite alternate}
.bg3d span:nth-child(1){width:280px;height:280px;left:-80px;top:14%;background:var(--glow)}
.bg3d span:nth-child(2){width:230px;height:230px;right:-70px;top:44%;background:rgba(76,169,255,.28);animation-delay:-5s}
.bg3d span:nth-child(3){width:210px;height:210px;left:36%;bottom:-90px;background:rgba(146,102,255,.26);animation-delay:-9s}
@keyframes drift{from{transform:translate3d(0,16px,0) scale(1)}to{transform:translate3d(30px,-22px,0) scale(1.14)}}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:linear-gradient(var(--accent2),var(--accent));border-radius:8px;border:2px solid var(--bg)}
::-webkit-scrollbar-track{background:transparent}
button,input,select{font:inherit}
button{cursor:pointer;color:var(--text);border:1px solid var(--line);border-radius:13px;padding:10px 15px;background:linear-gradient(150deg,rgba(255,255,255,.09),rgba(255,255,255,.015) 55%),linear-gradient(160deg,var(--panel2),var(--panel));transition:transform .18s var(--ease),box-shadow .18s,border-color .18s;box-shadow:0 10px 24px -10px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.1)}
button:hover{transform:translateY(-2px);border-color:var(--accent);box-shadow:0 16px 34px -12px var(--glow),inset 0 1px 0 rgba(255,255,255,.14)}
button:active{transform:translateY(0) scale(.97)}
button.primary{position:relative;overflow:hidden;background:linear-gradient(135deg,var(--accent),var(--accent2));color:#06131c;border:0;font-weight:800;box-shadow:0 12px 30px -8px var(--glow),inset 0 1px 0 rgba(255,255,255,.35)}
button.primary:after{content:"";position:absolute;top:0;left:-70%;width:45%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-18deg);animation:shine 3.4s ease-in-out infinite}
@keyframes shine{0%{left:-70%}55%,100%{left:135%}}
button.primary:hover{transform:translateY(-2px);box-shadow:0 18px 42px -10px var(--glow),inset 0 1px 0 rgba(255,255,255,.4)}
.danger{color:#ffc0ca!important;border-color:#8e4052!important;background:linear-gradient(150deg,rgba(142,64,82,.6),rgba(74,32,48,.8))!important}
.small{padding:7px 10px;font-size:12px}
.app{display:grid;grid-template-columns:250px minmax(0,1fr);min-height:100vh;max-width:1600px;margin:auto}
.side{position:sticky;top:0;height:100vh;padding:24px 17px;border-right:1px solid var(--line);background:linear-gradient(180deg,rgba(10,16,30,.82),rgba(10,16,30,.55));backdrop-filter:blur(24px);display:flex;flex-direction:column;z-index:5;box-shadow:1px 0 0 rgba(255,255,255,.04) inset}
.brand{display:flex;align-items:center;gap:12px;padding:3px 8px 26px}
.logo{position:relative;width:43px;height:43px;border-radius:14px;display:grid;place-items:center;font-size:22px;background:linear-gradient(145deg,var(--accent),var(--accent2));color:#06131a;box-shadow:0 10px 26px var(--glow),inset 0 2px 4px rgba(255,255,255,.5),inset 0 -3px 6px rgba(0,0,0,.25);animation:float 5s ease-in-out infinite}
@keyframes float{50%{transform:translateY(-4px) rotate(-3deg)}}
.logo:after{content:"";position:absolute;inset:-2px;border-radius:16px;border:2px solid rgba(57,230,176,.5);animation:ping 2.6s cubic-bezier(0,0,.2,1) infinite}
@keyframes ping{0%{transform:scale(1);opacity:.7}80%,100%{transform:scale(1.5);opacity:0}}
.brand b{font-size:16px;letter-spacing:.3px}
.brand small{display:block;color:var(--muted);margin-top:3px;font-size:11px}
.navlabel{color:#72849f;font-size:10px;letter-spacing:1.6px;font-weight:800;padding:17px 10px 8px}
.nav{display:flex;flex-direction:column;gap:7px}
.nav button{display:flex;align-items:center;gap:12px;text-align:left;width:100%;background:transparent;border-color:transparent;box-shadow:none;color:var(--muted);padding:12px;border-radius:12px}
.nav button.active,.nav button:hover{background:linear-gradient(100deg,var(--glow),transparent 80%);border-color:var(--line);color:var(--text);transform:translateX(3px)}
.nav button.active{box-shadow:inset 3px 0 var(--accent),0 8px 20px -10px var(--glow)}
.nav .ico{width:22px;text-align:center;font-size:17px}
.sidebottom{margin-top:auto}
.secure{padding:13px;border:1px solid var(--line);border-radius:16px;background:linear-gradient(150deg,rgba(255,255,255,.05),transparent);box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}
.secure b{font-size:12px}
.secure p{font-size:11px;color:var(--muted);line-height:1.5;margin:7px 0 0}
.main{min-width:0;padding:24px clamp(16px,3vw,42px) 50px}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:28px}
.crumb{font-size:11px;color:var(--muted);letter-spacing:1.3px;text-transform:uppercase}
.topbar h1{font-size:clamp(23px,3vw,32px);margin:5px 0 0;letter-spacing:-.8px;background:linear-gradient(120deg,var(--text) 25%,var(--accent) 75%);background-size:200% auto;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:shimmer 5s linear infinite}
@keyframes shimmer{to{background-position:200% center}}
.tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.theme-select{max-width:150px;padding:10px;border:1px solid var(--line);border-radius:12px;background:rgba(4,8,16,.55);color:var(--text);outline:none}
.hero{position:relative;overflow:hidden;border:1px solid transparent;border-radius:24px;padding:25px 27px;background:linear-gradient(115deg,rgba(255,255,255,.07),rgba(255,255,255,.015) 50%),linear-gradient(115deg,var(--panel2),var(--panel) 65%,rgba(24,45,67,.7)) padding-box,linear-gradient(120deg,var(--accent),var(--accent2),transparent 75%) border-box;box-shadow:var(--shadow);margin-bottom:18px}
.hero:after{content:"◉";position:absolute;right:35px;top:-50px;font-size:210px;color:var(--accent);opacity:.07;transform:rotate(-20deg);animation:float 8s ease-in-out infinite}
.hero h2{font-size:clamp(19px,2.5vw,25px);margin:0 0 7px;background:linear-gradient(120deg,var(--text) 30%,var(--accent2) 85%);background-size:200% auto;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:shimmer 6s linear infinite}
.hero p{color:var(--muted);margin:0;max-width:580px;line-height:1.6}
.live{display:inline-flex;align-items:center;gap:7px;color:var(--accent);font-size:11px;font-weight:800;letter-spacing:1px;margin-bottom:13px}
.dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 13px var(--accent);animation:pulse 1.7s infinite}
@keyframes pulse{50%{opacity:.35;box-shadow:0 0 2px var(--accent)}}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:13px;margin:18px 0 22px}
.stat,.card{position:relative;border:1px solid var(--line);border-radius:20px;background:linear-gradient(150deg,rgba(255,255,255,.055),rgba(255,255,255,.012) 55%),linear-gradient(160deg,var(--panel2),var(--panel));box-shadow:0 16px 36px -14px rgba(0,0,0,.7),inset 0 1px 0 rgba(255,255,255,.09);transition:transform .3s var(--ease),border-color .3s,box-shadow .3s;transform:perspective(1000px) rotateX(0deg)}
.stat:hover,.card:hover{transform:perspective(1000px) rotateX(2deg) translateY(-4px);border-color:rgba(255,255,255,.3);box-shadow:0 30px 60px -16px var(--glow),inset 0 1px 0 rgba(255,255,255,.12)}
.stat{padding:17px;min-width:0;overflow:hidden}
.stat:after{content:"";position:absolute;width:80px;height:80px;border-radius:50%;background:var(--glow);right:-25px;top:-25px;filter:blur(4px);animation:float 7s ease-in-out infinite}
.stat small{color:var(--muted);font-size:11px}
.stat strong{display:block;font-size:clamp(20px,2.5vw,27px);margin-top:10px;letter-spacing:-.8px;overflow-wrap:anywhere;background:linear-gradient(135deg,var(--text),var(--accent) 80%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.stat em{display:block;color:var(--accent);font-size:10px;font-style:normal;margin-top:5px}
.stats>*{animation:statIn .6s cubic-bezier(.22,1,.36,1) backwards}
.stats>*:nth-child(2){animation-delay:.07s}.stats>*:nth-child(3){animation-delay:.14s}.stats>*:nth-child(4){animation-delay:.21s}.stats>*:nth-child(5){animation-delay:.28s}.stats>*:nth-child(6){animation-delay:.35s}
@keyframes statIn{from{opacity:0;transform:translateY(16px) scale(.95)}to{opacity:1;transform:none}}
.pane{display:none;animation:fade .25s ease}
.pane.active{display:block}
@keyframes fade{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}
.sectionhead{display:flex;align-items:end;justify-content:space-between;gap:12px;margin:24px 0 14px}
.sectionhead h2{font-size:19px;margin:0}
.sectionhead p{color:var(--muted);font-size:12px;margin:5px 0 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:15px}
.card{padding:19px;margin-bottom:15px}
.card h3{font-size:15px;margin:0 0 13px}
.muted{color:var(--muted);line-height:1.6}
.featureicon{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,var(--glow),transparent);border:1px solid var(--line);display:grid;place-items:center;font-size:19px;margin-bottom:14px;box-shadow:inset 0 1px 0 rgba(255,255,255,.12)}
label{display:block;color:var(--muted);font-size:11px;margin-bottom:5px}
input{width:100%;padding:12px 13px;background:rgba(4,8,16,.6);border:1px solid var(--line);border-radius:12px;color:var(--text);outline:none;margin:0 0 13px;transition:border-color .2s,box-shadow .2s}
input:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--glow),inset 0 1px 0 rgba(255,255,255,.08)}
.formgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:end}
.tablewrap{overflow:auto;border:1px solid var(--line);border-radius:16px;background:linear-gradient(160deg,var(--panel2),var(--panel));box-shadow:0 16px 36px -14px rgba(0,0,0,.7),inset 0 1px 0 rgba(255,255,255,.07)}
table{width:100%;border-collapse:collapse;min-width:620px;background:transparent}
th,td{text-align:left;padding:13px 12px;border-bottom:1px solid var(--line);font-size:12px}
th{font-size:10px;color:var(--muted);letter-spacing:1px;text-transform:uppercase;background:rgba(255,255,255,.04)}
tr:last-child td{border-bottom:0}
tbody tr{transition:background .2s}
tbody tr:hover{background:var(--glow)}
.pill{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:30px;background:linear-gradient(135deg,rgba(57,230,176,.16),rgba(76,169,255,.14));border:1px solid rgba(57,230,176,.35);color:#8df2c8;font-size:10px;font-weight:800;text-transform:uppercase;box-shadow:0 6px 18px -8px var(--glow)}
.pill.danger{background:linear-gradient(135deg,rgba(255,107,134,.18),rgba(255,107,134,.06));border-color:rgba(255,107,134,.4);color:#ffb9c7!important}
.notice{padding:12px 15px;border:1px solid #a57a35;background:linear-gradient(135deg,rgba(165,122,53,.22),rgba(165,122,53,.08));color:#ffe2a3;border-radius:12px;margin-bottom:15px;box-shadow:0 10px 26px -12px rgba(165,122,53,.4)}
.hidden{display:none!important}
.divider{height:1px;margin:16px 0;background:linear-gradient(90deg,transparent,var(--line),transparent)}
.row{display:flex;gap:14px;flex-wrap:wrap}
.airow{padding:14px;border:1px solid var(--line);border-radius:14px;margin:10px 0;background:linear-gradient(150deg,rgba(255,255,255,.045),rgba(255,255,255,.01)),var(--panel);box-shadow:inset 0 1px 0 rgba(255,255,255,.07)}
.airow p{margin:7px 0;line-height:1.55;overflow-wrap:anywhere}
.chatcontact{border:1px solid var(--line);border-radius:12px;padding:10px;background:linear-gradient(150deg,rgba(255,255,255,.05),transparent);transition:transform .2s,border-color .2s,box-shadow .2s}
.chatcontact:hover{border-color:var(--accent);transform:translateX(3px);box-shadow:0 10px 24px -12px var(--glow)}
.chatcontact small{display:block;color:var(--muted);margin-top:3px;font-size:11px;overflow-wrap:anywhere}
.footer{color:var(--muted);font-size:11px;text-align:center;margin:30px 0 0}
.mobilebrand{display:none}
body[data-theme="light"]{color-scheme:light;--bg:#eef2f9;--panel:rgba(255,255,255,.85);--panel2:rgba(233,240,249,.9);--line:rgba(90,110,140,.25);--text:#17253a;--muted:#5c6d86;--grid:rgba(90,110,140,.08);--shadow:0 20px 45px -14px rgba(60,80,110,.35);background:var(--bg)}
body[data-theme="light"] input{background:#fff}
body[data-theme="light"] .side{background:rgba(248,251,255,.92)}
body[data-theme="light"] .theme-select{background:#fff}
body[data-theme="ocean"]{--accent:#45d9ff;--accent2:#4c8dff;--glow:rgba(69,217,255,.22)}
body[data-theme="purple"]{--accent:#c18aff;--accent2:#6e78ff;--glow:rgba(167,122,255,.22)}
body[data-theme="emerald"]{--accent:#48e39b;--accent2:#b0e85d;--glow:rgba(72,227,155,.2)}
body[data-theme="rose"]{--accent:#ff82b2;--accent2:#ffb36b;--glow:rgba(255,130,178,.2)}
body[data-theme="amber"]{--accent:#ffc65c;--accent2:#ff8a55;--glow:rgba(255,198,92,.2)}
@media(max-width:1050px){.stats{grid-template-columns:repeat(3,minmax(0,1fr))}.app{grid-template-columns:215px minmax(0,1fr)}}
@media(max-width:700px){.app{display:block}.side{position:sticky;top:0;height:auto;padding:9px 12px;border-right:0;border-bottom:1px solid var(--line);flex-direction:row;align-items:center;justify-content:space-between}.brand{padding:0}.logo{width:36px;height:36px}.brand b{font-size:13px}.brand small,.navlabel,.sidebottom{display:none}.nav{flex-direction:row;gap:3px}.nav button{width:auto;padding:9px;font-size:0}.nav .ico{font-size:17px}.main{padding:18px 13px 35px}.topbar{align-items:flex-start;flex-direction:column;margin-bottom:17px}.tools{width:100%}.theme-select{flex:1}.hero{padding:19px}.hero:after{right:-5px;font-size:130px}.stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.stat{padding:13px}.stat strong{font-size:21px}.formgrid{grid-template-columns:1fr}.sectionhead{align-items:flex-start;flex-direction:column}.card{padding:15px}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
</style></head><body data-theme="midnight">
<div class="bg3d" aria-hidden="true"><span></span><span></span><span></span></div>
<div class="app"><aside class="side"><div class="brand"><div class="logo">◉</div><div><b>WA CONTROL</b><small>BOT COMMAND CENTER</small></div></div>
<div class="navlabel">WORKSPACE</div><nav class="nav"><button class="active" data-tab="overview"><span class="ico">▦</span>Overview</button><button data-tab="automation"><span class="ico">⚡</span>Auto Reply</button><button data-tab="chats"><span class="ico">💬</span>Live Chats</button><button data-tab="products"><span class="ico">▣</span>Products</button><button data-tab="orders"><span class="ico">⇄</span>Orders</button><button data-tab="payments"><span class="ico">₹</span>Payments</button><button data-tab="ai"><span class="ico">✧</span>AI Learning</button><button data-tab="session"><span class="ico">🔐</span>Session Backup</button><button data-tab="notify"><span class="ico">📲</span>Send Person</button></nav>
<div class="sidebottom"><div class="secure"><b>◈ Secure Admin</b><p>Password-protected dashboard. Change the default password before exposing the site publicly.</p></div></div></aside>
<main class="main"><header class="topbar"><div><div class="crumb">WORKSPACE / CONTROL PANEL</div><h1 id="pageTitle">Overview</h1></div><div class="tools"><select class="theme-select" id="theme"><option value="midnight">🌙 Midnight 3D</option><option value="light">☀️ Light Glass</option><option value="ocean">🌊 Ocean Blue</option><option value="purple">💜 Cyber Purple</option><option value="emerald">💚 Emerald</option><option value="rose">🌸 Rose Gold</option><option value="amber">✨ Amber Glow</option></select><button id="refresh">↻ Refresh</button><button id="enablePasskey" type="button">👆 Enable fingerprint</button><a href="/download" style="padding:9px 13px;border-radius:10px;background:var(--accent);color:#06131a;text-decoration:none;font-weight:800">⬇ Android APK</a><button id="logout">🔒 Lock</button></div></header>
<div id="notice" class="notice hidden"></div>
<section id="overview" class="pane active"><div class="hero"><div class="live"><span class="dot"></span> MANAGEMENT SYSTEM</div><h2>Your WhatsApp business, under control.</h2><p>A modern command centre to manage products, track orders, monitor revenue and train your AI assistant — all in one place.</p></div>
<div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap"><div><h3 style="margin:0 0 5px">WhatsApp connection</h3><p id="connectionText" class="muted" style="margin:0">Checking connection…</p></div><span id="connectionBadge" class="pill">CHECKING</span><div class="row"><a href="/qr" style="color:var(--accent)">QR login ↗</a><a href="/" style="color:var(--accent)">Status page ↗</a></div></div><div class="stats"><div class="stat"><small>PRODUCTS IN CATALOG</small><strong id="sProducts">—</strong><em>▣ Inventory</em></div><div class="stat"><small>TOTAL ORDERS</small><strong id="sOrders">—</strong><em>⇄ All-time orders</em></div><div class="stat"><small>PENDING ORDERS</small><strong id="sPending">—</strong><em>◷ Needs attention</em></div><div class="stat"><small>COMPLETED REVENUE</small><strong id="sRevenue">—</strong><em>↗ Completed sales</em></div><div class="stat"><small>AI LEARNED REPLIES</small><strong id="sLearned">—</strong><em>✧ Knowledge base</em></div><div class="stat"><small>TODAY'S REVENUE</small><strong id="sTodayRevenue">—</strong><em>↗ Today's completed sales</em></div><div class="stat"><small>COMPLETED ORDERS</small><strong id="sCompleted">—</strong><em>✓ Fulfilled orders</em></div></div>
<div class="sectionhead"><div><h2>Quick controls</h2><p>Shortcuts to your most-used management tools.</p></div></div><div class="grid"><div class="card"><div class="featureicon">▣</div><h3>Product inventory</h3><p class="muted">Add new products, update prices and manage available stock.</p><button class="primary" data-goto="products">Manage products →</button></div><div class="card"><div class="featureicon">⇄</div><h3>Order centre</h3><p class="muted">Review customer orders and update pending orders.</p><button data-goto="orders">View orders →</button></div><div class="card"><div class="featureicon">✧</div><h3>AI assistant</h3><p class="muted">Control automatic replies and clean up learned answers.</p><p id="aiState" class="muted">Loading…</p><button class="primary" id="toggleAI">Toggle AI replies</button></div><div class="card"><div class="featureicon">◉</div><h3>WhatsApp connection</h3><p class="muted">Open the bot status page or scan a fresh QR when login is required.</p><a href="/qr" style="color:var(--accent)">Open QR login ↗</a><br><a href="/" style="color:var(--accent);display:inline-block;margin-top:10px">Bot status ↗</a></div></div></section>
<section id="automation" class="pane"><div class="sectionhead"><div><h2>Auto Responder Rules</h2><p>Keyword rules, schedules, contact filters and saved quick replies.</p></div><button id="refreshAutomation">Refresh</button></div>
<div class="grid"><div class="card"><h3>＋ Create auto-reply rule</h3><form id="autoRuleForm"><label>RULE NAME</label><input id="arName" maxlength="60" required placeholder="Welcome reply"><label>KEYWORD / PHRASE</label><input id="arMatch" maxlength="120" required placeholder="price, hello, delivery"><label>MATCH TYPE</label><select id="arMatchType" style="width:100%;padding:12px;margin-bottom:13px;border-radius:12px;background:var(--panel2);color:var(--text);border:1px solid var(--line)"><option value="contains">Contains keyword</option><option value="exact">Exact message</option><option value="starts">Starts with</option></select><label>REPLY MESSAGE</label><input id="arReply" maxlength="1500" required placeholder="Your approved automatic reply"><label>ACTIVE HOURS (24-hour)</label><div class="formgrid"><input id="arStart" type="time" value="00:00"><input id="arEnd" type="time" value="23:59"><select id="arDays" style="padding:12px;border-radius:12px;background:var(--panel2);color:var(--text);border:1px solid var(--line)"><option value="all">Every day</option><option value="weekdays">Weekdays</option><option value="weekends">Weekends</option></select></div><label>REPLY DELAY (seconds, 0–60)</label><input id="arDelay" type="number" min="0" max="60" value="0"><label><input id="arEnabled" type="checkbox" checked style="width:auto;margin:0 8px 0 0">Enable this rule</label><button class="primary" type="submit">Save Auto Reply Rule</button></form></div>
<div class="card"><h3>⚡ Global responder settings</h3><label><input id="arGlobalEnabled" type="checkbox" style="width:auto;margin:0 8px 0 0">Enable keyword auto-responder</label><p class="muted">Matching rules run before AI. Manual mode and focused-chat pause take priority.</p><label>BLOCKED CONTACTS (one number per line, country code)</label><textarea id="arBlocked" rows="4" style="width:100%;padding:12px;border-radius:12px;background:var(--panel2);color:var(--text);border:1px solid var(--line)"></textarea><button id="saveAutomationSettings">Save settings</button><div class="divider"></div><h3>Quick Reply Templates</h3><form id="quickReplyForm"><label>TEMPLATE NAME</label><input id="qrName" maxlength="50" required placeholder="Price details"><label>MESSAGE</label><input id="qrMessage" maxlength="1500" required placeholder="Saved reply text"><button class="primary" type="submit">Save Quick Reply</button></form><div id="quickReplyRows"></div></div></div>
<div class="card"><h3>Saved automation rules</h3><div class="tablewrap"><table><thead><tr><th>Rule</th><th>Trigger</th><th>Reply</th><th>Schedule</th><th>Status</th><th>Action</th></tr></thead><tbody id="autoRulesRows"></tbody></table></div></div></section>
<section id="chats" class="pane"><div class="sectionhead"><div><h2>Live customer chats</h2><p>Customer history and direct replies. Opening a customer chat pauses auto-replies for that customer.</p></div><button id="refreshChats">Refresh</button></div><div class="grid"><div class="card"><input id="chatSearch" placeholder="Search customer or number"><div id="chatContacts"></div></div><div class="card"><b id="chatTitle">Select customer</b><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0"><div><label>AI REPLY MODE</label><select id="chatReplyMode" style="width:100%;padding:10px;border-radius:10px;background:var(--panel2);color:var(--text);border:1px solid var(--line)"><option value="ai">AI Reply ON</option><option value="manual">Manual Reply Only</option></select></div><div><label>CUSTOMER TAGS (comma separated)</label><input id="chatTags" placeholder="VIP, New, Order" style="margin:0"></div><button id="saveChatMeta" class="small" style="grid-column:1/-1">Save customer settings</button></div><div id="chatMessages" style="height:55vh;overflow:auto;padding:12px 0"></div><form id="chatSendForm" style="display:flex;gap:8px"><input id="chatMessage" placeholder="Write a message..." maxlength="4000" required><button class="primary">Send</button></form></div></div><div class="card"><div class="sectionhead"><div><h2>Live AI activity</h2><p>Customer messages and the bot response/status.</p></div><button id="refreshAILogs">Refresh logs</button></div><div id="aiActivity"></div></div></section><section id="products" class="pane"><div class="sectionhead"><div><h2>Product management</h2><p>Create and maintain your shop catalogue.</p></div></div><div class="card"><h3>＋ Add / Update product</h3><form id="productForm" class="formgrid"><div><label>PRODUCT NAME</label><input id="pName" required maxlength="100" placeholder="e.g. Natural Honey"></div><div><label>PRICE</label><input id="pPrice" type="number" min="0" step=".01" required placeholder="0.00"></div><div><label>AVAILABLE STOCK</label><input id="pStock" type="number" min="0" step="1" required placeholder="0"></div><div><button class="primary" type="submit">Save product ↗</button></div></form></div><div class="card"><div class="sectionhead"><div><h2>Inventory list</h2><p>All products currently available in your catalogue.</p></div></div><div class="tablewrap"><table><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Actions</th></tr></thead><tbody id="productsRows"></tbody></table></div></div></section>
<section id="orders" class="pane"><div class="sectionhead"><div><h2>Order management</h2><p>Track orders and update their status.</p></div><input id="orderSearch" placeholder="Search customer or order…" style="max-width:300px;margin:0"></div><div class="card"><div class="tablewrap"><table><thead><tr><th>Order ID</th><th>Customer</th><th>Product</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody id="ordersRows"></tbody></table></div></div></section>
<section id="payments" class="pane"><div class="sectionhead"><div><h2>UPI payments</h2><p>Customers pay with the QR code the bot sends. Verify a claimed payment to complete the order automatically.</p></div><button id="refreshPayments">Refresh</button></div><div class="card"><p class="muted" id="upiInfo" style="margin:0 0 10px">Payee UPI ID: loading…</p><div class="tablewrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Amount</th><th>UPI Ref</th><th>Status</th><th>Actions</th></tr></thead><tbody id="paymentsRows"></tbody></table></div></div></section>
<section id="session" class="pane"><div class="sectionhead"><div><h2>WhatsApp Session Backup & Restore</h2><p>Download a copy of your linked-device session and restore it later.</p></div></div><div class="card"><h3>🔐 Session backup</h3><p class="muted">Download the complete session folder as a compressed archive. Keep this file private; it contains WhatsApp login credentials.</p><button class="primary" id="sessionBackup">Download Session Backup</button> <button id="enableFingerprintBtn">🔐 Enable fingerprint login</button><p class="muted">After password login, tap this once and verify with your phone fingerprint, face unlock, or screen lock. Next time choose Cancel at the password prompt to sign in with biometrics.</p><div class="divider"></div><h3>♻️ Restore session</h3><p class="muted">Select a previously downloaded session backup. The current server session will be backed up before restore.</p><input id="sessionFile" type="file" accept=".gz,.tgz,application/gzip"><button id="sessionRestore">Restore Session Backup</button><p class="muted">After restore, the bot restarts automatically. Use the original .tar.gz backup downloaded from this dashboard.</p></div></section>
<section id="notify" class="pane"><div class="sectionhead"><div><h2>Send Person · Live Updates</h2><p>Set one WhatsApp number to receive automatic business and bot updates.</p></div></div><div class="card"><h3>📲 Default recipient</h3><form id="notifyForm"><label>WHATSAPP NUMBER WITH COUNTRY CODE (e.g. 919876543210)</label><input id="notifyPhone" inputmode="numeric" maxlength="16" placeholder="91XXXXXXXXXX" required><div class="sectionhead"><div><h3>Updates to send</h3><p>Choose which events should trigger a WhatsApp message.</p></div></div><label><input type="checkbox" id="evOrders" style="width:auto;margin:0 8px 0 0"> New orders</label><label><input type="checkbox" id="evOrderStatus" style="width:auto;margin:0 8px 0 0"> Order completed / cancelled</label><label><input type="checkbox" id="evProducts" style="width:auto;margin:0 8px 0 0"> Product added / updated / deleted</label><label><input type="checkbox" id="evConnection" style="width:auto;margin:0 8px 0 0"> Bot online / offline / connection status</label><button class="primary" type="submit">Save recipient & settings ↗</button> <button type="button" id="testNotify">Send test message</button></form><p class="muted" id="notifyHint">The number is stored on the bot server. It must include the country code.</p></div></section>
<section id="ai" class="pane"><div class="sectionhead"><div><h2>AI knowledge base</h2><p>Review and remove outdated question-answer pairs.</p></div></div><div class="card"><h3>＋ Teach AI a reply</h3><p class="muted">Add a question and its approved answer manually. Similar future questions can use this answer.</p><form id="learnForm" class="formgrid"><div><label>CUSTOMER QUESTION</label><input id="learnQ" required maxlength="500" placeholder="e.g. Delivery charge koto?"></div><div><label>APPROVED ANSWER</label><input id="learnA" required maxlength="1500" placeholder="Write your reply"></div><div><button class="primary" type="submit">Save AI lesson ↗</button></div></form></div><div class="card"><div class="sectionhead"><div><h2>Learned replies</h2><p>Answers learned from your WhatsApp conversations or taught here.</p></div><button id="backupAI">Download AI backup ↓</button></div><div id="learnedRows"></div></div></section>
<footer class="footer">WA CONTROL CENTER · SECURE BUSINESS MANAGEMENT</footer></main></div>
<script>
const $=id=>document.getElementById(id);let data=null,token=sessionStorage.getItem("wa-admin-token")||"";let automationData={rules:[],quickReplies:[],settings:{enabled:false,blocked:[]}};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>"₹"+Number(n||0).toLocaleString("en-IN");
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{"Content-Type":"application/json","Authorization":"Bearer "+token,...opts.headers}});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||"Request failed");return j}
function say(m){$("notice").textContent=m;$("notice").classList.remove("hidden");setTimeout(()=>$("notice").classList.add("hidden"),4500)}
async function login(){const password=prompt("Enter dashboard password. Tap Cancel to use saved fingerprint.");if(password===null)return await fingerprintLogin();try{const r=await fetch("/api/manage/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});const j=await r.json();if(!r.ok)throw Error(j.error||"Login failed");token=j.token;sessionStorage.setItem("wa-admin-token",token);return true}catch(e){say(e.message);return false}}
async function fingerprintLogin(){try{const mod=await import("https://esm.sh/@simplewebauthn/browser@13.3.0");const o=await fetch("/api/manage/passkey/auth-options");const options=await o.json();if(!o.ok)throw Error(options.error||"Fingerprint login is not configured.");const response=await mod.startAuthentication({optionsJSON:options});const r=await fetch("/api/manage/passkey/auth-verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(response)});const j=await r.json();if(!r.ok)throw Error(j.error||"Fingerprint verification failed.");token=j.token;sessionStorage.setItem("wa-admin-token",token);return true}catch(e){say(e.message||"Fingerprint login failed.");return false}}
async function enableFingerprint(){try{const mod=await import("https://esm.sh/@simplewebauthn/browser@13.3.0");const o=await api("/api/manage/passkey/register-options");const response=await mod.startRegistration({optionsJSON:o});const result=await api("/api/manage/passkey/register-verify",{method:"POST",body:JSON.stringify(response)});say(result.message||"Fingerprint login enabled on this device.");}catch(e){say(e.message||"Could not enable fingerprint.");}}
async function load(){if(!token&&!await login())return;try{data=await api("/api/manage/data");render();await loadConnection();await loadNotify()}catch(e){sessionStorage.removeItem("wa-admin-token");token="";say(e.message)}}
async function loadNotify(){try{const s=await api("/api/manage/notify");$("notifyPhone").value=s.phone||"";$("evOrders").checked=s.events.orders;$("evOrderStatus").checked=s.events.orderStatus;$("evProducts").checked=s.events.products;$("evConnection").checked=s.events.connection}catch(e){$("notifyHint").textContent=e.message}}
async function loadConnection(){try{const c=await api("/api/manage/status");$("connectionText").textContent="WhatsApp is "+c.state+(c.qrAvailable?" · QR code available":"")+". Last update: "+new Date(c.updatedAt).toLocaleTimeString();$("connectionBadge").textContent=c.state.toUpperCase();$("connectionBadge").className="pill "+(c.state==="connected"?"":"danger")}catch(e){$("connectionText").textContent=e.message}}
function render(){const d=data,completed=d.orders.filter(o=>o.status==="completed");$("sProducts").textContent=d.products.length;$("sOrders").textContent=d.orders.length;$("sPending").textContent=d.orders.filter(o=>o.status==="pending").length;$("sRevenue").textContent=money(completed.reduce((s,o)=>s+Number(o.total||0),0));$("sLearned").textContent=d.ai.count;const today=new Date().toISOString().slice(0,10);$("sTodayRevenue").textContent=money(completed.filter(o=>(o.createdAt||"").slice(0,10)===today).reduce((sum,o)=>sum+Number(o.total||0),0));$("sCompleted").textContent=completed.length;$("aiState").textContent="AI auto-reply is "+(d.ai.autoReply?"ON":"OFF");$("toggleAI").textContent=d.ai.autoReply?"Turn AI replies OFF":"Turn AI replies ON";
$("productsRows").innerHTML=d.products.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+money(p.price)+'</td><td>'+esc(p.stock)+'</td><td><button class="small" data-edit="'+esc(p.id)+'">Edit</button> <button class="small danger" data-delete="'+esc(p.id)+'">Delete</button></td></tr>').join("")||'<tr><td colspan="4">No products yet.</td></tr>';
$("ordersRows").innerHTML=[...d.orders].reverse().map(o=>'<tr><td>#'+esc(o.no)+'</td><td>'+esc(o.customerName||o.customer)+'</td><td>'+esc(o.item)+' × '+esc(o.qty)+'</td><td>'+money(o.total)+'</td><td><span class="pill '+(o.status==="cancelled"?"danger":"")+'">'+esc(o.status)+'</span></td><td>'+(o.status==="pending"?'<button class="small primary" data-done="'+esc(o.no)+'">Complete</button> <button class="small danger" data-cancel="'+esc(o.no)+'">Cancel</button>':'—')+'</td></tr>').join("")||'<tr><td colspan="6">No orders yet.</td></tr>';
$("learnedRows").innerHTML=d.learned.map(e=>'<div class="airow"><b>Q:</b><p>'+esc(e.q)+'</p><b>A:</b><p>'+esc(e.a)+'</p><button class="small danger" data-forget="'+esc(e.q)+'">Remove reply</button></div>').join("")||'<p class="muted">No learned replies yet.</p>'}
let activeChat="";
async function loadChats(){try{const j=await api("/api/manage/chats");const q=($("chatSearch").value||"").toLowerCase();$("chatContacts").innerHTML=j.chats.filter(x=>(x.name+" "+x.jid).toLowerCase().includes(q)).map(x=>'<button class="chatcontact" data-jid="'+esc(x.jid)+'" style="display:block;width:100%;text-align:left;margin:5px 0"><b>'+esc(x.name||x.jid)+'</b><small>'+esc(x.lastMessage||"")+'</small></button>').join("")||'<p class="muted">No chats recorded yet.</p>';if(activeChat)await openChat(activeChat)}catch(e){say(e.message)}}
async function openChat(jid){if(activeChat&&activeChat!==jid)api("/api/manage/chat-focus",{method:"POST",body:JSON.stringify({jid:null})}).catch(()=>{});activeChat=jid;api("/api/manage/chat-focus",{method:"POST",body:JSON.stringify({jid})}).catch(()=>{});const j=await api("/api/manage/chat?jid="+encodeURIComponent(jid));$("chatTitle").textContent=j.name||jid;$("chatReplyMode").value=j.replyMode||"ai";$("chatTags").value=(j.tags||[]).join(", ");$("chatMessages").innerHTML=j.messages.map(m=>'<p style="padding:9px;border-radius:10px;background:'+(m.direction==="out"?'#15533f':'var(--panel2)')+';max-width:85%;margin:8px '+(m.direction==="out"?'0 0 8px auto':'0 auto 8px 0')+';white-space:pre-wrap">'+esc(m.text)+'<small style="display:block;color:var(--muted)">'+esc(new Date(m.at).toLocaleString())+'</small></p>').join("");$("chatMessages").scrollTop=$("chatMessages").scrollHeight}
$("chatContacts").onclick=e=>{const b=e.target.closest("[data-jid]");if(b)openChat(b.dataset.jid)};
$("saveChatMeta").onclick=async()=>{if(!activeChat)return say("Select a customer first.");try{await api("/api/manage/chat-settings",{method:"POST",body:JSON.stringify({jid:activeChat,replyMode:$("chatReplyMode").value,tags:$("chatTags").value.split(",").map(x=>x.trim()).filter(Boolean)})});say("Customer tags and AI reply mode saved.");await loadChats()}catch(e){say(e.message)}};
$("chatSearch").oninput=loadChats;$("refreshChats").onclick=loadChats;
 async function loadAILogs(){try{const j=await api("/api/manage/ai-logs");$("aiActivity").innerHTML=j.logs.slice().reverse().map(x=>'<div class="airow"><b>'+esc(x.status==="paused"?"⏸ AI paused":"🤖 "+x.status)+'</b><small style="float:right;color:var(--muted)">'+esc(new Date(x.at).toLocaleString())+'</small><p><b>Customer ('+esc(x.jid)+'):</b> '+esc(x.customer)+'</p><p><b>Bot:</b> '+esc(x.reply||"No reply sent")+'</p></div>').join("")||'<p class="muted">No AI activity recorded yet.</p>'}catch(e){say(e.message)}} $("refreshAILogs").onclick=loadAILogs;
$("chatSendForm").onsubmit=async e=>{e.preventDefault();if(!activeChat)return say("Select a customer first.");const message=$("chatMessage").value.trim();if(!message)return;try{await api("/api/manage/chat-send",{method:"POST",body:JSON.stringify({jid:activeChat,message})});$("chatMessage").value="";await openChat(activeChat)}catch(x){say(x.message)}};
function filterOrders(){const q=($("orderSearch")?.value||"").toLowerCase();document.querySelectorAll("#ordersRows tr").forEach(tr=>tr.style.display=tr.textContent.toLowerCase().includes(q)?"":"none")}
$("orderSearch").oninput=filterOrders;
async function loadAutomation(){try{automationData=await api("/api/manage/automation");$("arGlobalEnabled").checked=!!automationData.settings.enabled;$("arBlocked").value=(automationData.settings.blocked||[]).join("\n");$("autoRulesRows").innerHTML=(automationData.rules||[]).map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+esc(r.matchType)+': '+esc(r.match)+'</td><td>'+esc(r.reply)+'</td><td>'+esc(r.start||"00:00")+'–'+esc(r.end||"23:59")+' / '+esc(r.days||"all")+'</td><td>'+(r.enabled?'<span class="pill">ON</span>':'<span class="pill danger">OFF</span>')+'</td><td><button class="small" data-rule-toggle="'+esc(r.id)+'">'+(r.enabled?'Disable':'Enable')+'</button> <button class="small danger" data-rule-delete="'+esc(r.id)+'">Delete</button></td></tr>').join("")||'<tr><td colspan="6">No rules created yet.</td></tr>';$("quickReplyRows").innerHTML=(automationData.quickReplies||[]).map(q=>'<div class="airow"><b>'+esc(q.name)+'</b><p>'+esc(q.message)+'</p><button class="small danger" data-quick-delete="'+esc(q.id)+'">Delete</button></div>').join("")||'<p class="muted">No saved replies.</p>';}catch(e){say(e.message)}}
$("refreshAutomation").onclick=loadAutomation;
$("autoRuleForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/automation/rule",{method:"POST",body:JSON.stringify({name:$("arName").value,match:$("arMatch").value,matchType:$("arMatchType").value,reply:$("arReply").value,start:$("arStart").value,end:$("arEnd").value,days:$("arDays").value,delay:Number($("arDelay").value),enabled:$("arEnabled").checked})});e.target.reset();$("arStart").value="00:00";$("arEnd").value="23:59";$("arDelay").value="0";$("arEnabled").checked=true;say("Auto reply rule saved.");await loadAutomation()}catch(x){say(x.message)}};
$("saveAutomationSettings").onclick=async()=>{try{await api("/api/manage/automation/settings",{method:"POST",body:JSON.stringify({enabled:$("arGlobalEnabled").checked,blocked:$("arBlocked").value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)})});say("Automation settings saved.");}catch(e){say(e.message)}};
$("autoRulesRows").onclick=async e=>{const del=e.target.dataset.ruleDelete,toggle=e.target.dataset.ruleToggle;if(del||toggle){try{await api("/api/manage/automation/rule",{method:del?"DELETE":"PATCH",body:JSON.stringify({id:del||toggle})});await loadAutomation()}catch(x){say(x.message)}}};
$("quickReplyForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/automation/quick-reply",{method:"POST",body:JSON.stringify({name:$("qrName").value,message:$("qrMessage").value})});e.target.reset();await loadAutomation();say("Quick reply saved.")}catch(x){say(x.message)}};
$("quickReplyRows").onclick=async e=>{const id=e.target.dataset.quickDelete;if(id){try{await api("/api/manage/automation/quick-reply?id="+encodeURIComponent(id),{method:"DELETE"});await loadAutomation()}catch(x){say(x.message)}}};
function showTab(name){if(name!=="chats"&&activeChat){api("/api/manage/chat-focus",{method:"POST",body:JSON.stringify({jid:null})}).catch(()=>{});activeChat="";}document.querySelectorAll(".nav button").forEach(x=>x.classList.toggle("active",x.dataset.tab===name));document.querySelectorAll(".pane").forEach(x=>x.classList.toggle("active",x.id===name));$("pageTitle").textContent=({overview:"Overview",chats:"Live Chats",products:"Products",orders:"Orders",payments:"Payments",ai:"AI Learning",session:"Session Backup",notify:"Send Person"})[name]||"Overview";if(name==="chats"){loadChats();loadAILogs()}if(name==="payments"){loadPaymentsTab()}if(name==="automation"){loadAutomation()}}
document.querySelectorAll(".nav button").forEach(b=>b.onclick=()=>showTab(b.dataset.tab));document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>showTab(b.dataset.goto));
const savedTheme=localStorage.getItem("wa-dashboard-theme")||"midnight";document.body.dataset.theme=savedTheme;$("theme").value=savedTheme;$("theme").onchange=e=>{document.body.dataset.theme=e.target.value;localStorage.setItem("wa-dashboard-theme",e.target.value)};
$("refresh").onclick=load;$("logout").onclick=()=>{sessionStorage.removeItem("wa-admin-token");token="";location.reload()};$("enablePasskey").onclick=enableFingerprint;
$("productForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/product",{method:"POST",body:JSON.stringify({id:$("pName").dataset.editId||null,name:$("pName").value,price:Number($("pPrice").value),stock:Number($("pStock").value)})});e.target.reset();delete $("pName").dataset.editId;say("Product saved successfully.");await load()}catch(x){say(x.message)}};
$("productsRows").onclick=async e=>{const id=e.target.dataset.edit,del=e.target.dataset.delete;if(id){const p=data.products.find(x=>String(x.id)===id);$("pName").dataset.editId=p.id;$("pName").value=p.name;$("pPrice").value=p.price;$("pStock").value=p.stock;window.scrollTo({top:0,behavior:"smooth"})}if(del&&confirm("Delete this product?")){try{await api("/api/manage/product?id="+encodeURIComponent(del),{method:"DELETE"});say("Product deleted.");await load()}catch(x){say(x.message)}}};
$("ordersRows").onclick=async e=>{const no=e.target.dataset.done||e.target.dataset.cancel;if(no){const status=e.target.dataset.done?"completed":"cancelled";if(status==="cancelled"&&!confirm("Cancel order #"+no+"?"))return;try{await api("/api/manage/order",{method:"POST",body:JSON.stringify({no:Number(no),status})});say("Order updated.");await load()}catch(x){say(x.message)}}};
async function loadPaymentsTab(){try{const d=await api("/api/manage/payments");$("upiInfo").textContent="Payee UPI ID: "+d.upiId;$("paymentsRows").innerHTML=[...d.payments].map(p=>'<tr><td>#'+esc(p.orderNo)+'</td><td>'+esc(p.customerName||p.customer)+'</td><td>'+money(p.amount)+'</td><td>'+esc(p.ref||'—')+'</td><td><span class="pill '+(p.status==="rejected"?"danger":"")+'">'+esc(p.status)+'</span></td><td>'+(p.status==="pending"||p.status==="verifying"?'<button class="small primary" data-pverify="'+esc(p.orderNo)+'">Verify</button> <button class="small danger" data-preject="'+esc(p.orderNo)+'">Reject</button>':'—')+'</td></tr>').join("")||'<tr><td colspan="6">No payment requests yet. Customers create one with /pay and the order number.</td></tr>'}catch(e){say(e.message)}}
$("refreshPayments").onclick=loadPaymentsTab;
$("paymentsRows").onclick=async e=>{const no=e.target.dataset.pverify||e.target.dataset.preject;if(no){const action=e.target.dataset.pverify?"verify":"reject";if(action==="reject"&&!confirm("Reject payment for order #"+no+"? The customer will be asked to pay again."))return;try{await api("/api/manage/payment",{method:"POST",body:JSON.stringify({no:Number(no),action})});say(action==="verify"?"Payment verified - order completed.":"Payment rejected.");await loadPaymentsTab()}catch(x){say(x.message)}}};
$("learnedRows").onclick=async e=>{const q=e.target.dataset.forget;if(q&&confirm("Remove this learned reply?")){try{await api("/api/manage/learned",{method:"DELETE",body:JSON.stringify({question:q})});await load()}catch(x){say(x.message)}}};
$("toggleAI").onclick=async()=>{try{await api("/api/manage/ai",{method:"POST",body:JSON.stringify({enabled:!data.ai.autoReply})});await load()}catch(x){say(x.message)}};
document.getElementById("learnForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/learn",{method:"POST",body:JSON.stringify({question:$("learnQ").value,answer:$("learnA").value})});e.target.reset();say("AI lesson saved.");await load()}catch(x){say(x.message)}};
$("notifyForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/notify",{method:"POST",body:JSON.stringify({phone:$("notifyPhone").value,events:{orders:$("evOrders").checked,orderStatus:$("evOrderStatus").checked,products:$("evProducts").checked,connection:$("evConnection").checked}})});say("Recipient and update settings saved.");}catch(x){say(x.message)}};
$("testNotify").onclick=async()=>{try{await api("/api/manage/notify/test",{method:"POST",body:JSON.stringify({})});say("Test message sent.");}catch(x){say(x.message)}};
$("enableFingerprintBtn").onclick=enableFingerprint;
$("sessionBackup").onclick=async()=>{try{const r=await fetch("/api/manage/session-backup",{headers:{"Authorization":"Bearer "+token}});if(!r.ok){const j=await r.json();throw Error(j.error||"Backup failed")}const blob=await r.blob(),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="whatsapp-session-backup.tar.gz";a.click();URL.revokeObjectURL(a.href);say("Session backup downloaded. Keep it private.")}catch(e){say(e.message)}};
$("sessionRestore").onclick=async()=>{const f=$("sessionFile").files[0];if(!f){say("Choose a session backup .tar.gz file first.");return}if(!confirm("Restore this WhatsApp session? The current session will first be backed up on the server."))return;try{const r=await fetch("/api/manage/session-restore",{method:"POST",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/gzip"},body:f});const j=await r.json();if(!r.ok)throw Error(j.error||"Restore failed");say(j.message||"Session restored. The bot is restarting to reconnect.");}catch(e){say(e.message)}};
$("backupAI").onclick=async()=>{try{const backup=await api("/api/manage/backup");const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="learned.json";a.click();URL.revokeObjectURL(a.href)}catch(x){say(x.message)}};
load();setInterval(loadConnection,10000);setInterval(()=>{if(activeChat&&document.getElementById("chats").classList.contains("active")){api("/api/manage/chat-focus",{method:"POST",body:JSON.stringify({jid:activeChat})}).catch(()=>{});openChat(activeChat).catch(()=>{});}},5000);setInterval(()=>{if(document.getElementById("chats").classList.contains("active"))loadAILogs()},5000);
</script></body></html>`;


const AUTOMATION_FILE = path.resolve("./automation.json");
function readAutomation(){try{const d=JSON.parse(fs.readFileSync(AUTOMATION_FILE,"utf8"));return {rules:Array.isArray(d.rules)?d.rules:[],quickReplies:Array.isArray(d.quickReplies)?d.quickReplies:[],settings:{enabled:!!d.settings?.enabled,blocked:Array.isArray(d.settings?.blocked)?d.settings.blocked:[]}};}catch{return {rules:[],quickReplies:[],settings:{enabled:false,blocked:[]}};}}
function writeAutomation(d){fs.writeFileSync(AUTOMATION_FILE,JSON.stringify(d,null,2),{mode:0o600});}
export function getAutomationReply(jid,message){
 const db=readAutomation(),digits=String(jid||"").split("@")[0].replace(/\D/g,"");
 if(!db.settings.enabled||db.settings.blocked.includes(digits))return null;
 const text=String(message||"").trim().toLowerCase();if(!text)return null;
 const now=new Date(),day=now.getDay(),minutes=now.getHours()*60+now.getMinutes();
 for(const r of db.rules.filter(x=>x.enabled)){
  if(r.days==="weekdays"&&(day===0||day===6))continue;if(r.days==="weekends"&&day!==0&&day!==6)continue;
  const toMin=s=>{const [h,m]=String(s||"00:00").split(":").map(Number);return h*60+m;};
  const start=toMin(r.start),end=toMin(r.end),inHours=start<=end?(minutes>=start&&minutes<=end):(minutes>=start||minutes<=end);if(!inHours)continue;
  const key=String(r.match||"").toLowerCase(),hit=r.matchType==="exact"?text===key:r.matchType==="starts"?text.startsWith(key):text.includes(key);
  if(hit)return {reply:r.reply,delay:Math.max(0,Math.min(60,Number(r.delay)||0)),rule:r.name};
 }
 return null;
}
function readDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return { products: [], orders: [], orderSeq: 1 }; }
}
function writeDB(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
async function body(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 100000) throw new Error("Request too large"); }
  return raw ? JSON.parse(raw) : {};
}
export async function handleManageRequest(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/manage" || url.pathname === "/manage/") {
    send(res, 200, html, "text/html; charset=utf-8"); return true;
  }
  if (!url.pathname.startsWith("/api/manage/")) return false;
  if (req.method === "POST" && url.pathname === "/api/manage/login") {
    try {
      const b = await body(req);
      const expected = process.env.ADMIN_PANEL_PASSWORD || "@bbarmy01";
      const supplied = String(b.password || "");
      const a = Buffer.from(supplied);
      const e = Buffer.from(expected);
      if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) { send(res, 401, { error: "Wrong dashboard password." }); return true; }
      const token = crypto.randomBytes(32).toString("hex");
      validAdminSessions.add(token);
      send(res, 200, { token }); return true;
    } catch (err) { send(res, 400, { error: err.message || "Login failed." }); return true; }
  }
  if (req.method === "GET" && url.pathname === "/api/manage/passkey/auth-options") {
    try {
      const credentials=readPasskeys();
      if(!credentials.length){send(res,404,{error:"No fingerprint is registered yet. Log in with password and enable it first."});return true;}
      const {rpID}=webauthnSite(req);
      const options=await generateAuthenticationOptions({rpID,allowCredentials:credentials.map(c=>({id:c.id,transports:c.transports})),userVerification:"required"});
      passkeyChallenges.set("auth",options.challenge);send(res,200,options);return true;
    } catch(err){send(res,400,{error:err.message||"Could not start fingerprint login."});return true;}
  }
  if (req.method === "POST" && url.pathname === "/api/manage/passkey/auth-verify") {
    try {
      const challenge=passkeyChallenges.get("auth");passkeyChallenges.delete("auth");
      if(!challenge){send(res,401,{error:"Fingerprint challenge expired. Try again."});return true;}
      const b=await body(req), credentials=readPasskeys(), saved=credentials.find(c=>c.id===b.id);
      if(!saved){send(res,401,{error:"This fingerprint device is not registered."});return true;}
      const {rpID,origin}=webauthnSite(req);
      const verification=await verifyAuthenticationResponse({response:b,expectedChallenge:challenge,expectedOrigin:origin,expectedRPID:rpID,credential:{id:saved.id,publicKey:new Uint8Array(Buffer.from(saved.publicKey,"base64")),counter:saved.counter,transports:saved.transports},requireUserVerification:true});
      if(!verification.verified){send(res,401,{error:"Fingerprint verification failed."});return true;}
      saved.counter=verification.authenticationInfo.newCounter;writePasskeys(credentials);
      const token=crypto.randomBytes(32).toString("hex");validAdminSessions.add(token);send(res,200,{token});return true;
    } catch(err){send(res,401,{error:err.message||"Fingerprint verification failed."});return true;}
  }
  const authHeader = req.headers.authorization || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!validAdminSessions.has(bearer)) { send(res, 401, { error: "Please log in to Manage dashboard again." }); return true; }
  try {

    if (req.method === "GET" && url.pathname === "/api/manage/passkey/register-options") {
      const {rpID}=webauthnSite(req), credentials=readPasskeys();
      const options=await generateRegistrationOptions({rpName:"WA Control Admin",rpID,userName:"admin",userDisplayName:"WA Control Admin",attestationType:"none",authenticatorSelection:{authenticatorAttachment:"platform",residentKey:"preferred",userVerification:"required"},excludeCredentials:credentials.map(c=>({id:c.id,transports:c.transports})),supportedAlgorithmIDs:[-7,-257]});
      passkeyChallenges.set("register",options.challenge);send(res,200,options);return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/passkey/register-verify") {
      const challenge=passkeyChallenges.get("register");passkeyChallenges.delete("register");
      if(!challenge){send(res,401,{error:"Registration challenge expired. Try again."});return true;}
      const b=await body(req),{rpID,origin}=webauthnSite(req);
      const verification=await verifyRegistrationResponse({response:b,expectedChallenge:challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,supportedAlgorithmIDs:[-7,-257]});
      if(!verification.verified){send(res,400,{error:"Fingerprint registration could not be verified."});return true;}
      const c=verification.registrationInfo.credential, credentials=readPasskeys();
      if(!credentials.some(x=>x.id===c.id))credentials.push({id:c.id,publicKey:Buffer.from(c.publicKey).toString("base64"),counter:c.counter,transports:c.transports||[]});
      writePasskeys(credentials);send(res,200,{ok:true,message:"Fingerprint login enabled. Next time tap Cancel at the password prompt to use fingerprint."});return true;
    }

    if (req.method === "GET" && url.pathname === "/api/manage/session-backup") {
      if (!fs.existsSync(SESSION_DIR)) { send(res, 404, { error: "No WhatsApp session folder exists yet." }); return true; }
      const archive = path.join(os.tmpdir(), "wa-session-" + Date.now() + ".tar.gz");
      await execFileAsync("tar", ["-czf", archive, "-C", path.dirname(SESSION_DIR), path.basename(SESSION_DIR)]);
      res.writeHead(200, { "Content-Type": "application/gzip", "Content-Disposition": 'attachment; filename="whatsapp-session-backup.tar.gz"', "Cache-Control": "no-store" });
      fs.createReadStream(archive).pipe(res).on("close", () => fs.rmSync(archive, { force: true }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/session-restore") {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 25 * 1024 * 1024) throw new Error("Backup file exceeds 25 MB."); chunks.push(chunk); }
      if (!size) { send(res, 400, { error: "Backup file is empty." }); return true; }
      const incoming = path.join(os.tmpdir(), "wa-restore-" + Date.now() + ".tar.gz");
      const stageRoot = path.join(os.tmpdir(), "wa-restore-stage-" + Date.now());
      const stagedSession = path.join(stageRoot, "session");
      const backupDir = path.resolve("./session-backups");
      const existing = path.join(backupDir, "before-restore-" + new Date().toISOString().replace(/[:.]/g, "-") + ".tar.gz");
      fs.writeFileSync(incoming, Buffer.concat(chunks));
      try {
        const listing = await execFileAsync("tar", ["-tzf", incoming]);
        const names = listing.stdout.split("\n").map(n => n.replace(/^\.\//, "").replace(/\/$/, "")).filter(Boolean);
        const verbose = await execFileAsync("tar", ["-tvzf", incoming]);
        const entries = verbose.stdout.split("\n").filter(Boolean);
        if (!names.length || names.some(n => n.startsWith("/") || n.split("/").includes("..") || !(n === "session" || n.startsWith("session/"))) || entries.some(line => !["-", "d"].includes(line[0]))) {
          throw new Error("Invalid backup. Please upload the original whatsapp-session-backup.tar.gz file.");
        }
        if (!names.includes("session/creds.json")) throw new Error("Backup is incomplete: session/creds.json is missing. Download a fresh backup while WhatsApp is connected.");
        fs.mkdirSync(stageRoot, { recursive: true });
        await execFileAsync("tar", ["--no-same-owner", "--no-same-permissions", "-xzf", incoming, "-C", stageRoot]);
        if (!fs.existsSync(path.join(stagedSession, "creds.json"))) throw new Error("Restore failed: WhatsApp credentials file was not found after extraction.");
        if (fs.existsSync(SESSION_DIR)) {
          fs.mkdirSync(backupDir, { recursive: true });
          await execFileAsync("tar", ["-czf", existing, "-C", path.dirname(SESSION_DIR), path.basename(SESSION_DIR)]);
        }
        const oldSession = path.join(stageRoot, "old-session");
        if (fs.existsSync(SESSION_DIR)) fs.renameSync(SESSION_DIR, oldSession);
        try {
          fs.mkdirSync(path.dirname(SESSION_DIR), { recursive: true });
          fs.renameSync(stagedSession, SESSION_DIR);
        } catch (err) {
          if (fs.existsSync(oldSession)) fs.renameSync(oldSession, SESSION_DIR);
          throw err;
        }
        send(res, 200, { ok: true, previousBackupCreated: fs.existsSync(existing), restartScheduled: true, message: "Session restored. The bot will restart automatically now." });
        setTimeout(() => process.exit(1), 1200);
      } finally {
        fs.rmSync(incoming, { force: true });
        fs.rmSync(stageRoot, { recursive: true, force: true });
      }
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/automation") { send(res,200,readAutomation()); return true; }
    if (req.method === "POST" && url.pathname === "/api/manage/automation/rule") {
      const b=await body(req),db=readAutomation(),name=String(b.name||"").trim(),match=String(b.match||"").trim(),reply=String(b.reply||"").trim();
      if(!name||!match||!reply||reply.length>1500){send(res,400,{error:"Enter a rule name, keyword and reply."});return true;}
      const rule={id:crypto.randomUUID(),name:name.slice(0,60),match:match.toLowerCase().slice(0,120),matchType:["exact","starts","contains"].includes(b.matchType)?b.matchType:"contains",reply,start:/^\d{2}:\d{2}$/.test(b.start)?b.start:"00:00",end:/^\d{2}:\d{2}$/.test(b.end)?b.end:"23:59",days:["weekdays","weekends"].includes(b.days)?b.days:"all",delay:Math.max(0,Math.min(60,Number(b.delay)||0)),enabled:b.enabled!==false};
      db.rules.push(rule);writeAutomation(db);send(res,200,{ok:true,rule});return true;
    }
    if (["PATCH","DELETE"].includes(req.method) && url.pathname === "/api/manage/automation/rule") {
      const b=await body(req),db=readAutomation(),at=db.rules.findIndex(x=>x.id===String(b.id||""));
      if(at<0){send(res,404,{error:"Rule not found."});return true;}
      if(req.method==="DELETE")db.rules.splice(at,1);else db.rules[at].enabled=!db.rules[at].enabled;
      writeAutomation(db);send(res,200,{ok:true});return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/automation/settings") {
      const b=await body(req);const db=readAutomation();db.settings={enabled:!!b.enabled,blocked:[...new Set((Array.isArray(b.blocked)?b.blocked:[]).map(x=>String(x).replace(/\D/g,"")).filter(x=>x.length>=10&&x.length<=15))].slice(0,500)};writeAutomation(db);send(res,200,{ok:true});return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/automation/quick-reply") {
      const b=await body(req),name=String(b.name||"").trim(),message=String(b.message||"").trim();if(!name||!message||message.length>1500){send(res,400,{error:"Enter a template name and message."});return true;}
      const db=readAutomation();db.quickReplies.push({id:crypto.randomUUID(),name:name.slice(0,50),message});writeAutomation(db);send(res,200,{ok:true});return true;
    }
    if (req.method === "DELETE" && url.pathname === "/api/manage/automation/quick-reply") {
      const id=String(url.searchParams.get("id")||""),db=readAutomation(),n=db.quickReplies.length;db.quickReplies=db.quickReplies.filter(x=>x.id!==id);if(n===db.quickReplies.length){send(res,404,{error:"Quick reply not found."});return true;}writeAutomation(db);send(res,200,{ok:true});return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/automation") { send(res,200,readAutomation()); return true; }
    if (req.method === "POST" && url.pathname === "/api/manage/automation") {
      const b=await body(req), current=readAutomation();
      const next={...current,enabled:!!b.enabled,blocked:Array.isArray(b.blocked)?b.blocked:current.blocked,rules:Array.isArray(b.rules)?b.rules:current.rules,quickReplies:Array.isArray(b.quickReplies)?b.quickReplies:current.quickReplies};
      const saved=saveAutomation(next);send(res,200,{ok:true,automation:saved});return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/chat-focus") { const b=await body(req),jid=String(b.jid||""); if(!jid){focusedChats.clear();send(res,200,{ok:true});return true;} if(!/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(jid)){send(res,400,{error:"Invalid chat"});return true;} focusedChats.set(jid,Date.now()+20000);send(res,200,{ok:true});return true; }
    if (req.method === "GET" && url.pathname === "/api/manage/ai-logs") { send(res,200,{logs:readAILogs().slice(-150)}); return true; }
    if (req.method === "GET" && url.pathname === "/api/manage/chats") {
      const all=readChats();
      const chats=Object.values(all).map(c=>({jid:c.jid,name:c.name,count:c.messages.length,lastMessage:c.messages.at(-1)?.text||"",updatedAt:c.updatedAt})).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
      send(res,200,{chats}); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/chat-settings") {
      const b=await body(req),jid=String(b.jid||"");
      if(!/^\\d{5,20}@(s\\.whatsapp\\.net|lid)$/.test(jid)){send(res,400,{error:"Invalid chat"});return true;}
      const all=readChats(),chat=all[jid]||{jid,name:jid.split("@")[0],messages:[]};
      chat.replyMode=b.replyMode==="manual"?"manual":"ai";
      chat.tags=[...new Set((Array.isArray(b.tags)?b.tags:[]).map(x=>String(x).trim().slice(0,30)).filter(Boolean))].slice(0,10);
      all[jid]=chat;writeChats(all);send(res,200,{ok:true,replyMode:chat.replyMode,tags:chat.tags});return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/chat") {
      const jid=String(url.searchParams.get("jid")||"");
      if(!/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(jid)){send(res,400,{error:"Invalid chat"});return true;}
      const chat=readChats()[jid]; send(res,200,chat||{name:jid.split("@")[0],messages:[]}); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/chat-send") {
      const b=await body(req),jid=String(b.jid||""),message=String(b.message||"").trim();
      if(!/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(jid)||!message||message.length>4000){send(res,400,{error:"Invalid customer or message"});return true;}
      if(!whatsappSender){send(res,503,{error:"WhatsApp is not connected"});return true;}
      await whatsappSender(jid,message); recordChatMessage(jid,message,"out",jid.split("@")[0]);
      send(res,200,{ok:true}); return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/status") { send(res, 200, botConnection); return true; }
    if (req.method === "GET" && url.pathname === "/api/manage/notify") { send(res, 200, readNotifySettings()); return true; }
    if (req.method === "POST" && url.pathname === "/api/manage/notify") {
      const b = await body(req), phone = String(b.phone || "").replace(/\D/g, "");
      if (phone.length < 10 || phone.length > 15) { send(res, 400, { error: "Enter a valid WhatsApp number with country code." }); return true; }
      const events = b.events || {};
      const settings = { phone, events: { orders: !!events.orders, orderStatus: !!events.orderStatus, products: !!events.products, connection: !!events.connection } };
      saveNotifySettings(settings); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/notify/test") {
      const ok = await notifyPerson("orders", "✅ WA CONTROL test: WhatsApp updates are connected successfully.");
      if (!ok) { send(res, 400, { error: "Could not send. Save a valid recipient and enable New orders; make sure the bot is connected." }); return true; }
      send(res, 200, { ok: true }); return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/backup") { send(res, 200, JSON.parse(exportLearned())); return true; }
    if (req.method === "POST" && url.pathname === "/api/manage/learn") {
      const b = await body(req); const ok = learnPair(String(b.question || ""), String(b.answer || ""), "dashboard");
      if (!ok) { send(res, 400, { error: "Question or answer is invalid. Answer must be at least 3 characters." }); return true; }
      send(res, 200, { ok: true }); return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/data") {
      const db = readDB(), ai = aiStats();
      send(res, 200, { products: db.products, orders: db.orders, ai, learned: listLearned(500) }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/product") {
      const b = await body(req), name = String(b.name || "").trim(), price = Number(b.price), stock = Number(b.stock);
      if (!name || !Number.isFinite(price) || price < 0 || !Number.isInteger(stock) || stock < 0) { send(res, 400, { error: "Enter a valid name, price and whole-number stock." }); return true; }
      const db = readDB(), existing = b.id ? db.products.find(p => Number(p.id) === Number(b.id)) : db.products.find(p => p.name.toLowerCase() === name.toLowerCase());
      if (existing) { existing.name = name; existing.price = price; existing.stock = stock; }
      else db.products.push({ id: Date.now(), name, price, stock });
      writeDB(db); await notifyPerson("products", "🛍️ Product " + (existing ? "updated" : "added") + ": " + name + " | Price: ₹" + price + " | Stock: " + stock); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "DELETE" && url.pathname === "/api/manage/product") {
      const id = Number(url.searchParams.get("id")), db = readDB(), before = db.products.length;
      db.products = db.products.filter(p => Number(p.id) !== id);
      if (before === db.products.length) { send(res, 404, { error: "Product not found." }); return true; }
      writeDB(db); await notifyPerson("products", "🗑️ Product deleted (ID " + id + ")."); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/order") {
      const b = await body(req), db = readDB(), order = db.orders.find(o => o.no === Number(b.no));
      if (!order) { send(res, 404, { error: "Order not found." }); return true; }
      if (!["completed", "cancelled"].includes(b.status)) { send(res, 400, { error: "Invalid order status." }); return true; }
      if (b.status === "cancelled" && order.status === "pending") {
        const product = db.products.find(p => p.name === order.item); if (product) product.stock += order.qty;
      } else if (b.status === "cancelled" && order.status !== "cancelled") {
        send(res, 409, { error: "Only pending orders can be cancelled." }); return true;
      }
      order.status = b.status; writeDB(db); await notifyPerson("orderStatus", "📦 Order #" + order.no + " " + b.status.toUpperCase() + " | " + order.item + " x " + order.qty + " | Total ₹" + order.total); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "GET" && url.pathname === "/api/manage/payments") {
      send(res, 200, { payments: listPayments(100), upiId: process.env.UPI_ID || "tanmay@fam" }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/payment") {
      const b = await body(req), no = Number(b.no), action = String(b.action || "");
      if (!["verify", "reject"].includes(action)) { send(res, 400, { error: "Action must be verify or reject." }); return true; }
      if (!Number.isInteger(no)) { send(res, 400, { error: "Invalid order number." }); return true; }
      const result = action === "verify" ? verifyPayment(no, "dashboard") : rejectPayment(no, "dashboard");
      if (!result.ok) { send(res, 404, { error: result.error }); return true; }
      if (action === "verify") await notifyPerson("orderStatus", "💳 UPI payment VERIFIED | Order #" + no + " | Amount ₹" + result.payment.amount + " | Ref " + (result.payment.ref || "-"));
      else await notifyPerson("orderStatus", "🚫 UPI payment REJECTED | Order #" + no + " | Amount ₹" + result.payment.amount);
      send(res, 200, { ok: true }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/ai") {
      const b = await body(req); setAutoReply(!!b.enabled); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "DELETE" && url.pathname === "/api/manage/learned") {
      const b = await body(req); if (!b.question) { send(res, 400, { error: "Question is required." }); return true; }
      forgetPair(String(b.question)); send(res, 200, { ok: true }); return true;
    }
    send(res, 404, { error: "Not found." }); return true;
  } catch (err) {
    send(res, 400, { error: err.message || "Invalid request." }); return true;
  }
}
