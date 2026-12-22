// End-to-end tests for the customer website API.
// Uses a throwaway in-memory MongoDB, never the real database.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { MongoMemoryServer } = require("mongodb-memory-server");

let mongo, server, base, mongoose, FootwearModel, InvoiceModel, catalog;
const ADMIN = "owner@example.com";
const codes = []; // OTP codes captured by the fake mailbox

const DAY = 24 * 60 * 60 * 1000;
const pairs = (spec) =>
  Object.entries(spec).flatMap(([size, [home, shop]]) => [
    { size, available_at: "HOME", quantity: home },
    { size, available_at: "SHOP", quantity: shop },
  ]);

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

/** Fakes UploadThing's delete API for one test; `deleted` collects the file keys. */
function fakeUploadThing(t) {
  const realFetch = global.fetch;
  const deleted = [];
  global.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.uploadthing.com/")) return realFetch(url, options);
    deleted.push(...JSON.parse(options.body).fileKeys);
    return Response.json({ success: true });
  };
  t.after(() => { global.fetch = realFetch; });
  return deleted;
}

function lastCode(email, purpose) {
  const hit = [...codes].reverse().find((c) => c.email === email && c.purpose === purpose);
  assert.ok(hit, `no ${purpose} code sent to ${email}`);
  return hit.code;
}

