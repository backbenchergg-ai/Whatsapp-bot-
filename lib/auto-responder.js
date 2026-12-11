import fs from "node:fs";
import path from "node:path";

const FILE = path.resolve("./automation.json");

export function readAutomation() {
  try {
    const value = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return {
      enabled: value.enabled === true || value.settings?.enabled === true,
      blocked: Array.isArray(value.blocked) ? value.blocked : (Array.isArray(value.settings?.blocked) ? value.settings.blocked : []),
      rules: Array.isArray(value.rules) ? value.rules : [],
      quickReplies: Array.isArray(value.quickReplies) ? value.quickReplies : []
    };
  } catch {
    return { enabled: false, blocked: [], rules: [], quickReplies: [] };
  }
}

export function saveAutomation(value) {
  const safe = {
    enabled: value.enabled === true,
    blocked: [...new Set((value.blocked || []).map(x => String(x).replace(/[^0-9]/g, "")).filter(x => x.length >= 10 && x.length <= 15))].slice(0, 500),
    rules: Array.isArray(value.rules) ? value.rules.slice(0, 200) : [],
    quickReplies: Array.isArray(value.quickReplies) ? value.quickReplies.slice(0, 100) : []
  };
  fs.writeFileSync(FILE, JSON.stringify(safe, null, 2), { mode: 0o600 });
  return safe;
}

export function matchAutomationReply(jid, message, now = new Date()) {
  const settings = readAutomation();
  const digits = String(jid || "").split("@")[0].replace(/[^0-9]/g, "");
  if (!(settings.enabled || settings.settings?.enabled) || (settings.blocked || settings.settings?.blocked || []).includes(digits)) return null;
  const text = String(message || "").trim().toLowerCase();
  if (!text) return null;
  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const toMinutes = value => {
    const parts = String(value || "00:00").split(":").map(Number);
    return (parts[0] || 0) * 60 + (parts[1] || 0);
  };
  for (const rule of settings.rules) {
    if (rule.enabled !== true) continue;
    if (rule.days === "weekdays" && (day === 0 || day === 6)) continue;
    if (rule.days === "weekends" && day !== 0 && day !== 6) continue;
    const start = toMinutes(rule.start), end = toMinutes(rule.end);
    const inHours = start <= end ? minutes >= start && minutes <= end : minutes >= start || minutes <= end;
    if (!inHours) continue;
    const keyword = String(rule.match || "").trim().toLowerCase();
    const matched = rule.matchType === "exact" ? text === keyword :
      rule.matchType === "starts" ? text.startsWith(keyword) : text.includes(keyword);
    if (matched) return { reply: String(rule.reply || ""), delay: Math.max(0, Math.min(60, Number(rule.delay) || 0)), rule: String(rule.name || "Auto reply") };
  }
  return null;
}
