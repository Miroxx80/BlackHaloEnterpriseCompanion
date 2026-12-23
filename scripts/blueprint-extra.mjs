// Ergänzungen zu scripts/blueprint-data.mjs: was in 5.0.0 dazukam oder entfiel, solange scunpacked-data noch auf 4.10.3 steht.
// Abgelesen am 2026-12-23 bei sc-craft.tools (LIVE-5.0.0-13468618) und star-head.de, Rezepte gegeneinander geprüft.
// Zweiter Abgleich am selben Tag mit dem Blueprint Finder des Citizen Starter Guide (5.0.205.33738, derselbe Spielstand):
// Rezepte, Bauzeiten, Qualitätswirkung und Grundwerte aller Baupläne. Von dort: Metamaterial-Tests und Waffenschaden.
// Die Baupläne aus 4.10.3 gibt es alle noch, geändert haben sich nur zwei (CHANGED_BLUEPRINTS).
// Sobald scunpacked-data einen dieser Baupläne enthält, gewinnt es; das Skript meldet dann, was hier weg kann.

export const EXTRA_INFO = {
  build: '5.0.0-LIVE.13468618',
  date: '2026-12-23',
  sources: [{ name: 'sc-craft.tools', url: 'https://sc-craft.tools/' }, { name: 'StarHead', url: 'https://star-head.de/database/crafting/' }, { name: 'Citizen Starter Guide', url: 'https://citizen-starter-guide.com/star-citizen-blueprint-finder/' }],
};

/** Aufträge aus 4.10.3, die es in 5.0.0 so nicht mehr gibt (mit ‹…› statt der Platzhalter). */
export const GONE_CONTRACTS = new Set([
  "Assist People's Alliance Vessel Tranquility",
  'Deal with ‹TargetName› and Support Forces',
  'Disable Outlaw Stronghold at ‹Location›',
  'Orange Level Contract: Destroy Outlaw Infrastructure',
  'Orange Level Contract: Take Out Fuel Supplies',
  'Red Level Contract: Fuel Container Demolition',
  "Reduce Outlaw's Operational Readiness",
  'URGENT CAPITAL FLEET REFUEL',
  'Yellow Level Contract: Disrupt Operations',
  'Clipper Fight Now', // gibt in 5.0.0 einen anderen Bauplan, siehe unten
]);

// ---------- Bausteine ----------
const full = (stat, start, end) => ({ stat, curve: [[0, 1000, start, end]] });
const recoil = (start, end) => ['weapon_recoil_smoothness', 'weapon_recoil_handling', 'weapon_recoil_kick'].map((s) => full(s, start, end));
const HARD = recoil(1.4, 0.6);
const SOFT = recoil(1.2, 0.8);
const DAMAGE = full('weapon_damage', 0.925, 1.075);
const RATE = full('weapon_firerate', 0.88, 1.12);
const TEMP = [full('armor_temperaturemax', 0.8, 1.2), full('armor_temperaturemin', 0.8, 1.2)];
const slot = (name, material, amount, unit = 'SCU', mods = []) => ({ name, material, amount, unit, mods });
const RMC = 'Recycled Material Composite';

const blueprints = [];
const add = (id, name, cat, type, time, slots, more = {}) => blueprints.push({ id, name, cat, type, ...more, ...(time ? { time } : {}), slots, returns: [], base: more.base ?? {} });

/** Waffe mit Varianten: variants = { '<Zusatz der ID>': 'Name' }, '' = Grundausführung. */
function weapon(id, title, kind, type, time, variants, slots, more) {
  for (const [suffix, variant] of Object.entries(variants)) add(id + suffix, variant ? `${title} "${variant}" ${kind}` : `${title} ${kind}`, 'fps', type, time, typeof slots === 'function' ? slots(suffix) : slots, more);
}
const CAMO = { _lr01: 'Adder Camo', _lr02: 'Urban Camo', _lr03: 'Dire Camo', _lr04: 'Copse Camo' };

