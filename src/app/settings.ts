import type { BotLevel } from '../ai/bot';
import { RULES, type Rules } from '../config';

export interface Settings {
  music: number; sfx: number; quality: 'high' | 'low'; calm: boolean;
  level: BotLevel; crews: number; winScore: number; minutes: number; maxClones: number; charge: number;
  mode: 'classic' | 'last' | 'copycat'; arena: string;
  stars: number[]; best: number[]; learned: boolean;
}
const DEFAULTS: Settings = {
  music: 7, sfx: 9, quality: 'high', calm: false, level: 'normal', crews: 4, winScore: RULES.winScore, minutes: RULES.matchTime / 60,
  maxClones: RULES.maxClones, charge: RULES.chargeTime, mode: 'classic', arena: 'print', stars: [], best: [], learned: false,
};
const KEY = 'clonez-1';
function load(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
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
