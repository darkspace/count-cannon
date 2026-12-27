import { isAllowedName, randomName } from '../shared/names.ts';
import { TOPICS, type CpuSkill, type Level, type PlayerSettings } from '../shared/protocol.ts';

/** Replaces anything that is not on offer in the menu, as settings come from the browser. */
export function cleanSettings(me: Partial<PlayerSettings> | undefined): PlayerSettings {
  const topics = TOPICS.filter(t => Array.isArray(me?.topics) && me.topics.includes(t));
  return {
    name: isAllowedName(me?.name) ? me.name : randomName(),
    level: ([1, 2, 3] as Level[]).find(l => l === me?.level) ?? 2,
    topics: topics.length ? topics : [...TOPICS],
  };
}

export const cleanSkill = (skill: unknown): CpuSkill => (['easy', 'medium', 'hard'] as const).find(k => k === skill) ?? 'easy';
