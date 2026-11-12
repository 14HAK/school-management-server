import logger from "../config/logger.js";

/**
 * Channel adapters. EMAIL/SMS/PUSH have no real provider wired up in this environment (no
 * SMTP/Twilio/FCM credentials) — the same documented gap as Phase 1's `sendOtpEmail` stub, which
 * this module now formally replaces (see auth.service.js). Each adapter "succeeds" and logs, so
 * everything around it (delivery rows, failure tracking, read tracking) is real and testable;
 * swapping in a real provider SDK means editing only the body of these three functions.
 *
 * IN_APP has no adapter: its "delivery" is simply the NotificationDelivery row existing.
 */
export const emailAdapter = async ({ to, subject, body }) => {
  logger.info(`[EMAIL - STUB] To: ${to} | Subject: ${subject} | Body: ${body}`);
  return { success: true };
};

export const smsAdapter = async ({ to, body }) => {
  logger.info(`[SMS - STUB] To: ${to} | Body: ${body}`);
  return { success: true };
};

export const pushAdapter = async ({ to, title, body }) => {
  logger.info(`[PUSH - STUB] To user: ${to} | Title: ${title} | Body: ${body}`);
  return { success: true };
};
