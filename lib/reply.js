/**
 * Reply engine: decides what the bot answers for a given inbound message.
 * Order: commands first (/help, /ping, ...), then keyword replies, then fallback.
 */

import { runCommand } from "./commands.js";

const KEYWORD_REPLIES = [
  {
    match: ["hi", "hello", "hey", "namaste", "namaskar"],
    reply: "Hello! I am your WhatsApp bot. Type /help to see what I can do.",
  },
  {
    match: ["thanks", "thank you", "thx", "dhanyawad"],
    reply: "You're welcome! Anything else? Type /help anytime.",
  },
  {
    match: ["bye", "goodbye", "good night"],
    reply: "Goodbye! Ping me anytime with /help.",
  },
];

/**
 * @param {{ from: string, text: string }} msg
 * @returns {string|null} reply text, or null to stay silent
 */
export function generateReply(msg) {
  const text = (msg.text || "").trim();
  if (!text) return null;

  // 1. Slash commands
  const commandOutput = runCommand(text);
  if (commandOutput) return commandOutput;

  // 2. Keyword replies (case-insensitive, exact word or short greeting)
  const lower = text.toLowerCase();
  for (const rule of KEYWORD_REPLIES) {
    if (rule.match.some((k) => lower === k || lower.startsWith(k + " "))) {
      return rule.reply;
    }
  }

  // 3. Fallback auto-reply
  return (
    `You said: "${text}"\n\n` +
    `I'm a demo bot. Type /help to see available commands.`
  );
}
