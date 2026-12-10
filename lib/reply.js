/**
 * Reply engine: decides what the bot answers for a given inbound message.
 * Priority: business commands -> fun commands -> keyword replies -> fallback.
 */

import { runBusinessCommand } from "./business.js";
import { runCommand } from "./commands.js";

const KEYWORD_REPLIES = [
  {
    match: ["hi", "hello", "hey", "namaste", "namaskar"],
    reply:
      "Hello! Welcome to our shop.\n\n" +
      "Type /catalog to see our products and /order <product> <qty> to order.\n" +
      "For all commands: /help",
  },
  {
    match: ["thanks", "thank you", "thx", "dhanyawad"],
    reply: "You're welcome! Anything else? Type /catalog to browse products.",
  },
  {
    match: ["bye", "goodbye", "good night"],
    reply: "Goodbye! Order anytime with /catalog and /order.",
  },
];

/**
 * @param {{ from: string, text: string, isAdmin?: boolean, name?: string }} msg
 * @returns {{ reply: string, notify?: string } | null} null = stay silent
 */
export function generateReply(msg) {
  const text = (msg.text || "").trim();
  if (!text) return null;

  // 1. Slash commands: business first, then fun commands
  if (text.startsWith("/")) {
    const business = runBusinessCommand(text, msg);
    if (business) return business;

    const fun = runCommand(text, msg.isAdmin);
    if (fun) return { reply: fun };

    const name = text.slice(1).split(/\s+/)[0];
    return {
      reply: `Unknown command "/${name}".\nType /help to see available commands.`,
    };
  }

  // 2. Keyword replies (case-insensitive, exact word or short greeting)
  const lower = text.toLowerCase();
  for (const rule of KEYWORD_REPLIES) {
    if (rule.match.some((k) => lower === k || lower.startsWith(k + " "))) {
      return { reply: rule.reply };
    }
  }

  // 3. Fallback auto-reply
  return {
    reply:
      `You said: "${text}"\n\n` +
      `I'm a shop assistant bot.\n` +
      `Browse products: /catalog\nOrder: /order <product> <qty>\nAll commands: /help`,
  };
}
