import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Copy, FolderOpen, ImageIcon, LoaderCircle, Trash2, X } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { InstanceLibraryService, type ShotInfo } from "../services/instance/InstanceLibraryService";
import { formatSize } from "../services/instance/format";

// Thumbnails are made by the backend; only 3 at a time so scrolling a big
// folder doesn't peg the CPU.
let active = 0;
const waiting: Array<() => void> = [];
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try { return await task(); }
  finally { active -= 1; waiting.shift()?.(); }
}

export function ShotThumb({ shot, onClick }: { shot: ShotInfo; onClick?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let cancelled = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      observer.disconnect();
      limited(() => InstanceLibraryService.thumbnail(shot.path))
        .then((thumb) => { if (!cancelled) setSrc(convertFileSrc(thumb)); })
        .catch(() => { if (!cancelled) setSrc(convertFileSrc(shot.path)); });
    }, { rootMargin: "300px" });
    observer.observe(node);
    return () => { cancelled = true; observer.disconnect(); };
  }, [shot.path, shot.modified]);
  return <div ref={ref} className="shot-thumb" onClick={onClick} title={shot.filename}>{src ? <img src={src} alt={shot.filename} draggable={false} /> : <span className="shot-thumb-loading"><ImageIcon size={18} /></span>}</div>;
}

function dayLabel(timestamp: number): string {
  const day = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (day.toDateString() === today.toDateString()) return "Сьогодні";
  if (day.toDateString() === yesterday.toDateString()) return "Вчора";
  return day.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

type Props = { instance?: string; limit?: number };

export default function ScreenshotsPanel({ instance, limit }: Props) {
  const [shots, setShots] = useState<ShotInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [viewing, setViewing] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setShots(await InstanceLibraryService.listShots(instance)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setShots([]); }
  }, [instance]);
  useEffect(() => { void load(); }, [load]);

  const instances = useMemo(() => [...new Set((shots ?? []).map((shot) => shot.instanceName))].sort(), [shots]);
  const visible = useMemo(() => {
    const filtered = (shots ?? []).filter((shot) => !filter || shot.instanceName === filter);
    return limit ? filtered.slice(0, limit) : filtered;
  }, [shots, filter, limit]);
  const groups = useMemo(() => {
    const result: Array<{ label: string; items: Array<{ shot: ShotInfo; index: number }> }> = [];
    visible.forEach((shot, index) => {
      const label = dayLabel(shot.modified);
      const last = result[result.length - 1];
      if (last && last.label === label) last.items.push({ shot, index }); else result.push({ label, items: [{ shot, index }] });
    });
    return result;
  }, [visible]);

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(null), 2500); };
  const current = viewing !== null ? visible[viewing] : null;

  useEffect(() => {
    if (viewing === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewing(null);
      if (event.key === "ArrowRight") setViewing((i) => (i === null ? i : Math.min(visible.length - 1, i + 1)));
      if (event.key === "ArrowLeft") setViewing((i) => (i === null ? i : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewing, visible.length]);

  const copy = async (shot: ShotInfo) => {
    try {
      const blob = await (await fetch(convertFileSrc(shot.path))).blob();
      const png = blob.type === "image/png" ? blob : await new Promise<Blob>((resolve, reject) => {
        const image = new Image();
        image.onload = () => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; canvas.getContext("2d")!.drawImage(image, 0, 0); canvas.toBlob((b) => b ? resolve(b) : reject(new Error("encode")), "image/png"); };
        image.onerror = () => reject(new Error("load"));
        image.src = URL.createObjectURL(blob);
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      flash("Copied to the clipboard");
    } catch { flash("Could not copy this image"); }
  };
  const remove = async (shot: ShotInfo) => {
    if (!window.confirm(`Delete ${shot.filename}?`)) return;
    try {
      await InstanceLibraryService.deleteShot(shot.path);
      const wasLast = viewing !== null && viewing >= visible.length - 1;
      await load();
      setViewing((i) => (i === null ? i : visible.length <= 1 ? null : wasLast ? i - 1 : i));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  return (
    <div className="shots-panel">
      {!limit && <div className="files-heading">
        <h3>Screenshots {shots ? <small>({shots.length})</small> : null}</h3>
        {!instance && instances.length > 1 && <select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">All instances</option>{instances.map((name) => <option key={name} value={name}>{name}</option>)}</select>}
      </div>}
      {error && <div className="instance-error">{error}</div>}
      {shots === null ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Loading…</div>
        : visible.length ? groups.map((group) => <section key={group.label} className="shot-group">
            {!limit && <h4>{group.label}</h4>}
            <div className="shot-grid">{group.items.map(({ shot, index }) => <ShotThumb key={shot.path} shot={shot} onClick={() => setViewing(index)} />)}</div>
          </section>)
        : <div className="java-empty"><ImageIcon size={23} /><h3>Скріншотів ще немає</h3><p>Зробіть скріншот у грі (F2), і він з'явиться тут.</p></div>}

      {current && <div className="shot-viewer" onClick={() => setViewing(null)}>
        <button className="shot-nav left" disabled={viewing === 0} onClick={(event) => { event.stopPropagation(); setViewing((i) => (i === null ? i : Math.max(0, i - 1))); }}><ChevronLeft size={26} /></button>
        <figure onClick={(event) => event.stopPropagation()}>
          <img src={convertFileSrc(current.path)} alt={current.filename} />
          <figcaption>
            <span>{current.instanceName} · {current.filename} · {formatSize(current.size)}</span>
            <div className="shot-actions">
              {notice && <em>{notice}</em>}
              <button title="Copy image" onClick={() => void copy(current)}><Copy size={15} /></button>
              <button title="Show in folder" onClick={() => void InstanceLibraryService.openInFileManager(current.path)}><FolderOpen size={15} /></button>
              <button title="Delete" className="danger-action" onClick={() => void remove(current)}><Trash2 size={15} /></button>
              <button title="Close" onClick={() => setViewing(null)}><X size={15} /></button>
            </div>
          </figcaption>
        </figure>
        <button className="shot-nav right" disabled={viewing === visible.length - 1} onClick={(event) => { event.stopPropagation(); setViewing((i) => (i === null ? i : Math.min(visible.length - 1, i + 1))); }}><ChevronRight size={26} /></button>
      </div>}
    </div>
  );
}
