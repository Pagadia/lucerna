// Lucerna – Anleitung: Navigation, Suche, Bild vergrößern
(function () {
  const links = Array.from(document.querySelectorAll('#nav a'));
  const secs = links.map((a) => document.querySelector(a.getAttribute('href')));
  function mark() {
    let cur = secs[0];
    for (const s of secs) if (s && s.getBoundingClientRect().top < 120) cur = s;
    links.forEach((a, i) => a.classList.toggle('on', secs[i] === cur));
  }
  document.addEventListener('scroll', mark, { passive: true }); mark();
  // Suche: Abschnitte ohne Treffer in der Navigation ausblenden, ersten Treffer anspringen
  const q = document.getElementById('q');
  q.addEventListener('input', () => {
    const t = q.value.trim().toLowerCase();
    let first = null;
    links.forEach((a, i) => {
      const hit = !t || (secs[i] && secs[i].textContent.toLowerCase().includes(t));
      a.classList.toggle('hide', !hit);
      if (hit && t && !first) first = secs[i];
    });
    if (first) first.scrollIntoView({ block: 'start' });
  });
  q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { q.value = ''; q.dispatchEvent(new Event('input')); } });
  // Bilder groß anzeigen
  document.querySelectorAll('figure img').forEach((img) => img.addEventListener('click', () => {
    const z = document.createElement('div'); z.id = 'zoom';
    const i = document.createElement('img'); i.src = img.src; z.append(i);
    z.onclick = () => z.remove(); document.body.append(z);
    const esc = (e) => { if (e.key === 'Escape') { z.remove(); document.removeEventListener('keydown', esc); } };
    document.addEventListener('keydown', esc);
  }));
  // Sprungziel erst nach dem Laden der Bilder anfahren (sonst verschiebt sich die Seite)
  const jump = () => { const s = location.hash && document.querySelector(location.hash); if (s) { document.documentElement.style.scrollBehavior = 'auto'; s.scrollIntoView({ block: 'start' }); document.documentElement.style.scrollBehavior = ''; mark(); } };
  window.addEventListener('load', jump);
  window.addEventListener('hashchange', jump);
})();
