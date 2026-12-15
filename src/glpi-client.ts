/**
 * GLPI REST API Client v3.0
 *
 * Thin orchestrator on top of:
 *   - GlpiHttp (unified request layer with re-auth + error structuring)
 *   - GlpiSearch (multi-criteria search, count, fetch_all)
 *   - SearchOptionsCache (/listSearchOptions/{itemtype} catalogue)
 *
 * Domain methods keep their v2 names for compatibility, but their behaviour
 * has been hardened:
 *   - All list endpoints accept `range`, `sort`, `order`, `expand_dropdowns`.
 *   - Reading endpoints default to `expand_dropdowns=true` so foreign-key IDs
 *     come back resolved (technician name, category label, entity, ...).
 *   - Bug fixes from v2 audit: is_active filter, group assignment, stats.
 */

import type { ItilItemtype, ValidationAnswer } from './itil.js';
import { GlpiError, GlpiHttp, GlpiHttpConfig } from './http.js';
import { GlpiSearch, SearchCriterion } from './search.js';
import { SearchOptionsCache } from './search-options.js';

// ============================================================================
// CONFIG / INTERFACES
// ============================================================================

export type GlpiConfig = GlpiHttpConfig;

/**
 * "YYYY-MM-DD HH:MM:SS" in local time.
 *
 * GLPI stores datetimes in its own server timezone and the whole server
 * compares them with local time (see tool-helpers `monthBuckets` and
 * `glpi_list_overdue_tickets`), so a UTC `toISOString()` would write a
 * timestamp shifted by the process offset.
 */
export function formatGlpiDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

export interface GlpiTicket {
  id: number;
  name: string;
  content: string;
  status: number;
  urgency: number;
  priority: number;
  impact: number;
  type: number;
  date: string;
  date_mod: string;
  solvedate?: string;
  closedate?: string;
  users_id_recipient: number;
  users_id_lastupdater: number;
  itilcategories_id: number;
  entities_id: number;
  time_to_resolve?: string;
  actiontime: number;
}

export interface GlpiUser {
  id: number;
  name: string;
  realname: string;
  firstname: string;
  email: string;
  phone: string;
  mobile: string;
  is_active: number;
  locations_id: number;
  profiles_id: number;
}

export interface GlpiGroup {
  id: number;
  name: string;
  completename: string;
  comment: string;
  entities_id: number;
  is_recursive: number;
}

export interface GlpiCategory {
  id: number;
  name: string;
  completename: string;
  itilcategories_id: number;
  level: number;
}

export interface GlpiComputer {
  id: number;
  name: string;
  serial: string;
  otherserial: string;
  contact: string;
  contact_num: string;
  users_id_tech: number;
  groups_id_tech: number;
  comment: string;
  date_mod: string;
  operatingsystems_id: number;
  locations_id: number;
  states_id: number;
  computertypes_id: number;
  manufacturers_id: number;
  computermodels_id: number;
  uuid: string;
  is_deleted: number;
  entities_id: number;
}

export interface GlpiSoftware {
  id: number;
  name: string;
  comment: string;
  locations_id: number;
  users_id_tech: number;
  groups_id_tech: number;
  is_helpdesk_visible: number;
  manufacturers_id: number;
  softwarecategories_id: number;
  is_deleted: number;
  entities_id: number;
}

export interface GlpiProblem {
  id: number;
  name: string;
  content: string;
  status: number;
  urgency: number;
  impact: number;
  priority: number;
  date: string;
  date_mod: string;
  solvedate?: string;
  closedate?: string;
  users_id_recipient: number;
  itilcategories_id: number;
  entities_id: number;
}

export interface GlpiChange {
  id: number;
  name: string;
  content: string;
  status: number;
  urgency: number;
  impact: number;
  priority: number;
  date: string;
  date_mod: string;
  solvedate?: string;
  closedate?: string;
  users_id_recipient: number;
  itilcategories_id: number;
  entities_id: number;
}

export interface GlpiKnowbaseItem {
  id: number;
  name: string;
  answer: string;
  is_faq: number;
  view: number;
  date: string;
  date_mod: string;
  users_id: number;
  /** GLPI 10 and 11. GLPI 12 has no KB categories: they became parent articles (`_parents`). */
  knowbaseitemcategories_id?: number;
  /** GLPI 12: ids of the parent articles. */
  _parents?: number[];
}

export interface GlpiContract {
  id: number;
  name: string;
  num: string;
  contracttypes_id: number;
  begin_date: string;
  duration: number;
  notice: number;
  periodicity: number;
  billing: number;
  comment: string;
  renewal: number;
  entities_id: number;
}

export interface GlpiSupplier {
  id: number;
  name: string;
  suppliertypes_id: number;
  address: string;
  postcode: string;
  town: string;
  state: string;
  country: string;
  website: string;
  phonenumber: string;
  fax: string;
  email: string;
  comment: string;
  entities_id: number;
}

export interface GlpiLocation {
  id: number;
  name: string;
  completename: string;
  locations_id: number;
  address: string;
  postcode: string;
  town: string;
  country: string;
  building: string;
  room: string;
  entities_id: number;
}

export interface GlpiNetworkEquipment {
  id: number;
  name: string;
  ram: string;
  serial: string;
  otherserial: string;
  contact: string;
  contact_num: string;
  users_id_tech: number;
  groups_id_tech: number;
  date_mod: string;
  comment: string;
  locations_id: number;
  networks_id: number;
  networkequipmenttypes_id: number;
  networkequipmentmodels_id: number;
  manufacturers_id: number;
  is_deleted: number;
  entities_id: number;
}

export interface GlpiPrinter {
  id: number;
  name: string;
  serial: string;
  otherserial: string;
  contact: string;
  contact_num: string;
  users_id_tech: number;
  groups_id_tech: number;
  have_serial: number;
  have_parallel: number;
  have_usb: number;
  have_wifi: number;
  have_ethernet: number;
  comment: string;
  date_mod: string;
  locations_id: number;
  printertypes_id: number;
  printermodels_id: number;
  manufacturers_id: number;
  is_deleted: number;
  entities_id: number;
}

export interface GlpiMonitor {
  id: number;
  name: string;
  serial: string;
  otherserial: string;
  contact: string;
  contact_num: string;
  users_id_tech: number;
  groups_id_tech: number;
  comment: string;
  date_mod: string;
  size: number;
  have_micro: number;
  have_speaker: number;
  have_subd: number;
  have_bnc: number;
  have_dvi: number;
  have_pivot: number;
  have_hdmi: number;
  have_displayport: number;
  locations_id: number;
  monitortypes_id: number;
  monitormodels_id: number;
  manufacturers_id: number;
  is_deleted: number;
  entities_id: number;
}

export interface GlpiPhone {
  id: number;
  name: string;
  serial: string;
  otherserial: string;
  contact: string;
  contact_num: string;
  users_id_tech: number;
  groups_id_tech: number;
  comment: string;
  date_mod: string;
  locations_id: number;
  phonetypes_id: number;
  phonemodels_id: number;
  manufacturers_id: number;
  is_deleted: number;
  entities_id: number;
  firmware: string;
  number_line: string;
  have_headset: number;
  have_hp: number;
}

