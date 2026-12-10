# WhatsApp Business Bot - Baileys QR Login

WhatsApp business management bot built with [Baileys](https://github.com/WhiskeySockets/Baileys)
(unofficial WhatsApp Web API). **Logs in by scanning a QR code**, session is
saved so you scan only once. Manage products, orders and revenue entirely
from WhatsApp.

> Note: this bot needs a persistent connection. It runs locally, on a VPS, or
> on Railway/Render. It will NOT work on Vercel serverless (no long-lived
> WebSocket support there).

## Features

- **WhatsApp Business Management System** - products, orders, revenue
- QR login, session persisted in `./session` (scan once, stays logged in)
- Auto-reconnect on network drops (only a real logout stops it)
- Crisp QR image at `/qr` web page (terminal/log QR often renders broken)
- Status page on `$PORT` - keeps Render Web Service health checks happy
- Global error handlers - unexpected errors are logged, process stays alive
- Groups handled only when `ENABLE_GROUPS=true` (avoids spamming group chats)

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

- `hi` -> shop welcome + how to order
- `/catalog` -> product list
- `/help` -> command list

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

1. <https://railway.app/new> -> **Deploy from GitHub repo** -> select this repo.
2. Open the service **Logs** tab - scan the QR from there (or use the /qr page if deployed as Web Service).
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
index.js           # Baileys socket, QR login, reconnect logic, admin checks
lib/business.js    # products, orders, revenue - the business engine
lib/commands.js    # general commands (/help, /ping, ...)
lib/reply.js       # reply router: business -> general -> keywords -> fallback
package.json
data.json          # (auto-created) products + orders storage
session/           # (auto-created) login credentials - never commit or share this
```

## Adding your own command

Open `lib/business.js` and add a case to `runBusinessCommand`, or add an
entry to `commands` in `lib/commands.js` for a general command.

## Warnings

- Baileys is an unofficial library; WhatsApp may ban numbers that spam or
  abuse. Use a secondary number, not your main one.
- The `session/` folder contains your login credentials. Never push it to
  GitHub or share it - it is already listed in `.gitignore`.
