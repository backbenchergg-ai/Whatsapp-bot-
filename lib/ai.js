/**
 * Self-learning AI reply engine - 100% free, NO API key, runs fully offline.
 *
 * How it trains itself:
 *  - A customer asks something. The OWNER replies to that customer from
 *    their own WhatsApp mobile (or the bot's own account).
 *  - The bot reads that reply (index.js) and saves the pair
 *    "customer question -> owner answer" into data/learned.json.
 *  - The next time a similar question arrives, the bot answers
 *    automatically with the learned answer.
 *
 * Manual training (owner commands):
 *  /learn <question> | <answer>   teach a new pair
 *  /forget <question>             remove a learned pair
 *  /learned                       list everything the AI has learned
 *  /aion /aioff                   toggle auto-replying with learned answers
 *  /aibackup                      send learned.json as a document (backup)
 *
 * Sending the file back as a document named "learned.json" restores it
 * (useful on Render free tier, where the disk resets on restart).
 *
 * Matching: keyword-overlap scoring (Jaccard + subset boost) after removing
 * stopwords, so "price koto honey er?" still matches a lesson saved as
 * "honey er dam koto?"  Works for English and Banglish text.
 */

import fs from "node:fs";
import path from "node:path";

const LEARN_DIR = "./data";
const LEARN_FILE = path.join(LEARN_DIR, "learned.json");

/** Built-in Maa Manasha Saree Kuthir starter lessons.
 * Added only when a matching question is not already present, so owner training wins.
 * Public listings can be outdated; prices, stock, hours and delivery are never guessed.
 */
const DEFAULT_TRAINING = [
  ["দোকান কোথায়?", "মা মনসা শাড়ি কুঠির শান্তিপুরের গোবিন্দপুর, ৬০ প্লট/সমিতিঘর, সোনিতলা এলাকার কাছে। আসার আগে WhatsApp-এ যোগাযোগ করে ঠিকানা নিশ্চিত করুন।"],
  ["আপনাদের দোকান কোথায় আছে?", "মা মনসা শাড়ি কুঠির শান্তিপুরের গোবিন্দপুর, ৬০ প্লট/সমিতিঘর, সোনিতলা এলাকার কাছে। আসার আগে WhatsApp-এ যোগাযোগ করে ঠিকানা নিশ্চিত করুন।"],
  ["কি কি শাড়ি পাওয়া যায়?", "অনলাইনে পাওয়া তথ্য অনুযায়ী তাঁত, কটন, সিল্ক, মসলিন/মলমল ও জামদানি ধরনের শাড়ির উল্লেখ আছে। বর্তমান কালেকশন ও স্টক জানতে আমাদের মেসেজ করুন।"],
  ["পাইকারি শাড়ি পাওয়া যায়?", "অনলাইনে পাইকারি শাড়ির উল্লেখ পাওয়া গেছে। বর্তমান পাইকারি স্টক, ন্যূনতম পরিমাণ ও দাম জানতে আমাদের সঙ্গে যোগাযোগ করুন।"],
  ["শাড়ির দাম কত?", "শাড়ির ডিজাইন ও কাপড় অনুযায়ী দাম আলাদা। বর্তমান দাম জানতে শাড়ির ছবি বা কোড পাঠান; স্টক দেখে দাম জানানো হবে।"],
  ["ডেলিভারি হবে?", "ডেলিভারি সুবিধা ও চার্জ আপনার লোকেশন এবং অর্ডার অনুযায়ী নিশ্চিত করতে হবে। আপনার এলাকার নাম ও পছন্দের শাড়ির ছবি পাঠান।"],
  ["কিভাবে অর্ডার করব?", "পছন্দের শাড়ির ছবি/কোড, পরিমাণ এবং ডেলিভারির ঠিকানা পাঠান। স্টক ও মোট দাম নিশ্চিত হওয়ার পর অর্ডার কনফার্ম হবে।"],
  ["ভিডিও কলে শাড়ি দেখাবেন?", "ভিডিও কলে শাড়ি দেখার ব্যবস্থা আছে কি না এবং সময় জানতে আগে WhatsApp-এ মেসেজ করে নিশ্চিত করুন।"],
  ["দোকান কখন খোলা থাকে?", "দোকানের বর্তমান খোলার সময় অনলাইনে নিশ্চিতভাবে পাওয়া যায়নি। আসার আগে WhatsApp-এ মেসেজ করে সময় জেনে নিন।"],
];