export interface GlpiEntity {
  id: number;
  name: string;
  completename: string;
  entities_id: number;
  level: number;
  comment: string;
  address: string;
  postcode: string;
  town: string;
  country: string;
  website: string;
  phonenumber: string;
  fax: string;
  email: string;
}

export interface GlpiProject {
  id: number;
  name: string;
  code: string;
  priority: number;
  content: string;
  comment: string;
  date: string;
  date_mod: string;
  plan_start_date: string;
  plan_end_date: string;
  real_start_date: string;
  real_end_date: string;
  percent_done: number;
  projectstates_id: number;
  projecttypes_id: number;
  users_id: number;
  groups_id: number;
  entities_id: number;
}

export interface GlpiDocument {
  id: number;
  name: string;
  filename: string;
  filepath: string;
  mime: string;
  date_mod: string;
  comment: string;
  sha1sum: string;
  documentcategories_id: number;
  users_id: number;
  entities_id: number;
}

export interface ItilTaskOptions {
  is_private?: boolean;
  /** Seconds spent. */
  actiontime?: number;
  /** 0 = information, 1 = to do, 2 = done. */
  state?: number;
  users_id_tech?: number;
  groups_id_tech?: number;
  begin?: string;
  end?: string;
}

/** Relation between two tickets, read as "ticket <relation> other ticket". */
export type TicketRelation = 'link' | 'duplicate' | 'child_of' | 'parent_of';

/** GLPI `Ticket_Ticket` constants (LINK_TO, DUPLICATE_WITH, SON_OF, PARENT_OF). */
export const TICKET_LINK_TYPES: Record<TicketRelation, number> = {
  link: 1,
  duplicate: 2,
  child_of: 3,
  parent_of: 4,
};

/** Rows per request when a sub-resource is read whole (getSubItems). */
export const SUB_ITEMS_PAGE = 200;
/** Rows getSubItems reads before giving up. */
export const SUB_ITEMS_MAX = 20_000;

/** Total from a `Content-Range: start-end/total` header, if present. */
export function parseContentRangeTotal(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const match = value.match(/\/(\d+)\s*$/);
  return match ? parseInt(match[1], 10) : undefined;
}

// ============================================================================
// LIST / GET OPTIONS
// ============================================================================

export interface ListOptions {
  /** "START-END" range, e.g. "0-49". Default: "0-49". */
  range?: string;
  /**
   * Sort column. `GET /{itemtype}` sorts by *column name* (e.g. "date_mod"),
   * unlike `search/`, which takes a search-option id. A numeric id is
   * translated to its column through the SearchOptions catalogue in
   * `getItems()`; a string is passed through as-is.
   */
  sort?: number | string;
  order?: 'ASC' | 'DESC';
  is_deleted?: boolean;
  expand_dropdowns?: boolean;
  with_networkports?: boolean;
  with_infocoms?: boolean;
  with_contracts?: boolean;
  with_documents?: boolean;
  with_tickets?: boolean;
  with_problems?: boolean;
  with_changes?: boolean;
  with_logs?: boolean;
  /** Free-text "searchText[field]=value" filters. */
  searchText?: Record<string, string>;
}

export interface GetOptions {
  expand_dropdowns?: boolean;
  with_networkports?: boolean;
  with_infocoms?: boolean;
  with_contracts?: boolean;
  with_documents?: boolean;
  with_tickets?: boolean;
  with_problems?: boolean;
  with_changes?: boolean;
  with_logs?: boolean;
  with_softwares?: boolean;
  with_connections?: boolean;
  with_disks?: boolean;
}

/** One ProjectState row. */
export interface ProjectState {
  id: number;
  name: string;
  is_finished: boolean;
}

// ============================================================================
// CLIENT
// ============================================================================

/** Who the session is: user id (glpiID) and interface of the active profile. */
export interface SessionInfo {
  userId: number;
  interface: 'central' | 'helpdesk';
}

export class GlpiClient {
  readonly http: GlpiHttp;
  readonly search: GlpiSearch;
  readonly searchOptions: SearchOptionsCache;

  /**
   * Profile and entity chosen through changeActiveProfile /
   * changeActiveEntities, restored on every new GLPI session (expired
   * session, or one renewed after a stale ERROR_RIGHT_MISSING).
   */
  private activeProfileId?: number;
  private activeEntity?: { id: number | 'all'; isRecursive: boolean };

  constructor(config: GlpiConfig) {
    this.http = new GlpiHttp(config);
    this.http.onSessionStart = (token) => this.restoreSessionContext(token);
    this.searchOptions = new SearchOptionsCache(this.http);
    // Search rows come back keyed by readable names (see mapRowKeys).
    this.search = new GlpiSearch(this.http, this.searchOptions, () => this.sessionInfo());
  }

  private sessionInfoPromise?: Promise<SessionInfo>;

  /**
   * User id and interface of the session (getFullSession), read once per
   * process and again after a profile change. A failed read (or one without
   * glpiID) is not kept: the next call retries.
   */
  sessionInfo(): Promise<SessionInfo> {
    if (!this.sessionInfoPromise) {
      const pending = this.getFullSession().then((full) => {
        const session = ((full as { session?: Record<string, unknown> } | undefined)?.session ?? {}) as Record<string, unknown>;
        const profile = (session.glpiactiveprofile ?? {}) as Record<string, unknown>;
        const userId = Number(session.glpiID);
        // Without its user the answer is unusable: not kept, like a failure.
        if (!Number.isInteger(userId) || userId <= 0) throw new Error('getFullSession returned no session.glpiID');
        return { userId, interface: profile.interface === 'helpdesk' ? 'helpdesk' : 'central' } as SessionInfo;
      });
      pending.catch(() => {
        if (this.sessionInfoPromise === pending) this.sessionInfoPromise = undefined;
      });
      this.sessionInfoPromise = pending;
    }
    return this.sessionInfoPromise;
  }

  private glpiVersionPromise?: Promise<string | undefined>;

  /**
   * Version of GLPI ("12.0.3"), read once per process from getGlpiConfig;
   * undefined when GLPI does not give one. A failed read is not kept: the
   * next call retries.
   */
  glpiVersion(): Promise<string | undefined> {
    if (!this.glpiVersionPromise) {
      const pending = this.http.request<unknown>('getGlpiConfig').then(({ data }) => {
        const version = (data as { cfg_glpi?: { version?: unknown } } | undefined)?.cfg_glpi?.version;
        return typeof version === 'string' && /^\d+\.\d+/.test(version) ? version : undefined;
      });
      pending.catch(() => {
        if (this.glpiVersionPromise === pending) this.glpiVersionPromise = undefined;
      });
      this.glpiVersionPromise = pending;
    }
    return this.glpiVersionPromise;
  }