weapon('ksar_pistol_energy_01', 'Hellion', 'Pistol', 'Pistol', 90, { '': '', ...CAMO, _tint01: 'Esquire', _tint02: 'Primetime', _tint03: 'Goodnite' },
  [slot('Frame', 'Lindinium', 0.02, 'SCU', HARD), slot('Wiring', 'Copper', 0.01, 'SCU', [RATE]), slot('Lenses', 'Dolivine', 4, 'Stk', [DAMAGE])], { class: 'Energy (Plasma)', maker: 'Kastak Arms', base: { weapon_damage: 41, weapon_firerate: 180 } });
weapon('asad_rifle_energy_01', 'Model-K2', 'Rifle', 'Assault Rifle', 150, { '': '', ...CAMO, _tint01: 'Metallic Gray', _tint02: 'Dark Matter', _tint03: 'Red and Black', _tint04: 'Dark Gray' },
  [slot('Frame', 'Corundum', 0.04, 'SCU', HARD), slot('Wiring', 'Copper', 0.02, 'SCU', [RATE]), slot('Lenses', 'Dolivine', 1, 'Stk', [DAMAGE])], { class: 'Energy (Laser)', maker: 'Associated Science & Development', base: { weapon_damage: 16.5, weapon_firerate: 560 } });
weapon('lbco_rifle_energy_01', 'Skarnov', 'Rifle', 'Assault Rifle', 150, { '': '', _tint01: 'Ferrite', _tint02: 'Relay', _tint03: 'Sparkplug' },
  (suffix) => [slot('Frame', 'Corundum', 0.04, 'SCU', HARD), slot('Wiring', 'Copper', 0.02, 'SCU', [RATE]), slot('Lenses', suffix ? 'Sadaryx' : 'Dolivine', 1, 'Stk', [DAMAGE])], { class: 'Energy (Electron)', maker: 'Lightning Bolt Co', base: { weapon_damage: 67, weapon_firerate: 375 } });
weapon('ksar_lmg_energy_01', 'Verdict', 'LMG', 'LMG', 240, { '': '', ...CAMO, _store01: 'Derivation', _tint01: 'Barricade', _tint02: 'Rancor', _tint03: 'Memoir' },
  [slot('Frame', 'Corundum', 0.06, 'SCU', HARD), slot('Wiring', 'Copper', 0.02, 'SCU', [RATE]), slot('Lenses', 'Hadanite', 1, 'Stk', [DAMAGE])], { class: 'Energy (Laser)', maker: 'Kastak Arms', base: { weapon_damage: 14.35, weapon_firerate: 600 } });
weapon('behr_glauncher_ballistic_01', 'GP-33 MOD', 'Grenade Launcher', 'Grenade Launcher', 240, { '': '', _cen01: 'Ashfall' },
  [slot('Frame', 'Lindinium', 0.06, 'SCU', SOFT), slot('Stock', 'Hephaestanite', 0.04, 'SCU', SOFT), slot('Barrel', 'Iron', 0.03, 'SCU', [DAMAGE, RATE])], { class: 'Ballistic', maker: 'Behring', base: { weapon_damage: 75, weapon_firerate: 60 } });
weapon('gmni_pistol_ballistic_01', 'LH86', 'Pistol', 'Pistol', 90, { _cen01: 'Voyager' },
  [slot('Frame', 'Aluminum', 0.02, 'SCU', SOFT), slot('Grip', 'Hephaestanite', 0.01, 'SCU', SOFT), slot('Barrel', 'Iron', 0.01, 'SCU', [DAMAGE, RATE])], { class: 'Ballistic', maker: 'Gemini', base: { weapon_damage: 13, weapon_firerate: 950 } });
const blade = (low, high) => [{ stat: 'weapon_damage', curve: [[0, 499, low, 1], [500, 1000, 1, high]] }];
weapon('utfl_melee_01', 'FSK-8', 'Combat Knife', 'Messer', 210, { '': '', _grey01: 'Ghost' },
  [slot('Frame', 'Savrilium', 0.05, 'SCU', blade(0.95, 1.05)), slot('Grip', 'Ouratite', 0.02, 'SCU', blade(0.85, 1.15))], { maker: 'UltiFlex' });
