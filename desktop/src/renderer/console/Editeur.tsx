// Éditeur de scène par couches : un fond, puis des images, vidéos et textes (sans fond) posés dessus.
// On attrape un élément à la souris pour le déplacer, on tire ses poignées pour l'agrandir.
// Tout est enregistré automatiquement ; Ctrl+Z annule.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Composition, Couche, CoucheMedia, CoucheTexte, MediaLocal, StyleCoucheTexte } from '../../shared/types';
import { cadrePleinEcran, cadrePourMedia, HAUTEUR, LARGEUR, nouvelleCoucheTexte, premiereCaseLibre } from '../../shared/compositions';
import { cssTexte } from '../commun/rendu';
import type { Donnees } from './Principal';
import { publiesEnPlus } from './Plateau';
import { dimensionsMedia, mediaRendu, urlMedia } from './scenes';
import { fdj, nouvelId } from './outils';

const POLICES = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Georgia', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Courier New'];
/** Couleurs proposées en un clic (bleu et rouge FDJ, or, noir, blanc…). */
const NUANCIER = ['#ffffff', '#000000', '#00205b', '#0060ae', '#e2001a', '#ffd100', '#00a651', '#ff7f00'];
const MAX_HISTORIQUE = 100;
/** Distance d'aimantation, en pixels d'écran. */
const AIMANT = 8;

type Poignee = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
type Cadre = { x: number; y: number; l: number; h: number };
interface Geste {
  mode: 'deplacer' | Poignee;
  id: string;
  x0: number;
  y0: number;
  cadre: Cadre;
  taille: number;
  memorise: boolean;
}