before(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri();
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.ADMIN_EMAILS = ADMIN;
  // Fake values set BEFORE the app loads, so the real .env is never used:
  // tests must not send real emails or use real keys.
  process.env.GMAIL_USER = "test-sender@example.com";
  process.env.GMAIL_APP_PASSWORD = "not-a-real-password";
  process.env.UPLOADTHING_SECRET = "sk_test_not_real";
  process.env.WHATSAPP_NUMBER = "919213517228";
  process.env.ADMIN_AUTH_ENFORCED = "false";
  process.env.FIREBASE_SERVICE_ACCOUNT = "";

  // Fake mailbox: capture codes instead of sending email.
  require("../utils/mailer").useTransportForTests({
    async sendMail(msg) {
      codes.push({ purpose: msg.headers["X-ND-Purpose"], email: msg.to, code: msg.subject.split(" ")[0] });
      return { accepted: [msg.to] };
    },
  });

  const app = require("../app");
  mongoose = require("../db/connect");
  FootwearModel = require("../db/models/footwear");
  InvoiceModel = require("../db/models/invoice");
  catalog = require("../db/services/website_catalog");
  await mongoose.connection.asPromise();

  const now = Date.now();
  const secret = { cost_price: 444, vendor: "SECRET-VENDOR", description: "internal note", label: ["internal-label"] };
  await FootwearModel.create([
    // Group "Comfort 7712": black in two size ranges + navy, plus a hidden red one.
    { ...secret, footwear_id: "black_lo", brand: "Comfort", article: "7712", category: "Men Casual", color: "black",
      mrp: 1299, selling_price: 850, website_price: 799, group_key: "Comfort 7712", show_on_website: true,
      website_first_shown_at: new Date(now - 5 * DAY), tags: ["Super soft"],
      website_media: [{ type: "image", url: "https://utfs.io/f/black1.jpg" }],
      pairs_in_stock: pairs({ 6: [1, 0], 7: [0, 2], 8: [1, 1], 9: [0, 0] }) },
    { ...secret, footwear_id: "black_hi", brand: "Comfort", article: "7712 10X11", category: "Men Casual", color: "Black",
      mrp: 1399, selling_price: 950, website_price: 899, group_key: "comfort 7712", show_on_website: true,
      website_first_shown_at: new Date(now - 5 * DAY),
      // black2 is a copy of a normal photo (old "copy current photos"): not a podium photo.
      website_media: [{ type: "image", url: "https://utfs.io/f/black1.jpg" }, { type: "image", url: "https://utfs.io/f/black2.jpg" }],
      newImages: ["https://utfs.io/f/black2.jpg", "https://utfs.io/f/black3.jpg"],
      pairs_in_stock: pairs({ 10: [1, 0], 11: [0, 1] }) },
    { ...secret, footwear_id: "navy", brand: "Comfort", article: "7712", category: "Men Casual", color: "Navy",
      mrp: 1299, selling_price: 850, group_key: "Comfort 7712", show_on_website: true,
      newImages: ["https://utfs.io/f/navy1.jpg"],
      website_first_shown_at: new Date(now - 2 * DAY),
      pairs_in_stock: pairs({ 6: [0, 1], 7: [0, 0] }) },
    { ...secret, footwear_id: "red_hidden", brand: "Comfort", article: "7712", category: "Men Casual", color: "Red",
      mrp: 1299, selling_price: 850, group_key: "Comfort 7712", show_on_website: false,
      pairs_in_stock: pairs({ 6: [5, 5] }) },
    // Same group, switched on, but no stock: this colour must be hidden.
    { ...secret, footwear_id: "white_empty", brand: "Comfort", article: "7712", category: "Men Casual", color: "White",
      mrp: 1299, selling_price: 850, group_key: "Comfort 7712", show_on_website: true,
      pairs_in_stock: pairs({ 8: [0, 0] }) },
    // Ungrouped, in stock (size 1 only).
    { ...secret, footwear_id: "kids_flex", brand: "Flex", article: "2210", category: "Kids Sports", color: "Blue",
      mrp: 999, selling_price: 649, show_on_website: true, website_first_shown_at: new Date(now - 60 * DAY),
      pairs_in_stock: pairs({ 1: [1, 0], 2: [0, 0] }) },
    // Ungrouped, switched on, nothing in stock: the whole article must be hidden.
    { ...secret, footwear_id: "gone", brand: "Gone", article: "1", category: "Ladies", color: "Red",
      mrp: 999, selling_price: 649, show_on_website: true, pairs_in_stock: pairs({ 5: [0, 0] }) },
  ]);
  await InvoiceModel.create([
    { product_id: "kids_flex", invoice_date: new Date(now - 3 * DAY), invoice_status: "COMPLETED" },
    { product_id: "kids_flex", invoice_date: new Date(now - 3 * DAY), invoice_status: "COMPLETED" },
    { product_id: "black_lo", invoice_date: new Date(now - 2 * DAY), invoice_status: "RETURNED" },
    { product_id: "navy", invoice_date: new Date(now - 90 * DAY), invoice_status: "COMPLETED" },
  ]);

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (mongoose) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test("product list shows one card per in-stock colour and hides internal fields", async () => {
  const { status, json, text } = await call("GET", "/public/products");
  assert.equal(status, 200);
  for (const secret of ["cost_price", "SECRET-VENDOR", "444", "internal note", "internal-label", "red_hidden", "quantity"]) {
    assert.ok(!text.includes(secret), `response leaked ${secret}`);
  }
  // Comfort 7712 has two in-stock colours, so two cards (White has no stock); newest first.
  // "Gone" has no stock at all, so it is not listed.
  assert.equal(json.total, 3);
  const [navy, black, flex] = json.items;
  assert.equal(navy.id, "comfort-7712--navy");
  assert.equal(navy.group_id, "comfort-7712");
  assert.equal(navy.slug, "comfort-7712-navy", "readable link name");
  assert.equal(navy.price_min, 850);
  assert.deepEqual(navy.colors.map((c) => c.color), ["Navy", "Black"], "own colour first, then the others");
  assert.equal(black.id, "comfort-7712--black");
  assert.equal(black.name, "COMFORT 7712", "brand + article without the size range");
  assert.equal(black.in_stock, true);
  assert.equal(black.price_min, 799);
  assert.equal(black.price_max, 899, "both size ranges of black are one card");
  assert.deepEqual(black.colors.map((c) => c.color), ["Black", "Navy"]);
  assert.equal(black.colors[0].image, "https://utfs.io/f/black1.jpg");
  assert.deepEqual(black.colors[0].podium, { svg: null, color: null, offset: 0 }, "website photo on the built-in podium");
  assert.equal(navy.colors[0].image, "https://utfs.io/f/navy1.jpg", "no website photo: normal photo");
  assert.equal(navy.colors[0].podium, false);
  assert.ok(black.tags.includes("Super soft"));
  assert.equal(flex.id, "kids-flex--blue");
  assert.equal(flex.in_stock, true);
  assert.ok(!json.items.some((c) => c.id.includes("white") || c.id.startsWith("gone")), "out of stock is hidden");
  assert.deepEqual(navy.colors.map((c) => c.color), ["Navy", "Black"], "sold-out colour not offered");
  assert.equal((await call("GET", "/public/products/gone")).status, 404);
});

test("product detail merges size ranges of the same colour and lists all colours", async () => {
  const { status, json } = await call("GET", "/public/products/comfort-7712--navy");
  assert.equal(status, 200);
  assert.equal(json.product.selected_color, "comfort-7712--navy");
  assert.deepEqual(json.product.colors.map((c) => c.id), ["comfort-7712--black", "comfort-7712--navy"]);
  // The readable link name opens the same colour.
  assert.equal((await call("GET", "/public/products/comfort-7712-navy")).json.product.selected_color, "comfort-7712--navy");
  // A plain group id still works and opens the first colour.
  assert.equal((await call("GET", "/public/products/comfort-7712")).json.product.selected_color, "comfort-7712--black");
  assert.ok(!JSON.stringify(json).includes("_first_shown"), "internal fields stripped");
  const black = json.product.colors.find((c) => c.color === "Black");
  assert.deepEqual(black.sizes.map((s) => s.size), ["6", "7", "8", "9", "10", "11"]);
  assert.deepEqual(black.sizes.map((s) => s.in_stock), [true, true, true, false, true, true]);
  assert.equal(black.sizes.find((s) => s.size === "8").price, 799);
  assert.equal(black.sizes.find((s) => s.size === "10").price, 899);
  assert.equal(black.sizes.find((s) => s.size === "10").mrp, 1399);
  // Lowest price (799) is paired with the MRP of its own size range (1299), not the highest MRP.
  assert.equal(black.price_min, 799);
  assert.equal(black.price_min_mrp, 1299);
  assert.deepEqual([black.mrp_min, black.mrp_max], [1299, 1399]);
  // Website photos first, then normal photos; copies appear once, as normal photos.
  assert.deepEqual(black.media.map((m) => m.url), ["https://utfs.io/f/black1.jpg", "https://utfs.io/f/black2.jpg", "https://utfs.io/f/black3.jpg"]);
  assert.deepEqual(black.media.map((m) => Boolean(m.podium)), [true, false, false]);
  const navy = json.product.colors.find((c) => c.color === "Navy");
  assert.equal(navy.sizes[0].price, 850, "falls back to selling price");
  assert.ok(!json.product.colors.some((c) => c.color === "Red"), "hidden product must not appear");
  assert.equal((await call("GET", "/public/products/red_hidden")).status, 404);
});

test("automatic tags: top selling ignores returns and old sales", async () => {
  const { json } = await call("GET", "/public/products");
  const comfort = json.items.find((g) => g.group_id === "comfort-7712");
  const flex = json.items.find((g) => g.group_id === "kids-flex");
  assert.ok(flex.tags.includes("Top selling"));
  assert.ok(!comfort.tags.includes("Top selling"));
  // Only 2 groups exist, so both are inside the "at least 10" new-arrival queue.
  assert.ok(comfort.tags.includes("New arrival") && flex.tags.includes("New arrival"));
});

test("filters and search", async () => {
  const f = (await call("GET", "/public/filters")).json;
  assert.deepEqual(f.categories, ["Kids Sports", "Men Casual"]);
  assert.deepEqual(f.sizes, ["1", "6", "7", "8", "10", "11"]);
  assert.equal((await call("GET", "/public/products?size=9")).json.total, 0);
  assert.equal((await call("GET", "/public/products?size=10")).json.total, 1);
  assert.equal((await call("GET", "/public/products?q=navy")).json.total, 1);
  assert.equal((await call("GET", "/public/products?tag=super%20soft")).json.total, 2, "tags apply to every colour of the article");
  assert.equal((await call("GET", "/public/products?category=kids%20sports")).json.items[0].id, "kids-flex--blue");
});

test("search puts products with a website photo first, unless sorted by price", () => {
  const now = Date.now();
  const make = (i, daysAgo, price, website) => ({
    footwear_id: `s${i}`, brand: "B", article: `GOLA ${i}`, color: "black", selling_price: price,
    show_on_website: true, website_first_shown_at: new Date(now - daysAgo * DAY), createdAt: new Date(now - daysAgo * DAY),
    pairs_in_stock: [{ size: "7", available_at: "HOME", quantity: 1 }],
    website_media: website ? [{ type: "image", url: `https://utfs.io/f/web-${i}.png` }] : [],
  });
  // s1 is the newest but has no website photo; s2 is older with one.
  const cards = catalog.colourCards(catalog.buildCatalog([make(1, 1, 300, false), make(2, 5, 500, true)], {}, now));
  const order = (q) => catalog.queryCatalog(cards, q).items.map((c) => c.article);
  assert.deepEqual(order({ q: "gola" }), ["GOLA 2", "GOLA 1"]);
  assert.deepEqual(order({ q: "gola", sort: "price_asc" }), ["GOLA 1", "GOLA 2"]);
  assert.deepEqual(order({}), ["GOLA 1", "GOLA 2"], "without a search, the normal order stays");
});

test("a website photo with podium: false is shown first, but without a podium", async () => {
  const { cleanMedia } = require("../utils/website_fields");
  assert.deepEqual(cleanMedia([
    { type: "image", url: "https://utfs.io/f/a.png", podium: false },
    { type: "image", url: "https://utfs.io/f/b.png", podium: true },
  ]), [{ type: "image", url: "https://utfs.io/f/a.png", podium: false }, { type: "image", url: "https://utfs.io/f/b.png" }]);

  // Saved through the database model, so the schema keeps the choice too.
  const ids = { footwear_id: { $in: ["black_lo", "black_hi"] } };
  const load = async () => {
    catalog.clearCatalogCache();
    const detail = (await call("GET", "/public/products/comfort-7712--black")).json.product.colors.find((c) => c.color === "Black");
    const card = (await call("GET", "/public/products?q=comfort")).json.items.find((c) => c.id === "comfort-7712--black");
    return { detail, card };
  };
  await FootwearModel.updateMany(ids, { $set: { "website_media.0.podium": false } });
  const { detail, card } = await load();
  assert.equal(detail.media[0].url, "https://utfs.io/f/black1.jpg", "still the main photo");
  assert.ok(detail.media.every((m) => !m.podium));
  assert.equal(card.colors[0].podium, false);
  assert.ok(!("_website_photo" in detail), "internal field stripped");

  await FootwearModel.updateMany(ids, { $unset: { "website_media.0.podium": "" } });
  assert.ok((await load()).detail.media[0].podium, "no choice saved: on a podium, as before");

  // It still counts as a website photo in the search order.
  const now = Date.now();
  const make = (i, daysAgo, media) => ({
    footwear_id: `p${i}`, brand: "B", article: `GOLA ${i}`, color: "black", selling_price: 300,
    show_on_website: true, website_first_shown_at: new Date(now - daysAgo * DAY), createdAt: new Date(now - daysAgo * DAY),
    pairs_in_stock: [{ size: "7", available_at: "HOME", quantity: 1 }], website_media: media,
  });
  const cards = catalog.colourCards(catalog.buildCatalog(
    [make(1, 1, []), make(2, 5, [{ type: "image", url: "https://utfs.io/f/w.png", podium: false }])], {}, now));
  assert.deepEqual(catalog.queryCatalog(cards, { q: "gola" }).items.map((c) => c.article), ["GOLA 2", "GOLA 1"]);
});

test("new arrival queue keeps at least 10 and includes everything from the last 30 days", () => {
  const now = Date.now();
  const make = (i, daysAgo) => ({
    footwear_id: `p${i}`, brand: "B", article: String(i), color: "black", selling_price: 100,
    show_on_website: true, website_first_shown_at: new Date(now - daysAgo * DAY), createdAt: new Date(now - daysAgo * DAY),
    pairs_in_stock: [{ size: "7", available_at: "HOME", quantity: 1 }],
  });
  // 25 groups, all older than 30 days: only the 10 newest keep the tag.
  let groups = catalog.buildCatalog(Array.from({ length: 25 }, (_, i) => make(i, 40 + i)), {}, now);
  let tagged = groups.filter((g) => g.is_new_arrival).map((g) => g.article).sort((a, b) => a - b);
  assert.deepEqual(tagged, ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  // 12 within 30 days: all 12 are new arrivals.
  groups = catalog.buildCatalog(Array.from({ length: 25 }, (_, i) => make(i, i < 12 ? 1 + i : 40 + i)), {}, now);
  assert.equal(groups.filter((g) => g.is_new_arrival).length, 12);
  // A new colour added to an old group makes the group new again.
  const products = Array.from({ length: 12 }, (_, i) => make(i, 40 + i));
  products.push({ ...make(11, 1), footwear_id: "p11-red", color: "red" });
  products.forEach((p) => { if (p.article === "11") p.group_key = "B 11"; });
  groups = catalog.buildCatalog(products, {}, now);
  assert.equal(groups.find((g) => g.id === "b-11").is_new_arrival, true);
});

test("size ranges of a colour are ordered S, M, L, then by first size", () => {
  const make = (id, desc, sizes) => ({
    footwear_id: id, brand: "Combit", article: "SS-1", group_key: "COMBIT SS-1", color: "black",
    selling_price: 100, show_on_website: true, size_description: desc,
    pairs_in_stock: sizes.map((size) => ({ size, available_at: "HOME", quantity: 1 })),
  });
  const [group] = catalog.buildCatalog([
    make("adult", "L", ["7", "8"]),
    make("youth", "M", ["1", "2"]),
    make("kids", "S", ["11", "12", "13"]),
    make("baby", "S", ["6"]),
  ]);
  assert.deepEqual(group.colors[0].sizes.map((s) => s.size), ["6", "11", "12", "13", "1", "2", "7", "8"]);
});

test("names show brand + article without the size range, never the group key", () => {
  const make = (id, article, color, updatedAt) => ({
    footwear_id: id, brand: "Yashita", article, group_key: "FANCY BELLY FLAT", color, selling_price: 100,
    show_on_website: true, updatedAt: new Date(updatedAt),
    pairs_in_stock: [{ size: "8", available_at: "HOME", quantity: 1 }],
  });
  const [group] = catalog.buildCatalog([
    make("a", "FANCY BELLY - 09 7X10 (M)", "pink", 1000),
    make("b", "FANCY BELLY - 07 11X5", "white", 2000),
  ]);
  assert.deepEqual(group.colors.map((c) => c.name), ["YASHITA FANCY BELLY-09", "YASHITA FANCY BELLY-07"]);
  assert.equal(group.name, "YASHITA FANCY BELLY-07", "group: the most recently edited product");
  assert.equal(group.group_name, "FANCY BELLY FLAT", "the owner's group name, for the product page");
  const found = (q) => catalog.queryCatalog(catalog.colourCards([group]), { q }).total;
  assert.equal(found("belly flat"), 2, "search finds cards by the group name too");
  const name = (brand, article) => catalog.buildCatalog([{ ...make("x", article, "red", 0), brand }])[0].name;
  assert.equal(name("KATS", "BIG BOSS-31 11X1"), "KATS BIG BOSS-31");
  assert.equal(name("AMARON", "GOLA 11X13 L"), "AMARON GOLA");
  assert.equal(name("X", "11X13-1X1"), "X 11X13-1X1", "an article that is only a size is kept");
});

test("guest order uses database prices and builds a WhatsApp link", async () => {
  const body = {
    name: "Ravi Kumar", phone: "+91 98765 43210",
    address: { line1: "12 Main Road", city: "Gurugram", pincode: "122001" },
    items: [{ sku: "black_lo", size: "8", quantity: 2, price: 1 }, { sku: "black_hi", size: "10", quantity: 1 }],
  };
  const { status, json } = await call("POST", "/public/orders", body);
  assert.equal(status, 201, JSON.stringify(json));
  assert.match(json.order.order_no, /^ND\d{6}-001$/);
  assert.equal(json.order.total, 799 * 2 + 899);
  assert.equal(json.order.customer.phone, "9876543210");
  assert.ok(json.whatsapp_url.startsWith("https://wa.me/919213517228?text="));
  assert.ok(decodeURIComponent(json.whatsapp_url).includes("COMFORT 7712 | Black | Size 8 | Qty 2"));
  assert.ok(!JSON.stringify(json).includes("444"));

  const second = await call("POST", "/public/orders", body);
  assert.match(second.json.order.order_no, /-002$/);
});

test("order validation", async () => {
  const ok = { name: "Ravi", phone: "9876543210", address: { line1: "12 Main Road", city: "Gurugram", pincode: "122001" } };
  assert.equal((await call("POST", "/public/orders", { ...ok, items: [{ sku: "black_lo", size: "9", quantity: 1 }] })).status, 409, "out of stock size");
  assert.equal((await call("POST", "/public/orders", { ...ok, items: [{ sku: "red_hidden", size: "6", quantity: 1 }] })).status, 409, "hidden product");
  assert.equal((await call("POST", "/public/orders", { ...ok, phone: "12345", items: [{ sku: "black_lo", size: "8" }] })).status, 400);
  assert.equal((await call("POST", "/public/orders", { ...ok, address: { line1: "x", city: "y", pincode: "12" }, items: [{ sku: "black_lo", size: "8" }] })).status, 400);
  assert.equal((await call("POST", "/public/orders", { ...ok, items: [] })).status, 400);
  assert.equal((await call("POST", "/public/orders", { ...ok, website: "spam", items: [{ sku: "black_lo", size: "8" }] })).status, 400);
});

let customerToken, adminToken;

test("customer signup with email OTP, login, profile and order history", async () => {
  const email = "customer@example.com";
  assert.equal((await call("POST", "/auth/signup", { email, password: "short" })).status, 400);
  assert.equal((await call("POST", "/auth/signup", { email, password: "goodpassword", name: "Asha" })).status, 201);
  assert.equal((await call("POST", "/auth/login", { email, password: "goodpassword" })).status, 403, "unverified");
  assert.equal((await call("POST", "/auth/verify-email", { email, code: "000000" })).status, 400);
  const verified = await call("POST", "/auth/verify-email", { email, code: lastCode(email, "VERIFY_EMAIL") });
  assert.equal(verified.status, 200);
  assert.equal(verified.json.user.is_admin, false);

  assert.equal((await call("POST", "/auth/login", { email, password: "wrongpassword" })).status, 401);
  const login = await call("POST", "/auth/login", { email, password: "goodpassword" });
  assert.equal(login.status, 200);
  customerToken = login.json.token;

  const order = await call("POST", "/public/orders", {
    name: "Asha", phone: "9123456780", address: { line1: "5 Park Lane", city: "Gurugram", pincode: "122002" },
    items: [{ sku: "navy", size: "6", quantity: 1 }],
  }, customerToken);
  assert.equal(order.status, 201);
  const me = await call("GET", "/auth/me", null, customerToken);
  assert.equal(me.json.user.phone, "9123456780", "saved from first order");
  const mine = await call("GET", "/auth/my-orders", null, customerToken);
  assert.equal(mine.json.orders.length, 1);
  assert.equal(mine.json.orders[0].items[0].color, "Navy");

  assert.equal((await call("GET", "/admin/orders", null, customerToken)).status, 401, "customers are not admins");
});

test("password reset logs out old tokens", async () => {
  const email = "customer@example.com";
  await call("POST", "/auth/forgot-password", { email });
  const reset = await call("POST", "/auth/reset-password", { email, code: lastCode(email, "RESET_PASSWORD"), password: "newpassword1" });
  assert.equal(reset.status, 200);
  assert.equal((await call("GET", "/auth/me", null, customerToken)).status, 401);
  assert.equal((await call("POST", "/auth/login", { email, password: "newpassword1" })).status, 200);
});

test("log in or sign up with only an email code", async () => {
  const email = "newbie@example.com";
  assert.equal((await call("POST", "/auth/email-code", { email: "not-an-email" })).status, 400);
  assert.equal((await call("POST", "/auth/email-code", { email })).json.otp_sent, true);
  assert.equal((await call("POST", "/auth/email-code", { email })).status, 429, "one code a minute");
  assert.equal((await call("POST", "/auth/email-code/verify", { email, code: "000000" })).status, 400);
  const first = await call("POST", "/auth/email-code/verify", { email, code: lastCode(email, "EMAIL_LOGIN") });
  assert.equal(first.status, 200, "a new email gets an account");
  assert.equal(first.json.user.email, email);
  assert.equal((await call("GET", "/auth/me", null, first.json.token)).status, 200);
  assert.equal((await call("POST", "/auth/login", { email, password: "anything1" })).status, 401, "no password set");

  // Password customers can use a code too; admins must use password + code.
  assert.equal((await call("POST", "/auth/email-code", { email: "customer@example.com" })).json.otp_sent, true);
  const again = await call("POST", "/auth/email-code/verify", { email: "customer@example.com", code: lastCode("customer@example.com", "EMAIL_LOGIN") });
  assert.equal(again.status, 200);
  assert.equal((await call("POST", "/auth/email-code", { email: ADMIN })).json.password_required, true);
});

test("admin login needs a code every time; admin manages orders", async () => {
  await call("POST", "/auth/signup", { email: ADMIN, password: "adminpassword" });
  await call("POST", "/auth/verify-email", { email: ADMIN, code: lastCode(ADMIN, "VERIFY_EMAIL") });
  const step1 = await call("POST", "/auth/login", { email: ADMIN, password: "adminpassword" });
  assert.equal(step1.json.otp_required, true);
  assert.equal(step1.json.token, undefined);
  const step2 = await call("POST", "/auth/admin/verify-login", { email: ADMIN, code: lastCode(ADMIN, "ADMIN_LOGIN") });
  assert.equal(step2.status, 200);
  assert.equal(step2.json.user.is_admin, true);
  adminToken = step2.json.token;

  const list = await call("GET", "/admin/orders", null, adminToken);
  assert.equal(list.status, 200);
  assert.equal(list.json.by_status.NEW, 3);
  const no = list.json.orders[0].order_no;
  assert.equal((await call("POST", `/admin/orders/${no}/status`, { status: "SHIPPED" }, adminToken)).status, 400);
  const upd = await call("POST", `/admin/orders/${no}/status`, { status: "CONFIRMED", note: "Called customer" }, adminToken);
  assert.equal(upd.json.order.status, "CONFIRMED");
  assert.equal(upd.json.order.status_history.at(-1).by, ADMIN);
  assert.equal((await call("GET", "/admin/orders?status=CONFIRMED", null, adminToken)).json.total, 1);

  // Delivery charge: set after the call, can be changed or cleared; admins only.
  const delivery = (body, token = adminToken) => call("POST", `/admin/orders/${no}/delivery`, body, token);
  assert.equal(list.json.orders[0].delivery_charge, undefined, "not set when the order is placed");
  assert.equal((await delivery({ delivery_charge: 40 }, customerToken)).status, 401);
  for (const bad of [-5, 12.5, "abc", 999999]) assert.equal((await delivery({ delivery_charge: bad })).status, 400, String(bad));
  assert.equal((await call("POST", "/admin/orders/ND000000-999/delivery", { delivery_charge: 40 }, adminToken)).status, 404);
  assert.equal((await delivery({ delivery_charge: 40 })).json.order.delivery_charge, 40);
  assert.equal((await delivery({ delivery_charge: "0" })).json.order.delivery_charge, 0, "free delivery");
  assert.equal((await delivery({ delivery_charge: "" })).json.order.delivery_charge, undefined, "cleared");
  await delivery({ delivery_charge: 60 });
  const listed = (await call("GET", "/admin/orders?status=CONFIRMED", null, adminToken)).json.orders[0];
  assert.equal(listed.delivery_charge, 60);
});

test("home page posters: admin adds, edits, reorders and deletes; customers see active ones", async () => {
  const img = { image: "https://example.com/poster.jpg", width: 1080, height: 1350 };
  assert.equal((await call("GET", "/admin/posters")).status, 401);
  assert.equal((await call("POST", "/admin/posters", img, customerToken)).status, 401);
  assert.deepEqual((await call("GET", "/public/posters")).json.posters, []);

  const bad = async (body) => assert.equal((await call("POST", "/admin/posters", { ...img, ...body }, adminToken)).status, 400);
  await bad({ image: "javascript:alert(1)" });
  await bad({ width: 0 });
  await bad({ link_type: "website" });
  await bad({ link_type: "category", link_value: " " });

  const a = (await call("POST", "/admin/posters", { ...img, title: "Star 8", link_type: "search", link_value: "star 8" }, adminToken)).json.poster;
  const b = (await call("POST", "/admin/posters", { ...img, title: "Sale" }, adminToken)).json.poster;
  assert.equal(a.link_value, "star 8");
  assert.equal(b.link_type, "none");
  const titles = async () => (await call("GET", "/public/posters")).json.posters.map((p) => p.title);
  assert.deepEqual(await titles(), ["Sale", "Star 8"], "the latest poster is shown first");

  assert.equal((await call("POST", "/admin/posters/order", { ids: [a.id, b.id] }, adminToken)).status, 200);
  assert.deepEqual(await titles(), ["Star 8", "Sale"]);
  const c = (await call("POST", "/admin/posters", { ...img, title: "New" }, adminToken)).json.poster;
  assert.deepEqual(await titles(), ["New", "Star 8", "Sale"], "added after a reorder, still on top");
  assert.equal((await call("POST", `/admin/posters/${c.id}/delete`, {}, adminToken)).status, 200);

  const off = await call("POST", `/admin/posters/${b.id}`, { active: false }, adminToken);
  assert.equal(off.json.poster.title, "Sale", "other fields are kept");
  assert.deepEqual(await titles(), ["Star 8"]);
  assert.equal((await call("GET", "/admin/posters", null, adminToken)).json.posters.length, 2);

  // Phone image: optional, kept by other edits, removed when sent empty.
  assert.equal(a.phone_image, null);
  const phone = { phone_image: "https://example.com/phone.jpg", phone_width: 1080, phone_height: 1350 };
  const edit = async (body) => call("POST", `/admin/posters/${a.id}`, body, adminToken);
  assert.equal((await edit({ ...phone, phone_width: 0 })).status, 400);
  assert.equal((await edit({ ...phone, phone_image: "javascript:alert(1)" })).status, 400);
  assert.equal((await edit(phone)).json.poster.phone_height, 1350);
  await edit({ title: "Star 8" });
  const shown = (await call("GET", "/public/posters")).json.posters[0];
  assert.equal(shown.phone_image, phone.phone_image);
  assert.equal(shown.image, img.image);
  const removed = (await edit({ phone_image: "" })).json.poster;
  assert.deepEqual([removed.phone_image, removed.phone_width, removed.phone_height], [null, null, null]);

  assert.equal((await call("POST", `/admin/posters/${a.id}/delete`, {}, adminToken)).status, 200);
  assert.equal((await call("POST", `/admin/posters/${a.id}/delete`, {}, adminToken)).status, 404);
  assert.equal((await call("POST", "/admin/posters/not-an-id", { active: true }, adminToken)).status, 404);
  assert.deepEqual(await titles(), []);
});

test("website settings: podiums and colours, chosen per website photo", async () => {
  const path = "/admin/website-settings";
  assert.equal((await call("GET", path)).status, 401);
  assert.equal((await call("POST", path, {}, customerToken)).status, 401);
  assert.deepEqual((await call("GET", path, null, adminToken)).json.settings,
    { podiums: [], podium_colors: [], default_podium_id: null, default_color_id: null, category_photos: [] });

  const cyl = { id: "new1", name: "Cylinder", url: "https://example.com/cyl.svg", default_offset: 3 };
  const box = { id: "new2", name: "Box", url: "https://example.com/box.svg", default_offset: -2.26 };
  const cream = { id: "c1", name: "Cream", hex: "#F5EFE6" };
  const black = { id: "c2", name: "Matte black", hex: "#36383b" };
  const bad = async (body) => assert.equal((await call("POST", path, body, adminToken)).status, 400);
  await bad({ podiums: [{ ...cyl, name: " " }] });
  await bad({ podiums: [{ ...cyl, url: "http://utfs.io/f/cyl.svg" }] });
  await bad({ podiums: [{ ...cyl, url: "javascript:alert(1)" }] });
  await bad({ podium_colors: [{ ...cream, hex: "cream" }] });

  let r = await call("POST", path, { podiums: [cyl, box], podium_colors: [cream, black], default_podium_id: "new2", default_color_id: "c1" }, adminToken);
  assert.equal(r.status, 200);
  let s = r.json.settings;
  const [p1, p2] = s.podiums;
  assert.ok(/^[0-9a-f]{24}$/.test(p1.id), "temporary ids are replaced");
  assert.equal(p2.default_offset, -2.5, "height rounded to half a percent");
  assert.equal(s.podium_colors[0].hex, "#f5efe6");
  assert.equal(s.default_podium_id, p2.id);
  assert.equal(s.default_color_id, s.podium_colors[0].id);

  const blackPhoto = async () => {
    const { json } = await call("GET", "/public/products/comfort-7712--black");
    const colour = json.product.colors.find((c) => c.color === "Black");
    return colour.media[0].podium;
  };
  // No choice on the photo: the default podium, its height and the default colour.
  assert.deepEqual(await blackPhoto(), { svg: box.url, color: "#f5efe6", offset: -2.5 });

  // The photo's own choice wins.
  await FootwearModel.updateMany({ footwear_id: { $in: ["black_lo", "black_hi"] } },
    { $set: { "website_media.0.podium_id": p1.id, "website_media.0.color_id": "original", "website_media.0.offset": 7.5 } });
  catalog.clearCatalogCache();
  assert.deepEqual(await blackPhoto(), { svg: cyl.url, color: null, offset: 7.5 });
  const card = (await call("GET", "/public/products")).json.items.find((c) => c.id === "comfort-7712--black");
  assert.deepEqual(card.colors[0].podium, { svg: cyl.url, color: null, offset: 7.5 });

  // Saving again keeps the ids; a removed podium falls back to the default one.
  r = await call("POST", path, { ...s, podiums: [p2], podium_colors: s.podium_colors }, adminToken);
  s = r.json.settings;
  assert.deepEqual(s.podiums.map((p) => p.id), [p2.id]);
  assert.equal(s.default_podium_id, p2.id);
  assert.deepEqual(await blackPhoto(), { svg: box.url, color: null, offset: 7.5 });

  // Back to no settings for the other tests.
  await FootwearModel.updateMany({ footwear_id: { $in: ["black_lo", "black_hi"] } },
    { $unset: { "website_media.0.podium_id": "", "website_media.0.color_id": "", "website_media.0.offset": "" } });
  s = (await call("POST", path, {}, adminToken)).json.settings;
  assert.deepEqual(s, { podiums: [], podium_colors: [], default_podium_id: null, default_color_id: null, category_photos: [] });
  assert.deepEqual(await blackPhoto(), { svg: null, color: null, offset: 0 });
});

test("a category photo is the chosen product's website photo", async () => {
  const path = "/admin/website-settings";
  const save = async (body) => (await call("POST", path, body, adminToken)).json.settings;
  const shown = async () => (await call("GET", "/public/filters")).json.category_photos;
  assert.deepEqual(await shown(), {});

  // One row per category; the last one wins and incomplete rows are dropped.
  let s = await save({ category_photos: [
    { category: "Men Casual", footwear_id: "navy" },
    { category: "men casual", footwear_id: "black_hi" },
    { category: "Kids Sports", footwear_id: "" },
  ] });
  assert.equal(s.category_photos.length, 1);
  assert.equal(s.category_photos[0].photo.image, "https://utfs.io/f/black1.jpg");
  assert.deepEqual(await shown(), { "men casual": { image: "https://utfs.io/f/black1.jpg", thumb: null, podium: { svg: null, color: null, offset: 0 } } });

  // An older admin app that doesn't send the field keeps the choice.
  s = await save({});
  assert.equal(s.category_photos.length, 1);

  // A product that isn't on the website: the app is told, the website picks its own photo.
  s = await save({ category_photos: [{ category: "Men Casual", footwear_id: "red_hidden" }] });
  assert.equal(s.category_photos[0].photo, null);
  assert.deepEqual(await shown(), {});
  assert.deepEqual((await save({ category_photos: [] })).category_photos, []);
});

test("an order can have up to 3 pairs of one size, and other sizes on top", async () => {
  const { MAX_QUANTITY_PER_ITEM } = require("../utils/website_config");
  assert.equal(MAX_QUANTITY_PER_ITEM, 3);
  const body = { name: "Asha", phone: "9812345678", address: { line1: "1 Street", city: "Gurugram", pincode: "122001" } };
  const four = await call("POST", "/public/orders", { ...body, items: [{ sku: "black_lo", size: "8", quantity: 4 }] });
  assert.equal(four.status, 400);
  assert.match(four.json.message, /between 1 and 3/);
});

test("a new order sends a notification to the admins' phones", async (t) => {
  const PushDevice = require("../db/models/push_device");
  const { privateKey } = require("node:crypto").generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  // Fake Firebase: "uninstalled" is a phone without the app, "broken" fails.
  const realFetch = global.fetch;
  const sent = [];
  let loginFails = true;
  global.fetch = async (url, options) => {
    if (String(url).startsWith("https://oauth2.googleapis.com/")) {
      return loginFails ? new Response("no", { status: 401 }) : Response.json({ access_token: "fake", expires_in: 3600 });
    }
    if (!String(url).startsWith("https://fcm.googleapis.com/")) return realFetch(url, options);
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/test-project/messages:send");
    assert.equal(options.headers.Authorization, "Bearer fake");
    const { message } = JSON.parse(options.body);
    if (message.token === "uninstalled") return new Response('{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}', { status: 404 });
    if (message.token === "broken") return new Response("error", { status: 500 });
    sent.push(message);
    return Response.json({ name: "ok" });
  };
  t.after(async () => {
    global.fetch = realFetch;
    process.env.FIREBASE_SERVICE_ACCOUNT = "";
    await PushDevice.deleteMany({});
  });

  const order = async () => {
    const res = await realFetch(`${base}/public/orders`, {
      method: "POST",
      // Another connection, so these orders don't use up the other tests' hourly limit.
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.7" },
      body: JSON.stringify({
        name: "Meena", phone: "9812345678", address: { line1: "1 Street", city: "Gurugram", pincode: "122001" },
        items: [{ sku: "black_lo", size: "8", quantity: 2 }],
      }),
    });
    assert.equal(res.status, 201);
    return (await res.json()).order;
  };
  const tokens = async () => (await PushDevice.find().lean()).map((d) => d.token).sort();

  // Only admins can register a phone; registering again doesn't add it twice.
  assert.equal((await call("POST", "/admin/push-devices", { token: "phone" })).status, 401);
  assert.equal((await call("POST", "/admin/push-devices", { token: "phone" }, customerToken)).status, 401);
  assert.equal((await call("POST", "/admin/push-devices", { token: { $ne: 1 } }, adminToken)).status, 400);
  for (const token of ["phone", "phone", "uninstalled", "broken"]) {
    assert.equal((await call("POST", "/admin/push-devices", { token }, adminToken)).status, 200);
  }
  await PushDevice.create({ token: "former-admin", email: "former@example.com" });
  assert.deepEqual(await tokens(), ["broken", "former-admin", "phone", "uninstalled"]);

  // A missing or wrong key, or Firebase being down, never stops an order.
  await order();
  for (const bad of ["not json", "{}", JSON.stringify({ project_id: "p", client_email: "e", private_key: "bad" })]) {
    process.env.FIREBASE_SERVICE_ACCOUNT = bad;
    await order();
  }
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: "test-project", client_email: "x@test", private_key: privateKey });
  await order();
  assert.equal(sent.length, 0);

  loginFails = false;
  const placed = await order();
  assert.equal(sent.length, 1, "only the admin's working phone");
  assert.equal(sent[0].token, "phone");
  assert.equal(sent[0].notification.title, "New order from Meena");
  assert.equal(sent[0].notification.body, `2 pairs · ₹1,598 · ${placed.order_no}`);
  assert.equal(sent[0].android.notification.tag, placed.order_no);
  assert.deepEqual(await tokens(), ["broken", "former-admin", "phone"], "the uninstalled app is forgotten");

  await call("POST", "/admin/push-devices/delete", { token: "phone" }, adminToken);
  assert.ok(!(await tokens()).includes("phone"), "logged out");
});

