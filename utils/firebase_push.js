const jwt = require("jsonwebtoken");

// Sends notifications through Firebase Cloud Messaging (HTTP v1 API).
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

let cached = null; // { token, expiresAt }

/** The Firebase key from FIREBASE_SERVICE_ACCOUNT, or null when it isn't set. */
function serviceAccount() {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || "").trim();
  if (!raw) return null;
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    // Not the parser's own message: it can quote part of the key.
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON");
  }
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not a Firebase service account key");
  }
  return account;
}

async function accessToken(account, signal) {
  if (cached && cached.expiresAt > Date.now()) return cached.token;
  const assertion = jwt.sign({ scope: SCOPE }, account.private_key, {
    algorithm: "RS256",
    issuer: account.client_email,
    audience: TOKEN_URL,
    expiresIn: "1h",
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal,
  });
  if (!res.ok) throw new Error(`Firebase login failed (${res.status})`);
  const data = await res.json();
  cached = { token: data.access_token, expiresAt: Date.now() + (data.expires_in - 300) * 1000 };
  return cached.token;
}

/**
 * Sends one message to one phone. Returns false when the app is no longer
 * installed there, so its token can be forgotten. Throws on other failures.
 */
async function sendPush(account, token, message, signal) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken(account, signal)}` },
    body: JSON.stringify({ message: { ...message, token } }),
    signal,
  });
  if (res.ok) return true;
  const text = await res.text();
  if (res.status === 404 && text.includes("UNREGISTERED")) return false;
  throw new Error(`Firebase did not accept the notification (${res.status}): ${text.slice(0, 300)}`);
}

module.exports = { serviceAccount, accessToken, sendPush };
