#!/usr/bin/env ts-node
/**
 * parse-ao-dumps.ts
 *
 * Reads ao-bin-dumps JSON files from data/raw/ and generates:
 *   data/generated/items.json  — numeric item ID (Index) → uniqueName
 *   data/generated/spells.json — bySpellId + byItem lookups
 *
 * Usage:
 *   npm run parse-ao-dumps
 *
 * Required files in data/raw/ (from ao-bin-dumps):
 *   formatted/items.json  — numeric Index → UniqueName mapping
 *   items.json            — weapon/equipment with spell slot assignments
 *   spells.json           — active spells with cooldown (@recastdelay)
 */

import * as fs            from 'fs';
import * as path          from 'path';
import { fileURLToPath }  from 'url';

// ESM-compatible __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const ROOT_DIR      = path.join(__dirname, '..');
const RAW_DIR       = path.join(ROOT_DIR, 'data', 'raw');
const GENERATED_DIR = path.join(ROOT_DIR, 'data', 'generated');

// ─── Types ────────────────────────────────────────────────────────────────────

interface FormattedItem {
  Index:     number;
  UniqueName: string;
  LocalizedNames?: Record<string, string>;
}

interface SpellEntry {
  name:      string;
  cooldownMs: number;
  icon:       string;
}

interface GeneratedItems {
  _meta: { generated: string; count: number };
  byId:  Record<string, string>;          // "6701" → "T4_MAIN_HOLYSTAFF"
}

interface SlotSpell {
  name:      string;
  cooldownMs: number;
  icon:       string;
}

interface SlotSpellWithVariants {
  name:       string;   // default spell name
  cooldownMs: number;   // default spell cooldown
  icon:       string;   // default spell icon
  variants?:  SlotSpell[];  // ALL spell options for this slot (including default)
}