const DIST = full('weapon_tractor_fullstrengthdist', 0.9, 1.1);
const REACH = full('weapon_tractor_maxdist', 0.9, 1.1);
add('grin_tractor_01', 'MaxLift Tractor Beam', 'fps', 'Traktorstrahl', 165, [
  slot('Case', RMC, 0.04, 'SCU', [DIST, REACH]),
  slot('Aperture Iris', 'Dolivine', 3, 'Stk', [full('weapon_tractor_maxvolume', 0.8, 1.2), REACH]),
  slot('Focus Zone Plate', 'Agricium', 0.02, 'SCU', [full('weapon_tractor_force', 0.8, 1.2), DIST]),
], { maker: 'Greycat Industrial' });

// ---------- Zubehör ----------
const part = (id, name, type, time, maker, a, b) => add(id, name, 'attachment', type, time, [slot(...a), slot(...b)], { maker });
const optic = (id, name, time, maker, quartz, casing) => part(id, name, 'Visier', time, maker, ['Lenses', 'Quartz', quartz], ['Casing', 'Hephaestanite', casing]);
optic('behr_optics_holo_x1_s1', 'PT1 (1x Holographic)', 30, 'Behring', 0.043, 0.039);
optic('klwe_optics_rdot_x1_s1', 'RD-1 Jaeger (1x Red Dot)', 30, 'Klaus & Werner', 0.043, 0.039);
optic('nvtc_optics_rdot_x1_s1_lamp', 'Delta LL (1x Reflex)', 30, 'NV-TAC', 0.076, 0.069);
optic('nvtc_optics_holo_x3_s1', 'Gamma Plus (3x Holographic)', 30, 'NV-TAC', 0.095, 0.086);
optic('klwe_optics_tsco_2_5x_s2', 'TS-25 Basara (2.5x Telescopic)', 45, 'Klaus & Werner', 0.13, 0.12);
optic('gmni_optics_tsco_x4_s2', 'OT4-RF (4x Telescopic)', 45, 'Gemini', 0.13, 0.11);
optic('hdgw_optics_tsco_x4_s2', 'Myers (4x Telescopic)', 45, 'Hedeby Gunworks', 0.15, 0.13);
optic('volt_optics_tsco_x8_s3', 'FarSight (8x Telescopic)', 60, 'Verified Offworld Laser Technologies', 0.13, 0.12);
optic('behr_optics_tsco_x8_s3', 'EE08 (8x Telescopic)', 60, 'Behring', 0.15, 0.14);
optic('behr_optics_tsco_x16_s3', 'EE16 (16x Telescopic)', 60, 'Behring', 0.15, 0.14);
optic('lbco_optics_tsco_x16_s3', 'Omarof (16x Telescopic)', 60, 'Lightning Bolt Co', 0.14, 0.13);
optic('klwe_optics_disp_x8_s3', 'Touchstone (8x Monitor)', 60, 'Klaus & Werner', 0.17, 0.15);
const barrel = (id, name, time, iron, tungsten) => part(id, name, 'Laufaufsatz', time, 'ArmaMod', ['Frame', 'Iron', iron], ['Barrel', 'Tungsten', tungsten]);
barrel('arma_barrel_comp_s1', 'Sion Compensator1', 30, 0.037, 0.012);
barrel('arma_barrel_comp_s2', 'Sion Compensator2', 45, 0.056, 0.018);
barrel('arma_barrel_comp_s3', 'Sion Compensator3', 60, 0.065, 0.02);
barrel('arma_barrel_stab_s1', 'Emod Stabilizer1', 30, 0.037, 0.012);
barrel('arma_barrel_stab_s2', 'Emod Stabilizer2', 45, 0.056, 0.018);
barrel('arma_barrel_supp_s1_03', 'Stoic Suppressor1', 30, 0.037, 0.012);
barrel('arma_barrel_supp_s2_03', 'Stoic Suppressor2', 45, 0.056, 0.018);
barrel('arma_barrel_supp_s3_03', 'Stoic Suppressor3', 60, 0.065, 0.02);
barrel('arma_barrel_flhd_s1', 'Veil Flash Hider1', 30, 0.025, 0.0078);
barrel('arma_barrel_flhd_s2', 'Veil Flash Hider2', 45, 0.037, 0.012);
barrel('arma_barrel_flhd_s3', 'Veil Flash Hider3', 60, 0.043, 0.014);
const under = (id, name, maker) => part(id, name, 'Unterlauf', 30, maker, ['Emitter', 'Quartz', 0.027], ['Wiring', 'Copper', 0.03]);
under('nvtc_ubarrel_flsh_s1_03', 'FieldLite Flashlight Yellow', 'NV-TAC');
under('volt_ubarrel_flsh_s1', 'Lux Flashlight', 'Verified Offworld Laser Technologies');
under('klwe_ubarrel_lasr_s1', 'Tracer Laser Pointer Orange', 'Klaus & Werner');
under('klwe_ubarrel_lasr_s1_02', 'Tracer Laser Pointer Green', 'Klaus & Werner');
part('asad_rifle_energy_01_mag', 'Model-K2 Rifle Battery (40 cap)', 'Magazin', 10, 'Associated Science & Development', ['Magazine', 'Hephaestanite', 0.02], ['Internal Array', 'Quartz', 0.02]);
part('ksar_lmg_energy_01_mag', 'Verdict LMG Battery (75 cap)', 'Magazin', 10, 'Kastak Arms', ['Magazine', 'Hephaestanite', 0.03], ['Internal Array', 'Quartz', 0.03]);
part('ksar_pistol_energy_01_mag', 'Hellion Pistol Plasma Round', 'Magazin', 10, 'Kastak Arms', ['Magazine', 'Hephaestanite', 0.01], ['Conduit Channel', 'Copper', 0.01]);
part('hdgw_pistol_ballistic_01_mag', 'Salvo Frag Pistol Magazine (8 cap)', 'Magazin', 10, 'Hedeby Gunworks', ['Magazine', 'Hephaestanite', 0.01], ['Core', 'Torite', 0.01]);
part('crlf_medgun_vial_01', 'ParaMed Refill', 'Nachfüllung', 10, 'CureLife', ['Canister', RMC, 0.01], ['Amino Solution', 'Degnous Root', 1, 'Stk']);
part('grin_multitool_resource_healing_01', 'LifeGuard Refill', 'Nachfüllung', 10, 'Greycat Industrial', ['Canister', RMC, 0.01], ['Amino Solution', 'Degnous Root', 1, 'Stk']);
add('grin_tool_resource_salvage_repair_01_filled', 'Cambio SRT Canister', 'attachment', 'Nachfüllung', 10, [slot('Canister', RMC, 0.03)], { maker: 'Greycat Industrial' });