test("deleting a poster deletes its images from UploadThing, unless they are used elsewhere", async () => {
  const realFetch = global.fetch;
  let deleted = [];
  let fail = false;
  global.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.uploadthing.com/")) return realFetch(url, options);
    assert.ok(String(url).endsWith("/v6/deleteFiles"));
    if (fail) return new Response("", { status: 500 });
    deleted.push(...JSON.parse(options.body).fileKeys);
    return Response.json({ success: true, deletedCount: 1 });
  };
  const add = async (image, phone) =>
    (await call("POST", "/admin/posters", {
      image, width: 2400, height: 800, title: "P",
      ...(phone ? { phone_image: phone, phone_width: 1080, phone_height: 1350 } : {}),
    }, adminToken)).json.poster.id;
  const remove = async (id) => {
    deleted = [];
    assert.equal((await call("POST", `/admin/posters/${id}/delete`, {}, adminToken)).status, 200);
    return deleted.sort();
  };
  const u = (key) => `https://utfs.io/f/${key}`;
  try {
    assert.deepEqual(await remove(await add(u("main-1.jpg"), u("phone-1.jpg"))), ["main-1.jpg", "phone-1.jpg"]);
    assert.deepEqual(await remove(await add(u("black1.jpg"))), [], "a product's photo is kept");
    assert.deepEqual(await remove(await add("https://example.com/f/x.jpg")), [], "other sites are ignored");

    const first = await add(u("shared.jpg"));
    const second = await add(u("shared.jpg"));
    assert.deepEqual(await remove(first), [], "another poster still uses it");
    assert.deepEqual(await remove(second), ["shared.jpg"]);

    // Changing or removing the phone image deletes the old one only.
    const id = await add(u("main-2.jpg"), u("old.jpg"));
    const edit = (body) => call("POST", `/admin/posters/${id}`, body, adminToken);
    deleted = [];
    await edit({ title: "New name", active: false });
    assert.deepEqual(deleted, []);
    await edit({ phone_image: u("new.jpg"), phone_width: 1080, phone_height: 1350 });
    assert.deepEqual(deleted, ["old.jpg"]);
    await edit({ phone_image: "" });
    assert.deepEqual(deleted, ["old.jpg", "new.jpg"]);

    // Changing the main image: needs a valid one, keeps the rest, deletes the old file.
    deleted = [];
    assert.equal((await edit({ image: "" })).status, 400);
    assert.equal((await edit({ image: u("main-3.jpg") })).status, 400, "the size is required");
    assert.deepEqual(deleted, []);
    const changed = (await edit({ image: u("main-3.jpg"), width: 3000, height: 1000 })).json.poster;
    assert.deepEqual([changed.image, changed.width, changed.height, changed.title], [u("main-3.jpg"), 3000, 1000, "New name"]);
    assert.deepEqual(deleted, ["main-2.jpg"]);

    fail = true;
    assert.deepEqual(await remove(id), [], "the poster is deleted even if UploadThing fails");
    assert.deepEqual((await call("GET", "/admin/posters", null, adminToken)).json.posters.filter((p) => p.id === id), []);
  } finally {
    global.fetch = realFetch;
  }
});