const POIGNEES_MEDIA: Poignee[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const POIGNEES_TEXTE: Poignee[] = ['nw', 'ne', 'e', 'se', 'sw', 'w'];

export function Editeur({ d, id, fermer }: { d: Donnees; id: string; fermer: () => void }) {
  const initiale = d.compositions.find((x) => x.id === id);
  const [c, setC] = useState<Composition | null>(() => (initiale ? structuredClone(initiale) : null));
  const [passe, setPasse] = useState<Composition[]>([]);
  const [futur, setFutur] = useState<Composition[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [mesures, setMesures] = useState<Record<string, number>>({});
  const [choix, setChoix] = useState<null | 'couche' | 'fond'>(null);
  const [etatSauvegarde, setEtatSauvegarde] = useState<'ok' | 'attente'>('ok');
  const zoneTexte = useRef<HTMLTextAreaElement>(null);

  // ---------- Enregistrement automatique ----------
  const aEnregistrer = useRef<Composition | null>(null);
  const mesuresRef = useRef(mesures);
  mesuresRef.current = mesures;
  const enregistrer = useCallback(async () => {
    const x = aEnregistrer.current;
    if (!x) return;
    aEnregistrer.current = null;
    const m = mesuresRef.current;
    const couches = x.couches.map((k) => (k.genre === 'texte' && m[k.id] ? { ...k, h: Math.round(m[k.id]!) } : k));
    const r = await fdj().enregistrerComposition({ ...x, couches });
    if (!r.ok) d.signaler(r.message);
    setEtatSauvegarde('ok');
    await d.recharger();
  }, [d]);
  useEffect(() => {
    if (!aEnregistrer.current) return;
    setEtatSauvegarde('attente');
    const t = setTimeout(() => void enregistrer(), 600);
    return () => clearTimeout(t);
  }, [c, enregistrer]);
  useEffect(() => () => { void enregistrer(); }, [enregistrer]);

  /** Applique une modification. `historique` : false pendant un glisser (mémorisé au début). */
  const modifier = useCallback((fn: (x: Composition) => Composition, historique = true) => {
    setC((x) => {
      if (!x) return x;
      const n = fn(x);
      if (n === x) return x;
      if (historique) {
        setPasse((p) => [...p.slice(-MAX_HISTORIQUE + 1), x]);
        setFutur([]);
      }
      aEnregistrer.current = n;
      return n;
    });
  }, []);
  const memoriser = useCallback(() => {
    setC((x) => {
      if (x) { setPasse((p) => [...p.slice(-MAX_HISTORIQUE + 1), x]); setFutur([]); }
      return x;
    });
  }, []);
  const annuler = useCallback(() => {
    if (!passe.length || !c) return;
    const precedent = passe[passe.length - 1]!;
    setPasse(passe.slice(0, -1));
    setFutur([c, ...futur]);
    aEnregistrer.current = precedent;
    setC(precedent);
  }, [passe, futur, c]);
  const retablir = useCallback(() => {
    if (!futur.length || !c) return;
    const suivant = futur[0]!;
    setFutur(futur.slice(1));
    setPasse([...passe, c]);
    aEnregistrer.current = suivant;
    setC(suivant);
  }, [passe, futur, c]);

  const majCouche = useCallback((cid: string, p: Partial<CoucheTexte> | Partial<CoucheMedia>, historique = true) => {
    modifier((x) => ({ ...x, couches: x.couches.map((k) => (k.id === cid ? ({ ...k, ...p } as Couche) : k)) }), historique);
  }, [modifier]);

  const couche = c?.couches.find((k) => k.id === sel) ?? null;

  const cadreDe = useCallback((k: Couche): Cadre => ({ x: k.x, y: k.y, l: k.l, h: k.genre === 'texte' ? (mesures[k.id] ?? k.h) : k.h }), [mesures]);

  // ---------- Actions sur les couches ----------
  const ajouterTexte = () => {
    const k = nouvelleCoucheTexte(nouvelId());
    modifier((x) => ({ ...x, couches: [...x.couches, k] }));
    setSel(k.id);
    setTimeout(() => { zoneTexte.current?.focus(); zoneTexte.current?.select(); }, 50);
  };
  const choisirMedia = async (m: MediaLocal) => {
    const cible = choix;
    setChoix(null);
    if (cible === 'fond') return modifier((x) => ({ ...x, fond: { ...x.fond, mediaId: m.id } }));
    const r = mediaRendu(d.medias, m.id);
    if (!r) return;
    const dim = await dimensionsMedia(r);
    const k: CoucheMedia = {
      id: nouvelId(), genre: 'media', nom: m.titre, mediaId: m.id, son: false,
      ...cadrePourMedia(dim.l, dim.h), opacite: 1, visible: true, verrou: false,
    };
    modifier((x) => ({ ...x, couches: [...x.couches, k] }));
    setSel(k.id);
  };
  const supprimerCouche = useCallback((cid: string) => {
    modifier((x) => ({ ...x, couches: x.couches.filter((k) => k.id !== cid) }));
    setSel(null);
  }, [modifier]);
  const dupliquerCouche = useCallback((cid: string) => {
    const nid = nouvelId();
    modifier((x) => {
      const i = x.couches.findIndex((k) => k.id === cid);
      if (i < 0) return x;
      const k = x.couches[i]!;
      const copie = { ...structuredClone(k), id: nid, x: k.x + 40, y: k.y + 40, verrou: false };
      const couches = [...x.couches];
      couches.splice(i + 1, 0, copie);
      return { ...x, couches };
    });
    setSel(nid);
  }, [modifier]);
  /** Change l'ordre d'empilement : +1 monte d'un cran, 'haut' tout devant, 'bas' tout derrière. */
  const empiler = (cid: string, ou: 1 | -1 | 'haut' | 'bas') => {
    modifier((x) => {
      const i = x.couches.findIndex((k) => k.id === cid);
      if (i < 0) return x;
      const couches = [...x.couches];
      const [k] = couches.splice(i, 1);
      const j = ou === 'haut' ? couches.length : ou === 'bas' ? 0 : Math.max(0, Math.min(couches.length, i + ou));
      if (j === i) return x;
      couches.splice(j, 0, k!);
      return { ...x, couches };
    });
  };
  const deposerDans = (cid: string, versIndex: number) => {
    modifier((x) => {
      const i = x.couches.findIndex((k) => k.id === cid);
      if (i < 0 || i === versIndex) return x;
      const couches = [...x.couches];
      const [k] = couches.splice(i, 1);
      couches.splice(versIndex, 0, k!);
      return { ...x, couches };
    });
  };
  const centrer = (k: Couche) => {
    const f = cadreDe(k);
    majCouche(k.id, { x: Math.round((LARGEUR - f.l) / 2), y: Math.round((HAUTEUR - f.h) / 2) });
  };

  // ---------- Clavier (prioritaire sur les raccourcis d'antenne quand un élément est choisi) ----------
  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(cible.tagName) || cible.isContentEditable) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); annuler(); return; }
      if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); retablir(); return; }
      if (!couche) return;
      if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); dupliquerCouche(couche.id); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); supprimerCouche(couche.id); return; }
      const pas = e.shiftKey ? 10 : 1;
      const dep = { ArrowLeft: [-pas, 0], ArrowRight: [pas, 0], ArrowUp: [0, -pas], ArrowDown: [0, pas] }[e.key];
      if (dep && !couche.verrou) {
        e.preventDefault();
        e.stopImmediatePropagation();
        majCouche(couche.id, { x: couche.x + dep[0]!, y: couche.y + dep[1]! });
      }
    };
    window.addEventListener('keydown', touche, true);
    return () => window.removeEventListener('keydown', touche, true);
  }, [couche, annuler, retablir, dupliquerCouche, supprimerCouche, majCouche]);

  if (!c) {
    return (
      <section>
        <p className="vide">Cette scène n’existe plus.</p>
        <button type="button" onClick={fermer}>Retour au plateau</button>
      </section>
    );
  }

  const diffuser = async () => {
    await enregistrer();
    const r = await fdj().diffuser({ genre: 'composition', compositionId: c.id });
    if (!r.ok) d.signaler(r.message);
  };
  const retour = async () => { await enregistrer(); fermer(); };
  const publier = async (publie: boolean) => {
    await enregistrer();
    setC((x) => (x ? { ...x, publie } : x));
    const r = await fdj().publierComposition(c.id, publie);
    if (!r.ok) return d.signaler(r.message);
    d.informer(publiesEnPlus(r.valeur));
  };
  const nomCouche = (k: Couche) => (k.genre === 'texte'
    ? (k.contenu.split('\n')[0]?.trim() || 'Texte vide')
    : (d.medias.find((m) => m.id === k.mediaId)?.titre ?? k.nom));
  const mediaFond = d.medias.find((m) => m.id === c.fond.mediaId);

  return (
    <section className="editeur-scene">
      <div className="barre-editeur">
        <button type="button" className="secondaire" onClick={() => void retour()}>← Plateau</button>
        <input className="titre-edition" value={c.titre} aria-label="Nom de la scène" maxLength={120}
          onChange={(e) => modifier((x) => ({ ...x, titre: e.target.value }), false)} />
        <select value={c.catalogue} aria-label="Catalogue" onChange={(e) => { const n = Number(e.target.value); modifier((x) => ({ ...x, catalogue: n, place: premiereCaseLibre(d.compositions.filter((o) => o.id !== x.id), n) })); }}
          title="Ranger la scène dans un autre catalogue">
          {[...d.catalogues, ...(d.catalogues.some((k) => k.numero === c.catalogue) ? [] : [{ numero: c.catalogue, nom: `Catalogue ${c.catalogue}` }])]
            .map((k) => <option key={k.numero} value={k.numero}>{k.nom}</option>)}
        </select>
        <span className="espace" />
        <button type="button" className="secondaire petit" disabled={!passe.length} onClick={annuler} title="Ctrl+Z">↶ Annuler</button>
        <button type="button" className="secondaire petit" disabled={!futur.length} onClick={retablir} title="Ctrl+Y">↷ Rétablir</button>
        <span className="doux petit-texte sauvegarde">{etatSauvegarde === 'ok' ? 'Enregistré' : 'Enregistrement…'}</span>
        {d.admin && (
          <button type="button" className={c.publie ? 'secondaire' : 'vert'} title={c.publie ? 'Retirer cette scène des postes' : 'Envoyer cette scène sur tous les postes'}
            onClick={() => void publier(!c.publie)}>
            {c.publie ? 'Publiée ✓ · Dépublier' : 'Publier pour tous'}
          </button>
        )}
        <button type="button" className="antenne-btn" onClick={() => void diffuser()}>À l’antenne</button>
      </div>

      <div className="atelier">
        <aside className="couches" aria-label="Couches">
          <div className="ajouts">
            <button type="button" onClick={ajouterTexte}><span className="ico">T</span> Texte</button>
            <button type="button" onClick={() => setChoix('couche')}><span className="ico">▣</span> Image / vidéo</button>
          </div>
          <div className="doux petit-texte">Couches (la plus haute est devant)</div>
          <ol className="liste-couches">
            {[...c.couches].reverse().map((k) => {
              const index = c.couches.indexOf(k);
              return (
                <li key={k.id} aria-current={sel === k.id ? 'true' : undefined} className={k.visible ? '' : 'masquee'}
                  draggable onDragStart={(e) => e.dataTransfer.setData('text/x-couche', k.id)}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes('text/x-couche')) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); const cid = e.dataTransfer.getData('text/x-couche'); if (cid) deposerDans(cid, index); }}
                  onClick={() => setSel(k.id)}>
                  <button type="button" className="bascule" aria-pressed={k.visible} title={k.visible ? 'Masquer' : 'Afficher'}
                    onClick={(e) => { e.stopPropagation(); majCouche(k.id, { visible: !k.visible }); }}>{k.visible ? '👁' : '–'}</button>
                  <button type="button" className="bascule" aria-pressed={k.verrou} title={k.verrou ? 'Déverrouiller' : 'Verrouiller (ne bouge plus à la souris)'}
                    onClick={(e) => { e.stopPropagation(); majCouche(k.id, { verrou: !k.verrou }); }}>{k.verrou ? '🔒' : '🔓'}</button>
                  <MiniCouche k={k} medias={d.medias} />
                  <span className="nom-couche">{nomCouche(k)}</span>
                </li>
              );
            })}
            <li className="fond-couche" aria-current={sel === 'fond' ? 'true' : undefined} onClick={() => setSel('fond')}>
              <span className="bascule" />
              <span className="bascule">🔒</span>
              <span className="mini" style={{ background: c.fond.couleur }}>
                {mediaFond && mediaFond.type === 'image' && <img src={urlMedia(mediaFond.id)} alt="" />}
              </span>
              <span className="nom-couche">Fond{mediaFond ? ` · ${mediaFond.titre}` : ''}</span>
            </li>
          </ol>
          {!c.couches.length && <p className="doux petit-texte">Ajoute un texte ou une image : ils se posent par-dessus le fond, sans cadre.</p>}
        </aside>

        <div className="zone-plan">
          <Plan c={c} sel={sel} setSel={setSel} medias={d.medias} cadreDe={cadreDe} setMesures={setMesures}
            majCouche={majCouche} memoriser={memoriser}
            editerTexte={() => setTimeout(() => { zoneTexte.current?.focus(); zoneTexte.current?.select(); }, 0)} />
          <div className="proprietes">
            {sel === 'fond' && (
              <ProprietesFond c={c} medias={d.medias}
                couleur={(v) => modifier((x) => ({ ...x, fond: { ...x.fond, couleur: v } }))}
                choisir={() => setChoix('fond')}
                retirer={() => modifier((x) => ({ ...x, fond: { ...x.fond, mediaId: null } }))} />
            )}
            {couche && (
              <>
                {couche.genre === 'texte'
                  ? <ProprietesTexte k={couche} zone={zoneTexte}
                      contenu={(v) => majCouche(couche.id, { contenu: v, nom: v.split('\n')[0]!.slice(0, 40) })}
                      style={(p) => majCouche(couche.id, { style: { ...couche.style, ...p } })} />
                  : <ProprietesMedia k={couche} media={d.medias.find((m) => m.id === couche.mediaId)}
                      son={(v) => majCouche(couche.id, { son: v })}
                      pleinEcran={() => { const f = cadrePleinEcran(couche.l, couche.h); majCouche(couche.id, f); }} />}
                <div className="ligne outils-couche">
                  <label className="opacite">Opacité {Math.round(couche.opacite * 100)} %
                    <input type="range" min={0} max={1} step={0.05} value={couche.opacite}
                      onPointerDown={memoriser}
                      onChange={(e) => majCouche(couche.id, { opacite: Number(e.target.value) }, false)} />
                  </label>
                  <button type="button" className="secondaire petit" onClick={() => centrer(couche)}>Centrer</button>
                  <button type="button" className="secondaire petit" onClick={() => empiler(couche.id, 'haut')} title="Tout devant">⤒ Devant</button>
                  <button type="button" className="secondaire petit" onClick={() => empiler(couche.id, 1)} title="Monter d’un cran">↑</button>
                  <button type="button" className="secondaire petit" onClick={() => empiler(couche.id, -1)} title="Descendre d’un cran">↓</button>
                  <button type="button" className="secondaire petit" onClick={() => empiler(couche.id, 'bas')} title="Tout derrière (juste au-dessus du fond)">⤓ Derrière</button>
                  <button type="button" className="secondaire petit" onClick={() => dupliquerCouche(couche.id)} title="Ctrl+D">Dupliquer</button>
                  <button type="button" className="danger petit" onClick={() => supprimerCouche(couche.id)} title="Suppr">Supprimer</button>
                </div>
              </>
            )}
            {!sel && <p className="doux">Clique sur un élément pour le régler. Glisse-le pour le placer, tire ses poignées pour l’agrandir. Double-clic sur un texte pour l’écrire. Clic sur le fond pour le changer.</p>}
          </div>
        </div>
      </div>

      {choix && <ChoixMedia medias={d.medias} titre={choix === 'fond' ? 'Choisir le fond' : 'Poser une image ou une vidéo'} choisir={(m) => void choisirMedia(m)} fermer={() => setChoix(null)} />}
    </section>
  );
}

