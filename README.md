# WhatsApp Bot - Baileys QR Login

WhatsApp bot built with [Baileys](https://github.com/WhiskeySockets/Baileys)
(unofficial WhatsApp Web API). **Logs in by scanning a QR code in the terminal/logs**,
session is saved so you scan only once.

> Note: this bot needs a persistent connection. It runs locally, on a VPS, or
> on Render/Railway. It will NOT work on Vercel serverless (no long-lived
> WebSocket support there).

## Features

- QR login, session persisted in `./session` (scan once, stays logged in)
- Auto-reconnect on network drops; session auto-reset if logged out
- Status page on `$PORT` - keeps Render Web Service health checks happy
- Global error handlers - unexpected errors are logged, process stays alive
- Slash commands: `/help`, `/ping`, `/time`, `/joke`, `/about`
- Keyword auto-replies (hi / hello / thanks / bye ...)
- Groups handled only when `ENABLE_GROUPS=true` (avoids spamming group chats)

## Run locally (2 minutes)

```bash
npm install
npm start
```

A QR code appears in the terminal. Open **WhatsApp app > Settings >
Linked devices > Link a device** and scan it. Then:

- `hi` -> auto-reply
- `/help` -> command list
- `/ping` -> `pong!`

To log out completely: stop the bot, delete the `session/` folder, restart.

## Deploy

### Render (works as Web Service OR Background Worker)

1. <https://dashboard.render.com> -> **New** -> **Web Service** (or Background Worker).
2. Connect this GitHub repo. Build command `npm install`, start command `npm start`.
3. Deploy. Open the **Logs** tab - a QR code prints within a minute.
   Scan it with WhatsApp > Linked devices > Link a device.
   The QR refreshes every ~60s until scanned; you only need to scan once ever.
4. Web Service bonus: open the service URL in the browser - you get a
   "WhatsApp bot is running" status page.
5. Optional env vars: `ENABLE_GROUPS=true`, `LOG_LEVEL=silent`.

Note: Render free-tier instances restart/rebuild occasionally. After a
restart the saved `session/` folder is on a persistent disk only if you
attach one - without a disk you must scan the QR again after restart.

### Railway

1. <https://railway.app/new> -> **Deploy from GitHub repo** -> select this repo.
2. Open the service **Logs** tab - scan the QR from there.
3. Optional env vars as above.

### VPS (any Linux box)

```bash
git clone https://github.com/backbenchergg-ai/Whatsapp-bot-.git
cd Whatsapp-bot-
npm install
node index.js        # scan QR
# keep it alive after you close the terminal:
#   npm i -g pm2 && pm2 start index.js --name whatsapp-bot
```

## Project structure

```
index.js          # Baileys socket, QR login, reconnect logic, message routing
lib/commands.js   # slash-command registry - add your own commands here
lib/reply.js      # reply engine: commands -> keywords -> fallback
package.json
session/          # (auto-created) login credentials - never commit or share this
```

## Adding your own command

Open `lib/commands.js` and add an entry:

```js
weather: {
  description: "Show weather",
  run: () => "Sunny, 30C",
},
```

It instantly becomes available as `/weather`.

## Warnings

- Baileys is an unofficial library; WhatsApp may ban numbers that spam or
  abuse. Use a secondary number, not your main one.
- The `session/` folder contains your login credentials. Never push it to
  GitHub or share it - it is already listed in `.gitignore`.
