// Builds the customer-facing catalog from footwear documents.
//
// Rules (agreed with the owner):
// - Only products with show_on_website = true are visible.
// - Products sharing a group_key form one group (one article). Each colour of a
//   group is its own card in the list; the product page shows the group's other
//   colours as options. Different size ranges of the same colour are merged
//   into one size list (each size keeps its own product's price).
// - Price = website_price, or selling_price when website_price is empty.
// - Stock is combined across both stores. Quantities are never exposed.
// - Out of stock is hidden (owner, 2026-11-25): a colour with no stock in either
//   store is not shown, and an article with no colour in stock is not shown.
//   They come back by themselves when stock is added.
// - "New arrival": groups first shown in the last 30 days; if fewer than 10,
//   the 10 most recently shown groups. A new colour re-triggers the group.
// - "Top selling": top 10 groups by pairs sold in the last 30 days.
// - Age guide (children's categories only): each size carries the age group of
//   its size range (see ageGroupsOf); the shop can filter by it.
//
// Cost price, vendor, internal labels, descriptions and invoices never leave
// this file.

const FootwearModel = require("../models/footwear");
const InvoiceModel = require("../models/invoice");
const cfg = require("../../utils/website_config");

const DAY_MS = 24 * 60 * 60 * 1000;
// Card id = "<group id>--<colour>". slugify never makes "--", so it splits cleanly.
const COLOUR_SEP = "--";

// Fields read from the database. Anything not listed here can't leak.
const SAFE_PROJECTION = {
  _id: 0,
  footwear_id: 1,
  brand: 1,
  article: 1,
  category: 1,
  color: 1,
  mrp: 1,
  selling_price: 1,
  website_price: 1,
  pairs_in_stock: 1,
  size_range: 1,
  size_description: 1,
  age_group: 1,
  group_key: 1,
  website_media: 1,
  newImages: 1,
  images: 1,
  tags: 1,
  website_first_shown_at: 1,
  createdAt: 1,
  updatedAt: 1,
};

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function groupIdOf(product) {
  return slugify(product.group_key) || slugify(product.footwear_id);
}

// Size range at the end of an article, e.g. "11X1", "- 7X10", "11X13-1X1", "11X13 L".
const TRAILING_SIZE = /[\s-]*\d+(\.\d+)?\s*X\s*\d+(\.\d+)?(\s*-\s*\d+(\.\d+)?\s*X\s*\d+(\.\d+)?)?(\s+[SML])?\s*$/i;
// Note in brackets at the end, e.g. "(K)", "(AMIR)", "(11X5)".
const TRAILING_NOTE = /\s*\([^()]*\)\s*$/;

/**
 * Name shown to customers: brand + article, without the size range or bracket
 * note the shop adds to articles. "KATS BIG BOSS-31 11X1" -> "KATS BIG BOSS-31",
 * "FANCY BELLY - 09 7X10 (M)" -> "FANCY BELLY-09". The group key is only used to
 * put products together; the product page shows it as group_name above this.
 */
