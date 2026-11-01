import { useState } from "react";
import { Check, ExternalLink, LoaderCircle, Plus, Server } from "lucide-react";
import { modrinthFetch } from "../services/modrinth/ModrinthApi";
import { InstanceServersService } from "../services/instance/InstanceServersService";
import type { Project } from "../services/modrinth/ProjectService";
import type { Instance } from "../services/InstanceManager";

// Modrinth's server listings are new, and their exact API shape is not
// something this launcher can rely on: so instead of reading one fixed field
// we look through the project data for anything that looks like a server
// address (a host name, optionally with a port).
function looksLikeAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(text) && (text.includes(".") || text.includes(":")) && !text.startsWith("http");
}

export function findServerAddress(data: unknown, depth = 0): string | null {
  if (!data || typeof data !== "object" || depth > 4) return null;
  const record = data as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (/address|^ip$|server_ip|host/i.test(key) && looksLikeAddress(value)) return value.trim();
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      const found = findServerAddress(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export default function ModrinthServerCard({ project, instance }: { project: Project; instance: Instance | null }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const initial = findServerAddress(project);
  const [address, setAddress] = useState<string | null>(initial);

  const add = async () => {
    if (!instance) { setMessage("Select a target instance first."); return; }
    setBusy(true);
    setMessage(null);
    try {
      let target = address;
      if (!target) {
        const full = await modrinthFetch<unknown>(`/project/${encodeURIComponent(project.project_id)}`);
        target = findServerAddress(full);
        setAddress(target);
      }
      if (!target) {
        setMessage("Modrinth did not give an address for this server. Open its page to find it.");
        return;
      }
      const existing = await InstanceServersService.list(instance.name);
      if (!existing.some((item) => item.ip.toLowerCase() === target!.toLowerCase())) {
        await InstanceServersService.save(instance.name, [...existing, { name: project.title, ip: target, sourceIndex: null }]);
      }
      setDone(true);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="project-card">
      {project.icon_url ? <img loading="lazy" src={project.icon_url} alt="" /> : <div className="server-icon"><Server size={22} /></div>}
      <div className="project-content">
        <div className="project-type">server</div>
        <h2>{project.title}</h2>
        <p>{project.description}</p>
        {address && <span className="project-author server-ip">{address}</span>}
        <div className="project-actions">
          <button className="primary-button" disabled={busy || done || !instance} onClick={() => void add()}>
            {busy ? <LoaderCircle className="spin" size={14} /> : done ? <Check size={14} /> : <Plus size={14} />} {done ? "Added" : `Add to ${instance?.name ?? "instance"}`}
          </button>
          <a href={`https://modrinth.com/${project.project_type}/${project.slug}`} target="_blank" rel="noreferrer"><ExternalLink size={14} /></a>
        </div>
        {message && <div className="version-error" style={{ marginTop: 8 }}>{message}</div>}
      </div>
    </article>
  );
}