// ---------- Rüstung ----------
const venture = (id, name, type, mitigation, [paneling, liner], [min, max]) => add(id, `Venture ${name} "Rust Society"`, 'armor', type, 120, [
  slot('Segment Paneling', 'Taranite', paneling, 'SCU', [{ stat: 'armor_damagemitigation', curve: [mitigation] }]),
  slot('Insulative Liner', 'Aslarite', liner, 'SCU', TEMP),
], { weight: 'Light', maker: 'Roberts Space Industries', base: { armor_temperaturemax: max, armor_temperaturemin: min } });
venture('ruso_armor_light_arms_01_01_01', 'Arms', 'Arme', [0, 1000, 0.85, 1.15], [0.02, 0.02], [-37, 67]);
venture('ruso_armor_light_core_01_01_01', 'Core', 'Torso', [500, 1000, 0.85, 1.15], [0.04, 0.02], [-37, 67]);
venture('ruso_armor_light_helmet_01_01_01', 'Helmet', 'Helm', [0, 1000, 0.85, 1.15], [0.02, 0.01], [-37, 67]);
venture('ruso_armor_light_legs_01_01_01', 'Legs', 'Beine', [0, 1000, 0.8, 1.15], [0.03, 0.02], [-40, 70]);
add('rsi_explorer_undersuit_01_01_ruso', 'Venture Undersuit "Rust Society"', 'armor', 'Undersuit', 90, [
  slot('Suit Underlay', 'Silicon', 0.06, 'SCU', [TEMP[0], { stat: 'armor_temperaturemin', curve: [[500, 1000, 1, 1.2]] }]),
], { maker: 'Roberts Space Industries', base: { armor_temperaturemax: 60, armor_temperaturemin: -30 } });

