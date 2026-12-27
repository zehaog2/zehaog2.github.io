/* Plate Gap page: draws the inputs, asks the engine for a report, draws the label. */
(function () {
  'use strict';
  var db = PLATE_DATA, app = PlateGap.create(db), R = app.rules;
  var $ = function (id) { return pane.querySelector('#' + id); }; // pane: this version's part of the page, from page.html
  var state = { picks: {}, level: 'most', cat: db.categories[0].id, find: '', avoid: [], skip: [], open: null };
  var LEVELS = db.frequency.map(function (f) { return f.id; });
  var AVOID = [['meat', 'Meat'], ['pork', 'Pork'], ['seafood', 'Seafood'], ['dairy', 'Dairy'],
    ['egg', 'Eggs'], ['nuts', 'Nuts'], ['soy', 'Soy'], ['sesame', 'Sesame'], ['gluten', 'Gluten']];

  function el(tag, props) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'class') n.className = props[k];
      else if (k in n && k !== 'role') n[k] = props[k];
      else n.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      [].concat(arguments[i]).forEach(function (c) { if (c != null && c !== '') n.append(c); });
    }
    return n;
  }
  function fill(node) { node.replaceChildren.apply(node, [].slice.call(arguments, 1).filter(Boolean)); }
  function num(x) {
    var d = x >= 100 ? 0 : x >= 10 ? 0 : x >= 1 ? 1 : 2;
    return Number(x.toFixed(d)).toLocaleString('en-US');
  }
  function amount(x, unit) { return num(x) + ' ' + unit; }
  function pct(x) { return x > 3 ? '300%+' : Math.round(x * 100) + '%'; }
  function round(x, to) { return (Math.round(x / to) * to).toLocaleString('en-US'); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function levelName(id) { return db.frequency[LEVELS.indexOf(id)].name; }

  // ---- 1. Foods ----------------------------------------------------------
  db.frequency.forEach(function (f, i) {
    $('levels').append(el('label', {}, el('input', { type: 'radio', name: 'level', value: f.id, checked: i === 0,
      onchange: function () { state.level = f.id; } }), el('b', {}, f.name)));
  });

  function ticks(level) {
    var on = LEVELS.length - LEVELS.indexOf(level);
    return el('span', { class: 'ticks', 'aria-hidden': 'true' },
      LEVELS.map(function (l, i) { return el('i', { class: i < on ? 'on' : '' }); }));
  }
  function tap(id) {
    if (state.picks[id] === state.level) delete state.picks[id];
    else state.picks[id] = state.level;
    drawFoods(id); drawResults();
  }
  function chip(f, kind) { // kind: the merged food's member that a search matched
    var lv = state.picks[f.id], hint = kind || f.hint;
    return el('button', { type: 'button', class: 'chip ' + (lv || ''), 'aria-pressed': String(!!lv), 'data-id': f.id,
      'aria-label': f.name + (hint ? ' (' + hint + ')' : '') + (lv ? ', ' + levelName(lv).toLowerCase() : ''), title: f.serving,
      onclick: function () { tap(f.id); } }, el('span', {}, f.name, hint ? el('small', {}, hint) : null), lv ? ticks(lv) : null);
  }
  function search(q) { // every word must match a food or one kind of it; if nothing does, try without endings
    var words = q.split(/\s+/), hit = function (w) {
      var has = function (n) { n = n.toLowerCase(); return w.every(function (x) { return n.indexOf(x) >= 0; }); };
      return db.foods.map(function (f) {
        if (has(f.name + ' ' + (f.hint || ''))) return chip(f);
        var kind = Object.values(f.kinds || {}).filter(has)[0];
        return kind ? chip(f, kind) : null;
      }).filter(Boolean);
    };
    var found = hit(words);
    return found.length ? found : hit(words.map(function (w) { return w.length > 3 ? w.replace(/(ies|es|y|s)$/, '') : w; }));
  }
  function drawFoods(focus) {
    var q = state.find.trim().toLowerCase(), i = 0;
    fill.apply(null, [$('tabs')].concat(db.categories.map(function (c) {
      var n = db.foods.filter(function (f) { return f.category === c.id && state.picks[f.id]; }).length;
      var sel = !q && c.id === state.cat;
      return el('button', { type: 'button', role: 'tab', id: 'tab-' + c.id, 'aria-selected': String(sel), 'aria-controls': 'chips',
        tabIndex: c.id === state.cat ? 0 : -1, onclick: function () { go(c.id); }, onkeydown: arrows },
      c.name, n ? el('b', { 'aria-label': n + ' marked' }, String(n)) : null);
    })));
    var show = q ? search(q) : db.foods.filter(function (f) { return f.category === state.cat; }).map(function (f) { return chip(f); });
    fill.apply(null, [$('chips')].concat(show.length ? show
      : [el('p', { class: 'none' }, 'No match for "' + state.find.trim() + '". Try a similar food. For a mixed dish, such as sushi or a sandwich, mark its main parts.')]));
    $('chips').setAttribute('aria-labelledby', 'tab-' + state.cat);
    $('tip').textContent = (db.categories.filter(function (c) { // a search can show foods from several tabs
      return c.tip && show.some(function (n) { return app.food[n.dataset.id].category === c.id; });
    })[0] || {}).tip || '';
    if (focus) { var b = $('chips').querySelector('[data-id="' + focus + '"]'); if (b) b.focus({ preventScroll: true }); }
    $('clear').hidden = !Object.keys(state.picks).length;
    i = db.categories.findIndex(function (c) { return c.id === state.cat; });
    var nx = db.categories[i + 1];
    $('next').textContent = nx ? 'Next: ' + nx.name : 'Next: about you';
    $('next').onclick = function () { if (nx) go(nx.id); else $('you').scrollIntoView(); };
  }
  function go(cat) {
    state.cat = cat; state.find = ''; $('find').value = ''; drawFoods();
    var t = $('tab-' + cat), row = $('tabs'); // on phones the tabs are one row to swipe; keep the open one in the middle
    row.scrollLeft = t.offsetLeft - row.offsetLeft - (row.clientWidth - t.offsetWidth) / 2;
    if (row.getBoundingClientRect().top < 0) $('levels').scrollIntoView(); // Next sits below a long list; go back to its top
  }
  function arrows(e) {
    var d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault();
    var i = db.categories.findIndex(function (c) { return c.id === state.cat; }), n = db.categories.length;
    go(db.categories[(i + d + n) % n].id); $('tab-' + state.cat).focus();
  }
  $('find').oninput = function () { state.find = this.value; drawFoods(); };
  $('clear').onclick = function () { state.picks = {}; state.skip = []; state.open = null; drawFoods(); drawResults(); };

  // ---- 2. Person ---------------------------------------------------------
  var form = $('form'), F = form.elements;
  db.activity.forEach(function (a) { F.activity.append(el('option', { value: a.id }, a.name + ' (' + a.note + ')')); });

  function ranged(name, bad, label) {
    var i = F[name], v = i.value === '' ? null : Number(i.value);
    if (i.validity.badInput || (v !== null && (v < Number(i.min) || v > Number(i.max)))) { bad.push(label + ' should be ' + i.min + ' to ' + i.max); return null; }
    return v;
  }
  function person() {
    var bad = [], us = F.units.value === 'us', p = { age: ranged('age', bad, 'Age'), sex: F.sex.value || null,
      activity: F.activity.value || null, life: F.life.value, vegetarian: F.vegetarian.checked };
    if (us) {
      var ft = ranged('ft', bad, 'Feet'), inch = ranged('inch', bad, 'Inches'), lb = ranged('lb', bad, 'Weight');
      p.height = ft ? (ft * 12 + (inch || 0)) * 2.54 : null; p.weight = lb ? lb * 0.45359237 : null;
    } else { p.height = ranged('cm', bad, 'Height'); p.weight = ranged('kg', bad, 'Weight'); }
    $('form-error').textContent = bad.length ? bad.join('. ') + '.' : '';
    return p;
  }
  function setUnits(u) {
    form.querySelectorAll('.us').forEach(function (n) { n.hidden = u !== 'us'; });
    form.querySelectorAll('.metric').forEach(function (n) { n.hidden = u !== 'metric'; });
  }
  function convert(u) { // carry typed values across when units change
    var v = function (n) { return F[n].value === '' ? null : Number(F[n].value); };
    if (u === 'metric') {
      if (v('ft')) F.cm.value = Math.round((v('ft') * 12 + (v('inch') || 0)) * 2.54);
      if (v('lb')) F.kg.value = Math.round(v('lb') * 0.45359237);
    } else {
      if (v('cm')) { var t = Math.round(v('cm') / 2.54); F.ft.value = Math.floor(t / 12); F.inch.value = t % 12; }
      if (v('kg')) F.lb.value = Math.round(v('kg') / 0.45359237);
    }
    setUnits(u);
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); });
  form.addEventListener('input', function (e) {
    if (e.target.name === 'units') convert(e.target.value);
    drawResults();
  });

  // ---- The label ---------------------------------------------------------
  function who(p, need) {
    if (!need.personal) return 'Per day, for a general adult';
    var w = p.age < 18 ? (p.sex === 'male' ? 'boy' : 'girl') : (p.sex === 'male' ? 'man' : 'woman');
    var l = !F.life || $('life-row').hidden || p.life === 'none' ? '' : p.life + ' ';
    return 'Per day, for a ' + l + w + ', age ' + p.age;
  }
  function row(x, ready, opts) {
    var limit = x.status === 'over' || x.status === 'under', open = state.open === x.key;
    var now = Math.min(1, x.share), later = Math.min(1, x.after);
    var better = ready && !limit && Math.round(later * 100) > Math.round(now * 100);
    var bar = ready && x.status !== 'enough' && el('span', { class: 'meter' },
      better ? el('i', { class: 'add', style: 'width:' + later * 100 + '%' }) : null, el('i', { style: 'width:' + now * 100 + '%' }));
    var head = el('button', { type: 'button', 'aria-expanded': String(open), 'data-key': x.key,
      onclick: function () { state.open = open ? null : x.key; drawResults(); var b = $('label').querySelector('[data-key="' + x.key + '"]'); if (b) b.focus({ preventScroll: true }); } },
    el('span', { class: 'n' }, el('b', {}, x.name), el('span', {}, (ready ? num(x.got) + ' of ' : limit ? 'under ' : '') + amount(x.target, x.unit) + (x.partial && ready ? ' †' : ''))),
    el('span', { class: 'p' }, ready ? pct(x.share) : '–', better && x.status !== 'enough' ? el('em', {}, ' → ' + pct(x.after)) : null), bar || null);
    var more = null;
    if (open) {
      more = el('div', { class: 'more' });
      if (x.plain) more.append(el('p', {}, 'Used for ' + x.plain + '.'));
      if (ready && x.sources.length) more.append(el('p', {}, 'You get it mostly from ', el('b', {}, list(x.sources.map(function (s) { return s.name.toLowerCase(); }))), '.'));
      if (!limit) more.append(el('p', {}, 'Rich in it: ', el('b', {}, app.richest(x.key, opts).map(function (f) {
        return f.name.toLowerCase() + ' (' + pct(f.amount / x.target) + ' per ' + f.serving.replace(/^1 /, '') + ')'; }).join(', ')), '.'));
    }
    return el('div', { class: 'row ' + x.status }, head, more);
  }
  function group(title, sub, rows) { return rows.length ? el('div', { class: 'group' }, el('h3', {}, title, el('span', {}, sub)), rows) : null; }

  function assumed(a) {
    var body = a.filter(function (x) { return x !== 'activity'; });
    return [body.length ? 'Using a typical ' + list(body) + ' for your age and sex.' : '',
      a.length > body.length ? 'Assuming you are lightly active.' : ''].join(' ').trim();
  }

  function drawResults() {
    var p = person(), female = p.sex === 'female' && p.age >= 14 && p.age <= 50;
    $('life-row').hidden = !female;
    var opts = { avoid: state.avoid.slice(), skip: state.skip };
    var r = app.report(state.picks, p, opts), need = r.need;
    if (p.vegetarian) opts.avoid.push('meat', 'seafood');
    var waiting = R.minFoods - r.count, more = R.goodFoods - r.count;
    $('marked').textContent = !r.marked ? 'Aim for ' + R.goodFoods + ' foods. Skip any you eat less than once a week.'
      : more <= 0 ? r.count + ' foods marked'
        : r.count + ' of ' + R.goodFoods + ' foods marked.' + (r.ready ? '' : ' Results start at ' + R.minFoods + '.');

    $('you-hint').textContent = !need.personal ? 'Skip this and the label uses general adult values for 2,000 calories. Age and sex are enough to make it yours.'
      : assumed(need.assumed) || 'The label now uses your own needs.';

    var of = function (s) { return r.rows.filter(function (x) { return x.status === s; }).map(function (x) { return row(x, true, opts); }); };
    var note = !r.ready ? el('p', { class: 'note' }, r.marked ? [el('b', {}, 'Mark ' + waiting + ' more ' + (waiting === 1 ? 'food' : 'foods')), ' to fill this in.', r.marked > r.count ? ' Seasonings, coffee and tea have almost no calories, so they do not count here.' : '']
      : [el('b', {}, 'Mark at least ' + R.minFoods + ' foods'), ' to fill this in, or ' + R.goodFoods + ' for a steadier result. For now it shows what you are supposed to get.'])
      : r.warn === 'few' ? el('p', { class: 'note' }, el('b', {}, 'Something may be missing. '), 'These foods cover about ' + round(r.fuel * 100, 5) + '% of the calories you need. They were scaled up to a full day, so treat this as a first look and add whatever else you eat, including oil, drinks and snacks.')
        : r.warn === 'many' ? el('p', { class: 'note' }, el('b', {}, 'That is a lot of food. '), 'These add up to about ' + round(r.fuel, 0.5) + ' times the calories you need, so they were scaled down. Move some foods to a lower level.')
          : more > 0 ? el('p', { class: 'note' }, el('b', {}, 'Mark ' + more + ' more if you can. '), 'With under ' + R.goodFoods + ' foods, some nutrients look low only because a food is missing.') : null;
    var anyPartial = r.ready && r.rows.some(function (x) { return x.partial; });

    fill($('label'),
      el('h2', { id: 'label-h' }, 'Nutrition Gap'), el('p', { class: 'for' }, who(p, need)),
      el('div', { class: 'cal' }, el('span', {}, 'Calories', el('small', {}, r.ready ? 'What you need. Your foods are scaled to match.' : 'What you need in a day')), el('span', {}, round(need.energy, 10))),
      note,
      r.ready && r.plan.foods.length ? el('div', { class: 'key', 'aria-hidden': 'true' }, el('span', {}, el('i'), 'You get now'), el('span', { class: 'add' }, el('i'), 'With the foods in step 3')) : null,
      r.ready ? group('Looks low', 'under 80%', of('low')) : null,
      r.ready ? group('Close', '80 to 99%', of('close')) : null,
      r.ready ? group('Enough', '100% or more', of('enough')) : group('Supposed to get', 'per day', app.targets.map(function (k) {
        return row(r.rows.filter(function (x) { return x.key === k; })[0], false, opts); })),
      group('Keep under', state.picks.salt ? 'includes the salt you add' : 'mark Salt if you add it', r.limits.map(function (x) { return row(x, r.ready, opts); })),
      el('div', { class: 'tiny' }, el('p', {}, 'Tap a nutrient to see which foods have it.'),
        anyPartial ? el('p', {}, '† USDA has no value for some of your foods, so the real number may be higher.') : null));

    drawPlan(r);
    var low = r.rows.filter(function (x) { return x.status === 'low'; }).length;
    fill($('bar'), el('span', {}, r.ready ? (low ? low + (low === 1 ? ' nutrient looks low' : ' nutrients look low') : 'Nothing looks low') + (more > 0 ? ' so far' : '') : r.count + ' of ' + R.goodFoods + ' foods marked'), el('b', {}, 'See label'));
  }

  // ---- 3. Suggestions ----------------------------------------------------
  function drawPlan(r) {
    var box = $('plan'), left = r.rows.filter(function (x) { return Math.round(x.after * 100) < R.low * 100; });
    if (!r.ready) { fill(box, el('p', { class: 'quiet' }, 'Suggestions appear once ' + R.minFoods + ' foods are marked.')); return; }
    if (!r.plan.foods.length) { fill(box, el('p', {}, left.length ? 'Nothing left on the list would help much. Untick something below.' : 'No real gaps to fill. Keep eating what you eat.')); return; }
    var n = r.plan.foods.length;
    fill(box,
      el('p', {}, (n === 1 ? 'This food closes' : 'Together these close') + ' about ' + Math.round(r.plan.filled * 100) + '% of your gap. Each one replaces the same calories from what you eat now. Green numbers are shares of your daily need.'),
      el('ol', { class: 'foods' }, r.plan.foods.map(function (s, i) {
        return el('li', {}, el('span', { class: 'i', 'aria-hidden': 'true' }, String(i + 1)),
          el('div', {}, el('strong', {}, s.food.name), s.food.hint ? el('span', { class: 'kinds' }, s.food.hint) : null,
            el('div', { class: 's' }, s.food.serving + ', ' + (s.perWeek === 2 ? 'twice' : s.perWeek + ' times') + ' a week' + (s.already ? '. You already eat this ' + levelName(s.already).toLowerCase() : '')),
            el('div', { class: 'adds' }, s.fills.map(function (f) { return el('span', {}, f.name + ' +' + Math.round(f.add * 100) + '%'); }))),
          el('button', { type: 'button', class: 'plain', 'aria-label': 'Not for me: ' + s.food.name, onclick: function () { state.skip.push(s.food.id); drawResults(); } }, 'Not for me'));
      })),
      left.length ? el('p', { class: 'quiet' }, 'Still low after these: ' + left.map(function (x) { return x.name + ' ' + pct(x.after); }).join(', ') + '.') : null,
      state.skip.length ? el('button', { type: 'button', class: 'plain', onclick: function () { state.skip = []; drawResults(); } }, 'Bring back ' + state.skip.length + ' hidden') : null);
  }
  AVOID.forEach(function (a) {
    $('avoid').append(el('label', {}, el('input', { type: 'checkbox', value: a[0], onchange: function () {
      state.avoid = [].slice.call($('avoid').querySelectorAll(':checked')).map(function (c) { return c.value; }); drawResults(); } }), a[1]));
  });

  // ---- Notes -------------------------------------------------------------
  function link(href, text) { return el('a', { href: href, target: '_blank', rel: 'noopener' }, text); }
  [
    ['The numbers are a rough read. Quizzes like this are good at showing which nutrients look low, not exact amounts (', link('https://www.nature.com/articles/s41430-026-01834-y', 'European Journal of Clinical Nutrition'), ').'],
    ['Food values come from ', link('https://fdc.nal.usda.gov/', 'USDA FoodData Central'), ' (SR Legacy, 2018), using the usual cooked form and one standard serving, such as 1 cup of cooked rice or 3 oz of meat. Similar foods are one choice, worth the average of one serving of each kind: Beef is the average of ground beef, steak and chuck roast. Mark how often you eat any of them. Golden Curry comes from ', link('https://fdc.nal.usda.gov/food-details/2540750/nutrients', 'its label'), ' and matcha from ', link('https://fooddb.mext.go.jp/details/details.pl?ITEM_NO=16_16035_7', 'Japan\'s food table'), '. Mixed greens are our own estimate of a half spinach, half spring mix blend.'],
    ['Breakfast cereal, pancakes, waffles, almond milk and oat milk come from the ', link('https://www.ars.usda.gov/northeast-area/beltsville-md-bhnrc/beltsville-human-nutrition-research-center/food-surveys-research-group/docs/fndds-download-databases/', 'newer USDA survey table'), ', because makers add vitamins and change how much. Cereal is the average of oat rings, frosted corn flakes and raisin bran. Brands differ a lot, so check the box.'],
    ['Dumplings and buns already include the wrapper and filling, so do not mark the flour or pork again. Dumplings are the average of pork, shrimp, vegetable and soup dumplings. Buns are the average of pork, BBQ pork, vegetable, red bean and custard buns. Pork dumplings are a USDA entry. The other fillings and the buns are our own recipes, set to match ', link('https://www.cfs.gov.hk/english/nutrient/searchmenu.php', 'Hong Kong lab tests'), ', Japan\'s food table or a US label. Those do not cover most vitamins, so treat the vitamins as a guess.'],
    ['Needs come from ', link('https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables.html', 'Health Canada\'s Dietary Reference Intake tables'), ', which the US shares. Skip your details and it uses ', link('https://www.fda.gov/food/nutrition-facts-label/daily-value-nutrition-and-supplement-facts-labels', 'FDA Daily Values'), '. Calorie needs use the ', link('https://www.ncbi.nlm.nih.gov/books/NBK591021/', '2023 National Academies equations'), '.'],
    ['Our own choices, with no source behind them: ' + db.frequency.map(function (f) { return f.name.toLowerCase() + ' = ' + f.note; }).join('; ') + '; and "looks low" means under 80% of the target.'],
    ['Suggestions are picked one at a time: whichever food closes the most of the remaining gap wins, minus a penalty if it pushes sodium or saturated fat over the limit. Anything that would push a nutrient past its safe upper limit is skipped.'],
    ['It cannot see supplements or vitamin D from the sun, and it counts salt you add only if you mark Salt. Salt, soy sauce, other sauces and vinegar count exactly as often as you mark them. Everything else is scaled to match the calories you need. Iodine and biotin are missing because this USDA table does not cover them.'],
    ['White rice, bread and pasta are the enriched kind sold in the US. Elsewhere, or if yours is organic and the label does not say enriched, iron and B vitamins may be lower. The dumpling and bun recipes use flour that is not enriched, because the lab-tested ones have little iron.'],
    ['Organic produce uses the same numbers. A ', link('https://pmc.ncbi.nlm.nih.gov/articles/PMC10987935/', '2024 review of 147 studies'), ' found no general nutrient advantage for organic food.']
  ].forEach(function (n) { $('notes').append(el('li', {}, n)); });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { $('bar').hidden = e[0].isIntersecting || e[0].boundingClientRect.top < 0; }).observe($('label'));
  }
  setUnits('us'); drawFoods(); drawResults();
})();
