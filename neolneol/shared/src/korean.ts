/** 받침 유무로 조사를 고른다. 한글이 아니면 받침 없음으로 본다. */
export function hasBatchim(word: string): boolean {
  const c = word.charCodeAt(word.length - 1) - 0xac00
  return c >= 0 && c < 11172 && c % 28 !== 0
}
const lastJong = (word: string) => {
  const c = word.charCodeAt(word.length - 1) - 0xac00
  return c >= 0 && c < 11172 ? c % 28 : 0
}
export const jo = (word: string, withB: string, without: string) => word + (hasBatchim(word) ? withB : without)
/** 으로/로 (ㄹ 받침은 ‘로’) */
export const joRo = (word: string) => word + (hasBatchim(word) && lastJong(word) !== 8 ? '으로' : '로')
/** 이에요/예요 */
export const joIeyo = (word: string, display = word) => display + (hasBatchim(word) ? '이에요' : '예요')
