import { z } from 'zod';
import { ArgumentError } from '../errors.js';
import type { GlpiClient } from '../glpi-client.js';
import { text } from '../output.js';
import { id } from './common.js';
import { defineTool, type ToolDef } from './registry.js';

type Row = Record<string, unknown>;
const numberId = (value: unknown) => typeof value === 'number' ? value : Number(value);
const invalid = (message: string) => new ArgumentError(message);

/** Require an authoritative total: a partial backup must never look complete. */
async function readAll(client: GlpiClient, path: string): Promise<Row[]> {
  const rows: Row[] = [];
  let expected: number | undefined;
  for (;;) {
    const start = rows.length;
    const query = new URLSearchParams({ range: `${start}-${start + 499}`, get_hateoas: 'false', expand_dropdowns: 'false' });
    const { data, headers } = await client.http.request<unknown>(path, { query });
    if (!Array.isArray(data)) throw new Error(`${path}: invalid list response`);
    const range = headers.get('content-range');
    const match = range?.match(/^(?:\w+\s+)?(\d+)-(\d+)\/(\d+)$/);
    if (!match) {
      if (start === 0 && data.length === 0) return [];
      throw new Error(`${path}: missing or invalid Content-Range; cannot guarantee a complete backup`);
    }
    const total = Number(match[3]);
    if (Number(match[1]) !== start || Number(match[2]) !== start + data.length - 1 || (expected !== undefined && total !== expected)) throw new Error(`${path}: inconsistent pagination; retry the backup`);
    expected = total;
    if (!data.length || rows.length + data.length > total) throw new Error(`${path}: incomplete or inconsistent pagination`);
    rows.push(...data as Row[]);
    if (rows.length === total) return rows;
  }
}

const snapshot = defineTool({
  name: 'glpi_get_notification_configuration', title: 'Get notification configuration', toolset: 'admin',
  description: 'Read raw notification templates, translations, notifications, recipients and channel associations for backup. All accessible pages are included.',
  inputSchema: {},
  handler: async ({ client }) => {
    const types = ['NotificationTemplate', 'NotificationTemplateTranslation', 'Notification', 'NotificationTarget', 'Notification_NotificationTemplate'] as const;
    const rows = await Promise.all(types.map((type) => readAll(client, type)));
    return text(Object.fromEntries(types.map((type, i) => [type, rows[i]])));
  },
});

const create = defineTool({
  name: 'glpi_create_notification_template', title: 'Create a notification template or translation', toolset: 'admin',
  description: 'Create a new template or translation from raw GLPI fields; existing templates are never overwritten.',
  inputSchema: {
    itemtype: z.enum(['NotificationTemplate', 'NotificationTemplateTranslation']).describe('GLPI object type'),
    input: z.record(z.unknown()).describe('Raw GLPI fields; omit id'),
  },
  handler: async ({ client }, a) => {
    if ('id' in a.input) throw invalid('input must not contain id');
    if (a.itemtype === 'NotificationTemplate' && (typeof a.input.name !== 'string' || !a.input.name.trim() || typeof a.input.itemtype !== 'string' || !a.input.itemtype.trim())) throw invalid('template requires name and itemtype');
    if (a.itemtype === 'NotificationTemplateTranslation' && (!Number.isInteger(numberId(a.input.notificationtemplates_id)) || numberId(a.input.notificationtemplates_id) < 1)) throw invalid('translation requires notificationtemplates_id');
    return text(await client.createItem(a.itemtype, a.input));
  },
});

const replace = defineTool({
  name: 'glpi_set_notification_template', title: 'Replace a notification channel template', toolset: 'admin',
  description: 'Replace one existing association on an active notification. Supply its current template id to detect stale backups; use the same operation to restore it.',
  annotations: { destructiveHint: true, idempotentHint: false },
  inputSchema: {
    notification_id: id(), association_id: id(),
    mode: z.string().min(1).describe('Exact GLPI channel'),
    expected_template_id: id('Current template id from backup'),
    template_id: id('Replacement template id'),
  },
  handler: async ({ client }, a) => {
    const notification = await client.getItem<Row>('Notification', a.notification_id, { expand_dropdowns: false });
    if (numberId(notification.is_active) !== 1) throw invalid('notification is not active; no changes made');
    const rows = await readAll(client, `Notification/${a.notification_id}/Notification_NotificationTemplate`);
    const matching = rows.filter((row) => numberId(row.id) === a.association_id && numberId(row.notifications_id) === a.notification_id && row.mode === a.mode);
    if (matching.length !== 1 || numberId(matching[0].notificationtemplates_id) !== a.expected_template_id) throw invalid('association, channel or expected template does not match; no changes made');
    const template = await client.getItem<Row>('NotificationTemplate', a.template_id, { expand_dropdowns: false });
    if (!template || template.itemtype !== notification.itemtype) throw invalid('template itemtype does not match notification; no changes made');
    if (a.template_id !== a.expected_template_id) {
      await client.updateItem('Notification_NotificationTemplate', a.association_id, { notificationtemplates_id: a.template_id });
    }
    return text({ notification_id: a.notification_id, association_id: a.association_id, mode: a.mode, previous_template_id: a.expected_template_id, template_id: a.template_id });
  },
});

export const NOTIFICATION_TOOLS: ToolDef[] = [snapshot, create, replace];
