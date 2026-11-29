// Ambiance en couches (reprise de Sift) : points fixes, plaque en perspective (grille + deux anneaux, les deux clés)
// qui pivote avec le défilement, vignette, grain par-dessus. Purement décoratif (aria-hidden, pointer-events: none).
(() => {
  const layers = [
    ['atmo-dots', ''],
    ['atmo-plane', '<div class="atmo-plane-inner"><i class="atmo-ring"></i><i class="atmo-ring r2"></i></div>'],
    ['atmo-vignette', ''],
    ['atmo-grain', ''],
  ];
  for (const [cls, html] of layers) {
    const d = document.createElement('div');
    d.className = cls; d.setAttribute('aria-hidden', 'true'); d.innerHTML = html;
    document.body.prepend(d);
  }
  const root = document.documentElement;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    const p = Math.min(1, scrollY / Math.max(1, root.scrollHeight - innerHeight));
    root.style.setProperty('--atmo-turn', `${(-28 + p * 64).toFixed(2)}deg`);
    root.style.setProperty('--atmo-tilt', `${(62 - p * 10).toFixed(2)}deg`);
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  addEventListener('resize', update);
  update();
})();
