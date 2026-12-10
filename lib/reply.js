/**
 * Reply engine: decides what the bot answers for a given inbound message.
 * Priority:
 *   1. slash commands (business + general)
 *   2. AI learned replies (trained from the owner's own chats - see lib/ai.js)
 *   3. keyword replies (greetings etc.)
 *   4. polite fallback (+ "unanswered" flag so index.js can notify the owner)
 */

import { runBusinessCommand } from "./business.js";
import { runCommand } from "./commands.js";
import { findLearnedReply } from "./ai.js";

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
 * @returns {{ reply: string, notify?: string, unanswered?: boolean } | null}
 *          null = stay silent
 */
export function generateReply(msg) {
  const text = (msg.text || "").trim();
  if (!text) return null;

  // 1. Slash commands: business first, then general commands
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

  // 2. AI: answers it learned by watching the owner's own replies.
  //    Whatever the owner taught (from their mobile) always wins over
  //    the built-in keyword replies.
  const learned = findLearnedReply(text);
  if (learned) return { reply: learned.reply };

  // 3. Keyword replies (case-insensitive, exact word or short greeting)
  const lower = text.toLowerCase();
  for (const rule of KEYWORD_REPLIES) {
    if (rule.match.some((k) => lower === k || lower.startsWith(k + " "))) {
      return { reply: rule.reply };
    }
  }

  // 4. Fallback: the bot doesn't know this one yet.
  //    "unanswered" lets index.js forward the question to the owner
  //    (AI_NOTIFY_UNANSWERED=true), whose reply then trains the AI.
  return {
    unanswered: true,
    reply:
      `Thanks for your message!\n\n` +
      `Our team will get back to you shortly.\n` +
      `Meanwhile: products -> /catalog | order -> /order <product> <qty>`,
  };
}
