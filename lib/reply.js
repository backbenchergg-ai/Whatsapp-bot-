/**
 * Reply engine: commands and owner-trained answers first, then conversational AI.
 */
import { runBusinessCommand } from "./business.js";
import { runPaymentCommand } from "./payments.js";
import { runCommand } from "./commands.js";
import { findLearnedReply } from "./ai.js";
import { generateFreeAIReply } from "./free-ai.js";

const KEYWORD_REPLIES = [
  { match: ["hi", "hello", "hey", "namaste", "namaskar"], reply: "হ্যালো! মা মনসা শাড়ি কুঠিরে আপনাকে স্বাগতম। কীভাবে সাহায্য করতে পারি?" },
  { match: ["thanks", "thank you", "thx", "dhanyawad"], reply: "আপনাকে স্বাগতম! আর কিছু জানতে চাইলে বলুন।" },
  { match: ["bye", "goodbye", "good night"], reply: "ভালো থাকবেন! আবার কথা হবে।" },
];

/**
 * @returns {Promise<{ reply: string, notify?: string, unanswered?: boolean } | null>}
 */
export async function generateReply(msg) {
  const text = (msg.text || "").trim();
  if (!text) return null;

  if (text.startsWith("/")) {
    const payment = await runPaymentCommand(text, msg);
    if (payment) return payment;
    const business = runBusinessCommand(text, msg);
    if (business) return business;
    const fun = runCommand(text, msg.isAdmin);
    if (fun) return { reply: fun };
    const name = text.slice(1).split(/\s+/)[0];
    return { reply: `Unknown command "/${name}".\nType /help to see available commands.` };
  }

  // Owner-taught answers take priority over generated responses.
  const learned = findLearnedReply(text);
  if (learned) return { reply: learned.reply };

  const lower = text.toLowerCase();
  for (const rule of KEYWORD_REPLIES) {
    if (rule.match.some((k) => lower === k || lower.startsWith(k + " "))) {
      return { reply: rule.reply };
    }
  }

  const aiReply = await generateFreeAIReply(msg);
  if (aiReply) return { reply: aiReply };

  return {
    unanswered: true,
    reply: "দুঃখিত, এই মুহূর্তে AI উত্তর দিতে পারছে না। একটু পরে আবার মেসেজ করুন; প্রয়োজন হলে আমাদের টিম উত্তর দেবে।",
  };
}
