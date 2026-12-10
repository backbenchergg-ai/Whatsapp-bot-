/**
 * Command handler: messages starting with "/" are treated as commands.
 * Add new commands by simply adding entries to the `commands` object.
 */

export const commands = {
  help: {
    description: "Show all available commands",
    run: () =>
      [
        "*Bot Commands*",
        ...Object.entries(commands).map(
          ([name, cmd]) => `/${name} - ${cmd.description}`
        ),
        "",
        "Any other message gets an auto-reply.",
      ].join("\n"),
  },
  ping: {
    description: "Check if the bot is alive",
    run: () => "pong!",
  },
  time: {
    description: "Current server time (UTC)",
    run: () => `Server time (UTC): ${new Date().toISOString().replace("T", " ").split(".")[0]}`,
  },
  joke: {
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
    description: "About this bot",
    run: () =>
      "WhatsApp bot built with Baileys (QR login). Repo: github.com/backbenchergg-ai/Whatsapp-bot-",
  },
};

/**
 * @param {string} text - raw message text
 * @returns {string|null} command output, or null if text is not a command
 */
export function runCommand(text) {
  if (!text.startsWith("/")) return null;
  const name = text.slice(1).split(/\s+/)[0].toLowerCase();
  const cmd = commands[name];
  if (!cmd) {
    return `Unknown command "/${name}". Type /help to see what I can do.`;
  }
  return cmd.run();
}
