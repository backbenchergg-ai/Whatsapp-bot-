import fs from "node:fs";
import path from "node:path";
import { aiStats, listLearned, setAutoReply, forgetPair } from "./ai.js";

const DB_FILE = path.resolve("./data.json");
const html = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WhatsApp Bot · Manage</title>
<style>
:root{color-scheme:dark;--bg:#090f1b;--panel:#111c2d;--line:#23334b;--muted:#9aabc2;--text:#eef5ff;--green:#20c997;--blue:#6ea8fe}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 10% 0,#18304a 0,transparent 35%),var(--bg);color:var(--text);font:15px Inter,system-ui,Arial}
header{padding:24px max(18px,calc((100% - 1180px)/2));border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:16px}h1{font-size:22px;margin:0}header p{margin:5px 0 0;color:var(--muted)}main{max-width:1180px;margin:24px auto;padding:0 18px}.top{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px}.stat,.card{background:linear-gradient(145deg,#142238,#0f1929);border:1px solid var(--line);border-radius:16px;padding:18px}.stat{flex:1;min-width:145px}.stat small{color:var(--muted)}.stat strong{display:block;font-size:25px;margin-top:7px}.tabs{display:flex;gap:8px;overflow:auto;margin:18px 0}.tab,button{border:1px solid var(--line);background:#18263b;color:var(--text);padding:10px 14px;border-radius:10px;cursor:pointer}.tab.active,button.primary{background:var(--green);color:#061711;border-color:var(--green);font-weight:700}.tabpane{display:none}.tabpane.active{display:block}.card{margin-bottom:16px}.card h2{font-size:18px;margin:0 0 14px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}input{width:100%;padding:11px;background:#0b1422;border:1px solid var(--line);border-radius:9px;color:var(--text);margin:5px 0 12px}label{font-size:13px;color:var(--muted)}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row>*{flex:1}.muted{color:var(--muted)}table{width:100%;border-collapse:collapse;min-width:620px}th,td{text-align:left;padding:12px 10px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-size:12px;text-transform:uppercase} .tablewrap{overflow:auto}.pill{display:inline-block;padding:4px 8px;border-radius:20px;background:#193b34;color:#73e6bd;font-size:12px}.danger{background:#4a202b;color:#ffb7c3}.small{padding:6px 9px;font-size:12px}.hidden{display:none}.notice{padding:12px;border:1px solid #7b6130;background:#302713;color:#ffe0a0;border-radius:10px;margin-bottom:16px}@media(max-width:600px){header{align-items:flex-start;flex-direction:column}.stat strong{font-size:21px}}
</style></head><body>
<header><div><h1>◉ WhatsApp Bot Manager</h1><p>Business control centre · Admin access</p></div><div class="row" style="max-width:330px"><button id="refresh">↻ Refresh</button><button id="logout">Lock</button></div></header>
<main><div id="notice" class="notice hidden"></div><section class="top">
<div class="stat"><small>Total products</small><strong id="sProducts">—</strong></div><div class="stat"><small>Total orders</small><strong id="sOrders">—</strong></div><div class="stat"><small>Pending orders</small><strong id="sPending">—</strong></div><div class="stat"><small>Completed revenue</small><strong id="sRevenue">—</strong></div><div class="stat"><small>AI learned replies</small><strong id="sLearned">—</strong></div>
</section><nav class="tabs"><button class="tab active" data-tab="overview">Overview</button><button class="tab" data-tab="products">Products</button><button class="tab" data-tab="orders">Orders</button><button class="tab" data-tab="ai">AI Learning</button></nav>
<section id="overview" class="tabpane active"><div class="grid"><div class="card"><h2>Bot service</h2><p class="muted">The bot runs separately from this management panel. Use the service URL root and /qr for WhatsApp login.</p><a href="/" style="color:var(--blue)">Open bot status page ↗</a></div><div class="card"><h2>AI Auto Reply</h2><p id="aiState" class="muted">Loading…</p><button id="toggleAI" class="primary">Toggle AI replies</button></div></div></section>
<section id="products" class="tabpane"><div class="card"><h2>Add / Update product</h2><form id="productForm" class="grid"><div><label>Product name</label><input id="pName" required maxlength="100"></div><div><label>Price</label><input id="pPrice" type="number" min="0" step=".01" required></div><div><label>Stock</label><input id="pStock" type="number" min="0" step="1" required></div><div style="align-self:end"><button class="primary" type="submit">Save product</button></div></form></div><div class="card"><h2>Product inventory</h2><div class="tablewrap"><table><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Action</th></tr></thead><tbody id="productsRows"></tbody></table></div></div></section>
<section id="orders" class="tabpane"><div class="card"><h2>Customer orders</h2><div class="tablewrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Item</th><th>Total</th><th>Status</th><th>Action</th></tr></thead><tbody id="ordersRows"></tbody></table></div></div></section>
<section id="ai" class="tabpane"><div class="card"><h2>Learned question & answer pairs</h2><p class="muted">Remove outdated or incorrect answers. The bot continues learning from owner replies.</p><div id="learnedRows"></div></div></section>
<p class="muted">Secure admin panel · Keep your token private. Never share WhatsApp session files.</p></main>
<script>
const $=id=>document.getElementById(id);let data=null,token=sessionStorage.getItem("wa-admin-token")||"";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>"₹"+Number(n||0).toLocaleString("en-IN");
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{"Content-Type":"application/json","Authorization":"Bearer "+token,...opts.headers}});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||"Request failed");return j}
function say(m){$("notice").textContent=m;$("notice").classList.remove("hidden");setTimeout(()=>$("notice").classList.add("hidden"),4500)}
async function load(){if(!token){token=prompt("Enter ADMIN_PANEL_TOKEN to unlock Manage dashboard:")||"";if(!token)return;sessionStorage.setItem("wa-admin-token",token)}
try{data=await api("/api/manage/data");render()}catch(e){sessionStorage.removeItem("wa-admin-token");token="";say(e.message)}}
function render(){const d=data,completed=d.orders.filter(o=>o.status==="completed");$("sProducts").textContent=d.products.length;$("sOrders").textContent=d.orders.length;$("sPending").textContent=d.orders.filter(o=>o.status==="pending").length;$("sRevenue").textContent=money(completed.reduce((s,o)=>s+Number(o.total||0),0));$("sLearned").textContent=d.ai.count;$("aiState").textContent="AI auto-reply is "+(d.ai.autoReply?"ON":"OFF");$("toggleAI").textContent=d.ai.autoReply?"Turn AI replies OFF":"Turn AI replies ON";
$("productsRows").innerHTML=d.products.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+money(p.price)+'</td><td>'+esc(p.stock)+'</td><td><button class="small" data-edit="'+esc(p.id)+'">Edit</button> <button class="small danger" data-delete="'+esc(p.id)+'">Delete</button></td></tr>').join("")||'<tr><td colspan="4">No products yet.</td></tr>';
$("ordersRows").innerHTML=[...d.orders].reverse().map(o=>'<tr><td>#'+esc(o.no)+'</td><td>'+esc(o.customerName||o.customer)+'</td><td>'+esc(o.item)+' × '+esc(o.qty)+'</td><td>'+money(o.total)+'</td><td><span class="pill '+(o.status==="cancelled"?"danger":"")+'">'+esc(o.status)+'</span></td><td>'+(o.status==="pending"?'<button class="small primary" data-done="'+esc(o.no)+'">Complete</button> <button class="small danger" data-cancel="'+esc(o.no)+'">Cancel</button>':'—')+'</td></tr>').join("")||'<tr><td colspan="6">No orders yet.</td></tr>';
$("learnedRows").innerHTML=d.learned.map(e=>'<div class="card"><b>Q:</b> '+esc(e.q)+'<p><b>A:</b> '+esc(e.a)+'</p><button class="small danger" data-forget="'+esc(e.q)+'">Remove reply</button></div>').join("")||'<p class="muted">No learned replies yet.</p>'}
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab,.tabpane").forEach(x=>x.classList.remove("active"));b.classList.add("active");$(b.dataset.tab).classList.add("active")});
$("refresh").onclick=load;$("logout").onclick=()=>{sessionStorage.removeItem("wa-admin-token");token="";location.reload()};
$("productForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/manage/product",{method:"POST",body:JSON.stringify({name:$("pName").value,price:Number($("pPrice").value),stock:Number($("pStock").value)})});e.target.reset();say("Product saved.");await load()}catch(x){say(x.message)}};
$("productsRows").onclick=async e=>{const id=e.target.dataset.edit,del=e.target.dataset.delete;if(id){const p=data.products.find(x=>String(x.id)===id);$("pName").value=p.name;$("pPrice").value=p.price;$("pStock").value=p.stock;document.querySelector('[data-tab="products"]').click();window.scrollTo(0,0)}if(del&&confirm("Delete this product?")){try{await api("/api/manage/product?id="+encodeURIComponent(del),{method:"DELETE"});await load()}catch(x){say(x.message)}}};
$("ordersRows").onclick=async e=>{const no=e.target.dataset.done||e.target.dataset.cancel;if(no){const status=e.target.dataset.done?"completed":"cancelled";if(status==="cancelled"&&!confirm("Cancel order #"+no+"?"))return;try{await api("/api/manage/order",{method:"POST",body:JSON.stringify({no:Number(no),status})});await load()}catch(x){say(x.message)}}};
$("learnedRows").onclick=async e=>{const q=e.target.dataset.forget;if(q&&confirm("Remove this learned reply?")){try{await api("/api/manage/learned",{method:"DELETE",body:JSON.stringify({question:q})});await load()}catch(x){say(x.message)}}};
$("toggleAI").onclick=async()=>{try{await api("/api/manage/ai",{method:"POST",body:JSON.stringify({enabled:!data.ai.autoReply})});await load()}catch(x){say(x.message)}};
load();
</script></body></html>`;

function readDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return { products: [], orders: [], orderSeq: 1 }; }
}
function writeDB(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
async function body(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 100000) throw new Error("Request too large"); }
  return raw ? JSON.parse(raw) : {};
}
export async function handleManageRequest(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/manage" || url.pathname === "/manage/") {
    send(res, 200, html, "text/html; charset=utf-8"); return true;
  }
  if (!url.pathname.startsWith("/api/manage/")) return false;
  const secret = process.env.ADMIN_PANEL_TOKEN;
  if (!secret) { send(res, 503, { error: "Set ADMIN_PANEL_TOKEN in your hosting environment first." }); return true; }
  if (req.headers.authorization !== `Bearer ${secret}`) { send(res, 401, { error: "Invalid admin token." }); return true; }
  try {
    if (req.method === "GET" && url.pathname === "/api/manage/data") {
      const db = readDB(), ai = aiStats();
      send(res, 200, { products: db.products, orders: db.orders, ai, learned: listLearned(500) }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/product") {
      const b = await body(req), name = String(b.name || "").trim(), price = Number(b.price), stock = Number(b.stock);
      if (!name || !Number.isFinite(price) || price < 0 || !Number.isInteger(stock) || stock < 0) { send(res, 400, { error: "Enter a valid name, price and whole-number stock." }); return true; }
      const db = readDB(), existing = db.products.find(p => p.name.toLowerCase() === name.toLowerCase());
      if (existing) { existing.name = name; existing.price = price; existing.stock = stock; }
      else db.products.push({ id: Date.now(), name, price, stock });
      writeDB(db); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "DELETE" && url.pathname === "/api/manage/product") {
      const id = Number(url.searchParams.get("id")), db = readDB(), before = db.products.length;
      db.products = db.products.filter(p => Number(p.id) !== id);
      if (before === db.products.length) { send(res, 404, { error: "Product not found." }); return true; }
      writeDB(db); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/order") {
      const b = await body(req), db = readDB(), order = db.orders.find(o => o.no === Number(b.no));
      if (!order) { send(res, 404, { error: "Order not found." }); return true; }
      if (!["completed", "cancelled"].includes(b.status)) { send(res, 400, { error: "Invalid order status." }); return true; }
      if (b.status === "cancelled" && order.status === "pending") {
        const product = db.products.find(p => p.name === order.item); if (product) product.stock += order.qty;
      } else if (b.status === "cancelled" && order.status !== "cancelled") {
        send(res, 409, { error: "Only pending orders can be cancelled." }); return true;
      }
      order.status = b.status; writeDB(db); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "POST" && url.pathname === "/api/manage/ai") {
      const b = await body(req); setAutoReply(!!b.enabled); send(res, 200, { ok: true }); return true;
    }
    if (req.method === "DELETE" && url.pathname === "/api/manage/learned") {
      const b = await body(req); if (!b.question) { send(res, 400, { error: "Question is required." }); return true; }
      forgetPair(String(b.question)); send(res, 200, { ok: true }); return true;
    }
    send(res, 404, { error: "Not found." }); return true;
  } catch (err) {
    send(res, 400, { error: err.message || "Invalid request." }); return true;
  }
}
