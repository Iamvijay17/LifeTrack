// Apply stored theme and appearance before first paint (non-sensitive preferences only).
try {
  var t = localStorage.getItem('lifetrack:theme') || 'dark';
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.classList.toggle('dark', dark);
  var a = JSON.parse(localStorage.getItem('lifetrack:appearance') || 'null');
  if (a) {
    var pct = { small: 93.75, large: 112.5 }[a.font_size];
    if (pct) root.style.fontSize = pct + '%';
    root.dataset.density = a.density === 'compact' ? 'compact' : 'comfortable';
    root.dataset.motion = a.motion === 'reduced' ? 'reduced' : 'system';
    var v = JSON.parse(localStorage.getItem('lifetrack:appearance-vars') || 'null');
    v = v && v[dark ? 'dark' : 'light'];
    if (v) {
      var mod = '';
      for (var k in v) {
        if (k === '--mod' || k === '--mod-2' || k === '--mod-text') mod += k + ':' + v[k] + ';';
        else root.style.setProperty(k, v[k]);
      }
      var s = document.createElement('style');
      s.id = 'lt-accent';
      s.textContent = (dark ? ".dark [data-module='dashboard'],html.dark:not([data-module])" : "[data-module='dashboard'],html:not([data-module])") + '{' + mod + '}';
      document.head.appendChild(s);
    }
  }
} catch (e) {}
// Someone who is signed in gets the app's frame and the page they opened: ask for those files now, not after the entry has run and asked for them one after
// the other. The page comes second, once the entry is here, so that the two do not share a slow connection while nothing can be drawn yet. The list is
// written into index.html by the build (scripts/first-load.js). Only a head start: without it the app loads the same files a little later.
try {
  var table = JSON.parse(document.getElementById('lt-preload').textContent);
  var signedIn = Object.keys(localStorage).some(function (k) {
    return k === 'lifetrack-dev:session' || /^sb-.+-auth-token$/.test(k);
  });
  var ask = function (i) {
    var file = table.files[i];
    var link = document.createElement('link');
    var css = /\.css$/.test(file);
    link.rel = css ? 'preload' : 'modulepreload';
    if (css) link.as = 'style';
    link.crossOrigin = '';
    link.href = '/' + file;
    document.head.appendChild(link);
    return link;
  };
  if (signedIn) {
    var next = table.motion.concat(table.pages[location.pathname.replace(/(.)\/+$/, '$1')] || []);
    var entry = ask(table.entry);
    entry.onload = entry.onerror = function () {
      next.forEach(ask);
    };
    table.frame.forEach(ask);
  }
} catch (e) {}
