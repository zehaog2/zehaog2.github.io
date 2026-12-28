/* Counts visits and nothing else: no cookies, no ids, nothing people enter. Totals: https://zehaog2.goatcounter.com
   A visit counts at the first touch, key press or mouse move, so pages opened by a bot that only loads them are left out. The counter also drops known bots,
   and the same person coming back to a page within 8 hours counts once.
   Never counted: automated browsers, copies on other addresses, and a browser that opened https://zehaog2.github.io/#skip-my-visits (#count-my-visits undoes it).
   Plate Gap is on its own address, https://plategap.github.io, with its own counter. */
var countVisit = (function () {
  'use strict';
  var COUNTER = 'https://zehaog2.goatcounter.com/count', KEY = 'skip-my-visits';
  var SIGNS = ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'wheel', 'click'], seen = {}, waiting = [], person = false;

  function skip() {
    if (location.hostname !== 'zehaog2.github.io' || navigator.webdriver || window.top !== window) return true;
    try { return localStorage.getItem(KEY) === 'yes'; } catch (e) { return false; }
  }
  function send(v) {
    if (skip()) return;
    try { // blocked or down: the page carries on
      fetch(COUNTER + '?p=' + encodeURIComponent(v[0]) + '&t=' + encodeURIComponent(v[1]) + '&rnd=' + Math.random().toString(36).slice(2, 8),
        { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  function sign(e) {
    if (!e.isTrusted) return;
    SIGNS.forEach(function (s) { removeEventListener(s, sign, true); });
    person = true; waiting.forEach(send); waiting = [];
  }
  SIGNS.forEach(function (s) { addEventListener(s, sign, { capture: true, passive: true }); });

  var own = /^#(skip|count)-my-visits$/.exec(location.hash);
  if (own) try {
    if (own[1] === 'skip') localStorage.setItem(KEY, 'yes'); else localStorage.removeItem(KEY);
    alert(own[1] === 'skip' ? 'Visits from this browser are no longer counted.' : 'Visits from this browser are counted again.');
  } catch (e) {}

  return function (path, title) { // once per page view
    if (seen[path]) return;
    seen[path] = true;
    if (person) send([path, title]); else waiting.push([path, title]);
  };
})();
(function () { // on the website: <script src="js/visits.js" data-path="/" data-title="Home">
  var d = document.currentScript && document.currentScript.dataset;
  if (d && d.path) countVisit(d.path, d.title);
})();