// ---------- Le plan de travail (scène 1920×1080 à l'échelle) ----------

function Plan({ c, sel, setSel, medias, cadreDe, setMesures, majCouche, memoriser, editerTexte }: {
  c: Composition;
  sel: string | null;
  setSel: (s: string | null) => void;
  medias: MediaLocal[];
  cadreDe: (k: Couche) => Cadre;
  setMesures: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  majCouche: (id: string, p: Partial<CoucheTexte> | Partial<CoucheMedia>, historique?: boolean) => void;
  memoriser: () => void;
  editerTexte: () => void;
}) {
  const boite = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.4);
  const [geste, setGeste] = useState<Geste | null>(null);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const textes = useRef(new Map<string, HTMLDivElement>());

  useLayoutEffect(() => {
    const b = boite.current;
    if (!b) return;
    const ro = new ResizeObserver(() => setK(Math.min(b.clientWidth / LARGEUR, b.clientHeight / HAUTEUR)));
    ro.observe(b);
    return () => ro.disconnect();
  }, []);

  // Hauteur réelle des textes (elle dépend de la police, de la taille et du retour à la ligne).
  useLayoutEffect(() => {
    const m: Record<string, number> = {};
    textes.current.forEach((el, id) => { m[id] = el.offsetHeight; });
    setMesures((avant) => {
      const change = Object.keys(m).some((id) => Math.abs((avant[id] ?? 0) - m[id]!) > 0.5);
      return change ? { ...avant, ...m } : avant;
    });
  });

  const fond = mediaRendu(medias, c.fond.mediaId);
  const choisie = c.couches.find((x) => x.id === sel && x.visible) ?? null;

  // Aimantation : bords et centres de la sortie et des autres éléments.
  const aimanter = (f: Cadre, id: string, bords: { x: boolean; y: boolean }) => {
    const seuil = AIMANT / k;
    const autres = c.couches.filter((x) => x.id !== id && x.visible).map(cadreDe);
    const reperesX = [0, LARGEUR / 2, LARGEUR, ...autres.flatMap((a) => [a.x, a.x + a.l / 2, a.x + a.l])];
    const reperesY = [0, HAUTEUR / 2, HAUTEUR, ...autres.flatMap((a) => [a.y, a.y + a.h / 2, a.y + a.h])];
    const meilleur = (points: number[], reperes: number[]) => {
      let best: { ecart: number; repere: number } | null = null;
      for (const p of points) for (const r of reperes) {
        const ecart = r - p;
        if (Math.abs(ecart) <= seuil && (!best || Math.abs(ecart) < Math.abs(best.ecart))) best = { ecart, repere: r };
      }
      return best;
    };
    const gx = bords.x ? meilleur([f.x, f.x + f.l / 2, f.x + f.l], reperesX) : null;
    const gy = bords.y ? meilleur([f.y, f.y + f.h / 2, f.y + f.h], reperesY) : null;
    setGuides({ x: gx ? [gx.repere] : [], y: gy ? [gy.repere] : [] });
    return { dx: gx?.ecart ?? 0, dy: gy?.ecart ?? 0 };
  };

  useEffect(() => {
    if (!geste) return;
    const bouger = (e: PointerEvent) => {
      const kc = c.couches.find((x) => x.id === geste.id);
      if (!kc) return;
      const dx = (e.clientX - geste.x0) / k;
      const dy = (e.clientY - geste.y0) / k;
      if (!geste.memorise) {
        if (Math.abs(dx) * k < 2 && Math.abs(dy) * k < 2) return;
        geste.memorise = true;
        memoriser();
      }
      const f0 = geste.cadre;
      const libre = e.altKey;
      if (geste.mode === 'deplacer') {
        const f = { ...f0, x: f0.x + dx, y: f0.y + dy };
        const a = libre ? { dx: 0, dy: 0 } : aimanter(f, kc.id, { x: true, y: true });
        majCouche(kc.id, { x: Math.round(f.x + a.dx), y: Math.round(f.y + a.dy) }, false);
        return;
      }
      const p = geste.mode;
      let gauche = f0.x, droite = f0.x + f0.l, haut = f0.y, bas = f0.y + f0.h;
      if (p.includes('w')) gauche += dx;
      if (p.includes('e')) droite += dx;
      if (p.includes('n')) haut += dy;
      if (p.includes('s')) bas += dy;
      if (kc.genre === 'texte') {
        let l = Math.max(80, droite - gauche);
        if (p === 'e' || p === 'w') {
          majCouche(kc.id, { l: Math.round(l), x: Math.round(p === 'w' ? f0.x + f0.l - l : f0.x) }, false);
          return;
        }
        // Coin : le texte grossit ou rapetisse en gardant ses proportions.
        const s = Math.max(0.1, l / f0.l);
        const taille = Math.round(Math.min(600, Math.max(12, geste.taille * s)));
        const r = taille / geste.taille;
        l = f0.l * r;
        const h = f0.h * r;
        majCouche(kc.id, {
          style: { ...kc.style, taille },
          l: Math.round(l),
          x: Math.round(p.includes('w') ? f0.x + f0.l - l : f0.x),
          y: Math.round(p.includes('n') ? f0.y + f0.h - h : f0.y),
        }, false);
        return;
      }
      let l = Math.max(20, droite - gauche);
      let h = Math.max(20, bas - haut);
      const coin = p.length === 2;
      if (coin && !e.shiftKey) {
        // Coin : on garde les proportions (Maj pour déformer).
        // On suit l'axe que la souris a le plus déplacé.
        const sl = l / f0.l;
        const sh = h / f0.h;
        const s = Math.abs(sl - 1) >= Math.abs(sh - 1) ? sl : sh;
        l = Math.max(20, f0.l * s);
        h = Math.max(20, f0.h * s);
      }
      const x = p.includes('w') ? f0.x + f0.l - l : f0.x;
      const y = p.includes('n') ? f0.y + f0.h - h : f0.y;
      majCouche(kc.id, { x: Math.round(x), y: Math.round(y), l: Math.round(l), h: Math.round(h) }, false);
    };
    const lacher = () => { setGeste(null); setGuides({ x: [], y: [] }); };
    window.addEventListener('pointermove', bouger);
    window.addEventListener('pointerup', lacher);
    window.addEventListener('pointercancel', lacher);
    return () => {
      window.removeEventListener('pointermove', bouger);
      window.removeEventListener('pointerup', lacher);
      window.removeEventListener('pointercancel', lacher);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geste, k, c.couches]);

  const commencer = (e: React.PointerEvent, kc: Couche, mode: Geste['mode']) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSel(kc.id);
    if (kc.verrou) return;
    setGeste({ mode, id: kc.id, x0: e.clientX, y0: e.clientY, cadre: cadreDe(kc), taille: kc.genre === 'texte' ? kc.style.taille : 0, memorise: false });
  };

  const fc = choisie ? cadreDe(choisie) : null;
  const poignees = choisie && !choisie.verrou ? (choisie.genre === 'texte' ? POIGNEES_TEXTE : POIGNEES_MEDIA) : [];
  const tp = 14 / k;

  return (
    <div className="plan" ref={boite} onPointerDown={() => setSel('fond')}>
      <div className="plan-scene" style={{
        width: LARGEUR, height: HAUTEUR, background: c.fond.couleur,
        transform: `translate(${((boite.current?.clientWidth ?? 0) - LARGEUR * k) / 2}px, ${((boite.current?.clientHeight ?? 0) - HAUTEUR * k) / 2}px) scale(${k})`,
      }}>
        {fond && (fond.type === 'image'
          ? <img className="plein" src={fond.url} alt="" draggable={false} />
          : <video className="plein" src={fond.url} autoPlay muted loop playsInline />)}
        {c.couches.map((kc) => {
          if (!kc.visible) return null;
          const base: React.CSSProperties = { position: 'absolute', left: kc.x, top: kc.y, width: kc.l, opacity: kc.opacite, cursor: kc.verrou ? 'default' : 'move', pointerEvents: kc.verrou ? 'none' : 'auto' };
          if (kc.genre === 'texte') {
            return (
              <div key={kc.id} ref={(el) => { if (el) textes.current.set(kc.id, el); else textes.current.delete(kc.id); }}
                style={{ ...base, ...(cssTexte(kc.style) as React.CSSProperties), userSelect: 'none' }}
                onPointerDown={(e) => commencer(e, kc, 'deplacer')}
                onDoubleClick={(e) => { e.stopPropagation(); editerTexte(); }}>
                {kc.contenu || ' '}
              </div>
            );
          }
          const m = mediaRendu(medias, kc.mediaId);
          return (
            <div key={kc.id} style={{ ...base, height: kc.h }} onPointerDown={(e) => commencer(e, kc, 'deplacer')}>
              {!m
                ? <div className="media-absent">Média indisponible</div>
                : m.type === 'image'
                  ? <img className="plein remplir" src={m.url} alt="" draggable={false} />
                  : <video className="plein remplir" src={m.url} autoPlay muted loop playsInline />}
            </div>
          );
        })}
        {fc && choisie && (
          <div className="selection" style={{ left: fc.x, top: fc.y, width: fc.l, height: fc.h, outlineWidth: 2 / k, outlineOffset: 4 / k }}>
            {choisie.verrou && <span className="cadenas" style={{ fontSize: 18 / k }}>🔒</span>}
            {poignees.map((p) => (
              <span key={p} className={`poignee p-${p}`} style={{ width: tp, height: tp, margin: -tp / 2, borderWidth: 2 / k }}
                onPointerDown={(e) => commencer(e, choisie, p)} />
            ))}
          </div>
        )}
        {guides.x.map((x) => <div key={`gx${x}`} className="guide" style={{ left: x, top: 0, width: 1.5 / k, height: HAUTEUR }} />)}
        {guides.y.map((y) => <div key={`gy${y}`} className="guide" style={{ top: y, left: 0, height: 1.5 / k, width: LARGEUR }} />)}
      </div>
    </div>
  );
}

