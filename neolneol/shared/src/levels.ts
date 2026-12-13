import type { Level } from './types'
export const LEVEL_NAMES = ['여유', '보통', '약간 붐빔', '붐빔'] as const
export type LevelName = (typeof LEVEL_NAMES)[number]
export function levelOf(name: string): Level | null {
  const i = (LEVEL_NAMES as readonly string[]).indexOf(name)
  return i < 0 ? null : (i as Level)
}
export const levelName = (l: Level) => LEVEL_NAMES[l]
