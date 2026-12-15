/**
 * GLPI 12 (issue #24), through the real McpServer and a fake GLPI that gives
 * its version in getGlpiConfig:
 * - a validation names its approver with itemtype_target + items_id_target
 *   (GLPI 12 refuses users_id_validate alone, GLPI 10 knows nothing else);
 * - knowledge base categories are gone, an article goes under parent articles;
 * - search rows: the parent column, and GLPI's "__NULL__".
 */

import { strict as assert } from 'node:assert';
import { test, mock } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { GlpiClient } from '../src/glpi-client.js';
import { GlpiHttp } from '../src/http.js';
import { mapRowKeys } from '../src/search.js';
import { SearchOptionsCache } from '../src/search-options.js';
import { createMcpServer } from '../src/server.js';
import { timelineEntry } from '../src/tools/tickets.js';

interface FetchCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body?: { input: Record<string, unknown> };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

/** A GLPI of the given version (undefined: getGlpiConfig fails), answering every POST with id 50. */
function installGlpi(version: string | undefined, route: (c: FetchCall) => Response | undefined = () => undefined): FetchCall[] {
  const calls: FetchCall[] = [];
  // @ts-expect-error overriding global fetch
  global.fetch = mock.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/apirest\.php\//, '');
    if (path === 'initSession') return json({ session_token: 's' });
    const call: FetchCall = {
      method: init?.method ?? 'GET',
      path,
      query: u.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    if (path === 'getGlpiConfig') {
      return version === undefined ? json(['ERROR_RIGHT_MISSING', 'no'], { status: 403 }) : json({ cfg_glpi: { version, language: 'fr_FR' } });
    }
    return route(call) ?? (call.method === 'POST' ? json({ id: 50 }, { status: 201 }) : json([]));
  });
  return calls;
}

const glpiClient = () => new GlpiClient({ url: 'https://glpi.test', userToken: 'u', maxRetries: 0 });

async function call(name: string, args: Record<string, unknown>) {
  const server = createMcpServer({ client: glpiClient() });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  await client.close();
  const text = (result.content[0] as { text: string }).text;
  return { result, text, json: () => JSON.parse(text) };
}

const posted = (calls: FetchCall[], path: string) => calls.find((c) => c.method === 'POST' && c.path === path)?.body?.input;

// ---- version -------------------------------------------------------------------

test('glpiVersion is read once from getGlpiConfig; a failed read is retried, not kept', async () => {
  const calls = installGlpi('12.0.3');
  const client = glpiClient();
  assert.equal(await client.glpiVersion(), '12.0.3');
  assert.equal(await client.glpiMajor(), 12);
  assert.equal(calls.filter((c) => c.path === 'getGlpiConfig').length, 1);

  const failing = installGlpi(undefined);
  const blind = glpiClient();
  assert.equal(await blind.glpiMajor(), undefined);
  assert.equal(await blind.glpiMajor(), undefined);
  assert.equal(failing.filter((c) => c.path === 'getGlpiConfig').length, 2);
});

test('glpi_get_session_info gives the GLPI version', async () => {
  installGlpi('12.0.3', (c) => (c.path === 'getFullSession' ? json({ session: { glpiID: 7, glpiname: 'tech' } }) : json({})));
  assert.equal((await call('glpi_get_session_info', {})).json().glpi_version, '12.0.3');
});

// ---- validations ------------------------------------------------------------------

test('glpi_add_ticket_validation: the approver is a target on GLPI 11 and 12, users_id_validate on GLPI 10', async () => {
  for (const version of ['12.0.3', '11.0.14']) {
    const calls = installGlpi(version);
    const out = (await call('glpi_add_ticket_validation', { ticket_id: 7, users_id_validate: 3, comment_submission: 'ok?' })).json();
    assert.equal(out.validation_id, 50);
    const input = posted(calls, 'TicketValidation')!;
    assert.equal(input.itemtype_target, 'User', version);
    assert.equal(input.items_id_target, 3, version);
    // On these versions users_id_validate is the user who answered: not written at creation.
    assert.ok(!('users_id_validate' in input), version);
    assert.equal(input.tickets_id, 7);
    assert.equal(input.comment_submission, 'ok?');
  }

  const old = installGlpi('10.0.25');
  await call('glpi_add_ticket_validation', { ticket_id: 7, users_id_validate: 3 });
  const input = posted(old, 'TicketValidation')!;
  assert.equal(input.users_id_validate, 3);
  assert.ok(!('itemtype_target' in input) && !('items_id_target' in input));
});

test('glpi_add_ticket_validation: without a readable version both forms are sent', async () => {
  const calls = installGlpi(undefined);
  await call('glpi_add_ticket_validation', { ticket_id: 7, users_id_validate: 3 });
  const input = posted(calls, 'TicketValidation')!;
  assert.equal(input.users_id_validate, 3);
  assert.equal(input.itemtype_target, 'User');
  assert.equal(input.items_id_target, 3);
});