// ---------- Mining-Gadgets und Sonstiges ----------
for (const [id, name, maker] of [
  ['mining_gadget_thcn_boremax', 'BoreMax', 'Thermyte Concern'], ['mining_gadget_thcn_stalwart', 'Stalwart', 'Thermyte Concern'],
  ['mining_gadget_shin_okunis', 'Okunis', 'Shubin Interstellar'], ['mining_gadget_shin_sabir', 'Sabir', 'Shubin Interstellar'],
  ['mining_gadget_grin_optimax', 'OptiMax', 'Greycat Industrial'], ['mining_gadget_grin_waveshift', 'Waveshift', 'Greycat Industrial'],
]) add(id, name, 'industrial', 'Mining-Gadget', 95, [slot('Case', RMC, 0.1), slot('Wiring', 'Copper', 0.1)], { maker });
const least = (minQuality, s) => ({ ...s, minQuality });
for (const [n, test] of [['003', 173], ['004', 174], ['005', 176], ['007', 191], ['008', 192]]) {
  add(`carryable_2h_cy_collectormaterial_${n}`, `Metamaterial Test #${test}`, 'other', 'Sonstiges', 70, [least(600, slot('Substrate', 'Savrilium', 10)), slot('Lattice', 'WiDoW', 8), slot('Filament Coating', 'Pouchweed', 4, 'Stk')]);
}
add('carryable_2h_cy_collectormaterial_006', 'Metamaterial Test #188', 'other', 'Sonstiges', 70, [slot('Substrate', 'Carinite (Pure)', 1, 'Stk'), slot('Lattice', 'Elespo', 4)]);

export const EXTRA_BLUEPRINTS = blueprints;

/** Baupläne aus 4.10.3, deren Rezept in 5.0.0 anders ist. */
export const CHANGED_BLUEPRINTS = {
  carryable_2h_cy_collectormaterial_001: { time: 70, slots: [least(700, slot('Substrate', 'Stileron', 1)), least(700, slot('Lattice', 'Ouratite', 1))] },
  carryable_2h_sq_collectormaterial_002: { time: 70, slots: [least(700, slot('Substrate', 'Titanium', 6)), least(700, slot('Lattice', 'Riccite', 2)), slot('Filament Coating', 'Yormandi Eye', 4, 'Stk')] },
};

