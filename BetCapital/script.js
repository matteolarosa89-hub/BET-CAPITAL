/* =====================================================================
   BET CAPITAL — script.js

   0. Costanti e utilità
   1. Parsing e formattazione
   2. Logica matematica (pura, senza DOM)
   3. Operazioni sullo stato (ogni modifica passa da commit)
   4. Persistenza e validazione dei dati
   5. Grafici SVG
   6. Interfaccia (viste, modali, toast, eventi)

   Convenzioni:
   - Importi: interi in centesimi (10,50 € -> 1050).
   - Quote: interi in centesimi (2,50 -> 250).
   - Percentuali: interi in centesimi di punto (85% -> 8500).
   - Patrimonio e cicli sono derivati dalle schedine: non c'è nessun
     totale memorizzato che possa disallinearsi.
   ===================================================================== */

'use strict';

/* =====================================================================
   0. COSTANTI E UTILITÀ
   ===================================================================== */

const STORAGE_KEY = 'betcapital.v1';
const DATA_VERSION = 1;
const CURRENCIES = ['EUR', 'USD', 'GBP'];
const THEMES = ['dark', 'light'];

const BET_STATUS = { APERTA: 'aperta', VINTA: 'vinta', PERSA: 'persa', RIMBORSATA: 'rimborsata' };
const STATUS_LABEL = { aperta: 'Aperta', vinta: 'Vinta', persa: 'Persa', rimborsata: 'Rimborsata' };
const STATUS_ACTION = { aperta: 'Riapri', vinta: 'Segna vinta', persa: 'Segna persa', rimborsata: 'Segna rimborsata' };
const FILTER_OPTIONS = [
  ['tutte', 'Tutte'],
  ['aperta', 'Aperte'],
  ['vinta', 'Vinte'],
  ['persa', 'Perse'],
  ['rimborsata', 'Rimborsate'],
];

const CYCLE_STATUS = { ATTIVO: 'attivo', CHIUSO: 'chiuso' };
const BUCKET_TYPE = { FERMO: 'fermo', OPERATIVO: 'operativo' };

const MAX_BUCKETS = 10;
const MAX_NAME = 40;
const MAX_NOTE = 200;
const MAX_CENTS = 10000000000; // 100 milioni: limite di sicurezza per i calcoli interi
const MIN_ODDS = 101;          // quota minima 1,01
const MAX_ODDS = 100000;       // quota massima 1000,00
const PCT_TOTAL = 10000;       // 100,00% in centesimi di punto

const LOCK_MSG = 'Ciclo chiuso: la schedina è bloccata e non può più essere modificata.';
const STANDBY_MSG = 'Le suddivisioni non si possono modificare durante il ciclo in standby.';
const CHART_RANGES = { '1S': 7, '1M': 30, '3M': 90, '1A': 365, 'Tutto': null };
const CHART = { W: 600, H: 220, L: 64, R: 12, T: 14, B: 28 };

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  bets: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M7 15h4"/>',
  history: '<path d="M4 20V4M4 20h16"/><path d="M8 15l3.5-4 3 2.5L20 7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 15V4M7 9l5-5 5 5M5 20h14"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
};

let state = null;               // stato globale, sempre validato
let draft = null;               // bozza delle suddivisioni in Impostazioni
let pendingNotice = null;       // messaggio mostrato al primo avvio (es. dati corrotti)
let modalCloseHandler = null;
const ui = { view: 'dashboard', betFilter: 'tutte', chartRange: '1M' };
const lastValues = {};          // ultimi valori mostrati, per le animazioni

const $ = sel => document.querySelector(sel);

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
const esc = escapeHTML;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function isInt(n) {
  return Number.isSafeInteger(n);
}

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayISO() {
  return toISODate(new Date());
}

function isISODate(s) {
  return typeof s === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(new Date(`${s}T00:00:00`).getTime());
}

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function hydrateIcons() {
  document.querySelectorAll('[data-icon]').forEach(el => {
    el.innerHTML = icon(el.dataset.icon);
  });
}

function emptyState(title, text, action = '') {
  return `<div class="empty"><strong>${esc(title)}</strong><p>${esc(text)}</p>${action}</div>`;
}

function emptyBlock(text) {
  return `<div class="chart-empty">${esc(text)}</div>`;
}

/* =====================================================================
   1. PARSING E FORMATTAZIONE
   ===================================================================== */

/**
 * Converte un testo come "10,50", "1.234,5" o "10.5" in centesimi (intero).
 * Ritorna null se l'input non è valido. Nessun passaggio in floating point.
 */
function parseDecimalToCents(input, { allowZero = false, maxCents = MAX_CENTS } = {}) {
  if (typeof input !== 'string') return null;
  let s = input.trim().replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [intPart, decPart = ''] = s.split('.');
  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > maxCents) return null;
  if (!allowZero && cents === 0) return null;
  return cents;
}

/** Valore in centesimi (o centesimi di punto) come testo da inserire in un campo. */
function inputMoney(cents) {
  return (cents / 100).toFixed(2).replace('.', ',');
}

function inputNumber(hundredths) {
  if (!Number.isInteger(hundredths)) return '';
  return (hundredths / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',');
}

const numberFormatters = {};
function fmtNumber(value, digits = 2) {
  if (!numberFormatters[digits]) {
    numberFormatters[digits] = new Intl.NumberFormat('it-IT', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }
  return numberFormatters[digits].format(value);
}

const moneyFormatters = {};
function fmtMoney(cents, showCents = state.settings.showCents) {
  const currency = state.settings.currency;
  const key = `${currency}-${showCents ? 2 : 0}`;
  if (!moneyFormatters[key]) {
    moneyFormatters[key] = new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency,
      minimumFractionDigits: showCents ? 2 : 0,
      maximumFractionDigits: showCents ? 2 : 0,
    });
  }
  return moneyFormatters[key].format(cents / 100);
}

function fmtSignedMoney(cents) {
  return `${cents > 0 ? '+' : ''}${fmtMoney(cents)}`;
}

function fmtPct(hundredths) {
  return `${fmtNumber(hundredths / 100)}%`;
}

function fmtSignedPct(pct) {
  return `${pct > 0 ? '+' : ''}${fmtNumber(pct)}%`;
}

function fmtOdds(oddsCents) {
  return fmtNumber(oddsCents / 100);
}