// ---------- Panneaux de réglages ----------

function Nuancier({ valeur, changer, libelle }: { valeur: string; changer: (v: string) => void; libelle: string }) {
  return (
    <div className="nuancier" role="group" aria-label={libelle}>
      {NUANCIER.map((n) => (
        <button key={n} type="button" className="pastille-couleur" style={{ background: n }} aria-label={n} aria-pressed={valeur.toLowerCase() === n} onClick={() => changer(n)} />
      ))}
      <input type="color" value={valeur} onChange={(e) => changer(e.target.value)} aria-label={`${libelle} (autre)`} title="Autre couleur" />
    </div>
  );
}

function ProprietesFond({ c, medias, couleur, choisir, retirer }: {
  c: Composition; medias: MediaLocal[]; couleur: (v: string) => void; choisir: () => void; retirer: () => void;
}) {
  const m = medias.find((x) => x.id === c.fond.mediaId);
  return (
    <div className="panneau-props">
      <div className="groupe"><span className="etiquette">Couleur du fond</span><Nuancier valeur={c.fond.couleur} changer={couleur} libelle="Couleur du fond" /></div>
      <div className="groupe">
        <span className="etiquette">Image ou vidéo de fond</span>
        <div className="ligne">
          <span>{m ? m.titre : 'Aucune (couleur unie)'}</span>
          <button type="button" className="petit" onClick={choisir}>{m ? 'Changer…' : 'Choisir…'}</button>
          {m && <button type="button" className="secondaire petit" onClick={retirer}>Retirer</button>}
        </div>
      </div>
    </div>
  );
}