test("saving a product from the app handles website fields and the first-shown date", async (t) => {
  fakeUploadThing(t); // photos replaced below are deleted from storage
  const base = { footwear_id: "red_hidden", brand: "Comfort", article: "7712", pairs_in_stock: pairs({ 6: [5, 5] }) };
  // Switch on with tags, media and website price.
  let r = await call("POST", "/update_product", {
    ...base, show_on_website: true, website_price: "749", tags: [" Soft ", "soft", "New arrival"],
    website_media: ["https://utfs.io/f/red.jpg", "javascript:alert(1)", { type: "video", url: "https://utfs.io/f/red.mp4" }],
  });
  assert.equal(r.status, 200);
  let doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.website_price, 749);
  assert.deepEqual(doc.tags, ["Soft", "New arrival"]);
  assert.deepEqual(doc.website_media, [{ type: "image", url: "https://utfs.io/f/red.jpg" }, { type: "video", url: "https://utfs.io/f/red.mp4" }]);
  const firstShown = doc.website_first_shown_at;
  assert.ok(firstShown);

  // Off and on again: date stays the same.
  await call("POST", "/update_product", { ...base, show_on_website: false });
  await call("POST", "/update_product", { ...base, show_on_website: true });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.website_first_shown_at.getTime(), firstShown.getTime());

  // Changing the first photo is saved; an empty second slot is dropped.
  await call("POST", "/update_product", { ...base, newImages: ["https://utfs.io/f/old1.jpg", "https://utfs.io/f/old2.jpg"] });
  await call("POST", "/update_product", { ...base, newImages: ["https://utfs.io/f/new1.jpg", null] });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.deepEqual(doc.newImages, ["https://utfs.io/f/new1.jpg"]);

  // An older app version that doesn't send website fields leaves them alone.
  await call("POST", "/update_product", { ...base });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.show_on_website, true);
  assert.equal(doc.website_price, 749);
  assert.deepEqual(doc.newImages, ["https://utfs.io/f/new1.jpg"], "photos kept when not sent");

  // Photos are optional: taking them all off saves an empty list and also
  // removes them from the old "images" field (other old images stay).
  await FootwearModel.updateOne({ footwear_id: "red_hidden" }, { $set: { images: ["https://utfs.io/f/new1.jpg", "https://old.example/keep.jpg"] } });
  await call("POST", "/update_product", { ...base, newImages: [] });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.deepEqual(doc.newImages, []);
  assert.deepEqual(doc.images, ["https://old.example/keep.jpg"]);

  // An empty stock list (lost by an old app build on a second edit) keeps the saved stock.
  await call("POST", "/update_product", { ...base, pairs_in_stock: [] });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.pairs_in_stock.length, base.pairs_in_stock.length, "stock not wiped");
  assert.equal(doc.pairs_in_stock.reduce((s, p) => s + p.quantity, 0), 10);

  // Podium choice of a website photo: kept, with the height limited to 40%.
  await call("POST", "/update_product", { ...base, website_media: [
    { type: "image", url: "https://utfs.io/f/red.jpg", podium_id: "abc123", color_id: "original", offset: 55.3 },
    { type: "image", url: "https://utfs.io/f/red2.jpg", podium_id: "bad id!", offset: "x" },
  ] });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.deepEqual(doc.website_media, [
    { type: "image", url: "https://utfs.io/f/red.jpg", podium_id: "abc123", color_id: "original", offset: 40 },
    { type: "image", url: "https://utfs.io/f/red2.jpg" },
  ]);

  // Clearing the website price falls back to the selling price.
  await call("POST", "/update_product", { ...base, website_price: "" });
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.website_price, undefined);

  // Stock change from an invoice (full document passed back) keeps website fields.
  const productOps = require("../db/services/product_crud");
  const full = (await productOps.view_by_product_id("red_hidden"))[0];
  full.pairs_in_stock[0].quantity = 4;
  await productOps.update_product("red_hidden", full);
  doc = await FootwearModel.findOne({ footwear_id: "red_hidden" }).lean();
  assert.equal(doc.show_on_website, true);
  assert.deepEqual(doc.tags, ["Soft", "New arrival"]);

  assert.equal((await call("POST", "/update_product", { ...base, website_price: "-5" })).status, 400);
  assert.equal((await call("POST", "/update_product", { ...base, footwear_id: "does-not-exist" })).status, 404);

  const keys = await call("GET", "/get_all_group_keys");
  // "Comfort 7712" is used 3 times, "comfort 7712" once: suggest one key.
  assert.deepEqual(keys.json.group_keys, ["Comfort 7712"]);
  const tags = await call("GET", "/get_all_tags");
  assert.ok(tags.json.tags.includes("Super soft") && tags.json.tags.includes("Daily wear"));
});