  /**
   * Major version of GLPI (10, 11, 12...); undefined when it cannot be read.
   * Callers then send what every version accepts, or let GLPI decide.
   */
  async glpiMajor(): Promise<number | undefined> {
    const version = await this.glpiVersion().catch(() => undefined);
    return version === undefined ? undefined : parseInt(version, 10);
  }

  // ---- session ----

  async initSession() {
    return this.http.initSession();
  }

  async killSession() {
    return this.http.killSession();
  }

  // ---- generic CRUD helpers ----

  private toQuery(o: ListOptions | GetOptions): Record<string, string> {
    // HATEOAS `links` arrays are pure noise for a model: never ask for them.
    const q: Record<string, string> = { get_hateoas: 'false' };
    if ('range' in o && o.range) q.range = o.range;
    if ('sort' in o && o.sort !== undefined) q.sort = String(o.sort);
    if ('order' in o && o.order) q.order = o.order;
    if ('is_deleted' in o && o.is_deleted !== undefined) {
      q.is_deleted = o.is_deleted ? '1' : '0';
    }
    if (o.expand_dropdowns) q.expand_dropdowns = 'true';
    if (o.with_networkports) q.with_networkports = 'true';
    if (o.with_infocoms) q.with_infocoms = 'true';
    if (o.with_contracts) q.with_contracts = 'true';
    if (o.with_documents) q.with_documents = 'true';
    if (o.with_tickets) q.with_tickets = 'true';
    if (o.with_problems) q.with_problems = 'true';
    if (o.with_changes) q.with_changes = 'true';
    if (o.with_logs) q.with_logs = 'true';
    if ('with_softwares' in o && o.with_softwares) q.with_softwares = 'true';
    if ('with_connections' in o && o.with_connections) q.with_connections = 'true';
    if ('with_disks' in o && o.with_disks) q.with_disks = 'true';
    return q;
  }

  /**
   * Translate a `sort` argument for `GET /{itemtype}` into a column name.
   *
   * The list endpoint rejects search-option ids ("sort param is not a field
   * of glpi_changes", HTTP 400), so numeric ids are looked up in the
   * SearchOptions catalogue. Only options of the itemtype's own table can be
   * used: a joined column (requester name, category label, ...) is not a
   * column of `glpi_<itemtype>s` and the endpoint cannot sort on it.
   */
  async resolveSortField(itemtype: string, sort: number | string): Promise<string> {
    if (typeof sort === 'string' && !/^\d+$/.test(sort.trim())) return sort.trim();
    const id = typeof sort === 'number' ? sort : parseInt(sort, 10);
    const catalogue = await this.searchOptions.get(itemtype);
    const option = catalogue.byId.get(id);
    if (!option?.field) {
      throw new Error(`sort: unknown search option ${id} for ${itemtype}; pass a column name instead`);
    }
    const ownTable = option.uid ? option.uid === `${itemtype}.${option.field}` : true;
    if (!ownTable) {
      throw new Error(
        `sort: search option ${id} ("${option.name}") is a joined field, not a column of ${itemtype}; ` +
          'GET /{itemtype} can only sort on its own columns (e.g. "date_mod", "status", "entities_id")'
      );
    }
    return option.field;
  }

  async getItems<T>(itemtype: string, options: ListOptions = {}): Promise<T[]> {
    return (await this.getItemsPage<T>(itemtype, options)).items;
  }

  /**
   * One page of `GET /{itemtype}` plus the total row count, read from the
   * `Content-Range: start-end/total` header (absent when the list is empty).
   */
  async getItemsPage<T>(itemtype: string, options: ListOptions = {}): Promise<{ items: T[]; totalcount: number }> {
    if (options.sort !== undefined) {
      options = { ...options, sort: await this.resolveSortField(itemtype, options.sort) };
    }
    const params = new URLSearchParams(this.toQuery(options));
    if (options.searchText) {
      for (const [k, v] of Object.entries(options.searchText)) {
        params.append(`searchText[${k}]`, v);
      }
    }
    const { data, headers } = await this.http.request<T[]>(itemtype, { query: params });
    const items = Array.isArray(data) ? data : [];
    const total = parseContentRangeTotal(headers.get('content-range'));
    const start = parseInt(String(options.range ?? '0').split('-')[0], 10) || 0;
    return { items, totalcount: total ?? start + items.length };
  }

  async getItem<T>(itemtype: string, id: number, options: GetOptions = {}): Promise<T> {
    // Default expand_dropdowns=true on detail views for human-readable output.
    const opts = { expand_dropdowns: true, ...options };
    const { data } = await this.http.request<T>(`${itemtype}/${id}`, {
      query: this.toQuery(opts),
    });
    return data;
  }

  async createItem(
    itemtype: string,
    payload: Record<string, unknown>
  ): Promise<{ id: number; message?: string }> {
    const { data } = await this.http.request<{ id: number; message?: string } | Array<{ id: number; message?: string }>>(
      itemtype,
      { method: 'POST', json: { input: payload } }
    );
    return Array.isArray(data) ? data[0] : data;
  }

  async updateItem(
    itemtype: string,
    id: number,
    payload: Record<string, unknown>
  ): Promise<boolean> {
    await this.http.request(`${itemtype}/${id}`, {
      method: 'PUT',
      json: { input: payload },
    });
    return true;
  }

  async deleteItem(
    itemtype: string,
    id: number,
    force: boolean = false,
    history: boolean = true
  ): Promise<boolean> {
    const params = new URLSearchParams();
    if (force) params.append('force_purge', '1');
    if (!history) params.append('history', '0');
    await this.http.request(`${itemtype}/${id}`, { method: 'DELETE', query: params });
    return true;
  }

  // ---- TICKETS ----

  async getTickets(options: ListOptions = {}) {
    return this.getItems<GlpiTicket>('Ticket', options);
  }

  async getTicket(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiTicket>('Ticket', id, options);
  }

  async createTicket(ticket: {
    name: string;
    content: string;
    urgency?: number;
    priority?: number;
    impact?: number;
    type?: number;
    itilcategories_id?: number;
    entities_id?: number;
    _users_id_assign?: number;
    _groups_id_assign?: number;
    _users_id_requester?: number;
    _groups_id_requester?: number;
    time_to_resolve?: string;
  }) {
    return this.createItem('Ticket', ticket);
  }

  async updateTicket(id: number, updates: Partial<GlpiTicket>) {
    return this.updateItem('Ticket', id, updates);
  }

  async deleteTicket(id: number, force: boolean = false) {
    return this.deleteItem('Ticket', id, force);
  }

  async addTicketFollowup(ticketId: number, content: string, isPrivate: boolean = false): Promise<{ id: number }> {
    return this.addItilFollowup('Ticket', ticketId, content, isPrivate);
  }

  async addTicketTask(ticketId: number, content: string, options: ItilTaskOptions = {}): Promise<{ id: number }> {
    return this.addItilTask('Ticket', ticketId, content, options);
  }