function ProprietesTexte({ k, zone, contenu, style }: {
  k: CoucheTexte; zone: React.RefObject<HTMLTextAreaElement | null>;
  contenu: (v: string) => void; style: (p: Partial<StyleCoucheTexte>) => void;
}) {
  const s = k.style;
  return (
    <div className="panneau-props">
      <textarea ref={zone} value={k.contenu} rows={3} aria-label="Texte" onChange={(e) => contenu(e.target.value)} />
      <div className="ligne reglages-texte">
        <select value={s.police} aria-label="Police" onChange={(e) => style({ police: e.target.value })}>
          {POLICES.map((p) => <option key={p} value={p} style={{ fontFamily: p }}>{p}</option>)}
        </select>
        <label className="taille">Taille {s.taille}
          <input type="range" min={20} max={600} step={2} value={s.taille} onChange={(e) => style({ taille: Number(e.target.value) })} />
        </label>
        <div className="groupe-boutons" role="group" aria-label="Alignement">
          {([['left', '⯇ Gauche'], ['center', 'Centre'], ['right', 'Droite ⯈']] as const).map(([v, l]) => (
            <button key={v} type="button" className="secondaire petit" aria-pressed={s.alignement === v} onClick={() => style({ alignement: v })}>{l}</button>
          ))}
        </div>
        <div className="groupe-boutons" role="group" aria-label="Style">
          <button type="button" className="secondaire petit" aria-pressed={s.gras} onClick={() => style({ gras: !s.gras })}><b>G</b></button>
          <button type="button" className="secondaire petit" aria-pressed={s.italique} onClick={() => style({ italique: !s.italique })}><i>I</i></button>
          <button type="button" className="secondaire petit" aria-pressed={s.ombre} onClick={() => style({ ombre: !s.ombre })}>Ombre</button>
          <button type="button" className="secondaire petit" aria-pressed={s.contour} onClick={() => style({ contour: !s.contour })}>Contour</button>
        </div>
      </div>
      <div className="ligne">
        <div className="groupe"><span className="etiquette">Couleur</span><Nuancier valeur={s.couleur} changer={(v) => style({ couleur: v })} libelle="Couleur du texte" /></div>
        {s.contour && <div className="groupe"><span className="etiquette">Contour</span><Nuancier valeur={s.couleurContour} changer={(v) => style({ couleurContour: v })} libelle="Couleur du contour" /></div>}
      </div>
    </div>
  );
}