test("existing app endpoints stay open until ADMIN_AUTH_ENFORCED=true", async () => {
  assert.equal((await call("GET", "/view_all_footwears")).status, 200);
  process.env.ADMIN_AUTH_ENFORCED = "true";
  try {
    assert.equal((await call("GET", "/view_all_footwears")).status, 401);
    assert.equal((await call("GET", "/view_all_footwears", null, customerToken)).status, 401);
    assert.equal((await call("GET", "/view_all_footwears", null, adminToken)).status, 200);
    assert.equal((await call("GET", "/public/products")).status, 200, "public pages stay open");
  } finally {
    process.env.ADMIN_AUTH_ENFORCED = "false";
  }
});

test("server refuses to start when a setting is missing", () => {
  const { checkEnv } = require("../utils/env");
  const saved = process.env.WHATSAPP_NUMBER;
  try {
    delete process.env.WHATSAPP_NUMBER;
    assert.throws(checkEnv, /WHATSAPP_NUMBER is not set/);
    process.env.WHATSAPP_NUMBER = "9213517228";
    assert.throws(checkEnv, /country code/);
  } finally {
    process.env.WHATSAPP_NUMBER = saved;
  }
  assert.doesNotThrow(checkEnv);
});

test("age guide: children's size ranges map to the owner's age groups", () => {
  const kid = (sizes, size_description = "S", category = "Child Sports Shoes") => ({
    category,
    size_description,
    pairs_in_stock: sizes.map((size) => ({ size: String(size), quantity: 1 })),
  });
  const ages = (p) => catalog.ageGroupsOf(p);
  assert.deepEqual(ages(kid([14, 15, 16, 17, 18, 19, 20])), ["10m-2y"]);
  assert.deepEqual(ages(kid([17, 18, 19, 20, 21])), ["10m-2y"]);
  assert.deepEqual(ages(kid([3, 4, 5, 6], "S")), ["10m-2y"], "small 3x6 is for babies");
  assert.deepEqual(ages(kid([6, 7, 8, 9, 10, 11])), ["2-5y"]);
  assert.deepEqual(ages(kid([11, 12, 13, 1, 2, 3, 4, 5], "M")), ["6-14y"]);
  assert.deepEqual(ages(kid([2, 3, 4, 5], "M")), ["6-14y"], "a medium 2x5 is for older children");
  assert.deepEqual(ages(kid([9, 10, 11, 12, 13, 1])), ["2-5y", "6-14y"]);
  assert.deepEqual(ages(kid([24, 25, 26, 27, 28, 29])), [], "other size systems get no age");
  assert.deepEqual(ages(kid([6, 7, 8, 9, 10], "S", "Gents Sports Shoes")), [], "adult categories get no age");
  assert.deepEqual(ages({ ...kid([1]), age_group: "0-8m" }), ["0-8m"], "an age saved on the product wins");
  assert.deepEqual(ages({ ...kid([6, 7, 8, 9, 10], "L", "School Shoes"), age_group: "none" }), [], "\"none\" means no age");
  assert.deepEqual(ages(kid([1, 2, 3, 4, 5], "M", "School Shoes")), ["6-14y"]);
});

