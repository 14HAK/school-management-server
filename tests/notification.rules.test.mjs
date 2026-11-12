import assert from "node:assert/strict";
import { test } from "node:test";
import { createTemplateSchema, updateTemplateSchema } from "../src/modules/notification-template/notificationTemplate.validation.js";
import { composeNotificationSchema, sendFromTemplateSchema, listMySchema } from "../src/modules/notification/notification.validation.js";
import { NOTIFICATION_TYPES, NOTIFICATION_CHANNELS } from "../src/modules/notification-template/notificationTemplate.model.js";
import { renderText, maskTokens } from "../src/modules/notification/notification.service.js";
import { TRIGGER_DEFAULTS } from "../src/modules/notification/notification.triggers.js";

const oid = "64f1a2b3c4d5e6f7a8b9c0d1";

test("template schema: type/channels restricted to known enums, at least one channel", () => {
  const ok = { name: "Fee reminder", type: "FEE_DUE", title: "Due", message: "Pay {{amount}}", defaultChannels: ["IN_APP", "SMS"] };
  assert.ok(createTemplateSchema.safeParse({ body: ok }).success);
  assert.ok(!createTemplateSchema.safeParse({ body: { ...ok, type: "NOPE" } }).success);
  assert.ok(!createTemplateSchema.safeParse({ body: { ...ok, defaultChannels: [] } }).success);
  assert.ok(!createTemplateSchema.safeParse({ body: { ...ok, defaultChannels: ["FAX"] } }).success);
  assert.deepEqual(createTemplateSchema.parse({ body: { name: "x", type: "GENERAL", title: "t", message: "m" } }).body.defaultChannels, ["IN_APP"]);
  assert.ok(updateTemplateSchema.safeParse({ body: { status: "INACTIVE" }, params: { id: oid } }).success);
});

test("compose schema: needs title, message, channel(s) and an audience", () => {
  const ok = { title: "Holiday", message: "School closed Friday.", channels: ["IN_APP"], audience: { type: "STUDENTS" } };
  assert.ok(composeNotificationSchema.safeParse({ body: ok }).success);
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...ok, title: "" } }).success);
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...ok, channels: [] } }).success);
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...ok, audience: { type: "EVERYONE" } } }).success);
  const parsed = composeNotificationSchema.parse({ body: ok }).body;
  assert.equal(parsed.priority, "NORMAL");
  assert.equal(parsed.saveAsDraft, false);
});

test("compose schema: CUSTOM audience must name at least one recipient; class/section narrow STUDENTS", () => {
  const base = { title: "T", message: "M", channels: ["IN_APP"] };
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...base, audience: { type: "CUSTOM" } } }).success);
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...base, audience: { type: "CUSTOM", userIds: [] } } }).success);
  assert.ok(composeNotificationSchema.safeParse({ body: { ...base, audience: { type: "CUSTOM", userIds: [oid] } } }).success);
  assert.ok(composeNotificationSchema.safeParse({ body: { ...base, audience: { type: "STUDENTS", classId: oid, sectionId: oid } } }).success);
  assert.ok(!composeNotificationSchema.safeParse({ body: { ...base, audience: { type: "CUSTOM", userIds: ["bad"] } } }).success);
});

test("send-from-template + inbox query schemas", () => {
  assert.ok(sendFromTemplateSchema.safeParse({ body: { audience: { type: "TEACHERS" }, tokens: { amount: 500, name: "A" } }, params: { id: oid } }).success);
  assert.ok(!sendFromTemplateSchema.safeParse({ body: { audience: { type: "TEACHERS" }, tokens: { x: {} } }, params: { id: oid } }).success);
  assert.ok(listMySchema.safeParse({ query: { unreadOnly: "true" } }).success);
  assert.ok(!listMySchema.safeParse({ query: { unreadOnly: "yes" } }).success);
});

test("renderText substitutes known tokens, tolerates spacing, leaves unknown tokens visible", () => {
  assert.equal(renderText("Hi {{name}}, pay {{ amount }}.", { name: "Rina", amount: 1500 }), "Hi Rina, pay 1500.");
  assert.equal(renderText("Hi {{name}} {{missing}}", { name: "Rina" }), "Hi Rina {{missing}}");
  assert.equal(renderText("No tokens here", {}), "No tokens here");
  assert.equal(renderText("Zero is real: {{n}}", { n: 0 }), "Zero is real: 0"); // 0 must not be treated as "missing"
});

test("maskTokens hides only the named tokens (OTP never stored in plaintext)", () => {
  const masked = maskTokens({ otp: "483920", studentName: "Rina" }, ["otp"]);
  assert.equal(masked.otp, "••••••");
  assert.equal(masked.studentName, "Rina");
  assert.equal(renderText("Your code is {{otp}}.", masked), "Your code is ••••••.");
  assert.deepEqual(maskTokens({ a: 1 }, []), { a: 1 });
  assert.deepEqual(maskTokens(undefined, ["otp"]), {});
});

test("every automatic trigger from the flow doc has a built-in default, and is a valid type", () => {
  const flowDocTriggers = [
    "ADMISSION", "FEE_DUE", "FEE_PAYMENT", "EXAM_SCHEDULE", "EXAM_RESULT", "ATTENDANCE_ALERT",
    "BOOK_DUE_REMINDER", "TRANSPORT_UPDATE", "HOSTEL_ALLOCATION", "PASSWORD_RESET", "ACCOUNT_VERIFICATION",
  ];
  assert.equal(flowDocTriggers.length, 11);
  for (const t of flowDocTriggers) {
    assert.ok(NOTIFICATION_TYPES.includes(t), `${t} must be a valid notification type`);
    const d = TRIGGER_DEFAULTS[t];
    assert.ok(d, `${t} needs a default`);
    assert.ok(d.title && d.message, `${t} needs wording`);
    assert.ok(d.channels.length > 0 && d.channels.every((c) => NOTIFICATION_CHANNELS.includes(c)), `${t} channels valid`);
  }
  assert.ok(NOTIFICATION_TYPES.includes("GENERAL"));
});

test("OTP triggers are EMAIL-only and carry {{otp}} (the person isn't logged in, so IN_APP is useless)", () => {
  for (const t of ["PASSWORD_RESET", "ACCOUNT_VERIFICATION"]) {
    assert.deepEqual(TRIGGER_DEFAULTS[t].channels, ["EMAIL"]);
    assert.ok(TRIGGER_DEFAULTS[t].message.includes("{{otp}}"));
  }
});

test("bulk triggers don't reference per-recipient tokens (one message fans out to many)", () => {
  assert.ok(!TRIGGER_DEFAULTS.EXAM_RESULT.message.includes("{{studentName}}"));
  assert.ok(!TRIGGER_DEFAULTS.EXAM_SCHEDULE.message.includes("{{studentName}}"));
});