function ProprietesMedia({ k, media, son, pleinEcran }: { k: CoucheMedia; media?: MediaLocal; son: (v: boolean) => void; pleinEcran: () => void }) {
  return (
    <div className="panneau-props">
      <div className="ligne">
        <strong>{media?.titre ?? 'Média retiré de la médiathèque'}</strong>
        <button type="button" className="secondaire petit" onClick={pleinEcran}>Plein écran</button>
        {media?.type === 'video' && <label className="case"><input type="checkbox" checked={k.son} onChange={(e) => son(e.target.checked)} /> Avec le son</label>}
        <span className="doux petit-texte">Coin : agrandir sans déformer (Maj pour déformer) · Alt : sans aimantation</span>
      </div>
    </div>
  );
}

function MiniCouche({ k, medias }: { k: Couche; medias: MediaLocal[] }) {
  if (k.genre === 'texte') return <span className="mini texte" style={{ color: k.style.couleur }}>T</span>;
  const m = medias.find((x) => x.id === k.mediaId);
  if (m?.disponible && m.type === 'image') return <span className="mini"><img src={urlMedia(m.id)} alt="" /></span>;
  return <span className="mini">{m?.type === 'video' ? '▶' : '?'}</span>;
}

function ChoixMedia({ medias, titre, choisir, fermer }: { medias: MediaLocal[]; titre: string; choisir: (m: MediaLocal) => void; fermer: () => void }) {
  const [q, setQ] = useState('');
  const liste = useMemo(() => medias
    .filter((m) => m.disponible && (m.type === 'image' || m.type === 'video'))
    .filter((m) => !q.trim() || m.titre.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.titre.localeCompare(b.titre, 'fr')), [medias, q]);
  useEffect(() => {
    const t = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); fermer(); } };
    window.addEventListener('keydown', t, true);
    return () => window.removeEventListener('keydown', t, true);
  }, [fermer]);
  return (
    <div className="voile" onPointerDown={fermer}>
      <div className="fenetre-choix" role="dialog" aria-label={titre} onPointerDown={(e) => e.stopPropagation()}>
        <div className="ligne espace">
          <h1>{titre}</h1>
          <button type="button" className="secondaire petit" onClick={fermer}>Fermer</button>
        </div>
        <input type="search" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="grille choix">
          {liste.map((m) => (
            <li key={m.id}>
              <button type="button" className="carte-media" onClick={() => choisir(m)}>
                {m.type === 'image'
                  ? <img className="vignette damier" src={urlMedia(m.id)} alt="" draggable={false} />
                  : <video className="vignette" src={`${urlMedia(m.id)}#t=1`} muted preload="metadata" />}
                <span className="titre-media">{m.titre}</span>
              </button>
            </li>
          ))}
        </ul>
        {!liste.length && <p className="vide">Aucune image ni vidéo sur ce poste.</p>}
      </div>
    </div>
  );
}