test("photos taken off a product are deleted from UploadThing when it is saved", async (t) => {
  const deleted = fakeUploadThing(t);
  const u = (key) => `https://utfs.io/f/${key}`;
  const base = { brand: "Del", article: "1", category: "Men Casual", color: "Black", mrp: 500, selling_price: 400, show_on_website: true };
  await FootwearModel.create([
    { ...base, footwear_id: "del_a", images: [u("main.jpg")], newImages: [u("main.jpg"), u("shared.jpg")],
      website_media: [{ type: "image", url: u("cut1.png") }, { type: "image", url: u("cut2.png") }], pairs_in_stock: pairs({ 6: [1, 0] }) },
    { ...base, footwear_id: "del_b", article: "2", newImages: [u("shared.jpg")], pairs_in_stock: pairs({ 6: [1, 0] }) },
  ]);
  t.after(() => FootwearModel.deleteMany({ footwear_id: { $in: ["del_a", "del_b"] } }));
  const save = (body) => call("POST", "/update_product", { ...base, footwear_id: "del_a", pairs_in_stock: pairs({ 6: [1, 0] }), ...body });

  // Nothing removed: nothing deleted (also when the app sends no photo list).
  await save({});
  await save({ newImages: [u("main.jpg"), u("shared.jpg")] });
  assert.deepEqual(deleted, []);

  // Main photos and one website photo taken off; the shared photo is still used by del_b.
  assert.equal((await save({ newImages: [], website_media: [{ type: "image", url: u("cut2.png") }] })).status, 200);
  assert.deepEqual(deleted.sort(), ["cut1.png", "main.jpg"]);
  const a = await FootwearModel.findOne({ footwear_id: "del_a" }).lean();
  assert.deepEqual([a.images, a.newImages, a.website_media.map((m) => m.url)], [[], [], [u("cut2.png")]]);
});

