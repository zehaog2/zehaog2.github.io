/* Plate Gap engine: what you eat + who you are -> gaps -> foods that fill them.
   No settings and no network calls. Works in the browser and in Node. */
(function (root) {
  'use strict';

  // The only numbers chosen by hand. Everything else comes from data/.
  var RULES = {
    minFoods: 8,          // below this, results are too thin to show
    goodFoods: 12,        // the page suggests this many; below it, more false "low"
    minKcal: 5,           // under 5 kcal a serving (tea, coffee) does not count as a food
    low: 0.8,             // under 80% of target reads as "looks low"
    lowFuel: 0.5,         // picks give < 50% of energy need -> warn
    highFuel: 2,          // picks give > 200% of energy need -> warn
    coverage: 0.8,        // under 80% of calories with data -> flag
    suggestions: 5,
    perWeek: 5,           // how often a suggested food is eaten
    perWeekSeafood: 2,
    maxPerCategory: 2,
    maxSeafood: 1,
    satfatShare: 0.10,    // saturated fat limit, share of calories
    vegetarianIron: 1.8,  // iron need multiplier for vegetarians
    pregnancyWeek: 27,    // midpoint of 2nd and 3rd trimester
    pregnancyExtra: 200,  // kcal, normal pre-pregnancy weight
    breastfeedingExtra: 400 // kcal, first 6 months (540 - 140)
  };

  function create(db) {
    var keys = db.nutrients.map(function (n) { return n.key; });
    var at = {}; keys.forEach(function (k, i) { at[k] = i; });
    var nutrient = {}; db.nutrients.forEach(function (n) { nutrient[n.key] = n; });
    var food = {}; db.foods.forEach(function (f) { food[f.id] = f; });
    var perWeek = {}; db.frequency.forEach(function (f) { perWeek[f.id] = f.times_per_week; });
    var targets = db.nutrients.filter(function (n) { return n.kind === 'target'; })
      .map(function (n) { return n.key; });

    function per(f, key) { // amount in one serving, or null if USDA has none
      var v = f.per100[at[key]];
      return v === null ? null : v * f.grams / 100;
    }

    function inAge(row, age) { return age >= row.age_min && age <= row.age_max; }

    // ---- 1. What this person is supposed to get -------------------------
    function needs(p) {
      p = p || {};
      var known = p.age >= 4 && p.age <= 120 && (p.sex === 'male' || p.sex === 'female');
      if (!known) {
        var t = {};
        targets.forEach(function (k) { t[k] = db.daily[k]; });
        var adult = db.limits.filter(function (r) { return r.group === 'female_31_50'; })[0];
        return { personal: false, energy: db.daily.energy, targets: applyDiet(t, p),
          limits: { sodium: db.daily.sodium, satfat: db.daily.satfat }, upper: adult,
          assumed: [] };
      }
      var life = p.sex === 'female' && p.age >= 14 && p.age <= 50 ? (p.life || 'none') : 'none';
      function pick(rows) {
        return rows.filter(function (r) {
          return r.life_stage === life && (r.sex === 'any' || r.sex === p.sex) && inAge(r, p.age);
        })[0];
      }
      var need = pick(db.needs), upper = pick(db.limits);
      var body = db.bodies.filter(function (r) {
        return (r.sex === 'any' || r.sex === p.sex) && inAge(r, p.age);
      })[0];
      var assumed = [];
      var h = p.height || (assumed.push('height'), body.height_cm);
      var w = p.weight || (assumed.push('weight'), body.weight_kg);
      var act = p.activity || (assumed.push('activity'), 'low');
      var energy = energyNeed(p.sex, p.age, h, w, act, life);
      var out = {};
      targets.forEach(function (k) {
        out[k] = k === 'protein' ? need.protein_per_kg * w : need[k];
      });
      return { personal: true, energy: energy, targets: applyDiet(out, p),
        limits: { sodium: upper.sodium, satfat: energy * RULES.satfatShare / 9 },
        upper: upper, assumed: assumed, height: h, weight: w, activity: act };
    }

    function applyDiet(t, p) {
      if (p.vegetarian) t.iron = t.iron * RULES.vegetarianIron;
      return t;
    }

    function energyNeed(sex, age, h, w, act, life) {
      var group = life === 'pregnant' ? 'pregnant'
        : age >= 19 ? (sex === 'male' ? 'men' : 'women') : (sex === 'male' ? 'boys' : 'girls');
      var e = db.energy.filter(function (r) { return r.group === group && r.activity === act; })[0];
      var kcal = e.base + e.per_year * age + e.per_cm * h + e.per_kg * w;
      if (life === 'pregnant') kcal += 9.16 * RULES.pregnancyWeek + RULES.pregnancyExtra;
      else if (life === 'breastfeeding') kcal += RULES.breastfeedingExtra;
      else if (age < 9) kcal += 15;
      else if (age < 14) kcal += sex === 'male' ? 25 : 30;
      else if (age < 19) kcal += 20;
      return kcal;
    }

    // ---- 2. What this person is getting ---------------------------------
    // Picks give the mix of foods; the total is scaled to the energy need.
    // Seasonings (salt, soy sauce) stay as marked. The scale mostly makes up for
    // foods nobody marked, and those do not come with more soy sauce.
    function intake(picks, energy) {
      var rows = Object.keys(picks).filter(function (id) { return food[id] && perWeek[picks[id]]; })
        .map(function (id) { return { f: food[id], perDay: perWeek[picks[id]] / 7 }; });
      var kcal = function (list) { return list.reduce(function (s, r) { return s + r.perDay * per(r.f, 'energy'); }, 0); };
      var raw = kcal(rows), dash = kcal(rows.filter(function (r) { return r.f.seasoning; }));
      var scale = raw > dash ? (energy - dash) / (raw - dash) : 0;
      rows.forEach(function (r) { if (!r.f.seasoning) r.perDay *= scale; });
      var all = kcal(rows), total = {}, fixed = {}, cover = {}, from = {};
      keys.forEach(function (k) {
        var sum = 0, seen = 0, list = [];
        fixed[k] = 0;
        rows.forEach(function (r) {
          var v = per(r.f, k);
          if (v === null) return;
          seen += r.perDay * per(r.f, 'energy');
          sum += v * r.perDay;
          if (r.f.seasoning) fixed[k] += v * r.perDay;
          list.push({ id: r.f.id, name: r.f.name, amount: v * r.perDay });
        });
        total[k] = sum;
        cover[k] = all > 0 ? seen / all : 1;
        from[k] = list.sort(function (a, b) { return b.amount - a.amount; })
          .filter(function (x) { return x.amount > 0; }).slice(0, 3);
      });
      return { total: total, fixed: fixed, coverage: cover, sources: from, raw: raw, scale: scale,
        count: rows.filter(function (r) { return !r.f.seasoning && per(r.f, 'energy') >= RULES.minKcal; }).length, marked: rows.length };
    }

    // ---- 3. Which foods fill the most of the gap ------------------------
    function shortfall(total, need) {
      return targets.reduce(function (s, k) {
        return s + Math.max(0, 1 - total[k] / need.targets[k]);
      }, 0);
    }
    function excess(total, need) {
      return ['sodium', 'satfat'].reduce(function (s, k) {
        return s + Math.max(0, total[k] / need.limits[k] - 1);
      }, 0);
    }
    function weekly(f) { return f.category === 'seafood' ? RULES.perWeekSeafood : RULES.perWeek; }

    // Swap f in for the same calories of the current diet. Seasonings stay.
    function swap(total, f, energy, fixed) {
      var perDay = weekly(f) / 7, keep = 1 - per(f, 'energy') * perDay / (energy - fixed.energy), out = {};
      keys.forEach(function (k) { out[k] = fixed[k] + (total[k] - fixed[k]) * keep + (per(f, k) || 0) * perDay; });
      return out;
    }
    function tooMuch(before, after, need) {
      return keys.some(function (k) {
        var ul = need.upper[k];
        return k !== 'sodium' && typeof ul === 'number' && after[k] > ul && after[k] > before[k];
      });
    }
    function allowed(f, picks, opts) {
      if (!f.suggest) return false;
      var regular = Object.keys(picks).some(function (id) { // already a staple, or a close cousin is
        return food[id] && food[id].family === f.family && (picks[id] === 'most' || picks[id] === 'often');
      });
      if (regular) return false;
      if ((opts.skip || []).indexOf(f.id) >= 0) return false;
      return !(opts.avoid || []).some(function (t) { return f.tags.indexOf(t) >= 0; });
    }

    function suggest(picks, got, need, opts) {
      opts = opts || {};
      var total = got.total, now = total, chosen = [], perCat = {};
      var pool = db.foods.filter(function (f) { return allowed(f, picks, opts); });
      while (chosen.length < RULES.suggestions) {
        var base = shortfall(now, need) + excess(now, need), best = null;
        pool.forEach(function (f) {
          var most = f.category === 'seafood' ? RULES.maxSeafood : RULES.maxPerCategory;
          if ((perCat[f.category] || 0) >= most) return;
          if (chosen.some(function (c) { return c.food.family === f.family; })) return;
          var next = swap(now, f, need.energy, got.fixed);
          if (tooMuch(now, next, need)) return;
          var gain = base - shortfall(next, need) - excess(next, need);
          if (gain > 0.02 && (!best || gain > best.gain)) best = { food: f, gain: gain, next: next };
        });
        if (!best) break;
        var before = now;
        best.fills = targets.map(function (k) {
          var t = need.targets[k];
          return { key: k, name: nutrient[k].name,
            add: Math.min(1, best.next[k] / t) - Math.min(1, before[k] / t) };
        }).filter(function (x) { return x.add >= 0.03; })
          .sort(function (a, b) { return b.add - a.add; }).slice(0, 3);
        best.perWeek = weekly(best.food);
        best.already = picks[best.food.id] || null;
        perCat[best.food.category] = (perCat[best.food.category] || 0) + 1;
        chosen.push(best);
        now = best.next;
      }
      return { foods: chosen, total: now, filled: shortfall(total, need) > 0
        ? 1 - shortfall(now, need) / shortfall(total, need) : 0 };
    }

    // Judge the rounded percentage, so the label never contradicts itself.
    function status(share) {
      var p = Math.round(share * 100);
      return p < RULES.low * 100 ? 'low' : p < 100 ? 'close' : 'enough';
    }

    // Best everyday foods for one nutrient, by amount in a serving.
    function richest(key, opts) {
      opts = opts || {};
      return db.foods.filter(function (f) { return allowed(f, {}, opts) && per(f, key); })
        .sort(function (a, b) { return per(b, key) - per(a, key); }).slice(0, 3)
        .map(function (f) { return { id: f.id, name: f.name, serving: f.serving, amount: per(f, key) }; });
    }

    // ---- All three together ---------------------------------------------
    function report(picks, person, opts) {
      var need = needs(person), got = intake(picks || {}, need.energy);
      opts = opts || {};
      var avoid = (opts.avoid || []).slice();
      if (person && person.vegetarian) avoid.push('meat', 'seafood');
      var ready = got.count >= RULES.minFoods;
      var plan = ready ? suggest(picks, got, need, { avoid: avoid, skip: opts.skip })
        : { foods: [], total: got.total, filled: 0 };
      var rows = targets.map(function (k) {
        var t = need.targets[k];
        return { key: k, name: nutrient[k].name, unit: nutrient[k].unit, plain: nutrient[k].plain,
          got: got.total[k], target: t, share: got.total[k] / t, after: plan.total[k] / t,
          partial: got.coverage[k] < RULES.coverage, sources: got.sources[k],
          status: status(got.total[k] / t) };
      }).sort(function (a, b) { return a.share - b.share; });
      var limits = ['sodium', 'satfat'].map(function (k) {
        return { key: k, name: nutrient[k].name, unit: nutrient[k].unit, got: got.total[k],
          target: need.limits[k], share: got.total[k] / need.limits[k],
          after: plan.total[k] / need.limits[k], sources: got.sources[k],
          status: got.total[k] > need.limits[k] ? 'over' : 'under' };
      });
      var fuel = got.raw / need.energy;
      return { ready: ready, count: got.count, marked: got.marked, need: need, rows: rows, limits: limits, plan: plan,
        raw: got.raw, fuel: fuel,
        warn: !ready ? null : fuel < RULES.lowFuel ? 'few' : fuel > RULES.highFuel ? 'many' : null };
    }

    return { report: report, needs: needs, intake: intake, suggest: suggest, richest: richest, per: per,
      food: food, nutrient: nutrient, targets: targets, rules: RULES };
  }

  var api = { create: create, RULES: RULES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlateGap = api;
})(this);