function fmtDate(value) {
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtShortDate(ms) {
  return new Date(ms).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
}

/* =====================================================================
   2. LOGICA MATEMATICA (pura, nessun accesso al DOM)
   ===================================================================== */

/** Ritorno potenziale = puntata × quota, arrotondato per difetto al centesimo. */
function potentialReturnCents(stakeCents, oddsCents) {
  return Math.floor((stakeCents * oddsCents) / 100);
}

function potentialProfitCents(stakeCents, oddsCents) {
  return potentialReturnCents(stakeCents, oddsCents) - stakeCents;
}

/** Denaro che rientra nel disponibile quando la schedina è conclusa. */
function betReturnCents(bet) {
  if (bet.status === BET_STATUS.VINTA) return bet.stakeCents + potentialProfitCents(bet.stakeCents, bet.oddsCents);
  if (bet.status === BET_STATUS.RIMBORSATA) return bet.stakeCents;
  return 0;
}

/**
 * Suddivide una base (in centesimi) tra i bucket.
 * I bucket non fermo sono arrotondati per difetto; i centesimi residui
 * restano nel bucket Fermo, senza essere distribuiti altrove.
 */
function allocateBuckets(baseCents, buckets) {
  const amounts = {};
  let fermoId = null;
  let others = 0;
  let operativoCents = 0;
  for (const b of buckets) {
    if (b.type === BUCKET_TYPE.FERMO) {
      fermoId = b.id;
      continue;
    }
    const amount = Math.floor((baseCents * b.pct) / PCT_TOTAL);
    amounts[b.id] = amount;
    others += amount;
    operativoCents += amount;
  }
  amounts[fermoId] = baseCents - others;
  return { amounts, fermoCents: amounts[fermoId], operativoCents };
}

function activeCycle(s) {
  return s.cycles.find(c => c.status === CYCLE_STATUS.ATTIVO) || null;
}

function isStandby(s) {
  return activeCycle(s) !== null;
}

function lastClosedCycle(s) {
  const closed = s.cycles.filter(c => c.status === CYCLE_STATUS.CHIUSO).sort((a, b) => a.number - b.number);
  return closed.length ? closed[closed.length - 1] : null;
}

function nextCycleNumber(s) {
  return s.cycles.reduce((max, c) => Math.max(max, c.number), 0) + 1;
}

function cycleBets(s, cycleId) {
  return s.bets.filter(b => b.cycleId === cycleId);
}

function cycleTotals(s, cycleId) {
  const t = {
    count: 0, stakedCents: 0, wonCents: 0, lostCents: 0, refundCents: 0, netCents: 0,
    won: 0, lost: 0, refunded: 0, open: 0,
  };
  for (const b of cycleBets(s, cycleId)) {
    t.count++;
    t.stakedCents += b.stakeCents;
    if (b.status === BET_STATUS.VINTA) {
      t.won++;
      t.wonCents += potentialProfitCents(b.stakeCents, b.oddsCents);
    } else if (b.status === BET_STATUS.PERSA) {
      t.lost++;
      t.lostCents += b.stakeCents;
    } else if (b.status === BET_STATUS.RIMBORSATA) {
      t.refunded++;
      t.refundCents += b.stakeCents;
    } else {
      t.open++;
    }
  }
  t.netCents = t.wonCents - t.lostCents;
  return t;
}

function cycleNetCents(s, cycleId) {
  return cycleTotals(s, cycleId).netCents;
}

/** Patrimonio alla fine del ciclo: base di apertura più il netto delle schedine concluse. */
function cycleEndCents(s, cycle) {
  return cycle.baseCents + cycleNetCents(s, cycle.id);
}

/**
 * Patrimonio complessivo.
 * - Con un ciclo in standby: base di apertura + risultati già registrati.
 * - Senza ciclo attivo: patrimonio dell'ultimo ciclo chiuso, o capitale iniziale.
 */
function getPatrimonio(s) {
  const ac = activeCycle(s);
  if (ac) return cycleEndCents(s, ac);
  const last = lastClosedCycle(s);
  return last ? cycleEndCents(s, last) : s.settings.initialCapitalCents;
}

/**
 * Fotografia completa dello stato, usata da dashboard, modali e validazione.
 * Regola chiave: le suddivisioni si calcolano sulla base di apertura del ciclo,
 * quindi restano ferme durante lo standby.
 * Disponibile = operativo di base + risultati già registrati − immobilizzato.
 */
function getSnapshot(s) {
  const ac = activeCycle(s);
  const patrimonio = getPatrimonio(s);
  const base = ac ? ac.baseCents : patrimonio;
  const alloc = allocateBuckets(base, s.settings.buckets);
  const immobilizedCents = s.bets
    .filter(b => b.status === BET_STATUS.APERTA)
    .reduce((sum, b) => sum + b.stakeCents, 0);
  const settledCents = ac ? cycleNetCents(s, ac.id) : 0;
  const availableCents = alloc.operativoCents + settledCents - immobilizedCents;
  const init = s.settings.initialCapitalCents;
  const resultCents = patrimonio - init;
  return {
    activeCycle: ac,
    base,
    alloc,
    patrimonio,
    fermoCents: alloc.fermoCents,
    operativoCents: alloc.operativoCents,
    immobilizedCents,
    availableCents,
    resultCents,
    returnPct: (resultCents / init) * 100,
  };
}

/** Controlli di coerenza dopo ogni modifica: il disponibile non può essere negativo. */
function checkInvariants(s) {
  const snap = getSnapshot(s);
  if (snap.availableCents < 0) return 'Capitale disponibile insufficiente per completare questa operazione.';
  if (snap.patrimonio < 0) return 'Il patrimonio non può diventare negativo.';
  return null;
}

/** Chiude il ciclo attivo quando tutte le sue schedine sono definite; lo elimina se è vuoto. */
function reconcileCycles(s) {
  const ac = activeCycle(s);
  if (!ac) return;
  const bets = cycleBets(s, ac.id);
  if (bets.length === 0) {
    s.cycles = s.cycles.filter(c => c.id !== ac.id);
    return;
  }
  if (bets.every(b => b.status !== BET_STATUS.APERTA)) {
    ac.status = CYCLE_STATUS.CHIUSO;
    ac.closedAt = new Date().toISOString();
  }
}

function isBetLocked(s, bet) {
  const cycle = s.cycles.find(c => c.id === bet.cycleId);
  return !cycle || cycle.status === CYCLE_STATUS.CHIUSO;
}

/* =====================================================================
   3. OPERAZIONI SULLO STATO
   Ogni funzione lavora su una copia dello stato. Se lancia un errore
   o se le invarianti falliscono, la copia viene scartata.
   ===================================================================== */

function ensureActiveCycle(s) {
  let cycle = activeCycle(s);
  if (!cycle) {
    cycle = {
      id: uid(),
      number: nextCycleNumber(s),
      status: CYCLE_STATUS.ATTIVO,
      openedAt: new Date().toISOString(),
      closedAt: null,
      baseCents: getPatrimonio(s),
    };
    s.cycles.push(cycle);
  }
  return cycle;
}

function opCreateBet(s, v) {
  const cycle = ensureActiveCycle(s);
  s.bets.push({
    id: uid(),
    name: v.name,
    date: v.date,
    stakeCents: v.stakeCents,
    oddsCents: v.oddsCents,
    status: BET_STATUS.APERTA,
    cycleId: cycle.id,
    note: v.note || '',
    createdAt: new Date().toISOString(),
    settledAt: null,
  });
}

function opUpdateBet(s, id, patch) {
  const bet = s.bets.find(b => b.id === id);
  if (!bet) throw new Error('Schedina non trovata.');
  if (isBetLocked(s, bet)) throw new Error(LOCK_MSG);
  const previousStatus = bet.status;
  Object.assign(bet, patch);
  if (patch.status !== undefined && patch.status !== previousStatus) {
    bet.settledAt = bet.status === BET_STATUS.APERTA ? null : new Date().toISOString();
  }
}

function opDeleteBet(s, id) {
  const bet = s.bets.find(b => b.id === id);
  if (!bet) throw new Error('Schedina non trovata.');
  if (isBetLocked(s, bet)) throw new Error(LOCK_MSG);
  s.bets = s.bets.filter(b => b.id !== id);
}

function opSetBuckets(s, buckets) {
  if (isStandby(s)) throw new Error(STANDBY_MSG);
  const err = validateBuckets(buckets);
  if (err) throw new Error(err);
  s.settings.buckets = buckets.map(b => ({
    id: String(b.id),
    name: b.name.trim(),
    type: b.type,
    pct: b.pct,
  }));
}

function opSetInitialCapital(s, cents) {
  if (s.cycles.length > 0) throw new Error('Il capitale iniziale è bloccato: esistono già dei cicli.');
  s.settings.initialCapitalCents = cents;
}

const PREF_VALIDATORS = {
  currency: v => CURRENCIES.includes(v),
  theme: v => THEMES.includes(v),
  showCents: v => typeof v === 'boolean',
  animate: v => typeof v === 'boolean',
};

function opSetPref(s, key, value) {
  if (!PREF_VALIDATORS[key] || !PREF_VALIDATORS[key](value)) throw new Error('Preferenza non valida.');
  s.settings[key] = value;
}

function opResetSettings(s) {
  if (isStandby(s)) throw new Error(STANDBY_MSG);
  const def = defaultSettings();
  s.settings.buckets = def.buckets;
  s.settings.currency = def.currency;
  s.settings.theme = def.theme;
  s.settings.showCents = def.showCents;
  s.settings.animate = def.animate;
  if (s.cycles.length === 0) s.settings.initialCapitalCents = def.initialCapitalCents;
}

/**
 * Applica una modifica in modo sicuro: lavora su una copia, chiude i cicli
 * completati, verifica le invarianti e solo a quel punto salva.
 * Ritorna null in caso di errore, oppure { closed } con il ciclo chiuso, se c'è.
 */
function commit(mutator, successMessage) {
  const closedBefore = new Set(
    state.cycles.filter(c => c.status === CYCLE_STATUS.CHIUSO).map(c => c.id)
  );
  const next = clone(state);
  try {
    mutator(next);
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
  reconcileCycles(next);
  const problem = checkInvariants(next);
  if (problem) {
    toast(problem, 'error');
    return null;
  }
  state = next;
  saveState();
  const closed = state.cycles.find(c => c.status === CYCLE_STATUS.CHIUSO && !closedBefore.has(c.id)) || null;
  render();
  if (closed) toast(`Ciclo #${closed.number} chiuso: risultati contabilizzati`, 'success');
  else if (successMessage) toast(successMessage, 'success');
  return { closed };
}

/* =====================================================================
   4. PERSISTENZA E VALIDAZIONE DEI DATI
   ===================================================================== */

function defaultSettings() {
  return {
    currency: 'EUR',
    initialCapitalCents: 10000,
    theme: 'dark',
    showCents: true,
    animate: true,
    buckets: [
      { id: uid(), name: 'Capitale fermo', type: BUCKET_TYPE.FERMO, pct: 8500 },
      { id: uid(), name: 'Capitale operativo', type: BUCKET_TYPE.OPERATIVO, pct: 1500 },
    ],
  };
}

function defaultState() {
  return {
    version: DATA_VERSION,
    startDate: todayISO(),
    settings: defaultSettings(),
    cycles: [],
    bets: [],
  };
}

/** Controlla la configurazione delle suddivisioni. Ritorna un messaggio d'errore o null. */
function validateBuckets(buckets) {
  if (!Array.isArray(buckets) || buckets.length < 1 || buckets.length > MAX_BUCKETS) {
    return `Le suddivisioni devono essere da 1 a ${MAX_BUCKETS}.`;
  }
  let sum = 0;
  let fermi = 0;
  for (const b of buckets) {
    if (!b || typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > MAX_NAME) {
      return `Ogni suddivisione deve avere un nome (massimo ${MAX_NAME} caratteri).`;
    }
    if (b.type !== BUCKET_TYPE.FERMO && b.type !== BUCKET_TYPE.OPERATIVO) {
      return 'Tipo di suddivisione non valido.';
    }
    if (!isInt(b.pct) || b.pct < 0 || b.pct > PCT_TOTAL) {
      return 'Percentuale non valida.';
    }
    if (b.type === BUCKET_TYPE.FERMO) fermi++;
    sum += b.pct;
  }
  if (fermi !== 1) return 'Serve esattamente una suddivisione di tipo "Fermo".';
  if (sum !== PCT_TOTAL) return `La somma delle percentuali deve essere 100% (ora ${fmtPct(sum)}).`;
  return null;
}

/** Copia pulita dei dati: solo campi noti, nessun campo sconosciuto passa. */
function sanitizeState(raw) {
  const st = raw.settings;
  const s = {
    version: DATA_VERSION,
    startDate: raw.startDate,
    settings: {
      currency: st.currency,
      initialCapitalCents: st.initialCapitalCents,
      theme: st.theme,
      showCents: st.showCents,
      animate: st.animate,
      buckets: st.buckets.map(b => ({
        id: String(b.id),
        name: b.name.trim(),
        type: b.type,
        pct: b.pct,
      })),
    },
    cycles: raw.cycles.map(c => ({
      id: c.id,
      number: c.number,
      status: c.status,
      openedAt: String(c.openedAt || ''),
      closedAt: c.closedAt || null,
      baseCents: c.baseCents,
    })),
    bets: raw.bets.map(b => ({
      id: b.id,
      name: b.name.trim(),
      date: b.date,
      stakeCents: b.stakeCents,
      oddsCents: b.oddsCents,
      status: b.status,
      cycleId: b.cycleId,
      note: typeof b.note === 'string' ? b.note.slice(0, MAX_NOTE) : '',
      createdAt: String(b.createdAt || ''),
      settledAt: b.settledAt || null,
    })),
  };
  reconcileCycles(s);
  return s;
}

/** Verifica completa della struttura dei dati. Ritorna un messaggio d'errore o null. */
function validateImportedState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'struttura non riconosciuta.';
  if (raw.version !== DATA_VERSION) return 'versione dei dati non supportata.';
  if (!isISODate(raw.startDate)) return 'data di inizio non valida.';

  const st = raw.settings;
  if (!st || typeof st !== 'object') return 'impostazioni mancanti.';
  if (!CURRENCIES.includes(st.currency)) return 'valuta non supportata.';
  if (!isInt(st.initialCapitalCents) || st.initialCapitalCents <= 0 || st.initialCapitalCents > MAX_CENTS) {
    return 'capitale iniziale non valido.';
  }
  if (!THEMES.includes(st.theme)) return 'tema non valido.';
  if (typeof st.showCents !== 'boolean' || typeof st.animate !== 'boolean') return 'preferenze non valide.';
  const bucketErr = validateBuckets(st.buckets);
  if (bucketErr) return bucketErr;

  if (!Array.isArray(raw.cycles) || !Array.isArray(raw.bets)) return 'cicli o schedine mancanti.';

  const cycleMap = new Map();
  for (const c of raw.cycles) {
    if (!c || typeof c.id !== 'string' || !isInt(c.number) || c.number < 1) return 'ciclo non valido.';
    if (!isInt(c.baseCents) || c.baseCents < 0) return 'base di un ciclo non valida.';
    if (c.status !== CYCLE_STATUS.ATTIVO && c.status !== CYCLE_STATUS.CHIUSO) return 'stato del ciclo non valido.';
    if (c.status === CYCLE_STATUS.CHIUSO && typeof c.closedAt !== 'string') return 'data di chiusura mancante.';
    if (cycleMap.has(c.id)) return 'ciclo duplicato.';
    cycleMap.set(c.id, c);
  }
  if (raw.cycles.filter(c => c.status === CYCLE_STATUS.ATTIVO).length > 1) return 'più di un ciclo attivo.';

  const betIds = new Set();
  for (const b of raw.bets) {
    if (!b || typeof b.id !== 'string' || betIds.has(b.id)) return 'schedina non valida o duplicata.';
    betIds.add(b.id);
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > MAX_NAME) return 'nome di una schedina non valido.';
    if (!isISODate(b.date)) return 'data di una schedina non valida.';
    if (!isInt(b.stakeCents) || b.stakeCents <= 0 || b.stakeCents > MAX_CENTS) return 'puntata non valida.';
    if (!isInt(b.oddsCents) || b.oddsCents < MIN_ODDS || b.oddsCents > MAX_ODDS) return 'quota non valida.';
    if (!Object.values(BET_STATUS).includes(b.status)) return 'stato di una schedina non valido.';
    const cycle = cycleMap.get(b.cycleId);
    if (!cycle) return 'schedina collegata a un ciclo inesistente.';
    if (cycle.status === CYCLE_STATUS.CHIUSO && b.status === BET_STATUS.APERTA) {
      return 'ciclo chiuso con schedine ancora aperte.';
    }
  }
  return checkInvariants(sanitizeState(raw));
}