/** Words that carry no meaning for matching - removed before scoring. */
const STOPWORDS = new Set([
  // english
  "the", "a", "an", "is", "are", "am", "was", "were", "do", "does", "did",
  "you", "your", "yours", "i", "me", "my", "we", "our", "it", "its", "this",
  "that", "to", "of", "in", "on", "at", "for", "and", "or", "but", "can",
  "could", "will", "would", "shall", "should", "please", "pls", "plz", "any",
  "some", "have", "has", "had", "what", "how", "when", "where", "why", "who",
  "tell", "want", "wanted", "need", "needed", "get", "got", "give", "there",
  "here", "so", "if", "not", "nope", "yeah", "yes", "ok", "okay",
  // banglish / bengali transliteration
  "ami", "tumi", "apni", "tui", "se", "ta", "ti", "ar", "na", "ki", "kore",
  "korbe", "korbo", "koro", "hobe", "hobbe", "ache", "achen", "achen?",
  "koto", "kotota", "e", "o", "ke", "keno", "kivabe", "kothay", "kokhon",
  "amar", "amader", "apnar", "apnader", "tomar", "tomader", "hoy", "hoi",
  "jekono", "ekta", "er", "r", "ba", "tahole", "chilo", "chhe", "ache?",
]);

function normalize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[\u0964\u0965]/g, " ") // Bengali danda -> space
    .replace(/[^\p{L}\p{N}\s]/gu, " ") // strip punctuation/emoji
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Common Banglish/English words that mean the same thing - mapped to one
 * canonical token before matching, so "dam koto?" matches "what is the price?".
 */
const SYNONYMS = {
  dam: "price", daam: "price", price: "price", rate: "price", cost: "price",
  taka: "price", tk: "price", mol: "price", charge: "price",
  delivery: "delivery", shipping: "delivery", courier: "delivery",
  stock: "stock", available: "stock", ase: "stock",
  buy: "order", order: "order", oder: "order", kinbo: "order", kinte: "order",
  pack: "size", size: "size", quantity: "qty", qty: "qty",
};

function tokens(text) {
  const out = new Set();
  for (const t of normalize(text).split(" ")) {
    if (t.length <= 1 || STOPWORDS.has(t)) continue;
    out.add(SYNONYMS[t] || t); // map synonyms to a canonical word
  }
  return [...out];
}

let store = null;
let saveTimer = null;

function loadStore() {
  if (store) return store;
  try {
    const parsed = JSON.parse(fs.readFileSync(LEARN_FILE, "utf8"));
    const rawEntries = Array.isArray(parsed) ? parsed : parsed.entries;
    // Migrate older backups safely. Earlier versions could contain entries
    // without norm/keywords; findLearnedReply expects both fields.
    const entries = Array.isArray(rawEntries) ? rawEntries
      .filter((e) => e && (e.q || e.question) && (e.a || e.answer))
      .map((e, index) => {
        const q = String(e.q || e.question).trim();
        const a = String(e.a || e.answer).trim();
        return {
          id: e.id || Date.now() + index,
          q,
          norm: normalize(q),
          a,
          keywords: tokens(q),
          count: Number.isFinite(Number(e.count)) && Number(e.count) > 0 ? Number(e.count) : 1,
          source: e.source || "migration",
          createdAt: e.createdAt || new Date().toISOString(),
          updatedAt: e.updatedAt || null,
        };
      }) : [];
    store = {
      autoReply: parsed.autoReply !== false,
      entries,
    };
    // Seed shop FAQs once; never replace an answer already taught by the owner.
    let seeded = 0;
    for (const [q, a] of DEFAULT_TRAINING) {
      const norm = normalize(q);
      if (!store.entries.some((e) => e.norm === norm)) {
        store.entries.push({
          id: Date.now() + seeded,
          q,
          norm,
          a,
          keywords: tokens(q),
          count: 1,
          source: "built-in-shop-training",
          createdAt: new Date().toISOString(),
        });
        seeded++;
      }
    }
    if (seeded) {
      console.log("[ai] added", seeded, "built-in shop lessons");
      saveStore();
    }
    console.log("[ai] loaded", store.entries.length, "learned replies");
  } catch (err) {
    store = { autoReply: true, entries: [] };
    if (err.code !== "ENOENT") console.error("[ai] could not load learned data:", err.message);
  }
  return store;
}

function saveStore() {
  clearTimeout(saveTimer); // debounce: burst of chats = one disk write
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(LEARN_DIR, { recursive: true });
      fs.writeFileSync(LEARN_FILE, JSON.stringify(store, null, 2));
    } catch (err) {
      console.error("[ai] failed to save learned data:", err.message);
    }
  }, 300);
}

