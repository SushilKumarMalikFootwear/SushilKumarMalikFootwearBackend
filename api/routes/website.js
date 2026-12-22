const express = require("express");
const router = express.Router();
const website = require("../../controller/website");
const posters = require("../../controller/website_posters");
const settings = require("../../controller/website_settings");
const authController = require("../../controller/auth");
const product = require("../../controller/product");
const { optionalUser, requireUser, requireAdmin, legacyAdminGuard } = require("../../utils/auth");
const { rateLimit } = require("../../utils/rate_limit");
const { PUBLIC, AUTH, ADMIN } = require("../../utils/website_config").ROUTES;

const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: "Too many attempts. Try again in 15 minutes." });
const orderLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 15, message: "Too many orders from this connection. Please call or WhatsApp us." });

// ---- Customer website (no login needed) ----
router.get(PUBLIC.PRODUCTS, website.listProducts);
router.get(PUBLIC.PRODUCT, website.getProduct);
router.get(PUBLIC.FILTERS, website.filters);
router.get(PUBLIC.STORE_INFO, website.storeInfo);
router.get(PUBLIC.POSTERS, posters.publicList);
router.post(PUBLIC.PLACE_ORDER, orderLimit, optionalUser, website.placeOrder);

// ---- Accounts ----
router.post(AUTH.SIGNUP, authLimit, authController.signup);
router.post(AUTH.VERIFY_EMAIL, authLimit, authController.verifyEmail);
router.post(AUTH.RESEND_OTP, authLimit, authController.resendOtp);
router.post(AUTH.LOGIN, authLimit, authController.login);
router.post(AUTH.EMAIL_CODE, authLimit, authController.emailCode);
router.post(AUTH.EMAIL_CODE_VERIFY, authLimit, authController.emailCodeVerify);
router.post(AUTH.ADMIN_LOGIN_VERIFY, authLimit, authController.adminVerifyLogin);
router.post(AUTH.FORGOT_PASSWORD, authLimit, authController.forgotPassword);
router.post(AUTH.RESET_PASSWORD, authLimit, authController.resetPassword);
router.get(AUTH.ME, requireUser, authController.me);
router.put(AUTH.ME, requireUser, authController.updateMe);
router.get(AUTH.MY_ORDERS, requireUser, authController.myOrders);

// ---- Admin (always requires an admin login) ----
router.get(ADMIN.ORDERS, requireAdmin, website.adminListOrders);
router.post(ADMIN.ORDER_STATUS, requireAdmin, website.adminUpdateStatus);
router.post(ADMIN.ORDER_DELIVERY, requireAdmin, website.adminSetDelivery);
router.post(ADMIN.PUSH_DEVICES, requireAdmin, website.adminAddPushDevice);
router.post(ADMIN.PUSH_DEVICE_DELETE, requireAdmin, website.adminRemovePushDevice);
router.post(ADMIN.PRODUCT_REMOVE_PHOTOS, requireAdmin, website.adminRemoveProductPhotos);
router.post(ADMIN.UPLOAD_PRESIGN, requireAdmin, website.presignUpload);
router.post(ADMIN.PHOTO_THUMBS, requireAdmin, website.adminSavePhotoThumb);
router.get(ADMIN.POSTERS, requireAdmin, posters.adminList);
router.post(ADMIN.POSTERS, requireAdmin, posters.add);
router.post(ADMIN.POSTER_ORDER, requireAdmin, posters.reorder); // before POSTER, which would match "order" as an id
router.post(ADMIN.POSTER, requireAdmin, posters.update);
router.post(ADMIN.POSTER_DELETE, requireAdmin, posters.remove);
router.get(ADMIN.SETTINGS, requireAdmin, settings.get);
router.post(ADMIN.SETTINGS, requireAdmin, settings.save);

// Product-form helpers for the admin app. Same protection as the other
// existing app endpoints (enforced once ADMIN_AUTH_ENFORCED=true).
router.get(ADMIN.GROUP_KEYS, legacyAdminGuard, product.get_all_group_keys);
router.get(ADMIN.TAGS, legacyAdminGuard, product.get_all_tags);

module.exports = router;