test("removing a product's photos unlinks them and deletes unused UploadThing files", async () => {
  const realFetch = global.fetch;
  let deleted = [];
  global.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.uploadthing.com/")) return realFetch(url, options);
    deleted.push(...JSON.parse(options.body).fileKeys);
    return Response.json({ success: true });
  };
  const u = (key) => `https://utfs.io/f/${key}`;
  const firebase = "https://firebasestorage.googleapis.com/v0/b/x/o/old.jpg?alt=media";
  const base = { brand: "Old", category: "Men Casual", color: "Black", mrp: 500, selling_price: 400, show_on_website: false };
  await FootwearModel.create([
    { ...base, footwear_id: "old_a", article: "A", images: [u("only-a.jpg"), firebase], newImages: [u("only-a.jpg"), u("shared.jpg")],
      website_media: [{ type: "image", url: u("web-a.jpg") }] },
    { ...base, footwear_id: "old_b", article: "B", images: [u("shared.jpg")], newImages: [u("shared.jpg")] },
  ]);
  const removePhotos = (id, token = adminToken) => call("POST", `/admin/products/${id}/remove-photos`, {}, token);
  try {
    assert.equal((await removePhotos("old_a", customerToken)).status, 401);
    assert.equal((await removePhotos("no_such_product")).status, 404);
    const res = await removePhotos("old_a");
    assert.equal(res.status, 200);
    assert.deepEqual(deleted.sort(), ["only-a.jpg", "web-a.jpg"], "shared photo is kept for product B");
    assert.deepEqual(
      { removed: res.json.removed, deleted: res.json.deleted, in_use: res.json.in_use, other_site: res.json.other_site },
      { removed: 4, deleted: 2, in_use: 1, other_site: 1 }
    );
    const a = await FootwearModel.findOne({ footwear_id: "old_a" }).lean();
    assert.deepEqual([a.images, a.newImages, a.website_media], [[], [], []]);
    const b = await FootwearModel.findOne({ footwear_id: "old_b" }).lean();
    assert.deepEqual(b.newImages, [u("shared.jpg")], "other products are untouched");
    const first = await FootwearModel.findOne({ footwear_id: "black_lo" }).lean();
    assert.equal(first.website_media.length, 1, "only the chosen product changes");
  } finally {
    global.fetch = realFetch;
    await FootwearModel.deleteMany({ footwear_id: { $in: ["old_a", "old_b"] } });
  }
});