  async addTicketSolution(ticketId: number, content: string, solutiontypes_id?: number): Promise<{ id: number }> {
    return this.addItilSolution('Ticket', ticketId, content, solutiontypes_id);
  }

  /** Followup (ITILFollowup, polymorphic) on a Ticket, Change or Problem. */
  async addItilFollowup(
    itemtype: ItilItemtype,
    id: number,
    content: string,
    isPrivate: boolean = false
  ): Promise<{ id: number }> {
    return this.createItem('ITILFollowup', {
      itemtype,
      items_id: id,
      content,
      is_private: isPrivate ? 1 : 0,
    });
  }

  /** Task in the itemtype's own table: TicketTask.tickets_id, ChangeTask.changes_id, ProblemTask.problems_id. */
  async addItilTask(
    itemtype: ItilItemtype,
    id: number,
    content: string,
    options: ItilTaskOptions = {}
  ): Promise<{ id: number }> {
    return this.createItem(`${itemtype}Task`, {
      [`${itemtype.toLowerCase()}s_id`]: id,
      content,
      is_private: options.is_private ? 1 : 0,
      actiontime: options.actiontime ?? 0,
      state: options.state ?? 1,
      users_id_tech: options.users_id_tech,
      groups_id_tech: options.groups_id_tech,
      begin: options.begin,
      end: options.end,
    });
  }

  /** Solution (ITILSolution, polymorphic) on a Ticket, Change or Problem. */
  async addItilSolution(
    itemtype: ItilItemtype,
    id: number,
    content: string,
    solutiontypes_id?: number
  ): Promise<{ id: number }> {
    return this.createItem('ITILSolution', {
      itemtype,
      items_id: id,
      content,
      solutiontypes_id: solutiontypes_id ?? 0,
    });
  }

  // ---- ITIL sub-items (shared by Ticket / Change / Problem) ----
  //
  // Each ITIL type keeps its tasks and validations in its own table:
  //   Ticket  -> TicketTask,  TicketValidation
  //   Change  -> ChangeTask,  ChangeValidation
  //   Problem -> ProblemTask, (no validation object in GLPI)
  // Followups and solutions are polymorphic (ITILFollowup / ITILSolution)
  // and are read through the parent item's sub-resource URL.
  // Ids are NOT shared across itemtypes: Ticket #12 and Change #12 are
  // unrelated records, so callers must always name the itemtype.

  /**
   * Every row of a sub-resource (`Ticket/12/ITILFollowup`) or of a filtered
   * list, dropdowns expanded (author/technician names instead of ids),
   * without HATEOAS links.
   *
   * Without a range GLPI answers one page, the "results per page" setting of
   * the account (15 by default, often 50), without saying more exist: until
   * 4.2.0 a long timeline, a project with many tasks or a merge lost the
   * rest silently. Pages of SUB_ITEMS_PAGE are read until the total of
   * `Content-Range` is reached; more than SUB_ITEMS_MAX rows is an error
   * rather than a partial answer.
   */
  async getSubItems(
    path: string,
    options: { expand_dropdowns?: boolean; searchText?: Record<string, string> } = {}
  ): Promise<unknown[]> {
    const rows: unknown[] = [];
    for (let start = 0; ; start += SUB_ITEMS_PAGE) {
      const query = new URLSearchParams({ get_hateoas: 'false', range: `${start}-${start + SUB_ITEMS_PAGE - 1}` });
      if (options.expand_dropdowns !== false) query.set('expand_dropdowns', 'true');
      for (const [k, v] of Object.entries(options.searchText ?? {})) query.append(`searchText[${k}]`, v);
      let page: unknown[];
      let total: number | undefined;
      try {
        const { data, headers } = await this.http.request<unknown[]>(path, { query });
        page = Array.isArray(data) ? data : [];
        total = parseContentRangeTotal(headers.get('content-range'));
      } catch (err) {
        // A page asked past the end (no total in the previous answer): done.
        if (start > 0 && err instanceof GlpiError && err.glpiCode === 'ERROR_RANGE_EXCEED_TOTAL') break;
        throw err;
      }
      rows.push(...page);
      if (page.length === 0) break;
      if (total !== undefined ? rows.length >= total : page.length < SUB_ITEMS_PAGE) break;
      if (rows.length > SUB_ITEMS_MAX) {
        throw new Error(`${path}: more than ${SUB_ITEMS_MAX} rows; read it page by page with glpi_search_v2`);
      }
    }
    return rows;
  }

  async getItilFollowups(itemtype: ItilItemtype, id: number) {
    return this.getSubItems(`${itemtype}/${id}/ITILFollowup`);
  }

  async getItilTasks(itemtype: ItilItemtype, id: number) {
    return this.getSubItems(`${itemtype}/${id}/${itemtype}Task`);
  }

  async getItilSolutions(itemtype: ItilItemtype, id: number) {
    return this.getSubItems(`${itemtype}/${id}/ITILSolution`);
  }

  async getItilValidations(itemtype: ItilItemtype, id: number): Promise<unknown[]> {
    if (itemtype === 'Problem') return []; // GLPI has no ProblemValidation
    const path = `${itemtype}/${id}/${itemtype}Validation`;
    const rows = (await this.getSubItems(path)) as Array<Record<string, unknown>>;
    // GLPI 11+: expand_dropdowns takes items_id_target for a foreign key of a table that does not
    // exist and returns "" in its place. The ids are read again, unexpanded, only when that happened.
    if (rows.some((r) => r?.itemtype_target !== undefined && typeof r.items_id_target !== 'number')) {
      const raw = (await this.getSubItems(path, { expand_dropdowns: false })) as Array<Record<string, unknown>>;
      const targets = new Map(raw.map((r) => [r?.id, r?.items_id_target]));
      for (const r of rows) if (targets.has(r?.id)) r.items_id_target = targets.get(r.id);
    }
    return rows;
  }

  /** Document links (Document_Item rows) of an ITIL object. */
  async getItilDocuments(itemtype: ItilItemtype, id: number) {
    return this.getSubItems(`${itemtype}/${id}/Document_Item`);
  }

  async getTicketFollowups(ticketId: number) {
    return this.getItilFollowups('Ticket', ticketId);
  }

  async getTicketTasks(ticketId: number) {
    return this.getItilTasks('Ticket', ticketId);
  }

  async getTicketSolutions(ticketId: number) {
    return this.getItilSolutions('Ticket', ticketId);
  }

  async getTicketValidations(ticketId: number) {
    return this.getItilValidations('Ticket', ticketId);
  }

  async getChangeTasks(changeId: number) {
    return this.getItilTasks('Change', changeId);
  }

  async getProblemTasks(problemId: number) {
    return this.getItilTasks('Problem', problemId);
  }