interface GeneratedSpells {
  _meta:     { generated: string; note: string };
  bySpellId: Record<string, {               // populated from live traffic
    name: string; slot: string; cooldownMs: number;
    category: string; itemType: string; confirmed: boolean; observedIn?: string;
  }>;
  byItem: Record<string, Record<string, SlotSpellWithVariants>>;  // baseName → slot → spell(+variants)
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function main() {
  console.log('[parse-ao-dumps] Starting...');
  fs.mkdirSync(GENERATED_DIR, { recursive: true });

  // ── 1. Build spell cooldown map from spells.json ──────────────────────────
  const spellCooldowns = loadSpellCooldowns();

  // ── 2. Build items.json (numeric ID → uniqueName) ─────────────────────────
  const { byId, count: itemCount } = buildItemsById();

  const itemsOut: GeneratedItems = {
    _meta: { generated: new Date().toISOString(), count: itemCount },
    byId,
  };
  const itemsPath = path.join(GENERATED_DIR, 'items.json');
  fs.writeFileSync(itemsPath, JSON.stringify(itemsOut, null, 2) + '\n');
  console.log(`[parse-ao-dumps] items.json: ${itemCount} items → ${itemsPath}`);

  // ── 3. Build byItem map from items.json weapon+equipment ──────────────────
  const byItem = buildByItem(spellCooldowns);

  // ── 4. Preserve existing bySpellId (observed live traffic IDs) ────────────
  const existingSpellsPath = path.join(GENERATED_DIR, 'spells.json');
  let existingBySpellId: GeneratedSpells['bySpellId'] = {};
  if (fs.existsSync(existingSpellsPath)) {
    try {
      const ex = JSON.parse(fs.readFileSync(existingSpellsPath, 'utf-8')) as GeneratedSpells;
      existingBySpellId = ex.bySpellId ?? {};
      console.log(`[parse-ao-dumps] Preserved ${Object.keys(existingBySpellId).length} existing spell ID mappings`);
    } catch { /* ignore */ }
  }

  const spellsOut: GeneratedSpells = {
    _meta: {
      generated: new Date().toISOString(),
      note: 'bySpellId = live traffic observations. byItem = parsed from ao-bin-dumps.',
    },
    bySpellId: existingBySpellId,
    byItem,
  };

  const spellsPath = path.join(GENERATED_DIR, 'spells.json');
  fs.writeFileSync(spellsPath, JSON.stringify(spellsOut, null, 2) + '\n');
  console.log(`[parse-ao-dumps] spells.json: ${Object.keys(byItem).length} item types → ${spellsPath}`);
  console.log('[parse-ao-dumps] Done.');
}

// ─── Spell cooldowns from spells.json ─────────────────────────────────────────

function loadSpellCooldowns(): Map<string, SpellEntry> {
  const spellsPath = path.join(RAW_DIR, 'spells.json');
  const map = new Map<string, SpellEntry>();

  if (!fs.existsSync(spellsPath)) {
    console.warn('[parse-ao-dumps] MISSING data/raw/spells.json');
    return map;
  }

  const data     = JSON.parse(fs.readFileSync(spellsPath, 'utf-8'));
  const active: any[] = data?.spells?.activespell ?? [];

  for (const sp of active) {
    const uniqueName: string = sp['@uniquename'] ?? '';
    if (!uniqueName) continue;

    const cdSec  = parseFloat(sp['@recastdelay'] ?? '0');
    const cdMs   = Math.round(cdSec * 1000);
    const icon   = sp['@uisprite'] ?? '';

    // Display name: prefer @namelocatag, then derive from uniqueName
    const nameTag: string = sp['@namelocatag'] ?? '';
    const name = nameTag.startsWith('@SPELLS_')
      ? formatSpellName(nameTag.slice(8))
      : formatSpellName(uniqueName);

    map.set(uniqueName, { name, cooldownMs: cdMs, icon });
  }

  console.log(`[parse-ao-dumps] Loaded ${map.size} active spells from spells.json`);
  return map;
}

// ─── Numeric item ID map from formatted/items.json ───────────────────────────

function buildItemsById(): { byId: Record<string, string>; count: number } {
  const formattedPath = path.join(RAW_DIR, 'formatted', 'items.json');
  const byId: Record<string, string> = {};

  if (!fs.existsSync(formattedPath)) {
    console.warn('[parse-ao-dumps] MISSING data/raw/formatted/items.json');
    return { byId, count: 0 };
  }

  const items: FormattedItem[] = JSON.parse(fs.readFileSync(formattedPath, 'utf-8'));
  let count = 0;

  for (const item of items) {
    const indexVal = (item as any).Index;
    const name     = item.UniqueName;
    // Index can be number OR numeric string in ao-bin-dumps
    if (indexVal != null && name) {
      const id = Number(indexVal);
      if (!isNaN(id) && id > 0) {
        byId[String(id)] = name;
        count++;
      }
    }
  }

  console.log(`[parse-ao-dumps] Loaded ${count} item IDs from formatted/items.json`);
  return { byId, count };
}

// ─── byItem map from items.json ───────────────────────────────────────────────

function buildByItem(spellCooldowns: Map<string, SpellEntry>): Record<string, Record<string, SlotSpellWithVariants>> {
  const itemsPath = path.join(RAW_DIR, 'items.json');
  const byItem:   Record<string, Record<string, SlotSpellWithVariants>> = {};

  if (!fs.existsSync(itemsPath)) {
    console.warn('[parse-ao-dumps] MISSING data/raw/items.json');
    return byItem;
  }

  const data   = JSON.parse(fs.readFileSync(itemsPath, 'utf-8'));
  const root   = data?.items ?? {};

  // ── weapons (Q/W/E slots, slot index 1/2/3) ──────────────────────────────
  const weapons: any[] = toArray(root.weapon);
  for (const item of weapons) {
    const uniqueName: string = item['@uniquename'] ?? '';
    if (!uniqueName) continue;

    const baseName = stripTier(uniqueName);
    const spells   = extractWeaponSpells(item, spellCooldowns);

    if (Object.keys(spells).length === 0) continue;

    // Merge: keep first definition per slot (lowest tier), don't overwrite
    if (!byItem[baseName]) byItem[baseName] = {};
    for (const [slot, spell] of Object.entries(spells)) {
      if (!byItem[baseName][slot]) byItem[baseName][slot] = spell;
    }
  }

  // ── equipment items (D/R/F slots based on slottype) ─────────────────────
  const equipment: any[] = toArray(root.equipmentitem);
  for (const item of equipment) {
    const uniqueName: string = item['@uniquename'] ?? '';
    const slotType: string   = item['@slottype'] ?? '';
    if (!uniqueName) continue;

    const abcSlot = sloytypeToSlot(slotType);
    if (!abcSlot) continue;

    const baseName    = stripTier(uniqueName);
    const allSpells   = pickAllActiveSpells(item, spellCooldowns);

    if (allSpells.length === 0) continue;

    if (!byItem[baseName]) byItem[baseName] = {};
    if (!byItem[baseName][abcSlot]) {
      const def = allSpells[0];
      byItem[baseName][abcSlot] = {
        name:       def.name,
        cooldownMs: def.cooldownMs,
        icon:       def.icon,
        variants:   allSpells.length > 1 ? allSpells : undefined,
      };
    }
  }

  console.log(`[parse-ao-dumps] Built byItem for ${Object.keys(byItem).length} item base names`);
  return byItem;
}

// ─── Extract weapon spell slots (1=Q, 2=W, 3=E) ──────────────────────────────

function extractWeaponSpells(
  item: any,
  spellMap: Map<string, SpellEntry>
): Record<string, SlotSpellWithVariants> {
  // Collect ALL spells per slot (including @tag variants A/B/C)
  const slotVariants: Record<string, SlotSpell[]> = {};
  const slotDefaults: Record<string, SlotSpell>   = {};

  const craftList = item?.craftingspelllist?.craftspell;
  if (!craftList) return {};

  const spells = toArray(craftList);

  for (const craftSpell of spells) {
    const spellName: string = craftSpell['@uniquename'] ?? '';
    const slotsAttr: string = craftSpell['@slots']     ?? '';
    if (!spellName || !slotsAttr) continue;

    // Skip passive spells
    if (spellName.startsWith('PASSIVE_')) continue;

    const slotNum = parseInt(slotsAttr, 10);
    const slot    = weaponSlotToABC(slotNum);
    if (!slot) continue;

    const entry = spellMap.get(spellName);
    if (!entry) continue;

    const spellObj: SlotSpell = { name: entry.name, cooldownMs: entry.cooldownMs, icon: entry.icon };

    // Collect into variant list
    if (!slotVariants[slot]) slotVariants[slot] = [];
    slotVariants[slot].push(spellObj);

    // Default = the one WITHOUT @tag
    const tag: string = craftSpell['@tag'] ?? '';
    if (!tag && !slotDefaults[slot]) {
      slotDefaults[slot] = spellObj;
    }
  }

  // Build result: default spell + all variants
  const result: Record<string, SlotSpellWithVariants> = {};

  for (const [slot, variants] of Object.entries(slotVariants)) {
    const def = slotDefaults[slot] ?? variants[0];
    result[slot] = {
      name:       def.name,
      cooldownMs: def.cooldownMs,
      icon:       def.icon,
      variants:   variants.length > 1 ? variants : undefined,
    };
  }

  return result;
}

// ─── Pick first non-passive active spell for equipment items ─────────────────

function pickFirstActiveSpell(
  item: any,
  spellMap: Map<string, SpellEntry>
): SlotSpell | null {
  const all = pickAllActiveSpells(item, spellMap);
  return all.length > 0 ? all[0] : null;
}

function pickAllActiveSpells(
  item: any,
  spellMap: Map<string, SpellEntry>
): SlotSpell[] {
  const craftList = item?.craftingspelllist?.craftspell;
  if (!craftList) return [];

  const spells = toArray(craftList);
  const result: SlotSpell[] = [];

  for (const craftSpell of spells) {
    const spellName: string = craftSpell['@uniquename'] ?? '';
    if (!spellName || spellName.startsWith('PASSIVE_')) continue;

    const entry = spellMap.get(spellName);
    if (!entry || entry.cooldownMs === 0) continue;

    result.push({ name: entry.name, cooldownMs: entry.cooldownMs, icon: entry.icon });
  }

  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function stripTier(uniqueName: string): string {
  return uniqueName.replace(/^T\d+@?_/, '');
}

function weaponSlotToABC(slot: number): string | null {
  switch (slot) {
    case 1: return 'Q';
    case 2: return 'W';
    case 3: return 'E';
    default: return null;
  }
}

function sloytypeToSlot(slottype: string): string | null {
  switch (slottype) {
    case 'head':   return 'D';
    case 'armor':  return 'R';
    case 'shoes':  return 'F';
    default:       return null;
  }
}

function formatSpellName(raw: string): string {
  // "GENEROUSHEAL" → "Generous Heal", "HOLY_BEAM" → "Holy Beam"
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

/** Normalize value to array (handles case when JSON has object instead of array for single-element lists) */
function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

// ─── Run ─────────────────────────────────────────────────────────────────────

main();
