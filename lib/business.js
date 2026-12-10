/**
 * Business management module - products, orders, revenue.
 *
 * Storage: simple JSON file (data.json) - easy to inspect and back up.
 * NOTE: on Render free tier the disk is ephemeral; data resets when the
 * instance restarts. Attach a Disk (mount /opt/render/project/src) or run
 * on a VPS for persistence.
 *
 * Admin check is done by the caller (index.js): admin = the WhatsApp account
 * that runs the bot (fromMe) OR a number listed in ADMIN_NUMBERS env var.
 *
 * runBusinessCommand returns:
 *   { reply: string, notify?: string }  -> notify is sent to ADMIN_NUMBER
 *   null                                -> not a business command, try next handler
 */

import fs from "node:fs";

const DATA_FILE = "./data.json";

function loadDB() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { products: [], orders: [], orderSeq: 1 };
  }
}

function saveDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

const tk = (n) => `Tk ${Number(n).toLocaleString("en-IN")}`;
const today = () => new Date().toISOString().slice(0, 10);

/** Find a product by case-insensitive partial name match. */
function findProduct(db, query) {
  const q = query.toLowerCase().trim();
  return db.products.find((p) => p.name.toLowerCase().includes(q));
}

/**
 * @param {string} text - full message text starting with "/"
 * @param {{ from: string, isAdmin: boolean, name?: string }} ctx
 * @returns {{ reply: string, notify?: string } | null}
 */
