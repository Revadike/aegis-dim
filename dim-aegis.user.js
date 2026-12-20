// ==UserScript==
// @name         DIM Aegis Overlay
// @namespace    Revadike
// @author       Revadike
// @version      1.5.0
// @description  Overlays Aegis weapon tier list data on DIM item popups
// @match        https://app.destinyitemmanager.com/*
// @match        https://beta.destinyitemmanager.com/*
// @match        https://pr.destinyitemmanager.com/*
// @downloadURL  https://raw.githubusercontent.com/Revadike/aegis-dim/master/dim-aegis.user.js
// @updateURL    https://raw.githubusercontent.com/Revadike/aegis-dim/master/dim-aegis.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_info
// @grant        GM_registerMenuCommand
// @connect      docs.google.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const SCRIPT_VERSION = GM_info?.script?.version || '0';
  const SHEET_ID = '1JM-0SlxVDAi-C6rGVlLxa-J1WGewEeL8Qvq4htWZHhY';
  const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const MAX_FETCH_RETRIES = 2;
  const AEGIS_ATTR = 'data-dim-aegis';
  const SECTION_STATE_PREFIX = 'aegis_section_open_';

  const ALL_TABS = [
    'Autos', 'Bows', 'HCs', 'Pulses', 'Scouts', 'Sidearms', 'SMGs',
    'BGLs', 'Fusions', 'Glaives', 'Shotguns', 'Snipers',
    'Rocket Sidearms', 'Traces', 'HGLs', 'LFRs', 'LMGs', 'Rockets',
    'Swords', 'Other',
  ];

  const ARCHETYPES_TAB = 'Archetypes';

  const ENERGY_TYPES = ['Kinetic', 'Stasis', 'Solar', 'Arc', 'Void', 'Strand'];
  const ENERGY_TYPES_LC = ENERGY_TYPES.map((e) => e.toLowerCase());

  const logError = (context, error) => {
    console.error(`[DIM Aegis] ${context}`, error);
  };

  /**
   * When the popup's element/frame clearly differs from the only version the
   * sheet ranks (re-issues such as the Micro-Missile High Albedo, Chrysura Melo,
   * Spare Rations), hide that version's rank/notes/perks instead of showing another
   * weapon's data. Toggle from the userscript menu.
   */
  const hideMismatchedVersions = () => GM_getValue('aegis_hide_mismatched', true) !== false;

  const warnedOnce = new Set();
  const warnOnce = (key, ...args) => {
    if (warnedOnce.has(key)) return;
    warnedOnce.add(key);
    console.warn('[DIM Aegis]', ...args);
  };

  const clearSheetCache = () => {
    for (const tab of [...ALL_TABS, ARCHETYPES_TAB]) {
      GM_setValue(`aegis_data_${tab}`, null);
      GM_setValue(`aegis_ts_${tab}`, 0);
    }
  };

  // Invalidate cached sheet data when script version changes
  if (GM_getValue('aegis_version', null) !== SCRIPT_VERSION) {
    clearSheetCache();
    GM_setValue('aegis_version', SCRIPT_VERSION);
  }

  GM_addStyle(`
    .aegis-badges {
      display: inline-flex;
      gap: 4px;
      align-items: center;
      vertical-align: middle;
      margin-left: 5px;
    }
    .aegis-badge {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 10px;
      font-weight: 700;
      line-height: 1.7;
      white-space: nowrap;
    }
    .aegis-badge-tier {
      background: var(--theme-accent-primary, #e8a534);
      color: #000;
    }
    .aegis-badge-rank {
      background: var(--theme-button-bg, #fff3);
      color: var(--theme-text, #fff);
    }
    .aegis-note {
      padding: 3px 8px 3px 10px;
      margin: 2px 0;
      border-left: 2px solid var(--theme-accent-primary, #e8a534);
      color: var(--theme-text-secondary, #aaa);
      font-size: 11px;
      line-height: 1.5;
    }
    .aegis-note strong {
      color: var(--theme-accent-primary, #e8a534);
    }
    .aegis-archetype-note {
      color: var(--theme-text-secondary, #aaa);
      font-size: 11px;
      line-height: 1.4;
      margin-top: 2px;
    }
    .aegis-archetype-anchor {
      display: inline-block;
      position: relative;
      width: 0;
      height: 0;
      line-height: 0;
      font-size: 0;
      vertical-align: middle;
    }
    .aegis-archetype-badge-wrap {
      position: absolute;
      left: 5px;
      top: 50%;
      transform: translateY(-60%);
      white-space: nowrap;
      display: inline-flex;
      gap: 4px;
      align-items: center;
    }
    .item-popup div[class*="ItemPopup-m_desktopPopupBody"] {
      width: 360px !important;
    }
    .aegis-section {
      padding: 5px 8px;
      background: var(--theme-item-popup-panel-bg, #2a2a2a);
      border-radius: 3px;
      margin: 3px 0;
      font-size: 11px;
      line-height: 1.5;
      color: var(--theme-text, #fff);
    }
    .aegis-section-header {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: .05em;
      color: var(--theme-accent-primary, #e8a534);
      text-transform: uppercase;
      margin-bottom: 3px;
      cursor: pointer;
    }
    .aegis-row {
      display: flex;
      gap: 4px;
      margin: 1px 0;
    }
    .aegis-label {
      color: var(--theme-text-secondary, #aaa);
      flex-shrink: 0;
      padding-right: 6px;
    }
    .aegis-sup-row {
      display: flex;
      justify-content: space-between;
      gap: 4px;
      margin: 1px 0;
    }
    .aegis-sup-left {
      display: flex;
      gap: 4px;
      overflow: hidden;
      flex: 1;
    }
    .aegis-sup-label {
      color: var(--theme-text-secondary, #aaa);
      width: 105px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex-shrink: 0;
    }
    .aegis-sup-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .aegis-muted {
      color: var(--theme-text-secondary, #aaa);
      flex-shrink: 0;
      white-space: nowrap;
    }
    .aegis-version-note {
      color: var(--theme-text-secondary, #aaa);
      font-size: 10px;
      font-style: italic;
      line-height: 1.4;
      margin: 0 0 3px;
    }
    .aegis-highlight {
      color: var(--theme-accent-primary, #e8a534);
    }
    .aegis-clickable {
      cursor: pointer;
    }
    .aegis-clickable:hover {
      text-decoration: underline;
    }
  `);

  const parseCSV = (rawText) => {
    const text = rawText.replace(/\r\n|\r/g, '\n');
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i], nx = text[i + 1];
      if (inQ) {
        if (c === '"' && nx === '"') { field += '"'; i++; }
        else if (c === '"') inQ = false;
        else field += c;
      } else {
        if (c === '"') inQ = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else field += c;
      }
    }
    if (row.length || field) { row.push(field); rows.push(row); }
    return rows;
  };

  const fetchSheet = (tab, attempt = 0) => new Promise((resolve, reject) => {
    const retry = (error) => {
      if (attempt < MAX_FETCH_RETRIES) {
        setTimeout(() => fetchSheet(tab, attempt + 1).then(resolve, reject), 500 * (attempt + 1));
        return;
      }
      reject(error);
    };

    GM_xmlhttpRequest({
      method: 'GET',
      url: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`,
      timeout: 15000,
      onload: (r) => {
        if (r.status !== 200) {
          const error = new Error(`HTTP ${r.status}`);
          if (r.status === 429 || r.status >= 500) retry(error);
          else reject(error);
          return;
        }
        try {
          resolve(parseCSV(r.responseText));
        } catch (error) {
          reject(error);
        }
      },
      onerror: () => retry(new Error('Network error')),
      ontimeout: () => retry(new Error('Timeout')),
    });
  });

  /** In-memory cache to avoid re-parsing GM storage on every lookup. */
  const memCache = new Map();
  const pendingSheets = new Map();

  // ---------------------------------------------------------------------------
  // Column resolution
  //
  // Sheet tabs are not perfectly consistent (e.g. "Perk 1" vs "PERKS Perk 1",
  // stray whitespace/newlines in headers, an element column that is missing or
  // renamed). All column access goes through the helpers below, which match
  // headers case/whitespace-insensitively and can detect the element column by
  // its *contents* when the header can't be found.
  // ---------------------------------------------------------------------------

  const normHeader = (s) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

  /** Split an element cell like "Solar / Arc" into lowercase tokens. */
  const energyTokens = (s) =>
    (s ?? '').toLowerCase().split(/[/,&+\n]+|\band\b/).map((t) => t.trim()).filter(Boolean);

  const hasEnergyValue = (s) => energyTokens(s).some((t) => ENERGY_TYPES_LC.includes(t));

  /**
   * Does a sheet's element cell include the given element? Blank/unknown sheet
   * values never match (previously '' === '' matched, which made every weapon in
   * a tab without element data look like it shared an element with #1).
   */
  const energyMatches = (sheetValue, energy) => {
    const e = (energy ?? '').toLowerCase().trim();
    return !!e && energyTokens(sheetValue).includes(e);
  };

  // Most tabs use "Energy"; the Pulses tab uses "INFO Energy" (which is why the element
  // came back blank for every pulse rifle before 1.5.0).
  const ENERGY_HEADERS = ['Energy', 'INFO Energy', 'Element', 'Energy Type', 'Damage Type', 'Dmg Type'];
  const MASTERWORK_HEADER_RE = /(^|[^a-z])(masterworks?|mastework|mw)([^a-z]|$)/;

  const ENERGY_COL = Symbol('energyCol');
  const MW_COL = Symbol('masterworkCol');
  const idxCache = new WeakMap();

  const colIndex = (idx, ...names) => {
    for (const n of names) {
      if (typeof idx[n] === 'number') return idx[n];
      const k = normHeader(n);
      if (typeof idx[k] === 'number') return idx[k];
    }
    return undefined;
  };

  /** Value of the first of `keys` that exists as a column, trimmed ('' if none). */
  const getCol = (row, idx, ...keys) => {
    const i = colIndex(idx, ...keys);
    return i === undefined ? '' : (row[i] ?? '').trim();
  };

  const findMasterworkCol = (idx) => {
    const keys = Object.keys(idx).filter((k) => k === normHeader(k) && MASTERWORK_HEADER_RE.test(k));
    if (!keys.length) return undefined;
    keys.sort((a, b) => a.length - b.length);
    return idx[keys[0]];
  };

  const detectEnergyCol = (rows, idx) => {
    const ni = colIndex(idx, 'Name');
    const data = rows.slice(1).filter((r) => ni === undefined || (r[ni] ?? '').trim());
    if (!data.length) return undefined;
    const coverage = (c) => data.filter((r) => hasEnergyValue(r[c])).length / data.length;

    const byHeader = colIndex(idx, ...ENERGY_HEADERS);
    if (byHeader !== undefined && coverage(byHeader) >= 0.5) return byHeader;

    // Header missing/renamed/empty: find the column whose contents are elements.
    let best, bestCov = 0;
    const width = rows.slice(0, 50).reduce((m, r) => Math.max(m, r.length), 0);
    for (let c = 0; c < width; c++) {
      if (c === ni) continue;
      const cov = coverage(c);
      if (cov > bestCov) { best = c; bestCov = cov; }
    }
    return bestCov >= 0.5 ? best : byHeader;
  };

  /**
   * Build (and memoize) a header -> column index map for a sheet. Exact headers
   * are kept for backward compatibility; normalized (lowercase, collapsed
   * whitespace) headers are added alongside. Element and masterwork columns are
   * resolved once and stored under symbol keys.
   */
  const buildIdx = (rows) => {
    if (!rows) return {};
    const cached = idxCache.get(rows);
    if (cached) return cached;

    const header = rows[0] ?? [];
    const idx = {};
    header.forEach((col, i) => { idx[col] = i; });
    header.forEach((col, i) => {
      const k = normHeader(col);
      if (k && typeof idx[k] !== 'number') idx[k] = i;
    });
    idx[MW_COL] = findMasterworkCol(idx);
    idx[ENERGY_COL] = detectEnergyCol(rows, idx);
    idxCache.set(rows, idx);
    return idx;
  };

  const normName = (s) =>
    (s ?? '').split('\n')[0].replace(/[\u2018\u2019\u00b4`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

  const canonicalWeaponKey = (name) =>
    normName(stripEdition((name ?? '').split('\n')[0].trim()));

  /**
   * The sheet lists some weapons several times as separate entries, with the
   * variant on a second line of the Name cell ("Forbearance\nBRAVE version",
   * "Wilderflight\nRotN version", "Chattering Bone\nPantheon version"). They have
   * different ranks, tiers, sources, perks and notes, so they must stay separate.
   * Returns "BRAVE version" / "RotN version" / '' for the plain entry.
   */
  const versionLabel = (name) =>
    (name ?? '').split('\n').slice(1).map((l) => l.trim()).filter(Boolean).join(' ');

  /** Short tag for display: "BRAVE version" -> "BRAVE". */
  const versionTag = (name) =>
    versionLabel(name).replace(/\s*\bversion\b\s*/i, ' ').replace(/\s+/g, ' ').trim();

  /** Identity of one sheet entry: base name + variant. */
  const variantKey = (name) => {
    const v = versionTag(name).toLowerCase();
    return v ? `${canonicalWeaponKey(name)}|${v}` : canonicalWeaponKey(name);
  };

  /**
   * Strip purely cosmetic edition suffixes - "(Adept)", "(Timelost)", "(Harrowed)",
   * "(Holofoil)" - from a weapon name. Any other parenthesised text is part of the
   * weapon's real name and is kept: "Drang" and "Drang (Baroque)" are different
   * weapons with different ranks (stripping every "(...)" used to merge them).
   */
  const stripEdition = (name) =>
    name.replace(/(\s*\((?:adept|timelost|harrowed|holofoil)\))+\s*$/i, '').trim();

  const normFrame = (raw) => {
    if (!raw) return '';
    const overrides = { 'Rapid-Fire Frame': 'Rapid', 'Rapid-Fire': 'Rapid' };
    return overrides[raw] ?? raw.replace(/ Frame$/, '').trim();
  };

  /**
   * DIM weapon-type labels that don't literally match the Archetypes sheet's
   * "Weapon" column and need an explicit rename before comparison.
   */
  const WEAPON_TYPE_ALIASES = {
    'combat bow': 'bow',
    'submachine gun': 'smg',
    'rocket sidearm': 'sidearm',
  };

  /**
   * Normalize a weapon-type string for comparison against the Archetypes sheet:
   * lowercase + trim, apply known DIM->sheet renames, and drop a trailing
   * " - <loading style>" qualifier (e.g. sheet's "Grenade launcher - breech" /
   * "- drum" both collapse to "grenade launcher", matching DIM's single
   * "Grenade Launcher" type - loading style is disambiguated via the frame instead).
   */
  const normWeaponType = (s) => {
    let key = (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    key = key.replace(/\s+-\s+.*$/, '');
    return WEAPON_TYPE_ALIASES[key] ?? key;
  };

  /**
   * Normalize an archetype/frame name for comparison against the Archetypes sheet:
   * - keep only the first line (the sheet sometimes has an irrelevant 2nd line,
   *   e.g. "High-Impact\nHeavy Bolts" or "Adaptive\nPack Hunter")
   * - strip bracketed/parenthetical suffixes, e.g. "Disruption Weapon [Shield-Piercing]"
   * - strip filler words DIM/the sheet append inconsistently: "frame", "heat",
   *   "weapon", "glaive", "sword" (e.g. "Dynamic Heat Weapon" -> "Dynamic",
   *   "Wave Sword Frame" -> "Wave", "Aggressive Glaive" -> "Aggressive")
   * - normalize hyphens to spaces so "Rapid-Fire" and "Rapid Fire" match
   * - collapse whitespace, trim, lowercase
   * e.g. "Lightweight Frame" -> "lightweight", "High-Impact\nHeavy Bolts" -> "high impact"
   */
  const normFrameName = (s) => {
    let v = (s ?? '').split('\n')[0] ?? '';
    v = v.replace(/\[[^\]]*\]/g, ' ');
    v = v.replace(/\([^)]*\)/g, ' ');
    v = v.replace(/\b(frame|heat|weapon|glaive|sword)\b/gi, ' ');
    v = v.replace(/-/g, ' ');
    return v.replace(/\s+/g, ' ').trim().toLowerCase();
  };

  /**
   * Does a sheet's frame cell describe the same frame as the one DIM shows?
   * Both sides go through normFrameName, so "Adaptive Frame" == "Adaptive" and
   * "Rapid-Fire Frame" == "Rapid Fire". Blank never matches.
   */
  const frameKey = (s) =>
    // Weapon tabs call DIM's "Rapid-Fire Frame" simply "Rapid" ("Rapid Slug" for slugs).
    normFrameName(s).replace(/\brapid fire\b/g, 'rapid');

  const frameMatches = (sheetFrame, domFrame) => {
    const a = frameKey(sheetFrame), b = frameKey(domFrame);
    if (!a || !b) return false;
    return a === b || a.replace(/\s/g, '') === b.replace(/\s/g, '');
  };

  /**
   * Loose compatibility used only to decide whether two frames CONFLICT: equal, or one
   * is a word-prefix of the other ("High-Impact" vs "High-Impact Longbow"). Errs on the
   * side of "no conflict" so naming differences never hide data.
   */
  const frameCompatible = (a, b) => {
    const x = frameKey(a), y = frameKey(b);
    if (!x || !y) return true;
    return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `)
      || x.replace(/\s/g, '') === y.replace(/\s/g, '');
  };

  /** First integer in a rank cell ("12", "#12"); NaN when blank/non-numeric. */
  const parseRank = (s) => {
    const m = String(s ?? '').match(/\d+/);
    return m ? Number(m[0]) : NaN;
  };

  /** Rank as a number; Infinity when the cell is blank. */
  const getRowRank = (row, idx) => {
    const r = parseRank(getCol(row, idx, '#', 'Rank'));
    return Number.isFinite(r) ? r : Infinity;
  };

  /**
   * Score a row by how many of the key perk/analysis fields are filled.
   * Used as a tiebreaker when ranks are equal.
   */
  const getRowEssentialScore = (row, idx) => {
    return [
      getCol(row, idx, 'Perk 1', 'PERKS Perk 1'),
      getCol(row, idx, 'Perk 2', 'PERKS Perk 2'),
      getCol(row, idx, 'Origin Trait', 'PERKS Origin Trait', 'Origin'),
      getCol(row, idx, 'ANALYSIS Notes', 'Notes'),
      getCol(row, idx, 'Tier'),
    ].filter(Boolean).length;
  };

  /**
   * Returns true if candidateRow should replace currentRow.
   * Primary: more essential fields filled. Secondary: lower rank number.
   * @param {string[]} candidateRow
   * @param {Record<string,number>} candidateIdx
   * @param {string[]} currentRow
   * @param {Record<string,number>} currentIdx
   */
  const isBetterRow = (candidateRow, candidateIdx, currentRow, currentIdx) => {
    const cs = getRowEssentialScore(candidateRow, candidateIdx);
    const es = getRowEssentialScore(currentRow, currentIdx);
    if (cs !== es) return cs > es;
    return getRowRank(candidateRow, candidateIdx) < getRowRank(currentRow, currentIdx);
  };

  /**
   * Deduplicate rows within a sheet by weapon name + variant (BRAVE/RotN/Pantheon
   * versions are distinct entries and are NOT merged), merging complementary entries.
   * Rows are sorted by rank (ascending, unranked last), then fields are filled in from
   * subsequent rows wherever the base row has an empty cell. This handles the common
   * pattern where one entry has rank/tier and another has the actual perk data.
   * Sheets without a "Name" column (e.g. Archetypes) are returned unchanged.
   * @param {string[][]} rows
   * @returns {string[][]}
   */
  const preprocessRows = (rows) => {
    if (!rows || rows.length < 2) return rows;
    const idx = buildIdx(rows);
    const ni = colIndex(idx, 'Name');
    if (ni === undefined) return rows;

    const groups = new Map();
    for (const row of rows.slice(1)) {
      const rawName = (row[ni] ?? '').trim();
      if (!rawName) continue;
      const key = variantKey(rawName);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }

    const merged = [];
    for (const group of groups.values()) {
      // Put ranked rows first so rank/tier come from the canonical entry
      const sorted = [...group].sort((a, b) => getRowRank(a, idx) - getRowRank(b, idx));
      const base = [...sorted[0]];
      for (let i = 1; i < sorted.length; i++) {
        const other = sorted[i];
        const len = Math.max(base.length, other.length);
        for (let col = 0; col < len; col++) {
          if (!(base[col] ?? '').trim() && (other[col] ?? '').trim()) {
            base[col] = other[col];
          }
        }
      }
      merged.push(base);
    }

    return [rows[0], ...merged];
  };

  const getSheet = async (tab) => {
    if (pendingSheets.has(tab)) return pendingSheets.get(tab);

    const load = (async () => {
      try {
        if (memCache.has(tab)) return memCache.get(tab);
        const dk = `aegis_data_${tab}`, tk = `aegis_ts_${tab}`;
        const stored = GM_getValue(dk, null);
        if (stored && Date.now() - GM_getValue(tk, 0) < CACHE_TTL) {
          const rows = JSON.parse(stored);
          memCache.set(tab, rows);
          return rows;
        }
        const rawRows = await fetchSheet(tab);
        const rows = preprocessRows(rawRows);
        GM_setValue(dk, JSON.stringify(rows));
        GM_setValue(tk, Date.now());
        memCache.set(tab, rows);
        return rows;
      } catch (error) {
        logError(`Failed to load ${tab} sheet`, error);
        throw error;
      }
    })();
    pendingSheets.set(tab, load);
    load.then(
      () => pendingSheets.delete(tab),
      () => pendingSheets.delete(tab),
    );
    return load;
  };

  /**
   * Find every data row matching the weapon name (edition suffixes like
   * "(Adept)" ignored). Several rows means the sheet lists multiple variants
   * (e.g. standard + BRAVE version).
   * @param {string[][]} rows
   * @param {string} name
   * @returns {string[][]}
   */
  const findRows = (rows, name) => {
    if (!rows || rows.length < 2) return [];
    const idx = buildIdx(rows);
    const ni = colIndex(idx, 'Name');
    if (ni === undefined) return [];
    const target = canonicalWeaponKey(name);
    return rows.slice(1).filter((r) => canonicalWeaponKey(r[ni]) === target);
  };

  /** Split a perk cell ("A\nB" or "A / B") into lowercase names; "None" is ignored. */
  const perkList = (cell) =>
    (cell ?? '').split(/\n|\s\/\s/).map((x) => x.trim().toLowerCase()).filter((x) => x && x !== 'none');

  /**
   * Choose which sheet entry the popup is showing when the sheet has several for
   * one name (standard / BRAVE / RotN / Pantheon). Each version has its own origin
   * trait (Indomitability = BRAVE, Gravity Well = RotN, Elliptical Orbit = Pantheon,
   * otherwise the weapon's own), so the origin trait is the primary signal.
   * Preference order:
   * 1. the variant's origin trait is among the perks the popup names,
   * 2. matches the popup's element and frame,
   * 3. the variant's Source appears in the popup text,
   * 4. more of the popup's perks appear in the variant's perk columns,
   * 5. the standard (unlabelled) entry, 6. best rank.
   * @param {string[][]} candidates
   * @param {Record<string,number>} idx
   * @param {{ energy?: string|null, frameRaw?: string|null, text?: string, perkNames?: string[] }} hints
   * @returns {string[]}
   */
  const pickVariant = (candidates, idx, hints = {}) => {
    const ni = colIndex(idx, 'Name');
    const ec = idx[ENERGY_COL];
    const text = (hints.text ?? '').toLowerCase();
    const names = new Set((hints.perkNames ?? []).map((n) => n.toLowerCase()));
    const score = (row) => {
      const originHit = perkList(getCol(row, idx, 'Origin Trait', 'PERKS Origin Trait', 'Origin')).some((o) => names.has(o)) ? 1 : 0;
      const energyHit = ec !== undefined && hints.energy && energyMatches(row[ec], hints.energy) ? 1 : 0;
      const frameHit = hints.frameRaw && frameMatches(getCol(row, idx, 'Frame', 'Archetype'), hints.frameRaw) ? 1 : 0;
      const sources = getCol(row, idx, 'Source').split(/[,\n]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 4);
      const sourceHit = text && sources.some((x) => text.includes(x)) ? 1 : 0;
      const pool = new Set([
        ...perkList(getCol(row, idx, 'PERKS Barrel', 'Barrel')),
        ...perkList(getCol(row, idx, 'Mag', 'PERKS Mag')),
        ...perkList(getCol(row, idx, 'Perk 1', 'PERKS Perk 1')),
        ...perkList(getCol(row, idx, 'Perk 2', 'PERKS Perk 2')),
      ]);
      const perkHits = [...names].filter((n) => pool.has(n)).length;
      const plain = versionLabel(row[ni]) ? 0 : 1;
      return [originHit, energyHit + frameHit, sourceHit, perkHits, plain, -getRowRank(row, idx)];
    };
    const cmp = (a, b) => {
      const sa = score(a), sb = score(b);
      for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sb[i] - sa[i];
      return 0;
    };
    return [...candidates].sort(cmp)[0];
  };

  /**
   * Find the Archetypes sheet row matching both weapon type and frame archetype.
   * Weapon type is compared lowercase/trimmed; frame is compared with the word
   * "frame" stripped, newlines collapsed to spaces, then lowercase/trimmed.
   * @param {string[][]} rows
   * @param {Record<string,number>} idx
   * @param {string} weaponType
   * @param {string} frameName
   * @returns {string[]|null}
   */
  const findArchetypeRow = (rows, idx, weaponType, frameName) => {
    if (!rows || rows.length < 2) return null;
    const wi = colIndex(idx, 'Weapon'), fi = colIndex(idx, 'Frame');
    if (wi === undefined || fi === undefined) return null;
    const targetWeapon = normWeaponType(weaponType);
    const targetFrame = normFrameName(frameName);
    if (!targetWeapon || !targetFrame) return null;
    return rows.slice(1).find((r) =>
      normWeaponType(r[wi]) === targetWeapon && normFrameName(r[fi]) === targetFrame
    ) ?? null;
  };

  /**
   * @param {string[]} row
   * @param {Record<string,number>} idx
   * @returns {object}
   */
  const rowToWeapon = (row, idx) => {
    const g = (...keys) => getCol(row, idx, ...keys);
    const cell = (i) => (i === undefined ? '' : (row[i] ?? '').trim());
    const fullName = (row[colIndex(idx, 'Name')] ?? '').trim();
    const baseName = fullName.split('\n')[0].trim();
    const tag = versionTag(fullName);
    return {
      name: baseName,
      key: variantKey(fullName),
      version: versionLabel(fullName),
      displayName: tag ? `${baseName} (${tag})` : baseName,
      source: g('Source'),
      energy: cell(idx[ENERGY_COL]),
      frame: g('Frame', 'Archetype'),
      barrel: g('PERKS Barrel', 'Barrel'),
      mag: g('Mag', 'PERKS Mag'),
      perk1: g('Perk 1', 'PERKS Perk 1'),
      perk2: g('Perk 2', 'PERKS Perk 2'),
      origin: g('Origin Trait', 'PERKS Origin Trait', 'Origin'),
      masterwork: cell(idx[MW_COL]),
      notes: g('ANALYSIS Notes', 'Notes'),
      rank: g('#', 'Rank'),
      tier: g('Tier'),
    };
  };

  /**
   * Find the best-ranked weapon in a sheet sharing the element and/or frame the
   * popup is showing.
   *
   * `query` must come from the popup (DIM), NOT from the matched sheet row: the
   * same weapon name can drop in several element/frame variants (Chrysura Melo,
   * Spare Rations, ...) while the sheet only has one row for it, so using the
   * sheet row's values made the lists disagree with the labels shown next to
   * them. Unranked rows are ignored, and blank sheet cells never match.
   *
   * @param {string[][]} rows
   * @param {{ energy: string|null, frame: string|null }} query
   */
  const findSuperiors = (rows, query) => {
    const idx = buildIdx(rows);
    const ni = colIndex(idx, 'Name');
    const all = rows.slice(1)
      .filter((r) => ni !== undefined && (r[ni] ?? '').trim())
      .map((r) => rowToWeapon(r, idx))
      .filter((w) => Number.isFinite(parseRank(w.rank)))
      .sort((a, b) => parseRank(a.rank) - parseRank(b.rank));

    const wantEnergy = !!query.energy, wantFrame = !!query.frame;
    const energyOk = (w) => energyMatches(w.energy, query.energy);
    const frameOk = (w) => frameMatches(w.frame, query.frame);

    return {
      byEnergy: wantEnergy ? all.find(energyOk) : undefined,
      byFrame: wantFrame ? all.find(frameOk) : undefined,
      byBoth: wantEnergy && wantFrame ? all.find((w) => energyOk(w) && frameOk(w)) : undefined,
    };
  };

  /**
   * Does the sheet entry describe the same weapon version the popup shows? It does
   * not when the element differs, or when the frame differs and DIM's frame is a
   * frame the sheet knows about (so a mere naming difference can't trigger it).
   * @param {{ energy: string, frame: string, tier: string, rank: string }} weapon - sheet data
   * @param {{ energy: string|null, frame: string|null, frameRaw: string|null }} info - popup data
   * @param {Set<string>} frameVocab - every frameKey used anywhere in the sheet
   * @returns {{ conflict: boolean, notice: string }}
   */
  const assessVersion = (weapon, info, frameVocab = new Set()) => {
    const energyConflict = !!weapon.energy && !!info.energy && !energyMatches(weapon.energy, info.energy);
    const sheetFrame = weapon.frame.split('\n')[0];
    const frameConflict = !!sheetFrame && !!info.frameRaw
      && !frameCompatible(sheetFrame, info.frameRaw)
      && frameVocab.has(frameKey(info.frameRaw));
    if (!energyConflict && !frameConflict) return { conflict: false, notice: '' };
    const sheetVariant = [weapon.energy, normFrame(sheetFrame)].filter(Boolean).join(' / ');
    const popupVariant = [info.energy, info.frame].filter(Boolean).join(' / ');
    return {
      conflict: true,
      notice: `Aegis ranks a different version of this weapon (${sheetVariant}, ${weapon.tier}-tier #${weapon.rank}). `
        + `This ${popupVariant} version isn't in the tier list.`,
    };
  };

  /**
   * Fetch all sheet tabs in parallel and return the best match across all tabs.
   * Handles weapons that appear in multiple tabs (e.g. a weapon listed in two categories)
   * and weapons the sheet lists in several variants (BRAVE / RotN / Pantheon).
   * @param {string} name
   * @param {() => boolean} stale
   * @param {{ energy?: string|null, frameRaw?: string|null, text?: string, perkNames?: string[] }} [hints] - popup data used to pick a variant
   * @returns {Promise<{rows: string[][], row: string[], tab: string, variants: string[][], frameVocab: Set<string>}|null>}
   */
  const findWeapon = async (name, stale, hints = {}) => {
    const results = await Promise.allSettled(ALL_TABS.map(getSheet));
    if (stale()) return null;
    let best = null;
    const frameVocab = new Set();
    for (let i = 0; i < ALL_TABS.length; i++) {
      if (results[i].status !== 'fulfilled') continue;
      const rows = results[i].value;
      const fidx = buildIdx(rows);
      const fci = colIndex(fidx, 'Frame', 'Archetype');
      if (fci !== undefined) {
        for (const r of rows.slice(1)) { const k = frameKey(r[fci]); if (k) frameVocab.add(k); }
      }
      const candidates = findRows(rows, name);
      if (!candidates.length) continue;
      const idx = buildIdx(rows);
      const row = pickVariant(candidates, idx, hints);
      if (!best || isBetterRow(row, idx, best.row, buildIdx(best.rows))) {
        best = { rows, row, tab: ALL_TABS[i], variants: candidates.filter((c) => c !== row) };
      }
    }
    if (best) best.frameVocab = frameVocab;
    return best;
  };

  /**
   * Extract the weapon name, energy type, and frame archetype from the popup DOM.
   * `frame` is the display label ("Adaptive"); `frameRaw` is DIM's text
   * ("Adaptive Frame") and is what gets compared against the sheet.
   * @param {Element} popup
   * @returns {{ name: string, energy: string|null, frame: string|null, frameRaw: string|null }|null}
   */
  const extractWeaponInfo = (popup) => {
    const name = popup.querySelector('h1 span')?.textContent?.trim();
    if (!name) return null;

    let energy = null;
    for (const e of ENERGY_TYPES) {
      if (popup.querySelector(`[title="${e}"]`)) { energy = e; break; }
    }

    let frame = null, frameRaw = null;
    const perksBtn = popup.querySelector('button[title^="Display perks"]');
    const frameRow = perksBtn?.parentElement?.previousElementSibling;
    if (frameRow) {
      const textDiv = [...frameRow.children].find(
        (c) => !c.querySelector('.item-img') && !c.querySelector('img')
      );
      if (textDiv) {
        const leaf = [...textDiv.querySelectorAll('div')].find(
          (d) => !d.children.length && d.textContent.trim()
        );
        frameRaw = leaf?.textContent.trim() ?? textDiv.textContent.trim();
        frame = normFrame(frameRaw);
      }
    }

    return { name, energy, frame, frameRaw };
  };

  /**
   * Names of the perks the popup shows (equipped plugs). DIM prints them as <h2>
   * headings in its list view; other attributes are collected too in case another
   * view exposes names via title/aria-label/alt. Used to find the origin trait.
   * @param {Element} popup
   * @returns {string[]}
   */
  const extractPerkNames = (popup) => {
    const perksBtn = popup.querySelector('button[title^="Display perks"]');
    const root = perksBtn?.parentElement;
    if (!root) return [];
    const out = new Set();
    for (const el of root.querySelectorAll('h2')) {
      const t = el.textContent?.trim();
      if (t) out.add(t);
    }
    for (const el of root.querySelectorAll('[title], [aria-label], img[alt]')) {
      if (el === perksBtn || perksBtn.contains(el)) continue;
      for (const v of [el.getAttribute('title'), el.getAttribute('aria-label'), el.getAttribute('alt')]) {
        const t = v?.trim();
        if (t && t.length <= 60) out.add(t);
      }
    }
    return [...out];
  };

  /**
   * Build the set of normalized weapon-type keys present in the Archetypes
   * sheet's "Weapon" column. Used to recognize the item's type label in the
   * popup DOM without relying on DIM's now-hashed class names.
   * @param {string[][]} rows
   * @param {Record<string,number>} idx
   * @returns {Set<string>}
   */
  const buildWeaponTypeKeys = (rows, idx) => {
    const wi = colIndex(idx, 'Weapon');
    if (wi === undefined) return new Set();
    return new Set(
      rows.slice(1)
        .map((r) => normWeaponType(r[wi]))
        .filter(Boolean)
    );
  };

  /**
   * Find the item's weapon-type label (e.g. "Auto Rifle") among the popup's
   * leaf elements by matching its normalized text against the sheet's types.
   * @param {Element} popup
   * @param {Set<string>} weaponTypeKeys
   * @returns {string|null}
   */
  const findWeaponTypeLabel = (popup, weaponTypeKeys) => {
    for (const el of popup.querySelectorAll('div, span')) {
      if (el.children.length) continue;
      const text = el.textContent?.trim();
      if (text && weaponTypeKeys.has(normWeaponType(text))) return text;
    }
    return null;
  };

  /**
   * Extract the weapon type label and archetype/frame name+element used to
   * look up the Archetypes sheet (Weapon + Frame columns).
   *
   * DIM now hashes its CSS module class names, so the previous `itemType` /
   * `ArchetypeSocket-m_name` selectors no longer match. Instead we:
   * - locate the frame row via the "Display perks" button's previous sibling
   *   (the same navigation extractWeaponInfo already uses successfully);
   * - take the first leaf div as the archetype name ("Adaptive Frame") and the
   *   second as the "600 rpm / 21 impact" style stats line;
   * - find the weapon type by matching leaf text against the sheet's values.
   * @param {Element} popup
   * @param {Set<string>} weaponTypeKeys - normalized weapon types from the sheet
   * @returns {{ weaponType: string, frameName: string, nameEl: Element, statsEl: Element|null }|null}
   */
  const extractArchetypeInfo = (popup, weaponTypeKeys) => {
    const perksBtn = popup.querySelector('button[title^="Display perks"]');
    const frameRow = perksBtn?.parentElement?.previousElementSibling;
    if (!frameRow) return null;

    const textDiv = [...frameRow.children].find(
      (c) => !c.querySelector('.item-img') && !c.querySelector('img')
    );
    if (!textDiv) return null;

    const leaves = [...textDiv.querySelectorAll('div')].filter(
      (d) => !d.children.length && d.textContent.trim()
    );
    const nameEl = leaves[0];
    if (!nameEl) return null;

    const frameName = nameEl.textContent?.trim() ?? '';
    if (!frameName) return null;

    const weaponType = findWeaponTypeLabel(popup, weaponTypeKeys);
    if (!weaponType) return null;

    return { weaponType, frameName, nameEl, statsEl: leaves[1] ?? null };
  };

  /**
   * Returns true when the Overview tab is active, or there are no tabs.
   * @param {Element} popup
   */
  const isOverviewActive = (popup) => {
    const activeTab = popup.querySelector('[role="tab"][aria-selected="true"]');
    return activeTab ? (activeTab.textContent?.includes('Overview') ?? false) : true;
  };

  const makeEl = (tag, props = {}) => Object.assign(document.createElement(tag), props);

  /**
   * Create a top-level injected element marked with the aegis cleanup attribute.
   * @param {string} tag
   * @param {string} [className]
   */
  const aegisEl = (tag, className = '') => {
    const el = document.createElement(tag);
    el.setAttribute(AEGIS_ATTR, '1');
    if (className) el.className = className;
    return el;
  };

  const sectionBox = (title, sectionKey = title) => {
    const box = aegisEl('details', 'aegis-section');
    const stateKey = `${SECTION_STATE_PREFIX}${sectionKey}`;

    // Default sections to open unless user collapsed them before.
    box.open = GM_getValue(stateKey, true);
    box.addEventListener('toggle', () => {
      GM_setValue(stateKey, box.open);
    });

    box.appendChild(makeEl('summary', { className: 'aegis-section-header', textContent: title }));
    return box;
  };

  /**
   * Update DIM's filter input in a React-compatible way.
   * @param {string} query
   */
  const setSearch = (query) => {
    const input = document.querySelector('input[name="filter"]');
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, query);
    else input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.focus();
  };

  /**
   * Render a newline-separated perk string as individually clickable spans.
   * Each span fires exactperk:"<name>" in the DIM search bar on click.
   * @param {string} raw
   * @returns {DocumentFragment}
   */
  const renderPerkSpans = (raw) => {
    const perks = (raw ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
    const frag = document.createDocumentFragment();
    perks.forEach((perk, i) => {
      if (i > 0) frag.appendChild(document.createTextNode(' / '));
      const span = document.createElement('span');
      span.textContent = perk;
      span.className = 'aegis-clickable';
      span.addEventListener('click', (e) => {
        e.stopPropagation();
        setSearch(`exactperk:"${perk}"`);
      });
      frag.appendChild(span);
    });
    return frag;
  };

  /**
   * Inject tier and rank badges after the ammo icon in the weapon-type row.
   * @param {Element} popup
   * @param {{ tier: string, rank: string }} weapon
   */
  const injectBadges = (popup, weapon) => {
    const hdrBtn = popup.querySelector('h1')?.closest('button');
    const ammoIcon = hdrBtn?.querySelector('img[src^="data:image/svg+xml"]');
    if (!ammoIcon) return;

    const wrap = aegisEl('span', 'aegis-badges');
    wrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-tier', textContent: `${weapon.tier}-tier` }));
    wrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-rank', textContent: `#${weapon.rank}` }));
    ammoIcon.after(wrap);
  };

  /**
   * Inject the Aegis analysis note after the masterwork/crafted-weapon progress row.
   * @param {Element} popup
   * @param {{ notes: string }} weapon
   */
  const injectNote = (popup, weapon) => {
    if (!weapon.notes) return;
    const anchor = popup.querySelector('[role="tabpanel"] > div:first-child');
    if (!anchor) return;
    const div = aegisEl('div', 'aegis-note');
    div.appendChild(makeEl('strong', { textContent: 'Aegis: ' }));
    div.appendChild(document.createTextNode(weapon.notes));
    anchor.after(div);
  };

  /**
   * Inject the recommended-perks and best-in-category sections after the perk sockets.
   * @param {Element} popup
   * @param {object} weapon - sheet data for this weapon
   * @param {{ byEnergy?: object, byFrame?: object, byBoth?: object }} sup
   * @param {string} tab - Aegis sheet tab name used as category label
   * @param {{ energy: string|null, frame: string|null }} info - popup data (used for labels)
   * @param {{ assessment: {conflict: boolean, notice: string}, hideWeapon: boolean, others: object[] }} opts
   *   hideWeapon: the sheet entry is a different version, so don't show its perks;
   *   others: other sheet entries (BRAVE/RotN/...) for the same weapon name
   */
  const injectPerksAndSuperiors = (popup, weapon, sup, tab, info, { assessment, hideWeapon, others = [] }) => {
    const { energy, frame } = info;
    const perksBtn = popup.querySelector('button[title^="Display perks"]');
    const perksSection = perksBtn?.parentElement;
    if (!perksSection) return;

    const perksBox = hideWeapon
      ? sectionBox('Aegis', 'version_notice')
      : sectionBox('Aegis Recommended Perks', 'recommended_perks');
    if (hideWeapon) {
      perksBox.appendChild(makeEl('div', { className: 'aegis-version-note', textContent: assessment.notice }));
    }
    for (const [label, raw, clickable] of (hideWeapon ? [] : [
      ['Barrel', weapon.barrel, true],
      ['Mag', weapon.mag, true],
      ['Perk 1', weapon.perk1, true],
      ['Perk 2', weapon.perk2, true],
      ['Origin', weapon.origin, true],
      ['Masterwork', weapon.masterwork, false],
    ])) {
      const perks = (raw ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
      if (!perks.length) continue;
      const row = makeEl('div', { className: 'aegis-row' });
      const lbl = makeEl('span', { className: 'aegis-label', textContent: label });
      lbl.style.width = '64px';
      const val = makeEl('span');
      val.style.cssText = 'flex:1; overflow-wrap:break-word;';
      if (clickable) val.appendChild(renderPerkSpans(raw));
      else val.textContent = perks.join(' / ');
      row.appendChild(lbl);
      row.appendChild(val);
      perksBox.appendChild(row);
    }

    if (others.length && !hideWeapon) {
      // The sheet has several entries for this weapon name and the popup can't tell us
      // which one this is, so say which one was used and list the rest.
      const label = (w) => `${w.version ? w.version : 'standard version'} (${w.tier}-tier #${w.rank})`;
      perksBox.appendChild(makeEl('div', {
        className: 'aegis-version-note',
        textContent: `Aegis lists ${others.length + 1} versions of this weapon. Showing: ${label(weapon)}. Other: ${others.map(label).join(', ')}.`,
      }));
    }

    const supBox = sectionBox(`Best in ${tab}`, 'best_in');
    let entries = 0;
    const addSupEntry = (labelText, w) => {
      if (!w) return;
      entries++;
      const isSelf = w.key === weapon.key;
      const row = makeEl('div', { className: 'aegis-sup-row' });
      const left = makeEl('span', { className: 'aegis-sup-left' });
      left.appendChild(makeEl('span', { className: 'aegis-sup-label', textContent: labelText }));
      const nameEl = makeEl('span', {
        className: `aegis-sup-name aegis-clickable${isSelf ? ' aegis-highlight' : ''}`,
        textContent: w.displayName,
      });
      nameEl.addEventListener('click', (e) => {
        e.stopPropagation();
        setSearch(`exactname:"${w.name}"`);
      });
      left.appendChild(nameEl);
      row.appendChild(left);
      row.appendChild(makeEl('span', { className: 'aegis-muted', textContent: `${w.tier} #${w.rank}` }));
      supBox.appendChild(row);
    };

    if (energy) addSupEntry(energy, sup.byEnergy);
    if (frame) addSupEntry(frame, sup.byFrame);
    if (energy && frame) addSupEntry(`${energy}/${frame}`, sup.byBoth);

    if (assessment.conflict && !hideWeapon) {
      supBox.appendChild(makeEl('div', { className: 'aegis-version-note', textContent: assessment.notice }));
    }

    perksSection.after(perksBox);
    if (entries > 0) perksBox.after(supBox);
  };

  /**
   * Inject the archetype tier chip next to the archetype/frame name, and replace
   * the rpm/impact stats line with the Aegis analysis notes for that archetype.
   * @param {{ nameEl: Element, statsEl: Element|null }} archInfo
   * @param {string[]} row - Matched Archetypes sheet row
   * @param {Record<string,number>} idx - Archetypes sheet column index
   */
  const injectArchetypeOverlay = (archInfo, row, idx) => {
    const { nameEl } = archInfo;
    const tier = getCol(row, idx, 'Tier');
    const notes = getCol(row, idx, 'ANALYSIS Notes', 'Notes');

    if (tier) {
      // A zero-size, zero-line-height anchor holds the actual badge out of
      // flow via absolute positioning, so it sits right after the name text
      // (same size/alignment/position as before) without growing the line box.
      const anchor = aegisEl('span', 'aegis-archetype-anchor');
      const chipWrap = makeEl('span', { className: 'aegis-archetype-badge-wrap' });
      chipWrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-tier', textContent: `${tier}-tier` }));
      anchor.appendChild(chipWrap);
      nameEl.appendChild(anchor);
      nameEl.style.overflow = 'visible';
    }

    const infoContainer = nameEl.parentElement;
    if (!infoContainer) return;

    // Remove the existing "600 rpm / 21 impact" style stats line, if present
    archInfo.statsEl?.remove();

    if (notes) {
      const noteEl = aegisEl('div', 'aegis-archetype-note');
      noteEl.textContent = notes;
      infoContainer.appendChild(noteEl);
    }
  };

  /**
   * Translate the tabpanel container up if the popup extends below the viewport.
   * Resets any previous transform before measuring so calculations are accurate.
   * @param {Element} popup
   */
  const adjustPopupPosition = (popup) => {
    const tabpanel = popup.querySelector('[role="tabpanel"]');
    if (!tabpanel) return;
    const container = tabpanel.parentNode;
    if (!(container instanceof HTMLElement)) return;
    container.style.transform = '';
    requestAnimationFrame(() => {
      const overflow = popup.getBoundingClientRect().bottom - window.innerHeight;
      if (overflow > 0) {
        container.style.transform = `translateY(-${overflow}px)`;
      }
    });
  };

  const triggerMap = new WeakMap();

  /**
   * Fetch Aegis data for the weapon in the popup and inject overlay elements.
   * Only runs when the Overview tab is active.
   * @param {Element} popup
   */
  const processPopup = async (popup) => {
    const tid = (triggerMap.get(popup) ?? 0) + 1;
    triggerMap.set(popup, tid);
    const stale = () => triggerMap.get(popup) !== tid;

    popup.querySelectorAll(`[${AEGIS_ATTR}]`).forEach((el) => el.remove());
    // Reset any position transform from a previous injection
    const prevTabpanel = popup.querySelector('[role="tabpanel"]');
    if (prevTabpanel?.parentNode instanceof HTMLElement) {
      prevTabpanel.parentNode.style.transform = '';
    }

    if (!isOverviewActive(popup)) return;

    const info = extractWeaponInfo(popup);

    const [found, archRows] = await Promise.all([
      info?.name
        ? findWeapon(info.name, stale, {
          energy: info.energy,
          frameRaw: info.frameRaw,
          text: popup.textContent ?? '',
          perkNames: extractPerkNames(popup),
        })
        : Promise.resolve(null),
      getSheet(ARCHETYPES_TAB).catch(() => null),
    ]);

    if (stale() || !document.contains(popup)) return;

    if (found) {
      const idx = buildIdx(found.rows);
      const weapon = rowToWeapon(found.row, idx);
      if (idx[ENERGY_COL] === undefined) {
        warnOnce(`noenergy_${found.tab}`, `No element column found in the "${found.tab}" tab; element rankings are hidden. Run "Aegis: log sheet structure" from the userscript menu and share the output.`);
      }

      // Compare against what the popup shows, not what the sheet row says.
      const sup = findSuperiors(found.rows, { energy: info.energy, frame: info.frameRaw });
      const assessment = assessVersion(weapon, info, found.frameVocab);
      const hideWeapon = assessment.conflict && hideMismatchedVersions();

      if (!hideWeapon) {
        injectBadges(popup, weapon);
        injectNote(popup, weapon);
      }
      const others = found.variants.map((r) => rowToWeapon(r, idx));
      injectPerksAndSuperiors(popup, weapon, sup, found.tab, info, { assessment, hideWeapon, others });
    }

    if (archRows) {
      const archIdx = buildIdx(archRows);
      const archInfo = extractArchetypeInfo(popup, buildWeaponTypeKeys(archRows, archIdx));
      if (archInfo) {
        const archRow = findArchetypeRow(archRows, archIdx, archInfo.weaponType, archInfo.frameName);
        if (archRow) injectArchetypeOverlay(archInfo, archRow, archIdx);
      }
    }

    adjustPopupPosition(popup);
  };

  let contentObs = null, debounceTimer = null;

  /**
   * Attach a mutation observer that re-runs processPopup when the weapon changes
   * or when the Overview tab is re-shown after a tab switch.
   * @param {Element} popup
   */
  const watchPopupContent = (popup) => {
    contentObs?.disconnect();
    let lastName = popup.querySelector('h1 span')?.textContent?.trim() ?? '';

    contentObs = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!isOverviewActive(popup)) return;
        const cur = popup.querySelector('h1 span')?.textContent?.trim() ?? '';
        if (!cur) return;
        if (cur !== lastName || !popup.querySelector(`[${AEGIS_ATTR}]`)) {
          lastName = cur;
          processPopup(popup);
        }
      }, 150);
    });

    contentObs.observe(popup, { childList: true, subtree: true });
  };

  new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const popup = node.classList?.contains('item-popup')
          ? node
          : node.querySelector?.('.item-popup');
        if (popup) {
          watchPopupContent(popup);
          processPopup(popup);
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });

  // ---------------------------------------------------------------------------
  // Userscript menu helpers (Tampermonkey/Violentmonkey icon -> script name)
  // ---------------------------------------------------------------------------

  /** Log each tab's headers, detected element/masterwork columns and first rows. */
  const logSheetStructure = async () => {
    for (const tab of [...ALL_TABS, ARCHETYPES_TAB]) {
      try {
        const rows = await getSheet(tab);
        const idx = buildIdx(rows);
        const header = rows[0] ?? [];
        const ni = colIndex(idx, 'Name');
        const named = rows.slice(1).filter((r) => ni === undefined || (r[ni] ?? '').trim());
        const ec = idx[ENERGY_COL], mc = idx[MW_COL];
        const label = (i) => (i === undefined ? 'NOT FOUND' : `"${header[i]}" (col ${i})`);
        console.groupCollapsed(`[DIM Aegis] ${tab}: ${named.length} rows`);
        console.log('Headers:', header);
        console.log('Element column:', label(ec),
          ec === undefined ? '' : `- ${named.filter((r) => hasEnergyValue(r[ec])).length}/${named.length} rows have a valid element`);
        console.log('Masterwork column:', label(mc),
          mc === undefined ? '' : `- ${named.filter((r) => (r[mc] ?? '').trim()).length}/${named.length} rows filled`);
        console.table(rows.slice(1, 4));
        console.groupEnd();
      } catch (error) {
        logError(`Could not inspect ${tab}`, error);
      }
    }
  };

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Aegis: log sheet structure (console)', logSheetStructure);
    GM_registerMenuCommand('Aegis: toggle hiding of unranked weapon versions', () => {
      const next = !hideMismatchedVersions();
      GM_setValue('aegis_hide_mismatched', next);
      console.info(`[DIM Aegis] Hiding unranked weapon versions: ${next ? 'ON' : 'OFF'} (applies to the next popup).`);
    });
    GM_registerMenuCommand('Aegis: clear cached sheet data', () => {
      clearSheetCache();
      memCache.clear();
      console.info('[DIM Aegis] Cache cleared; data will be re-fetched on the next popup.');
    });
  }

})();
