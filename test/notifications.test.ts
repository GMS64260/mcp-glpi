import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GlpiClient } from '../src/glpi-client.js';
import { NOTIFICATION_TOOLS } from '../src/tools/notifications.js';
import { runTool } from '../src/tools/registry.js';

const tool = (name: string) => NOTIFICATION_TOOLS.find((t) => t.name === name)!;
const result = (value: { content: unknown[] }) => JSON.parse((value.content[0] as { text: string }).text);

test('backup traverses pages and keeps raw content and linked ids', async () => {
  const long = '<p>' + 'x'.repeat(5000) + '</p>';
  const client = { http: { request: async (path: string, { query }: { query: URLSearchParams }) => {
    const start = Number(query.get('range')!.split('-')[0]);
    const all = path === 'NotificationTemplateTranslation' ? Array.from({ length: 501 }, (_, i) => ({ id: i + 1, notificationtemplates_id: 3, content_html: long })) : [];
    const data = all.slice(start, start + 500);
    return { data, headers: new Headers(data.length ? { 'content-range': `${start}-${start + data.length - 1}/${all.length}` } : {}) };
  } } } as unknown as GlpiClient;
  const value = result(await runTool(tool('glpi_get_notification_configuration'), { client, options: {} }, {}));
  assert.equal(value.NotificationTemplateTranslation.length, 501);
  assert.equal(value.NotificationTemplateTranslation[500].content_html, long);
  assert.equal(value.NotificationTemplateTranslation[500].notificationtemplates_id, 3);
});

test('backup fails closed on a nonempty page without a total', async () => {
  const client = { http: { request: async () => ({ data: [{ id: 1 }], headers: new Headers() }) } } as unknown as GlpiClient;
  const response = await runTool(tool('glpi_get_notification_configuration'), { client, options: {} }, {});
  assert.equal(response.isError, true);
});

test('replacement validates active notification, exact channel and previous template before writing; restoration uses same operation', async () => {
  const writes: unknown[] = [];
  let active = 1;
  let current = 4;
  const client = {
    getItem: async (type: string) => type === 'Notification' ? { is_active: active, itemtype: 'Ticket' } : { itemtype: 'Ticket' },
    http: { request: async () => ({ data: [{ id: 9, notifications_id: 2, mode: 'mail', notificationtemplates_id: current }, { id: 10, notifications_id: 2, mode: 'browser', notificationtemplates_id: 6 }], headers: new Headers({ 'content-range': '0-1/2' }) }) },
    updateItem: async (...args: unknown[]) => { writes.push(args); current = Number((args[2] as Record<string, unknown>).notificationtemplates_id); },
  } as unknown as GlpiClient;
  const args = { notification_id: 2, association_id: 9, mode: 'mail', expected_template_id: 4, template_id: 5 };
  active = 0;
  assert.equal((await runTool(tool('glpi_set_notification_template'), { client, options: {} }, args)).isError, true);
  active = 1;
  assert.equal((await runTool(tool('glpi_set_notification_template'), { client, options: {} }, { ...args, mode: 'browser' })).isError, true);
  assert.equal((await runTool(tool('glpi_set_notification_template'), { client, options: {} }, { ...args, expected_template_id: 7 })).isError, true);
  assert.equal(writes.length, 0);
  assert.equal((await runTool(tool('glpi_set_notification_template'), { client, options: {} }, args)).isError, undefined);
  assert.deepEqual(writes[0], ['Notification_NotificationTemplate', 9, { notificationtemplates_id: 5 }]);
  assert.equal((await runTool(tool('glpi_set_notification_template'), { client, options: {} }, { ...args, expected_template_id: 5, template_id: 4 })).isError, undefined);
});

test('creation refuses supplied ids and forwards raw translation fields', async () => {
  const writes: unknown[] = [];
  const client = { createItem: async (...args: unknown[]) => { writes.push(args); return { id: 10 }; } } as unknown as GlpiClient;
  const ctx = { client, options: {} };
  assert.equal((await runTool(tool('glpi_create_notification_template'), ctx, { itemtype: 'NotificationTemplate', input: { id: 1, name: 'x', itemtype: 'Ticket' } })).isError, true);
  const input = { notificationtemplates_id: 3, language: 'fr_FR', content_html: '<p>Hello</p>' };
  await runTool(tool('glpi_create_notification_template'), ctx, { itemtype: 'NotificationTemplateTranslation', input });
  assert.deepEqual(writes, [['NotificationTemplateTranslation', input]]);
});
