# WhatsApp Bot - Baileys QR Login

WhatsApp bot built with [Baileys](https://github.com/WhiskeySockets/Baileys)
(unofficial WhatsApp Web API). **Logs in by scanning a QR code in the terminal**,
session is saved so you scan only once.

> Note: this bot needs a persistent connection. It runs locally, on a VPS, or
> on Railway/Render as a background worker. It will NOT work on Vercel
> serverless (no long-lived WebSocket support there).

## Features

- QR login, session persisted in `./session` (scan once, stays logged in)
- Auto-reconnect on network drops (only a real logout stops it)
- Slash commands: `/help`, `/ping`, `/time`, `/joke`, `/about`
- Keyword auto-replies (hi / hello / thanks / bye ...)
- Fallback reply echoing the message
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

### Railway

1. Push this repo, then at <https://railway.app/new> choose **Deploy from GitHub repo**.
2. Select this repo - Railway detects the `npm start` script automatically.
3. (Optional) add env var `ENABLE_GROUPS=true` / `LOG_LEVEL=silent`.
4. Open the service **Logs** tab - the QR code prints there. Scan it from your phone.
   The QR refreshes every ~60s until scanned; you only need to scan once ever.

### Render

1. <https://dashboard.render.com> -> **New** -> **Background Worker**.
2. Connect this GitHub repo, build command `npm install`, start command `npm start`.
3. Scan the QR from the worker logs (Logs tab). Save env vars as on Railway.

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