  /**
   * Count the rows of a sub-resource (e.g. `Ticket/12/ITILFollowup`) without
   * downloading them: `range=0-0` and read the total from `Content-Range`
   * ("0-0/N"). GLPI omits the header when the list is empty; if it is missing
   * while rows came back, fall back to the length of the full list.
   */
  async countSubItems(path: string): Promise<number> {
    const { data, headers } = await this.http.request<unknown[]>(path, { query: { range: '0-0' } });
    const total = parseContentRangeTotal(headers.get('content-range'));
    if (total !== undefined) return total;
    if (!Array.isArray(data) || data.length === 0) return 0;
    const { data: all } = await this.http.request<unknown[]>(path);
    return Array.isArray(all) ? all.length : 0;
  }

  /** Counts of followups / tasks / solutions (/ validations) of an ITIL object. */
  async countItilChildren(
    itemtype: ItilItemtype,
    id: number,
    withValidations = false
  ): Promise<{ followups: number; tasks: number; solutions: number; validations?: number }> {
    const [followups, tasks, solutions, validations] = await Promise.all([
      this.countSubItems(`${itemtype}/${id}/ITILFollowup`),
      this.countSubItems(`${itemtype}/${id}/${itemtype}Task`),
      this.countSubItems(`${itemtype}/${id}/ITILSolution`),
      withValidations && itemtype !== 'Problem'
        ? this.countSubItems(`${itemtype}/${id}/${itemtype}Validation`)
        : Promise.resolve(undefined),
    ]);
    return { followups, tasks, solutions, ...(validations !== undefined ? { validations } : {}) };
  }

  async getTicketDocuments(ticketId: number) {
    return this.getItilDocuments('Ticket', ticketId);
  }

  /**
   * Add a user and/or a group to a ticket's actors. When both are given, both
   * links are created (Ticket_User then Group_Ticket).
   *
   * `id` is the first link created (user link if any), kept for callers that
   * only expect one id.
   */
  async assignTicket(
    ticketId: number,
    options: {
      users_id?: number;
      groups_id?: number;
      /** 1=requester, 2=assigned, 3=observer */
      type?: number;
    }
  ): Promise<{ id: number; user_link_id?: number; group_link_id?: number }> {
    if (!options.users_id && !options.groups_id) {
      throw new Error('assignTicket requires users_id or groups_id');
    }

    const type = options.type ?? 2;
    let user_link_id: number | undefined;
    let group_link_id: number | undefined;

    if (options.users_id) {
      const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
        'Ticket_User',
        {
          method: 'POST',
          json: { input: { tickets_id: ticketId, users_id: options.users_id, type } },
        }
      );
      user_link_id = (Array.isArray(data) ? data[0] : data)?.id;
    }