// ---------- Aufträge ----------
const ids = (prefix, ...rest) => blueprints.filter((b) => b.id.startsWith(prefix)).map((b) => b.id).concat(rest);
const RUST = [...ids('ruso_'), 'rsi_explorer_undersuit_01_01_ruso', 'behr_glauncher_ballistic_01_cen01', 'utfl_melee_01_grey01', 'gmni_pistol_ballistic_01_cen01', 'ksar_shotgun_energy_01_cen01', 'klwe_sniper_energy_01_cen01'];
const SUIT = ['arms', 'core', 'helmet', 'legs'];
const MONDE = [...SUIT.flatMap((p) => [`kap_combat_heavy_${p}_02_01_01`, `kap_combat_heavy_${p}_02_08_01`]), 'gmni_shotgun_ballistic_01', 'gmni_shotgun_ballistic_01_mag'];
const MM = 'carryable_2h_cy_collectormaterial_';
/** [Titel, Auftraggeber, Missionstyp, Systeme, Ruf, Baupläne der Belohnungsliste oder mehrere Listen als [Chance, Baupläne]] */
export const EXTRA_CONTRACTS = [
  ['COURIER NEEDED: SUPPLY – EXP: U', 'FTL Courier', 'Delivery', ['Nyx'], 50, ['hdgw_pistol_ballistic_01_mag']],
  ['COURIER NEEDED: SUPPLY – EXP: U', 'FTL Courier', 'Delivery', ['Nyx'], 50, ['gmni_pistol_ballistic_01_mag']],
  ['Track Down ‹TargetName›', 'Eckhart Security', 'Mercenary', [], 100, ['crlf_medgun_vial_01']],
  ['Generator Demolition Contract', 'Hockrow Agency', 'Mercenary', [], 100, ['grin_multitool_resource_healing_01']],
  ['Help with a Mining Extractor', null, null, [], 0, ['grin_tool_resource_salvage_repair_01_filled']],
  ['Clear the Board', 'Eckhart Security', 'Mercenary', [], 175, ids('asad_rifle_energy_01')],
  ['Need A Few Batteries Hooked Up to Relays', 'Cornerstone Developments', 'Maintenance', [], 400, ids('ksar_lmg_energy_01')],
  ['Outlaw Supply Raid', 'Northrock Service Group', 'Mercenary', [], 175, ids('ksar_pistol_energy_01')],
  ['Multi-Location Demolition Run', 'Hockrow Agency', 'Mercenary', [], 400, RUST],
  ['Return Stolen Goods to Owner', 'Hockrow Agency', 'Delivery', [], 175, RUST],
  ['Crash the Party', 'Eckhart Security', 'Mercenary', [], 400, [...ids('arma_barrel_comp'), 'nvtc_ubarrel_flsh_s1_03', 'volt_ubarrel_flsh_s1']],
  ['Crash the Party', 'Eckhart Security', 'Mercenary', [], 175, ['klwe_lmg_energy_01']],
  ['Verified Bounty: ‹TargetName› | ‹Danger›', 'Bounty Hunters Guild', 'Bounty Hunter', [], 425, ids('arma_barrel_flhd')],
  ['Verified Bounty: ‹TargetName› | ‹Danger›', 'Bounty Hunters Guild', 'Bounty Hunter', [], 425, ['lbco_optics_tsco_x16_s3']],
  ['Pursue Wanted Criminal: ‹TargetName›', 'Eckhart Security', 'Mercenary', [], 400, [...ids('arma_barrel_stab'), 'gmni_optics_tsco_x4_s2', 'hdgw_optics_tsco_x4_s2', 'klwe_optics_disp_x8_s3']],
  ['Generator Strike', 'Hockrow Agency', 'Mercenary', [], 400, ids('arma_barrel_supp')],
  ['Chase Down ‹TargetName›', 'Eckhart Security', 'Mercenary', [], 400, ids('behr_optics')],
  ['Ferret Out ‹TargetName›', 'Eckhart Security', 'Mercenary', [], 400, ['klwe_optics_rdot_x1_s1', 'klwe_optics_tsco_2_5x_s2', 'nvtc_optics_holo_x3_s1', ...ids('klwe_ubarrel')]],
  ['Ferret Out ‹TargetName›', 'Eckhart Security', 'Mercenary', [], 400, ['arms', 'core', 'helmet', 'legs'].map((p) => `rrs_specialist_heavy_${p}_01_02_01`)],
  ['Multi-Location Data Recovery', 'Hockrow Agency', 'Investigation', [], 400, ['nvtc_optics_rdot_x1_s1_lamp']],
  ['Recover Data From Multiple Locations', 'Hockrow Agency', 'Investigation', [], 175, ['volt_optics_tsco_x8_s3']],
  ['Large Multi-Pickup Construction Run', 'Covalex Independent Contractors', 'Hauling', [], 425, ['grin_tractor_01']],
  ['Med. Purchase Order: Ship Mined Materials', 'Shubin Interstellar', 'Collection', ['Nyx'], 100, ['mining_gadget_grin_optimax']],
  ['Med. Purchase Order: Ship Mined Materials', 'Shubin Interstellar', 'Collection', ['Nyx'], 425, ['mining_gadget_shin_sabir']],
  ['Small Purchase Order: Ship Mined Materials', 'Shubin Interstellar', 'Collection', ['Nyx'], 100, ['mining_gadget_shin_okunis']],
  ['Small Purchase Order: Ship Mined Materials', 'Shubin Interstellar', 'Collection', ['Nyx'], 100, ['mining_gadget_thcn_stalwart']],
  ['Salvaged Quantum Drive Pick-Up', 'Adagio Holdings', 'Delivery', [], 100, ['mining_gadget_grin_waveshift']],
  ['Additional Resources For Research', 'Rayari Incorporated', 'Collection', [], 50, ['mining_gadget_thcn_boremax']],
  ['Install Server Killer', 'Hockrow Agency', 'Mercenary', [], 400, ['vgl_armor_light_core_01_01_02', 'vgl_armor_light_legs_01_01_02']],
  ['Server Purge', 'Hockrow Agency', 'Mercenary', [], 175, ['vgl_armor_light_arms_01_01_02', 'vgl_armor_light_helmet_01_01_02']],
  ['Large Multi-Pickup Supply Run', 'Covalex Independent Contractors', 'Hauling', [], 400, ['ksar_shotgun_energy_01_tan01']],
  ['Recover Lost Cargo', 'Red Wind Linehaul', 'Delivery', [], 400, ['hdgw_pistol_ballistic_01']],
  ['Recover Missing Haul', 'Red Wind Linehaul', 'Delivery', [], 100, ['gmni_pistol_ballistic_01_tan01']],
  ['Remove Hostile Forces', 'Eckhart Security', 'Mercenary', [], 50, ['klwe_lmg_energy_01_mag']],
  ['Clipper Fight Now', 'Wikelo', 'Wikelo - Vehicles', [], 100, [`${MM}001`]],
  ['Ironclad Work Harder', 'Wikelo', 'Wikelo - Vehicles', [], 500, [`${MM}001`, `${MM}003`, `${MM}006`]],
  ['Starlite Shine Brighter', 'Wikelo', 'Wikelo - Vehicles', [], 30, [`${MM}001`, 'carryable_2h_sq_collectormaterial_002']],
  ['Tiburon? You want?', 'Wikelo', 'Wikelo - Vehicles', [], 500, [`${MM}003`, `${MM}006`]],
  ['Ironclad Fight Better', 'Wikelo', 'Wikelo - Vehicles', [], 500, [`${MM}003`, `${MM}006`, 'carryable_2h_sq_collectormaterial_002']],
  ['Pitbull No Bark', 'Wikelo', 'Wikelo - Vehicles', [], 20, [`${MM}003`]],
  // Weitere Titel derselben Verteidigungsaufträge in Nyx (Rang und Ruf stehen in keiner Quelle)
  ...['Convoy Under Attack', 'Help Ambushed Convoy', 'Provide Combat Support', 'Stop Attack on Ship', 'Stop Savage Shattered Blade Attack', 'Support Ship Under Attack']
    .map((t) => [t, 'Citizens for Prosperity', 'Mercenary', ['Nyx'], 0, MONDE]),
  ...['Client Needs Combat Support', 'Repel Shattered Blade Ships', 'Request for Ship Support', 'Serious Shattered Blade Attack', 'Shattered Blade Strike', 'Stop Shattered Blade Attack']
    .map((t) => [t, 'Eckhart Security', 'Mercenary', ['Nyx'], 0, MONDE]),
  // Nur bei sc-craft.tools, mit eigener Chance je Liste
  ['Raid on Xenothreat', null, null, [], 0, [
    [1, ['mxox_neutronrepeater_s1', 'mxox_neutronrepeater_s2', 'mxox_neutronrepeater_s3']],
    [0.85, ['shld_godi_s01_fr66_scitem', 'shld_godi_s02_fr76_scitem']],
    [0.6, ['powr_aegs_s01_quadracell_scitem', 'powr_aegs_s02_quadracellmt_scitem']],
    [0.5, ['klwe_lmg_energy_01_mr01', 'vgl_combat_heavy_backpack_01_12_01', ...SUIT.map((p) => `kap_combat_heavy_${p}_02_09_01`)]],
    [0.25, ['gmni_rifle_ballistic_01_mr01', ...[...SUIT, 'backpack'].map((p) => `qrt_combat_medium_${p}_01_02_01`)]],
    [0.15, ['behr_shotgun_ballistic_01_mr01', 'vgl_utility_light_arms_01_04_01', 'vgl_utility_light_core_01_04_01', 'vgl_utility_light_legs_01_04_01', 'vgl_utility_light_helmet_01_05_01', 'vgl_utility_light_backpack_01_05_01']],
  ]],
].map(([title, giver, type, systems, rep, items]) => ({ title, ...(giver ? { giver } : {}), ...(type ? { type } : {}), systems, rep, items }));
