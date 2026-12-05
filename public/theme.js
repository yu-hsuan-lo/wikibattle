/* 淺色／深色主題：localStorage 裡的選擇優先，否則跟隨系統設定。
   在 <head> 載入，第一次繪製前就套用，避免閃一下錯的顏色。CSS 以 :root[data-theme] 指定 color-scheme，light-dark() 隨之切換。
   app.js 透過 window.wrTheme.toggle() 切換。 */
(function () {
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var pick = null;
  try { var v = JSON.parse(localStorage.getItem('wr-theme')); if (v === 'light' || v === 'dark') pick = v; } catch (e) {}
  function current() { return pick || (media && media.matches ? 'dark' : 'light'); }
  function apply() {
    var t = current();
    root.dataset.theme = t;
    // 維基百科模板自帶的深色規則（TemplateStyles）以這個 class 為條件
    root.classList.toggle('skin-theme-clientpref-night', t === 'dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t === 'dark' ? '#1a3166' : '#3366cc';
  }
  apply();
  if (media && media.addEventListener) media.addEventListener('change', function () { if (!pick) apply(); });
  window.wrTheme = {
    get: current,
    toggle: function () {
      pick = current() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('wr-theme', JSON.stringify(pick)); } catch (e) {}
      apply();
    }
  };
})();
