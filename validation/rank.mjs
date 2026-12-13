export const levels = ['여유','보통','약간 붐빔','붐빔']

// Lexicographic comparison, worst hour first. Keep the original sequence for the UI.
export function score(values) {
  if (!values.length || !Array.from(values).every(n => Number.isInteger(n) && n>=0 && n<4)) return null
  return [...values].sort((a,b)=>b-a).join('')
}
export function compare(a,b) {
  if (a==null || b==null) return '비교 불가'
  if (a[0]==='3' && b[0]==='3') return '양쪽 붐빔'
  return a===b?'동점':a<b?'A':'B'
}
