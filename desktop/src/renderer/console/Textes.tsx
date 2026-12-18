// Outil texte : écrire, mettre en forme et diffuser un texte, sur un fond uni ou un média.
import { useEffect, useMemo, useState } from 'react';
import { STYLE_TEXTE_DEFAUT, type Scene, type StyleTexte, type Texte } from '../../shared/types';
import type { Donnees } from './Principal';
import { Apercu } from './Apercu';
import { urlMedia } from './Mediatheque';
import { fdj, nouvelId } from './outils';

const POLICES = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Georgia', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Courier New'];

function nouveauTexte(): Texte {
  return { id: nouvelId(), titre: 'Nouveau texte', contenu: 'Votre texte ici', style: { ...STYLE_TEXTE_DEFAUT }, modifieLe: new Date().toISOString() };
}

export function Textes({ d }: { d: Donnees }) {
  const [selection, setSelection] = useState<string | null>(null);
  const [brouillon, setBrouillon] = useState<Texte | null>(null);
  const [modifie, setModifie] = useState(false);

  useEffect(() => {
    if (!selection && d.textes.length) setSelection(d.textes[0]!.id);
  }, [d.textes, selection]);
  useEffect(() => {
    const t = d.textes.find((x) => x.id === selection);
    if (t && (!brouillon || brouillon.id !== t.id)) { setBrouillon(structuredClone(t)); setModifie(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, d.textes]);

  const fonds = d.medias.filter((m) => m.disponible && (m.type === 'image' || m.type === 'video'));
  const scene: Scene | null = useMemo(() => {
    if (!brouillon) return null;
    const f = fonds.find((m) => m.id === brouillon.style.fondMediaId);
    return { genre: 'texte', titre: brouillon.titre, contenu: brouillon.contenu, style: brouillon.style, fond: f ? { type: f.type as 'image' | 'video', url: urlMedia(f.id) } : null };
  }, [brouillon, fonds]);

  const maj = (p: Partial<Texte>) => { setBrouillon((b) => (b ? { ...b, ...p } : b)); setModifie(true); };
  const majStyle = (p: Partial<StyleTexte>) => { setBrouillon((b) => (b ? { ...b, style: { ...b.style, ...p } } : b)); setModifie(true); };

  const enregistrer = async () => {
    if (!brouillon) return;
    await fdj().enregistrerTexte(brouillon);
    setModifie(false);
    await d.recharger();
  };
  const creer = async () => {
    const t = nouveauTexte();
    await fdj().enregistrerTexte(t);
    await d.recharger();
    setSelection(t.id);
    setBrouillon(t);
  };
  const dupliquer = async () => {
    if (!brouillon) return;
    const t = { ...structuredClone(brouillon), id: nouvelId(), titre: `${brouillon.titre} (copie)` };
    await fdj().enregistrerTexte(t);
    await d.recharger();
    setSelection(t.id);
    setBrouillon(t);
  };
  const supprimer = async () => {
    if (!brouillon || !confirm(`Supprimer « ${brouillon.titre} » ?`)) return;
    await fdj().supprimerTexte(brouillon.id);
    setSelection(null);
    setBrouillon(null);
    await d.recharger();
  };
  const diffuser = async () => {
    if (!brouillon) return;
    await enregistrer();
    const r = await fdj().diffuser({ genre: 'texte', texteId: brouillon.id });
    if (!r.ok) d.signaler(r.message);
  };

  return (
    <section className="deux-colonnes">
      <div className="liste-laterale">
        <button type="button" className="petit" onClick={() => void creer()}>+ Nouveau texte</button>
        <ul>
          {d.textes.map((t) => (
            <li key={t.id}>
              <button type="button" aria-current={t.id === selection ? 'true' : undefined} onClick={() => setSelection(t.id)}>{t.titre}</button>
            </li>
          ))}
        </ul>
        {!d.textes.length && <p className="doux">Aucun texte. Crée ton premier texte à afficher sur la sortie.</p>}
      </div>
      {brouillon && scene && (
        <div className="editeur">
          <div className="ligne">
            <input className="titre-edition" value={brouillon.titre} onChange={(e) => maj({ titre: e.target.value })} aria-label="Nom du texte" maxLength={120} />
            <button type="button" className="secondaire petit" disabled={!modifie} onClick={() => void enregistrer()}>{modifie ? 'Enregistrer' : 'Enregistré'}</button>
            <button type="button" className="secondaire petit" onClick={() => void dupliquer()}>Dupliquer</button>
            <button type="button" className="danger petit" onClick={() => void supprimer()}>Supprimer</button>
            <button type="button" className="petit" onClick={() => void diffuser()}>Diffuser</button>
          </div>
          <Apercu scene={scene} className="grand" />
          <textarea value={brouillon.contenu} onChange={(e) => maj({ contenu: e.target.value })} rows={4} aria-label="Texte à afficher" />
          <div className="reglages">
            <label>Police
              <select value={brouillon.style.police} onChange={(e) => majStyle({ police: e.target.value })}>
                {POLICES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label>Taille ({brouillon.style.taille} px)
              <input type="range" min={24} max={400} step={2} value={brouillon.style.taille} onChange={(e) => majStyle({ taille: Number(e.target.value) })} />
            </label>
            <label>Couleur du texte
              <input type="color" value={brouillon.style.couleur} onChange={(e) => majStyle({ couleur: e.target.value })} />
            </label>
            <label>Couleur de fond
              <input type="color" value={brouillon.style.fond} onChange={(e) => majStyle({ fond: e.target.value })} />
            </label>
            <label>Image ou vidéo de fond
              <select value={brouillon.style.fondMediaId ?? ''} onChange={(e) => majStyle({ fondMediaId: e.target.value || null })}>
                <option value="">Aucune (couleur unie)</option>
                {fonds.map((m) => <option key={m.id} value={m.id}>{m.titre}</option>)}
              </select>
            </label>
            <label>Alignement
              <select value={brouillon.style.alignement} onChange={(e) => majStyle({ alignement: e.target.value as StyleTexte['alignement'] })}>
                <option value="left">Gauche</option><option value="center">Centre</option><option value="right">Droite</option>
              </select>
            </label>
            <label>Position
              <select value={brouillon.style.vertical} onChange={(e) => majStyle({ vertical: e.target.value as StyleTexte['vertical'] })}>
                <option value="start">Haut</option><option value="center">Milieu</option><option value="end">Bas</option>
              </select>
            </label>
            <div className="cases">
              <label className="case"><input type="checkbox" checked={brouillon.style.gras} onChange={(e) => majStyle({ gras: e.target.checked })} /> Gras</label>
              <label className="case"><input type="checkbox" checked={brouillon.style.italique} onChange={(e) => majStyle({ italique: e.target.checked })} /> Italique</label>
              <label className="case"><input type="checkbox" checked={brouillon.style.ombre} onChange={(e) => majStyle({ ombre: e.target.checked })} /> Ombre</label>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
