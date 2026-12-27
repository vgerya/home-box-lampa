/* Runs before the bundle. Fills gaps of Chromium 63 (Samsung TVs of 2019) and old Android WebViews. */
(function (w) {
  if (!w.globalThis) w.globalThis = w;
  if (!w.queueMicrotask) w.queueMicrotask = function (f) { Promise.resolve().then(f).catch(function (e) { setTimeout(function () { throw e; }); }); };
  function def(o, n, f) { if (!o[n]) Object.defineProperty(o, n, { value: f, writable: true, configurable: true }); }
  def(Object, 'fromEntries', function (it) { var o = {}; Array.from(it).forEach(function (e) { o[e[0]] = e[1]; }); return o; });
  def(Array.prototype, 'flat', function (d) { d = d === undefined ? 1 : d; return this.reduce(function (a, x) { return a.concat(Array.isArray(x) && d > 1 ? x.flat(d - 1) : x); }, []); });
  def(Array.prototype, 'flatMap', function (f, t) { return this.map(f, t).flat(); });
  def(String.prototype, 'trimStart', String.prototype.trimLeft);
  def(String.prototype, 'trimEnd', String.prototype.trimRight);
  def(String.prototype, 'matchAll', function (re) { var r = new RegExp(re.source, re.flags.indexOf('g') < 0 ? re.flags + 'g' : re.flags), s = String(this), out = [], m; while ((m = r.exec(s))) { out.push(m); if (m[0] === '') r.lastIndex++; } return out[Symbol.iterator](); });
  def(Element.prototype, 'replaceChildren', function () { while (this.firstChild) this.removeChild(this.firstChild); this.append.apply(this, arguments); });
  def(Element.prototype, 'toggleAttribute', function (n, v) { var on = v === undefined ? !this.hasAttribute(n) : v; if (on) this.setAttribute(n, ''); else this.removeAttribute(n); return on; });
  if (!('isConnected' in Node.prototype)) Object.defineProperty(Node.prototype, 'isConnected', { get: function () { return document.contains(this); } });
})(window);