function displayName(product) {
  let article = String(product.article || "").trim();
  for (let prev = ""; prev !== article; ) {
    prev = article;
    article = article.replace(TRAILING_NOTE, "").replace(TRAILING_SIZE, "").replace(/[\s-]+$/, "");
  }
  // Keep the original article if cleaning would leave nothing (an article that is only a size).
  if (!article) article = String(product.article || "").trim();
  return [product.brand, article]
    .map((t) => String(t || "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .toUpperCase();
}

/** The group key most products in the group use, e.g. "SIMBA CHILD"; "" when ungrouped. */
function groupName(products) {
  const counts = new Map();
  for (const p of products) {
    const key = String(p.group_key || "").trim().replace(/\s+/g, " ");
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = "";
  for (const [key, n] of counts) if (!best || n > counts.get(best)) best = key;
  return best;
}

/** Most recently edited product first. */
function byLatestEdit(a, b) {
  return timeOf(b.updatedAt) - timeOf(a.updatedAt);
}

function priceOf(product) {
  const wp = Number(product.website_price);
  if (Number.isFinite(wp) && wp > 0) return wp;
  return Number(product.selling_price) || 0;
}

function timeOf(value) {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
}

// The owner marks each size range S, M or L (small, medium, large). Kids and
// adult ranges can share numbers (kids 8-10 vs adult 7-10), so this mark sets
// the order, not the numbers.
const SIZE_TIER = { S: 0, M: 1, L: 2 };
function sizeTier(product) {
  const tier = SIZE_TIER[String(product.size_description || "").trim().toUpperCase()];
  return tier === undefined ? 1 : tier;
}

function firstSizeNumber(product) {
  const first = (product.pairs_in_stock || [])[0];
  const n = first ? parseFloat(first.size) : NaN;
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

const AGE_CATEGORY_SET = new Set(cfg.AGE_CATEGORIES.map((c) => c.toLowerCase()));
const AGE_ORDER = cfg.AGE_GROUPS.map((a) => a.id);
const AGE_LABEL = new Map(cfg.AGE_GROUPS.map((a) => [a.id, a.label]));
const [, AGE_BABY, AGE_KIDS, AGE_JUNIOR] = AGE_ORDER;

/**
 * Age groups for a product, from its size range (owner's table):
 *   14x20 / 14x21, and a small (S) 3x6  -> 10 months – 2 years
 *   6x11                                -> 2.5 – 5.5 years
 *   11x5 (11, 12, 13, 1 ... 5)          -> 6 – 14 years
 * A range across both of the last two (e.g. 9x1) gets both. Anything else gets none.
 * An age_group saved on the product wins ("none" = no age).
 */
function ageGroupsOf(product) {
  const saved = String(product.age_group || "").trim();
  if (saved) return AGE_LABEL.has(saved) ? [saved] : [];
  if (!AGE_CATEGORY_SET.has(String(product.category || "").trim().toLowerCase())) return [];
  const nums = (product.pairs_in_stock || []).map((p) => parseFloat(p.size)).filter(Number.isFinite);
  if (!nums.length) return [];
  const all = (test) => nums.every(test);
  const small = String(product.size_description || "").trim().toUpperCase() === "S";
  const kids = (n) => n >= 5 && n <= 11;
  const junior = (n) => (n >= 11 && n <= 13) || (n >= 1 && n <= 5);
  if (all((n) => n >= 14 && n <= 21)) return [AGE_BABY];
  if (small && all((n) => n >= 2 && n <= 6)) return [AGE_BABY];
  if (all(kids)) return [AGE_KIDS];
  if (all(junior)) return [AGE_JUNIOR];
  if (all((n) => kids(n) || junior(n))) return [AGE_KIDS, AGE_JUNIOR];
  return [];
}

/** Age ids present in a list of sizes, in the configured order, with labels. */
function ageGroupsIn(sizes) {
  const ids = new Set(sizes.filter((s) => s.in_stock).flatMap((s) => s.ages));
  return AGE_ORDER.filter((id) => ids.has(id)).map((id) => ({ id, label: AGE_LABEL.get(id) }));
}

function titleCase(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildColour(colourProducts) {
  // Order size ranges S, M, L; within the same mark, by first size (6-7 before 8-10).
  const products = [...colourProducts].sort(
    (a, b) => sizeTier(a) - sizeTier(b) || firstSizeNumber(a) - firstSizeNumber(b)
  );
  const sizes = new Map(); // size -> entry, in display order

  for (const product of products) {
    const price = priceOf(product);
    const mrp = Number(product.mrp) || null;
    const ages = ageGroupsOf(product);
    // Combine both stores: a size is in stock if any store has it.
    const perSize = new Map();
    for (const pair of product.pairs_in_stock || []) {
      const size = String(pair.size).trim();
      if (!size) continue;
      const qty = Number(pair.quantity) || 0;
      perSize.set(size, (perSize.get(size) || 0) + Math.max(qty, 0));
    }
    for (const [size, qty] of perSize) {
      const candidate = { size, in_stock: qty > 0, price, mrp, sku: product.footwear_id, ages };
      const existing = sizes.get(size);
      // Two size ranges overlap on a size: prefer the one in stock, then the cheaper one.
      if (
        !existing ||
        (candidate.in_stock && !existing.in_stock) ||
        (candidate.in_stock === existing.in_stock && candidate.price < existing.price)
      ) {
        sizes.set(size, candidate);
      }
    }
  }

  const sizeList = [...sizes.values()];
  const inStockSizes = sizeList.filter((s) => s.in_stock);
  const priced = inStockSizes.length ? inStockSizes : sizeList;
  const prices = priced.map((s) => s.price).filter((p) => p > 0);
  const mrps = priced.map((s) => s.mrp).filter((m) => m > 0);
  // The cheapest size range and its own MRP, so "% off" compares like with like.
  const cheapest = priced.filter((s) => s.price > 0).sort((a, b) => a.price - b.price)[0];

  // Website photos first (cut-outs the site shows on a podium, unless the photo
  // has podium: false), then the app's normal photos. Website entries that are copies of a normal photo (from the
  // old "copy current photos" button) count as normal photos.
  const media = [];
  let websitePhoto = false;
  const seen = new Set();
  const add = (url, item) => {
    if (typeof url !== "string" || !url || seen.has(url)) return;
    seen.add(url);
    media.push(item);
  };
  for (const product of products) {
    const normal = new Set([...(product.newImages || []), ...(product.images || [])]);
    for (const item of product.website_media || []) {
      if (!item) continue;
      if (item.type === "video") add(item.url, { type: "video", url: item.url });
      else if (!normal.has(item.url)) {
        websitePhoto = true;
        if (item.podium === false) {
          add(item.url, { type: "image", url: item.url });
          continue;
        }
        // The podium's look is filled in from the website settings by applyPodiums().
        const choice = { podium_id: item.podium_id || null, color_id: item.color_id || null, offset: item.offset ?? null };
        add(item.url, { type: "image", url: item.url, podium: choice });
      }
    }
  }
  for (const product of products) {
    for (const url of [...(product.newImages || []), ...(product.images || [])]) {
      add(url, { type: "image", url });
    }
  }

  const categories = [...new Set(products.map((p) => String(p.category || "").trim()).filter(Boolean))];
  const shownTimes = products.map((p) => timeOf(p.website_first_shown_at) || timeOf(p.createdAt)).filter(Boolean);

  return {
    color: titleCase(products[0].color) || "Default",
    // This colour's own article (a group can hold different articles).
    name: displayName([...products].sort(byLatestEdit)[0]) || "Footwear",
    media,
    sizes: sizeList,
    in_stock: inStockSizes.length > 0,
    price_min: prices.length ? Math.min(...prices) : null,
    price_max: prices.length ? Math.max(...prices) : null,
    mrp_min: mrps.length ? Math.min(...mrps) : null,
    mrp_max: mrps.length ? Math.max(...mrps) : null,
    price_min_mrp: (cheapest && cheapest.mrp) || null,
    age_groups: ageGroupsIn(sizeList),
    // Every category this colour's products are in (an article can mix child and adult sizes).
    _categories: categories,
    _website_photo: websitePhoto,
    _skus: products.map((p) => p.footwear_id),
    // A colour counts as "shown" from when its first product went live.
    _first_shown: shownTimes.length ? Math.min(...shownTimes) : 0,
    _created: Math.max(0, ...products.map((p) => timeOf(p.createdAt))),
  };
}

/**
 * Pure function: turns product documents into website groups.
 * `salesByProductId` maps footwear_id -> pairs sold in the top-selling window.
 */
function buildCatalog(products, salesByProductId = {}, now = Date.now()) {
  const byGroup = new Map();
  for (const product of products) {
    const id = groupIdOf(product);
    if (!id) continue;
    if (!byGroup.has(id)) byGroup.set(id, []);
    byGroup.get(id).push(product);
  }

  const groups = [];
  for (const [id, groupProducts] of byGroup) {
    const byColour = new Map();
    for (const p of groupProducts) {
      const key = String(p.color || "").trim().toLowerCase() || "default";
      if (!byColour.has(key)) byColour.set(key, []);
      byColour.get(key).push(p);
    }
    const colours = [...byColour.values()].map(buildColour).filter((c) => c.in_stock);
    if (!colours.length) continue; // nothing in stock: hide the whole article
    for (const c of colours) c.id = `${id}${COLOUR_SEP}${slugify(c.color) || "default"}`;
    // In-stock colours first, then the order they were added.
    colours.sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || a._first_shown - b._first_shown);

    // Name and category come from the most recently edited product.
    const latest = [...groupProducts].sort(byLatestEdit)[0];

    const tagSeen = new Set();
    const tags = [];
    for (const p of groupProducts) {
      for (const tag of p.tags || []) {
        const k = String(tag).toLowerCase();
        if (!tagSeen.has(k)) {
          tagSeen.add(k);
          tags.push(tag);
        }
      }
    }

    const live = colours.filter((c) => c.in_stock);
    const priced = live.length ? live : colours;
    const mins = priced.map((c) => c.price_min).filter((v) => v != null);
    const maxs = priced.map((c) => c.price_max).filter((v) => v != null);
    const mrps = priced.map((c) => c.mrp_max).filter((v) => v != null);
    const mrpMins = priced.map((c) => c.mrp_min).filter((v) => v != null);
    const cheapestColour = priced.filter((c) => c.price_min != null).sort((a, b) => a.price_min - b.price_min)[0];

    groups.push({
      id,
      name: displayName(latest) || "Footwear",
      // The owner's group name, shown as the heading on the product page.
      group_name: groupName(groupProducts),
      brand: latest.brand || "",
      article: latest.article || "",
      category: latest.category || "",
      tags,
      in_stock: live.length > 0,
      price_min: mins.length ? Math.min(...mins) : null,
      price_max: maxs.length ? Math.max(...maxs) : null,
      mrp_min: mrpMins.length ? Math.min(...mrpMins) : null,
      mrp_max: mrps.length ? Math.max(...mrps) : null,
      price_min_mrp: cheapestColour ? cheapestColour.price_min_mrp : null,
      age_groups: ageGroupsIn(colours.flatMap((c) => c.sizes)),
      colors: colours,
      // Latest time a colour of this group went live (a new colour counts as new).
      _shown_at: Math.max(0, ...colours.map((c) => c._first_shown)),
      _created: Math.max(0, ...colours.map((c) => c._created)),
      _sold: groupProducts.reduce((n, p) => n + (salesByProductId[p.footwear_id] || 0), 0),
    });
  }

  applyAutoTags(groups, now);
  assignSlugs(groups);
  return groups;
}

/**
 * Readable link name for each colour, used in the website address:
 * "kats-supreme-18--purple" becomes "kats-supreme-18-purple". If two colours
 * would get the same one, the later keeps its full id, so every slug is unique.
 */
function assignSlugs(groups) {
  const seen = new Set();
  for (const g of groups) {
    for (const c of g.colors) {
      const readable = c.id.split(COLOUR_SEP).join("-");
      c.slug = seen.has(readable) ? c.id : readable;
      seen.add(c.slug);
    }
  }
}

function applyAutoTags(groups, now) {
  const { NEW_ARRIVAL, TOP_SELLING } = cfg.AUTO_TAGS;

  // New arrival: last 30 days, but never fewer than 10 (most recent first).
  const byNewest = [...groups].sort((a, b) => b._shown_at - a._shown_at || b._created - a._created);
  const cutoff = now - cfg.NEW_ARRIVAL_DAYS * DAY_MS;
  let newArrivals = byNewest.filter((g) => g._shown_at >= cutoff);
  if (newArrivals.length < cfg.NEW_ARRIVAL_MIN_COUNT) {
    newArrivals = byNewest.slice(0, cfg.NEW_ARRIVAL_MIN_COUNT);
  }
  const newIds = new Set(newArrivals.map((g) => g.id));

  // Top selling: top 10 groups that actually sold in the window.
  const topIds = new Set(
    groups
      .filter((g) => g._sold > 0)
      .sort((a, b) => b._sold - a._sold || b._shown_at - a._shown_at)
      .slice(0, cfg.TOP_SELLING_COUNT)
      .map((g) => g.id)
  );

  for (const g of groups) {
    // Manual tags must not duplicate the automatic ones.
    g.tags = g.tags.filter((t) => ![NEW_ARRIVAL, TOP_SELLING].some((a) => a.toLowerCase() === String(t).toLowerCase()));
    const auto = [];
    if (newIds.has(g.id)) auto.push(NEW_ARRIVAL);
    if (topIds.has(g.id)) auto.push(TOP_SELLING);
    g.tags = [...auto, ...g.tags];
    g.is_new_arrival = newIds.has(g.id);
    g.is_top_selling = topIds.has(g.id);
  }
}

const SORTS = {
  // Default: newest on the website first.
  featured: (a, b) => b._shown_at - a._shown_at || b._created - a._created,
  newest: (a, b) => b._shown_at - a._shown_at || b._created - a._created,
  price_asc: (a, b) => (a.price_min ?? Infinity) - (b.price_min ?? Infinity),
  price_desc: (a, b) => (b.price_max ?? -Infinity) - (a.price_max ?? -Infinity),
  top_selling: (a, b) => b._sold - a._sold || b._shown_at - a._shown_at,
};

/** True if a colour of this group (or card) has a website photo, with or without a podium. */
function hasWebsitePhoto(group) {
  return group.colors.some((c) => c._website_photo);
}

/** Filters, sorts and paginates groups. Out-of-stock groups always go last. */
function queryCatalog(groups, query = {}) {
  let list = groups;
  const eq = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

  if (query.category) {
    list = list.filter((g) => eq(g.category, query.category) || g.colors.some((c) => c._categories.some((x) => eq(x, query.category))));
  }
  if (query.tag) list = list.filter((g) => g.tags.some((t) => eq(t, query.tag)));
  if (query.age) {
    list = list.filter((g) => g.colors.some((c) => c.sizes.some((s) => s.in_stock && s.ages.includes(query.age))));
  }
  if (query.size) {
    list = list.filter((g) => g.colors.some((c) => c.sizes.some((s) => s.in_stock && eq(s.size, query.size))));
  }
  if (query.q) {
    const words = String(query.q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    list = list.filter((g) => {
      const hay = [g.name, g.group_name, g.category, ...g.tags, ...g.colors.map((c) => c.color)].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  if (query.min_price) list = list.filter((g) => g.price_max == null || g.price_max >= Number(query.min_price));
  if (query.max_price) list = list.filter((g) => g.price_min == null || g.price_min <= Number(query.max_price));

  const sorter = SORTS[query.sort] || SORTS.featured;
  // In search results, products with a website photo come first, unless
  // the shopper asked for a price order. The admin's photo picker asks for it too.
  const websiteFirst = (Boolean(query.q) || query.photos === "first") && !String(query.sort || "").startsWith("price_");
  const website = (g) => (websiteFirst && hasWebsitePhoto(g) ? 1 : 0);
  list = [...list].sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || website(b) - website(a) || sorter(a, b));

  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 24, 1), 60);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const total = list.length;
  const items = list.slice((page - 1) * limit, page * limit);
  return { total, page, limit, pages: Math.max(Math.ceil(total / limit), 1), items };
}

/**
 * One list entry per colour of each group. Each entry has the shape of a group
 * whose `colors` holds only that colour, so filters and sorting work per colour.
 * A colour that went live recently sorts as new on its own.
 */
function colourCards(groups) {
  const cards = [];
  for (const g of groups) {
    for (const c of g.colors) {
      cards.push({
        ...g,
        id: c.id,
        name: c.name,
        group_id: g.id,
        in_stock: c.in_stock,
        price_min: c.price_min,
        price_max: c.price_max,
        mrp_min: c.mrp_min,
        mrp_max: c.mrp_max,
        price_min_mrp: c.price_min_mrp,
        age_groups: c.age_groups,
        slug: c.slug,
        colors: [c],
        _group: g,
        _shown_at: c._first_shown,
        _created: c._created,
      });
    }
  }
  return cards;
}

/** Finds the group for a card id ("group--colour"), a colour's slug, or a plain group id. */
function findProduct(groups, rawId) {
  const id = String(rawId || "").toLowerCase();
  for (const g of groups) {
    const bySlug = g.colors.find((c) => c.slug === id);
    if (bySlug) return { group: g, selected_color: bySlug.id };
  }
  const groupId = id.split(COLOUR_SEP)[0];
  const group = groups.find((g) => g.id === groupId);
  if (!group) return null;
  const colour = group.colors.find((c) => c.id === id) || group.colors[0];
  return { group, selected_color: colour.id };
}

// Public shapes: strip internal fields.
function publicColour({ _first_shown, _created, _categories, _website_photo, _skus, ...c }) {
  return c;
}
function toDetail(group) {
  const { _shown_at, _created, _sold, _group, ...pub } = group;
  return { ...pub, colors: pub.colors.map(publicColour) };
}
function toCard(card) {
  const { _shown_at, _created, _sold, _group, ...pub } = card;
  const selected = card.colors[0];
  const all = _group ? _group.colors : card.colors;
  const swatch = (c) => {
    const first = c.media.find((m) => m.type === "image");
    return {
      id: c.id,
      slug: c.slug,
      color: c.color,
      image: (first && first.url) || null,
      // A small copy of the photo for the card; null until the admin app has made one.
      thumb: (first && first.thumb) || null,
      // A website cut-out: how to draw its podium ({ svg, color, offset }); false for a normal photo.
      podium: (first && first.podium) || false,
      in_stock: c.in_stock,
    };
  };
  // This card's colour first, then the group's other colours.
  return { ...pub, colors: [selected, ...all.filter((c) => c.id !== selected.id)].map(swatch) };
}

// ---- Loading (with a short in-memory cache) ----
const CACHE_MS = 60 * 1000;
let cache = { at: 0, groups: null, cards: null, categoryPhotos: {} };

async function loadSalesByProductId(productIds, now) {
  if (!productIds.length) return {};
  const since = new Date(now - cfg.TOP_SELLING_DAYS * DAY_MS);
  const rows = await InvoiceModel.aggregate([
    {
      $match: {
        invoice_date: { $gte: since },
        invoice_status: { $ne: "RETURNED" },
        product_id: { $in: productIds },
      },
    },
    { $group: { _id: "$product_id", pairs: { $sum: 1 } } },
  ]);
  const map = {};
  for (const r of rows) map[r._id] = r.pairs;
  return map;
}

/**
 * Turns each website photo's podium choice into what the website draws:
 * { svg, color, offset }. svg is null when no podium is set up yet (the website
 * then draws its built-in cylinder); color is null for the SVG's own colours.
 */
function applyPodiums(groups, settings) {
  const podiums = new Map(settings.podiums.map((p) => [p.id, p]));
  const colours = new Map(settings.podium_colors.map((c) => [c.id, c]));
  const fallbackPodium = podiums.get(settings.default_podium_id) || settings.podiums[0] || null;
  const defaultColour = colours.get(settings.default_color_id) || null;
  for (const g of groups) {
    for (const c of g.colors) {
      for (const m of c.media) {
        if (!m.podium) continue;
        const choice = m.podium;
        const podium = podiums.get(choice.podium_id) || fallbackPodium;
        const colour = choice.color_id === "original" ? null : colours.get(choice.color_id) || defaultColour;
        const offset = choice.offset ?? (podium ? podium.default_offset : null) ?? 0;
        m.podium = { svg: podium ? podium.url : null, color: colour ? colour.hex : null, offset };
      }
    }
  }
  return groups;
}

/** Adds each photo's small copy (for cards), where the admin app made one. */
async function applyThumbs(groups) {
  const media = groups.flatMap((g) => g.colors.flatMap((c) => c.media)).filter((m) => m.type === "image");
  const thumbs = await require("./photo_thumbs").thumbsFor(media.map((m) => m.url));
  for (const m of media) if (thumbs.has(m.url)) m.thumb = thumbs.get(m.url);
}

async function getCatalog({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && cache.groups && now - cache.at < CACHE_MS) return cache.groups;
  const products = await FootwearModel.find({ show_on_website: true }, SAFE_PROJECTION).lean();
  const sales = await loadSalesByProductId(products.map((p) => p.footwear_id).filter(Boolean), now);
  const settings = await require("./website_settings").getSettings();
  const groups = applyPodiums(buildCatalog(products, sales, now), settings);
  await applyThumbs(groups);
  cache = { at: now, groups, cards: colourCards(groups), categoryPhotos: categoryPhotosFrom(groups, settings) };
  return groups;
}

/** A product's main photo as the website shows it, or null if it is not on the website now. */
function photoOfProduct(groups, footwearId) {
  for (const g of groups) {
    for (const c of g.colors) {
      if (!c._skus.includes(footwearId)) continue;
      const first = c.media.find((m) => m.type === "image");
      return first
        ? { name: `${c.name} · ${c.color}`, image: first.url, thumb: first.thumb || null, podium: first.podium || false }
        : null;
    }
  }
  return null;
}

/** The owner's category photos: { "School Shoes": { image, thumb, podium } }. Products not on the website are left out. */
function categoryPhotosFrom(groups, settings) {
  const result = {};
  for (const { category, footwear_id } of settings.category_photos) {
    const photo = photoOfProduct(groups, footwear_id);
    if (photo) result[category] = { image: photo.image, thumb: photo.thumb, podium: photo.podium };
  }
  return result;
}

async function getCategoryPhotos() {
  await getCatalog();
  return cache.categoryPhotos;
}

/** Cached list entries, one per colour. */
async function getCards(options) {
  await getCatalog(options);
  return cache.cards;
}

function clearCatalogCache() {
  cache = { at: 0, groups: null, cards: null, categoryPhotos: {} };
}

function filtersFrom(groups) {
  const categories = new Map();
  const tags = new Map();
  const sizes = new Map();
  const ageCategories = new Map();
  const agesByCategory = new Map(); // category -> its sizes, for that category's own age list
  for (const g of groups) {
    if (g.category) categories.set(g.category.toLowerCase(), g.category);
    for (const c of g.colors) {
      if (!c.age_groups.length) continue;
      for (const cat of c._categories) {
        if (!AGE_CATEGORY_SET.has(cat.toLowerCase())) continue;
        ageCategories.set(cat.toLowerCase(), cat);
        if (!agesByCategory.has(cat)) agesByCategory.set(cat, []);
        agesByCategory.get(cat).push(...c.sizes);
      }
    }
    for (const t of g.tags) tags.set(t.toLowerCase(), t);
    for (const c of g.colors) for (const s of c.sizes) if (s.in_stock) sizes.set(s.size, s.size);
  }
  const byText = (a, b) => a.localeCompare(b);
  const bySize = (a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) || a.localeCompare(b);
  const prices = groups.flatMap((g) => [g.price_min, g.price_max]).filter((p) => p != null);
  return {
    categories: [...categories.values()].sort(byText),
    tags: [...tags.values()].sort(byText),
    sizes: [...sizes.values()].sort(bySize),
    // Age filter: the groups in stock, and the categories it applies to.
    ages: ageGroupsIn(groups.flatMap((g) => g.colors.flatMap((c) => c.sizes))),
    age_categories: [...ageCategories.values()].sort(byText),
    // Age ids in stock per children's category, e.g. { "Child Sandal": ["10m-2y", ...] }.
    ages_by_category: Object.fromEntries([...agesByCategory].map(([cat, sz]) => [cat, ageGroupsIn(sz).map((a) => a.id)])),
    price: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
  };
}

module.exports = {
  buildCatalog,
  queryCatalog,
  toCard,
  toDetail,
  getCatalog,
  getCards,
  getCategoryPhotos,
  photoOfProduct,
  colourCards,
  findProduct,
  clearCatalogCache,
  filtersFrom,
  ageGroupsOf,
  slugify,
  priceOf,
  SAFE_PROJECTION,
};