export function runBusinessCommand(text, ctx) {
  const parts = text.slice(1).split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg = parts.slice(1).join(" ").trim();
  const isAdmin = ctx.isAdmin;

  const adminOnly = () =>
    ({ reply: "This command is for the shop owner only." });

  // If not a known business command, let other handlers try
  const known = [
    "catalog", "order", "mystatus", "addproduct", "delproduct",
    "products", "orders", "done", "cancel", "revenue",
  ];
  if (!known.includes(cmd)) return null;

  const db = loadDB();

  /* ---------- customer commands ---------- */

  if (cmd === "catalog") {
    if (!db.products.length) {
      return { reply: "No products in the catalog yet. Check back soon!" };
    }
    const lines = db.products.map(
      (p) => `${p.name} - ${tk(p.price)}${p.stock > 0 ? "" : " (out of stock)"}`
    );
    return {
      reply:
        `*Our Products*\n\n` +
        lines.map((l, i) => `${i + 1}. ${l}`).join("\n") +
        `\n\nTo order: /order <product name> <quantity>`,
    };
  }

  if (cmd === "order") {
    if (!arg) {
      return {
        reply:
          `Usage: /order <product name> <quantity>\n` +
          `Example: /order Honey 2\n\nSee products: /catalog`,
      };
    }
    // last word = quantity (if numeric), rest = product name
    const words = arg.split(/\s+/);
    let qty = 1;
    let nameQuery = arg;
    if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) {
      qty = parseInt(words.pop(), 10);
      nameQuery = words.join(" ");
    }
    const product = findProduct(db, nameQuery);
    if (!product) {
      return {
        reply: `Sorry, no product matching "${nameQuery}".\nSee the full list: /catalog`,
      };
    }
    if (product.stock < qty) {
      return {
        reply:
          `Sorry, only ${product.stock} left in stock for ${product.name}.` +
          (product.stock === 0 ? " Out of stock right now." : ""),
      };
    }
    const order = {
      no: db.orderSeq++,
      customer: ctx.from,
      customerName: ctx.name || ctx.from,
      item: product.name,
      qty,
      price: product.price,
      total: product.price * qty,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    product.stock -= qty;
    db.orders.push(order);
    saveDB(db);
    return {
      reply:
        `Order confirmed!\n\n` +
        `Order #${order.no}\n` +
        `${order.item} x ${qty} = ${tk(order.total)}\n\n` +
        `We will contact you soon. Track it anytime with /mystatus`,
      notify:
        `*New Order #${order.no}*\n` +
        `Customer: ${order.customerName}\n` +
        `JID: ${order.customer}\n` +
        `Item: ${order.item} x ${qty}\n` +
        `Total: ${tk(order.total)}`,
    };
  }

  if (cmd === "mystatus") {
    const mine = db.orders.filter((o) => o.customer === ctx.from).slice(-10);
    if (!mine.length) return { reply: "You have no orders yet. Browse: /catalog" };
    return {
      reply:
        `*Your orders*\n\n` +
        mine
          .map(
            (o) =>
              `#${o.no} - ${o.item} x ${o.qty} = ${tk(o.total)} - ${o.status}`
          )
          .join("\n"),
    };
  }

  /* ---------- owner commands (admin only) ---------- */

  if (cmd === "addproduct") {
    if (!isAdmin) return adminOnly();
    const [name, price, stock] = arg.split("|").map((s) => s.trim());
    if (!name || !price || isNaN(Number(price))) {
      return {
        reply:
          `Usage: /addproduct <name> | <price> | <stock>\n` +
          `Example: /addproduct Natural Honey | 850 | 10`,
      };
    }
    const existing = findProduct(db, name);
    if (existing) {
      existing.price = Number(price);
      existing.stock = Number(stock) || existing.stock;
      saveDB(db);
      return { reply: `Updated ${existing.name}: ${tk(existing.price)}, stock ${existing.stock}`, notifyEvent: "products", notify: `🛍️ Product updated: ${existing.name} | Price: ${tk(existing.price)} | Stock: ${existing.stock}` };
    }
    db.products.push({
      id: Date.now(),
      name,
      price: Number(price),
      stock: Number(stock) || 0,
    });
    saveDB(db);
    return { reply: `Added: ${name} - ${tk(price)}, stock ${stock || 0}`, notifyEvent: "products", notify: `🛍️ Product added: ${name} | Price: ${tk(price)} | Stock: ${stock || 0}` };
  }

  if (cmd === "delproduct") {
    if (!isAdmin) return adminOnly();
    const p = findProduct(db, arg);
    if (!p) return { reply: `No product matching "${arg}".` };
    db.products = db.products.filter((x) => x.id !== p.id);
    saveDB(db);
    return { reply: `Deleted: ${p.name}`, notifyEvent: "products", notify: `🗑️ Product deleted: ${p.name}` };
  }

  if (cmd === "products") {
    if (!isAdmin) return adminOnly();
    if (!db.products.length) return { reply: "Catalog is empty. Add one: /addproduct <name> | <price> | <stock>" };
    return {
      reply:
        `*Products (owner view)*\n\n` +
        db.products
          .map(
            (p, i) =>
              `${i + 1}. ${p.name} - ${tk(p.price)} - stock: ${p.stock}`
          )
          .join("\n"),
    };
  }

  if (cmd === "orders") {
    if (!isAdmin) return adminOnly();
    const filter = arg.toLowerCase();
    let list = db.orders;
    if (filter === "pending" || filter === "completed" || filter === "cancelled") {
      list = list.filter((o) => o.status === filter);
    }
    if (!list.length) return { reply: "No orders found." };
    const last = list.slice(-15);
    return {
      reply:
        `*Orders (${list.length})*\n\n` +
        last
          .map(
            (o) =>
              `#${o.no} - ${o.customerName} - ${o.item} x ${o.qty} - ${tk(o.total)} - ${o.status}`
          )
          .join("\n") +
        (list.length > 15 ? "\n(showing last 15)" : ""),
    };
  }

  if (cmd === "done") {
    if (!isAdmin) return adminOnly();
    const no = parseInt(arg, 10);
    const order = db.orders.find((o) => o.no === no);
    if (!order) return { reply: `No order #${arg}. Check: /orders pending` };
    order.status = "completed";
    saveDB(db);
    return { reply: `Order #${no} marked completed. Revenue: ${tk(order.total)}`, notifyEvent: "orderStatus", notify: `📦 Order #${no} COMPLETED | ${order.item} x ${order.qty} | Total ${tk(order.total)}` };
  }

  if (cmd === "cancel") {
    if (!isAdmin) return adminOnly();
    const no = parseInt(arg, 10);
    const order = db.orders.find((o) => o.no === no);
    if (!order) return { reply: `No order #${arg}.` };
    if (order.status !== "pending") {
      return { reply: `Order #${no} is ${order.status}, cannot cancel.` };
    }
    order.status = "cancelled";
    const product = db.products.find((p) => p.name === order.item);
    if (product) product.stock += order.qty; // restore stock
    saveDB(db);
    return { reply: `Order #${no} cancelled, stock restored.`, notifyEvent: "orderStatus", notify: `📦 Order #${no} CANCELLED | ${order.item} x ${order.qty} | Total ${tk(order.total)}` };
  }

  if (cmd === "revenue") {
    if (!isAdmin) return adminOnly();
    const completed = db.orders.filter((o) => o.status === "completed");
    const pending = db.orders.filter((o) => o.status === "pending");
    const total = completed.reduce((s, o) => s + o.total, 0);
    const todayTotal = completed
      .filter((o) => o.createdAt.slice(0, 10) === today())
      .reduce((s, o) => s + o.total, 0);
    return {
      reply:
        `*Business Summary*\n\n` +
        `Today's revenue: ${tk(todayTotal)}\n` +
        `Total revenue: ${tk(total)}\n` +
        `Completed orders: ${completed.length}\n` +
        `Pending orders: ${pending.length}\n` +
        `Products: ${db.products.length}`,
    };
  }

  return null;
}
