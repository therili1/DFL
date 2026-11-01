import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Check, LoaderCircle, Plus, RotateCcw, Shirt, Trash2, X } from "lucide-react";
import { useAccountStore } from "../stores/accountStore";
import { resolveAvatarSrc } from "../services/accounts/OfflineAccount";
import { SkinService, type McProfile, type SkinLibraryEntry } from "../services/SkinService";
import SkinViewer3D from "../components/SkinViewer3D";
import SkinFaceThumbnail from "../components/SkinFaceThumbnail";

export default function Skins() {
  const navigate = useNavigate();
  const selectedAccount = useAccountStore((state) => state.selectedAccount);
  const [profile, setProfile] = useState<McProfile | null>(null);
  const [library, setLibrary] = useState<SkinLibraryEntry[]>([]);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [addModal, setAddModal] = useState<{ path: string; name: string; variant: "classic" | "slim" } | null>(null);

  const canUploadToMojang = selectedAccount?.type === "Microsoft";
  const activeSkin = profile?.skins?.find((skin) => skin.state === "ACTIVE") ?? profile?.skins?.[0] ?? null;

  const refreshProfile = async () => {
    if (!selectedAccount || !canUploadToMojang) { setProfile(null); return; }
    setLoadingProfile(true); setError("");
    try { setProfile(await SkinService.getProfile(selectedAccount)); }
    catch (e) { setError(String(e).replace("Error: ", "")); }
    finally { setLoadingProfile(false); }
  };
  const refreshLibrary = async () => { try { setLibrary(await SkinService.listLibrary()); } catch { /* empty library is fine */ } };

  useEffect(() => { void refreshProfile(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [selectedAccount?.id]);
  useEffect(() => { void refreshLibrary(); }, []);

  const pickNewSkin = async () => {
    const path = await SkinService.browseSkinFile();
    if (!path) return;
    const guessedName = path.split(/[\\/]/).pop()?.replace(/\.png$/i, "") ?? "Скін";
    setAddModal({ path, name: guessedName, variant: "classic" });
  };

  const confirmAddToLibrary = async () => {
    if (!addModal) return;
    const entry = await SkinService.addToLibrary(addModal.path, addModal.name, addModal.variant);
    setAddModal(null);
    await refreshLibrary();
    return entry;
  };

  const wearEntry = async (entry: SkinLibraryEntry) => {
    if (!selectedAccount) { setError("Спочатку обери акаунт на сторінці Accounts."); return; }
    if (!canUploadToMojang) { setError("Завантаження скіна на сервери Mojang доступне лише для акаунтів Microsoft."); return; }
    setBusyId(entry.id); setError("");
    try {
      const updated = await SkinService.uploadSkin(selectedAccount, entry.filePath, entry.variant as "classic" | "slim");
      setProfile(updated);
    } catch (e) { setError(String(e).replace("Error: ", "")); }
    finally { setBusyId(null); }
  };

  const resetSkin = async () => {
    if (!selectedAccount || !canUploadToMojang) return;
    setBusyId("__reset"); setError("");
    try { await SkinService.resetSkin(selectedAccount); await refreshProfile(); }
    catch (e) { setError(String(e).replace("Error: ", "")); }
    finally { setBusyId(null); }
  };

  const removeEntry = async (id: string) => {
    if (!window.confirm("Видалити цей скін з бібліотеки?")) return;
    await SkinService.removeFromLibrary(id);
    await refreshLibrary();
  };

  return (
    <div className="skins-page">
      <div className="page-title">
        <div>
          <button className="secondary-button" style={{ marginBottom: 10 }} onClick={() => navigate("/accounts")}><ArrowLeft size={14} /> Accounts</button>
          <span className="eyebrow"><Shirt size={13} /> SKINS</span>
          <h1>Скіни</h1>
          <p>Завантаж скін на сервери Mojang — його бачитимуть усі гравці, як і в офіційному лаунчері.</p>
        </div>
      </div>

      {!selectedAccount && <div className="instances-empty"><div className="empty-icon"><Shirt size={24} /></div><h2>Немає обраного акаунта</h2><p>Обери або створи акаунт на сторінці Accounts, щоб керувати скіном.</p></div>}

      {selectedAccount && !canUploadToMojang && (
        <div className="java-error">Акаунт «{selectedAccount.username}» типу {selectedAccount.type} — завантаження скіна на сервери Mojang підтримують лише акаунти Microsoft. Бібліотеку нижче все одно можна наповнювати.</div>
      )}
      {error && <div className="java-error">{error}</div>}

      {selectedAccount && (
        <div className="skins-layout">
          <section className="panel skins-current">
            <span className="eyebrow">ПОТОЧНИЙ</span>
            {loadingProfile ? (
              <div className="instance-loading"><LoaderCircle className="spin" size={18} /> Завантаження…</div>
            ) : canUploadToMojang && activeSkin ? (
              <SkinViewer3D skinUrl={activeSkin.url} variant={activeSkin.variant as "classic" | "slim"} />
            ) : (
              <img className="skins-current-fallback" src={resolveAvatarSrc(selectedAccount.skinPath)} alt={selectedAccount.username} />
            )}
            {canUploadToMojang && (
              <button className="secondary-button" onClick={() => void resetSkin()} disabled={busyId === "__reset"}>
                {busyId === "__reset" ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} />} Скинути на стандартний
              </button>
            )}
          </section>

          <section className="panel skins-library">
            <span className="eyebrow">БІБЛІОТЕКА</span>
            <div className="skins-library-grid">
              <button className="skins-add-tile" onClick={() => void pickNewSkin()}>
                <Plus size={22} /> <span>Новий скін</span>
              </button>
              {library.map((entry) => {
                const src = resolveAvatarSrc(entry.filePath) ?? entry.filePath;
                const isActive = canUploadToMojang && activeSkin?.url && src === activeSkin.url;
                return (
                  <div className={`skins-library-tile ${isActive ? "active" : ""}`} key={entry.id}>
                    <SkinFaceThumbnail skinUrl={src} />
                    <span className="skins-library-name">{entry.name}</span>
                    <div className="skins-library-actions">
                      <button title="Носити цей скін" onClick={() => void wearEntry(entry)} disabled={busyId === entry.id}>
                        {busyId === entry.id ? <LoaderCircle className="spin" size={13} /> : isActive ? <Check size={13} /> : <Shirt size={13} />}
                      </button>
                      <button title="Видалити" className="danger-action" onClick={() => void removeEntry(entry.id)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {addModal && (
        <div className="modal-backdrop" onClick={() => setAddModal(null)}>
          <form
            className="modal-card compact-modal"
            onClick={(event) => event.stopPropagation()}
            onSubmit={async (event) => {
              event.preventDefault();
              const entry = await confirmAddToLibrary();
              if (entry && selectedAccount && canUploadToMojang) void wearEntry(entry);
            }}
          >
            <button type="button" className="modal-close" onClick={() => setAddModal(null)}><X size={17} /></button>
            <span className="eyebrow">НОВИЙ СКІН</span>
            <h2>Додати до бібліотеки</h2>
            <label>Назва<input autoFocus value={addModal.name} onChange={(event) => setAddModal({ ...addModal, name: event.target.value })} maxLength={32} required /></label>
            <label>Модель руки
              <select value={addModal.variant} onChange={(event) => setAddModal({ ...addModal, variant: event.target.value as "classic" | "slim" })}>
                <option value="classic">Classic (Steve)</option>
                <option value="slim">Slim (Alex)</option>
              </select>
            </label>
            <p className="account-form-note">{canUploadToMojang ? "Скін одразу буде надіслано на сервери Mojang і застосовано." : "Акаунт не Microsoft — скін буде лише збережено локально в бібліотеці."}</p>
            <button className="primary-button modal-submit" type="submit"><Check size={15} /> Зберегти{canUploadToMojang ? " і носити" : ""}</button>
          </form>
        </div>
      )}
    </div>
  );
}
