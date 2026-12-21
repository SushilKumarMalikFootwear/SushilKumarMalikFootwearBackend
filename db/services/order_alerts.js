const PushDevice = require("../models/push_device");
const { isAdminEmail } = require("../../utils/auth");
const { serviceAccount, accessToken, sendPush } = require("../../utils/firebase_push");

// The customer waits while this runs (Vercel stops work once the reply is
// sent), so a slow Firebase may delay an order by this much at most.
const TIMEOUT_MS = 4000;

function newOrderMessage(order) {
  const pairs = order.items.reduce((sum, it) => sum + it.quantity, 0);
  return {
    notification: {
      title: `New order from ${order.customer.name}`,
      body: `${pairs} ${pairs === 1 ? "pair" : "pairs"} · ₹${order.total.toLocaleString("en-IN")} · ${order.order_no}`,
    },
    data: { type: "new_order", order_no: order.order_no },
    android: {
      priority: "HIGH",
      // The tag lets the app remove this notification once the order is confirmed.
      notification: { channel_id: "new_orders", tag: order.order_no },
    },
  };
}

/** Tells the admins' phones about a new order. Never throws: the order is already saved. */
async function notifyNewOrder(order) {
  try {
    const account = serviceAccount();
    if (!account) return console.warn("New order notification skipped: FIREBASE_SERVICE_ACCOUNT is not set");
    // Checked on every order, so removing an email from ADMIN_EMAILS stops its notifications.
    const devices = (await PushDevice.find().lean()).filter((d) => isAdminEmail(d.email));
    if (!devices.length) return;

    const signal = AbortSignal.timeout(TIMEOUT_MS);
    await accessToken(account, signal); // once, before sending to all phones together
    const message = newOrderMessage(order);
    await Promise.all(
      devices.map(async ({ token }) => {
        try {
          if (!(await sendPush(account, token, message, signal))) await PushDevice.deleteOne({ token });
        } catch (err) {
          console.error("New order notification failed:", err.message);
        }
      })
    );
  } catch (err) {
    console.error("New order notification failed:", err.message);
  }
}

async function addDevice(token, email) {
  await PushDevice.updateOne({ token }, { $set: { email } }, { upsert: true });
}

async function removeDevice(token) {
  await PushDevice.deleteOne({ token });
}

/** Forgets all phones of an admin (used when the password is reset). */
async function removeDevicesOf(email) {
  await PushDevice.deleteMany({ email });
}

module.exports = { notifyNewOrder, addDevice, removeDevice, removeDevicesOf };
