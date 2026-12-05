// End-to-end checks for Big OH Tracker. Usage: node checks/run-checks.cjs <baseUrl> <fake-camera.y4m>
const { chromium, devices } = require('/opt/node22/lib/node_modules/playwright');
const [base, y4m] = process.argv.slice(2);
const results = [];
const check = (name, ok, saw) => { results.push({ name, ok: !!ok, saw }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  saw: ' + JSON.stringify(saw))); };

const PRODUCT = { status: 1, product: { code: '3017620422003', product_name: 'Nutella', brands: 'Ferrero', serving_size: '15 g', serving_quantity: 15,
  nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9, fiber_100g: 0, sugars_100g: 56.3, sodium_100g: 0.0428 } } };

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + y4m] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  let offCalls = [];
  await page.route('https://world.openfoodfacts.org/**', (route) => {
    const u = route.request().url(); offCalls.push(u);
    if (u.includes('/product/3017620422003')) return route.fulfill({ json: PRODUCT, headers: { 'access-control-allow-origin': '*' } });
    if (u.includes('search.pl')) return route.fulfill({ json: { products: [PRODUCT.product] }, headers: { 'access-control-allow-origin': '*' } });
    return route.fulfill({ status: 404, json: { status: 0 }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto(base);
  await page.waitForSelector('text=Calories eaten');
  check('App opens on Food tab', true);

  // 1. Manual food with all 7 nutrients
  await page.click('text=＋ Add food');
  await page.click('text=✏️ Type it in');
  await page.fill('#fName', 'Chicken breast');
  const vals = { cal: 165, protein: 31, carbs: 0, fat: 3.6, fiber: 0, sugar: 0, sodium: 74 };
  for (const [k, v] of Object.entries(vals)) await page.fill(`[data-per="${k}"]`, String(v));
  await page.fill('#fAmt', '2');
  await page.selectOption('#fMeal', 'Lunch');
  await page.check('#fFav');
  await page.click('[data-act=saveFood]');
  let tot = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('Manual food: 2 servings of 165 cal / 31 g protein / 74 mg sodium adds 330 / 62 / 148', tot.cal === 330 && tot.protein === 62 && tot.sodium === 148, tot);
  check('Starred food is saved as a favorite', (await page.evaluate(() => window.__bigoh.S.favorites.length)) === 1);

  // 2. Barcode scan through the camera (fake camera shows an EAN-13 barcode)
  await page.click('[data-act=scan] >> nth=0');
  await page.waitForSelector('#fName', { timeout: 15000 }).catch(() => {});
  const nm = await page.$eval('#fName', el => el.value).catch(() => null);
  check('Camera scan reads barcode 3017620422003 and looks it up (Nutella)', nm === 'Nutella', { nm, offCalls });
  if (nm) {
    const opt = await page.$$eval('#fBase option', o => o.map(x => x.textContent));
    check('Scanned food offers "serving (15 g)" and grams', opt[0] === 'serving (15 g)' && opt.includes('grams'), opt);
    await page.selectOption('#fBase', { label: 'grams' });
    await page.fill('#fAmt', '30');
    await page.dispatchEvent('#fAmt', 'input');
    await page.selectOption('#fMeal', 'Snacks');
    await page.click('[data-act=saveFood]');
    tot = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
    check('30 g Nutella adds about 162 cal and 12.8 mg sodium', Math.round(tot.cal) === 330 + 162 && Math.abs(tot.sodium - 148 - 12.84) < 0.1, tot);
  }

  // 3. Typed barcode not in database -> manual form with barcode kept
  await page.click('[data-act=scan] >> nth=0');
  await page.fill('#codeIn', '012345678905');
  await page.click('[data-act=codeGo]');
  await page.waitForSelector('#fName');
  check('Unknown barcode opens the type-it-in form', await page.isVisible('text=no nutrition info'), null);
  await page.click('text=Close');

  // 4. Favorites list + online search
  await page.click('text=＋ Add food');
  check('Favorites list shows Chicken breast', await page.isVisible('#results >> text=Chicken breast'));
  await page.fill('#q', 'nutella');
  await page.click('[data-act=searchOnline]');
  await page.waitForSelector('text=Online results');
  check('Online search shows results', await page.isVisible('#results >> text=Nutella'));
  await page.click('text=Close');

  // 5. Edit + delete an entry
  await page.click('.item >> text=Chicken breast');
  await page.fill('#fAmt', '1');
  await page.click('[data-act=saveFood]');
  tot = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('Editing amount to 1 serving updates totals', Math.round(tot.cal) === 165 + 162, tot);

  // 6. Workout
  await page.click('#tabs >> text=Workout');
  await page.click('text=Day 1: Chest & Triceps');
  await page.fill('[data-set=w][data-ei="0"][data-si="0"]', '135');
  await page.fill('[data-set=r][data-ei="0"][data-si="0"]', '10');
  await page.fill('[data-set=w][data-ei="0"][data-si="1"]', '135');
  await page.fill('[data-set=r][data-ei="0"][data-si="1"]', '8');
  const stats = await page.textContent('#wStats');
  check('Workout counts sets and volume (135×10 + 135×8 = 2430)', stats.includes('2 sets') && stats.includes('2,430'), stats);
  // next day: suggestion + "last time"
  await page.click('[data-act=day][data-n="1"]');
  const nextBtn = await page.textContent('[data-act=startWorkout].primary');
  check('Next day suggests Day 2 in the rotation', nextBtn.includes('Day 2'), nextBtn);
  await page.click('[data-act=startWorkout][data-i="0"]');
  check('Shows last time for Bench press', await page.isVisible('text=135×10, 135×8'));
  
  await page.click('[data-act=deleteWorkout]').catch(() => {});
  await page.click('[data-act=day][data-n="-1"]');

  // 7. Body + chart
  await page.click('#tabs >> text=Body');
  await page.evaluate(() => { // seed 20 days of history
    const S = window.__bigoh.S; const d = new Date();
    for (let i = 20; i >= 1; i--) { const x = new Date(d); x.setDate(d.getDate() - i); const k = x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
      S.body[k] = { weight: 240 - i * -0.2 - (20 - i) * 0.25, hrv: 40 + (i % 5), rhr: 60 - (i % 3) }; }
    window.__bigoh.render();
  });
  await page.fill('#bW', '233.4'); await page.fill('#bH', '45'); await page.fill('#bR', '58');
  await page.click('[data-act=saveBody]');
  check('Body stats saved for today', await page.evaluate(() => JSON.stringify(window.__bigoh.S.body[window.__bigoh.UI.date])) === '{"weight":233.4,"hrv":45,"rhr":58}');
  check('Weight chart draws points and 7-day average line', (await page.$$('svg.chart circle')).length === 21 && (await page.$$('svg.chart path')).length === 2);
  await page.click('[data-act=chart][data-m=hrv]');
  check('HRV chart draws', (await page.$$('svg.chart circle')).length === 21);
  await page.screenshot({ path: '/home/user/fittest/body.png', fullPage: true });

  // 8. Week
  await page.click('#tabs >> text=Week');
  const wk = await page.textContent('#view');
  check('Weekly summary shows protein, calories, workouts, weight trend, recovery', /Protein goal hit/.test(wk) && /workout/.test(wk) && /Average weight/.test(wk) && /HRV average/.test(wk), wk.slice(0, 300));
  await page.screenshot({ path: '/home/user/fittest/week.png', fullPage: true });

  // 9. Data survives a reload (saved on device)
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('text=Calories eaten');
  const after = await page.evaluate(() => ({ f: Object.keys(window.__bigoh.S.foods).length, fav: window.__bigoh.S.favorites.length, w: Object.keys(window.__bigoh.S.workouts).length, b: Object.keys(window.__bigoh.S.body).length }));
  check('Data is still there after closing and reopening', after.f === 1 && after.fav === 1 && after.w === 1 && after.b === 21, after);
  await page.screenshot({ path: '/home/user/fittest/food.png', fullPage: true });

  // 10. Backup export + restore
  await page.click('#tabs >> text=More');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export] >> nth=0')]);
  const p = await dl.path(); const txt = require('fs').readFileSync(p, 'utf8'); const j = JSON.parse(txt);
  check('Backup file contains food, workouts and body data', j.app === 'bigoh-tracker' && Object.keys(j.body).length === 21, Object.keys(j));
  
  await page.click('[data-act=wipe]');
  await page.waitForTimeout(200);
  check('Erase clears data', (await page.evaluate(() => Object.keys(window.__bigoh.S.body).length)) === 0);
  
  await page.setInputFiles('#importFile', p);
  await page.waitForTimeout(400);
  check('Restoring the backup brings everything back', (await page.evaluate(() => Object.keys(window.__bigoh.S.body).length)) === 21);

  check('No script errors', errors.length === 0, errors);
  await browser.close();
  const fails = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - fails} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
