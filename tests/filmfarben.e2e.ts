import { expect, test } from '@playwright/test'

test.skip(process.env.STROM_FILM !== '1', 'Requires the separately built city films.')

// Measure the composited image, not the raw YUV or canvas drawImage(video).
// Chrome can apply a different transfer curve to the actual video surface.
test('the first frame matches the poster on each silent preview', async ({ page }) => {
  await page.route('**/entdecken/vergleich.html', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0}img,video{display:block;width:640px;height:360px;position:absolute;inset:0}</style><img><video playsinline muted preload="auto"></video>',
    }),
  )
  await page.goto('/entdecken/vergleich.html')
  const cover = page.locator('img'),
    movie = page.locator('video')
  for (const name of ['fahrt', 'strecke-city', 'strecke-long', 'strecke-north', 'strecke-havel']) {
    await page.evaluate(async (name) => {
      const i = document.querySelector('img')!,
        v = document.querySelector('video')!
      v.style.visibility = 'hidden'
      i.style.visibility = 'visible'
      i.src = '/panorama/' + name + '.webp'
      const first = new Promise<void>((ok, fail) => {
        v.onloadeddata = () => ok()
        v.onerror = () => fail(new Error(name + ' ' + v.error?.message))
      })
      v.src = '/panorama/' + name + '.mp4'
      await Promise.all([i.decode(), first])
    }, name)
    const pre = await cover.screenshot()
    await movie.evaluate((v) => {
      document.querySelector('img')!.style.visibility = 'hidden'
      v.style.visibility = 'visible'
    })
    await expect(movie).toHaveJSProperty('paused', true)
    await expect(movie).toHaveJSProperty('currentTime', 0)
    const post = await movie.screenshot()
    const { brightness, delta, error } = await page.evaluate(
      async (frames) => {
        const [a, b] = await Promise.all(
          frames.map(async (frame) => {
            const blob = await (await fetch('data:image/png;base64,' + frame)).blob()
            const image = await createImageBitmap(blob)
            const c = new OffscreenCanvas(image.width, image.height).getContext('2d')!
            c.drawImage(image, 0, 0)
            return c.getImageData(0, 0, image.width, image.height).data
          }),
        )
        const d = [0, 0, 0],
          n = a.length / 4
        let error = 0,
          light = 0
        for (let i = 0; i < a.length; i += 4)
          for (let k = 0; k < 3; k++) {
            const change = b[i + k] - a[i + k]
            d[k] += change
            light += a[i + k]
            error += Math.abs(change)
          }
        return {
          brightness: light / (n * 3),
          delta: Math.max(...d.map((x) => Math.abs(x) / n)),
          error: error / (n * 3),
        }
      },
      [pre.toString('base64'), post.toString('base64')],
    )
    expect(brightness, name).toBeGreaterThan(15)
    expect.soft(delta, name).toBeLessThan(3)
    expect.soft(error, name).toBeLessThan(5)
  }
})