/**
 * Teach the AI one pair. Same question taught again -> newest answer wins.
 * @returns {boolean} false when the input is not a teachable pair
 */
export function learnPair(question, answer, source = "chat") {
  const q = (question || "").trim();
  const a = (answer || "").trim();
  if (!q || !a) return false;
  if (q.startsWith("/") || a.startsWith("/")) return false;
  if (a.length < 3) return false; // "ok", "hm" are not answers worth learning
  if (q.length > 500 || a.length > 1500) return false;

  const s = loadStore();
  const norm = normalize(q);
  if (!norm) return false;
  const existing = s.entries.find((e) => e.norm === norm);
  if (existing) {
    existing.a = a; // re-trained: update to the newest answer
    existing.count = (Number(existing.count) || 0) + 1;
    existing.norm = norm;
    existing.keywords = tokens(q);
    existing.updatedAt = new Date().toISOString();
    saveStore();
    return true;
  }
  s.entries.push({
    id: Date.now(),
    q,
    norm,
    a,
    keywords: tokens(q),
    count: 1,
    source,
    createdAt: new Date().toISOString(),
  });
  saveStore();
  return true;
}

/**
 * Find the best learned answer for a text.
 * @returns {{ reply: string, score: number, id: number } | null}
 */
export function findLearnedReply(text) {
  const s = loadStore();
  if (!s.autoReply || !s.entries.length) return null;
  const norm = normalize(text);
  if (!norm) return null;
  const qTokens = tokens(text);

  let best = null;
  let bestScore = 0;

  for (const e of s.entries) {
    let score = 0;
    if (e.norm === norm) {
      score = 1; // exact match
    } else if (
      Math.min(norm.length, e.norm.length) >= 4 &&
      (norm.includes(e.norm) || e.norm.includes(norm))
    ) {
      score = 0.9; // one contains the other ("honey er dam" vs "honey er dam koto")
    } else if (Array.isArray(e.keywords) && e.keywords.length && qTokens.length) {
      const inter = e.keywords.filter((k) => qTokens.includes(k)).length;
      if (inter > 0) {
        const jaccard = inter / (e.keywords.length + qTokens.length - inter);
        const overlap = inter / Math.min(e.keywords.length, qTokens.length);
        score = Math.max(jaccard, overlap * 0.85);
        // full coverage of the shorter side = strong match
        const coveredOneSide =
          qTokens.every((t) => e.keywords.includes(t)) ||
          e.keywords.every((k) => qTokens.includes(k));
        if (coveredOneSide) {
          score = Math.max(score, inter / Math.min(e.keywords.length, qTokens.length));
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }

  // A slightly more tolerant threshold helps natural Banglish phrasing,
  // while requiring at least one meaningful shared keyword above.
  if (best && bestScore >= 0.48) {
    return { reply: best.a, score: Number(bestScore.toFixed(2)), id: best.id };
  }
  return null;
}

/** @returns {number} how many entries were removed */
export function forgetPair(query) {
  const s = loadStore();
  const norm = normalize(query);
  const before = s.entries.length;
  s.entries = s.entries.filter((e) => e.norm !== norm);
  saveStore();
  return before - s.entries.length;
}

export function listLearned(limit = 15) {
  return loadStore().entries.slice(-limit);
}

export function aiStats() {
  const s = loadStore();
  return { count: s.entries.length, autoReply: s.autoReply, file: LEARN_FILE };
}

export function setAutoReply(on) {
  const s = loadStore();
  s.autoReply = !!on;
  saveStore();
  return s.autoReply;
}

/** Full store as a JSON string - used by /aibackup. */
export function exportLearned() {
  loadStore();
  return JSON.stringify(store, null, 2);
}

/**
 * Replace the whole store from a learned.json backup.
 * @returns {number} how many entries were imported
 */
export function importLearned(json) {
  const parsed = JSON.parse(json);
  const entries = Array.isArray(parsed) ? parsed : parsed.entries;
  if (!Array.isArray(entries)) throw new Error("not a valid learned.json backup");
  loadStore();
  store.entries = entries
    .filter((e) => e && e.q && e.a)
    .map((e) => ({
      id: e.id || Date.now() + Math.floor(Math.random() * 1000),
      q: String(e.q),
      norm: normalize(e.q),
      a: String(e.a),
      keywords: tokens(e.q),
      count: Number(e.count) || 1,
      source: e.source || "import",
      createdAt: e.createdAt || new Date().toISOString(),
    }));
  store.autoReply = parsed.autoReply !== false;
  saveStore();
  return store.entries.length;
}
