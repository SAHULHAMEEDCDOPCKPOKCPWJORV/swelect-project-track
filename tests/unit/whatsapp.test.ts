import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMessages, istTime } from '../../src/server/whatsapp';

const row = (o: Record<string, unknown>) => ({ id: 'x', projectId: 'P', projectName: null, activityId: null, activityName: null, section: null, fieldName: null, oldValue: null, newValue: null, userId: 'u', department: null, timestamp: '2026-12-19T05:55:04.000Z', ...o }) as never;

test('WhatsApp: India time with date', () => {
  assert.equal(istTime('2026-12-19T05:55:04.000Z'), '19-12-2026 11:25:04 AM');
});

test('WhatsApp: only watched accounts, one message each, with date/time, project and the change', () => {
  const msgs = buildMessages([
    row({ action: 'LOGIN', userEmail: 'admin@swelectes.com', fieldName: 'signIn', newValue: 'Email + account password' }),
    row({ action: 'ACTIVITY_UPDATED', userEmail: 'Admin@swelectes.com', projectName: 'Rooftop 2MW MMD', section: 'Solar PV Installation', activityId: 'CUS-043', activityName: 'Module mounting', fieldName: 'progressPercent', oldValue: '40', newValue: '60' }),
    row({ action: 'ACTIVITY_UPDATED', userEmail: 'plan@swelectes.com', projectName: 'X' }),
    row({ action: 'PROJECT_OPENED', userEmail: 'user@swelectes.com', projectName: '3.1 MW ESG', fieldName: 'opened', newValue: 'Project password' }),
  ], ['user@swelectes.com', 'admin@swelectes.com']);
  assert.equal(msgs.length, 2);
  assert.match(msgs[0], /👤 admin@swelectes\.com/);
  assert.match(msgs[0], /🕒 19-12-2026 11:25:04 AM\n🔑 Signed in/);
  assert.match(msgs[0], /✏️ Changed activity\nProject: Rooftop 2MW MMD\nSection: Solar PV Installation\nActivity: CUS-043 Module mounting\nChange: Progress %: 40 → 60/);
  assert.match(msgs[1], /user@swelectes\.com[\s\S]*📂 Opened project\nProject: 3\.1 MW ESG/);
  assert.doesNotMatch(msgs.join(), /plan@|Email \+ account|Project password/);
});

test('WhatsApp: template text is one line', async () => {
  const { oneLine } = await import('../../src/server/whatsapp');
  assert.equal(oneLine('A\n\nB\nC    D\tE'), 'A ‖ B · C D E');
});

test('WhatsApp: sends a template message to the Cloud API', async () => {
  const { sendWhatsApp } = await import('../../src/server/whatsapp');
  const real = globalThis.fetch; let seen: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response('{"messages":[{"id":"x"}]}', { status: 200 }); }) as never;
  try {
    await sendWhatsApp('🔔 SWELECT alert\nAccount: admin@swelectes.com\n\nX', { to: '919876543210', token: 'T', phoneId: '123', template: 'swelect_alert', watch: [] } as never);
    assert.equal(seen!.url, 'https://graph.facebook.com/v25.0/123/messages');
    const b = JSON.parse(String(seen!.init.body));
    assert.equal(b.to, '919876543210'); assert.equal(b.type, 'template'); assert.equal(b.template.name, 'swelect_alert');
    assert.equal(b.template.components[0].parameters[0].text, '🔔 SWELECT alert · Account: admin@swelectes.com ‖ X');
    assert.equal((seen!.init.headers as Record<string, string>).authorization, 'Bearer T');
    globalThis.fetch = (async () => new Response('{"error":{"message":"Template name does not exist"}}', { status: 404 })) as never;
    await assert.rejects(sendWhatsApp('x', { to: '1', token: 'T', phoneId: '1', template: 'nope', watch: [] } as never), /Template name does not exist/);
  } finally { globalThis.fetch = real; }
});

test('WhatsApp: device name for the open alert', async () => {
  const { deviceOf } = await import('../../src/server/whatsapp');
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', true), 'iPhone, installed app');
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', false), 'Windows PC, Chrome');
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 EdgA/131', false), 'Android, Chrome');
});

test('WhatsApp: sends through Green-API when it is set', async () => {
  const { sendWhatsApp } = await import('../../src/server/whatsapp');
  const real = globalThis.fetch; let seen: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response('{"idMessage":"ABC"}', { status: 200 }); }) as never;
  try {
    await sendWhatsApp('hello\nworld', { to: '919876543210', watch: [], greenId: '7103123456', greenToken: 'tok', greenUrl: 'https://7103.api.greenapi.com' } as never);
    assert.equal(seen!.url, 'https://7103.api.greenapi.com/waInstance7103123456/sendMessage/tok');
    assert.deepEqual(JSON.parse(String(seen!.init.body)), { chatId: '919876543210@c.us', message: 'hello\nworld' });
    globalThis.fetch = (async () => new Response('{}', { status: 401 })) as never;
    await assert.rejects(sendWhatsApp('x', { to: '1', watch: [], greenId: '1', greenToken: 't', greenUrl: 'https://api.green-api.com' } as never), /wrong Instance ID or API token/);
  } finally { globalThis.fetch = real; }
});
