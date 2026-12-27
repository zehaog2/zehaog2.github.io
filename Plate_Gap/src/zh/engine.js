/* 营养缺口的计算：吃了什么 + 是谁 -> 每种营养吃到多少、应该多少。
   No settings, no network. Works in the browser and in Node. */
var PlateGap = (function () {
  'use strict';

  // The only numbers chosen by hand. Everything else comes from data/.
  var RULES = {
    minFoods: 8,        // below this, too thin to show
    goodFoods: 12,      // the page suggests this many
    minKcal: 5,         // tea, coffee and the like do not count as a food
    low: 80,            // under 80% of the need reads as low
    lowFuel: 0.5,       // picks give < 50% of the energy need -> warn
    highFuel: 2,        // picks give > 200% -> warn
    satfatShare: 0.10,  // saturated fat limit, share of energy (adults)
    satfatChild: 0.08,  // ages 4 to 17
    alaShare: 0.006,    // alpha-linolenic acid need, share of energy
    bmrPerKg: 14.52,    // energy per kg of body weight, and the rest of that equation
    bmrBase: { male: 565.79, female: 409.91 }
  };

  function create(db) {
    var at = {}, food = {}, times = {};
    db.nutrients.forEach(function (n, i) { at[n.key] = i; });
    db.foods.forEach(function (f) { food[f.name] = f; });
    db.levels.forEach(function (l) { times[l.level] = l.times_per_week / 7; });
    var ENERGY = at.energy;
    var targets = db.nutrients.filter(function (n) { return n.kind === 'target'; });
    var limits = db.nutrients.filter(function (n) { return n.kind === 'limit'; });

    // 1. 应该吃多少
    function needs(p) {
      p = p || {};
      if (!(p.age >= 4 && p.age <= 120 && (p.sex === 'male' || p.sex === 'female')))
        return { personal: false, amount: db.label };
      var row = db.needs.filter(function (r) { return r.sex === p.sex && p.age >= r.age_from; }).pop();
      var out = {}, adult = p.age >= 18;
      db.nutrients.forEach(function (n) { out[n.key] = row[n.key]; });
      out.energy = row['energy_' + (p.activity || 'light')];
      if (adult && p.weight) {
        var base = RULES.bmrBase[p.sex];
        out.energy *= (RULES.bmrPerKg * p.weight + base) / (RULES.bmrPerKg * row.typical_weight_kg + base);
        out.protein *= p.weight / row.typical_weight_kg;
      }
      var extra = p.sex === 'female' && p.age >= 15 && p.age < 50 && db.extra[p.stage];
      if (extra) Object.keys(extra).forEach(function (k) { out[k] += extra[k]; });
      out.ala = out.energy * RULES.alaShare / 9;
      out.satfat = out.energy * (adult ? RULES.satfatShare : RULES.satfatChild) / 9;
      return { personal: true, amount: out };
    }

    // 2. 吃到多少。Picks give the mix of foods, scaled to the energy need.
    // Seasonings (salt, soy sauce) stay exactly as marked.
    function intake(picks, energy) {
      var list = Object.keys(picks).filter(function (n) { return food[n] && times[picks[n]]; })
        .map(function (n) { return { f: food[n], day: times[picks[n]] }; });
      function kcal(seasoning) {
        return list.reduce(function (s, r) { return s + (r.f.seasoning === seasoning ? r.day * r.f.v[ENERGY] : 0); }, 0);
      }
      var main = kcal(0), dash = kcal(1), scale = main > 0 ? (energy - dash) / main : 0;
      list.forEach(function (r) { if (!r.f.seasoning) r.day *= scale; });
      return {
        raw: main + dash, marked: list.length,
        count: list.filter(function (r) { return !r.f.seasoning && r.f.v[ENERGY] >= RULES.minKcal; }).length,
        of: function (key) {
          var parts = list.map(function (r) { return { name: r.f.name, amount: r.day * r.f.v[at[key]] }; })
            .sort(function (a, b) { return b.amount - a.amount; });
          return { total: parts.reduce(function (s, x) { return s + x.amount; }, 0),
            from: parts.filter(function (x) { return x.amount > 0; }).slice(0, 3).map(function (x) { return x.name; }) };
        }
      };
    }

    // 含量高的食物: most per serving, at most two from one tab. No sauces, snacks or drinks.
    function richest(key) {
      var seen = {}, i = at[key];
      return db.foods.filter(function (f) { return f.v[i] > 0 && f.tab < db.tabs.length - 2; })
        .sort(function (a, b) { return b.v[i] - a.v[i]; })
        .filter(function (f) { seen[f.tab] = (seen[f.tab] || 0) + 1; return seen[f.tab] <= 2; })
        .slice(0, 4).map(function (f) { return { name: f.name, serving: f.serving, amount: f.v[i] }; });
    }

    // Judge the rounded percentage, so the label never contradicts itself.
    function status(share) {
      var p = Math.round(share * 100);
      return p < RULES.low ? 'low' : p < 100 ? 'close' : 'enough';
    }

    function report(picks, person) {
      var need = needs(person), got = intake(picks, need.amount.energy);
      function line(n) {
        var g = got.of(n.key), t = need.amount[n.key], s = g.total / t;
        return { key: n.key, name: n.name, unit: n.unit, plain: n.plain, limit: n.kind === 'limit',
          got: g.total, need: t, share: s, from: g.from,
          status: n.kind === 'limit' ? (Math.round(s * 100) > 100 ? 'over' : 'under') : status(s) };
      }
      var fuel = got.raw / need.amount.energy, ready = got.count >= RULES.minFoods;
      return { ready: ready, count: got.count, marked: got.marked, need: need, fuel: fuel,
        rows: targets.map(line), limits: limits.map(line),
        warn: !ready ? null : fuel < RULES.lowFuel ? 'few' : fuel > RULES.highFuel ? 'many' : null };
    }

    return { report: report, needs: needs, intake: intake, richest: richest, food: food, rules: RULES };
  }
  return { create: create, RULES: RULES };
})();
if (typeof module === 'object') module.exports = PlateGap;
