# WhatsApp Bot - Baileys QR Login

WhatsApp bot built with [Baileys](https://github.com/WhiskeySockets/Baileys)
(unofficial WhatsApp Web API). **Logs in by scanning a QR code in the terminal**,
session is saved so you scan only once.

> Note: this bot needs a persistent connection. It runs locally, on a VPS, or
> on Railway/Render as a background worker. It will NOT work on Vercel
> serverless (no long-lived WebSocket support there).

## Features

- **Self-learning AI replies** - 100% free, no API key needed. The bot reads
  your own WhatsApp replies to customers and learns which message gets which
  answer, then auto-replies on its own next time
- **WhatsApp Business Management System** - products, orders, revenue
- QR login, session persisted in `./session` (scan once, stays logged in)
- Auto-reconnect on network drops (only a real logout stops it)
- Crisp QR image at `/qr` web page (terminal/log QR often renders broken)
- Status page on `$PORT` - keeps Render Web Service health checks happy
- Global error handlers - unexpected errors are logged, process stays alive
- Groups handled only when `ENABLE_GROUPS=true` (avoids spamming group chats)

## Self-learning AI (no API key, free forever)

The bot trains itself from your own chats - no OpenAI/Gemini key, everything
runs on your own server:

1. A customer asks something in WhatsApp (e.g. *"home delivery ache?"*).
2. **You reply to that customer from your own mobile, like you normally do.**
   The bot reads your reply and saves the pair
   `question -> your answer` into `data/learned.json`.
3. The next time anyone asks a similar question, the bot answers
   automatically with your answer.

You can also teach it manually, remove a wrong lesson, and back it up:

| Command | What it does |
|---|---|
| `/learn <question> \| <answer>` | Teach a pair manually |
| `/forget <question>` | Remove a learned pair |
| `/learned` | List everything the AI has learned |
| `/aion` / `/aioff` | Toggle AI auto-replies (learning keeps running) |
| `/aibackup` | Bot sends `learned.json` as a document (backup) |

To restore a backup: send the `learned.json` file to any chat from your
WhatsApp - the bot imports it automatically.

For conversational AI, set `GEMINI_API_KEY` in your host environment (create/manage keys in https://aistudio.google.com/apikey). Gemini is the preferred provider and defaults to `gemini-2.5-flash`; override with `GEMINI_MODEL` if needed. If Gemini is not configured or fails, the bot falls back to Pollinations: set `POLLINATIONS_API_KEY` to use its current API (`AI_MODEL`, default `openai/gpt-5.4-nano`), otherwise it tries legacy public text endpoints on a best-effort basis. Keep API keys private and store them only as hosting environment variables.

Optional env var: `AI_NOTIFY_UNANSWERED=true` - when the bot does not know an
answer, it forwards the customer's question to `ADMIN_NUMBER` so you can
reply to the customer, and the AI learns from your reply.

Matching is keyword-based (English + Banglish), stopwords are removed, so
*"honey er dam koto?"* still matches a lesson saved as *"price koto honey er?"*.

## Business Management (shop owner + customers)

Customer commands (anyone can use):

| Command | What it does |
|---|---|
| `/catalog` | Product list with prices |
| `/order <product> <qty>` | Place an order (stock auto-deducted) |
| `/mystatus` | Track your own orders |

Owner commands (only you - see "Who is the owner?" below):

| Command | What it does |
|---|---|
| `/addproduct <name> \| <price> \| <stock>` | Add or update a product |
| `/delproduct <name>` | Remove a product |
| `/products` | Owner view: prices + stock levels |
| `/orders [pending\|completed]` | List orders |
| `/done <order no>` | Mark order completed (counts in revenue) |
| `/cancel <order no>` | Cancel pending order, stock restored |
| `/revenue` | Today's + total revenue, order counts |
| `/admin` | Show this command list |

**Who is the owner?** The WhatsApp account that runs the bot: type any
`/command` from that account (e.g. in "Message yourself") and the bot
executes it. To also control the bot from another phone, set env var
`ADMIN_NUMBERS=8801XXXXXXXXX,8801YYYYYYYYY`. To get a WhatsApp notification
when a customer places an order, set `ADMIN_NUMBER=8801XXXXXXXXX`.

Data is stored in `data.json`. On Render free tier the disk resets on
restart - attach a Disk (mount path `/opt/render/project/src`) or run on a
VPS to keep products/orders between restarts.

## General commands

- `/help` - customer + general command list
- `/ping`, `/time`, `/joke`, `/about`
- Keyword auto-replies (hi / hello / thanks / bye ...)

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

### Render (Web Service or Background Worker)

1. <https://dashboard.render.com> -> **New** -> **Web Service** (or Background Worker).
2. Connect this GitHub repo, build command `npm install`, start command `npm start`.
3. Open the service URL in a browser -> click the QR page link (or append `/qr`)
   and scan the big crisp QR with WhatsApp > Linked devices > Link a device.
4. Optional env vars: `ADMIN_NUMBER` (new-order notifications),
   `ADMIN_NUMBERS` (extra owners), `ENABLE_GROUPS=true`, `LOG_LEVEL=silent`.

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

## Web management dashboard

Open `https://YOUR-SERVICE-URL/manage` after deployment. The default dashboard password is `@bbarmy01`. For better security, set the environment variable `ADMIN_PANEL_PASSWORD` in Render/Railway to a strong private password, then redeploy/restart. The dashboard creates a temporary login session in memory; it no longer needs `ADMIN_PANEL_TOKEN`.

Dashboard features:
- Live WhatsApp connection state (connecting, connected, disconnected, QR required), refreshed every 10 seconds
- QR login and bot status page shortcuts
- Product create, edit, and delete with stock and price management
- Customer order list, order search, complete/cancel actions, and stock restoration on cancellation
- Total revenue, today's completed revenue, pending orders, and completed order count
- AI auto-reply ON/OFF, manual question-answer training, learned reply list/removal, and JSON backup download
- Seven visual themes: Midnight 3D, Light Glass, Ocean Blue, Cyber Purple, Emerald, Rose Gold, and Amber Glow
- Send Person recipient with automatic WhatsApp notifications for orders, order status, products, and bot connection changes
- WhatsApp session backup download and restore from a `.tar.gz` file; before restoring, the existing session is saved under `session-backups/`

The dashboard reads the same `data.json` product/order store and `data/learned.json` AI store used by the WhatsApp bot. On ephemeral hosting, attach persistent storage (Render Disk / Railway Volume) or back up the AI knowledge file regularly.

### Fingerprint / passkey login

1. Log in to `/manage` once with `ADMIN_PANEL_PASSWORD`.
2. Open **Session Backup** and choose **Enable fingerprint login**.
3. Confirm with the phone's fingerprint, face unlock, or device screen lock. The dashboard uses WebAuthn passkeys; it does not store fingerprint images.
4. At the next login prompt, tap **Cancel** to start passkey authentication.

Passkeys require HTTPS (Render's service URL is HTTPS). Keep `admin-passkeys.json` and the WhatsApp `session/` directory on persistent storage. On Render Free, local files can be lost when the service is replaced/redeployed, so session restore and passkey enrollment may need to be repeated. Session backup files contain WhatsApp credentials and must be kept private.

## Project structure

```
index.js          # Baileys socket, QR login, reconnect logic, message routing + AI training
lib/ai.js         # self-learning AI engine (learned.json store + matching)
lib/commands.js   # slash-command registry (incl. /learn /forget /learned) - add your own here
lib/business.js   # products / orders / revenue (data.json)
lib/reply.js      # reply engine: commands -> AI -> keywords -> fallback
package.json
data/             # (auto-created) learned.json - AI training data
data.json         # (auto-created) products + orders
session/          # (auto-created) login credentials - never commit or share this
session-backups/  # (auto-created) pre-restore session safety copies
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