test("small photo copies for cards: the app saves them, cards get them, they go with their photo", async (t) => {
  const deleted = fakeUploadThing(t);
  const u = (key) => `https://utfs.io/f/${key}`;
  const base = { brand: "Thumb", article: "1", category: "Men Casual", color: "Black", mrp: 500, selling_price: 400, show_on_website: true };
  await FootwearModel.create([
    { ...base, footwear_id: "th_a", newImages: [u("th-main.jpg")], pairs_in_stock: pairs({ 6: [1, 0] }) },
    { ...base, footwear_id: "th_b", article: "2", newImages: [u("th-plain.jpg")], pairs_in_stock: pairs({ 6: [1, 0] }) },
  ]);
  t.after(() => FootwearModel.deleteMany({ footwear_id: { $in: ["th_a", "th_b"] } }));
  const saveThumb = (body, token = adminToken) => call("POST", "/admin/photo-thumbs", body, token);

  assert.equal((await saveThumb({ url: u("th-main.jpg"), thumb: u("th-small.webp") }, customerToken)).status, 401);
  assert.equal((await saveThumb({ url: "https://example.com/a.jpg", thumb: u("x.webp") })).status, 400);
  assert.equal((await saveThumb({ url: u("th-main.jpg"), thumb: u("th-main.jpg") })).status, 400);
  assert.equal((await saveThumb({ url: u("th-main.jpg"), thumb: u("th-small.webp") })).status, 200);

  const cards = (await call("GET", "/public/products?q=thumb")).json.items;
  const thumbOf = (id) => cards.find((c) => c.colors[0].image.includes(id)).colors[0].thumb;
  assert.equal(thumbOf("th-main"), u("th-small.webp"));
  assert.equal(thumbOf("th-plain"), null, "a photo without a copy shows the full photo");

  // Taking the photo off the product deletes its small copy too.
  const save = await call("POST", "/update_product", { ...base, footwear_id: "th_a", pairs_in_stock: pairs({ 6: [1, 0] }), newImages: [] });
  assert.equal(save.status, 200);
  assert.deepEqual(deleted.sort(), ["th-main.jpg", "th-small.webp"]);
  assert.equal(await require("../db/models/photo_thumb").countDocuments({ key: "th-main.jpg" }), 0);
});
