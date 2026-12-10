/**
 * General (fun/status) commands: /help, /ping, /time, /joke, /about, /admin.
 * Business commands (catalog, orders...) live in lib/business.js.
 */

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
        "/addproduct <name> | <price> | <stock> - Add/update product",
        "/delproduct <name> - Remove product",
        "/products - Owner view with stock",
        "/orders [pending|completed] - List orders",
        "/done <order no> - Mark order completed",
        "/cancel <order no> - Cancel order, restore stock",
        "/revenue - Business summary",
        "",
        "Tip: type these from the bot's own WhatsApp account (or add your",
        "number to ADMIN_NUMBERS env var to use another phone).",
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
};

/**
 * @param {string} text - raw message text
 * @param {boolean} isAdmin - is the sender the shop owner?
 * @returns {string|null} command output, or null if not a general command
 */
export function runCommand(text, isAdmin = false) {
  if (!text.startsWith("/")) return null;
  const name = text.slice(1).split(/\s+/)[0].toLowerCase();
  const cmd = commands[name];
  if (!cmd) return null; // let caller decide (unknown command message)
  if (cmd.adminOnly && !isAdmin) return null; // hidden for non-admins
  return cmd.run();
}
