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

  /**
   * Some weapons are listed in several editions (standard / BRAVE / RotN / Pantheon)
   * that only differ by origin trait. DIM's grid view shows perk icons, not names, so
   * edition-specific origin traits are recognised by icon file (the 32-hex file name).
   * Add more here as they are identified (e.g. Pantheon's "Elliptical Orbit").
   */
  const EDITION_ORIGIN_ICONS = {
    '82a2dd97afec22865d0a1098c1de59ff': 'Indomitability', // BRAVE
    '0b6af1483945356f9ebc56595861c232': 'Gravity Well', // Rite of the Nine
  };

  // Invalidate cached sheet data when the script version changes
  if (GM_getValue('aegis_version', null) !== SCRIPT_VERSION) {
    for (const tab of [...ALL_TABS, ARCHETYPES_TAB]) {
      GM_setValue(`aegis_data_${tab}`, null);
      GM_setValue(`aegis_ts_${tab}`, 0);
    }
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
        const rows = await fetchSheet(tab);
        GM_setValue(dk, JSON.stringify(rows));
        GM_setValue(tk, Date.now());
        memCache.set(tab, rows);
        return rows;
      } catch (error) {
        console.error(`[DIM Aegis] Failed to load ${tab} sheet`, error);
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

  // ---------------------------------------------------------------------------
  // Sheet helpers
  // ---------------------------------------------------------------------------

  const buildIdx = (rows) =>
    Object.fromEntries((rows[0] ?? []).map((col, i) => [col.trim(), i]));

  /** Trimmed value of the first of `names` that exists as a column ('' if none). */
  const getCol = (row, idx, ...names) => {
    const name = names.find((n) => idx[n] !== undefined);
    return name === undefined ? '' : (row[idx[name]] ?? '').trim();
  };

  /** Lowercase first line of a name, normalising curly apostrophes and spaces. */
  const normName = (s) =>
    (s ?? '').split('\n')[0].replace(/[\u2018\u2019\u00b4`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

  /**
   * Name key used to match DIM's item name with the sheet. Only cosmetic editions are
   * ignored: "Drang (Baroque)" is a different weapon from "Drang", but
   * "Drang (Adept)" is just a Drang.
   */
  const nameKey = (name) =>
    normName(name).replace(/(\s*\((?:adept|timelost|harrowed|holofoil)\))+$/, '');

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
   * Normalize an archetype/frame name for comparison against the sheet:
   * first line only, no [bracketed]/(parenthetical) suffixes, no filler words DIM and
   * the sheet add inconsistently ("frame", "heat", "weapon", "glaive", "sword"),
   * hyphens as spaces, lowercase. e.g. "Lightweight Frame" -> "lightweight",
   * "High-Impact\nHeavy Bolts" -> "high impact".
   */
  const normFrameName = (s) => {
    let v = (s ?? '').split('\n')[0] ?? '';
    v = v.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
    v = v.replace(/\b(frame|heat|weapon|glaive|sword)\b/gi, ' ').replace(/-/g, ' ');
    return v.replace(/\s+/g, ' ').trim().toLowerCase();
  };

  /** Weapon tabs call DIM's "Rapid-Fire Frame" simply "Rapid" ("Rapid Slug" for slugs). */
  const frameKey = (s) => normFrameName(s).replace(/\brapid fire\b/g, 'rapid');

  const energyMatches = (sheetEnergy, energy) =>
    !!sheetEnergy && !!energy && sheetEnergy.toLowerCase() === energy.toLowerCase();

  const frameMatches = (sheetFrame, frame) => {
    const a = frameKey(sheetFrame);
    return !!a && a === frameKey(frame);
  };

  /** @returns {object} */
  const rowToWeapon = (row, idx) => {
    const g = (...names) => getCol(row, idx, ...names);
    const [base, ...extra] = g('Name').split('\n');
    // Extra lines mark an edition: "BRAVE version", "RotN version", "Pantheon version".
    const tag = extra.join(' ').replace(/\bversion\b/i, '').replace(/\s+/g, ' ').trim();
    const name = base.trim();
    return {
      name,
      tag,
      displayName: tag ? `${name} (${tag})` : name,
      energy: g('Energy', 'INFO Energy'),
      frame: g('Frame').split('\n')[0],
      barrel: g('PERKS Barrel', 'Barrel'),
      mag: g('Mag'),
      perk1: g('Perk 1', 'PERKS Perk 1'),
      perk2: g('Perk 2'),
      origin: g('Origin Trait'),
      masterwork: g('MW'),
      notes: g('ANALYSIS Notes'),
      rank: g('#'),
      tier: g('Tier'),
    };
  };

  /**
   * Pick the sheet entry the popup is showing when a name has several (editions).
   * Preference: the edition's origin trait is among the popup's perks (an edition-specific
   * trait counts more than a standard one), then element + frame match, then the
   * standard entry, then the best rank.
   */
  const pickVariant = (candidates, idx, hints) => {
    const perks = new Set(hints.perkNames.map((n) => n.toLowerCase()));
    const score = (row) => {
      const w = rowToWeapon(row, idx);
      const originHit = w.origin.split('\n').some((o) => perks.has(o.trim().toLowerCase()));
      return [
        originHit ? (w.tag ? 2 : 1) : 0,
        energyMatches(w.energy, hints.energy) + frameMatches(w.frame, hints.frameRaw),
        w.tag ? 0 : 1,
        -Number(w.rank),
      ];
    };
    const scored = candidates.map((row) => [row, score(row)]);
    scored.sort(([, a], [, b]) => {
      const i = a.findIndex((v, k) => v !== b[k]);
      return i < 0 ? 0 : b[i] - a[i];
    });
    return scored[0][0];
  };

  /**
   * Find the weapon in whichever tab lists it. Returns the sheet entry matching the
   * popup, the other editions of the same name, and every frame name the sheet uses.
   * @param {string} name
   * @param {{ energy: string|null, frameRaw: string|null, perkNames: string[] }} hints
   * @param {() => boolean} stale
   */
  const findWeapon = async (name, hints, stale) => {
    const results = await Promise.allSettled(ALL_TABS.map(getSheet));
    if (stale()) return null;
    const tabs = results.flatMap((r, i) => {
      if (r.status !== 'fulfilled') return [];
      const idx = buildIdx(r.value);
      return idx.Name === undefined ? [] : [{ tab: ALL_TABS[i], rows: r.value, idx }];
    });
    const frameVocab = new Set(
      tabs.flatMap((t) => t.rows.slice(1).map((r) => frameKey(getCol(r, t.idx, 'Frame'))).filter(Boolean))
    );
    const target = nameKey(name);
    for (const { tab, rows, idx } of tabs) {
      const candidates = rows.slice(1).filter((r) => nameKey(getCol(r, idx, 'Name')) === target);
      if (!candidates.length) continue;
      const row = pickVariant(candidates, idx, hints);
      return { tab, rows, idx, row, others: candidates.filter((c) => c !== row), frameVocab };
    }
    return null;
  };

  /**
   * Best-ranked weapons sharing the popup's element, frame, or both. Queried with what
   * DIM shows (not the sheet row's values, which can describe another version).
   * @param {{ energy: string|null, frame: string|null }} query
   */
  const findSuperiors = (rows, idx, query) => {
    const all = rows.slice(1)
      .filter((r) => getCol(r, idx, 'Name'))
      .map((r) => rowToWeapon(r, idx))
      .filter((w) => /^\d+$/.test(w.rank))
      .sort((a, b) => Number(a.rank) - Number(b.rank));
    const byE = (w) => energyMatches(w.energy, query.energy);
    const byF = (w) => frameMatches(w.frame, query.frame);
    return {
      byEnergy: all.find(byE),
      byFrame: all.find(byF),
      byBoth: all.find((w) => byE(w) && byF(w)),
    };
  };

  /**
   * True when the sheet entry is a different version of the weapon than the popup:
   * another element, or another frame (only counted when DIM's frame is one the sheet
   * knows, and "High-Impact" vs "High-Impact Longbow" style prefixes are tolerated, so
   * naming differences don't hide data).
   */
  const versionConflict = (weapon, info, frameVocab) => {
    if (weapon.energy && info.energy && !energyMatches(weapon.energy, info.energy)) return true;
    const a = frameKey(weapon.frame), b = frameKey(info.frameRaw);
    return !!a && !!b && a !== b && frameVocab.has(b)
      && !a.startsWith(`${b} `) && !b.startsWith(`${a} `);
  };

  /**
   * Find the Archetypes sheet row matching both weapon type and frame archetype.
   * @param {string[][]} rows
   * @param {Record<string,number>} idx
   * @param {string} weaponType
   * @param {string} frameName
   * @returns {string[]|null}
   */
  const findArchetypeRow = (rows, idx, weaponType, frameName) => {
    const wi = idx.Weapon, fi = idx.Frame;
    if (wi === undefined || fi === undefined) return null;
    const targetWeapon = normWeaponType(weaponType);
    const targetFrame = normFrameName(frameName);
    if (!targetWeapon || !targetFrame) return null;
    return rows.slice(1).find((r) =>
      normWeaponType(r[wi]) === targetWeapon && normFrameName(r[fi]) === targetFrame
    ) ?? null;
  };

  // ---------------------------------------------------------------------------
  // Popup DOM extraction
  // ---------------------------------------------------------------------------

  const perksButton = (popup) => popup.querySelector('button[title^="Display perks"]');

  /** Leaf text divs of the intrinsic frame row: [name, "600 rpm / 21 impact", ...]. */
  const frameLeaves = (popup) => {
    const frameRow = perksButton(popup)?.parentElement?.previousElementSibling;
    const textDiv = frameRow && [...frameRow.children].find(
      (c) => !c.querySelector('.item-img') && !c.querySelector('img')
    );
    return textDiv
      ? [...textDiv.querySelectorAll('div')].filter((d) => !d.children.length && d.textContent.trim())
      : [];
  };

  /**
   * Weapon name, element and frame from the popup. `frame` is the display label
   * ("Rapid"); `frameRaw` is DIM's text ("Rapid-Fire Frame").
   * @param {Element} popup
   */
  const extractWeaponInfo = (popup) => {
    const name = popup.querySelector('h1 span')?.textContent?.trim();
    if (!name) return null;
    const energy = ENERGY_TYPES.find((e) => popup.querySelector(`[title="${e}"]`)) ?? null;
    const frameRaw = frameLeaves(popup)[0]?.textContent.trim() ?? null;
    return { name, energy, frame: frameRaw && normFrame(frameRaw), frameRaw };
  };

  /**
   * Perk names that identify the weapon's edition. List view prints perk names (<h2>);
   * both views carry perk icons, which are looked up in EDITION_ORIGIN_ICONS.
   * @param {Element} popup
   * @returns {string[]}
   */
  const extractPerkNames = (popup) => {
    const root = perksButton(popup)?.parentElement;
    if (!root) return [];
    const names = [...root.querySelectorAll('h2')].map((h) => h.textContent.trim());
    for (const img of root.querySelectorAll('image')) {
      const id = (img.getAttribute('href') ?? '').match(/([0-9a-f]{32})\.\w+$/)?.[1];
      if (EDITION_ORIGIN_ICONS[id]) names.push(EDITION_ORIGIN_ICONS[id]);
    }
    return names.filter(Boolean);
  };

  /**
   * Find the item's weapon-type label (e.g. "Auto Rifle") among the popup's leaf
   * elements by matching its normalized text against the Archetypes sheet's types
   * (DIM's class names are hashed, so we match on text instead).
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
   * Weapon type label and archetype name/stats elements used to look up and decorate
   * the Archetypes sheet entry (Weapon + Frame columns).
   * @param {Element} popup
   * @param {Set<string>} weaponTypeKeys - normalized weapon types from the sheet
   */
  const extractArchetypeInfo = (popup, weaponTypeKeys) => {
    const [nameEl, statsEl = null] = frameLeaves(popup);
    const frameName = nameEl?.textContent?.trim();
    const weaponType = frameName && findWeaponTypeLabel(popup, weaponTypeKeys);
    return weaponType ? { weaponType, frameName, nameEl, statsEl } : null;
  };

  /** True when the Overview tab is active, or there are no tabs. */
  const isOverviewActive = (popup) => {
    const activeTab = popup.querySelector('[role="tab"][aria-selected="true"]');
    return activeTab ? (activeTab.textContent?.includes('Overview') ?? false) : true;
  };

  // ---------------------------------------------------------------------------
  // Injection
  // ---------------------------------------------------------------------------

  const makeEl = (tag, props = {}) => Object.assign(document.createElement(tag), props);

  /** Create a top-level injected element marked with the aegis cleanup attribute. */
  const aegisEl = (tag, className = '') => {
    const el = makeEl(tag, { className });
    el.setAttribute(AEGIS_ATTR, '1');
    return el;
  };

  const noteEl = (text) => makeEl('div', { className: 'aegis-version-note', textContent: text });

  const sectionBox = (title, sectionKey) => {
    const box = aegisEl('details', 'aegis-section');
    const stateKey = `${SECTION_STATE_PREFIX}${sectionKey}`;
    // Open unless the user collapsed it before.
    box.open = GM_getValue(stateKey, true);
    box.addEventListener('toggle', () => GM_setValue(stateKey, box.open));
    box.appendChild(makeEl('summary', { className: 'aegis-section-header', textContent: title }));
    return box;
  };

  /** Update DIM's filter input in a React-compatible way. */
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

  /** Render a newline-separated perk string as clickable spans (exactperk:"<name>"). */
  const renderPerkSpans = (raw) => {
    const frag = document.createDocumentFragment();
    raw.split('\n').map((s) => s.trim()).filter(Boolean).forEach((perk, i) => {
      if (i > 0) frag.appendChild(document.createTextNode(' / '));
      const span = makeEl('span', { textContent: perk, className: 'aegis-clickable' });
      span.addEventListener('click', (e) => {
        e.stopPropagation();
        setSearch(`exactperk:"${perk}"`);
      });
      frag.appendChild(span);
    });
    return frag;
  };

  /** Tier and rank badges after the ammo icon in the weapon-type row. */
  const injectBadges = (popup, weapon) => {
    const ammoIcon = popup.querySelector('h1')?.closest('button')?.querySelector('img[src^="data:image/svg+xml"]');
    if (!ammoIcon) return;
    const wrap = aegisEl('span', 'aegis-badges');
    wrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-tier', textContent: `${weapon.tier}-tier` }));
    wrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-rank', textContent: `#${weapon.rank}` }));
    ammoIcon.after(wrap);
  };

  /** Aegis analysis note after the masterwork/crafted-weapon progress row. */
  const injectNote = (popup, weapon) => {
    const anchor = weapon.notes && popup.querySelector('[role="tabpanel"] > div:first-child');
    if (!anchor) return;
    const div = aegisEl('div', 'aegis-note');
    div.appendChild(makeEl('strong', { textContent: 'Aegis: ' }));
    div.appendChild(document.createTextNode(weapon.notes));
    anchor.after(div);
  };

  /**
   * Recommended-perks (or, for a version the sheet doesn't rank, a notice) and
   * best-in-category sections after the perk sockets.
   * @param {object} weapon - sheet entry for this weapon
   * @param {{ byEnergy?: object, byFrame?: object, byBoth?: object }} sup
   * @param {string} tab - sheet tab, used as the category label
   * @param {{ energy: string|null, frame: string|null }} info - popup data (labels)
   * @param {{ hide: boolean, others: object[] }} opts - hide: sheet entry is another
   *   version; others: other editions of the same weapon name
   */
  const injectPerksAndSuperiors = (popup, weapon, sup, tab, info, { hide, others }) => {
    const perksSection = perksButton(popup)?.parentElement;
    if (!perksSection) return;

    let box;
    if (hide) {
      const sheetVariant = [weapon.energy, normFrame(weapon.frame)].filter(Boolean).join(' / ');
      const popupVariant = [info.energy, info.frame].filter(Boolean).join(' / ');
      box = sectionBox('Aegis', 'version_notice');
      box.appendChild(noteEl(
        `Aegis only ranks the ${sheetVariant} version of this weapon (${weapon.tier}-tier #${weapon.rank}), not this ${popupVariant} one.`
      ));
    } else {
      box = sectionBox('Aegis Recommended Perks', 'recommended_perks');
      for (const [label, raw, clickable] of [
        ['Barrel', weapon.barrel, true],
        ['Mag', weapon.mag, true],
        ['Perk 1', weapon.perk1, true],
        ['Perk 2', weapon.perk2, true],
        ['Origin', weapon.origin, true],
        ['Masterwork', weapon.masterwork, false],
      ]) {
        if (!raw) continue;
        const row = makeEl('div', { className: 'aegis-row' });
        const lbl = makeEl('span', { className: 'aegis-label', textContent: label });
        lbl.style.width = '64px';
        const val = makeEl('span');
        val.style.cssText = 'flex:1; overflow-wrap:break-word;';
        if (clickable) val.appendChild(renderPerkSpans(raw));
        else val.textContent = raw.split('\n').map((s) => s.trim()).filter(Boolean).join(' / ');
        row.append(lbl, val);
        box.appendChild(row);
      }
      if (others.length) {
        // Several editions share this name and the popup couldn't tell which one this is.
        const label = (w) => `${w.tag ? `${w.tag} version` : 'standard version'} (${w.tier}-tier #${w.rank})`;
        box.appendChild(noteEl(
          `Aegis lists ${others.length + 1} versions of this weapon. Showing: ${label(weapon)}. Other: ${others.map(label).join(', ')}.`
        ));
      }
    }

    const supBox = sectionBox(`Best in ${tab}`, 'best_in');
    let entries = 0;
    const addSupEntry = (labelText, w) => {
      if (!w) return;
      entries++;
      const row = makeEl('div', { className: 'aegis-sup-row' });
      const left = makeEl('span', { className: 'aegis-sup-left' });
      left.appendChild(makeEl('span', { className: 'aegis-sup-label', textContent: labelText }));
      const isSelf = w.displayName === weapon.displayName;
      const nameEl = makeEl('span', {
        className: `aegis-sup-name aegis-clickable${isSelf ? ' aegis-highlight' : ''}`,
        textContent: w.displayName,
      });
      nameEl.addEventListener('click', (e) => {
        e.stopPropagation();
        setSearch(`exactname:"${w.name}"`);
      });
      left.appendChild(nameEl);
      row.append(left, makeEl('span', { className: 'aegis-muted', textContent: `${w.tier} #${w.rank}` }));
      supBox.appendChild(row);
    };
    if (info.energy) addSupEntry(info.energy, sup.byEnergy);
    if (info.frame) addSupEntry(info.frame, sup.byFrame);
    if (info.energy && info.frame) addSupEntry(`${info.energy}/${info.frame}`, sup.byBoth);

    perksSection.after(box);
    if (entries) box.after(supBox);
  };

  /**
   * Archetype tier chip next to the archetype/frame name, and the Aegis analysis notes
   * in place of the rpm/impact stats line.
   */
  const injectArchetypeOverlay = (archInfo, row, idx) => {
    const { nameEl } = archInfo;
    const tier = getCol(row, idx, 'Tier');
    const notes = getCol(row, idx, 'ANALYSIS Notes');

    if (tier) {
      // A zero-size anchor holds the badge out of flow via absolute positioning, so it
      // sits right after the name text without growing the line box.
      const anchor = aegisEl('span', 'aegis-archetype-anchor');
      const chipWrap = makeEl('span', { className: 'aegis-archetype-badge-wrap' });
      chipWrap.appendChild(makeEl('span', { className: 'aegis-badge aegis-badge-tier', textContent: `${tier}-tier` }));
      anchor.appendChild(chipWrap);
      nameEl.appendChild(anchor);
      nameEl.style.overflow = 'visible';
    }

    const infoContainer = nameEl.parentElement;
    if (!infoContainer) return;
    archInfo.statsEl?.remove();
    if (notes) {
      const el = aegisEl('div', 'aegis-archetype-note');
      el.textContent = notes;
      infoContainer.appendChild(el);
    }
  };

  /** Translate the tabpanel container up if the popup extends below the viewport. */
  const adjustPopupPosition = (popup) => {
    const container = popup.querySelector('[role="tabpanel"]')?.parentNode;
    if (!(container instanceof HTMLElement)) return;
    container.style.transform = '';
    requestAnimationFrame(() => {
      const overflow = popup.getBoundingClientRect().bottom - window.innerHeight;
      if (overflow > 0) container.style.transform = `translateY(-${overflow}px)`;
    });
  };

  const triggerMap = new WeakMap();

  /**
   * Fetch Aegis data for the weapon in the popup and inject overlay elements.
   * Only runs when the Overview tab is active.
   */
  const processPopup = async (popup) => {
    const tid = (triggerMap.get(popup) ?? 0) + 1;
    triggerMap.set(popup, tid);
    const stale = () => triggerMap.get(popup) !== tid;

    popup.querySelectorAll(`[${AEGIS_ATTR}]`).forEach((el) => el.remove());
    const prevContainer = popup.querySelector('[role="tabpanel"]')?.parentNode;
    if (prevContainer instanceof HTMLElement) prevContainer.style.transform = '';

    if (!isOverviewActive(popup)) return;

    const info = extractWeaponInfo(popup);
    const hints = info && { energy: info.energy, frameRaw: info.frameRaw, perkNames: extractPerkNames(popup) };

    const [found, archRows] = await Promise.all([
      info ? findWeapon(info.name, hints, stale) : null,
      getSheet(ARCHETYPES_TAB).catch(() => null),
    ]);

    if (stale() || !document.contains(popup)) return;

    if (found) {
      const weapon = rowToWeapon(found.row, found.idx);
      const sup = findSuperiors(found.rows, found.idx, { energy: info.energy, frame: info.frameRaw });
      const hide = versionConflict(weapon, info, found.frameVocab);
      if (!hide) {
        injectBadges(popup, weapon);
        injectNote(popup, weapon);
      }
      injectPerksAndSuperiors(popup, weapon, sup, found.tab, info, {
        hide,
        others: found.others.map((r) => rowToWeapon(r, found.idx)),
      });
    }

    if (archRows) {
      const archIdx = buildIdx(archRows);
      const weaponTypeKeys = new Set(archRows.slice(1).map((r) => normWeaponType(r[archIdx.Weapon])).filter(Boolean));
      const archInfo = extractArchetypeInfo(popup, weaponTypeKeys);
      const archRow = archInfo && findArchetypeRow(archRows, archIdx, archInfo.weaponType, archInfo.frameName);
      if (archRow) injectArchetypeOverlay(archInfo, archRow, archIdx);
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


})();
