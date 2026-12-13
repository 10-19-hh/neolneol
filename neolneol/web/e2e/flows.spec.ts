import { expect, test, type Page } from '@playwright/test'

const noOverflow = async (page: Page) => {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(sw).toBeLessThanOrEqual(w)
}
const ask = async (page: Page, q: string) => {
  await page.fill('#q', q)
  await page.getByRole('button', { name: '비교', exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  // 공유 시트 대신 클립보드 경로를 쓰게 한다
  await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }) })
})

test('가상: 지금 여기서 → 위치 허용(강남역) → 도착 시각과 이동 시간', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 37.4979, longitude: 127.0276, accuracy: 30 })
  await page.goto('/?m=syn')
  await page.getByRole('button', { name: '지금 여기서 찾기' }).click()
  await expect(page.locator('.answer h1')).toContainText('도착')
  await expect(page.locator('.answer .eyebrow')).toHaveText('지금 현재 위치에서 출발하면 · 1시간 안')
  await expect(page.locator('.brow small').first()).toContainText(/약 \d+분 · 직선 \d+\.\dkm/)
  await expect(page.locator('.basis')).toContainText('직선거리로 추정한 시간이에요')
  await page.getByRole('button', { name: '30분 안' }).click()
  await expect(page.locator('.answer .eyebrow')).toContainText('30분 안')
  await noOverflow(page)
  await page.screenshot({ path: 'test-results/here.png', fullPage: true })
})

test('가상: 위치 거부 → 출발 지역 선택 → 결과', async ({ page }) => {
  await page.addInitScript(() => {
    const geo = { getCurrentPosition: (_ok: unknown, err: (e: unknown) => void) => setTimeout(() => err({ code: 1, PERMISSION_DENIED: 1 }), 10) }
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true })
  })
  await page.goto('/?m=syn')
  await page.getByRole('button', { name: '지금 여기서 찾기' }).click()
  await expect(page.locator('.confirm')).toContainText('위치 권한이 꺼져 있어요')
  await page.getByLabel('주요 역에서 출발').selectOption({ label: '서울역' })
  await expect(page.locator('.answer h1')).toContainText('도착')
  await expect(page.locator('.parsed .chip').first()).toHaveText('서울역')
  // 두 곳 골라 비교로 이어 가기
  await page.locator('.pick input').nth(0).check()
  await page.locator('.pick input').nth(1).check()
  await page.getByRole('button', { name: '2곳 비교' }).click()
  await expect(page.locator('.answer .eyebrow')).toContainText('서울역에서 출발 · 같은 시간, 어디가 덜 붐빌까')
  await expect(page.locator('.confirm')).toContainText('모두 도착할 수 있는')
})

test('가상: 서울 밖 위치는 출발 지역을 고르게 한다', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 37.2636, longitude: 127.0286 })
  await page.goto('/?m=syn')
  await page.getByRole('button', { name: '지금 여기서 찾기' }).click()
  await expect(page.locator('.confirm')).toContainText('서울 밖 위치예요')
})

test('가상: 붐비면 근처 대안 → 같이 비교', async ({ page }) => {
  await page.goto('/?m=syn')
  await ask(page, '명동 16~19시 야경')
  await expect(page.locator('.answer h1')).toHaveText('덜 붐비는 선택지가 없어요')
  const alts = page.locator('.alts')
  await expect(alts.locator('h3')).toHaveText('근처에서 덜 붐비는 곳')
  await expect(alts.locator('.brow')).toHaveCount(2)
  await expect(page.locator('.answer p')).toContainText('근처 대안')
  await alts.getByRole('button', { name: '같이 비교' }).first().click()
  await expect(page.locator('.answer .eyebrow')).toContainText('같은 시간, 어디가 덜 붐빌까')
  await expect(page.locator('.board .brow')).toHaveCount(2)
  await noOverflow(page)
  await page.screenshot({ path: 'test-results/alts.png', fullPage: true })
})

