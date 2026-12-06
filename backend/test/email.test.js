import assert from 'node:assert/strict';
import test from 'node:test';
import { notifyAdmin, renderNotificationEmail } from '../src/email.js';
import { Notification, Setting } from '../src/models.js';

test('notification emails use the Manu Resto brand and chosen alert theme', () => {
  const html = renderNotificationEmail({
    subject: 'Urgent · stock alert',
    message: 'A tracked item needs attention.',
    type: 'outOfStock',
  });

  assert.match(html, /Manu's Resto/);
  assert.match(html, /Urgent stock alert/);
  assert.match(html, /color:#B3402F/);
  assert.match(html, /A tracked item needs attention\./);
});

test('notification email content safely formats summary rows and bullet lists', () => {
  const html = renderNotificationEmail({
    subject: '<Daily summary>',
    message: `Today's sales: FCFA 20,000\n\nCustomers owing:\n• A <Customer>: FCFA 4,000`,
    type: 'dailySummary',
  });

  assert.match(html, /&lt;Daily summary&gt;/);
  assert.match(html, /Today&#39;s sales/);
  assert.match(html, /Customers owing<\/h3>/);
  assert.match(html, /A &lt;Customer&gt;/);
  assert.match(html, /<ul /);
});

test('notification emails send to every configured recipient and update history', async () => {
  const originals = {
    findById: Setting.findById,
    create: Notification.create,
    updateOne: Notification.updateOne,
    fetch: globalThis.fetch,
    apiKey: process.env.BREVO_API_KEY,
    senderEmail: process.env.BREVO_SENDER_EMAIL,
  };
  let sentEmail;
  let historyUpdate;
  let createdNotification;

  Setting.findById = () => ({
    lean: async () => ({ adminEmail: 'admin@example.com', notifications: {}, expoPushTokens: [] }),
  });
  Notification.create = async (value) => {
    createdNotification = value;
    return { _id: 'notification-id' };
  };
  Notification.updateOne = async (...args) => { historyUpdate = args; };
  process.env.BREVO_API_KEY = 'test-key';
  process.env.BREVO_SENDER_EMAIL = 'sender@example.com';
  globalThis.fetch = async (_url, options) => {
    sentEmail = JSON.parse(options.body);
    return new Response('', { status: 201 });
  };

  try {
    assert.equal(await notifyAdmin('test', 'Test subject', 'Test message'), true);
    assert.deepEqual(
      sentEmail.to.map(({ email }) => email),
      ['admin@example.com', 'manuslegacy@gmail.com', 'vildashnetwork02@gmail.com'],
    );
    assert.equal(createdNotification.recipient, 'admin@example.com, manuslegacy@gmail.com, vildashnetwork02@gmail.com');
    assert.equal(createdNotification.htmlContent, sentEmail.htmlContent);
    assert.match(createdNotification.htmlContent, /Test message/);
    assert.equal(historyUpdate[0]._id, 'notification-id');
    assert.equal(historyUpdate[1].$set.status, 'sent');
  } finally {
    Setting.findById = originals.findById;
    Notification.create = originals.create;
    Notification.updateOne = originals.updateOne;
    globalThis.fetch = originals.fetch;
    if (originals.apiKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = originals.apiKey;
    if (originals.senderEmail === undefined) delete process.env.BREVO_SENDER_EMAIL;
    else process.env.BREVO_SENDER_EMAIL = originals.senderEmail;
  }
});
