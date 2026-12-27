import type { BotLevel } from '../ai/bot';
import { RULES, type Rules } from '../config';
import { ARENAS } from '../sim/arenas';

export interface Settings {
  music: number; sfx: number; quality: 'high' | 'low'; calm: boolean;
  level: BotLevel; crews: number; winScore: number; minutes: number; maxClones: number; charge: number;
  mode: 'classic' | 'last' | 'copycat'; arena: string;
  stars: number[]; best: number[]; learned: boolean;
  /** What friends see online. */
  name: string;
}
const DEFAULTS: Settings = {
  music: 7, sfx: 9, quality: 'high', calm: false, level: 'normal', crews: 4, winScore: RULES.winScore, minutes: RULES.matchTime / 60,
  maxClones: RULES.maxClones, charge: RULES.chargeTime, mode: 'classic', arena: 'print', stars: [], best: [], learned: false, name: '',
};
const CHOICES: Partial<Record<keyof Settings, readonly unknown[]>> = {
  quality: ['high', 'low'], level: ['easy', 'normal', 'hard'], mode: ['classic', 'last', 'copycat'], crews: [2, 3, 4], arena: ['any', ...ARENAS.map((a) => a.id)],
};
const KEY = 'clonez-1';
function load(): Settings {
  const s: any = { ...DEFAULTS, stars: [], best: [] };
  try {
    // Only take what makes sense, so a damaged or older save never stops the game from starting.
    const old = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      const v = old[k], ok = Array.isArray(DEFAULTS[k]) ? Array.isArray(v) : typeof v === 'number' ? typeof DEFAULTS[k] === 'number' && v >= 0 : typeof v === typeof DEFAULTS[k];
      if (ok && (!CHOICES[k] || CHOICES[k].includes(v))) s[k] = v;
    }
  } catch { /* no storage here: start fresh */ }
  return s;
}
export const settings = load();
export function save(): void { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window: play on without saving */ } }
export function resetRules(): void {
  settings.winScore = DEFAULTS.winScore; settings.minutes = DEFAULTS.minutes; settings.maxClones = DEFAULTS.maxClones; settings.charge = DEFAULTS.charge;
  save();
}
/** The house rules, as changes to RULES. */
export const houseRules = (): Partial<Rules> => ({
  winScore: settings.winScore, matchTime: settings.minutes * 60, maxClones: settings.maxClones, chargeTime: settings.charge,
});
