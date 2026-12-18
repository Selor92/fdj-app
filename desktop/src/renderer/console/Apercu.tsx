// Aperçu réduit d'une scène, rendu exactement comme sur la sortie (scène 1920×1080).
import { useEffect, useRef } from 'react';
import type { Scene } from '../../shared/types';
import { construireCalque, creerScene } from '../commun/rendu';

export function Apercu({ scene, className, fige }: { scene: Scene; className?: string; fige?: boolean }) {
  const boite = useRef<HTMLDivElement>(null);
  const cle = JSON.stringify(scene);
  useEffect(() => {
    const b = boite.current;
    if (!b) return;
    const s = creerScene(b);
    const c = construireCalque(scene, { muet: true, fige });
    s.append(c.racine);
    return () => {
      b.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
      b.replaceChildren();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, fige]);
  return <div ref={boite} className={`apercu ${className ?? ''}`} />;
}