    if (options.groups_id) {
      const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
        'Group_Ticket',
        {
          method: 'POST',
          json: { input: { tickets_id: ticketId, groups_id: options.groups_id, type } },
        }
      );
      group_link_id = (Array.isArray(data) ? data[0] : data)?.id;
    }

    return {
      id: (user_link_id ?? group_link_id) as number,
      ...(user_link_id !== undefined ? { user_link_id } : {}),
      ...(group_link_id !== undefined ? { group_link_id } : {}),
    };
  }

  // ---- PROBLEMS ----

  async getProblems(options: ListOptions = {}) {
    return this.getItems<GlpiProblem>('Problem', options);
  }
  async getProblem(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiProblem>('Problem', id, options);
  }
  async createProblem(problem: {
    name: string;
    content: string;
    urgency?: number;
    impact?: number;
    priority?: number;
    itilcategories_id?: number;
    entities_id?: number;
  }) {
    return this.createItem('Problem', problem);
  }
  async updateProblem(id: number, updates: Partial<GlpiProblem>) {
    return this.updateItem('Problem', id, updates);
  }

  // ---- CHANGES ----

  async getChanges(options: ListOptions = {}) {
    return this.getItems<GlpiChange>('Change', options);
  }
  async getChange(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiChange>('Change', id, options);
  }
  async createChange(change: {
    name: string;
    content: string;
    urgency?: number;
    impact?: number;
    priority?: number;
    itilcategories_id?: number;
    entities_id?: number;
  }) {
    return this.createItem('Change', change);
  }
  async updateChange(id: number, updates: Partial<GlpiChange>) {
    return this.updateItem('Change', id, updates);
  }

  // ---- USERS ----

  /**
   * List users through `GET /User` (same row shape with or without the
   * filter; honours range/sort/order). `is_active` is applied as an anchored
   * searchText (`^1$`), which GLPI turns into an exact `LIKE '1'`.
   */
  async getUsers(options: ListOptions & { is_active?: boolean } = {}) {
    const { is_active, ...rest } = options;
    if (is_active === undefined) return this.getItems<GlpiUser>('User', rest);
    return this.getItems<GlpiUser>('User', {
      ...rest,
      searchText: { ...(rest.searchText ?? {}), is_active: is_active ? '^1$' : '^0$' },
    });
  }

  async getUser(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiUser>('User', id, options);
  }

  /**
   * Find a user by exact login. Returns null when nobody matches and throws
   * when several accounts carry that login (ambiguous: use an id instead).
   */
  async getUserByName(name: string): Promise<GlpiUser | null> {
    const login = name.trim();
    if (!login) return null;
    const exact = (users: GlpiUser[]) => {
      // LIKE treats "_" and "%" as wildcards and is case-insensitive: re-check.
      const norm = (u: GlpiUser) => String(u.name ?? '').trim();
      const same = users.filter((u) => norm(u) === login);
      return same.length > 0 ? same : users.filter((u) => norm(u).toLowerCase() === login.toLowerCase());
    };
    let matches = exact(
      await this.getItems<GlpiUser>('User', { range: '0-49', searchText: { name: `^${login}$` } })
    );
    if (matches.length === 0) {
      // GLPI's "$" anchor misses logins stored with trailing spaces: retry
      // with a plain "contains" and compare the trimmed names.
      matches = exact(await this.getItems<GlpiUser>('User', { range: '0-199', searchText: { name: login } }));
    }
    if (matches.length === 0) return null;
    if (matches.length > 1) {
      throw new Error(
        `Several users match the login "${login}" (ids ${matches.map((u) => u.id).join(', ')}); ` +
          'use glpi_get_user with one of these ids'
      );
    }
    return matches[0];
  }

  async createUser(user: {
    name: string;
    password?: string;
    realname?: string;
    firstname?: string;
    email?: string;
    phone?: string;
    mobile?: string;
    profiles_id?: number;
    entities_id?: number;
    is_active?: number;
  }) {
    // GLPI stores addresses in UserEmail rows: a plain `email` field is ignored,
    // `_useremails` creates them along with the user.
    const { email, ...fields } = user;
    return this.createItem('User', email ? { ...fields, _useremails: [email] } : fields);
  }

  async updateUser(id: number, updates: Partial<GlpiUser>) {
    return this.updateItem('User', id, updates);
  }

  // ---- GROUPS ----

  async getGroups(options: ListOptions = {}) {
    return this.getItems<GlpiGroup>('Group', options);
  }
  async getGroup(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiGroup>('Group', id, options);
  }
  async createGroup(group: {
    name: string;
    comment?: string;
    entities_id?: number;
    is_recursive?: number;
    is_requester?: number;
    is_assign?: number;
    is_notify?: number;
  }) {
    return this.createItem('Group', group);
  }
  async addUserToGroup(
    userId: number,
    groupId: number,
    isManager: boolean = false
  ): Promise<{ id: number }> {
    const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
      'Group_User',
      {
        method: 'POST',
        json: {
          input: {
            users_id: userId,
            groups_id: groupId,
            is_manager: isManager ? 1 : 0,
          },
        },
      }
    );
    return Array.isArray(data) ? data[0] : data;
  }

  // ---- COMPUTERS ----

  async getComputers(options: ListOptions = {}) {
    return this.getItems<GlpiComputer>('Computer', options);
  }
  async getComputer(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiComputer>('Computer', id, options);
  }
  async createComputer(computer: Record<string, unknown>) {
    return this.createItem('Computer', computer);
  }
  async updateComputer(id: number, updates: Partial<GlpiComputer>) {
    return this.updateItem('Computer', id, updates);
  }
  async deleteComputer(id: number, force: boolean = false) {
    return this.deleteItem('Computer', id, force);
  }

  // ---- SOFTWARE ----

  async getSoftwares(options: ListOptions = {}) {
    return this.getItems<GlpiSoftware>('Software', options);
  }
  async getSoftware(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiSoftware>('Software', id, options);
  }
  async createSoftware(software: Record<string, unknown>) {
    return this.createItem('Software', software);
  }
  async updateSoftware(id: number, updates: Partial<GlpiSoftware>) {
    return this.updateItem('Software', id, updates);
  }
  async deleteSoftware(id: number, force: boolean = false) {
    return this.deleteItem('Software', id, force);
  }

  // ---- NETWORK EQUIPMENT ----

  async getNetworkEquipments(options: ListOptions = {}) {
    return this.getItems<GlpiNetworkEquipment>('NetworkEquipment', options);
  }
  async getNetworkEquipment(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiNetworkEquipment>('NetworkEquipment', id, options);
  }
  async createNetworkEquipment(equipment: Record<string, unknown>) {
    return this.createItem('NetworkEquipment', equipment);
  }
  async updateNetworkEquipment(id: number, updates: Partial<GlpiNetworkEquipment>) {
    return this.updateItem('NetworkEquipment', id, updates);
  }
  async deleteNetworkEquipment(id: number, force: boolean = false) {
    return this.deleteItem('NetworkEquipment', id, force);
  }

  // ---- PRINTERS / MONITORS / PHONES ----

  async getPrinters(options: ListOptions = {}) {
    return this.getItems<GlpiPrinter>('Printer', options);
  }
  async getPrinter(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiPrinter>('Printer', id, options);
  }
  async createPrinter(printer: Record<string, unknown>) {
    return this.createItem('Printer', printer);
  }
  async updatePrinter(id: number, updates: Partial<GlpiPrinter>) {
    return this.updateItem('Printer', id, updates);
  }
  async deletePrinter(id: number, force: boolean = false) {
    return this.deleteItem('Printer', id, force);
  }

  async getMonitors(options: ListOptions = {}) {
    return this.getItems<GlpiMonitor>('Monitor', options);
  }
  async getMonitor(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiMonitor>('Monitor', id, options);
  }
  async updateMonitor(id: number, updates: Partial<GlpiMonitor>) {
    return this.updateItem('Monitor', id, updates);
  }
  async deleteMonitor(id: number, force: boolean = false) {
    return this.deleteItem('Monitor', id, force);
  }

  async getPhones(options: ListOptions = {}) {
    return this.getItems<GlpiPhone>('Phone', options);
  }
  async getPhone(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiPhone>('Phone', id, options);
  }
  async updatePhone(id: number, updates: Partial<GlpiPhone>) {
    return this.updateItem('Phone', id, updates);
  }
  async deletePhone(id: number, force: boolean = false) {
    return this.deleteItem('Phone', id, force);
  }

  // ---- KNOWLEDGE BASE ----

  async getKnowbaseItems(options: ListOptions = {}) {
    return this.getItems<GlpiKnowbaseItem>('KnowbaseItem', options);
  }
  async getKnowbaseItem(id: number, options: GetOptions = {}) {
    return this.getItem<GlpiKnowbaseItem>('KnowbaseItem', id, options);
  }
  /**
   * `knowbaseitemcategories_id` is for GLPI 10 and 11. GLPI 12 has no KB
   * categories: an article goes under parent articles (`_parents`, ids of
   * KnowbaseItem), and under the root article when none is given.
   */
  async createKnowbaseItem(item: {
    name: string;
    answer: string;
    is_faq?: number;
    knowbaseitemcategories_id?: number;
    _parents?: number[];
  }) {
    return this.createItem('KnowbaseItem', item);
  }

  /**
   * Robust KB search: resolves the "name" field id via SearchOptions instead of
   * hardcoding `6` (which varies across GLPI versions).
   */
  async searchKnowbase(query: string, limit: number = 50): Promise<GlpiKnowbaseItem[]> {
    const fieldId = (await this.searchOptions.resolveField('KnowbaseItem', 'name')) ?? 6;
    const result = await this.search.search<GlpiKnowbaseItem>('KnowbaseItem', {
      criteria: [{ field: fieldId, searchtype: 'contains', value: query }],
      limit,
      expandDropdowns: true,
    });
    return result.data;
  }

  // ---- CONTRACTS / SUPPLIERS / LOCATIONS / ENTITIES / PROJECTS / DOCUMENTS / CATEGORIES ----

  async getContracts(options: ListOptions = {}) { return this.getItems<GlpiContract>('Contract', options); }
  async getContract(id: number, options: GetOptions = {}) { return this.getItem<GlpiContract>('Contract', id, options); }
  async createContract(contract: Record<string, unknown>) { return this.createItem('Contract', contract); }

  async getSuppliers(options: ListOptions = {}) { return this.getItems<GlpiSupplier>('Supplier', options); }
  async getSupplier(id: number, options: GetOptions = {}) { return this.getItem<GlpiSupplier>('Supplier', id, options); }
  async createSupplier(supplier: Record<string, unknown>) { return this.createItem('Supplier', supplier); }

  async getLocations(options: ListOptions = {}) { return this.getItems<GlpiLocation>('Location', options); }
  async getLocation(id: number, options: GetOptions = {}) { return this.getItem<GlpiLocation>('Location', id, options); }
  async createLocation(location: Record<string, unknown>) { return this.createItem('Location', location); }

  async getEntities(options: ListOptions = {}) { return this.getItems<GlpiEntity>('Entity', options); }
  async getEntity(id: number, options: GetOptions = {}) { return this.getItem<GlpiEntity>('Entity', id, options); }

  async getProjects(options: ListOptions = {}) { return this.getItems<GlpiProject>('Project', options); }
  async getProject(id: number, options: GetOptions = {}) { return this.getItem<GlpiProject>('Project', id, options); }
  async createProject(project: Record<string, unknown>) { return this.createItem('Project', project); }
  async updateProject(id: number, updates: Partial<GlpiProject>) { return this.updateItem('Project', id, updates); }

  private projectStates?: { at: number; states: Promise<ProjectState[]> };

  /**
   * ProjectState dropdown (name, is_finished), cached one minute: project and
   * task states are not fixed codes like ITIL statuses, and a client needs
   * `is_finished` to tell open projects from finished ones.
   */
  async getProjectStates(): Promise<ProjectState[]> {
    const cached = this.projectStates;
    if (cached && Date.now() - cached.at < 60_000) return cached.states;
    const states = this.getItems<Record<string, unknown>>('ProjectState', { range: '0-499', expand_dropdowns: false }).then((rows) =>
      rows.map((r) => ({ id: Number(r.id), name: String(r.name ?? ''), is_finished: Number(r.is_finished) === 1 }))
    );
    this.projectStates = { at: Date.now(), states };
    states.catch(() => {
      if (this.projectStates?.states === states) this.projectStates = undefined;
    });
    return states;
  }

  async getDocuments(options: ListOptions = {}) { return this.getItems<GlpiDocument>('Document', options); }
  async getDocument(id: number, options: GetOptions = {}) { return this.getItem<GlpiDocument>('Document', id, options); }

  async getCategories(options: ListOptions = {}) { return this.getItems<GlpiCategory>('ITILCategory', options); }

  // ---- VALIDATIONS ----

  /**
   * Ask a user to approve a ticket. GLPI 10 names the approver
   * `users_id_validate`. GLPI 11 added `itemtype_target` + `items_id_target`
   * and GLPI 12 takes nothing else (there, `users_id_validate` is the user
   * who answered). The form is chosen from the GLPI version; both are sent
   * when it cannot be read, each version keeping the one it knows.
   */
  async addTicketValidation(
    ticketId: number,
    options: {
      users_id_validate: number;
      comment_submission?: string;
      submission_date?: string;
    }
  ): Promise<{ id: number }> {
    const major = await this.glpiMajor();
    const legacy = { users_id_validate: options.users_id_validate };
    const target = { itemtype_target: 'User', items_id_target: options.users_id_validate };
    const approver = major === undefined ? { ...legacy, ...target } : major <= 10 ? legacy : target;
    const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
      'TicketValidation',
      {
        method: 'POST',
        json: {
          input: {
            tickets_id: ticketId,
            ...approver,
            comment_submission: options.comment_submission ?? '',
            // GLPI sets the status itself (WAITING) and stamps submission_date.
            submission_date: options.submission_date ?? formatGlpiDate(new Date()),
          },
        },
      }
    );
    return Array.isArray(data) ? data[0] : data;
  }

  /**
   * Answer a validation of a ticket (default) or of a change, whose ids are
   * separate. status: 3 = accepted, 4 = refused (GLPI wants a comment with a
   * refusal); anything else is refused here, 2 and 3 having meant "granted"
   * and "refused" until 4.2.0.
   */
  async setTicketValidationStatus(
    validationId: number,
    status: ValidationAnswer,
    comment_validation?: string,
    itemtype: 'Ticket' | 'Change' = 'Ticket'
  ): Promise<boolean> {
    if (status !== 3 && status !== 4) throw new Error('validation status must be 3 (accepted) or 4 (refused)');
    const answerer = await this.validationAnswerer(itemtype, validationId);
    await this.http.request(`${itemtype}Validation/${validationId}`, {
      method: 'PUT',
      json: {
        input: {
          id: validationId,
          status,
          comment_validation: comment_validation ?? '',
          validation_date: formatGlpiDate(new Date()),
          ...(answerer === undefined ? {} : { users_id_validate: answerer }),
        },
      },
    });
    return true;
  }

  /**
   * The user to record as the one who answered a validation, or undefined to
   * record none. Since GLPI 11 the approver is a target (a user or a group)
   * and `users_id_validate` is the user who answered: GLPI's own form posts
   * it with the answer, and a validation answered without it reads "granted
   * by" nobody and is not counted as answered (`users_id_validate > 0`). It
   * cannot be added afterwards (an answered validation is only editable by
   * that user). It is sent only when the session user is the target or a
   * member of the target group: GLPI would store it from any account allowed
   * to create validations, even one whose answer it ignores. On GLPI 10 the
   * column is the approver and is never written here.
   */
  private async validationAnswerer(itemtype: 'Ticket' | 'Change', validationId: number): Promise<number | undefined> {
    try {
      const row = await this.getItem<Record<string, unknown>>(`${itemtype}Validation`, validationId, { expand_dropdowns: false });
      const target = Number(row.items_id_target);
      if (row.itemtype_target === 'User') {
        const { userId } = await this.sessionInfo();
        return target === userId ? userId : undefined;
      }
      if (row.itemtype_target === 'Group') {
        const full = (await this.getFullSession()) as { session?: Record<string, unknown> } | undefined;
        const groups = full?.session?.glpigroups;
        const userId = Number(full?.session?.glpiID);
        const member = Array.isArray(groups) && groups.some((g) => Number(g) === target);
        return member && Number.isInteger(userId) && userId > 0 ? userId : undefined;
      }
    } catch {
      // Unreadable validation or session: answer as before, GLPI decides.
    }
    return undefined;
  }

  // ---- DOCUMENT ATTACHMENT ----

  /**
   * Upload a file as a GLPI Document (multipart POST /Document).
   * GLPI matches the file part against the manifest's `_filename` entry,
   * so `filename` must be identical in both parts.
   *
   * To link the document to an item in the same call, pass `itemtype` +
   * `items_id` — GLPI creates the Document_Item itself. This also works for
   * restricted profiles (e.g. Self-Service ticket requesters) that are not
   * allowed to POST Document_Item directly.
   */
  async uploadDocument(options: {
    /** File name as stored in GLPI (e.g. "screenshot.png"). */
    filename: string;
    /** Raw file content. */
    data: Uint8Array;
    /** Document title (defaults to `filename`). */
    name?: string;
    mimeType?: string;
    /** Item to link the document to on creation (e.g. "Ticket"). */
    itemtype?: string;
    items_id?: number;
  }): Promise<{ id: number }> {
    const { filename, data, name, mimeType, itemtype, items_id } = options;
    const manifest = JSON.stringify({
      input: {
        name: name ?? filename,
        _filename: [filename],
        ...(itemtype && items_id ? { itemtype, items_id } : {}),
      },
    });
    const form = new FormData();
    // Append as a plain string field: parts with a filename land in PHP's
    // $_FILES, and GLPI reads the manifest from $_POST.
    form.append('uploadManifest', manifest);
    form.append(
      'filename[0]',
      new Blob([data], { type: mimeType ?? 'application/octet-stream' }),
      filename
    );
    const { data: res } = await this.http.request<{ id: number } | Array<{ id: number }>>(
      'Document',
      { method: 'POST', form }
    );
    return Array.isArray(res) ? res[0] : res;
  }

  /**
   * Attach an existing document (by id) to a ticket via Document_Item.
   * Use this after uploading the file via /Document.
   */
  async attachDocumentToTicket(
    ticketId: number,
    documentId: number
  ): Promise<{ id: number }> {
    const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
      'Document_Item',
      {
        method: 'POST',
        json: {
          input: {
            documents_id: documentId,
            itemtype: 'Ticket',
            items_id: ticketId,
          },
        },
      }
    );
    return Array.isArray(data) ? data[0] : data;
  }

  // ---- SATISFACTION ----

  async getTicketSatisfaction(ticketId: number) {
    return this.getSubItems(`Ticket/${ticketId}/TicketSatisfaction`, { expand_dropdowns: false });
  }

  // ---- LINKS ----

  /**
   * Link two tickets with GLPI's `Ticket_Ticket`. `tickets_id_1` is the
   * subject of the relation: "ticketId <relation> otherTicketId".
   *   link       LINK_TO (1)        ticketId is linked to otherTicketId
   *   duplicate  DUPLICATE_WITH (2) ticketId duplicates otherTicketId
   *   child_of   SON_OF (3)         ticketId is a child of otherTicketId
   *   parent_of  PARENT_OF (4)      ticketId is the parent of otherTicketId
   */
  async linkTickets(
    ticketId: number,
    otherTicketId: number,
    relation: TicketRelation = 'link'
  ): Promise<{ id: number }> {
    const { data } = await this.http.request<{ id: number } | Array<{ id: number }>>(
      'Ticket_Ticket',
      {
        method: 'POST',
        json: {
          input: {
            tickets_id_1: ticketId,
            tickets_id_2: otherTicketId,
            link: TICKET_LINK_TYPES[relation],
          },
        },
      }
    );
    return Array.isArray(data) ? data[0] : data;
  }

  // ---- STATISTICS (F9 fix: use count probes instead of fetching all then filtering) ----

  /**
   * Search-option id of a Ticket column, resolved through the catalogue; the
   * stock GLPI id when the catalogue cannot be read. Same contract as
   * tool-helpers `ticketField`, for the callers that live in the client.
   */
  private async ticketSearchField(ref: string, fallback: number): Promise<number> {
    try {
      return (await this.searchOptions.resolveField('Ticket', ref)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  async getTicketStats(filters: {
    entity_id?: number;
    date_from?: string;
    date_to?: string;
  } = {}): Promise<{
    total: number;
    new: number;
    processing: number;
    pending: number;
    solved: number;
    closed: number;
  }> {
    // Resolved, not hardcoded: a renumbered search option would report zeros.
    const [statusField, entityField, dateField] = await Promise.all([
      this.ticketSearchField('Ticket.status', 12),
      this.ticketSearchField('Ticket.Entity.completename', 80),
      this.ticketSearchField('Ticket.date', 15),
    ]);
    const baseCriteria: SearchCriterion[] = [];
    if (filters.entity_id !== undefined) {
      baseCriteria.push({ field: entityField, searchtype: 'equals', value: filters.entity_id, link: 'AND' });
    }
    if (filters.date_from) {
      baseCriteria.push({ field: dateField, searchtype: 'morethan', value: filters.date_from, link: 'AND' });
    }
    if (filters.date_to) {
      baseCriteria.push({ field: dateField, searchtype: 'lessthan', value: filters.date_to, link: 'AND' });
    }

    const counts: Record<string, number> = {};
    for (const [label, statusId] of Object.entries({
      new: 1,
      processing_assigned: 2,
      processing_planned: 3,
      pending: 4,
      solved: 5,
      closed: 6,
    })) {
      const criteria: SearchCriterion[] = [
        { field: statusField, searchtype: 'equals', value: statusId },
        ...baseCriteria.map((c, i) => ({ ...c, link: i === 0 ? 'AND' as const : c.link })),
      ];
      counts[label] = await this.search.count('Ticket', criteria);
    }

    const total = await this.search.count(
      'Ticket',
      baseCriteria.length > 0 ? baseCriteria : []
    );

    return {
      total,
      new: counts.new ?? 0,
      processing: (counts.processing_assigned ?? 0) + (counts.processing_planned ?? 0),
      pending: counts.pending ?? 0,
      solved: counts.solved ?? 0,
      closed: counts.closed ?? 0,
    };
  }

  async getAssetStats(): Promise<{
    computers: number;
    monitors: number;
    printers: number;
    networkEquipments: number;
    phones: number;
    softwares: number;
  }> {
    const [computers, monitors, printers, networkEquipments, phones, softwares] =
      await Promise.all([
        this.search.count('Computer'),
        this.search.count('Monitor'),
        this.search.count('Printer'),
        this.search.count('NetworkEquipment'),
        this.search.count('Phone'),
        this.search.count('Software'),
      ]);
    return { computers, monitors, printers, networkEquipments, phones, softwares };
  }

  // ---- SESSION INFO ----

  async getMyProfiles() {
    const { data } = await this.http.request<unknown[]>('getMyProfiles');
    return data ?? [];
  }
  async getActiveProfile() {
    const { data } = await this.http.request<unknown>('getActiveProfile');
    return data;
  }
  async getMyEntities() {
    const { data } = await this.http.request<unknown[]>('getMyEntities');
    return data ?? [];
  }
  async getFullSession() {
    const { data } = await this.http.request<unknown>('getFullSession');
    return data;
  }

  /** Switch the active entity of the (process-wide) session; 'all' = every entity of the profile. */
  async changeActiveEntities(entitiesId: number | 'all', isRecursive = false): Promise<void> {
    await this.http.request('changeActiveEntities', {
      method: 'POST',
      json: { entities_id: entitiesId, is_recursive: isRecursive },
    });
    this.activeEntity = { id: entitiesId, isRecursive };
  }

  /** Switch the active profile of the (process-wide) session. */
  async changeActiveProfile(profilesId: number): Promise<void> {
    await this.http.request('changeActiveProfile', {
      method: 'POST',
      json: { profiles_id: profilesId },
    });
    this.activeProfileId = profilesId;
    // GLPI resets the active entities when the profile changes.
    this.activeEntity = undefined;
    // The interface (central / helpdesk) may have changed with it.
    this.sessionInfoPromise = undefined;
  }

  /**
   * Re-apply the chosen profile, then entity, to a new session. Sent with the
   * new token explicitly (noSession): this runs inside initSession, so the
   * calls must not wait for a session or trigger another re-authentication.
   */
  private async restoreSessionContext(token: string): Promise<void> {
    if (this.activeProfileId !== undefined) {
      await this.http.request('changeActiveProfile', {
        method: 'POST',
        json: { profiles_id: this.activeProfileId },
        noSession: true,
        sessionToken: token,
      });
    }
    if (this.activeEntity) {
      await this.http.request('changeActiveEntities', {
        method: 'POST',
        json: { entities_id: this.activeEntity.id, is_recursive: this.activeEntity.isRecursive },
        noSession: true,
        sessionToken: token,
      });
    }
  }
}
