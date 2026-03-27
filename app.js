const API = 'https://pokeapi.co/api/v2';
const LIMIT = 40;

// ── Game version label map (hand-curated for non-obvious names) ───────────────
const knownVersions = new Map([
  // Gen 1
  ['red', 'Red'], ['blue', 'Blue'], ['yellow', 'Yellow'],
  ['red-japan', 'Red (Japan)'], ['blue-japan', 'Blue (Japan)'], ['green-japan', 'Green (Japan)'],
  // Gen 2
  ['gold', 'Gold'], ['silver', 'Silver'], ['crystal', 'Crystal'],
  // Gen 3
  ['ruby', 'Ruby'], ['sapphire', 'Sapphire'], ['emerald', 'Emerald'],
  ['firered', 'FireRed'], ['leafgreen', 'LeafGreen'],
  ['colosseum', 'Colosseum'], ['xd', 'XD: Gale of Darkness'],
  // Gen 4
  ['diamond', 'Diamond'], ['pearl', 'Pearl'], ['platinum', 'Platinum'],
  ['heartgold', 'HeartGold'], ['soulsilver', 'SoulSilver'],
  // Gen 5
  ['black', 'Black'], ['white', 'White'],
  ['black-2', 'Black 2'], ['white-2', 'White 2'],
  // Gen 6
  ['x', 'X'], ['y', 'Y'],
  ['omega-ruby', 'Omega Ruby'], ['alpha-sapphire', 'Alpha Sapphire'],
  // Gen 7
  ['sun', 'Sun'], ['moon', 'Moon'],
  ['ultra-sun', 'Ultra Sun'], ['ultra-moon', 'Ultra Moon'],
  ['lets-go-pikachu', "Let's Go Pikachu"], ['lets-go-eevee', "Let's Go Eevee"],
  // Gen 8
  ['sword', 'Sword'], ['shield', 'Shield'],
  ['the-isle-of-armor', 'The Isle of Armor'],
  ['the-crown-tundra', 'The Crown Tundra'],
  ['brilliant-diamond', 'Brilliant Diamond'], ['shining-pearl', 'Shining Pearl'],
  ['legends-arceus', 'Legends: Arceus'],
  // Gen 9
  ['scarlet', 'Scarlet'], ['violet', 'Violet'],
  ['the-teal-mask', 'The Teal Mask'],
  ['the-indigo-disk', 'The Indigo Disk'],
  ['mega-dimension', 'Mega Dimension'],
  // Gen 10
  ['legends-za', 'Legends: Z-A'],
]);

let offset = 0;
let allPokemon = []; // full list from /pokemon?limit=10000
let filtered = [];   // currently displayed subset
let isFiltering = false;

const grid = document.getElementById('grid');
const loadMoreBtn = document.getElementById('load-more');
const searchInput = document.getElementById('search');
const searchBtn = document.getElementById('search-btn');
const typeSelect = document.getElementById('type-select');
const modal = document.getElementById('modal');
const modalContent = document.getElementById('modal-content');
const modalClose = document.getElementById('modal-close');
const modalBackdrop = document.getElementById('modal-backdrop');

// ── Stat bar colours ──────────────────────────────────────────────────────────
function statColor(val) {
  if (val >= 100) return '#4caf50';
  if (val >= 60)  return '#8bc34a';
  if (val >= 40)  return '#ffc107';
  return '#f44336';
}

// ── Type badge HTML ───────────────────────────────────────────────────────────
function typeBadge(type) {
  return `<span class="badge type-${type}">${type}</span>`;
}

// ── Card HTML ─────────────────────────────────────────────────────────────────
function cardHTML(p, description = '') {
  const id = p.url ? urlId(p.url) : p.id;
  const img = spriteUrl(id);
  const types = p.types
    ? p.types.map(t => typeBadge(t.type.name)).join('')
    : '';
  return `
    <div class="card" data-id="${id}">
      <div class="number">#${String(id).padStart(4, '0')}</div>
      <img src="${img}" alt="${p.name}" loading="lazy" />
      <div class="name">${p.name}</div>
      <div class="types">${types}</div>
      ${description ? `<p class="card-desc">${description}</p>` : ''}
    </div>`;
}