function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    console.warn('localStorage non disponibile:', err);
    return defaultState();
  }
  if (!raw) return defaultState();
  try {
    const parsed = JSON.parse(raw);
    const problem = validateImportedState(parsed);
    if (problem) throw new Error(problem);
    return sanitizeState(parsed);
  } catch (err) {
    console.warn('Dati salvati non validi:', err);
    try {
      localStorage.setItem(`${STORAGE_KEY}.backup`, raw);
    } catch (_) {
      // Spazio esaurito: non c'è altro da fare.
    }
    pendingNotice = 'I dati salvati non erano validi. Ne ho creato una copia di sicurezza e ho avviato una nuova sessione.';
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Salvataggio fallito:', err);
    toast('Impossibile salvare i dati: spazio di archiviazione esaurito.', 'error');
  }
}

/* =====================================================================
   5. GRAFICI SVG
   ===================================================================== */

/** Serie del patrimonio: capitale iniziale, fine di ogni ciclo chiuso, valore live se c'è un ciclo attivo. */
function patrimonioSeries(s) {
  const start = new Date(`${s.startDate}T00:00:00`).getTime();
  const points = [{ t: start, v: s.settings.initialCapitalCents }];
  const closed = s.cycles
    .filter(c => c.status === CYCLE_STATUS.CHIUSO)
    .sort((a, b) => a.number - b.number);
  for (const c of closed) {
    points.push({ t: new Date(c.closedAt).getTime(), v: cycleEndCents(s, c) });
  }
  if (activeCycle(s)) points.push({ t: Date.now(), v: getPatrimonio(s) });
  return points;
}

/** Mantiene i punti dell'intervallo richiesto, più il punto precedente per far partire la linea. */
function filterSeries(points, days) {
  if (!days) return points;
  const cutoff = Date.now() - days * 86400000;
  const before = points.filter(p => p.t < cutoff).pop();
  const inside = points.filter(p => p.t >= cutoff);
  return before ? [before, ...inside] : inside;
}

