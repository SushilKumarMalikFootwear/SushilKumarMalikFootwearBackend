// Settings for the customer website. Kept separate from utils/config.js.

module.exports = {
  SHOP_NAME: "N.D. Footwear",

  // Tags offered in the admin app even before any product uses them.
  DEFAULT_TAGS: ["Super soft", "Soft", "Very flexible", "Lightweight", "Office wear", "Party wear", "Daily wear"],

  // Automatic tags (never stored on products, computed on every request).
  AUTO_TAGS: { NEW_ARRIVAL: "New arrival", TOP_SELLING: "Top selling" },
  NEW_ARRIVAL_DAYS: 30,
  NEW_ARRIVAL_MIN_COUNT: 10,
  TOP_SELLING_DAYS: 30,
  TOP_SELLING_COUNT: 10,

  // Age guide for children's footwear (owner, 2026-11-26). A product's age group
  // comes from its size range; see ageGroupsOf in db/services/website_catalog.js.
  AGE_GROUPS: [
    { id: "0-8m", label: "0 – 8 months" }, // only set on products by hand (age_group), e.g. baby booties
    { id: "10m-2y", label: "10 months – 2 years" }, // 14x20/21, and small 3x6
    { id: "2-5y", label: "2.5 – 5.5 years" }, // 6x11
    { id: "6-14y", label: "6 – 14 years" }, // 11x5
  ],
  // Only these categories get an age group (adult sizes reuse the same numbers).
  AGE_CATEGORIES: [
    "Child Chappal",
    "Child Crocs",
    "Child Sandal",
    "Child Sports Shoes",
    "Girl's Fancy Belly",
    "Girl's Fancy Sandal",
    "School Shoes",
  ],

  // Orders
  ORDER_STATUSES: ["NEW", "CONFIRMED", "DELIVERED", "CANCELLED"],
  MAX_DELIVERY_CHARGE: 5000, // rupees; guards against typing mistakes
  MAX_ORDER_ITEMS: 20,
  MAX_QUANTITY_PER_ITEM: 3, // per product and size (owner, 2026-12-21); same as MAX_QTY on the website

  // Home page poster carousel. What a poster can open when tapped.
  MAX_POSTERS: 20,
  POSTER_LINK_TYPES: ["none", "all", "category", "tag", "search"],

  // Login
  OTP_LENGTH: 6,
  OTP_TTL_MINUTES: 10,
  OTP_MAX_ATTEMPTS: 5,
  OTP_RESEND_SECONDS: 60,
  CUSTOMER_TOKEN_DAYS: 30,
  ADMIN_TOKEN_DAYS: 7,
  MIN_PASSWORD_LENGTH: 8,

  ROUTES: {
    PUBLIC: {
      PRODUCTS: "/public/products",
      PRODUCT: "/public/products/:id",
      FILTERS: "/public/filters",
      STORE_INFO: "/public/store",
      PLACE_ORDER: "/public/orders",
      POSTERS: "/public/posters",
    },
    AUTH: {
      SIGNUP: "/auth/signup",
      VERIFY_EMAIL: "/auth/verify-email",
      RESEND_OTP: "/auth/resend-otp",
      LOGIN: "/auth/login",
      EMAIL_CODE: "/auth/email-code",
      EMAIL_CODE_VERIFY: "/auth/email-code/verify",
      ADMIN_LOGIN_VERIFY: "/auth/admin/verify-login",
      FORGOT_PASSWORD: "/auth/forgot-password",
      RESET_PASSWORD: "/auth/reset-password",
      ME: "/auth/me",
      MY_ORDERS: "/auth/my-orders",
    },
    ADMIN: {
      ORDERS: "/admin/orders",
      ORDER_STATUS: "/admin/orders/:order_no/status",
      ORDER_DELIVERY: "/admin/orders/:order_no/delivery",
      PUSH_DEVICES: "/admin/push-devices",
      PUSH_DEVICE_DELETE: "/admin/push-devices/delete",
      PRODUCT_REMOVE_PHOTOS: "/admin/products/:footwear_id/remove-photos",
      UPLOAD_PRESIGN: "/admin/uploads/presign",
      PHOTO_THUMBS: "/admin/photo-thumbs",
      POSTERS: "/admin/posters",
      POSTER_ORDER: "/admin/posters/order",
      POSTER: "/admin/posters/:id",
      POSTER_DELETE: "/admin/posters/:id/delete",
      SETTINGS: "/admin/website-settings",
      GROUP_KEYS: "/get_all_group_keys",
      TAGS: "/get_all_tags",
    },
  },
};