test('a timeline validation shows its target (GLPI 11+), and still the GLPI 10 approver', () => {
  const v12 = timelineEntry('validation', { id: 2, users_id: 7, users_id_validate: 0, itemtype_target: 'Group', items_id_target: 4, status: 2, submission_date: '2026-12-15 10:00:00' }, {});
  assert.equal(v12.itemtype_target, 'Group');
  assert.equal(v12.items_id_target, 4);
  assert.equal(v12.status_label, 'Waiting');
  const v10 = timelineEntry('validation', { id: 2, users_id: 7, users_id_validate: 3, status: 3 }, {});
  assert.equal(v10.users_id_validate, 3);
  assert.ok(!('itemtype_target' in v10));
});

test('the timeline reads the target ids again when expand_dropdowns blanked them (GLPI 11+)', async () => {
  // Seen on a live GLPI 12.0.3: items_id_target comes back "" with expand_dropdowns.
  const calls = installGlpi('12.0.3', (c) => {
    if (c.path !== 'Ticket/7/TicketValidation') return undefined;
    const expanded = c.query.get('expand_dropdowns') === 'true';
    return json([
      { id: 2, users_id: expanded ? 'tech' : 7, users_id_validate: 0, itemtype_target: 'User', items_id_target: expanded ? '' : 3, status: 2, submission_date: '2026-12-15 10:00:00' },
    ]);
  });
  const row = (await call('glpi_get_ticket_timeline', { id: 7, kinds: ['validation'] })).json().timeline[0];
  assert.deepEqual([row.itemtype_target, row.items_id_target, row.users_id], ['User', 3, 'tech']);
  assert.equal(calls.filter((c) => c.path === 'Ticket/7/TicketValidation').length, 2);

  // GLPI 10 has no target: one read.
  const old = installGlpi('10.0.25', (c) => (c.path === 'Ticket/7/TicketValidation' ? json([{ id: 2, users_id: 'tech', users_id_validate: 'boss', status: 2 }]) : undefined));
  await call('glpi_get_ticket_timeline', { id: 7, kinds: ['validation'] });
  assert.equal(old.filter((c) => c.path === 'Ticket/7/TicketValidation').length, 1);
});

/** A GLPI whose validation 5 has the given row, and whose session user is 7, member of group 4. */
function answering(row: Record<string, unknown>) {
  const stored: Record<string, unknown> = { id: 5, status: 2, ...row };
  return installGlpi('12.0.3', (c) => {
    if (c.path === 'getFullSession') return json({ session: { glpiID: 7, glpigroups: [4], glpiactiveprofile: { interface: 'central' } } });
    if (c.path !== 'TicketValidation/5') return undefined;
    if (c.method === 'PUT') {
      Object.assign(stored, c.body!.input);
      return json([{ '5': true }]);
    }
    return json(stored);
  });
}
const answerSent = (calls: FetchCall[]) => calls.find((c) => c.method === 'PUT' && c.path === 'TicketValidation/5')!.body!.input;

test('glpi_set_validation_status records who answered (GLPI 11+), only for the target itself', async () => {
  // Without users_id_validate GLPI 11 and 12 show "granted by" nobody and do not count the answer.
  const mine = answering({ itemtype_target: 'User', items_id_target: 7, users_id_validate: 0 });
  const out = (await call('glpi_set_validation_status', { validation_id: 5, status: 'accepted' })).json();
  assert.equal(out.verified, true);
  assert.equal(answerSent(mine).users_id_validate, 7);

  const myGroup = answering({ itemtype_target: 'Group', items_id_target: 4, users_id_validate: 0 });
  await call('glpi_set_validation_status', { validation_id: 5, status: 'accepted' });
  assert.equal(answerSent(myGroup).users_id_validate, 7);

  // Somebody else's validation, another group: GLPI would store the column even while ignoring the answer.
  for (const row of [{ itemtype_target: 'User', items_id_target: 3 }, { itemtype_target: 'Group', items_id_target: 9 }]) {
    const other = answering({ ...row, users_id_validate: 0 });
    await call('glpi_set_validation_status', { validation_id: 5, status: 'accepted' });
    assert.ok(!('users_id_validate' in answerSent(other)), JSON.stringify(row));
  }

  // GLPI 10: users_id_validate is the approver, never rewritten.
  const v10 = answering({ users_id_validate: 7 });
  await call('glpi_set_validation_status', { validation_id: 5, status: 'refused', comment_validation: 'No' });
  assert.deepEqual(Object.keys(answerSent(v10)).sort(), ['comment_validation', 'id', 'status', 'validation_date']);
});

// ---- knowledge base -----------------------------------------------------------------

test('KB searches ask GLPI for the articles without target too (unpublished), other itemtypes do not', async () => {
  // GLPI hides them from its search otherwise: an article just created, and the parent
  // articles GLPI 12 made of the categories, were not found.
  const calls = installGlpi('12.0.3', (c) => (c.path.startsWith('search/') ? json({ totalcount: 0, count: 0, data: [] }) : json({})));
  await call('glpi_search_knowbase', { query: 'vpn' });
  await call('glpi_search_v2', { itemtype: 'Computer' });
  assert.equal(calls.find((c) => c.path === 'search/KnowbaseItem')!.query.get('unpublished'), '1');
  assert.equal(calls.find((c) => c.path === 'search/Computer')!.query.get('unpublished'), null);
});

