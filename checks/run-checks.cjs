// End-to-end checks for Big OH Tracker. Usage: node checks/run-checks.cjs <baseUrl> <fake-camera.y4m>
const { chromium, devices } = require('/opt/node22/lib/node_modules/playwright');
const [base, y4m] = process.argv.slice(2);
const results = [];
const check = (name, ok, saw) => { results.push({ name, ok: !!ok, saw }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  saw: ' + JSON.stringify(saw))); };

const PRODUCT = { status: 1, product: { code: '3017620422003', product_name: 'Nutella', brands: 'Ferrero', serving_size: '15 g', serving_quantity: 15,
  nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9, fiber_100g: 0, sugars_100g: 56.3, sodium_100g: 0.0428 } } };

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + y4m] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.type() !== 'prompt' ? d.accept() : d.accept(/grams/.test(d.message()) ? '40' : (d.defaultValue() || 'Test exercise')));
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
    const def = await page.evaluate(() => ({ base: document.querySelector('#fBase').selectedOptions[0].textContent, amt: document.querySelector('#fAmt').value }));
    check('Kitchen scale: scanned food starts in grams at one serving (15 g)', def.base === 'grams' && def.amt === '15', def);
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
  check('Workout tab lists the worksheet workouts', await page.isVisible('[data-act=openRoutine] >> text=Shoulders & Arms') && await page.isVisible('[data-act=openRoutine] >> text=Chest & Back'));
  // worksheet workout exactly as on the sheet
  const cbI = await page.evaluate(() => window.__bigoh.S.split.findIndex(x => x.name === 'Chest & Back'));
  await page.click(`[data-act=openRoutine][data-i="${cbI}"]`);
  check('Picking a workout offers "full workout" or "pick myself"', await page.isVisible('#sheet >> text=Do the full workout') && await page.isVisible('#sheet >> text=Pick exercises myself'));
  await page.click('#sheet [data-act=startWorkout]');
  const cb = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date]);
  check('Full Chest & Back is all 24 moves in sheet order, 1 set each', cb.exercises.length === 24 && cb.exercises[0].name === 'Standard Push-Ups' && cb.exercises[1].name === 'Wide Front Pull-Ups' && cb.exercises[23].name === 'Dive-Bomber Push-Ups' && cb.exercises.every(e => e.sets.length === 1), cb.exercises.length);
  await page.click('[data-act=backToList]');
  check('"Back to workouts" returns to the list', await page.isVisible('text=Pick a workout'));
  await page.click(`[data-act=openRoutine][data-i="${cbI}"]`);
  await page.click('#sheet [data-act=routinePick]');
  await page.click('#sheet [data-act=pickToggle][data-n="Diamond Push-Ups"]');
  await page.click('#sheet [data-act=pickToggle][data-n="Lawnmowers"]');
  await page.click('#sheet [data-act=pickStart]');
  const pk = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date]);
  check('"Pick myself" starts only the chosen exercises, 3 sets each', pk.exercises.length === 2 && pk.exercises.every(e => e.sets.length === 3), pk.exercises.map(e => e.name));
  await page.click('[data-act=backToList]');
  await page.click('[data-act=openRoutine][data-i="0"]');
  await page.click('#sheet [data-act=startWorkout]');
  await page.fill('[data-set=w][data-ei="0"][data-si="0"]', '135');
  await page.fill('[data-set=r][data-ei="0"][data-si="0"]', '10');
  await page.fill('[data-set=w][data-ei="0"][data-si="1"]', '135');
  await page.fill('[data-set=r][data-ei="0"][data-si="1"]', '8');
  const stats = await page.textContent('#wStats');
  check('Workout counts sets and volume (135×10 + 135×8 = 2430)', stats.includes('2 sets') && stats.includes('2,430'), stats);
  // next day: suggestion + "last time"
  await page.click('[data-act=day][data-n="1"]');
  check('Each workout shows when it was last done', (await page.textContent('[data-act=openRoutine][data-i="0"]')).includes('last done'));
  // build my own: shoulders + biceps + triceps
  await page.click('[data-act=buildOwn]');
  for (const g of ['Shoulders', 'Biceps', 'Triceps']) await page.click(`[data-act=ownToggle][data-g="${g}"]`);
  await page.click('[data-act=ownPer][data-n="2"]');
  check('Build my own lists 6 exercises for 3 muscles × 2', await page.isVisible('#sheet >> text=6 exercises'));
  await page.click('[data-act=ownStart]');
  const own = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date]);
  check('Started a Shoulders, Biceps, Triceps workout', own && own.name === 'Shoulders, Biceps, Triceps' && own.exercises.length === 6, own && own.name);
  await page.click('[data-act=deleteWorkout]');
  await page.click('[data-act=openRoutine][data-i="0"]');
  await page.click('#sheet [data-act=startWorkout]');
  check('Shows last time for Bench press', await page.isVisible('text=135×10, 135×8'));
  // move buttons right on the exercise
  const n0 = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date].exercises.map(e => e.name));
  await page.click('[data-act=exMove][data-ei="1"][data-d="-1"]');
  const n1 = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date].exercises.map(e => e.name));
  check('▲ on an exercise moves it up without a menu', n1[0] === n0[1] && n1[1] === n0[0], n1);
  await page.click('[data-act=exMove][data-ei="0"][data-d="1"]');
  // workout score
  const bi = 0;
  await page.fill(`[data-set=w][data-ei="${bi}"][data-si="0"]`, '145'); await page.fill(`[data-set=r][data-ei="${bi}"][data-si="0"]`, '10');
  await page.fill(`[data-set=w][data-ei="${bi}"][data-si="1"]`, '145'); await page.fill(`[data-set=r][data-ei="${bi}"][data-si="1"]`, '9');
  check('Typing a set does not redraw the page (field keeps focus)', await page.evaluate(() => document.activeElement && document.activeElement.dataset.set === 'r'));
  await page.selectOption('[data-wf=rpe]', '8');
  await page.fill('[data-wf=minutes]', '55'); await page.dispatchEvent('[data-wf=minutes]', 'change');
  await page.fill('[data-wf=avgHr]', '128'); await page.dispatchEvent('[data-wf=avgHr]', 'change');
  await page.fill('[data-wf=maxHr]', '162'); await page.dispatchEvent('[data-wf=maxHr]', 'change');
  await page.click('[data-act=finishWorkout]');
  const sc = await page.textContent('#scoreCard').catch(() => '');
  check('Finishing shows a workout score out of 100', /\/100/.test(sc), sc.slice(0, 80));
  check('Score finds the new bench record and beats last time', /145 lb \(was 135\)/.test(sc) && /\+\d+%/.test(sc), sc);
  // bodyweight sets (no weight) count, and records are most reps
  const bwRes = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S;
    S.workouts['2001-01-01'] = { day: null, name: 'TRX day', exercises: [{ name: 'Pushups', sets: [{ w: '', r: 15 }, { w: '', r: 12 }] }] };
    S.workouts['2001-01-08'] = { day: null, name: 'TRX day', exercises: [{ name: 'Pushups', sets: [{ w: '', r: 18 }, { w: '', r: 14 }] }] };
    const e = B.evalWorkout('2001-01-08');
    delete S.workouts['2001-01-01']; delete S.workouts['2001-01-08'];
    return e;
  });
  const firstRes = await page.evaluate(() => { const B = window.__bigoh; B.S.workouts['2001-02-01'] = { day: null, name: 'New', exercises: [{ name: 'Brand New Move', sets: [{ w: 20, r: 10 }] }] }; const e = B.evalWorkout('2001-02-01'); delete B.S.workouts['2001-02-01']; return e; });
  check('A first-time exercise counts as a record', firstRes.prs.some(x => /Brand New Move 20 lb \(first time\)/.test(x)) && firstRes.parts[2].pts === 5, firstRes.prs);
  check('Bodyweight sets count as work and push-up reps can be a record', bwRes.parts[1].pts === 30 && bwRes.prs.some(x => /18 reps \(was 15\)/.test(x)), bwRes);
  check('Score shows effort, time and heart rate', /8 out of 10/.test(sc) && /55 minutes/.test(sc) && /averaged 128/.test(sc), sc);
  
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


  // ===== Round 2 features =====
  await page.click('#tabs >> text=Food');
  // 11. Water
  await page.click('[data-act=water][data-n="16"]'); await page.click('[data-act=water][data-n="16"]');
  check('Water: two taps of +16 oz = 32 oz', (await page.evaluate(() => window.__bigoh.S.water[window.__bigoh.UI.date])) === 32);
  await page.click('[data-act=water][data-n="1"]'); await page.click('[data-act=water][data-n="1"]'); await page.click('[data-act=water][data-n="-1"]');
  check('Water fine tune: +1 +1 −1 = 33 oz', (await page.evaluate(() => window.__bigoh.S.water[window.__bigoh.UI.date])) === 33);
  await page.click('[data-act=water][data-n="-1"]');
  // 12. Today checklist + streak
  check('Today checklist shows a food streak', (await page.innerHTML('#todayCard')).includes('<b>1</b>-day food streak'), await page.innerHTML('#todayCard'));
  // 13. Save a meal, then add it in one tap
  await page.click('[data-act=mealMenu][data-meal=Lunch]');
  await page.click('[data-act=saveMealAs]');
  check('Lunch saved as a meal', (await page.evaluate(() => window.__bigoh.S.meals.length)) === 1);
  // 14. Copy yesterday on the next day
  await page.click('[data-act=day][data-n="1"]');
  await page.click('[data-act=copyDay]');
  let t2 = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('Copy yesterday copies all foods (327 cal)', Math.round(t2.cal) === 327, t2);
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('[data-act=pickMeal]');
  t2 = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('Adding the saved meal adds 165 cal', Math.round(t2.cal) === 327 + 165, t2);
  // 14a. Built-in everyday foods (no internet needed)
  const bBefore = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  await page.click('[data-act=addFood] >> nth=0');
  await page.fill('#q', 'chicken breast');
  await page.waitForSelector('#basicList .item', { timeout: 5000 }).catch(() => {});
  const bn = await page.$$eval('#basicList .item', els => els.length);
  check('Typing "chicken breast" finds everyday foods with nutrition', bn > 3, bn);
  await page.click('#basicList .item .name:text-is("Chicken, breast, meat only, cooked, roasted")');
  await page.fill('#fAmt', '144'); await page.dispatchEvent('#fAmt', 'input');
  await page.click('[data-act=saveFood]');
  const bAfter = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('144 g roasted chicken breast adds about 238 cal and 44.6 g protein', Math.round(bAfter.cal - bBefore) === 238, bAfter);
  await page.click('.item >> text=Chicken, breast, meat only, cooked, roasted');
  await page.click('[data-act=deleteEntry]');
  // warning for a food with no numbers
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('text=✏️ Type it in');
  check('A typed-in food with no numbers shows a warning', await page.isVisible('text=This food has no nutrition numbers yet'));
  await page.click('[data-act=closeSheet]');

  // 14a2. A blank entry saved earlier (like Otis's 0-cal chicken breast) can be fixed in place
  await page.evaluate(() => { const B = window.__bigoh; (B.S.foods[B.UI.date] = B.S.foods[B.UI.date] || []).push({ id: 'blank1', name: 'Chicken breast', brand: '', barcode: '', meal: 'Lunch', bases: [{ label: 'g', per: { cal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 } }], baseIdx: 0, amount: 144, manual: true }); B.S.recents.unshift({ name: 'Chicken breast', brand: '', barcode: '', bases: [{ label: 'g', per: { cal: 0 } }], baseIdx: 0, amount: 144 }); B.render(); });
  check('A logged food with no numbers says so', await page.isVisible('text=No nutrition numbers. Tap to fix'));
  const fBefore = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  await page.click('[data-act=fixEntry]');
  await page.waitForSelector('#basicList .item', { timeout: 5000 }).catch(() => {});
  check('Fixing it searches by its name and hides the blank recent', (await page.$$eval('#results [data-src=rec] .name', els => els.filter(e => e.textContent.trim() === 'Chicken breast').length)) === 0);
  await page.click('#basicList .item .name:text-is("Chicken, breast, meat only, cooked, roasted")');
  check('It keeps the 144 g weight', (await page.inputValue('#fAmt')) === '144', await page.inputValue('#fAmt'));
  await page.click('[data-act=saveFood]');
  const fAfter = await page.evaluate(() => { const B = window.__bigoh; return { cal: B.dayTotals(B.UI.date).cal, blank: (B.S.foods[B.UI.date] || []).some(e => e.id === 'blank1') }; });
  check('The blank entry is replaced by real numbers (+238 cal)', !fAfter.blank && Math.round(fAfter.cal - fBefore) === 238, fAfter);
  await page.click('.item >> text=Chicken, breast, meat only, cooked, roasted');
  await page.click('[data-act=deleteEntry]');

  // 14a3. Typing a plain food name in "Type it in" offers built-in matches that fill the numbers
  const sBefore = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('text=✏️ Type it in');
  await page.fill('#fName', 'chicken breast'); await page.dispatchEvent('#fName', 'input');
  await page.waitForSelector('#fSugg .item', { timeout: 5000 }).catch(() => {});
  check('Typing "chicken breast" by hand suggests built-in matches', (await page.$$eval('#fSugg .item', els => els.length)) > 0);
  await page.click('#fSugg .item .name:text-is("Chicken, breast, meat only, cooked, roasted")');
  await page.fill('#fAmt', '144'); await page.dispatchEvent('#fAmt', 'input');
  check('The no-numbers warning goes away', !(await page.isVisible('text=This food has no nutrition numbers yet')));
  await page.click('[data-act=saveFood]');
  const sAfter = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  check('Picking the match logs 144 g with real numbers (+238 cal)', Math.round(sAfter - sBefore) === 238, sAfter - sBefore);
  await page.click('.item >> text=Chicken, breast, meat only, cooked, roasted');
  await page.click('[data-act=deleteEntry]');

  // 14b. Typed-in food, then switch to grams with the kitchen scale
  const oBefore = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('text=✏️ Type it in');
  await page.fill('#fName', 'Oats');
  await page.fill('[data-per="cal"]', '150'); await page.fill('[data-per="protein"]', '5');
  await page.click('[data-act=addGrams]');           // label says 1 serving = 40 g
  await page.fill('#fAmt', '80'); await page.dispatchEvent('#fAmt', 'input');
  await page.click('[data-act=saveFood]');
  const oAfter = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  check('Typed-in food weighed at 80 g (label: 40 g = 150 cal) adds 300 cal', Math.round(oAfter - oBefore) === 300, { oBefore, oAfter });
  await page.click('.item >> text=Oats');
  const og = await page.evaluate(() => ({ base: document.querySelector('#fBase').selectedOptions[0].textContent, amt: document.querySelector('#fAmt').value }));
  await page.selectOption('#fBase', { index: 0 });
  check('Switching Oats from grams back to servings converts 80 g to 2 servings', (await page.$eval('#fAmt', e => e.value)) === '2', await page.$eval('#fAmt', e => e.value));
  await page.click('[data-act=deleteEntry]');

  // 15. Recipe builder
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('[data-act=newRecipe]');
  await page.fill('#rName', 'Turkey chili');
  await page.fill('#rTotalG', '1000');
  await page.fill('#rServ', '4'); await page.dispatchEvent('#rServ', 'change');
  await page.click('[data-act=recipeAddIng]');
  await page.click('text=✏️ Type it in');
  await page.fill('#fName', 'Ground turkey');
  await page.fill('[data-per="cal"]', '800'); await page.fill('[data-per="protein"]', '88');
  await page.click('[data-act=saveFood]');
  await page.click('[data-act=recipeAddIng]');
  await page.click('text=✏️ Type it in');
  await page.fill('#fName', 'Beans');
  await page.fill('[data-per="cal"]', '400'); await page.fill('[data-per="protein"]', '24');
  await page.click('[data-act=saveFood]');
  const rtxt = await page.textContent('#sheet');
  check('Recipe shows 1200 cal whole, 300 cal per serving', rtxt.includes('1200 cal') && rtxt.includes('300 cal'), rtxt.slice(0, 400));
  await page.click('[data-act=saveRecipe]');
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('[data-act=pickRecipe] >> text=Turkey chili');
  const rdef = await page.evaluate(() => ({ base: document.querySelector('#fBase').selectedOptions[0].textContent, amt: document.querySelector('#fAmt').value }));
  check('Recipe with a weighed pot (1000 g, 4 servings) starts at a 250 g portion', rdef.base === 'grams' && rdef.amt === '250', rdef);
  await page.click('[data-act=saveFood]');
  t2 = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date));
  check('Logging 1 serving of the recipe adds 300 cal and 28 g protein', Math.round(t2.cal) === 327 + 165 + 300 && Math.abs(t2.protein - (32.9 + 31 + 28)) < 0.2, t2);
  await page.click('[data-act=day][data-n="-1"]');

  // 16. Smart calorie goal
  await page.evaluate(() => {
    const S = window.__bigoh.S; const base = new Date();
    for (let i = 21; i >= 1; i--) { const x = new Date(base); x.setDate(base.getDate() - i);
      const k = x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
      S.foods[k] = [{ id: 'f' + i, meal: 'Lunch', name: 'Test', bases: [{ label: 'serving', per: { cal: 2500, protein: 200, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 } }], baseIdx: 0, amount: 1 }];
      S.body[k] = { weight: 270 - (21 - i) * 0.2, hrv: 40, rhr: 60 }; }
    delete S.body[window.__bigoh.UI.date];
  });
  const sg = await page.evaluate(() => window.__bigoh.smartGoal());
  check('Smart goal: 2500 cal/day while losing 1.4 lb/wk means ~3200 burned; for 1.5 lb/wk eat 2450', sg.ok && Math.round(sg.tdee) === 3200 && sg.target === 2450, sg);
  await page.click('#tabs >> text=Week');
  await page.click('[data-act=applySmart]');
  const gl = await page.evaluate(() => window.__bigoh.S.settings.goals);
  check('Applying the smart goal sets calories 2450 and fits carbs (2450-210*4-80*9)/4 = 223', gl.cal === 2450 && gl.carbs === 223, gl);
  await page.screenshot({ path: '/home/user/fittest/week2.png', fullPage: true });

  // 17. Measurements + photos
  await page.click('#tabs >> text=Body');
  await page.click('summary >> text=Body measurements');
  await page.fill('[data-meas=waist]', '46'); await page.fill('[data-meas=arms]', '16.5');
  await page.click('[data-act=saveMeasure]');
  check('Measurements saved', (await page.evaluate(() => JSON.stringify(window.__bigoh.S.measure[window.__bigoh.UI.date]))) === '{"waist":46,"arms":16.5}');
  await page.click('[data-act=chart][data-m=waist]');
  check('Waist chart draws', (await page.$$('svg.chart circle')).length === 1);
  await page.setInputFiles('#photoFile', __dirname + '/test-barcode.png');
  await page.waitForSelector('#photoGrid img', { timeout: 5000 }).catch(() => {});
  check('Progress photo saved on the phone and shown', (await page.$$('#photoGrid img')).length === 1);
  await page.click('[data-act=viewPhoto]');
  check('Photo opens full size', await page.isVisible('#sheet img'));
  await page.click('[data-act=closeSheet]');

  // 18. Exercise library
  await page.click('#tabs >> text=More');
  await page.click('details:has([data-act=splitLib][data-i="0"]) summary');
  await page.click('[data-act=splitLib][data-i="0"]');
  await page.waitForSelector('#libList .item');
  await page.fill('#libQ', 'bench');
  await page.selectOption('#libM', 'chest');
  const libN = await page.$$eval('#libList .item', els => els.length);
  check('Library search "bench" + chest finds exercises', libN > 5, libN);
  await page.click('#libList .item .name:text-is("Dumbbell Bench Press")');
  check('Exercise page shows how-to steps', await page.isVisible('text=How to do it'));
  await page.click('[data-act=libAddSplit]');
  check('Exercise added to the first workout', (await page.evaluate(() => window.__bigoh.S.split[0].exercises.includes('Dumbbell Bench Press'))));
  await page.click('[data-act=closeSheet]');
  await page.click('#tabs >> text=Workout');
  await page.click('[data-act=addExercise]');
  await page.waitForSelector('#libList .item');
  await page.fill('#libQ', 'hammer curls');
  await page.click('#libList .item >> nth=0');
  await page.click('[data-act=libAddWorkout]');
  check('Exercise from library added to the workout', (await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date].exercises.some(e => e.name === 'Hammer Curls'))));
  await page.click('[data-act=exInfo][data-ei="0"]');
  check('Info button on Barbell Bench Press opens its how-to page', await page.isVisible('#sheet >> text=How to do it'));
  await page.click('[data-act=closeSheet]');

  // 18b. Vitamins & supplements
  await page.click('[data-act=goToday]').catch(() => {});
  await page.click('nav [data-tab=supps]');
  check('Vitamins tab opens with an empty list', await page.isVisible('text=Add what you take once'));
  for (const [n, d, t] of [['Vitamin D3', '5000 IU', 'Morning'], ['Creatine', '5 g', 'Morning'], ['Magnesium', '400 mg', 'Bedtime']]) {
    await page.click('[data-act=suppNew]');
    await page.fill('#spName', n); await page.fill('#spDose', d); await page.selectOption('#spTime', t);
    await page.click('[data-act=suppSave]');
  }
  check('Three supplements on the list', (await page.evaluate(() => window.__bigoh.S.supps.length)) === 3);
  check('Grouped by time of day', await page.isVisible('h3:has-text("Bedtime")'));
  await page.click('[data-act=suppToggle] >> nth=0');
  check('Tapping one marks it taken (1 of 3)', await page.isVisible('text=Taken 1 of 3'));
  check('Today checklist shows Vitamins not done yet', await page.evaluate(() => { window.__bigoh.UI.tab = 'food'; window.__bigoh.render(); return document.querySelector('#todayCard').textContent.includes('⬜ Vitamins'); }));
  await page.click('nav [data-tab=supps]');
  await page.click('[data-act=suppAll]');
  check('Mark all taken finishes the day', await page.isVisible('text=All done for the day'));
  check('Shows a 1-day streak', await page.isVisible('text=1-day streak'));
  await page.click('[data-act=suppEdit] >> nth=2');
  await page.click('[data-act=suppPause]');
  check('Pausing one drops it from today (2 of 2)', await page.isVisible('text=Taken 2 of 2'));
  const bk = await page.evaluate(() => JSON.stringify(window.__bigoh.S));
  check('Supplements are part of the backup', bk.includes('"supps"') && bk.includes('"suppLog"'));

  // 18b2. Paste a supplement list
  const pl = await page.evaluate(() => window.__bigoh.parseSuppList('## Daily\n- [ ] 6:00 AM: Thyroid pill with water\n- [ ] Breakfast (with food): Fish oil\n- [ ] Before bed: Magnesium glycinate (1 capsule)\n## Plan (started 01-01-2099)\n- Week 1: Fish oil, Magnesium glycinate\n- Week 2: Add Thyroid pill\n## Not taking\n- Ashwagandha'));
  check('Pasted list: 3 items with times and amounts, skips "not taking"', pl.length === 3 && pl[0].time === 'Wake-up' && pl[2].time === 'Bedtime' && pl[2].dose === '1 capsule' && /food/i.test(pl[1].note), pl);
  check('Pasted list: items for a later week start paused with a start date', pl[0].off === true && pl[0].startOn === '2099-01-08' && !pl[1].off, pl[0]);

  // 18c. Quick sets outside a workout
  await page.click('nav [data-tab=workout]');
  await page.click('[data-act=quickAdd][data-name=""]');
  await page.fill('#qkName', 'Pushups'); await page.fill('#qkR', '20'); await page.click('[data-act=quickSave]');
  await page.click('[data-act=quickAdd][data-name="Pushups"]');
  await page.fill('#qkR', '15'); await page.click('[data-act=quickSave]');
  check('Quick sets add up without a workout (35 reps)', await page.isVisible('#quickCard >> text=35 reps today'));
  await page.click('#quickCard [data-act=quickDel] >> nth=1');
  check('Tapping a quick set removes it', await page.isVisible('#quickCard >> text=20 reps today'));

  // 18d. Which foods made a nutrient high
  await page.evaluate(() => { const B = window.__bigoh; const per = (c, na) => ({ cal: c, protein: 1, carbs: 1, fat: 1, fiber: 0, sugar: 0, sodium: na });
    B.S.foods['2001-03-01'] = [
      { id: 'n1', name: 'Soup', meal: 'Lunch', bases: [{ label: 'serving', per: per(200, 1800) }], baseIdx: 0, amount: 1 },
      { id: 'n2', name: 'Chips', meal: 'Snacks', bases: [{ label: 'serving', per: per(150, 600) }], baseIdx: 0, amount: 1 },
      { id: 'n3', name: 'Apple', meal: 'Snacks', bases: [{ label: 'serving', per: per(95, 2) }], baseIdx: 0, amount: 1 }];
    B.UI.date = '2001-03-01'; B.UI.tab = 'food'; B.render(); });
  check('Sodium shows as over goal on the Food tab', await page.isVisible('[data-act=nutBreak][data-k=sodium] .bad'));
  await page.click('[data-act=nutBreak][data-k=sodium]');
  const nb = await page.$$eval('#sheet [data-act=nutEdit] .name', els => els.map(e => e.textContent));
  check('Tapping sodium lists foods biggest first', nb.join(',') === 'Soup,Chips,Apple', nb);
  check('It says how much over and names the biggest source', await page.isVisible('#sheet >> text=102mg over') && await page.isVisible('#sheet >> text=Biggest source'));
  await page.click('#sheet [data-act=nutBreak][data-k=""]');
  check('Overview lists every nutrient with its top food', (await page.$$('#sheet [data-act=nutBreak][data-k]')).length >= 7 && await page.isVisible('#sheet >> text=most from Soup'));
  await page.click('[data-act=closeSheet]');
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods['2001-03-01'] = []; B.UI.date = B.UI.date.slice(0, 0) || new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10); B.render(); });

  // 18e. What should I eat?
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods[B.UI.date] = [{ id: 'sg0', name: 'Earlier food', meal: 'Lunch', bases: [{ label: 'serving', per: { cal: 741, protein: 95, carbs: 51, fat: 19, fiber: 12, sugar: 23.5, sodium: 1822 } }], baseIdx: 0, amount: 1 }]; B.UI.tab = 'food'; B.render(); });
  await page.click('[data-act=suggest]');
  await page.waitForSelector('#sheet [data-act=suggAdd]', { timeout: 5000 }).catch(() => {});
  const sgTxt = await page.textContent('#sheet');
  check('Suggests chicken for the protein that is left (your own foods first)', /chicken breast/i.test(sgTxt), sgTxt.slice(0, 200));
  check('Suggests vegetables and fruit too', /Vegetables/.test(sgTxt) && /Fruit/.test(sgTxt));
  check('Warns sodium is tight and keeps picks low-salt', /low-salt picks/.test(sgTxt));
  await page.click('#sheet [data-act=suggSwap][data-slot=protein]');
  check('"Something else" swaps the protein idea', (await page.textContent('#sheet')).split('Vegetables')[0] !== sgTxt.split('Vegetables')[0]);
  await page.click('#sheet [data-act=suggAddAll]');
  const sgAfter = await page.evaluate(() => { const B = window.__bigoh; return { n: B.S.foods[B.UI.date].length, t: B.dayTotals(B.UI.date) }; });
  check('Add all logs the foods and stays under sodium and sugar limits', sgAfter.n >= 4 && sgAfter.t.sodium <= 2300 && sgAfter.t.sugar <= 50.5 && sgAfter.t.protein > 170, sgAfter);
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods[B.UI.date] = []; B.render(); });

  // 18f. Rate my meal
  const rm = await page.evaluate(() => { const B = window.__bigoh, k = '2001-04-01';
    const f = (id, name, meal, per, amount) => ({ id, name, meal, bases: [{ label: 'g', per }], baseIdx: 0, amount });
    const chicken = { cal: 1.65, protein: 0.31, carbs: 0, fat: 0.036, fiber: 0, sugar: 0, sodium: 0.74 };
    const broc = { cal: 0.35, protein: 0.024, carbs: 0.072, fat: 0.004, fiber: 0.033, sugar: 0.014, sodium: 0.41 };
    const pizza = { cal: 2.66, protein: 0.11, carbs: 0.33, fat: 0.10, fiber: 0.023, sugar: 0.036, sodium: 5.98 };
    B.S.foods[k] = [f('a', 'Chicken', 'Dinner', chicken, 200), f('b', 'Broccoli', 'Dinner', broc, 250), f('c', 'Rice', 'Dinner', { cal: 1.23, protein: 0.027, carbs: 0.256, fat: 0.01, fiber: 0.016, sugar: 0, sodium: 0.04 }, 150),
      f('d', 'Pizza', 'Lunch', pizza, 450)];
    const good = B.rateMeal(k, 'Dinner'), bad = B.rateMeal(k, 'Lunch'); B.S.foods[k] = []; return { good, bad }; });
  check('A lean, high-protein dinner rates well (A or B)', /A|B/.test(rm.good.grade), rm.good.score + ' ' + rm.good.grade);
  check('A big pizza lunch rates low and names the pizza in a tip', rm.bad.score < 60 && rm.bad.tips.some(t => /Pizza/.test(t)), rm.bad);
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods[B.UI.date] = [{ id: 'r1', name: 'Chicken', meal: 'Dinner', bases: [{ label: 'g', per: { cal: 1.65, protein: 0.31, carbs: 0, fat: 0.036, fiber: 0, sugar: 0, sodium: 0.74 } }], baseIdx: 0, amount: 200 }]; B.UI.tab = 'food'; B.render(); });
  await page.click('[data-act=rateMeal][data-meal=Dinner]');
  check('Tapping the grade on a meal opens its rating with tips', await page.isVisible('#sheet >> text=How to make it better'));
  await page.click('[data-act=closeSheet]');
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods[B.UI.date] = []; B.render(); });

  // 18g. Phones that got the first version of the worksheet workouts are upgraded in place
  const mg = await page.evaluate(() => { const m = window.__bigoh.migrate({ tplAdded: true, split: [{ name: 'My day', exercises: ['A'] }, { name: 'Shoulders, Biceps & Triceps', exercises: ['Chair Dips (bench dips)'] }], workouts: { '2001-05-01': { day: 1, name: 'Shoulders, Biceps & Triceps', exercises: [] } } });
    return { names: m.split.map(x => x.name), n: m.split[1].exercises.length, v: m.tplV }; });
  check('Old worksheet workouts are replaced in place by the exact sheet versions', mg.names[0] === 'My day' && mg.names[1] === 'Shoulders & Arms' && mg.n === 30 && mg.v === 2 && mg.names.length === 11, mg);

  // 18h. TRX rows: in the library, one-tap swap for pull-ups, and swap any exercise
  await page.evaluate(() => { const B = window.__bigoh; Reflect.deleteProperty(B.S.workouts, B.UI.date); B.UI.tab = 'workout'; B.render(); });
  await page.click('[data-act=library]');
  await page.fill('#libQ', 'trx row'); await page.dispatchEvent('#libQ', 'input');
  await page.waitForSelector('#libList .item', { timeout: 5000 }).catch(() => {});
  check('Library finds TRX rows', await page.isVisible('#libList .item .name:text-is("TRX Wide Row")'));
  await page.click('[data-act=closeSheet]');
  const cbJ = await page.evaluate(() => window.__bigoh.S.split.findIndex(x => x.name === 'Chest & Back'));
  await page.click(`[data-act=openRoutine][data-i="${cbJ}"]`);
  await page.click('#sheet [data-act=pullToTrx]');
  check('One tap swaps all pull-ups for TRX rows', await page.isVisible('#sheet >> text=TRX Wide Row') && await page.isVisible('#sheet >> text=swapped for TRX rows'));
  await page.click('#sheet [data-act=startWorkout]');
  const tw = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date].exercises.slice(0, 4).map(e => e.name + '|' + (e.was || '')));
  check('Workout uses TRX Wide Row and TRX Underhand Row, noting what they replace', tw[1] === 'TRX Wide Row|Wide Front Pull-Ups' && tw[3] === 'TRX Underhand Row|Reverse Grip Chin-Ups', tw);
  check('Shows "instead of" on the swapped exercise', await page.isVisible('text=instead of Wide Front Pull-Ups'));
  await page.click('#exCard0 [data-act=exMenu]');
  await page.click('#sheet [data-act=exSwap]');
  await page.click('#sheet [data-act=swapTo][data-n="TRX Chest Press"]');
  const sw = await page.evaluate(() => { const w = window.__bigoh.S.workouts[window.__bigoh.UI.date]; return { a: w.exercises[0].name, b: w.exercises[13].name, m: window.__bigoh.S.swaps['Standard Push-Ups'] }; });
  check('Swapping push-ups (always) changes both rounds and is remembered', sw.a === 'TRX Chest Press' && sw.b === 'TRX Chest Press' && sw.m === 'TRX Chest Press', sw);
  await page.evaluate(() => { const B = window.__bigoh; B.S.swaps = {}; Reflect.deleteProperty(B.S.workouts, B.UI.date); B.render(); });

  // 18i. Runs & cardio with Garmin numbers, and Rate my run
  await page.evaluate(() => { const B = window.__bigoh; B.S.runs = { '2001-06-01': [{ id: 'p1', type: 'Run', dist: 3, sec: 1800, avgHr: 150, maxHr: 175 }] }; Reflect.deleteProperty(B.S.workouts, B.UI.date); B.UI.tab = 'workout'; B.render(); });
  check('Workout tab has Runs & activities', await page.isVisible('#runsCard >> text=Log an activity'));
  await page.click('[data-act=runNew]');
  check('Log an activity offers walking, treadmill walk, biking, hiking, rowing and shadow boxing', (await Promise.all(['Run', 'Walk', 'Treadmill walk', 'Bike', 'Hike', 'Rowing', 'Shadow boxing'].map(t => page.isVisible(`[data-act=actPick][data-t="${t}"]`)))).every(Boolean));
  await page.click('[data-act=actPick][data-t="Run"]');
  await page.fill('#rnDist', '3.1'); await page.fill('#rnM', '29'); await page.fill('#rnS', '27'); await page.dispatchEvent('#rnS', 'input');
  check('Pace is worked out as you type (9:30 /mi)', (await page.textContent('#rnPace')).includes('9:30'), await page.textContent('#rnPace'));
  await page.fill('#rnAvgHr', '148'); await page.fill('#rnMaxHr', '171'); await page.fill('#rnCad', '162'); await page.fill('#rnOsc', '9.2'); await page.fill('#rnVr', '7.9'); await page.fill('#rnGct', '255'); await page.fill('#rnFloors', '4'); await page.fill('#rnKcal', '410');
  await page.click('[data-act=runSave]');
  check('Saving a run shows Rate my run', await page.isVisible('#sheet >> text=Rate my run') && /\/100/.test(await page.textContent('#sheet')));
  const rn = await page.evaluate(() => { const B = window.__bigoh; const r = B.S.runs[B.UI.date][0]; return { r, x: B.rateRun(B.UI.date, r) }; });
  check('Run keeps the Garmin numbers (cadence, bounce, floors)', rn.r.cad === 162 && rn.r.osc === 9.2 && rn.r.floors === 4 && rn.r.vr === 7.9 && rn.r.gct === 255 && rn.r.sec === 1767, rn.r);
  check('A faster, longer run with good form rates A or B', /A|B/.test(rn.x.grade), rn.x);
  await page.click('[data-act=closeSheet]');
  check('Run shows on the Workout tab with its grade', await page.isVisible('#runsCard [data-act=runRate]'));
  // 18i-2. Time is typed in separate hours / minutes / seconds number boxes, and a saved time can be fixed
  const tb = await page.$$eval('#rnH, #rnM, #rnS', els => els.map(e => e.type + '/' + e.inputMode));
  check('Time boxes are not on screen after closing the form', tb.length === 0, tb);
  await page.click('#runsCard [data-act=runEdit]');
  const tb2 = await page.evaluate(() => ['rnH', 'rnM', 'rnS'].map(id => { const e = document.getElementById(id); return e ? e.type + '/' + e.inputMode + '/' + e.value : 'missing'; }));
  check('Editing a saved run shows its time split into hours, minutes, seconds number boxes', tb2[0] === 'number/numeric/' && tb2[1] === 'number/numeric/29' && tb2[2] === 'number/numeric/27', tb2);
  await page.click('[data-act=rnTimeClear]');
  check('Clear button empties the time boxes', (await page.$eval('#rnM', e => e.value)) === '' && (await page.$eval('#rnS', e => e.value)) === '');
  await page.fill('#rnH', '1'); await page.fill('#rnM', '5'); await page.fill('#rnS', '30'); await page.dispatchEvent('#rnS', 'input');
  await page.waitForTimeout(300);
  await page.click('[data-act=runSave]');
  const fixed = await page.evaluate(() => { const B = window.__bigoh; const L = B.S.runs[B.UI.date]; return { n: L.length, sec: L[0].sec }; });
  check('Fixing the time on a saved run changes it (1 h 5 min 30 s) without adding a new one', fixed.n === 1 && fixed.sec === 3930, fixed);
  await page.evaluate(() => { const c = document.querySelector('#sheet [data-act=closeSheet]'); if (c) c.click(); });
  await page.waitForTimeout(300); await page.click('#runsCard [data-act=runEdit]'); await page.waitForSelector('#rnM'); await page.waitForTimeout(300); await page.fill('#rnH', ''); await page.fill('#rnM', '75'); await page.fill('#rnS', ''); await page.waitForTimeout(300); await page.click('[data-act=runSave]');
  check('Minutes over 59 are fine (75 minutes saves as 1:15:00)', await page.evaluate(() => { const B = window.__bigoh; return B.S.runs[B.UI.date][0].sec; }) === 4500);
  await page.evaluate(() => { const B = window.__bigoh; B.S.runs[B.UI.date][0].sec = 1767; B.render(); });
  await page.evaluate(() => { const c = document.querySelector('#sheet [data-act=closeSheet]'); if (c) c.click(); });
  // 18j. Altitude: places are saved on the phone, picked per run, and the rating adjusts pace
  check('No place is picked by default', rn.r.place === '' && rn.r.ft === 0, rn.r);
  await page.evaluate(() => { const B = window.__bigoh; B.S.places = []; B.S.settings.lastPlace = ''; });
  await page.click('[data-act=runNew]'); await page.click('[data-act=actPick][data-t="Run"]');
  await page.selectOption('#rnPlace', 'new');
  check('"Add a new place" shows name and altitude boxes', await page.isVisible('#rnPlName'));
  await page.fill('#rnPlName', 'Up high'); await page.fill('#rnPlFt', '6000'); await page.dispatchEvent('#rnPlFt', 'input');
  await page.fill('#rnDist', '3'); await page.fill('#rnM', '31'); await page.fill('#rnS', '48'); await page.dispatchEvent('#rnS', 'input');
  check('Form shows the sea-level pace up high', /sea level/.test(await page.textContent('#rnPace')) && /6%/.test(await page.textContent('#rnAltNote')), await page.textContent('#rnPace'));
  await page.click('[data-act=runSave]');
  const alt = await page.evaluate(() => { const B = window.__bigoh; const L = B.S.runs[B.UI.date]; const r = L[L.length - 1]; return { r, places: B.S.places, last: B.S.settings.lastPlace, x: B.rateRun(B.UI.date, r) }; });
  check('New place is saved on the phone and the run keeps it', alt.places.length === 1 && alt.places[0].ft === 6000 && alt.r.place === 'Up high' && alt.r.ft === 6000 && alt.last === 'Up high', alt);
  const pacePart = alt.x.parts.find(q => /Pace/.test(q.l));
  check('Pace 6% slower at 6,000 ft is not marked down', pacePart.pts >= 24 && /sea level/.test(pacePart.t), pacePart);
  const lowR = await page.evaluate(() => { const B = window.__bigoh; const r = { type: 'Run', dist: 3, sec: 1908, place: 'Low', ft: 1250 }; return B.rateRun(B.UI.date, r).parts.find(q => /Pace/.test(q.l)); });
  check('The same time at low altitude is marked down', lowR.pts < pacePart.pts, lowR);
  await page.click('[data-act=closeSheet]');
  await page.click('[data-act=runNew]'); await page.click('[data-act=actPick][data-t="Run"]');
  check('Next run starts on the last place used', (await page.$eval('#rnPlace', e => e.options[e.selectedIndex].text)).startsWith('Up high'));
  await page.click('[data-act=closeSheet]');
  // 18k. Walks, treadmill walks, bikes, rowing, shadow boxing: own fields, own comparisons, never in run pace
  await page.evaluate(() => { const B = window.__bigoh; B.S.runs = { '2001-06-01': [{ id: 'p1', type: 'Run', dist: 3, sec: 1800 }, { id: 'p2', type: 'Treadmill walk', dist: 2, sec: 2400, incline: 5 }] }; B.render(); });
  await page.click('[data-act=runNew]'); await page.click('[data-act=actPick][data-t="Treadmill walk"]');
  check('Treadmill walk shows incline and hides running form', await page.isVisible('#rnIncl') && !(await page.isVisible('#rnOsc')) && !(await page.isVisible('#rnGct')));
  await page.fill('#rnDist', '2'); await page.fill('#rnM', '40'); await page.fill('#rnIncl', '12'); await page.dispatchEvent('#rnIncl', 'input');
  check('Treadmill walk pace shows mph and the incline credit', /3 mi\/h/.test(await page.textContent('#rnPace')) && /12% incline/.test(await page.textContent('#rnPace')), await page.textContent('#rnPace'));
  check('Calories estimate shows when Garmin calories are blank', /about \d+ calories/.test(await page.textContent('#rnEst')), await page.textContent('#rnEst'));
  await page.click('[data-act=runSave]');
  check('Saving a walk shows Rate my walk', await page.isVisible('#sheet >> text=Rate my walk'));
  const twk = await page.evaluate(() => { const B = window.__bigoh; const L = B.S.runs[B.UI.date]; const r = L[L.length - 1]; return { r, x: B.rateRun(B.UI.date, r) }; });
  check('Treadmill walk keeps incline and is compared with walks, not runs', twk.r.incline === 12 && twk.r.type === 'Treadmill walk' && /walks/.test(twk.x.parts[0].l) && /incline/.test(twk.x.parts[0].t) && !twk.x.parts.some(p => /Running form/.test(p.l)), twk.x.parts[0]);
  check('Steeper treadmill walk at the same speed scores full pace points', twk.x.parts[0].pts === 25, twk.x.parts[0]);
  await page.click('[data-act=closeSheet]');
  await page.click('[data-act=runNew]'); await page.click('[data-act=actPick][data-t="Shadow boxing"]');
  check('Shadow boxing hides distance and shows rounds', !(await page.isVisible('#rnDist')) && await page.isVisible('#rnRounds'));
  await page.fill('#rnM', '30'); await page.fill('#rnRounds', '8'); await page.click('[data-act=runSave]');
  const bx = await page.evaluate(() => { const B = window.__bigoh; const L = B.S.runs[B.UI.date]; const r = L[L.length - 1]; return { r, x: B.rateRun(B.UI.date, r), k: B.estKcal(r, B.UI.date) }; });
  check('Shadow boxing saves time and rounds, rated on time and calories', bx.r.rounds === 8 && bx.r.sec === 1800 && bx.r.dist === null && bx.x.parts.some(p => /Calories/.test(p.l)) && bx.k > 200, bx);
  await page.click('[data-act=closeSheet]');
  await page.click('[data-act=runNew]'); await page.click('[data-act=actPick][data-t="Rowing"]');
  check('Rowing asks for distance in meters', /\(m\)/.test(await page.textContent('#rnDistL')));
  await page.fill('#rnDist', '2000'); await page.fill('#rnM', '9'); await page.dispatchEvent('#rnM', 'input');
  check('Rowing pace is per 500 m (2:15)', /2:15 \/500 m/.test(await page.textContent('#rnPace')), await page.textContent('#rnPace'));
  await page.click('[data-act=closeSheet]');
  const wk2 = await page.evaluate(() => { const B = window.__bigoh; B.UI.tab = 'week'; B.UI.weekOf = B.weekStart(B.UI.date); B.render(); return document.body.innerText; });
  check('Week summary lists walks and boxing separately from runs', /1 walk:/.test(wk2) && /shadow boxing session/.test(wk2) && !/average run pace/.test(wk2), wk2.slice(0, 600));
  await page.evaluate(() => { const B = window.__bigoh; B.UI.tab = 'workout'; B.render(); });
  await page.evaluate(() => { const B = window.__bigoh; B.S.runs = {}; B.S.places = []; B.S.settings.lastPlace = ''; B.render(); });

  // 18j. Today's workout: picks the next workout and sets targets from past sessions
  const tg = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S, k = B.UI.date, W = S.workouts;
    const ex = (name, sets) => ({ name, sets: sets.map(([w, r]) => ({ w, r })) });
    W['2001-03-01'] = { day: null, name: 'T', exercises: [ex('Tgt Curl', [[25, 10], [25, 9]]), ex('Tgt Press', [[30, 12], [30, 12]]), ex('Tgt Pushup', [['', 15], ['', 12]]), ex('Tgt Row', [[40, 10]]), ex('Tgt Twice', [['', 10]]), ex('Tgt Twice', [['', 8]])] };
    W['2001-02-20'] = { day: null, name: 'T', exercises: [ex('Tgt Row', [[40, 12]])] };
    W['2001-03-02'] = { day: null, name: 'T2', rpe: 10, exercises: [ex('Tgt Squat', [[50, 10]])] };
    const t = (n, o, tired) => { const r = B.targetFor(n, k, o || 0, tired); return r ? r.sets.map(s => s.w + 'x' + s.r).join(',') : null; };
    const out = { curl: t('Tgt Curl'), press: t('Tgt Press'), push: t('Tgt Pushup'), row: t('Tgt Row'), squat: t('Tgt Squat'), twice2: t('Tgt Twice', 1), tired: t('Tgt Curl', 0, true), none: t('Never Done Move') };
    for (const d of ['2001-03-01', '2001-02-20', '2001-03-02']) delete W[d];
    return out;
  });
  check('Target: same weight, 1 more rep (25×10, 25×9 → 25×11, 25×10)', tg.curl === '25x11,25x10', tg);
  check('Target: 12 reps on every set → add 5 lb, back to 8 reps', tg.press === '35x8,35x8', tg);
  check('Target: bodyweight moves get 1 more rep', tg.push === 'x16,x13', tg);
  check('Target: holds steady after doing less than the time before', tg.row === '40x10', tg);
  check('Target: holds steady after an all-out (10/10) workout', tg.squat === '50x10', tg);
  check('Target: a move done twice uses its own second-round numbers', tg.twice2 === 'x9', tg);
  check('Target: recovery day keeps last time\'s numbers; no target for a new move', tg.tired === '25x10,25x9' && tg.none === null, tg);
  const rdy = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S, saved = JSON.stringify(S.body);
    for (let d = 5; d <= 19; d++) S.body['2001-03-' + String(d).padStart(2, '0')] = { rhr: 55, hrv: 50 };
    S.body['2001-03-20'] = { rhr: 62, hrv: 49 };
    const a = B.readiness('2001-03-20');
    S.body['2001-03-20'] = { rhr: 56, hrv: 48 };
    const b = B.readiness('2001-03-20');
    S.body = JSON.parse(saved);
    return { a, b };
  });
  check('Resting HR 7 above usual makes it a recovery day; normal numbers do not', rdy.a && rdy.a.tired && /62/.test(rdy.a.msg) && rdy.b && !rdy.b.tired, rdy);
  const nx = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S, k = B.UI.date;
    const keep = S.split; S.split = [{ name: 'A', exercises: ['x'] }, { name: 'B', exercises: ['x'] }, { name: 'C', exercises: ['x'] }, { name: 'D', exercises: ['x'] }];
    S.workouts['2001-04-01'] = { day: 2, name: 'C', exercises: [] }; S.workouts['2001-04-02'] = { day: 0, name: 'A', exercises: [] };
    const a = B.nextRoutines(k).map(i => S.split[i].name).join('');
    S.workouts['2001-04-03'] = { day: 1, name: 'B', exercises: [] }; S.workouts['2001-04-04'] = { day: 3, name: 'D', exercises: [] };
    const b = B.nextRoutines(k).map(i => S.split[i].name).join('');
    for (const d of ['2001-04-01', '2001-04-02', '2001-04-03', '2001-04-04']) delete S.workouts[d];
    S.split = keep; return { a, b };
  });
  check('Next workout: never-done ones first (in order after your last), then the longest ago', nx.a === 'BDCA' && nx.b === 'CABD', nx);
  // through the screen
  await page.evaluate(() => {
    const B = window.__bigoh, S = B.S;
    window.__keepSplit = S.split; Reflect.deleteProperty(S.workouts, B.UI.date);
    S.split = [{ name: 'Test Upper', exercises: ['Tgt Curl', 'Tgt Pushup'] }, { name: 'Test Lower', exercises: ['Tgt Squat'] }];
    S.workouts['2001-03-01'] = { day: 0, name: 'Test Upper', exercises: [{ name: 'Tgt Curl', sets: [{ w: 25, r: 10 }, { w: 25, r: 10 }] }, { name: 'Tgt Pushup', sets: [{ w: '', r: 15 }] }] };
    S.workouts['2001-03-03'] = { day: 1, name: 'Test Lower', exercises: [{ name: 'Tgt Squat', sets: [{ w: 50, r: 10 }] }] };
    B.UI.tab = 'workout'; B.render();
  });
  check('Workout tab has a "Today\'s workout" button naming the next one', await page.isVisible('[data-act=todayOpen] >> text=Next up: Test Upper'));
  await page.click('[data-act=todayOpen]');
  const ts = await page.textContent('#sheet');
  check('Today\'s workout shows each exercise with its target', /Test Upper/.test(ts) && /25×11, 25×11/.test(ts) && /16 reps/.test(ts), ts.slice(0, 400));
  await page.click('[data-act=todayOther]');
  check('"Something else" offers the next workout', /Test Lower/.test(await page.textContent('#sheet')));
  await page.click('[data-act=todayOther]');
  await page.click('[data-act=todayStart]');
  const tw2 = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date]);
  check('Start begins that workout', tw2 && tw2.day === 0 && tw2.exercises.length === 2 && tw2.exercises[0].sets.length === 2, tw2);
  check('Each exercise card shows today\'s target', await page.isVisible('#exCard0 >> text=🎯 Today'));
  await page.click('#exCard0 [data-act=useTarget]');
  const filled = await page.evaluate(() => window.__bigoh.S.workouts[window.__bigoh.UI.date].exercises[0].sets.map(s => s.w + 'x' + s.r).join(','));
  check('"I did the target" fills in the empty sets (25×11, 25×11)', filled === '25x11,25x11', filled);
  await page.click('[data-act=finishWorkout]');
  check('Workout score says how many targets you hit', /hit your target on all 1/.test(await page.textContent('#scoreCard')), await page.textContent('#scoreCard').catch(() => ''));
  await page.evaluate(() => { const B = window.__bigoh, S = B.S; for (const d of ['2001-03-01', '2001-03-03', B.UI.date]) Reflect.deleteProperty(S.workouts, d); S.split = window.__keepSplit; B.render(); });

  // 19. Reminder files are served
  const ics = await page.evaluate(async () => (await fetch('reminders/weigh-in.ics')).text());
  check('Calendar reminder file is valid', ics.includes('BEGIN:VEVENT') && ics.includes('RRULE:FREQ=DAILY'), ics.slice(0, 80));
  await page.click('#tabs >> text=Food');
  await page.screenshot({ path: '/home/user/fittest/food2.png', fullPage: true });

  // ===== Round 3: Garmin / Apple Health import =====
  const p1 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 weight=268.4 lb rhr=58 count/min hrv=42 ms steps=8,432'));
  check('Reads a Shortcut line: weight 268.4, RHR 58, HRV 42, steps 8432', JSON.stringify(p1) === '{"date":"2026-12-05","weight":268.4,"rhr":58,"hrv":42,"steps":8432}', p1);
  const p2 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 weight=121.7 kg rhr= hrv= steps=12345'));
  check('Converts kg to lb and skips blank values', JSON.stringify(p2) === '{"date":"2026-12-05","weight":268.3,"steps":12345}', p2);
  const p3 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 rhr=13 steps=0'));
  check('Ignores impossible numbers (resting HR 13, 0 steps)', JSON.stringify(p3) === '{"date":"2026-12-05"}', p3);
  check('Ignores clipboard text that is not from the Shortcut', (await page.evaluate(() => window.__bigoh.parseHealthText('hello 123'))) === null);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('BIGOH weight=267.9 lb rhr=57 hrv=44 steps=9,100'));
  await page.click('#tabs >> text=Body');
  await page.click('[data-act=healthImport]');
  await page.waitForTimeout(300);
  const hb = await page.evaluate(() => window.__bigoh.S.body[window.__bigoh.UI.date]);
  check('Garmin button imports today\'s data from the clipboard', hb && hb.weight === 267.9 && hb.rhr === 57 && hb.hrv === 44 && hb.steps === 9100, hb);
  await page.evaluate(() => navigator.clipboard.writeText('nothing here'));
  await page.click('[data-act=healthImport]');   // 1st tap: sends you to the Shortcut
  await page.waitForTimeout(300);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));  // coming back
  await page.waitForSelector('#sheet >> text=Bring in my numbers', { timeout: 3000 }).catch(() => {});
  check('Coming back from the Shortcut shows a "Bring in my numbers" button', await page.isVisible('#sheet >> text=Bring in my numbers'));
  await page.evaluate(() => navigator.clipboard.writeText('BIGOH date=2026-12-05 rhr=0 steps=0 || check: stepsamples 0 / heart'));
  await page.click('#sheet [data-act=healthImport]');
  await page.waitForSelector('#healthTxt', { timeout: 3000 }).catch(() => {});
  check('When the Shortcut finds nothing, the app shows what it copied (for a screenshot)', await page.isVisible('#sheet >> text=stepsamples 0'));
  const p4 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 rhr=52 steps=335 || check: stepsamples 40 / heart 52 count/min'));
  check('Reads the new Shortcut line and ignores the check part', JSON.stringify(p4) === '{"date":"2026-12-05","rhr":52,"steps":335}', p4);
  const p5 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 rhr=35 steps=609 || check: stepsamples 18 / rhrtype Steps / heart 35'));
  check('Drops rhr when the Shortcut grabbed a non heart rate sample', JSON.stringify(p5) === '{"date":"2026-12-05","steps":609}', p5);
  const p6 = await page.evaluate(() => window.__bigoh.parseHealthText('BIGOH date=2026-12-05 rhr=52 steps=609 || check: stepsamples 18 / rhrtype Resting Heart Rate / heart 52'));
  check('Keeps rhr when the sample type is resting heart rate', JSON.stringify(p6) === '{"date":"2026-12-05","rhr":52,"steps":609}', p6);
  check('With nothing to import it shows a paste box and help', await page.isVisible('#healthTxt'));
  await page.fill('#healthTxt', 'BIGOH weight=267.5 lb');
  await page.click('[data-act=healthPaste]');
  check('Pasting by hand works', (await page.evaluate(() => window.__bigoh.S.body[window.__bigoh.UI.date].weight)) === 267.5);
  await page.goto(base + '?weight=266.8&rhr=56&steps=10000');
  await page.waitForSelector('#tabs');
  await page.waitForTimeout(300);
  const ub = await page.evaluate(() => window.__bigoh.S.body[window.__bigoh.UI.date]);
  check('Opening a link with ?weight=…&rhr=… imports it', ub && ub.weight === 266.8 && ub.rhr === 56 && ub.steps === 10000 && ub.hrv === 44, ub);

  // 30. Interval timer (Routine A on Saturday, Routine B on Sunday)
  const ht = await page.evaluate(() => { const B = window.__bigoh; const sum = (a) => a.reduce((x, s) => x + s.sec, 0);
    const a = B.hiitSteps('A', 'A2'), b = B.hiitSteps('B');
    return { aSec: sum(a), aN: a.length, bSec: sum(b), bN: b.length, sprints: a.filter(s => s.kind === 'sprint').map(s => s.name), rec: a.filter(s => s.kind === 'rec').length,
      warm: sum(a.filter(s => s.kind === 'warm')), cool: sum(a.filter(s => s.kind === 'cool')), b14: b[13].name,
      v: ['2026-12-12', '2026-12-19', '2026-12-26', '2027-01-02'].map(B.hiitVariantFor) }; });
  check('Routine A is 10 minutes: 2 min warm-up, 3 sprints of 20 s with 4 recovery moves of 30 s, 1 min cool-down', ht.aSec === 600 && ht.warm === 120 && ht.cool === 60 && ht.rec === 12 && ht.sprints.join('|') === 'Stationary lunges|Overhead swings|Side-to-side steps', ht);
  check('Routine B is 14 moves of 30 s (7 minutes), ending with boxer bounce', ht.bSec === 420 && ht.bN === 14 && ht.b14 === 'Boxer bounce', ht);
  check('Sprints rotate weekly A1, A2, A3, then back to A1', ht.v.join(',') === 'A1,A2,A3,A1', ht.v);
  await page.evaluate(() => {
    window.__wl = 0; window.__osc = 0;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wl++; return { release: async () => { window.__wlOff = 1; }, addEventListener() {} }; } } });
    const st = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.__osc++; return st.apply(this, a); };
    const B = window.__bigoh; B.UI.date = '2026-12-12'; B.UI.tab = 'workout'; B.render(); });
  check('Saturday: the Workout tab offers Routine A with this week’s sprints', (await page.textContent('[data-act=hiitOpen]')).includes('Saturday: Routine A (A1)'));
  await page.click('[data-act=hiitOpen]');
  check('The timer sheet lists all 22 moves of Routine A', (await page.$$('#sheet .card .small')).length === 23);
  await page.click('#sheet [data-act=hiitOpen][data-v=A3]');
  check('You can pick a different week (A3)', (await page.textContent('#hiitGo')).includes('A3'));
  await page.click('#hiitGo');
  await page.waitForTimeout(400);
  check('Timer opens full screen with "Get ready" and the first move', await page.isVisible('#hiit') && (await page.textContent('#hxMove')).includes('Bodyweight squats'));
  check('Timer asks the phone to keep the screen on (Wake Lock)', await page.evaluate(() => window.__wl) >= 1);
  const osc0 = await page.evaluate(() => window.__osc);
  await page.evaluate(() => { window.__bigoh.T.stepEnd = Date.now() - 10; });
  await page.waitForTimeout(500);
  check('After "get ready", it switches to warm-up: big move name, countdown and the next move', (await page.textContent('#hxMove')) === 'Bodyweight squats' && (await page.textContent('#hxTime')).trim() === '40' && (await page.textContent('#hxNext')).includes('Hip openers'), await page.textContent('#hiit'));
  check('It beeps on the switch', (await page.evaluate(() => window.__osc)) > osc0);
  for (let i = 0; i < 3; i++) { await page.evaluate(() => { window.__bigoh.T.stepEnd = Date.now() - 10; }); await page.waitForTimeout(300); }
  check('Then the first sprint (A3: T-leg lifts), shown as SPRINT', (await page.textContent('#hxMove')) === 'T-leg lifts' && (await page.textContent('#hiit')).includes('SPRINT') && (await page.textContent('#hxNext')).includes('Knee plank hold'), await page.textContent('#hiit'));
  await page.click('[data-act=hiitPause]');
  const hp1 = await page.textContent('#hxTime'); await page.waitForTimeout(1300);
  check('Pause stops the clock', (await page.textContent('#hxTime')) === hp1 && (await page.textContent('#hiit')).includes('PAUSED'));
  await page.click('[data-act=hiitPause]');
  await page.click('[data-act=hiitSkip][data-d="1"]');
  check('Skip goes to the next move', (await page.textContent('#hxMove')) === 'Knee plank hold');
  await page.evaluate(() => { const T = window.__bigoh.T; T.i = T.steps.length - 1; T.stepEnd = Date.now() - 10; });
  await page.waitForTimeout(500);
  check('At the end it says Done and saves the session to Saturday', (await page.textContent('#hiit')).includes('DONE') && (await page.evaluate(() => (window.__bigoh.S.hiit['2026-12-12'] || []).length)) === 1);
  check('The screen is allowed to sleep again after the timer', await page.evaluate(() => window.__wlOff === 1));
  await page.click('[data-act=hiitClose]');
  check('Workout tab shows Routine A done', (await page.textContent('#view')).includes('✅ Routine A (A3)'));
  // Sunday: Routine B, stopped early still counts as a part session
  await page.evaluate(() => { const B = window.__bigoh; B.UI.date = '2026-12-13'; B.render(); });
  check('Sunday: the Workout tab offers Routine B', (await page.textContent('[data-act=hiitOpen]')).includes('Sunday: Routine B'));
  await page.click('[data-act=hiitOpen]'); await page.click('#hiitGo'); await page.waitForTimeout(300);
  await page.evaluate(() => { const T = window.__bigoh.T; T.stepEnd = Date.now() - 10; });
  await page.waitForTimeout(300);
  check('Routine B starts with squat punches, next bent-over delta pulls', (await page.textContent('#hxMove')) === 'Squat punches' && (await page.textContent('#hxNext')).includes('Bent-over delta pulls'));
  await page.evaluate(() => { const T = window.__bigoh.T; T.i = 5; T.done = 150; T.stepEnd = Date.now() + 20000; });
  await page.click('[data-act=hiitStop]'); await page.waitForTimeout(200);
  const hb2 = await page.evaluate(() => window.__bigoh.S.hiit['2026-12-13']);
  check('Stopping early saves it as part of a session', hb2 && hb2.length === 1 && hb2[0].r === 'B' && !hb2[0].full && hb2[0].sec >= 150, hb2);
  await page.click('[data-act=hiitClose]');

  // 31. 5-day lifting split by weekday
  const sp = await page.evaluate(() => { const B = window.__bigoh; const f = (n) => B.S.split.find(x => x.name === n) || {};
    return { ct: f('Chest & Triceps').days, lb: f('Legs & Biceps').days, bs: f('Back & Shoulders').days, mon: B.scheduledFor('2026-12-14'), thu: B.scheduledFor('2026-12-17'), wed: B.scheduledFor('2026-12-16'), sat: B.scheduledFor('2026-12-12'),
      idx: B.S.split.findIndex(x => x.name === 'Chest & Triceps'), idxB: B.S.split.findIndex(x => x.name === 'Back & Shoulders') }; });
  check('Split: chest & triceps Mon + Thu, legs & biceps Tue + Fri, back & shoulders Wed', String(sp.ct) === '1,4' && String(sp.lb) === '2,5' && String(sp.bs) === '3' && sp.mon === sp.idx && sp.thu === sp.idx && sp.wed === sp.idxB && sp.sat === -1, sp);
  await page.evaluate(() => { const B = window.__bigoh; B.UI.date = '2026-12-16'; B.render(); });
  check('Wednesday: the Workout tab says "Wednesday is Back & Shoulders"', (await page.textContent('#view')).includes('Wednesday is Back & Shoulders'));
  const nx2 = await page.evaluate(() => { const B = window.__bigoh; return B.S.split[B.nextRoutines('2026-12-16')[0]].name; });
  check('Today’s workout picks the planned one for the day', nx2 === 'Back & Shoulders', nx2);
  const mg2 = await page.evaluate(() => { const B = window.__bigoh; const m = B.migrate({ tplV: 2, split: [{ name: 'Chest & Triceps', exercises: ['My own move'] }], workouts: {} }); return m.split.map(x => x.name + ':' + (x.days || []).join('') + ':' + x.exercises[0]); });
  check('A workout Otis already changed is kept (only the days are added)', mg2[0] === 'Chest & Triceps:14:My own move' && mg2.length === 3, mg2);
  await page.click('#tabs >> text=More');
  await page.click('summary >> text=Back & Shoulders');
  await page.click('[data-act=splitDay][data-d="6"] >> visible=true');
  check('In More, tapping a day adds it to a workout', await page.evaluate(() => String(window.__bigoh.S.split.find(x => x.name === 'Back & Shoulders').days)) === '3,6');
  await page.click('[data-act=splitDay][data-d="6"] >> visible=true');

  // 32. Calendar + weekly summary
  await page.evaluate(() => { const B = window.__bigoh; B.UI.date = '2026-12-12'; B.UI.tab = 'workout'; B.render(); });
  await page.click('[data-act=calendar]');
  const cal = await page.evaluate(() => { const d = [...document.querySelectorAll('.cal-d')]; const g = (n) => d.find(x => x.dataset.k === n); return { sat: g('2026-12-12') && g('2026-12-12').textContent, sun: g('2026-12-13') && g('2026-12-13').textContent }; });
  check('Calendar marks the interval sessions on Saturday and Sunday', /⏱️/.test(cal.sat) && /⏱️/.test(cal.sun), cal);
  await page.click('.cal-d[data-k="2026-12-13"]');
  check('Tapping a calendar day opens it', await page.evaluate(() => window.__bigoh.UI.date === '2026-12-13' && !document.querySelector('#sheetWrap').classList.contains('open')));
  await page.evaluate(() => { const B = window.__bigoh; B.UI.weekOf = '2026-12-07'; B.UI.tab = 'week'; B.render(); });
  const wkH = await page.textContent('#view');
  check('Weekly summary shows Routine A and B done, and the lifting plan', wkH.includes('Routine A ✓ (A3)') && wkH.includes('Routine B ✓') && wkH.includes('your plan has 5'), wkH.slice(0, 600));
  await page.screenshot({ path: '/home/user/fittest/body3.png', fullPage: false });
  // 33. Wrong food logged (deli chicken instead of plain): search order + swap it everywhere
  const sr = await page.evaluate(async () => { const B = window.__bigoh; await B.loadBasic(); return B.basicSearch('chicken breast roasted', 5).map(b => b[0]); });
  check('Searching "chicken breast roasted" puts plain chicken first and deli chicken lower', /plain|meat only/.test(sr[0]) && !sr.slice(0, 2).some(n => /roll|sliced/.test(n)), sr);
  await page.evaluate(() => { const B = window.__bigoh;
    const deli = { name: 'Chicken breast, roll, oven-roasted', brand: '', barcode: '', bases: [{ label: 'g', per: { cal: 1.34, protein: 0.146, carbs: 0.018, fat: 0.077, fiber: 0, sugar: 0.004, sodium: 8.83 } }, { label: 'oz (28 g)', per: { cal: 38, protein: 4.1, carbs: 0.5, fat: 2.2, fiber: 0, sugar: 0.1, sodium: 250.3 } }], baseIdx: 0, amount: 200, servingGrams: 28.35 };
    B.S.foods['2026-12-01'] = [Object.assign({}, deli, { id: 'sw1', meal: 'Lunch' }), { id: 'sw0', name: 'Rice', bases: [{ label: 'g', per: { cal: 1.3, protein: 0.03, carbs: 0.28, fat: 0, fiber: 0, sugar: 0, sodium: 0 } }], baseIdx: 0, amount: 100, meal: 'Lunch' }];
    B.S.foods['2026-12-02'] = [Object.assign({}, deli, { id: 'sw2', meal: 'Dinner', baseIdx: 1, amount: 6 })];
    B.S.meals.push({ id: 'swm', name: 'Chicken plate', items: [Object.assign({}, deli, { amount: 150 })] });
    B.S.recents.unshift(Object.assign({}, deli));
    B.UI.date = '2026-12-01'; B.UI.tab = 'food'; B.render(); });
  check('Grams of a logged food are worked out from ounces too (6 oz = 170 g)', Math.round(await page.evaluate(() => window.__bigoh.gramsOf(window.__bigoh.S.foods['2026-12-02'][0]))) === 170);
  await page.click('[data-act=editEntry][data-id=sw1]');
  check('Editing a logged food offers "Wrong food? Swap it everywhere"', await page.isVisible('#sheet >> text=Swap it everywhere'));
  await page.click('[data-act=swapStart]');
  check('Swap screen says how many times it was logged', (await page.textContent('#swapBanner')).includes('2 times on 2 days'), await page.textContent('#swapBanner'));
  await page.fill('#q', 'chicken breast plain'); await page.dispatchEvent('#q', 'input');
  await page.waitForSelector('[data-src=basic] >> text=Chicken breast, plain');
  await page.click('[data-src=basic] >> text=Chicken breast, plain');
  const cf = await page.textContent('#sheet');
  check('Before saving, it shows both foods and the sodium change (3,268 mg → 274 mg)', cf.includes('Chicken breast, roll, oven-roasted') && cf.includes('2 logged foods on 2 days') && cf.includes('3268 mg') && cf.includes('274 mg') && cf.includes('1 saved meal'), cf.slice(0, 500));
  await page.click('[data-act=swapApply]');
  const swp = await page.evaluate(() => { const B = window.__bigoh, S = B.S; return { a: S.foods['2026-12-01'].map(e => e.id + ':' + e.name + ':' + e.amount + ':' + e.meal), b: S.foods['2026-12-02'][0], m: S.meals.find(x => x.id === 'swm').items[0], rec: S.recents.filter(f => /roll/.test(f.name)).length, d1: B.dayTotals('2026-12-01'), d2: B.dayTotals('2026-12-02') }; });
  check('All deli chicken entries are now plain chicken, same weight, same meal, rice untouched', swp.a[0] === 'sw1:Chicken breast, plain, roasted or grilled, no skin:200:Lunch' && swp.a[1].startsWith('sw0:Rice') && swp.b.name.includes('plain') && Math.round(swp.b.amount) === 170 && swp.b.meal === 'Dinner', swp);
  check('New totals: 200 g plain chicken = 330 cal, 62 g protein, 148 mg sodium (plus rice)', Math.round(swp.d1.cal) === 330 + 130 && Math.round(swp.d1.protein) === 62 + 3 && Math.round(swp.d1.sodium) === 148 && Math.round(swp.d2.sodium) === 126, swp);
  check('Saved meal fixed too, and the wrong food is gone from Recent', swp.m.name.includes('plain') && swp.m.amount === 150 && swp.rec === 0, swp);
  await page.click('[data-act=swapUndo]');
  check('Undo puts everything back', await page.evaluate(() => window.__bigoh.S.foods['2026-12-01'][0].name === 'Chicken breast, roll, oven-roasted' && window.__bigoh.S.recents.some(f => /roll/.test(f.name))));
  await page.click('#tabs >> text=More');
  await page.click('[data-act=swapList]');
  await page.fill('#swapQ', 'roll'); await page.dispatchEvent('#swapQ', 'input');
  check('More tab: "Fix a food everywhere" lists logged foods with counts', (await page.textContent('#swapRows')).includes('logged 2 times'), await page.textContent('#swapRows'));
  await page.click('#swapRows [data-act=swapStart]');
  check('Picking one from the list opens the swap screen', await page.isVisible('#swapBanner'));
  await page.click('[data-act=closeSheet] >> visible=true');

  // Repeat a past workout
  const rpt = await page.evaluate(() => { const B = window.__bigoh, S = B.S; const d = new Date(); d.setDate(d.getDate() - 5);
    const past = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const t = new Date(); const today = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    delete S.workouts[today];
    S.workouts[past] = { day: null, name: 'Saturday pump', notes: 'felt good', rpe: 8, score: 77, exercises: [{ name: 'Dumbbell Bench Press', sets: [{ w: 60, r: 10 }, { w: 60, r: 9 }] }, { name: 'TRX Row', was: 'Pull-ups', sets: [{ w: '', r: 12 }] }] };
    B.UI.date = today; B.UI.tab = 'workout'; B.render(); return { past, today }; });
  check('Recent workouts list has a 🔁 Repeat button', await page.isVisible(`[data-act=repeatWorkout][data-k="${rpt.past}"]`));
  await page.click('[data-act=gotoDate][data-k="' + rpt.past + '"]');
  check('A past workout shows "Repeat this workout today"', await page.isVisible('#view >> text=Repeat this workout today'));
  await page.click('#view [data-act=repeatWorkout]');
  const rw = await page.evaluate((r) => { const B = window.__bigoh; return { date: B.UI.date, w: B.S.workouts[r.today], src: B.S.workouts[r.past] }; }, rpt);
  check('Repeat copies exercises, sets, weights and reps into today (not notes or score)', rw.date === rpt.today && rw.w.name === 'Saturday pump' && rw.w.exercises.length === 2 && rw.w.exercises[0].sets.map(s => s.w + 'x' + s.r).join() === '60x10,60x9' && rw.w.exercises[1].was === 'Pull-ups' && rw.w.exercises[1].sets[0].r === 12 && !rw.w.notes && !rw.w.score && !rw.w.rpe, rw.w);
  await page.fill('[data-set=w][data-ei="0"][data-si="0"]', '65'); await page.dispatchEvent('[data-set=w][data-ei="0"][data-si="0"]', 'input');
  check('Changing today\u2019s copy leaves the old workout as it was', await page.evaluate((r) => { const S = window.__bigoh.S; return String(S.workouts[r.today].exercises[0].sets[0].w) === '65' && S.workouts[r.past].exercises[0].sets[0].w === 60; }, rpt));
  await page.evaluate((r) => { const S = window.__bigoh.S; delete S.workouts[r.today]; delete S.workouts[r.past]; window.__bigoh.render(); }, rpt);
  // Recipe batches: weights in grams, live totals, cooked weight optional, copy for the next batch
  await page.evaluate(() => {
    const S = window.__bigoh.S, g = (cal, p, c, f) => ({ label: 'g', per: { cal: cal / 100, protein: p / 100, carbs: c / 100, fat: f / 100, fiber: 0, sugar: 0, sodium: 0 } });
    const ing = (name, amt, b) => ({ name, brand: '', barcode: '', bases: [b], baseIdx: 0, amount: amt, manual: false, servingGrams: null });
    S.recipes = S.recipes.filter(r => r.id !== 'cs1');
    S.recipes.push({ id: 'cs1', name: 'Chicken salad', servings: 1, totalGrams: null, items: [ing('Chicken', 500, g(150, 30, 0, 3)), ing('Greek yogurt', 100, g(60, 10, 4, 0))] });
    S.recipes.sort((a, b) => a.name.localeCompare(b.name)); window.__bigoh.render();
  });
  const cs0 = await page.evaluate(() => { const B = window.__bigoh, r = B.S.recipes.find(x => x.id === 'cs1'); return { g: B.recipeBatchGrams(r), f: B.recipeFood(r) }; });
  check('Recipe with no cooked weight uses the ingredients added up (600 g) and logs in grams', cs0.g === 600 && cs0.f.bases[cs0.f.baseIdx].label === 'g' && Math.abs(cs0.f.bases[1].per.cal * 100 - 135) < 0.1, cs0);
  await page.click('#tabs >> text=More');
  await page.click('[data-act=editRecipe] >> text=Chicken salad');
  check('Recipe screen shows each ingredient weight in a box, and per 100 g numbers', (await page.$$eval('.ingAmt', e => e.map(x => x.value))).join(',') === '500,100' && (await page.textContent('#rSum')).includes('Per 100 g'), await page.textContent('#rSum'));
  await page.fill('.ingAmt[data-i="0"]', '600'); await page.dispatchEvent('.ingAmt[data-i="0"]', 'input');
  check('Changing chicken to 600 g updates the whole batch to 960 cal right away', (await page.textContent('#rSum')).includes('960 cal') && (await page.textContent('#rSum')).includes('700 g'), await page.textContent('#rSum'));
  await page.fill('#rTotalG', '480'); await page.dispatchEvent('#rTotalG', 'input');
  check('Typing a finished weight of 480 g makes it 200 cal per 100 g', (await page.textContent('#rSum')).includes('200 cal'), await page.textContent('#rSum'));
  await page.click('[data-act=saveRecipe]');
  await page.click('[data-act=editRecipe] >> text=Chicken salad');
  await page.click('[data-act=copyRecipe]');
  const cpy = await page.evaluate(() => ({ name: document.querySelector('#rName').value, tg: document.querySelector('#rTotalG').value, amts: [...document.querySelectorAll('.ingAmt')].map(x => x.value).join(','), want: window.__bigoh.batchName('Chicken salad') }));
  check('"Copy for a new batch" keeps the ingredients and weights, adds the date, clears the finished weight', cpy.name === cpy.want && /\(\w{3} \d+\)$/.test(cpy.name) && cpy.tg === '' && cpy.amts === '600,100', cpy);
  await page.fill('.ingAmt[data-i="0"]', '516'); await page.dispatchEvent('.ingAmt[data-i="0"]', 'input');
  await page.click('[data-act=saveRecipe]');
  const both = await page.evaluate(() => window.__bigoh.S.recipes.filter(r => r.name.startsWith('Chicken salad')).map(r => r.name + ':' + r.items[0].amount + ':' + (r.totalGrams || '')));
  check('Old batch stays as it was, new batch saved with its own weights', both.length === 2 && both.includes('Chicken salad:600:480') && both.some(x => x.endsWith(':516:')), both);
  await page.click('#tabs >> text=Food');
  const cBefore = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  await page.click('[data-act=addFood] >> nth=0');
  await page.click('[data-act=pickRecipe] >> text=Chicken salad (');
  await page.fill('#fAmt', '200'); await page.dispatchEvent('#fAmt', 'input');
  await page.click('[data-act=saveFood]');
  const cAfter = await page.evaluate(() => window.__bigoh.dayTotals(window.__bigoh.UI.date).cal);
  check('Logging 200 g of the new batch (516 g chicken + 100 g yogurt = 834 cal / 616 g) adds 271 cal', Math.round(cAfter - cBefore) === 271, { cBefore, cAfter });

  // Built-in recipe Claude made (healthier Cajun pasta): there once, and a deleted one stays deleted
  const cj = await page.evaluate(() => {
    const B = window.__bigoh, r = B.S.recipes.find(x => x.id === 'cajun-pasta-lite-v2');
    if (!r) return null;
    const f = B.recipeFood(r), per = f.bases[0].per;
    const again = B.migrate(JSON.parse(JSON.stringify(Object.assign({}, B.S, { recipes: B.S.recipes.filter(x => x.id !== r.id) }))));
    const old = B.migrate({ recipes: [] });
    const v1 = B.migrate({ starters: ['cajun-pasta-lite-v1'], recipes: [{ id: 'cajun-pasta-lite-v1', name: r.name, servings: 6, totalGrams: null, items: [] }] });
    return { n: r.items.length, sv: r.servings, cal: Math.round(per.cal), p: Math.round(per.protein), na: Math.round(per.sodium), deletedStays: !again.recipes.some(x => x.id === r.id), oldBackupGetsIt: old.recipes.some(x => x.id === r.id), v1Swapped: v1.recipes.length === 1 && v1.recipes[0].id === r.id && v1.recipes[0].items.length === r.items.length };
  });
  check('Healthier Cajun pasta recipe is in the recipe list: 6 servings, about 557 cal and 51 g protein each (Banza penne)', cj && cj.sv === 6 && cj.cal === 557 && cj.p === 51, cj);
  check('Deleting the Cajun pasta recipe keeps it deleted; an older backup gets it added', cj && cj.deletedStays && cj.oldBackupGetsIt, cj);
  await page.click('[data-act=addFood] >> nth=0');
  check('A phone that has the first Cajun pasta (whole wheat) gets it swapped for the Banza one, not a second copy', cj && cj.v1Swapped, cj);
  check('Cajun pasta shows under Recipes when adding food', (await page.textContent('#sheet')).includes('Hot Links & Shrimp Cajun Pasta (healthier)'));
  await page.click('[data-act=closeSheet] >> nth=0');

  // Two weight workouts on one day (morning + afternoon)
  await page.evaluate(() => { const B = window.__bigoh, k = B.UI.date; Reflect.deleteProperty(B.S.workouts, k); Reflect.deleteProperty(B.S.workouts, k + '~2'); B.UI.slot = 1; B.UI.tab = 'workout'; B.render(); window.scrollTo(0, 0); });
  await page.click('[data-act=startWorkout][data-i="-1"]');
  await page.evaluate(() => { const B = window.__bigoh, w = B.S.workouts[B.UI.date]; w.name = 'Chest AM'; w.exercises = [{ name: 'Dumbbell Bench Press', sets: [{ w: 60, r: 10 }] }]; B.render(); });
  check('A finished workout shows "Add a 2nd workout today"', await page.isVisible('#addSecond'));
  await page.click('#addSecond');
  check('2nd workout shows its own pick list, with buttons to switch between the two', await page.isVisible('text=Pick your 2nd workout') && await page.isVisible('#slotBar >> text=1st workout: Chest AM'));
  await page.click('[data-act=startWorkout][data-i="-1"]');
  const twoW = await page.evaluate(() => { const B = window.__bigoh, k = B.UI.date; const w2 = B.S.workouts[k + '~2']; w2.name = 'Triceps PM'; w2.exercises = [{ name: 'Bench Dips', sets: [{ w: '', r: 15 }] }]; B.render(); return { am: B.S.workouts[k] && B.S.workouts[k].name, pm: w2.name, slot: B.UI.slot }; });
  check('Morning workout stays saved while the 2nd one is logged', twoW.am === 'Chest AM' && twoW.pm === 'Triceps PM' && twoW.slot === 2, twoW);
  await page.click('#slotBar [data-n="1"]');
  check('Switching back shows the morning workout', await page.isVisible('h2 >> text=Chest AM'));
  await page.click('#slotBar [data-n="2"]');
  await page.click('[data-act=finishWorkout]');
  check('The 2nd workout gets its own score', await page.evaluate(() => { const B = window.__bigoh; return B.S.workouts[B.UI.date + '~2'].score > 0 && !B.S.workouts[B.UI.date].score; }));
  const dayTwoWk = await page.evaluate(() => { const B = window.__bigoh; const W = B.weekData(B.weekStart(B.UI.date)); return W.workouts.map(x => x.w.name); });
  check('Weekly summary counts both workouts', dayTwoWk.includes("Chest AM") && dayTwoWk.includes("Triceps PM"), dayTwoWk);
  const bkTwo = await page.evaluate(() => { const B = window.__bigoh; const m = B.migrate(JSON.parse(JSON.stringify(B.S))); return !!m.workouts[B.UI.date + '~2']; });
  check("Backup and restore keep the 2nd workout", bkTwo);
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('[data-act=deleteWorkout]');
  const delTwo = await page.evaluate(() => { const B = window.__bigoh, k = B.UI.date; return { am: !!B.S.workouts[k], pm: !!B.S.workouts[k + '~2'], slot: B.UI.slot }; });
  check('Deleting the 2nd workout keeps the morning one', delTwo.am && !delTwo.pm && delTwo.slot === 1, delTwo);
  await page.evaluate(() => { const B = window.__bigoh; Reflect.deleteProperty(B.S.workouts, B.UI.date); B.render(); });

  // Screen check (2026-12-22): typed numbers stay, blank foods get replaced, swaps work by typing
  await page.evaluate(() => { const B = window.__bigoh, k = B.UI.date; const e = (id, name, per) => ({ id, name, brand: '', barcode: '', meal: 'Snacks', bases: [{ label: 'g', per }], baseIdx: 0, amount: 50 });
    const z = { cal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
    B.S.foods[k] = [e('sc1', 'Zz blank bar', z), e('sc2', 'Zz wrong bar', Object.assign({}, z, { cal: 4 }))]; B.UI.tab = 'food'; B.render(); });
  await page.click('[data-act=fixEntry]');
  await page.click('#sheet [data-act=manual]');
  await page.fill('#fName', 'Zz typed bar'); await page.fill('[data-per=cal]', '200');
  await page.click('[data-act=saveFood]');
  const fixedNames = await page.evaluate(() => window.__bigoh.S.foods[window.__bigoh.UI.date].map(x => x.name));
  check('Fixing a blank food by typing it in replaces it (no double)', fixedNames.length === 2 && fixedNames.includes('Zz typed bar') && !fixedNames.includes('Zz blank bar'), fixedNames);
  await page.click('[data-act=editEntry][data-id=sc2]');
  await page.click('[data-act=swapStart]');
  await page.click('#sheet [data-act=manual]');
  await page.fill('#fName', 'Zz right bar'); await page.fill('[data-per=cal]', '100'); // 1 serving = 40 g (typed in the box that pops up)
  await page.click('[data-act=saveFood]');
  await page.click('[data-act=swapApply]');
  const swapped = await page.evaluate(() => { const B = window.__bigoh, l = B.S.foods[B.UI.date], x = l.find(e => e.id === 'sc2'); return { n: l.length, name: x.name, g: B.gramsOf(x), cal: Math.round(x.amount * x.bases[x.baseIdx].per.cal) }; });
  check('Swap everywhere works when the right food is typed in (50 g stays 50 g, 125 cal)', swapped.n === 2 && swapped.name === 'Zz right bar' && swapped.g === 50 && swapped.cal === 125, swapped);
  await page.click('#sheet .sheethead [data-act=closeSheet]');
  await page.evaluate(() => { const B = window.__bigoh; Reflect.deleteProperty(B.S.foods, B.UI.date); B.UI.tab = 'body'; B.render(); });
  await page.fill('#bW', '261.3');
  await page.click('[data-act=chart][data-m=hrv]');
  const keptW = await page.inputValue('#bW');
  await page.click('[data-act=saveBody]');
  check('Body: a typed weight stays when you tap a chart button, then saves', keptW === '261.3' && await page.evaluate(() => window.__bigoh.S.body[window.__bigoh.UI.date].weight) === 261.3, keptW);
  await page.evaluate(() => { const B = window.__bigoh; B.UI.tab = 'more'; B.render(); });
  await page.fill('[data-goal=cal]', '2222');
  await page.click('[data-act=saveSplit]');
  check('More: a typed goal stays when you tap Save workouts', await page.inputValue('[data-goal=cal]') === '2222');
  check('More tab names the right Garmin Shortcut (3)', await page.isVisible('text=Big OH Health 3') && !(await page.isVisible('text=Big OH Health 2')));
  await page.click('[data-act=newRecipe] >> nth=0');
  await page.fill('#rName', 'Zz chili');
  await page.click('[data-act=recipeAddIng]');
  await page.click('#sheet [data-act=scan]');
  await page.click('#sheet .sheethead [data-act=backToRecipe]');
  check('Leaving the scanner goes back to the recipe you were building', await page.inputValue('#rName') === 'Zz chili');
  await page.click('#sheet .sheethead [data-act=closeSheet]');
  await page.click('[data-act=wipe]');
  await page.waitForSelector('text=Erased');
  const wiped = await page.evaluate(() => { const B = window.__bigoh; return { split: B.S.split.length, fresh: B.migrate(null).split.length, foods: Object.keys(B.S.foods).length }; });
  check('Erase all data gives a clean app with the built-in workouts', wiped.split === wiped.fresh && wiped.foods === 0, wiped);

  // Run tab: race predictions (made-up runs)
  await page.click('nav [data-tab=run]');
  check('Run tab with no runs says what to do', await page.isVisible('#raceCard >> text=Log a run of 1 mile or more'));
  await page.click('[data-act=runLog]');
  await page.fill('#rnDist', '3.1'); await page.fill('#rnM', '31'); await page.fill('#rnS', '0'); await page.fill('#rnAvgHr', '150');
  await page.click('[data-act=runSave]'); await page.click('#sheet [data-act=closeSheet]');
  const rp0 = await page.evaluate(() => { const B = window.__bigoh, p = B.predictRaces(); return { p, txt: document.querySelector('#race-k5').textContent, place: B.S.settings.age }; });
  check('With only a run, the 5K comes from its pace (31:04)', rp0.txt === '31:04' && !rp0.p.fit, rp0);
  check('It asks for age or max heart rate', await page.isVisible('#raceCard >> text=add your age or max heart rate'));
  await page.click('[data-act=runHow]'); await page.fill('#rhAge', '40'); await page.click('[data-act=runHrSave]');
  const rp1 = await page.evaluate(() => { const B = window.__bigoh, p = B.predictRaces(); return Object.assign({ v20: B.vo2RaceSec(50, 5000), v42: B.vo2RaceSec(50, 42195) }, p); });
  check('Published VO2 50 race times match (5K 19:57, marathon 3:10:49)', Math.abs(rp1.v20 - 1197) < 5 && Math.abs(rp1.v42 - 11449) < 30, [rp1.v20, rp1.v42]);
  check('Heart rate moves the 5K halfway to the fitness estimate', rp1.mx.v === 180 && rp1.src === 'hr' && rp1.fit < rp1.proven && Math.abs(rp1.times.k5.sec - (rp1.fit + rp1.proven) / 2) < 1, rp1);
  const pc = ['k5', 'k10', 'half', 'mar'].map(k => rp1.times[k].pace);
  check('Each longer race has a slower pace', pc[0] < pc[1] && pc[1] < pc[2] && pc[2] < pc[3], pc);
  check('"How is this worked out" shows the steps', await page.isVisible('#sheet >> text=What you have already run') && await page.isVisible('#sheet >> text=220 minus age'));
  await page.fill('#rhMax', '300'); await page.click('[data-act=runHrSave]');
  check('An impossible max heart rate is refused', await page.evaluate(() => !window.__bigoh.S.settings.maxHr));
  await page.click('#sheet [data-act=closeSheet]');
  const rp2 = await page.evaluate(() => { const B = window.__bigoh, S = B.S, day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const only = (r, n = 0) => { S.runs = { [day(n)]: [Object.assign({ id: 'q' + n, type: 'Run' }, r)] }; return B.predictRaces(); };
    const o = {};
    o.flat = only({ dist: 3.1, sec: 1860 }).times.k5.sec; o.high = only({ dist: 3.1, sec: 1860 * 1.06, ft: 6000 }).times.k5.sec;
    o.garmin = only({ dist: 3.1, sec: 1860, avgHr: 150, vo2: 42 });
    o.old = only({ dist: 3.1, sec: 1860 }, 50); o.walk = only({ type: 'Walk', dist: 3.1, sec: 1860 }); o.typo = only({ dist: 31, sec: 1860 }); o.nan = only({ dist: 3.1, sec: 0 });
    o.easy = only({ dist: 3.1, sec: 1860, avgHr: 90 }).fit;
    S.places = [{ name: 'Up high', ft: 6000 }]; S.settings.racePlace = '';
    S.runs = { [day(0)]: [{ id: 'z0', type: 'Run', dist: 3.1, sec: 1800 }], [day(9)]: [{ id: 'z9', type: 'Run', dist: 3.1, sec: 1860 }], [day(3)]: [{ id: 'z3', type: 'Walk', dist: 2, sec: 2400 }] };
    B.render(); return o; });
  check('The same effort at 6,000 ft gives the same sea-level time', Math.abs(rp2.flat - rp2.high) < 1, rp2);
  check("Garmin's VO2 max is used when typed in", rp2.garmin.src === 'garmin' && rp2.garmin.vo2 === 42, rp2.garmin);
  check('Old runs, walks, typing mistakes and runs with no time are left out', rp2.old === null && rp2.walk === null && rp2.typo === null && rp2.nan === null, rp2);
  check('A very low heart rate is not used to guess fitness', rp2.easy === 0, rp2.easy);
  check('Prediction chart draws one dot per run day', (await page.$$('#raceTrend svg circle')).length === 2);
  check('Recent runs lists runs only, not walks', (await page.$$('#runRecent [data-act=runEdit]')).length === 2);
  const sea = await page.textContent('#race-k5');
  await page.click('[data-act=racePlace]'); await page.click('[data-act=racePick][data-name="Up high"]');
  check('Racing up high shows slower times', (await page.textContent('#race-k5')) > sea && await page.isVisible('[data-act=racePlace] >> text=Up high'), sea);
  await page.click('#runRecent [data-act=runEdit][data-id=z9]');
  const today = await page.$eval('#rnDate', e => e.max);
  check('Tapping an older run opens it with its own day', (await page.inputValue('#rnDate')) !== today && (await page.inputValue('#rnM')) === '31');
  await page.fill('#rnDate', today); await page.click('[data-act=runSave]');
  const mv = await page.evaluate(() => { const S = window.__bigoh.S; return Object.keys(S.runs).map(k => S.runs[k].map(r => r.id)); });
  check('Changing the day moves the run without copying it', mv.length === 2 && mv.flat().filter(x => x === 'z9').length === 1 && mv.some(l => l.includes('z0') && l.includes('z9')), mv);
  await page.click('#sheet [data-act=runEdit]'); await page.click('[data-act=runDel]');
  check('Deleting a run from the Run tab works', await page.evaluate(() => !Object.values(window.__bigoh.S.runs).flat().some(r => r.id === 'z9')));
  check('An older backup without the new settings still loads', await page.evaluate(() => { const m = window.__bigoh.migrate({ settings: { units: 'lb' }, runs: { '2001-01-01': [{ id: 'a', type: 'Run', dist: 3, sec: 1800 }] } }); return m.runs['2001-01-01'].length === 1 && !m.settings.maxHr; }));
  const navW = await page.evaluate(() => ({ over: document.documentElement.scrollWidth > innerWidth, cut: [...document.querySelectorAll('#tabs button')].some(b => b.scrollWidth > b.clientWidth + 1), n: document.querySelectorAll('#tabs button').length }));
  check('All 7 tabs fit across the iPhone screen', !navW.over && !navW.cut && navW.n === 7, navW);

  // Running goal and 12-week plan (made-up runs)
  await page.evaluate(() => { const B = window.__bigoh; B.S.runs = {}; B.S.runPlan = null; B.S.settings.racePlace = ''; B.S.settings.lastPlace = ''; B.render(); });
  await page.click('[data-act=rgOpen]');
  await page.click('[data-act=rgSave]');
  check('A goal needs a time', await page.evaluate(() => !window.__bigoh.S.runPlan));
  await page.fill('#rgM', '7'); await page.fill('#rgS', '00'); await page.fill('#rgBase', '3.1');
  await page.click('[data-act=rgDay][data-d="5"]'); await page.click('[data-act=rgDay][data-d="5"]');
  check('Tapping days keeps the time you typed', (await page.inputValue('#rgM')) === '7' && (await page.inputValue('#rgBase')) === '3.1');
  await page.click('[data-act=rgSave]');
  const pl0 = await page.evaluate(() => { const B = window.__bigoh, p = B.S.runPlan; return { p, dow: new Date(p.start + 'T12:00').getDay(), txt: document.querySelector('#planCard').textContent }; });
  const wk0 = pl0.p.weeks.map(w => w.runs.map(r => r.mi));
  check('A 3-mile runner gets the 12 weeks starting 2, 2, 3 miles on a Monday', pl0.dow === 1 && pl0.p.weeks.length === 12 && wk0[0].join() === '2,2,3' && wk0[10].join() === '3,3,5' && pl0.p.weeks[11].runs[1].kind === 'test', pl0.p.weeks);
  check('The Run tab shows the goal', /mile under 7:00/.test(pl0.txt), pl0.txt);
  const pl1 = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S, o = {}, grow = (p) => p.weeks.every((w, i) => { const L = (x) => Math.max(...x.runs.map(r => r.mi)); const before = Math.max(p.base, ...p.weeks.slice(Math.max(0, i - 4), i).map(L)); return i === 0 || L(w) <= before * 1.1 + 0.11; });
    const mk = (race, sec, days, base, block = 1, quiet = true) => B.buildPlan({ race, sec }, days, '2026-01-05', base, block, quiet);
    o.grow = [['mile', 420, [1, 3, 6], 3], ['half', 7200, [2, 4, 0], 6], ['mar', 15000, [1, 2, 4, 6], 9], ['k5', 1500, [2, 5], 1.5]].map(a => grow(mk(...a)));
    o.first = mk('mile', 420, [1, 3, 6], 3).weeks.flatMap(w => w.runs.map(r => r.kind)); o.second = mk('mile', 420, [1, 3, 6], 5, 2).weeks.flatMap(w => w.runs.map(r => r.kind)); o.sore2 = mk('mile', 420, [1, 3, 6], 5, 2, false).weeks.flatMap(w => w.runs.map(r => r.kind));
    o.max = Math.max(...mk('mar', 15000, [1, 3, 6], 18).weeks.flatMap(w => w.runs.map(r => r.mi)));
    o.roles = [B.planRoles([1, 3, 6]), B.planRoles([0, 2, 4]), B.planRoles([1, 3])].map(R => R.map(r => r.day + r.role).join());
    // weeks: Jan 5 done (2 of 3), Jan 12 missed, Jan 19 again
    S.runPlan = mk('mile', 420, [1, 3, 6], 3);
    const run = (k, dist = 2) => { S.runs[k] = [{ id: k, type: 'Run', dist, sec: dist * 660 }]; };
    S.runs = {}; run('2026-01-05'); run('2026-01-08', 2);
    const T = B.planTimeline('2026-01-21');
    o.idx = T.slice(0, 3).map(w => w.i); o.moved = T[0].ss[1].done && T[0].ss[1].done.k; o.missed = !!T[1].missedWeek; o.n = T.length;
    o.long = B.planTimeline('2026-02-11').slice(0, 6).map(w => w.i);
    const s = (kind, mi, k) => ({ r: { day: 3, kind, mi }, k });
    S.runs = {}; run('2026-01-20', 3); S.runPlan.marks = {};
    o.cap = B.planRun(s('long', 4, '2026-01-24'), 6, '2026-01-21').r.mi;
    S.runPlan.marks = { '2026-01-19': 'mild' }; o.mild = B.planRun(s('tempo', 3, '2026-01-21'), 6, '2026-01-21').r.kind;
    S.runPlan.marks = { '2026-01-21': 'sore' }; S.runs = {}; run('2026-01-19', 3);
    o.half = B.planRun({ r: { day: 6, kind: 'long', mi: 3 }, k: '2026-01-24' }, 2, '2026-01-22').r.mi;
    o.later = B.planRun({ r: { day: 1, kind: 'easy', mi: 2 }, k: '2026-01-26' }, 3, '2026-01-22').r.mi;
    o.off = B.planTimeline('2026-01-22').find(w => w.now).ss[1].off;
    S.runPlan = null; S.runs = {};
    o.bad = [{ goal: { race: 'zzz', sec: 5 }, weeks: [], days: [] }, 'x', { goal: { race: 'mile', sec: 420 } }].map(rp => B.migrate({ runPlan: rp }).runPlan);
    o.old = B.migrate({}).runPlan;
    return o;
  });
  check('Long runs never jump more than 10%', pl1.grow.every(Boolean), pl1.grow);
  check('No fast laps in the first 12 weeks, or after recent pain', !pl1.first.includes('fast') && pl1.second.includes('fast') && !pl1.sore2.includes('fast'), pl1);
  check('Long runs are capped for a marathon goal', pl1.max <= 20, pl1.max);
  check('Long run lands on the weekend and the faster run far from it', pl1.roles[0] === '1easy,3mid,6long' && /0long/.test(pl1.roles[1]) && pl1.roles[2] === '1mid,3long', pl1.roles);
  check('A run done a day late still counts', pl1.moved === '2026-01-08', pl1.moved);
  check('A missed week comes around again', pl1.missed && pl1.idx.join() === '0,1,1' && pl1.n === 13, pl1);
  check('Several missed weeks step the plan back', pl1.long.join() === '0,1,1,0,0,0', pl1.long);
  check('A run is shortened to 10% past the longest recent run', pl1.cap === 3.3, pl1.cap);
  check('A mild ache turns a fast run easy', pl1.mild === 'easy', pl1.mild);
  check('After worse pain: day off, then only the first run back is half', pl1.off && pl1.half === 1.5 && pl1.later === 2, pl1);
  check('A broken plan in a backup is dropped, and old backups have none', pl1.bad.every(x => x === null) && pl1.old === null, pl1);
  // the current week on screen
  await page.evaluate(() => { const B = window.__bigoh, S = B.S, d = new Date(), k = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'), t = k(d);
    const m = new Date(d); m.setDate(m.getDate() - (m.getDay() + 6) % 7);
    const other = (d.getDay() + 3) % 7; S.runPlan = B.buildPlan({ race: 'mile', sec: 420 }, [d.getDay(), other].sort(), k(m), 3, 1, true); B.UI.tab = 'run'; B.render(); });
  check("Today's run shows how to do it", await page.isVisible('#nextRun >> text=Today') && await page.isVisible('#nextRun >> text=Run 4 minutes, walk 1 minute'));
  await page.click('[data-act=runChecks]'); await page.click('[data-act=checksEdit]'); await page.fill('#rcTxt', '- First check\n\n- Second check'); await page.click('[data-act=checksSave]');
  check('Your own list of checks is saved', await page.isVisible('#sheet >> text=Second check') && (await page.$$('#sheet input[type=checkbox]')).length === 2);
  await page.click('#sheet [data-act=closeSheet]');
  await page.click('[data-act=planSore]'); await page.click('[data-act=soreSet][data-m=sore]');
  check('"Something hurts" takes today off', await page.isVisible('#planCard >> text=Rest. Something hurt.'));
  await page.evaluate(() => { window.__bigoh.S.runPlan.marks = {}; window.__bigoh.render(); });
  await page.click('#nextRun [data-act=runLog]'); await page.fill('#rnDist', '3'); await page.fill('#rnM', '33'); await page.click('[data-act=runSave]'); await page.click('#sheet [data-act=closeSheet]');
  check('Logging the run checks it off', await page.isVisible('#planCard >> text=Done: 3 miles in 33:00'));
  await page.click('[data-act=planAll]');
  check('The full plan lists 12 weeks and fits the screen', (await page.$$('#planTable tr')).length === 13 && await page.evaluate(() => { const c = document.querySelector('#planTable').parentElement; return c.scrollWidth <= c.clientWidth + 1; }));
  await page.click('#sheet [data-act=closeSheet]'); await page.click('#planCard [data-act=rgOpen]'); await page.fill('#rgM', '7'); await page.fill('#rgS', '30');
  check('The goal screen says how close you are, in steps', await page.isVisible('#rgCan >> text=5K without stopping') && await page.isVisible('#rgCan >> text=Mile under 7:30'));
  await page.click('[data-act=rgSave]');
  check('Changing only the time keeps your weeks', await page.evaluate(() => window.__bigoh.S.runPlan.goal.sec === 450 && window.__bigoh.S.runPlan.start <= new Date().toISOString().slice(0, 10)));
  await page.evaluate(() => { const B = window.__bigoh, p = B.S.runPlan, w = window.__bigoh.S.runPlan.weeks; p.weeks = w.slice(0, 1); const d = new Date(p.start + 'T12:00'); d.setDate(d.getDate() - 7); p.start = d.toISOString().slice(0, 10); for (const x of [0, 1, 2, 3, 4, 5, 6]) { const y = new Date(d); y.setDate(y.getDate() + x); B.S.runs[y.toISOString().slice(0, 10)] = [{ id: 'f' + x, type: 'Run', dist: 2, sec: 1300 }]; } B.render(); });
  check('Finishing the weeks offers the next 12', await page.isVisible('text=You finished your'));
  await page.click('[data-act=planNext]');
  check('The next 12 weeks are built as round 2', await page.evaluate(() => { const p = window.__bigoh.S.runPlan; return p.block === 2 && p.weeks.length === 12; }));
  await page.waitForTimeout(400); await page.reload(); await page.waitForSelector('text=Calories eaten');
  check('The plan is still there after closing the app', await page.evaluate(() => window.__bigoh.S.runPlan && window.__bigoh.S.runPlan.block === 2));

  // Check-in after weeks 4 and 8 of the running plan (made-up runs)
  const ci = await page.evaluate(() => {
    const B = window.__bigoh, S = B.S, o = {}, add = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const set = ({ hr = [138, 138], pace = [690, 660], skip = [], marks = {}, weeks = 4 } = {}) => {
      S.runs = {}; S.body = {}; S.settings.age = 40; S.settings.maxHr = ''; S.runPlan = B.buildPlan({ race: 'mile', sec: 420 }, [1, 3, 6], '2026-01-05', 3, 1, true); S.runPlan.marks = marks;
      S.runPlan.weeks.slice(0, weeks).forEach((w, i) => w.runs.forEach((r) => { const k = add('2026-01-05', i * 7 + (r.day + 6) % 7), h = i % 4 < 2 ? 0 : 1; if (!skip.includes(k)) S.runs[k] = [{ id: k, type: 'Run', dist: r.mi, sec: r.mi * pace[h], avgHr: hr[h] || null }]; }));
    };
    const sat = '2026-01-31';
    set(); o.before = B.checkInDue('2026-01-23'); o.due = B.checkInDue(sat); o.next = B.checkInDue('2026-02-04'); o.gone = B.checkInDue('2026-02-10');
    const R = B.reviewPlan(3, sat), sum = (w) => w.runs.reduce((s, r) => s + r.mi, 0), L = (w) => Math.max(...w.runs.map(r => r.mi));
    o.ready = R.ready; o.items = R.items; const W = S.runPlan.weeks, M = R.more;
    o.untouched = [0, 1, 2, 3, 7, 11].every(i => JSON.stringify(W[i]) === JSON.stringify(M[i])) && sum(M[4]) > sum(W[4]);
    o.kinds = W.every((w, i) => w.runs.every((r, j) => r.kind === M[i].runs[j].kind && (r.kind !== 'tempo' || r.mi === M[i].runs[j].mi)));
    o.ten = M.every((w, i) => i === 0 || L(w) <= Math.max(...M.slice(Math.max(0, i - 4), i).map(L)) * 1.1 + 0.001);
    o.tot = M.map(sum);
    const rv = (x) => { set(x); return B.reviewPlan(3, sat).ready; };
    o.same = rv({ pace: [680, 680] }); o.hurt = rv({ marks: { '2026-01-20': 'mild' } }); o.nohr = rv({ hr: [0, 0] }); o.hot = rv({ hr: [165, 160] }); o.few = rv({ skip: ['2026-01-07', '2026-01-14', '2026-01-21'] });
    set({ skip: ['2026-01-26', '2026-01-28', '2026-01-31'] }); o.missed = B.checkInDue('2026-02-04');
    set({ weeks: 8 }); S.runPlan.checks = { 3: { choice: 'stay' } }; o.w8 = B.checkInDue('2026-02-28'); o.r8 = B.reviewPlan(7, '2026-02-28').ready;
    // on screen: 4 finished weeks, ending last week
    const d = new Date(), m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7 - 28, 12), key = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
    set({ weeks: 0 }); S.runPlan.start = key(m);
    for (let i = 0; i < 4; i++) for (const r of S.runPlan.weeks[i].runs) { const x = new Date(m); x.setDate(x.getDate() + i * 7 + (r.day + 6) % 7); S.runs[key(x)] = [{ id: key(x), type: 'Run', dist: r.mi, sec: r.mi * (i < 2 ? 690 : 660), avgHr: 138 }]; }
    B.UI.tab = 'run'; B.render(); return o;
  });
  check('Check-in shows once week 4 is run, through the week after', ci.before === -1 && ci.due === 3 && ci.next === 3 && ci.gone === -1, ci);
  check('Faster at the same heart rate means ready for a bit more', ci.ready, ci.items);
  check('"A bit more" leaves past weeks, lighter weeks, harder runs and the test alone', ci.untouched && ci.kinds, ci.tot);
  check('"A bit more" keeps the 10% rule', ci.ten, ci.tot);
  check('No change offered for: no progress, pain, no heart rate, running too hard, or skipped runs', [ci.same, ci.hurt, ci.nohr, ci.hot, ci.few].every(x => x === false), ci);
  check('A missed week 4 waits for the repeat', ci.missed === -1, ci.missed);
  check('Week 8 gets its own check-in', ci.w8 === 7 && ci.r8 === true, [ci.w8, ci.r8]);
  const wksBefore = await page.evaluate(() => JSON.stringify(window.__bigoh.S.runPlan.weeks));
  await page.click('#checkIn');
  check('The check-in shows the change before you agree to it', await page.isVisible('#moreTable') && await page.evaluate((b) => JSON.stringify(window.__bigoh.S.runPlan.weeks) === b, wksBefore));
  await page.click('[data-act=checkMore]');
  check('Agreeing adds the miles and closes the check-in', !(await page.isVisible('#checkIn')) && await page.evaluate((b) => JSON.stringify(window.__bigoh.S.runPlan.weeks) !== b, wksBefore));
  await page.click('[data-act=planAll]'); await page.click('[data-act=checkUndo]');
  check('The extra miles can be taken back out', await page.evaluate((b) => JSON.stringify(window.__bigoh.S.runPlan.weeks) === b, wksBefore));
  await page.evaluate(() => { const B = window.__bigoh; B.S.runPlan.checks = {}; B.S.runPlan.marks[Object.keys(B.S.runs).sort().pop()] = 'mild'; B.render(); });
  await page.click('#checkIn');
  check('After pain the check-in says stay the course, with no extra on offer', await page.isVisible('#sheet >> text=Stay the course') && !(await page.isVisible('[data-act=checkMore]')));
  await page.click('[data-act=checkStay]');
  check('Staying changes nothing', !(await page.isVisible('#checkIn')) && await page.evaluate((b) => JSON.stringify(window.__bigoh.S.runPlan.weeks) === b, wksBefore));

  // See it in 3D
  // The app only keeps offline copies on https, so switch that on by hand here, like on the phone.
  await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });
  await page.reload();
  await page.waitForFunction(() => window.__bigoh && window.__bigoh.S && navigator.serviceWorker.controller);
  const files3d = await page.evaluate(async () => {
    const B = window.__bigoh, info = await (await fetch('three-d/moves.json')).json(), bad = [], gear = new Set();
    const ids = [...new Set(Object.values(B.MOVES_3D).map(x => x[0]))];
    for (const id of ids) {
      const r = await fetch(`three-d/clips/${id}-male.bin`);
      if (!r.ok || !info[id] || !info[id].muscles.length) { bad.push(id); continue; }
      const b = await r.arrayBuffer(), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 8, new DataView(b).getUint32(4, true) - 8)));
      gear.add('rigs/' + h.rig);
      for (const g of [h.prop, h.stationary, ...(h.pieces || []).map(p => p[0]), ...(h.rigid || [])]) if (g) gear.add('equipment/' + g);
    }
    for (const g of gear) for (const e of ['.json', '.bin']) if (!(await fetch('three-d/' + g + e, { method: 'HEAD' })).ok) bad.push(g + e);
    const trx = ['Wide Row', 'Underhand Row', 'Close-Grip Row', 'Switch-Grip Row', 'Single-Arm Row', 'High Row', 'Y-Fly', 'Chest Press', 'Bicep Curl', 'Triceps Extension', 'Squat', 'Max-Rep Row'];
    return { bad, n: ids.length, trx: trx.filter(t => !B.has3d('TRX ' + t)) };
  });
  check('3D: every matched exercise has all its 3D files', files3d.n > 100 && !files3d.bad.length, files3d);
  check('3D: all 12 TRX moves have a 3D view', !files3d.trx.length, files3d.trx);
  await page.evaluate(() => { const B = window.__bigoh; B.UI.slot = 1; B.S.workouts[B.UI.date] = { day: 0, name: '3D test', exercises: ['TRX Wide Row', 'Heavy Pants', 'Hammer Curls'].map(name => ({ name, sets: [{ w: '', r: '' }] })) }; B.UI.tab = 'workout'; B.render(); });
  check('3D: the button shows on matching exercises in a workout only', (await page.$$eval('[data-act=see3d]', b => b.map(x => x.dataset.n).join())) === 'TRX Wide Row,Hammer Curls');
  const ready3d = () => page.waitForSelector('#v3Ctl [data-act=v3Play]', { timeout: 30000 }).then(() => true, () => false);
  await page.click('#exCard0 [data-act=see3d]');
  check('3D: opens from a workout', await ready3d(), await page.textContent('#sheet'));
  check('3D: says how your grip differs from the 3D body', /palms down/.test(await page.textContent('#v3Note')));
  await page.click('[data-act=v3Play]');
  const colors = await page.evaluate(() => {
    const p = window.__bigoh.view3d.player; p.renderer.render(p.scene, p.camera);
    const c = document.createElement('canvas'); c.width = c.height = 60; const x = c.getContext('2d'); x.drawImage(p.canvas, 0, 0, 60, 60);
    const d = x.getImageData(0, 0, 60, 60).data, s = new Set(); for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) s.add(d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4); return s.size;
  });
  check('3D: the body is really drawn', colors > 10, colors);
  check('3D: Pause stops it and offers Play', await page.evaluate(() => !window.__bigoh.view3d.player.playing) && /Play/.test(await page.textContent('[data-act=v3Play]')));
  await page.click('[data-act=v3Slow]');
  check('3D: Slow it down works', await page.evaluate(() => window.__bigoh.view3d.player.speed === 0.4));
  await page.click('.v3Form.bad >> nth=0');
  check('3D: a common mistake can be shown', await page.evaluate(() => { const p = window.__bigoh.view3d.player; return p.wrong && !!p.mistake; }) && (await page.getAttribute('.v3Form.bad >> nth=0', 'aria-pressed')) === 'true');
  await page.click('.v3Form >> nth=0');
  check('3D: back to good form', await page.evaluate(() => !window.__bigoh.view3d.player.wrong));
  await page.click('#sheet [data-act=closeSheet]');
  check('3D: closing it shuts the 3D player down', await page.evaluate(() => window.__bigoh.view3d === null));
  await ctx.setOffline(true);
  await page.click('#exCard0 [data-act=see3d]');
  check('3D: a move you opened before works with no internet', await ready3d(), await page.textContent('#sheet'));
  await page.click('#sheet [data-act=closeSheet]');
  await ctx.setOffline(false);
  await page.evaluate(() => caches.delete('bigoh-3d-1'));
  await ctx.route('**/three-d/clips/**', r => r.abort());
  await page.click('#exCard2 [data-act=see3d]');
  check('3D: with no internet the first time, it says so and offers Try again', await page.waitForSelector('#v3Fail', { timeout: 30000 }).then(() => true, () => false));
  await ctx.unroute('**/three-d/clips/**');
  await page.click('#v3Fail [data-act=see3d]');
  check('3D: Try again works', await ready3d(), await page.textContent('#sheet'));
  await page.click('#sheet [data-act=closeSheet]');
  await page.click('#exCard0 [data-act=exInfo]');
  await page.click('#sheet [data-act=see3d]');
  await ready3d();
  await page.click('#sheet >> text=‹ Back');
  check('3D: opens from the how-to page, and Back returns there', await page.isVisible('#sheet >> text=How to do it') && await page.evaluate(() => window.__bigoh.view3d === null));
  await page.click('#sheet [data-act=closeSheet]');

  // Warm-ups and stretches
  const gd = await page.evaluate(() => { const B = window.__bigoh, W = (names) => ({ exercises: names.map(name => ({ name })) });
    const all = B.LIFT_SPLIT.concat(B.WORKOUT_TEMPLATES).map(d => W(d.exercises));
    return { legs: B.guideMoves('warm', W(B.LIFT_SPLIT[1].exercises)), legsS: B.guideMoves('stretch', W(B.LIFT_SPLIT[1].exercises)), chest: B.guideMoves('warm', W(B.LIFT_SPLIT[0].exercises)),
      blank: B.guideMoves('warm', W([])).length, sizes: all.map(w => [B.guideMoves('warm', w).length, B.guideMoves('stretch', w).length]), groups: all.map(w => B.workoutGroups(w)[0]),
      secs: all.flatMap(w => ['warm', 'stretch'].map(t => B.guideSteps(t, w).reduce((a, s) => a + s.sec, 0))) }; });
  check('Warm-up: leg day gets leg moves plus an arm move', gd.legs.join() === 'march,bridge,clam,side,chair,swings', gd.legs);
  check('Stretches: leg day gets thigh, hip, calf and forearm', gd.legsS.join() === 'ham,hip,fig4,calf,fore', gd.legsS);
  check('Warm-up: chest day gets chest and shoulder moves, not leg moves', gd.chest.includes('wall') && gd.chest.includes('circles') && !gd.chest.includes('clam'), gd.chest);
  check('Every built-in workout gets a warm-up and stretches of 2 to 6 minutes', gd.blank === 6 && gd.sizes.every(([a, b]) => a >= 5 && a <= 6 && b >= 3 && b <= 5) && gd.secs.every(s => s >= 120 && s <= 360) && gd.groups.every(Boolean), gd);
  await page.evaluate(() => { const B = window.__bigoh; B.UI.slot = 1; B.UI.guideOpen = {}; B.S.workouts[B.UI.date] = { day: null, name: 'Legs test', exercises: B.LIFT_SPLIT[1].exercises.map(name => ({ name, sets: [{ w: '', r: '' }, { w: '', r: '' }] })) }; B.UI.tab = 'workout'; B.render(); });
  const wkNow = (x) => page.evaluate((x) => { const B = window.__bigoh; return B.S.workouts[B.UI.date][x]; }, x);
  check('Warm-up card sits above the first exercise, stretches after the last', await page.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect().top; return y('#warmCard') < y('#exCard0') && y('#stretchCard') > y('#exCard6') && y('#stretchCard') < y('#howCard'); }));
  await page.click('#warmCard [data-act=guideTick][data-id=march]');
  check('Tapping a warm-up move ticks it off and saves it', (await wkNow('warm')).done.march === 1 && (await page.getAttribute('#warmCard [data-id=march]', 'aria-checked')) === 'true');
  await page.click('#warmCard [data-act=guideTick][data-id=march]');
  check('Tapping it again takes the tick off', !(await wkNow('warm')).done.march);
  await page.click('#warmCard [data-act=guideHow][data-id=clam]');
  check('"How?" explains the move', /Lie on your side/.test(await page.textContent('#sheet')));
  await page.click('#sheet [data-act=closeSheet]');
  const hiitBefore = await page.evaluate(() => JSON.stringify(window.__bigoh.S.hiit));
  await page.click('#warmCard [data-act=guideStart]');
  check('Warm-up timer opens on the first move and says how to do it', (await page.textContent('#hxMove')) === 'March in place' && /Lift your knees/.test(await page.textContent('#hxHow')));
  for (let i = 0; i < 3; i++) await page.click('[data-act=hiitSkip][data-d="1"]');
  check('Timer: a two-sided move shows which side, and that the other side is next', /Left side/.test(await page.textContent('#hiit')) && /Next: Right side/.test(await page.textContent('#hxNext')), await page.textContent('#hiit'));
  await page.click('[data-act=hiitStop]');
  await page.click('[data-act=hiitClose]').catch(() => {});
  check('Stopping early ticks only the moves that were finished', JSON.stringify(Object.keys((await wkNow('warm')).done).sort()) === '["bridge","march"]', await wkNow('warm'));
  await page.click('#warmCard [data-act=guideStart]');
  for (let i = 0; i < 12 && !(await page.isVisible('[data-act=hiitClose]')); i++) await page.click('[data-act=hiitSkip][data-d="1"]');
  await page.click('[data-act=hiitClose]');
  check('Finishing the timer marks the warm-up done and folds the card', /Warm-up done/.test(await page.textContent('#warmCard')) && !(await page.isVisible('#warmCard [data-act=guideStart]')));
  check('Warm-ups are not counted as interval sessions', (await page.evaluate(() => JSON.stringify(window.__bigoh.S.hiit))) === hiitBefore);
  await page.click('#stretchCard [data-act=guideStart]');
  await page.click('[data-act=hiitSkip][data-d="1"]');
  const fits = [];
  const vp = page.viewportSize();
  for (const [width, height] of [[320, 568], [375, 667], [390, 664]]) { await page.setViewportSize({ width, height }); fits.push(await page.evaluate(() => { const b = document.querySelector('[data-act=hiitStop]').getBoundingClientRect(), m = document.querySelector('.hx-mid'); return b.bottom <= innerHeight && m.scrollHeight <= m.clientHeight + 1; })); }
  await page.setViewportSize(vp);
  check('Stretch timer: instructions, clock and Stop button all fit on small iPhones too', fits.every(Boolean), fits);
  check('Stretch timer gives you time to get into place first', /GET INTO PLACE/.test(await page.textContent('#hiit')));
  await page.click('[data-act=hiitSkip][data-d="1"]');
  await page.click('[data-act=hiitSkip][data-d="1"]'); await page.click('[data-act=hiitSkip][data-d="1"]');
  await page.click('[data-act=hiitSkip][data-d="-1"]');
  check('Stretch timer: Back goes to the stretch before', /Left side/.test(await page.textContent('#hiit')) && /Back of thigh/.test(await page.textContent('#hxMove')), await page.textContent('#hiit'));
  await page.click('[data-act=hiitStop]'); await page.click('[data-act=hiitClose]').catch(() => {});
  await page.click('#stretchCard [data-act=guideSkip]');
  check('Skip today folds the stretches, and Show brings them back', /skipped/.test(await page.textContent('#stretchCard')));
  await page.click('#stretchCard [data-act=guideShow]');
  check('Stretches can be shown again after skipping', await page.isVisible('#stretchCard [data-act=guideStart]'));
  await page.evaluate(() => { const B = window.__bigoh; B.UI.date = '2026-12-01'; B.S.workouts['2026-12-01'] = { day: null, name: 'Old', exercises: [{ name: 'Hammer Curls', sets: [{ w: 20, r: 10 }] }] }; B.render(); });
  check('Old workouts are not given a warm-up card', !(await page.$('#warmCard')) && !(await page.$('#stretchCard')));

  // Meal ideas
  await page.evaluate(() => { const B = window.__bigoh, d = new Date(); B.UI.date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); delete B.S.workouts['2026-12-01'];
    B.S.foods[B.UI.date] = [{ id: 'mi1', name: 'Earlier food', meal: 'Breakfast', bases: [{ label: 'serving', per: { cal: 1200, protein: 100, carbs: 100, fat: 40, fiber: 10, sugar: 10, sodium: 900 } }], baseIdx: 0, amount: 1 }];
    Object.assign(B.S.settings.goals, { cal: 2500, protein: 210, carbs: 230, fat: 80, fiber: 35, sugar: 50, sodium: 2300 }); B.S.mealPicks = []; B.S.mealOwn = []; B.UI.tab = 'food'; B.render(); });
  await page.click('[data-act=mealOpen]');
  check('Meal ideas: the button waits until you tap 2 foods', await page.isDisabled('[data-act=mealShow]'));
  for (const id of ['chicken', 'eggs', 'brown', 'beans', 'broccoli']) await page.click(`[data-act=mealPick][data-id=${id}]`);
  await page.click('[data-act=mealShow]');
  await page.waitForSelector('.mealCard');
  await page.click('[data-act=mealFor][data-meal=Dinner]');
  await page.waitForFunction(() => document.querySelector('[data-act=mealAdd]') && /Dinner/.test(document.querySelector('[data-act=mealAdd]').textContent));
  const mi = await page.evaluate(() => { const B = window.__bigoh, M = B.UI.mi; return { left: M.res.T.left.cal, cals: M.res.meals.map(m => B.mealTotals(m.items).cal), ids: [...new Set(M.res.meals.flatMap(m => m.items.map(i => i.f.id)))].sort(), names: M.res.meals.map(m => m.name) }; });
  check('Meal ideas: 3 meals at a time, all within the calories left', (await page.$$('.mealCard')).length === 3 && mi.left === 1300 && mi.cals.every(c => c > 0 && c <= 1300), mi);
  check('Meal ideas: only uses the foods you tapped', mi.ids.join() === 'beans,broccoli,brown,chicken,eggs', mi.ids);
  check('Meal ideas: every built-in food has nutrition numbers', await page.evaluate(() => window.__bigoh.MEAL_FOODS.every(f => window.__bigoh.staplePer(f[4]))));
  const cardCal = () => page.$eval('.mealCard', c => +c.querySelector('b').textContent);
  await page.click('[data-act=mealEdit] >> nth=0');
  const c0 = await cardCal();
  await page.click('[data-act=mealStep][data-d="1"] >> nth=0');
  const c1 = await cardCal();
  check('Change amounts: adding 1 oz of chicken raises the calories by about 47', Math.abs(c1 - c0 - 47) <= 1, [c0, c1]);
  const first = await page.evaluate(() => { const B = window.__bigoh, m = B.UI.mi.res.meals[0]; return { n: m.items.length, t: B.mealTotals(m.items) }; });
  await page.click('[data-act=mealAdd] >> nth=0');
  const got = await page.evaluate(() => { const B = window.__bigoh, l = B.S.foods[B.UI.date].filter(e => e.meal === 'Dinner'); const t = B.dayTotals(B.UI.date); return { n: l.length, cal: t.cal - 1200, sodium: t.sodium - 900 }; });
  check('Add to Dinner logs each food with the same numbers shown', got.n === first.n && Math.abs(got.cal - first.t.cal) < 2 && Math.abs(got.sodium - first.t.sodium) < 2, { first, got });
  await page.click('[data-act=mealOpen]');
  check('Meal ideas: remembers the foods you tapped', (await page.getAttribute('[data-act=mealPick][data-id=chicken]', 'aria-pressed')) === 'true');
  await page.evaluate(() => { const B = window.__bigoh; B.S.favorites.push({ name: 'My turkey chili', brand: '', bases: [{ label: 'bowl', per: { cal: 380, protein: 32, carbs: 34, fat: 12, fiber: 9, sugar: 6, sodium: 700 } }], baseIdx: 0, amount: 1 }); });
  await page.click('[data-act=mealOwnList]');
  await page.click('#sheet [data-act=mealOwnTick]:has-text("My turkey chili")');
  await page.click('#sheet .primary[data-act=mealOpen]');
  await page.evaluate(() => { const B = window.__bigoh; B.S.mealPicks = ['broccoli']; });
  await page.click('[data-act=mealShow]'); await page.waitForSelector('.mealCard');
  check('Meal ideas: your own foods can be used too', /My turkey chili with broccoli/.test(await page.textContent('#sheet')), await page.textContent('#sheet'));
  await page.click('#sheet [data-act=mealOpen]'); await page.click('#sheet [data-act=closeSheet]');
  await page.evaluate(() => { const B = window.__bigoh; B.S.foods[B.UI.date][0].amount = 2; B.UI.mi = null; B.render(); });
  check('Meal ideas: hidden once the day’s calories are used up', !(await page.$('[data-act=mealOpen]')));

  check('No script errors', errors.length === 0, errors);
  await browser.close();
  const fails = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - fails} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
