import { useRef } from "react";
import { ImagePlus, LoaderCircle, Play, Settings2 } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { Instance } from "../services/InstanceManager";

function hueFor(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

type Props = {
  instance: Instance;
  launching: boolean;
  onOpenSettings: () => void;
  onLaunch: () => void;
  onChangePhoto: () => void;
};

// Compact tile: the photo, a column of three buttons on the right
// (Settings / Change photo / Launch -- labels slide out on hover).
// Single click opens the instance's settings page, double click launches.
// The single-click action waits a beat so a double click doesn't also
// trigger it.
export default function InstanceTile({ instance, launching, onOpenSettings, onLaunch, onChangePhoto }: Props) {
  const clickTimer = useRef<number | null>(null);
  const hue = hueFor(instance.name);
  const subtitle = `${instance.minecraftVersion} · ${instance.loader}${instance.loaderVersion && instance.loader !== "Vanilla" ? ` ${instance.loaderVersion}` : ""}`;

  const handleClick = () => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => { clickTimer.current = null; onOpenSettings(); }, 230);
  };
  const handleDoubleClick = () => {
    if (clickTimer.current) { window.clearTimeout(clickTimer.current); clickTimer.current = null; }
    if (!launching) onLaunch();
  };
  const stop = (event: React.MouseEvent) => event.stopPropagation();

  return (
    <article className="instance-tile" title="Click: settings · Double click: play">
      <div className="instance-tile-photo" onClick={handleClick} onDoubleClick={handleDoubleClick}
        style={instance.iconPath ? undefined : { background: `linear-gradient(135deg, hsl(${hue} 55% 32%), hsl(${(hue + 50) % 360} 60% 20%))` }}>
        {instance.iconPath
          ? <img src={convertFileSrc(instance.iconPath)} alt="" draggable={false} />
          : <span className="instance-tile-letter">{instance.name.charAt(0).toUpperCase()}</span>}
        <div className="instance-tile-caption"><strong>{instance.name}</strong><span>{subtitle}</span></div>
        {launching && <div className="instance-tile-busy"><LoaderCircle className="spin" size={26} /></div>}
      </div>
      <div className="instance-tile-side">
        <button title="Settings" aria-label="Settings" onClick={(event) => { stop(event); onOpenSettings(); }}><Settings2 size={14} /></button>
        <button title="Change photo" aria-label="Change photo" onClick={(event) => { stop(event); onChangePhoto(); }}><ImagePlus size={14} /></button>
        <button className="tile-play" title="Play" aria-label="Play" disabled={launching} onClick={(event) => { stop(event); onLaunch(); }}>{launching ? <LoaderCircle className="spin" size={14} /> : <Play size={14} />}</button>
      </div>
    </article>
  );
}