function lineChart(points, format = v => String(v)) {
  if (!points.length) return emptyBlock('Nessun dato ancora');
  const { W, H, L, R, T, B } = CHART;
  const pts = points.length === 1
    ? [points[0], { t: points[0].t + 86400000, v: points[0].v }]
    : points;
  const minT = pts[0].t;
  const maxT = pts[pts.length - 1].t;
  const spanT = (maxT - minT) || 1;
  const values = pts.map(p => p.v);
  const rawLo = Math.min(...values);
  const rawHi = Math.max(...values);
  const pad = Math.max((rawHi - rawLo) * 0.12, 1);
  const lo = rawLo - pad;
  const hi = rawHi + pad;
  const x = t => L + ((t - minT) / spanT) * (W - L - R);
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(maxT).toFixed(1)},${H - B} L${x(minT).toFixed(1)},${H - B} Z`;
  const up = pts[pts.length - 1].v >= pts[0].v;
  const color = up ? 'var(--green)' : 'var(--red)';
  const gradId = up ? 'grad-up' : 'grad-down';
  const grid = [0, 1, 2, 3].map(i => {
    const v = lo + ((hi - lo) * i) / 3;
    const yy = y(v).toFixed(1);
    return `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>`
      + `<text class="axis" x="${L - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${esc(format(v))}</text>`;
  }).join('');
  const dots = pts.map(p =>
    `<circle class="dot-pt" cx="${x(p.t).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3.5">`
    + `<title>${esc(fmtShortDate(p.t))}: ${esc(format(p.v))}</title></circle>`
  ).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafico andamento">
    <defs>
      <linearGradient id="${gradId}" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${grid}
    <path d="${area}" fill="url(#${gradId})"/>
    <path d="${line}" class="line" style="stroke:${color}"/>
    ${dots}
    <text class="axis" x="${L}" y="${H - 6}">${esc(fmtShortDate(minT))}</text>
    <text class="axis" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(fmtShortDate(maxT))}</text>
  </svg>`;
}

function barChart(items, format = v => String(v)) {
  if (!items.length) return emptyBlock('Nessun ciclo chiuso ancora');
  const { W, H, L, R, T, B } = CHART;
  const maxAbs = Math.max(1, ...items.map(i => Math.abs(i.value)));
  const half = (H - T - B) / 2;
  const mid = T + half;
  const slot = (W - L - R) / items.length;
  const bw = Math.min(38, slot * 0.6);
  const bars = items.map((it, i) => {
    const cx = L + slot * i + slot / 2;
    const h = Math.max(2, (Math.abs(it.value) / maxAbs) * half);
    const yy = it.value >= 0 ? mid - h : mid;
    const cls = it.value >= 0 ? 'bar-pos' : 'bar-neg';
    return `<rect class="${cls}" x="${(cx - bw / 2).toFixed(1)}" y="${yy.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4">`
      + `<title>${esc(it.label)}: ${esc(format(it.value))}</title></rect>`
      + `<text class="axis" x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Profitti e perdite per ciclo">
    <line class="grid" x1="${L}" x2="${W - R}" y1="${mid}" y2="${mid}"/>
    ${bars}
  </svg>`;
}

/** Statistiche aggregate calcolate sempre dalle schedine, mai da totali salvati. */
function computeStats(s) {
  const closed = s.cycles
    .filter(c => c.status === CYCLE_STATUS.CHIUSO)
    .sort((a, b) => a.number - b.number);
  const init = s.settings.initialCapitalCents;
  const counts = { vinta: 0, persa: 0, rimborsata: 0 };
  let returned = 0;
  for (const b of s.bets) {
    if (b.status === BET_STATUS.APERTA) continue;
    counts[b.status]++;
    returned += betReturnCents(b);
  }
  const nets = closed.map(c => ({ c, net: cycleNetCents(s, c.id) }));
  const positives = nets.filter(x => x.net > 0).length;
  return {
    closed,
    positives,
    counts,
    returned,
    pctPositive: closed.length ? (positives / closed.length) * 100 : null,
    staked: s.bets.reduce((sum, b) => sum + b.stakeCents, 0),
    yieldPct: ((getPatrimonio(s) - init) / init) * 100,
    profitBars: nets.map(x => ({ label: `#${x.c.number}`, value: x.net })),
    returnSeries: closed.map(c => ({
      t: new Date(c.closedAt).getTime(),
      v: ((cycleEndCents(s, c) - init) / init) * 100,
    })),
  };
}
/* =====================================================================
   6. INTERFACCIA
   ===================================================================== */

/* ---------- 6.1 Notifiche e modali ---------- */

/** Mostra un messaggio temporaneo. type: 'success' | 'error'. */
function toast(message, type = 'success') {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 3400);
}

/** Apre la modale con il contenuto indicato. Ritorna l'elemento .modal. */
function openModal(title, bodyHTML, { wide = false, onClose = null } = {}) {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-overlay" data-close></div>
    <section class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button type="button" class="modal-x" data-close aria-label="Chiudi">${icon('x')}</button>
      <h2 id="modal-title">${esc(title)}</h2>
      <div class="modal-body">${bodyHTML}</div>
    </section>`;
  modalCloseHandler = onClose;
  root.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));
  return root.querySelector('.modal');
}

function closeModal() {
  const root = $('#modal-root');
  if (!root) return;
  root.classList.remove('open');
  const cb = modalCloseHandler;
  modalCloseHandler = null;
  setTimeout(() => {
    if (!root.classList.contains('open')) {
      root.hidden = true;
      root.innerHTML = '';
    }
  }, 220);
  if (cb) cb();
}

/** Finestra di conferma per le operazioni distruttive. */
function confirmDialog({ title, text, label, danger = false, onConfirm }) {
  const modal = openModal(title, `
    <div class="confirm"><p class="muted">${esc(text)}</p></div>
    <div class="modal-actions">
      <button type="button" class="btn ghost" data-close>Annulla</button>
      <button type="button" class="btn ${danger ? 'danger' : 'primary'}" id="confirm-ok">${esc(label)}</button>
    </div>`);
  modal.querySelector('#confirm-ok').addEventListener('click', () => {
    closeModal();
    onConfirm();
  });
}

/* ---------- 6.2 Navigazione e render ---------- */

const VIEWS = {
  dashboard: { title: 'Dashboard', subtitle: () => dashboardSubtitle(), render: renderDashboard },
  schedine: { title: 'Schedine', subtitle: () => 'Registrazione e stato delle schedine', render: renderBets },
  storico: { title: 'Storico', subtitle: () => 'Cicli chiusi e statistiche', render: renderHistory },
  impostazioni: { title: 'Impostazioni', subtitle: () => 'Suddivisioni, preferenze e dati', render: renderSettings },
};

function dashboardSubtitle() {
  const ac = activeCycle(state);
  return ac ? `Ciclo #${ac.number} in standby` : 'Nessun ciclo attivo';
}

function setView(name) {
  if (!VIEWS[name]) return;
  ui.view = name;
  if (name === 'impostazioni') draft = clone(state.settings.buckets);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  render();
}

/** Applica tema e animazioni scelti nelle preferenze. */
function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  document.body.classList.toggle('no-anim', !state.settings.animate);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', state.settings.theme === 'light' ? '#f4f5f7' : '#0b0c0e');
}

