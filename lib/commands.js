/**
 * General (fun/status) commands + AI training commands.
 * Business commands (catalog, orders...) live in lib/business.js.
 * Payment commands (pay, paid, verify...) live in lib/payments.js.
 * The AI engine itself lives in lib/ai.js.
 */

import { learnPair, forgetPair, listLearned, aiStats, setAutoReply } from "./ai.js";

export const commands = {
  help: {
    adminOnly: false,
    description: "Show available commands",
    run: () =>
      [
        "*Shop Bot Commands*",
        "",
        "For everyone:",
        "/catalog - Product list with prices",
        "/order <product> <qty> - Place an order",
        "/pay <order no> - Get UPI QR code to pay for an order",
        "/paid <order no> <UPI ref> - Submit payment reference",
        "/mystatus - Track your orders",
        "",
        "General:",
        "/ping - Check the bot is alive",
        "/time - Server time (UTC)",
        "/joke - Random joke",
        "",
        "Shop owner: /admin",
      ].join("\n"),
  },
  admin: {
    adminOnly: true,
    description: "Owner commands list",
    run: () =>
      [
        "*Owner Commands*",
        "",
        "*Business:*",
        "/addproduct <name> | <price> | <stock> - Add/update product",
        "/delproduct <name> - Remove product",
        "/products - Owner view with stock",
        "/orders [pending|completed] - List orders",
        "/done <order no> - Mark order completed",
        "/cancel <order no> - Cancel order, restore stock",
        "/verify <order no> - Verify a UPI payment, complete order",
        "/reject <order no> - Refuse a UPI payment claim",
        "/payments - Recent UPI payment requests",
        "/paylink <amount> [note] - Instant UPI link + QR",
        "/revenue - Business summary",
        "",
        "*Payments:*",
        "/pay <order no> - Send UPI QR for an order",
        "/paid <order no> <UPI ref> - Customer submits payment ref",
        "/paylink <amount> [note] - Direct payment link + QR",
        "/payments - Payment request list",
        "",
        "*AI training:*",
        "/learn <question> | <answer> - Teach a reply manually",
        "/forget <question> - Remove a learned reply",
        "/learned - Show what the AI has learned",
        "/aion / /aioff - Toggle AI auto-replies",
        "/aibackup - Download learned.json (backup)",
        "",
        "*Auto-training:* just reply to a customer from this WhatsApp",
        "account - the bot reads your reply and learns that question",
        "automatically. Set AI_NOTIFY_UNANSWERED=true to get questions",
        "you haven't answered yet as a notification.",
        "New orders are notified to ADMIN_NUMBER if set.",
      ].join("\n"),
  },
  ping: {
    adminOnly: false,
    description: "Check if the bot is alive",
    run: () => "pong!",
  },
  time: {
    adminOnly: false,
    description: "Current server time (UTC)",
    run: () =>
      `Server time (UTC): ${new Date().toISOString().replace("T", " ").split(".")[0]}`,
  },
  joke: {
    adminOnly: false,
    description: "Random programming joke",
    run: () => {
      const jokes = [
        "Why do programmers prefer dark mode? Because light attracts bugs.",
        "There are 10 types of people: those who understand binary and those who don't.",
        "A SQL query walks into a bar, goes up to two tables and asks: 'Can I join you?'",
        "Why did the developer go broke? Because he used up all his cache.",
        "I would tell you a UDP joke, but you might not get it.",
      ];
      return jokes[Math.floor(Math.random() * jokes.length)];
    },
  },
  about: {
    adminOnly: false,
    description: "About this bot",
    run: () =>
      "WhatsApp business bot built with Baileys (QR login). Repo: github.com/backbenchergg-ai/Whatsapp-bot-",
  },

  /* ---------- AI training commands ---------- */

  learn: {
    adminOnly: true,
    description: "Teach: /learn <question> | <answer>",
    run: (text) => {
      const arg = text.slice("/learn".length).trim();
      const [q, a] = arg.split("|").map((s) => s.trim());
      if (!q || !a) {
        return (
          "Usage: /learn <question> | <answer>\n" +
          "Example: /learn home delivery ache? | Yes, Dhaka city te 500tk+ order e free delivery."
        );
      }
      const ok = learnPair(q, a, "command");
      return ok
        ? `Learned!\nQ: ${q}\nA: ${a}`
        : "Could not learn that pair (question or answer missing/too short).";
    },
  },
  forget: {
    adminOnly: true,
    description: "Remove a learned reply: /forget <question>",
    run: (text) => {
      const q = text.slice("/forget".length).trim();
      if (!q) return "Usage: /forget <question>";
      const n = forgetPair(q);
      return n
        ? `Forgot ${n} learned reply for "${q}".`
        : `No learned reply found for "${q}". Check the exact wording with /learned`;
    },
  },
  learned: {
    adminOnly: true,
    description: "Show what the AI has learned",
    run: () => {
      const stats = aiStats();
      if (!stats.count) {
        return (
          "The AI has not learned any replies yet.\n\n" +
          "It trains itself automatically: whenever you reply to a customer " +
          "from this WhatsApp account, the bot saves that question-answer pair.\n" +
          "You can also teach manually: /learn <question> | <answer>"
        );
      }
      const entries = listLearned(15);
      return (
        `*Learned replies: ${stats.count}* (auto-reply: ${stats.autoReply ? "ON" : "OFF"})\n\n` +
        entries.map((e, i) => `${i + 1}. Q: ${e.q}\n   A: ${e.a}`).join("\n\n") +
        (stats.count > 15 ? "\n\n(showing last 15)" : "") +
        `\n\nBackup: /aibackup | Remove: /forget <question> | Toggle: /aion /aioff`
      );
    },
  },
  aion: {
    adminOnly: true,
    description: "Enable AI auto-replies",
    run: () => (setAutoReply(true) ? "AI auto-reply is now ON." : ""),
  },
  aioff: {
    adminOnly: true,
    description: "Disable AI auto-replies",
    run: () => (setAutoReply(false) ? "AI auto-reply is now OFF. It still keeps learning; nothing is deleted." : ""),
  },
};

/**
 * @param {string} text - raw message text starting with "/"
 * @param {boolean} isAdmin - is the sender the shop owner?
 * @returns {string|null} command output, or null if not a general command
 */
export function runCommand(text, isAdmin = false) {
  if (!text.startsWith("/")) return null;
  const name = text.slice(1).split(/\s+/)[0].toLowerCase();
  const cmd = commands[name];
  if (!cmd) return null; // let caller decide (unknown command message)
  if (cmd.adminOnly && !isAdmin) return null; // hidden for non-admins
  return cmd.run(text, isAdmin);
}
