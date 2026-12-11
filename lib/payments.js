/**
 * UPI payment gateway for the shop bot.
 *
 * Flow:
 *   1. Customer orders : /order <product> <qty>      (lib/business.js)
 *   2. Customer pays   : /pay <order no>
 *        -> bot creates a payment record and sends a UPI deep-link
 *           + scannable QR code image for the order total.
 *   3. Customer claims : /paid <order no> <UTR/reference>
 *        -> owner gets a WhatsApp notification (Send Person) and,
 *           if SMTP env vars are set, an email (lib/mail.js).
 *   4. Owner verifies  : /verify <order no>
 *        -> payment marked verified, order completed, customer notified.
 *      /reject <order no>  -> payment refused, customer asked to retry.
 *
 * Admin extras:
 *   /paylink <amount> [note] - instant UPI link + QR for any amount
 *   /payments                - recent payment requests
 *
 * The payee UPI ID / name can be changed with the UPI_ID / UPI_NAME
 * environment variables (defaults below). UPI only charges in INR.
 *
 * Storage: payments.json. NOTE: on Render free tier the disk is
 * ephemeral; data resets when the instance restarts.
 */

import fs from "node:fs";
import QRCode from "qrcode";
import { sendPaymentEmail } from "./mail.js";

const PAY_FILE = "./payments.json";
const ORDER_FILE = "./data.json"; // shared with lib/business.js

const UPI_ID = (process.env.UPI_ID || "tanmay@fam").trim();
const UPI_NAME = (process.env.UPI_NAME || "Ma Manasha Saree Kuthir").trim();

const rs = (n) => "\u20B9" + Number(n).toLocaleString("en-IN");

function loadJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function saveJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function loadPayments() {
  const d = loadJSON(PAY_FILE, { payments: [], paySeq: 1 });
  if (!Array.isArray(d.payments)) d.payments = [];
  if (!Number.isInteger(d.paySeq)) d.paySeq = 1;
  return d;
}

function savePayments(d) {
  saveJSON(PAY_FILE, d);
}

function loadOrdersDB() {
  return loadJSON(ORDER_FILE, { products: [], orders: [], orderSeq: 1 });
}

/** Build a standard UPI deep link any Indian UPI app can open. */
export function upiLink(amount, note) {
  const q = new URLSearchParams({
    pa: UPI_ID,
    pn: UPI_NAME,
    am: String(amount),
    cu: "INR",
    tn: String(note || "Payment").slice(0, 50),
  });
  return "upi://pay?" + q.toString();
}

async function qrBuffer(link) {
  return QRCode.toBuffer(link, {
    width: 720,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0a0e1a", light: "#ffffff" },
  });
}

export function listPayments(limit = 50) {
  return loadPayments().payments.slice(-limit).reverse();
}

/* ---------------------------------------------------------------
 * Status changes shared by the WhatsApp commands and the dashboard
 * ------------------------------------------------------------- */

/**
 * @returns {{ ok: boolean, error?: string, payment?: object, order?: object }}
 */
export function verifyPayment(orderNo, by = "whatsapp") {
  const pay = loadPayments();
  const p = pay.payments.find((x) => x.orderNo === Number(orderNo));
  if (!p) return { ok: false, error: `No payment request found for order #${orderNo}. Ask the customer to send /pay ${orderNo} first.` };
  if (p.status === "verified") return { ok: false, error: `Order #${orderNo} payment is already verified.` };

  p.status = "verified";
  p.verifiedAt = new Date().toISOString();
  p.verifiedBy = by;
  savePayments(pay);

  const db = loadOrdersDB();
  const order = (db.orders || []).find((o) => o.no === Number(orderNo));
  if (order && order.status !== "completed") {
    order.status = "completed";
    saveJSON(ORDER_FILE, db);
  }
  return { ok: true, payment: p, order };
}

/**
 * @returns {{ ok: boolean, error?: string, payment?: object, order?: object }}
 */
export function rejectPayment(orderNo, by = "whatsapp") {
  const pay = loadPayments();
  const p = pay.payments.find((x) => x.orderNo === Number(orderNo));
  if (!p) return { ok: false, error: `No payment request found for order #${orderNo}.` };
  if (p.status === "verified") return { ok: false, error: `Order #${orderNo} payment is already verified - it cannot be rejected.` };

  p.status = "rejected";
  p.rejectedAt = new Date().toISOString();
  p.rejectedBy = by;
  savePayments(pay);

  const db = loadOrdersDB();
  const order = (db.orders || []).find((o) => o.no === Number(orderNo));
  return { ok: true, payment: p, order };
}

/* ---------------------------------------------------------------
 * WhatsApp command handler
 * ------------------------------------------------------------- */

const KNOWN = ["pay", "paid", "verify", "reject", "payments", "paylink"];