function spriteUrl(id) {
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`;
}

function urlId(url) {
  return parseInt(url.split('/').filter(Boolean).pop(), 10);
}

// ── Build a rich description from multiple unique flavor text entries ──────────
function buildDescription(species) {
  if (!species?.flavor_text_entries) return '';
  const seen = new Set();
  const sentences = [];
  for (const entry of species.flavor_text_entries) {
    if (entry.language.name !== 'en') continue;
    const text = entry.flavor_text.replace(/[\f\n\r]+/g, ' ').trim();
    if (!seen.has(text)) {
      seen.add(text);
      sentences.push(text);
    }
    if (sentences.length >= 4) break;
  }
  return sentences.join(' ');
}

// ── Fetch helpers ─────────────────────────────────────────────────────────────
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// ── Initial load: get full name list + populate type filter ───────────────────
async function init() {
  try {
    const [listData, typeData, versionData] = await Promise.all([
      fetchJSON(`${API}/pokemon?limit=10000`),
      fetchJSON(`${API}/type`),
      fetchJSON(`${API}/version?limit=100`).catch(() => ({ results: [] })),
    ]);

    // Register any API versions not already in our curated map
    versionData.results.forEach(v => {
      if (!knownVersions.has(v.name)) {
        knownVersions.set(
          v.name,
          v.name.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
        );
      }
    });

    allPokemon = listData.results;
    filtered = allPokemon;

    // Populate type dropdown (exclude shadow/unknown)
    typeData.results
      .filter(t => !['shadow', 'unknown'].includes(t.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.name;
        opt.textContent = t.name.charAt(0).toUpperCase() + t.name.slice(1);
        typeSelect.appendChild(opt);
      });

    renderPage();
  } catch (e) {
    grid.innerHTML = `<p style="color:var(--accent);text-align:center;grid-column:1/-1">Failed to load: ${e.message}</p>`;
  }
}

// ── Render next page of cards ─────────────────────────────────────────────────
async function renderPage() {
  loadMoreBtn.disabled = true;

  const slice = filtered.slice(offset, offset + LIMIT);
  if (!slice.length) { loadMoreBtn.style.display = 'none'; return; }

  // Fetch pokemon + species in parallel for type badges and descriptions
  const results = await Promise.all(slice.map(async p => {
    const id = p.id || urlId(p.url);
    const [poke, species] = await Promise.all([
      fetchJSON(`${API}/pokemon/${id}`).catch(() => null),
      fetchJSON(`${API}/pokemon-species/${id}`).catch(() => null)
    ]);
    return { poke, species };
  }));

  results.filter(r => r.poke).forEach(({ poke, species }) => {
    grid.insertAdjacentHTML('beforeend', cardHTML(poke, buildDescription(species)));
  });

  offset += LIMIT;
  const hasMore = offset < filtered.length;
  loadMoreBtn.style.display = hasMore ? 'inline-block' : 'none';
  loadMoreBtn.disabled = false;
}

// ── Search ────────────────────────────────────────────────────────────────────
async function doSearch() {
  const q = searchInput.value.trim().toLowerCase();
  const type = typeSelect.value;

  grid.innerHTML = '';
  offset = 0;

  if (!q && !type) {
    isFiltering = false;
    filtered = allPokemon;
    renderPage();
    return;
  }

  isFiltering = true;
  grid.innerHTML = '<div class="spinner"></div>';

  try {
    let candidates = allPokemon;

    // Filter by type first (server-side list)
    if (type) {
      const typeData = await fetchJSON(`${API}/type/${type}`);
      const typeNames = new Set(typeData.pokemon.map(p => p.pokemon.name));
      candidates = candidates.filter(p => typeNames.has(p.name));
    }

    // Filter by name or number
    if (q) {
      candidates = candidates.filter(p => {
        const id = p.id || urlId(p.url);
        return p.name.includes(q) || String(id) === q;
      });
    }

    filtered = candidates;
    grid.innerHTML = '';

    if (!filtered.length) {
      grid.innerHTML = '<p style="color:var(--muted);text-align:center;grid-column:1/-1">No Pokemon found.</p>';
      loadMoreBtn.style.display = 'none';
      return;
    }

    renderPage();
  } catch (e) {
    grid.innerHTML = `<p style="color:var(--accent);text-align:center;grid-column:1/-1">Error: ${e.message}</p>`;
  }
}

// ── Modal: show Pokemon detail ────────────────────────────────────────────────
async function showDetail(id) {
  modal.classList.remove('hidden');
  modalBackdrop.classList.remove('hidden');
  modalContent.innerHTML = '<div class="spinner"></div>';

  try {
    const [poke, species] = await Promise.all([
      fetchJSON(`${API}/pokemon/${id}`),
      fetchJSON(`${API}/pokemon-species/${id}`).catch(() => null)
    ]);

    const officialArt = poke.sprites?.other?.['official-artwork']?.front_default || spriteUrl(id);
    const types = poke.types.map(t => typeBadge(t.type.name)).join('');

    const genus = species?.genera?.find(g => g.language.name === 'en')?.genus ?? '';

    // Group English flavor texts by game version (one unique text per version)
    const gameDescriptions = buildGameDescriptions(species);

    // Stats
    const statNames = {
      hp: 'HP', attack: 'Attack', defense: 'Defense',
      'special-attack': 'Sp. Atk', 'special-defense': 'Sp. Def', speed: 'Speed'
    };
    const statsHTML = poke.stats.map(s => {
      const name = statNames[s.stat.name] || s.stat.name;
      const val = s.base_stat;
      const pct = Math.min(100, Math.round(val / 255 * 100));
      return `
        <div class="stat-row">
          <span class="stat-name">${name}</span>
          <span class="stat-val">${val}</span>
          <div class="stat-bar-bg"><div class="stat-bar" style="width:${pct}%;background:${statColor(val)}"></div></div>
        </div>`;
    }).join('');

    // Abilities
    const abilitiesHTML = poke.abilities.map(a =>
      `<span class="ability-badge ${a.is_hidden ? 'hidden-ability' : ''}">${a.ability.name}${a.is_hidden ? ' (hidden)' : ''}</span>`
    ).join('');

    // Evolution chain
    let evoHTML = '';
    if (species?.evolution_chain?.url) {
      try {
        const chain = await fetchJSON(species.evolution_chain.url);
        const evoItems = flattenChain(chain.chain);
        evoHTML = `
          <div class="detail-section">
            <h3>Evolution Chain</h3>
            <div class="evo-chain">${evoItems}</div>
          </div>`;
      } catch (_) {}
    }

    const gameTabsHTML = gameDescriptionsTabsHTML(gameDescriptions);

    modalContent.innerHTML = `
      <div class="detail-header">
        <img src="${officialArt}" alt="${poke.name}" />
        <h2>${poke.name}</h2>
        <div class="number">#${String(poke.id).padStart(4, '0')} &bull; ${genus}</div>
        <div class="types">${types}</div>
      </div>
      <div class="detail-body">
        ${gameTabsHTML}
        <div class="detail-section">
          <h3>Info</h3>
          <div class="info-grid">
            <div class="info-item"><div class="label">Height</div><div class="value">${(poke.height / 10).toFixed(1)} m</div></div>
            <div class="info-item"><div class="label">Weight</div><div class="value">${(poke.weight / 10).toFixed(1)} kg</div></div>
            <div class="info-item"><div class="label">Base Exp</div><div class="value">${poke.base_experience ?? '—'}</div></div>
            <div class="info-item"><div class="label">Happiness</div><div class="value">${species?.base_happiness ?? '—'}</div></div>
          </div>
        </div>
        <div class="detail-section">
          <h3>Base Stats</h3>
          ${statsHTML}
        </div>
        <div class="detail-section">
          <h3>Abilities</h3>
          <div class="abilities">${abilitiesHTML}</div>
        </div>
        ${evoHTML}
      </div>`;
  } catch (e) {
    modalContent.innerHTML = `<p style="padding:32px;color:var(--accent)">Failed to load: ${e.message}</p>`;
  }
}


// Build an ordered array of { version, label, text } with one entry per version
function buildGameDescriptions(species) {
  if (!species?.flavor_text_entries) return [];
  const seen = new Map();
  for (const entry of species.flavor_text_entries) {
    if (entry.language.name !== 'en') continue;
    const ver = entry.version.name;
    if (!seen.has(ver)) {
      seen.set(ver, entry.flavor_text.replace(/[\f\n\r]+/g, ' ').trim());
    }
  }
  return Array.from(seen.entries()).map(([ver, text]) => ({
    version: ver,
    label: knownVersions.get(ver) ?? ver.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    text,
  }));
}

// Build the tabbed HTML block
function gameDescriptionsTabsHTML(entries) {
  if (!entries.length) return '';
  const tabs = entries.map((e, i) =>
    `<button class="game-tab${i === 0 ? ' active' : ''}" data-tab-idx="${i}">${e.label}</button>`
  ).join('');
  const panels = entries.map((e, i) =>
    `<div class="game-panel${i === 0 ? ' active' : ''}" data-panel-idx="${i}">${e.text}</div>`
  ).join('');
  return `
    <div class="detail-section game-desc-section">
      <h3>Pokedex Entries</h3>
      <div class="game-tabs">${tabs}</div>
      <div class="game-panels">${panels}</div>
    </div>`;
}

function flattenChain(node, items = []) {
  const id = urlId(node.species.url);
  const img = spriteUrl(id);
  const entry = `<div class="evo-item" data-id="${id}"><img src="${img}" alt="${node.species.name}" /><span>${node.species.name}</span></div>`;

  if (items.length) items.push('<span class="evo-arrow">&#8594;</span>');
  items.push(entry);

  node.evolves_to.forEach(child => flattenChain(child, items));
  return items.join('');
}

// ── Event listeners ───────────────────────────────────────────────────────────
loadMoreBtn.addEventListener('click', renderPage);

searchBtn.addEventListener('click', doSearch);
searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
typeSelect.addEventListener('change', doSearch);

grid.addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (card) showDetail(card.dataset.id);
});

modalClose.addEventListener('click', closeModal);
modalBackdrop.addEventListener('click', closeModal);

modalContent.addEventListener('click', e => {
  const evo = e.target.closest('.evo-item');
  if (evo) { showDetail(evo.dataset.id); return; }

  const tab = e.target.closest('.game-tab');
  if (tab) {
    const section = tab.closest('.game-desc-section');
    const idx = tab.dataset.tabIdx;
    section.querySelectorAll('.game-tab').forEach(t => t.classList.remove('active'));
    section.querySelectorAll('.game-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    section.querySelector(`.game-panel[data-panel-idx="${idx}"]`).classList.add('active');
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
});

function closeModal() {
  modal.classList.add('hidden');
  modalBackdrop.classList.add('hidden');
}

// ── Boot ──────────────────────────────────────────────────────────────────────
init();
