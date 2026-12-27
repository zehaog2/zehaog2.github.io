/* 页面：画出食物和表格，把选择交给 engine.js 计算。 */
(function () {
  'use strict';
  var db = PLATE_DATA, app = PlateGap.create(db), R = app.rules;
  var $ = function (id) { return pane.querySelector('#' + id); }; // pane 是这个版本自己的那部分页面，见 page.html
  var state = { picks: {}, level: db.levels[0].level, tab: 0, find: '', open: null };
  var level = {}; db.levels.forEach(function (l) { level[l.level] = l; });

  function el(tag, props) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'class') n.className = props[k];
      else if (k in n && k !== 'role') n[k] = props[k];
      else n.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++)
      [].concat(arguments[i]).forEach(function (c) { if (c != null && c !== '') n.append(c); });
    return n;
  }
  function fill(node, kids) { node.replaceChildren.apply(node, kids.filter(Boolean)); }
  function num(x) { return Number(x.toFixed(x >= 10 ? 0 : x >= 1 ? 1 : 2)).toLocaleString('zh-CN'); }
  function pct(x) { return x > 3 ? '300%+' : Math.round(x * 100) + '%'; }

  // ---- 食物 ----
  db.levels.forEach(function (l, i) {
    $('levels').append(el('label', {}, el('input', { type: 'radio', name: 'level', value: l.level, checked: !i,
      onchange: function () { state.level = l.level; } }), el('span', {}, l.name)));
  });
  function tap(name) {
    if (state.picks[name] === state.level) delete state.picks[name];
    else state.picks[name] = state.level;
    drawFoods(name); drawLabel();
  }
  function chip(f, found) {
    var lv = state.picks[f.name], hint = found || f.hint;
    return el('button', { type: 'button', class: 'chip ' + (lv || ''), 'aria-pressed': String(!!lv), 'data-name': f.name,
      onclick: function () { tap(f.name); } },
    el('span', {}, f.name, hint ? el('small', {}, hint) : null), lv ? el('b', {}, level[lv].short) : null);
  }
  function search(q) {
    var first = [], rest = [];
    db.foods.forEach(function (f) {
      if (f.name.indexOf(q) >= 0) first.push(chip(f));
      else if (f.hint.indexOf(q) >= 0) rest.push(chip(f));
      else {
        var hit = f.also.filter(function (w) { return w.toLowerCase().indexOf(q) >= 0; })[0];
        if (hit) rest.push(chip(f, hit));
      }
    });
    return first.concat(rest);
  }
  function drawFoods(focus) {
    var q = state.find.trim().toLowerCase();
    fill($('tabs'), db.tabs.map(function (t, i) {
      var n = db.foods.filter(function (f) { return f.tab === i && state.picks[f.name]; }).length;
      return el('button', { type: 'button', role: 'tab', 'aria-selected': String(!q && i === state.tab), 'aria-controls': 'chips',
        tabIndex: i === state.tab ? 0 : -1, onclick: function () { go(i); }, onkeydown: arrows },
      t, n ? el('b', { 'aria-label': '已选' + n + '种' }, String(n)) : null);
    }));
    var show = q ? search(q) : db.foods.filter(function (f) { return f.tab === state.tab; }).map(function (f) { return chip(f); });
    fill($('chips'), show.length ? show : [el('p', { class: 'none' }, '没找到“' + state.find.trim() + '”。换个叫法，或者选一样差不多的。')]);
    if (focus) { var b = $('chips').querySelector('[data-name="' + focus + '"]'); if (b) b.focus({ preventScroll: true }); }
    $('clear').hidden = !Object.keys(state.picks).length;
    var next = db.tabs[state.tab + 1];
    $('next').textContent = '下一类：' + (next || '关于你');
    $('next').onclick = function () { if (next) go(state.tab + 1); else $('you').scrollIntoView(); };
  }
  function go(i) {
    state.tab = i; state.find = $('find').value = ''; drawFoods();
    if ($('tabs').getBoundingClientRect().top < 0) $('levels').scrollIntoView();
  }
  function arrows(e) {
    var d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); go((state.tab + d + db.tabs.length) % db.tabs.length);
    $('tabs').children[state.tab].focus();
  }
  $('find').oninput = function () { state.find = this.value; drawFoods(); };
  $('clear').onclick = function () { state.picks = {}; state.open = null; drawFoods(); drawLabel(); };

  // ---- 关于你 ----
  var form = $('form'), F = form.elements;
  function person() {
    var bad = [];
    function read(name, what) {
      var i = F[name], v = i.value === '' ? null : Number(i.value);
      if (i.validity.badInput || (v !== null && (v < +i.min || v > +i.max))) { bad.push(what + '请填 ' + i.min + ' 到 ' + i.max); return null; }
      return v;
    }
    var p = { age: read('age', '年龄'), sex: F.sex.value, weight: read('weight', '体重'), activity: F.activity.value, stage: F.stage.value };
    var one = !bad.length && (p.age !== null) !== !!p.sex;
    $('form-error').textContent = bad.length ? bad.join('；') + '。' : '';
    $('stage-row').hidden = !(p.sex === 'female' && p.age >= 15 && p.age < 50);
    p.missing = one ? (p.sex ? '再填年龄，就按你的需要算' : '再选性别，就按你的需要算') : '';
    return p;
  }
  form.onsubmit = function (e) { e.preventDefault(); };
  form.oninput = function () { drawLabel(); };

  // ---- 表格 ----
  function row(x, ready) {
    var open = state.open === x.key;
    var head = el('button', { type: 'button', 'aria-expanded': String(open), 'data-key': x.key, onclick: function () {
      state.open = open ? null : x.key; drawLabel();
      $('label').querySelector('[data-key="' + x.key + '"]').focus({ preventScroll: true });
    } },
    el('b', {}, x.name), el('span', {}, ready ? num(x.got) : '–'), el('span', {}, num(x.need), el('small', {}, x.unit)),
    el('b', {}, ready ? pct(x.share) : '–'),
    ready && x.status !== 'enough' ? el('span', { class: 'meter' }, el('i', { style: 'width:' + Math.min(100, x.share * 100) + '%' })) : null);
    var more = open ? el('div', { class: 'more' },
      el('p', {}, x.plain + '。'),
      ready && x.from.length ? el('p', {}, '你主要从这些吃到：', el('b', {}, x.from.join('；')), '。') : null,
      x.limit ? null : el('p', {}, '含量高的：'),
      x.limit ? null : el('ul', {}, app.richest(x.key).map(function (f) {
        return el('li', {}, el('span', {}, el('b', {}, f.name), ' ' + f.serving), el('b', {}, pct(f.amount / x.need)));
      }))) : null;
    return el('div', { class: 'row ' + x.status }, head, more);
  }
  function group(title, note, rows, ready) {
    return rows.length ? el('div', { class: 'group' }, el('h3', {}, title, el('span', {}, note)), rows.map(function (x) { return row(x, ready); })) : null;
  }
  function who(p, need) {
    if (!need.personal) return '每天，按一般成年人' + (p.missing ? '（' + p.missing + '）' : '');
    var stage = $('stage-row').hidden ? '' : { pregnant: '，怀孕', breastfeeding: '，哺乳' }[p.stage] || '';
    return '每天，按' + p.age + '岁' + (p.sex === 'male' ? '男' : '女') + (p.age < 18 ? '孩' : '性') + stage;
  }
  function drawLabel() {
    var p = person(), r = app.report(state.picks, p), short = R.minFoods - r.count, more = R.goodFoods - r.count;
    $('marked').textContent = !r.marked ? '先选' + R.goodFoods + '种左右，每周吃不到一次的不用选。' : '已选' + r.count + '种' + (more > 0 ? '，建议' + R.goodFoods + '种以上' : '');
    var note = !r.ready ? [el('b', {}, r.count ? '再选' + short + '种' : '选满' + R.minFoods + '种'), '就能看到结果。', r.marked > r.count ? '调料、茶和黑咖啡不算在内。' : '']
      : r.warn === 'few' ? [el('b', {}, '可能漏选了。'), '选的这些只够一天的' + Math.round(r.fuel * 20) * 5 + '%左右，想想还有什么：油、主食、饮料、零食。']
        : r.warn === 'many' ? [el('b', {}, '选得有点多。'), '加起来是一天需要的' + Math.round(r.fuel * 2) / 2 + '倍左右，把一些改成“有时吃”会更准。']
          : more > 0 ? [el('b', {}, '再选' + more + '种会更准。')] : null;
    function of(s) { return r.rows.filter(function (x) { return x.status === s; }).sort(function (a, b) { return a.share - b.share; }); }
    fill($('label'), [
      el('h2', { id: 'label-h' }, '营养成分表'), el('p', { class: 'for' }, who(p, r.need)),
      el('div', { class: 'cal' }, el('span', {}, '每天需要能量'), el('span', {}, (Math.round(r.need.amount.energy / 10) * 10).toLocaleString('zh-CN'), el('small', {}, '千卡'))),
      note ? el('p', { class: 'note' }, note) : null,
      el('div', { class: 'head', 'aria-hidden': 'true' }, ['项目', '吃到', '应该', '%'].map(function (t) { return el('span', {}, t); })),
      r.ready ? group('偏低', '不到80%', of('low'), true) : null,
      r.ready ? group('接近', '80%到99%', of('close'), true) : null,
      r.ready ? group('够了', '100%以上', of('enough'), true) : group('每天应该吃到', '', r.rows, false),
      group('别超过', state.picks['盐'] ? '' : '做菜放盐的话，记得点“盐”', r.limits, r.ready),
      el('p', { class: 'tiny' }, '点一项，看哪些食物含量高。')
    ]);
    var low = of('low').length;
    fill($('bar'), [el('span', {}, r.ready ? (low ? low + '项偏低' : '没有偏低的') : '已选' + r.count + '种，满' + R.minFoods + '种出结果'), el('b', {}, '看结果')]);
  }

  if ('IntersectionObserver' in window)
    new IntersectionObserver(function (e) { $('bar').hidden = e[0].isIntersecting || e[0].boundingClientRect.top < 0; }).observe($('label'));
  drawFoods(); drawLabel();
})();