test('가상: 확인이 필요한 지명(종로3가, 광하문)', async ({ page }) => {
  await page.goto('/?m=syn')
  await ask(page, '종로3가, 광하문, 문래동 16~19시 노을')
  const box = page.locator('.confirm')
  await expect(box).toContainText('‘광하문’을 ‘광화문’으로 읽었어요.')
  await expect(box).toContainText('문래동은 서울시 제공 구역이 아니라 비교에서 뺐어요.')
  await box.getByRole('button', { name: '종로·청계 관광특구' }).click()
  await box.getByRole('button', { name: '광화문광장' }).click()
  await expect(page.locator('.answer h1')).toHaveText('16시, 광화문광장')
  await expect(page.locator('.answer p')).toContainText('종로·청계 관광특구는 16~19시에 ‘붐빔’까지 올라가요.')
})

test('링크 공유 → 받은 사람 화면, 잘못된 링크', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?m=syn')
  await ask(page, '서울숲 vs 여의도 16~18시')
  await expect(page.locator('.answer h1')).toContainText('16시')
  await page.getByRole('button', { name: '링크 공유' }).click()
  await expect(page.getByRole('button', { name: '복사했어요' })).toBeVisible()
  const url = await page.evaluate(() => navigator.clipboard.readText())
  expect(url).toMatch(/\/c\?m=syn&p=POI101%2CPOI105&s=16&e=18&pick=POI\d{3}-16$/)
  expect(url).not.toMatch(/lat|lng|q=/)
  const other = await context.newPage()
  await other.goto(url)
  await expect(other.locator('.shared')).toContainText('일행이 고른 비교예요')
  await expect(other.locator('.answer h1')).toContainText('16시')
  await expect(other).toHaveTitle(/^널널 · .+ 16~18시$/)
  // 조건을 바꾸면 공유 표시가 사라진다
  await other.getByRole('button', { name: '한 시간 늦게도' }).click()
  await expect(other.locator('.shared')).toHaveCount(0)
  await other.goto('/c?m=syn&p=POI999&s=16&e=18')
  await expect(other.locator('.confirm')).toContainText('열 수 없는 링크예요')
})

test('저장 전망: 17~19시와 18~20시 → 18시', async ({ page }) => {
  await page.goto('/?m=saved')
  await expect(page.locator('.strip')).toHaveText('2026년 12월 12일에 저장한 서울시 전망이에요')
  await expect(page.locator('.answer h1')).toHaveText('18시, 광화문·덕수궁')
  await expect(page.locator('.answer p')).toHaveText('둘 다 가장 붐빌 때 ‘보통’이에요. 18시에 가면 ‘보통’ 시각이 1번, 17시에 가면 2번이에요.')
  await expect(page.getByRole('button', { name: '지금 여기서 찾기' })).toHaveCount(0)
})

test('탐색: 한강 노을 → 두 곳 골라 비교 → 약속 문구 복사', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?m=syn')
  await ask(page, '한강 노을')
  await expect(page.locator('.listhead h2')).toHaveText('덜 붐비는 순 · 노을 + 한강')
  await page.locator('.pick input').nth(0).check()
  await page.locator('.pick input').nth(1).check()
  await page.getByRole('button', { name: '2곳 비교' }).click()
  await expect(page.locator('.answer .eyebrow')).toContainText('같은 시간, 어디가 덜 붐빌까')
  await page.getByRole('button', { name: '약속 문구 복사' }).click()
  const msg = await page.evaluate(() => navigator.clipboard.readText())
  expect(msg).toMatch(/^오늘 \d+시에 .+에서 만나자\. .*\(널널 가상 데이터\) http/)
  await noOverflow(page)
})

test('실시간 키가 없으면 실시간을 고를 수 없다', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.strip')).toHaveText('가상 데이터로 보는 체험판이에요')
  await page.locator('.mode').click()
  await expect(page.getByRole('button', { name: /실시간/ })).toBeDisabled()
})
