/**
 * Rules and user authorizations in the generic item tools (PR #23):
 * RuleTicket, RuleMailCollector, RuleRight, RuleCriteria, RuleAction and
 * Profile_User are read by glpi_get_item and written by the generic write
 * tools; GLPI has no trash for them.
 */

import { strict as assert } from 'node:assert';
import { test, mock } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { GlpiClient } from '../src/glpi-client.js';
import { createMcpServer } from '../src/server.js';
import { CONFIG_ITEMTYPES, CREATE_REQUIRED } from '../src/tools/items.js';

interface FetchCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body?: { input: Record<string, unknown> };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

function installFetch(route: (c: FetchCall) => Response | undefined): FetchCall[] {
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
    return route(call) ?? json([]);
  });
  return calls;
}

async function call(name: string, args: Record<string, unknown>) {
  const glpi = new GlpiClient({ url: 'https://glpi.test', userToken: 'u', maxRetries: 0 });
  const server = createMcpServer({ client: glpi });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  await client.close();
  const text = (result.content[0] as { text: string }).text;
  return { result, text, json: () => JSON.parse(text) };
}

const writes = (calls: FetchCall[]) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);

test('every configuration itemtype has its required fields', () => {
  for (const itemtype of CONFIG_ITEMTYPES) assert.ok(CREATE_REQUIRED[itemtype]?.length, itemtype);
});

test('glpi_get_item reads a rule and a user authorization; glpi_list_items does not list them', async () => {
  const calls = installFetch((c) => {
    if (c.path === 'RuleTicket/3') return json({ id: 3, name: 'Route printers', sub_type: 'RuleTicket', is_active: 1 });
    if (c.path === 'Profile_User/8') return json({ id: 8, users_id: 7, profiles_id: 4, entities_id: 0 });
    return undefined;
  });
  assert.equal((await call('glpi_get_item', { itemtype: 'RuleTicket', id: 3 })).json().name, 'Route printers');
  assert.equal((await call('glpi_get_item', { itemtype: 'Profile_User', id: 8, verbose: true })).json().profiles_id, 4);
  assert.ok(calls.some((c) => c.path === 'RuleTicket/3') && calls.some((c) => c.path === 'Profile_User/8'));

  await assert.rejects(() => call('glpi_list_items', { itemtype: 'RuleTicket' }), /Invalid enum value/);
});

test('glpi_create_item on a rule row and an authorization: required fields are checked before GLPI is called', async () => {
  const calls = installFetch((c) => (c.method === 'POST' ? json({ id: 50 }, { status: 201 }) : undefined));

  const incomplete = await call('glpi_create_item', { itemtype: 'RuleCriteria', input: { rules_id: 3, criteria: 'name' } });
  assert.ok(incomplete.result.isError);
  assert.match(incomplete.text, /RuleCriteria: input needs condition, pattern/);
  const noEntity = await call('glpi_create_item', { itemtype: 'Profile_User', input: { users_id: 7, profiles_id: 4 } });
  assert.match(noEntity.text, /Profile_User: input needs entities_id/);
  assert.deepEqual(writes(calls), []);

  await call('glpi_create_item', { itemtype: 'RuleAction', input: { rules_id: 3, action_type: 'assign', field: 'itilcategories_id', value: 12 } });
  // Entity 0 is the root entity: a value, not a missing field.
  await call('glpi_create_item', { itemtype: 'Profile_User', input: { users_id: 7, profiles_id: 4, entities_id: 0 } });
  assert.deepEqual(writes(calls), ['POST RuleAction', 'POST Profile_User']);
  assert.deepEqual(calls.at(-1)!.body!.input, { users_id: 7, profiles_id: 4, entities_id: 0 });
});

test('glpi_delete_item: no trash for rules and authorizations, a purge needs confirm_id', async () => {
  const calls = installFetch((c) => (c.method === 'DELETE' ? json([{ '8': true }]) : undefined));

  const soft = await call('glpi_delete_item', { itemtype: 'Profile_User', id: 8 });
  assert.ok(soft.result.isError);
  assert.match(soft.text, /Profile_User has no trash in GLPI/);
  const unconfirmed = await call('glpi_delete_item', { itemtype: 'RuleTicket', id: 3, purge: true });
  assert.ok(unconfirmed.result.isError);
  assert.deepEqual(writes(calls), []);

  await call('glpi_delete_item', { itemtype: 'Profile_User', id: 8, purge: true, confirm_id: 8 });
  assert.deepEqual(writes(calls), ['DELETE Profile_User/8']);
  assert.equal(calls.at(-1)!.query.get('force_purge'), '1');
});