test('glpi_create_knowbase_item on GLPI 12: parent_id becomes _parents, a category is refused with the way out', async () => {
  const calls = installGlpi('12.0.3');
  const out = (await call('glpi_create_knowbase_item', { name: 'VPN', answer: '<p>How</p>', parent_id: 4 })).json();
  assert.equal(out.id, 50);
  assert.deepEqual(posted(calls, 'KnowbaseItem'), { name: 'VPN', answer: '<p>How</p>', is_faq: 0, _parents: [4] });

  // No parent: GLPI puts the article under its root article. "No category" (0) is not an error.
  const bare = installGlpi('12.0.3');
  await call('glpi_create_knowbase_item', { name: 'VPN', answer: 'How', knowbaseitemcategories_id: 0 });
  assert.deepEqual(posted(bare, 'KnowbaseItem'), { name: 'VPN', answer: 'How', is_faq: 0 });

  const refused = installGlpi('12.0.3');
  const err = await call('glpi_create_knowbase_item', { name: 'VPN', answer: 'How', knowbaseitemcategories_id: 3 });
  assert.ok(err.result.isError);
  assert.match(err.text, /GLPI 12 has no knowledge base categories/);
  assert.match(err.text, /parent_id/);
  assert.equal(posted(refused, 'KnowbaseItem'), undefined);
});

test('glpi_create_knowbase_item on GLPI 11 and 10: the category is sent, parent_id is refused', async () => {
  for (const version of ['11.0.14', '10.0.25']) {
    const calls = installGlpi(version);
    await call('glpi_create_knowbase_item', { name: 'VPN', answer: 'How', is_faq: true, knowbaseitemcategories_id: 3 });
    assert.deepEqual(posted(calls, 'KnowbaseItem'), { name: 'VPN', answer: 'How', is_faq: 1, knowbaseitemcategories_id: 3 }, version);

    const refused = installGlpi(version);
    const err = await call('glpi_create_knowbase_item', { name: 'VPN', answer: 'How', parent_id: 4 });
    assert.ok(err.result.isError, version);
    assert.match(err.text, /parent_id needs GLPI 12/);
    assert.equal(posted(refused, 'KnowbaseItem'), undefined);
  }
});

test('glpi_create_knowbase_item without a readable version sends what it was given', async () => {
  const calls = installGlpi(undefined);
  await call('glpi_create_knowbase_item', { name: 'VPN', answer: 'How', parent_id: 4 });
  assert.deepEqual(posted(calls, 'KnowbaseItem'), { name: 'VPN', answer: 'How', is_faq: 0, _parents: [4] });
});

// ---- search rows --------------------------------------------------------------------

// Option 79 as a live GLPI 12.0.3 and a GLPI 11 give it.
const KB_12 = {
  1: { name: 'Subject', table: 'glpi_knowbaseitems', field: 'name', uid: 'KnowbaseItem.name' },
  2: { name: 'ID', table: 'glpi_knowbaseitems', field: 'id', uid: 'KnowbaseItem.id' },
  79: { name: 'Parent article', table: 'glpi_knowbaseitems_knowbaseitems', field: 'knowbaseitems_id_parent', uid: 'KnowbaseItem.KnowbaseItem_KnowbaseItem.knowbaseitems_id_parent' },
  131: { name: 'Associated item types', table: 'glpi_knowbaseitems_items', field: 'itemtype', uid: 'KnowbaseItem.KnowbaseItem_Item.itemtype' },
};
const KB_11 = {
  ...KB_12,
  79: { name: 'Category', table: 'glpi_knowbaseitemcategories', field: 'completename', uid: 'KnowbaseItem.KnowbaseItemCategory.completename' },
};

async function kbCatalogue(options: Record<number, unknown>) {
  // @ts-expect-error overriding global fetch
  global.fetch = mock.fn(async (url: string) => (url.endsWith('/initSession') ? json({ session_token: 's' }) : json(options)));
  return new SearchOptionsCache(new GlpiHttp({ url: 'https://glpi.test', userToken: 'u' })).get('KnowbaseItem');
}

test('KB search rows: "parents" on GLPI 12, the category key of GLPI 11 unchanged, "__NULL__" read as null', async () => {
  const rows12 = mapRowKeys('KnowbaseItem', [{ 2: 1, 1: 'Out of office', 79: '2', 131: '__NULL__' }], await kbCatalogue(KB_12));
  assert.deepEqual(rows12[0], { id: 1, name: 'Out of office', parents: '2', knowbaseitem_item_itemtype: null });

  const rows11 = mapRowKeys('KnowbaseItem', [{ 2: 1, 1: 'Out of office', 79: 'Mail > Outlook' }], await kbCatalogue(KB_11));
  assert.deepEqual(rows11[0], { id: 1, name: 'Out of office', knowbaseitemcategory_completename: 'Mail > Outlook' });
});