/** Ridisegna la vista corrente. Le modali non vengono toccate. */
function render() {
  applyTheme();
  const view = VIEWS[ui.view] || VIEWS.dashboard;
  document.querySelectorAll('[data-nav]').forEach(btn => {
    const on = btn.dataset.nav === ui.view;
    btn.classList.toggle('active', on);
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  $('#view-title').textContent = view.title;
  $('#view-subtitle').textContent = view.subtitle();
  $('#new-bet-btn').hidden = ui.view === 'impostazioni';
  const container = $('#view');
  container.innerHTML = view.render();
  animateChangedValues(container);
}

/** Evidenzia con un'animazione discreta le card i cui valori sono cambiati. */
function animateChangedValues(container) {
  container.querySelectorAll('[data-key][data-val]').forEach(el => {
    const key = el.dataset.key;
    const val = el.dataset.val;
    const prev = lastValues[key];
    lastValues[key] = val;
    if (prev !== undefined && prev !== val && state.settings.animate) {
      const card = el.closest('.metric, .hero');
      if (!card) return;
      card.classList.remove('value-changed');
      void card.offsetWidth; // riavvia l'animazione
      card.classList.add('value-changed');
      setTimeout(() => card.classList.remove('value-changed'), 650);
    }
  });
}

/* ---------- 6.3 Helper di presentazione ---------- */

function toneClass(value) {
  if (value > 0) return 'pos';
  if (value < 0) return 'neg';
  return '';
}

function metricCard(key, label, value, text, hint = '', tone = '') {
  return `
    <div class="card metric ${tone}" data-key="${esc(key)}" data-val="${esc(String(value))}">
      <span class="metric-label">${esc(label)}</span>
      <span class="metric-value">${esc(text)}</span>
      ${hint ? `<small>${esc(hint)}</small>` : ''}
    </div>`;
}

function rangeSwitch() {
  return `<div class="seg" role="group" aria-label="Intervallo temporale">${Object.keys(CHART_RANGES).map(k =>
    `<button type="button" class="${k === ui.chartRange ? 'on' : ''}" data-action="chart-range" data-value="${k}">${k}</button>`
  ).join('')}</div>`;
}

/** Schedine dalla più recente alla più vecchia. */
function sortedBets() {
  return [...state.bets].sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/** Riga dell'esito di una schedina: etichetta, testo e tono colore. */
function betResultLine(bet) {
  switch (bet.status) {
    case BET_STATUS.VINTA:
      return { label: 'Profitto', text: fmtSignedMoney(potentialProfitCents(bet.stakeCents, bet.oddsCents)), tone: 'pos' };
    case BET_STATUS.PERSA:
      return { label: 'Perdita', text: `-${fmtMoney(bet.stakeCents)}`, tone: 'neg' };
    case BET_STATUS.RIMBORSATA:
      return { label: 'Rimborso', text: fmtMoney(bet.stakeCents), tone: '' };
    default:
      return { label: 'Ritorno potenziale', text: fmtMoney(potentialReturnCents(bet.stakeCents, bet.oddsCents)), tone: '' };
  }
}

function betCard(bet) {
  const res = betResultLine(bet);
  return `
    <button type="button" class="bet-card" data-action="open-bet" data-id="${esc(bet.id)}">
      <div class="bet-main">
        <div><strong>${esc(bet.name)}</strong><small>${esc(fmtDate(bet.date))}</small></div>
        <span class="pill ${bet.status}">${STATUS_LABEL[bet.status]}</span>
      </div>
      <div class="bet-meta">
        <span>Puntata <b>${esc(fmtMoney(bet.stakeCents))}</b></span>
        <span>Quota <b>${esc(fmtOdds(bet.oddsCents))}</b></span>
        <span>${res.label} <b class="${res.tone}">${esc(res.text)}</b></span>
      </div>
    </button>`;
}

/* ---------- 6.4 Dashboard ---------- */

function renderDashboard() {
  const snap = getSnapshot(state);
  const init = state.settings.initialCapitalCents;
  const fermo = state.settings.buckets.find(b => b.type === BUCKET_TYPE.FERMO);
  const openCount = state.bets.filter(b => b.status === BET_STATUS.APERTA).length;
  const buckets = state.settings.buckets.map(b => ({ ...b, amount: snap.alloc.amounts[b.id] ?? 0 }));
  const recent = sortedBets().slice(0, 5);

  const banner = snap.activeCycle
    ? `<div class="banner standby">
         <span class="pulse-dot"></span>
         <div>
           <strong>Ciclo #${snap.activeCycle.number} in standby</strong>
           <span>Le suddivisioni restano calcolate sul patrimonio di apertura (${esc(fmtMoney(snap.activeCycle.baseCents))}). Il ciclo si chiude quando tutte le schedine sono definite.</span>
         </div>
       </div>`
    : `<div class="banner">
         <div>
           <strong>Nessun ciclo attivo</strong>
           <span>Registra una schedina per aprire il prossimo ciclo.</span>
         </div>
       </div>`;

  return `
    ${banner}

    <section class="card hero" data-key="patrimonio" data-val="${snap.patrimonio}">
      <div>
        <small>Patrimonio totale</small>
        <span class="hero-value">${esc(fmtMoney(snap.patrimonio))}</span>
        <small class="${toneClass(snap.resultCents)}">${esc(fmtSignedMoney(snap.resultCents))} · ${esc(fmtSignedPct(snap.returnPct))} dal capitale iniziale</small>
      </div>
    </section>

    <section class="metrics">
      ${metricCard('fermo', 'Capitale fermo', snap.fermoCents, fmtMoney(snap.fermoCents),
        fermo ? `${fmtPct(fermo.pct)} sulla base di calcolo` : '')}
      ${metricCard('operativo', 'Capitale operativo', snap.operativoCents, fmtMoney(snap.operativoCents),
        `Base ${fmtMoney(snap.base)}`)}
      ${metricCard('immobilizzato', 'Capitale immobilizzato', snap.immobilizedCents, fmtMoney(snap.immobilizedCents),
        `${openCount} schedine aperte`)}
      ${metricCard('disponibile', 'Capitale disponibile', snap.availableCents, fmtMoney(snap.availableCents),
        'Operativo non impegnato', snap.availableCents < 0 ? 'neg' : '')}
      ${metricCard('risultato', 'Risultato economico', snap.resultCents, fmtSignedMoney(snap.resultCents),
        `Dal capitale iniziale di ${fmtMoney(init)}`, toneClass(snap.resultCents))}
      ${metricCard('rendimento', 'Rendimento', snap.returnPct.toFixed(2), fmtSignedPct(snap.returnPct),
        'Rispetto al capitale iniziale', toneClass(snap.returnPct))}
    </section>

    <section class="split">
      <div class="card">
        <div class="card-head">
          <div><h2>Andamento del patrimonio</h2><small>Capitale iniziale e fine di ogni ciclo</small></div>
          ${rangeSwitch()}
        </div>
        ${lineChart(filterSeries(patrimonioSeries(state), CHART_RANGES[ui.chartRange]), v => fmtMoney(v, false))}
      </div>

      <div class="card">
        <div class="card-head">
          <div><h2>Suddivisione</h2><small>Calcolata su ${esc(fmtMoney(snap.base))}</small></div>
        </div>
        <ul class="breakdown">
          ${buckets.map(b => `
            <li>
              <span class="dot ${b.type}"></span>
              <div class="grow">${esc(b.name)}<small> · ${esc(fmtPct(b.pct))}</small></div>
              <b>${esc(fmtMoney(b.amount))}</b>
            </li>`).join('')}
        </ul>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Ultime schedine</h2>
        ${state.bets.length ? '<button type="button" class="link-btn" data-action="view-bets">Vedi tutte</button>' : ''}
      </div>
      ${recent.length
        ? `<div class="bet-list">${recent.map(betCard).join('')}</div>`
        : emptyState('Nessuna schedina',
            'Registra la prima schedina: il ciclo si aprirà automaticamente.',
            '<button type="button" class="btn primary" data-action="new-bet">Nuova schedina</button>')}
    </section>`;
}

/* ---------- 6.5 Schedine ---------- */

function renderBets() {
  const filters = `<div class="seg wrap" role="group" aria-label="Filtra per stato">${FILTER_OPTIONS.map(([v, l]) =>
    `<button type="button" class="${v === ui.betFilter ? 'on' : ''}" data-action="filter-bets" data-value="${v}">${l}</button>`
  ).join('')}</div>`;

  const all = sortedBets();
  const list = all.filter(b => ui.betFilter === 'tutte' || b.status === ui.betFilter);

  let body;
  if (!all.length) {
    body = emptyState('Nessuna schedina',
      'Qui troverai tutte le schedine registrate, aperte e concluse.',
      '<button type="button" class="btn primary" data-action="new-bet">Nuova schedina</button>');
  } else if (!list.length) {
    body = emptyState('Nessun risultato', 'Nessuna schedina corrisponde a questo filtro.');
  } else {
    body = `<div class="bet-list">${list.map(betCard).join('')}</div>`;
  }

  return `
    <section class="card">
      <div class="card-head"><h2>Schedine</h2>${filters}</div>
    </section>
    ${body}`;
}

function openBetDetail(id) {
  const bet = state.bets.find(b => b.id === id);
  if (!bet) return;
  const cycle = state.cycles.find(c => c.id === bet.cycleId);
  const locked = isBetLocked(state, bet);
  const res = betResultLine(bet);
  const esito = bet.status === BET_STATUS.APERTA ? 'In corso' : `${res.label}: ${res.text}`;
  const statusButtons = Object.keys(STATUS_LABEL)
    .filter(s => s !== bet.status)
    .map(s => `<button type="button" class="btn" data-action="status-bet" data-id="${esc(bet.id)}" data-value="${s}">${s === BET_STATUS.APERTA ? 'Riapri' : `Segna ${STATUS_LABEL[s].toLowerCase()}`}</button>`)
    .join('');

  const body = `
    <div class="detail-head">
      <div><span class="eyebrow">Ciclo #${cycle ? cycle.number : '—'} · ${esc(fmtDate(bet.date))}</span></div>
      <span class="pill ${bet.status}">${STATUS_LABEL[bet.status]}</span>
    </div>
    <dl class="detail-grid">
      <div><dt>Puntata</dt><dd>${esc(fmtMoney(bet.stakeCents))}</dd></div>
      <div><dt>Quota</dt><dd>${esc(fmtOdds(bet.oddsCents))}</dd></div>
      <div><dt>Ritorno potenziale</dt><dd>${esc(fmtMoney(potentialReturnCents(bet.stakeCents, bet.oddsCents)))}</dd></div>
      <div><dt>Profitto potenziale</dt><dd>${esc(fmtSignedMoney(potentialProfitCents(bet.stakeCents, bet.oddsCents)))}</dd></div>
      <div><dt>Esito</dt><dd class="${res.tone}">${esc(esito)}</dd></div>
      <div><dt>Stato</dt><dd>${STATUS_LABEL[bet.status]}</dd></div>
    </dl>
    ${bet.note ? `<p class="note">${esc(bet.note)}</p>` : ''}
    ${locked
      ? `<p class="note lock">${icon('lock')}<span>${esc(LOCK_MSG)}</span></p>`
      : `<div class="status-actions">${statusButtons}</div>
         <div class="modal-actions split-actions">
           <button type="button" class="btn danger" data-action="delete-bet" data-id="${esc(bet.id)}">${icon('trash')}Elimina</button>
           <button type="button" class="btn primary" data-action="edit-bet" data-id="${esc(bet.id)}">${icon('edit')}Modifica</button>
         </div>`}`;

  openModal(bet.name, body);
}

/**
 * Modale di creazione o modifica. Con id modifica la schedina esistente.
 * La validazione in tempo reale mostra il disponibile e il ritorno previsto.
 */
function openBetForm(id = null) {
  const bet = id ? state.bets.find(b => b.id === id) : null;
  if (id && !bet) return;
  if (bet && isBetLocked(state, bet)) {
    toast(LOCK_MSG, 'error');
    return;
  }

  const v = bet
    ? { name: bet.name, date: bet.date, stake: inputMoney(bet.stakeCents), odds: inputNumber(bet.oddsCents), note: bet.note }
    : { name: '', date: todayISO(), stake: '', odds: '', note: '' };

  const body = `
    <div class="bet-form">
      <label class="field">
        <span>Nome o identificativo</span>
        <input id="f-name" maxlength="${MAX_NAME}" value="${esc(v.name)}" placeholder="Es. Serie A · 14ª giornata" autocomplete="off">
      </label>
      <div class="row-2">
        <label class="field">
          <span>Data</span>
          <input id="f-date" type="date" value="${esc(v.date)}">
        </label>
        <label class="field">
          <span>Quota complessiva</span>
          <input id="f-odds" inputmode="decimal" value="${esc(v.odds)}" placeholder="2,50">
        </label>
      </div>
      <label class="field">
        <span>Importo puntato</span>
        <input id="f-stake" inputmode="decimal" value="${esc(v.stake)}" placeholder="10,00">
      </label>
      <div class="preview">
        <div><span>Disponibile per la puntata</span><b id="p-avail">—</b></div>
        <div><span>Ritorno potenziale</span><b id="p-return">—</b></div>
        <div><span>Profitto potenziale</span><b id="p-profit">—</b></div>
      </div>
      <label class="field">
        <span>Note (facoltative)</span>
        <textarea id="f-note" rows="2" maxlength="${MAX_NOTE}">${esc(v.note)}</textarea>
      </label>
      <p class="field-error" id="f-error"></p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close>Annulla</button>
        <button type="button" class="btn primary" id="f-submit">${bet ? 'Salva modifiche' : 'Registra schedina'}</button>
      </div>
    </div>`;

  const modal = openModal(bet ? 'Modifica schedina' : 'Nuova schedina', body);
  const get = sel => modal.querySelector(sel);

  /** Disponibile per questa schedina: se è già aperta, la sua puntata è inclusa nell'immobilizzato. */
  const availableForThis = () => {
    const snap = getSnapshot(state);
    return snap.availableCents + (bet && bet.status === BET_STATUS.APERTA ? bet.stakeCents : 0);
  };

  const refresh = () => {
    const stake = parseDecimalToCents(get('#f-stake').value);
    const odds = parseDecimalToCents(get('#f-odds').value);
    const validOdds = odds !== null && odds >= MIN_ODDS && odds <= MAX_ODDS;
    const available = availableForThis();
    get('#p-avail').textContent = fmtMoney(available);
    get('#p-return').textContent = stake && validOdds ? fmtMoney(potentialReturnCents(stake, odds)) : '—';
    get('#p-profit').textContent = stake && validOdds ? fmtSignedMoney(potentialProfitCents(stake, odds)) : '—';
    get('#f-error').textContent = stake && stake > available ? 'Supera il capitale disponibile.' : '';
  };

  const submit = () => {
    const errEl = get('#f-error');
    errEl.textContent = '';
    const name = get('#f-name').value.trim();
    const date = get('#f-date').value;
    const stake = parseDecimalToCents(get('#f-stake').value);
    const odds = parseDecimalToCents(get('#f-odds').value);
    const note = get('#f-note').value.trim().slice(0, MAX_NOTE);

    let msg = null;
    if (!name) msg = 'Inserisci un nome o un identificativo.';
    else if (name.length > MAX_NAME) msg = `Il nome non può superare ${MAX_NAME} caratteri.`;
    else if (!isISODate(date)) msg = 'Data non valida.';
    else if (stake === null) msg = 'Importo puntato non valido (es. 10,50).';
    else if (odds === null || odds < MIN_ODDS || odds > MAX_ODDS) {
      msg = `La quota deve essere compresa tra ${fmtOdds(MIN_ODDS)} e ${fmtOdds(MAX_ODDS)}.`;
    } else if (stake > availableForThis()) msg = 'Supera il capitale disponibile.';

    if (msg) {
      errEl.textContent = msg;
      return;
    }

    const patch = { name, date, stakeCents: stake, oddsCents: odds, note };
    const res = bet
      ? commit(s => opUpdateBet(s, id, patch), 'Schedina aggiornata')
      : commit(s => opCreateBet(s, patch), 'Schedina registrata');
    if (res) closeModal();
  };

  modal.addEventListener('input', refresh);
  get('#f-submit').addEventListener('click', submit);
  refresh();
}

/* ---------- 6.6 Storico ---------- */

function cycleRow(c) {
  const net = cycleNetCents(state, c.id);
  const count = cycleBets(state, c.id).length;
  return `
    <div class="cycle-row" data-action="open-cycle" data-id="${esc(c.id)}">
      <div>
        <strong>Ciclo #${c.number}</strong>
        <small>Chiuso il ${esc(fmtDate(c.closedAt))} · ${count} schedine</small>
      </div>
      <div class="cycle-right">
        <b class="${toneClass(net)}">${esc(fmtSignedMoney(net))}</b>
        <small>Capitale ${esc(fmtMoney(cycleEndCents(state, c)))}</small>
      </div>
    </div>`;
}

function openCycleSummary(id) {
  const c = state.cycles.find(x => x.id === id);
  if (!c) return;
  const t = cycleTotals(state, c.id);
  const body = `
    <div class="summary-head">
      <span class="eyebrow">Chiuso il ${esc(fmtDate(c.closedAt))}</span>
    </div>
    <dl class="summary-list">
      <div><dt>Capitale iniziale</dt><dd>${esc(fmtMoney(c.baseCents))}</dd></div>
      <div><dt>Totale puntato</dt><dd>${esc(fmtMoney(t.stakedCents))}</dd></div>
      <div><dt>Vincite</dt><dd class="pos">${esc(fmtSignedMoney(t.wonCents))}</dd></div>
      <div><dt>Perdite</dt><dd class="neg">${t.lostCents ? `-${esc(fmtMoney(t.lostCents))}` : esc(fmtMoney(0))}</dd></div>
      <div><dt>Rimborsi</dt><dd>${esc(fmtMoney(t.refundCents))}</dd></div>
      <div><dt>Schedine</dt><dd>${t.won} vinte · ${t.lost} perse · ${t.refunded} rimborsate</dd></div>
      <div class="total"><dt>Profitto netto</dt><dd class="${toneClass(t.netCents)}">${esc(fmtSignedMoney(t.netCents))}</dd></div>
      <div class="total"><dt>Capitale finale</dt><dd>${esc(fmtMoney(cycleEndCents(state, c)))}</dd></div>
    </dl>`;
  openModal(`Ciclo #${c.number}`, body);
}

function renderHistory() {
  const stats = computeStats(state);
  const closedDesc = [...stats.closed].reverse();
  const archived = state.bets
    .filter(b => b.status !== BET_STATUS.APERTA)
    .sort((a, b) => (b.settledAt || '').localeCompare(a.settledAt || ''));
  const total = stats.counts.vinta + stats.counts.persa + stats.counts.rimborsata;

  const dist = [
    ['vinta', 'Vinte'],
    ['persa', 'Perse'],
    ['rimborsata', 'Rimborsate'],
  ].map(([k, label]) => {
    const n = stats.counts[k];
    const pct = total ? (n / total) * 100 : 0;
    return `
      <div class="dist-row">
        <div class="dist-label"><span>${label}</span><span>${n} · ${fmtNumber(pct, 0)}%</span></div>
        <div class="bar"><span class="${k}" style="width:${pct.toFixed(1)}%"></span></div>
      </div>`;
  }).join('');

  return `
    <section class="metrics">
      ${metricCard('cicli', 'Cicli chiusi', stats.closed.length, String(stats.closed.length))}
      ${metricCard('positivi', 'Cicli positivi',
        stats.pctPositive === null ? '' : stats.pctPositive,
        stats.pctPositive === null ? '—' : `${fmtNumber(stats.pctPositive, 0)}%`)}
      ${metricCard('rend-tot', 'Rendimento complessivo', stats.yieldPct.toFixed(2),
        fmtSignedPct(stats.yieldPct), '', toneClass(stats.yieldPct))}
      ${metricCard('esiti', 'Vinte · Perse · Rimborsate', total,
        `${stats.counts.vinta} · ${stats.counts.persa} · ${stats.counts.rimborsata}`)}
      ${metricCard('puntato', 'Totale puntato', stats.staked, fmtMoney(stats.staked))}
      ${metricCard('incassato', 'Totale incassato', stats.returned, fmtMoney(stats.returned),
        'Puntate restituite e vincite')}
    </section>

    <section class="split">
      <div class="card">
        <div class="card-head"><h2>Evoluzione del patrimonio</h2></div>
        ${lineChart(patrimonioSeries(state), v => fmtMoney(v, false))}
      </div>
      <div class="card">
        <div class="card-head"><h2>Profitti e perdite per ciclo</h2></div>
        ${barChart(stats.profitBars, v => fmtSignedMoney(v))}
      </div>
    </section>

    <section class="split">
      <div class="card">
        <div class="card-head"><h2>Distribuzione dei risultati</h2></div>
        ${total ? dist : emptyBlock('Nessuna schedina conclusa')}
      </div>
      <div class="card">
        <div class="card-head"><h2>Andamento del rendimento</h2></div>
        ${lineChart(stats.returnSeries, v => `${fmtNumber(v)}%`)}
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>Cicli</h2></div>
      ${closedDesc.length
        ? closedDesc.map(cycleRow).join('')
        : emptyBlock('Nessun ciclo chiuso ancora')}
    </section>

    <section class="card">
      <div class="card-head"><h2>Archivio schedine</h2></div>
      ${archived.length
        ? `<div class="bet-list">${archived.map(betCard).join('')}</div>`
        : emptyBlock('Nessuna schedina conclusa ancora')}
    </section>`;
}

/* ---------- 6.7 Impostazioni ---------- */

function bucketRowHTML(b, locked, amount, canRemove) {
  const dis = locked ? 'disabled' : '';
  return `
    <div class="bucket-row" data-bid="${esc(b.id)}">
      <input class="bucket-name" data-bkey="name" maxlength="${MAX_NAME}" value="${esc(b.name)}" aria-label="Nome suddivisione" ${dis}>
      <select data-bkey="type" aria-label="Tipo" ${dis}>
        <option value="${BUCKET_TYPE.FERMO}" ${b.type === BUCKET_TYPE.FERMO ? 'selected' : ''}>Fermo</option>
        <option value="${BUCKET_TYPE.OPERATIVO}" ${b.type === BUCKET_TYPE.OPERATIVO ? 'selected' : ''}>Operativo</option>
      </select>
      <div class="pct-field">
        <input data-bkey="pct" inputmode="decimal" value="${esc(inputNumber(b.pct))}" aria-label="Percentuale" ${dis}>
        <span>%</span>
      </div>
      <div class="bucket-amount">${esc(fmtMoney(amount))}</div>
      <button type="button" class="icon-btn" data-action="bucket-remove" data-id="${esc(b.id)}"
        aria-label="Rimuovi suddivisione" ${locked || !canRemove ? 'disabled' : ''}>${icon('x')}</button>
    </div>`;
}

function toggleRow(label, hint, key, checked) {
  return `
    <label class="toggle-row">
      <span>${esc(label)}<small>${esc(hint)}</small></span>
      <span class="switch">
        <input type="checkbox" data-pref="${key}" ${checked ? 'checked' : ''}>
        <i></i>
      </span>
    </label>`;
}

function renderSettings() {
  const locked = isStandby(state);
  const prefs = state.settings;
  const hasCycles = state.cycles.length > 0;
  const base = getSnapshot(state).base;
  const alloc = allocateBuckets(base, draft.map(b => ({ ...b, pct: b.pct ?? 0 })));
  const sum = draft.reduce((acc, b) => acc + (b.pct ?? 0), 0);
  const canSave = !locked && sum === PCT_TOTAL && draft.every(b => b.pct !== null);
  const canAdd = !locked && draft.length < MAX_BUCKETS;
  const canRemove = draft.length > 1;

  return `
    <section class="card settings-card">
      <div class="card-head">
        <div>
          <h2>Suddivisione del capitale</h2>
          <small>Le percentuali si applicano al patrimonio e devono sommare 100%.</small>
        </div>
      </div>

      ${locked
        ? `<div class="banner standby"><span class="pulse-dot"></span><div><strong>Ciclo in standby</strong><span>${esc(STANDBY_MSG)}</span></div></div>`
        : ''}

      <div class="bucket-head">
        <span>Nome</span><span>Tipo</span><span>Quota</span><span>Importo</span><span></span>
      </div>
      <div class="bucket-list">
        ${draft.map(b => bucketRowHTML(b, locked, alloc.amounts[b.id] ?? 0, canRemove)).join('')}
      </div>

      <div class="bucket-foot">
        <div class="inline-actions">
          <span>Totale <b id="bucket-total" class="bucket-total ${sum === PCT_TOTAL ? 'ok' : 'bad'}">${esc(fmtPct(sum))}</b></span>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn ghost" data-action="bucket-add" ${canAdd ? '' : 'disabled'}>${icon('plus')}Aggiungi</button>
          <button type="button" class="btn ghost" data-action="bucket-reset" ${locked ? 'disabled' : ''}>Ripristina 85 / 15</button>
          <button type="button" class="btn primary" id="bucket-save" data-action="bucket-save" ${canSave ? '' : 'disabled'}>Salva suddivisioni</button>
        </div>
        <p class="hint">Serve esattamente una suddivisione di tipo Fermo. Gli arrotondamenti sono per difetto e i centesimi residui restano nel Fermo.</p>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <div>
          <h2>Capitale iniziale</h2>
          <small>Punto di partenza del rendimento.</small>
        </div>
      </div>
      <div class="inline-form">
        <label class="field">
          <span>Importo (${esc(prefs.currency)})</span>
          <input id="init-capital" inputmode="decimal" value="${esc(inputMoney(prefs.initialCapitalCents))}" ${hasCycles ? 'disabled' : ''}>
        </label>
        <button type="button" class="btn primary" data-action="save-initial" ${hasCycles ? 'disabled' : ''}>Salva</button>
      </div>
      ${hasCycles ? '<p class="hint">Bloccato: esistono già dei cicli.</p>' : ''}
    </section>

    <section class="card">
      <div class="card-head"><h2>Preferenze</h2></div>
      <label class="field">
        <span>Valuta</span>
        <select data-pref="currency">
          ${CURRENCIES.map(c => `<option value="${c}" ${c === prefs.currency ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
      </label>
      <div class="toggle-list">
        ${toggleRow('Tema chiaro', 'Usa il tema chiaro al posto di quello scuro.', 'theme', prefs.theme === 'light')}
        ${toggleRow('Mostra centesimi', 'Visualizza i centesimi negli importi.', 'showCents', prefs.showCents)}
        ${toggleRow('Animazioni', 'Animazioni discrete quando cambiano i valori.', 'animate', prefs.animate)}
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>Dati</h2></div>
      <p class="hint">Il backup contiene cicli, schedine e impostazioni. L'importazione verifica la struttura del file prima di sostituire i dati.</p>
      <div class="inline-actions">
        <button type="button" class="btn" data-action="export-data">${icon('download')}Esporta backup</button>
        <button type="button" class="btn" data-action="import-data">${icon('upload')}Importa backup</button>
        <input type="file" id="import-file" accept="application/json,.json" hidden>
      </div>
      <div class="danger-zone">
        <button type="button" class="btn" data-action="reset-settings">${icon('reset')}Ripristina impostazioni</button>
        <button type="button" class="btn danger" data-action="reset-all">${icon('trash')}Cancella tutti i dati</button>
      </div>
    </section>`;
}

/** Aggiorna la bozza in memoria e le cifre visibili, senza ridisegnare la vista. */
function onDraftInput(t) {
  const row = t.closest('[data-bid]');
  if (!row) return;
  const item = draft.find(b => b.id === row.dataset.bid);
  if (!item) return;
  const key = t.dataset.bkey;
  if (key === 'name') item.name = t.value;
  else if (key === 'type') item.type = t.value;
  else if (key === 'pct') {
    const empty = t.value.trim() === '';
    const pct = empty ? null : parseDecimalToCents(t.value, { allowZero: true, maxCents: PCT_TOTAL });
    item.pct = pct;
    t.classList.toggle('invalid', pct === null && !empty);
  }
  refreshDraftSummary();
}

function refreshDraftSummary() {
  const base = getSnapshot(state).base;
  const alloc = allocateBuckets(base, draft.map(b => ({ ...b, pct: b.pct ?? 0 })));
  document.querySelectorAll('.bucket-row[data-bid]').forEach(row => {
    const amount = alloc.amounts[row.dataset.bid] ?? 0;
    const cell = row.querySelector('.bucket-amount');
    if (cell) cell.textContent = fmtMoney(amount);
  });
  const sum = draft.reduce((acc, b) => acc + (b.pct ?? 0), 0);
  const totalEl = $('#bucket-total');
  if (totalEl) {
    totalEl.textContent = fmtPct(sum);
    totalEl.classList.toggle('ok', sum === PCT_TOTAL);
    totalEl.classList.toggle('bad', sum !== PCT_TOTAL);
  }
  const saveBtn = $('#bucket-save');
  if (saveBtn) {
    saveBtn.disabled = isStandby(state) || sum !== PCT_TOTAL || draft.some(b => b.pct === null);
  }
}

function savePref(t) {
  const key = t.dataset.pref;
  let value;
  if (key === 'theme') value = t.checked ? 'light' : 'dark';
  else if (t.type === 'checkbox') value = t.checked;
  else value = t.value;
  commit(s => opSetPref(s, key, value), 'Preferenza salvata');
}

/* ---------- 6.8 Backup ---------- */

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bet-capital-backup-${todayISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Backup esportato');
}

function handleImportFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    toast('Il file è troppo grande per essere un backup.', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    let parsed;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch (err) {
      toast('Il file non è un JSON valido.', 'error');
      return;
    }
    const problem = validateImportedState(parsed);
    if (problem) {
      toast(`Backup non valido: ${problem}`, 'error');
      return;
    }
    confirmDialog({
      title: 'Sostituire i dati?',
      text: 'Tutti i dati attuali verranno sostituiti da quelli del backup. Questa operazione non si può annullare.',
      label: 'Importa',
      danger: true,
      onConfirm: () => {
        state = sanitizeState(parsed);
        saveState();
        draft = clone(state.settings.buckets);
        render();
        toast('Backup importato');
      },
    });
  };
  reader.onerror = () => toast('Lettura del file non riuscita.', 'error');
  reader.readAsText(file);
}

/* ---------- 6.9 Gestione eventi ---------- */

function handleAction(action, el) {
  switch (action) {
    case 'new-bet':
      openBetForm();
      break;

    case 'open-bet':
      openBetDetail(el.dataset.id);
      break;

    case 'edit-bet':
      openBetForm(el.dataset.id);
      break;

    case 'delete-bet': {
      const id = el.dataset.id;
      confirmDialog({
        title: 'Eliminare la schedina?',
        text: 'La schedina verrà rimossa definitivamente. Se è aperta, la sua puntata torna disponibile.',
        label: 'Elimina',
        danger: true,
        onConfirm: () => commit(s => opDeleteBet(s, id), 'Schedina eliminata'),
      });
      break;
    }

    case 'status-bet': {
      const res = commit(s => opUpdateBet(s, el.dataset.id, { status: el.dataset.value }), 'Stato aggiornato');
      if (res) closeModal();
      break;
    }

    case 'filter-bets':
      ui.betFilter = el.dataset.value;
      render();
      break;

    case 'chart-range':
      ui.chartRange = el.dataset.value;
      render();
      break;

    case 'open-cycle':
      openCycleSummary(el.dataset.id);
      break;

    case 'view-bets':
      setView('schedine');
      break;

    case 'bucket-add':
      if (draft.length >= MAX_BUCKETS) {
        toast(`Puoi avere al massimo ${MAX_BUCKETS} suddivisioni.`, 'error');
        break;
      }
      draft.push({ id: uid(), name: 'Nuova suddivisione', type: BUCKET_TYPE.OPERATIVO, pct: 0 });
      render();
      break;

    case 'bucket-remove':
      draft = draft.filter(b => b.id !== el.dataset.id);
      render();
      break;

    case 'bucket-reset':
      draft = clone(defaultSettings().buckets);
      render();
      break;

    case 'bucket-save': {
      const res = commit(s => opSetBuckets(s, draft), 'Suddivisioni aggiornate');
      if (res) {
        draft = clone(state.settings.buckets);
        render();
      }
      break;
    }

    case 'save-initial': {
      const cents = parseDecimalToCents($('#init-capital').value);
      if (cents === null) {
        toast('Importo non valido.', 'error');
        break;
      }
      commit(s => opSetInitialCapital(s, cents), 'Capitale iniziale aggiornato');
      break;
    }

    case 'export-data':
      exportData();
      break;

    case 'import-data':
      $('#import-file').click();
      break;

    case 'reset-settings':
      confirmDialog({
        title: 'Ripristinare le impostazioni?',
        text: 'Suddivisioni, valuta e preferenze torneranno ai valori iniziali. Schedine e cicli non vengono modificati.',
        label: 'Ripristina',
        danger: true,
        onConfirm: () => {
          const res = commit(s => opResetSettings(s), 'Impostazioni ripristinate');
          if (res) {
            draft = clone(state.settings.buckets);
            render();
          }
        },
      });
      break;

    case 'reset-all':
      confirmDialog({
        title: 'Cancellare tutti i dati?',
        text: 'Schedine, cicli e impostazioni verranno eliminati. Esporta un backup prima, se vuoi conservarli.',
        label: 'Cancella tutto',
        danger: true,
        onConfirm: () => {
          state = defaultState();
          saveState();
          draft = clone(state.settings.buckets);
          render();
          toast('Dati cancellati');
        },
      });
      break;

    default:
      break;
  }
}

function onClick(e) {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.closest('[data-close]')) {
    closeModal();
    return;
  }
  const actionEl = t.closest('[data-action]');
  if (actionEl) {
    handleAction(actionEl.dataset.action, actionEl);
    return;
  }
  const navEl = t.closest('[data-nav]');
  if (navEl) setView(navEl.dataset.nav);
}

function onInput(e) {
  const t = e.target;
  if (t instanceof Element && t.matches('[data-bkey]')) onDraftInput(t);
}

function onChange(e) {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.matches('[data-bkey]')) onDraftInput(t);
  else if (t.matches('[data-pref]')) savePref(t);
  else if (t.id === 'import-file') handleImportFile(t);
}

function bindEvents() {
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#modal-root').hidden) closeModal();
  });
}

/* ---------- 6.10 Avvio ---------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  navigator.serviceWorker.register('sw.js').catch(err => {
    console.warn('Service worker non registrato:', err);
  });
}

function init() {
  state = loadState();
  hydrateIcons();
  draft = clone(state.settings.buckets);
  bindEvents();
  if (pendingNotice) {
    toast(pendingNotice, 'error');
    pendingNotice = null;
  }
  render();
  registerServiceWorker();
}

init();