/**
 * @param {string} text - full message text starting with "/"
 * @param {{ from: string, isAdmin: boolean, name?: string }} ctx
 * @returns {Promise<{ reply: string, image?: Buffer, notify?: string, notifyEvent?: string, dm?: { jid: string, text: string } } | null>}
 */
export async function runPaymentCommand(text, ctx) {
  const parts = text.slice(1).split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg = parts.slice(1).join(" ").trim();
  if (!KNOWN.includes(cmd)) return null;

  const isAdmin = ctx.isAdmin;
  const pay = loadPayments();
  const db = loadOrdersDB();
  const orders = db.orders || [];

  /* ---------- customer commands ---------- */

  if (cmd === "pay") {
    let orderNo = parseInt(arg, 10);
    let order;
    if (Number.isInteger(orderNo)) {
      order = orders.find((o) => o.no === orderNo);
    } else if (!arg && !isAdmin) {
      // no number given: use the customer's most recent pending order
      const mine = orders.filter((o) => o.customer === ctx.from && o.status === "pending");
      order = mine[mine.length - 1];
      orderNo = order?.no;
    }
    if (!arg && isAdmin) {
      return { reply: "Usage: /pay <order number>\nExample: /pay 3\n(For a direct payment link of any amount use /paylink <amount>)" };
    }
    if (!order) {
      return { reply: `No payable order ${orderNo ? "#" + orderNo : "found"}. Check your orders with /mystatus` };
    }
    if (order.customer !== ctx.from && !isAdmin) {
      return { reply: "That order belongs to another customer." };
    }
    if (order.status === "completed") {
      return { reply: `Order #${order.no} is already completed.` };
    }
    if (order.status === "cancelled") {
      return { reply: `Order #${order.no} was cancelled - payment is not possible.` };
    }
    const existing = pay.payments.find((x) => x.orderNo === order.no && x.status === "verified");
    if (existing) {
      return { reply: `Order #${order.no} is already paid and verified. Thank you!` };
    }

    const link = upiLink(order.total, `${UPI_NAME} order ${order.no}`);
    let record = pay.payments.find((x) => x.orderNo === order.no && x.status === "pending");
    if (!record) {
      record = {
        no: pay.paySeq++,
        orderNo: order.no,
        customer: ctx.from,
        customerName: order.customerName || ctx.name || ctx.from,
        item: order.item,
        qty: order.qty,
        amount: order.total,
        method: "UPI",
        upiId: UPI_ID,
        ref: "",
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      pay.payments.push(record);
      savePayments(pay);
    }

    const image = await qrBuffer(link).catch(() => null);
    const reply =
      `*UPI Payment - Order #${order.no}*\n\n` +
      `Item: ${order.item} x ${order.qty}\n` +
      `Amount: ${rs(order.total)}\n` +
      `Pay to UPI ID: ${UPI_ID}\n` +
      `Name: ${UPI_NAME}\n\n` +
      `1. Scan the QR code attached, or open this link in any UPI app (GPay / PhonePe / Paytm / bKash-linked UPI):\n${link}\n\n` +
      `2. After paying, send:\n/paid ${order.no} <UPI reference number>\n` +
      `(Example: /paid ${order.no} 402512345678)\n\n` +
      `Your payment will be verified by the shop owner.`;
    return { reply, image: image || undefined };
  }

  if (cmd === "paid") {
    const [noStr, ...refParts] = arg.split(/\s+/);
    const orderNo = parseInt(noStr, 10);
    const ref = refParts.join(" ").trim();
    if (!Number.isInteger(orderNo) || !ref) {
      return {
        reply:
          `Usage: /paid <order number> <UPI reference number>\n` +
          `Example: /paid 3 402512345678\n\n` +
          `The reference number is the UTR / transaction ID shown in your UPI app after payment.`,
      };
    }
    const order = orders.find((o) => o.no === orderNo);
    if (!order) return { reply: `No order #${orderNo}. Check: /mystatus` };
    if (order.customer !== ctx.from && !isAdmin) {
      return { reply: "That order belongs to another customer." };
    }
    const record = pay.payments.find((x) => x.orderNo === orderNo);
    if (!record) {
      return { reply: `No payment request for order #${orderNo} yet. Send /pay ${orderNo} first to get the QR code.` };
    }
    if (record.status === "verified") {
      return { reply: `Order #${orderNo} is already paid and verified. Thank you!` };
    }
    if (record.status === "rejected" && !ref.startsWith("NEW:")) {
      // allow re-claim after rejection: /paid <no> NEW:<ref>
      return {
        reply:
          `Your earlier payment claim for order #${orderNo} was rejected.\n` +
          `If you paid again with a correct reference, send:\n` +
          `/paid ${orderNo} NEW:<new UPI reference number>`,
      };
    }
    record.ref = ref.replace(/^NEW:/, "");
    record.status = "verifying";
    record.claimedAt = new Date().toISOString();
    record.claimedBy = ctx.from;
    savePayments(pay);

    sendPaymentEmail(
      `UPI payment claimed - Order #${orderNo} (${rs(record.amount)})`,
      `A customer claims to have paid via UPI.\n\n` +
        `Order: #${orderNo}\n` +
        `Item: ${record.item} x ${record.qty}\n` +
        `Amount: ${rs(record.amount)}\n` +
        `UPI reference (UTR): ${record.ref}\n` +
        `Customer: ${record.customerName} (${ctx.from})\n\n` +
        `Verify it in your UPI app, then send: /verify ${orderNo}\n` +
        `Wrong payment? Send: /reject ${orderNo}`
    );

    return {
      reply:
        `Thank you! Payment reference received.\n\n` +
        `Order: #${orderNo}\n` +
        `Amount: ${rs(record.amount)}\n` +
        `Ref: ${record.ref}\n` +
        `Status: verifying - the owner will confirm shortly.`,
      notifyEvent: "orderStatus",
      notify:
        `*UPI payment to verify*\n` +
        `Order #${orderNo}\n` +
        `Customer: ${record.customerName}\n` +
        `Amount: ${rs(record.amount)}\n` +
        `UPI ref: ${record.ref}\n\n` +
        `Verify: /verify ${orderNo} | Reject: /reject ${orderNo}`,
    };
  }

  /* ---------- owner commands (admin only) ---------- */

  if (cmd === "paylink") {
    if (!isAdmin) return { reply: "This command is for the shop owner only." };
    const [amountStr, ...noteParts] = arg.split(/\s+/);
    const amount = Number(amountStr);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { reply: "Usage: /paylink <amount> [note]\nExample: /paylink 1500 Advance payment" };
    }
    const note = noteParts.join(" ") || `${UPI_NAME} payment`;
    const link = upiLink(Math.round(amount), note);
    const image = await qrBuffer(link).catch(() => null);
    return {
      reply:
        `*UPI Payment Request*\n\n` +
        `Amount: ${rs(amount)}\n` +
        `Pay to UPI ID: ${UPI_ID}\n` +
        `Name: ${UPI_NAME}\nNote: ${note}\n\n` +
        `Scan the QR or open:\n${link}`,
      image: image || undefined,
    };
  }

  if (cmd === "verify" || cmd === "reject") {
    if (!isAdmin) return { reply: "This command is for the shop owner only." };
    const orderNo = parseInt(arg, 10);
    if (!Number.isInteger(orderNo)) {
      return { reply: `Usage: /${cmd} <order number>\nExample: /${cmd} 3` };
    }
    const result = cmd === "verify" ? verifyPayment(orderNo, "whatsapp") : rejectPayment(orderNo, "whatsapp");
    if (!result.ok) return { reply: result.error };

    const p = result.payment;
    if (cmd === "verify") {
      sendPaymentEmail(
        `UPI payment verified - Order #${orderNo} (${rs(p.amount)})`,
        `Payment verified by owner.\n\nOrder: #${orderNo}\nAmount: ${rs(p.amount)}\nRef: ${p.ref || "-"}\nCustomer: ${p.customerName} (${p.customer})\nOrder marked COMPLETED.`
      );
      return {
        reply:
          `Payment for order #${orderNo} verified.\n` +
          `Amount: ${rs(p.amount)} | Ref: ${p.ref || "-"}\n` +
          `Order marked COMPLETED.`,
        dm: {
          jid: p.customer,
          text:
            `Your payment for order #${orderNo} (${rs(p.amount)}) has been verified.\n` +
            `Thank you for your purchase! We will process your delivery.`,
        },
      };
    }
    return {
      reply: `Payment for order #${orderNo} rejected. The customer has been asked to pay again with a correct reference.`,
      dm: {
        jid: p.customer,
        text:
          `Your payment claim for order #${orderNo} could not be verified.\n` +
          `If you have paid, please send the correct UPI reference:\n` +
          `/paid ${orderNo} NEW:<UPI reference number>\n` +
          `Or contact us for help.`,
      },
    };
  }

  if (cmd === "payments") {
    if (!isAdmin) return { reply: "This command is for the shop owner only." };
    const all = pay.payments;
    if (!all.length) {
      return { reply: "No payment requests yet.\nCustomers get a UPI QR with: /pay <order number>" };
    }
    const last = all.slice(-12).reverse();
    return {
      reply:
        `*Payments (${all.length})*\n\n` +
        last
          .map(
            (p) =>
              `#${p.orderNo} - ${p.customerName} - ${rs(p.amount)} - ${p.status}${p.ref ? " - ref " + p.ref : ""}`
          )
          .join("\n") +
        (all.length > 12 ? "\n(showing last 12)" : ""),
    };
  }

  return null;
}
