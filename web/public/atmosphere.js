// Fond décoratif d'Allowance (aria-hidden, pointer-events: none) : rosace guillochée, comme l'impression de sécurité
// des chèques et des billets (« on ne peut pas tromper le compte »), qui tourne doucement au défilement ; vignette ; grain.
(() => {
  const root = document.documentElement;
  const add = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.setAttribute('aria-hidden', 'true'); d.innerHTML = html; document.body.prepend(d); return d; };
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let guil;
  {
    // hypotrochoïdes superposées, comme l'impression de sécurité
    const curve = (R, r, d, n = 1400) => {
      let p = '';
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * Math.PI * 2 * r;
        const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
        const y = (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
        p += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
      return p;
    };
    const paths = [
      [curve(300, 7, 120), 'g1'], [curve(300, 11, 90), 'g2'], [curve(220, 9, 70), 'g3'], [curve(380, 13, 60), 'g4'],
    ].map(([d, c]) => `<path class="${c}" d="${d}"/>`).join('');
    guil = add('atmo-guil', `<svg viewBox="-460 -460 920 920">${paths}</svg>`);
  }
  add('atmo-vignette'); add('atmo-grain');

  if (RM) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    const p = Math.min(1, scrollY / Math.max(1, root.scrollHeight - innerHeight));
    guil.style.setProperty('--atmo-p', p.toFixed(4));
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
})();
