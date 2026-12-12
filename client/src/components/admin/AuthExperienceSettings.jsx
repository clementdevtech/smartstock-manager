import { useEffect, useState } from "react";
import { ImagePlus, Save, Trash2, Upload } from "lucide-react";
import {
  getAdminAuthExperience,
  removeAuthExperienceMedia,
  saveAuthExperience,
  uploadAuthExperienceMedia,
} from "../../services/authExperience";
import { API_BASE } from "../../utils/api";

const emptyExperience = {
  eyebrow: "",
  headline: "",
  description: "",
  showSplash: true,
  mediaType: null,
  mediaUrl: null,
  updatedAt: null,
  source: "default",
};

export default function AuthExperienceSettings() {
  const [content, setContent] = useState(emptyExperience);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getAdminAuthExperience()
      .then((result) => {
        if (active) setContent({ ...emptyExperience, ...result });
      })
      .catch((err) => {
        if (active) setError(err.message || "Could not load the authentication design");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateContent = (field, value) =>
    setContent((current) => ({ ...current, [field]: value }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const saved = await saveAuthExperience({
        eyebrow: content.eyebrow,
        headline: content.headline,
        description: content.description,
        showSplash: content.showSplash,
      });
      if (window.electronAPI?.setSplashEnabled) {
        await window.electronAPI.setSplashEnabled(content.showSplash);
      }
      setContent((current) => ({ ...current, ...saved }));
      setMessage("Authentication and splash page settings saved.");
    } catch (err) {
      setError(err.message || "Could not save the authentication design");
    } finally {
      setSaving(false);
    }
  };

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setError("");
    setMessage("");
    try {
      const saved = await uploadAuthExperienceMedia(file);
      setContent((current) => ({ ...current, ...saved }));
      setMessage("Authentication and splash page media updated.");
    } catch (err) {
      setError(err.message || "Could not upload the selected media");
    } finally {
      setUploading(false);
    }
  };

  const removeMedia = async () => {
    setUploading(true);
    setError("");
    setMessage("");
    try {
      const saved = await removeAuthExperienceMedia();
      setContent((current) => ({ ...current, ...saved }));
      setMessage("Custom media removed.");
    } catch (err) {
      setError(err.message || "Could not remove custom media");
    } finally {
      setUploading(false);
    }
  };

  const mediaUrl = content.mediaUrl ? `${API_BASE}${content.mediaUrl}` : null;

  return (
    <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <header>
        <div className="flex items-center gap-2">
          <ImagePlus size={19} className="text-violet-600" />
          <h2 className="font-bold">Authentication & splash page</h2>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Set the shared welcome text and optional image or short video shown on sign-in, registration, recovery, and app startup.
        </p>
      </header>

      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{message}</p>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading current design…</p>
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
          <form onSubmit={save} className="space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Small heading</span>
              <input
                value={content.eyebrow}
                onChange={(event) => updateContent("eyebrow", event.target.value)}
                maxLength={80}
                placeholder="e.g. SmartStock business suite"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Main heading</span>
              <input
                value={content.headline}
                onChange={(event) => updateContent("headline", event.target.value)}
                maxLength={120}
                required
                placeholder="e.g. Run your business with clarity."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Description</span>
              <textarea
                value={content.description}
                onChange={(event) => updateContent("description", event.target.value)}
                maxLength={320}
                rows={4}
                placeholder="Briefly describe the platform"
                className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
              <input
                type="checkbox"
                checked={content.showSplash}
                onChange={(event) => updateContent("showSplash", event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-violet-700"
              />
              <span>
                <span className="block font-semibold">Show startup splash</span>
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  Turn off to skip the splash screen when the desktop app starts. Applies on the next launch.
                </span>
              </span>
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
            >
              <Save size={16} />
              {saving ? "Saving…" : "Save welcome settings"}
            </button>
          </form>

          <div className="space-y-3">
            <div className="relative flex min-h-52 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-5 text-white">
              {mediaUrl && content.mediaType === "image" && <img src={mediaUrl} alt="Current welcome media" className="absolute inset-0 h-full w-full object-cover opacity-60" />}
              {mediaUrl && content.mediaType === "video" && <video src={mediaUrl} className="absolute inset-0 h-full w-full object-cover opacity-60" autoPlay muted loop playsInline />}
              <div className="relative w-full">
                <p className="text-xs font-semibold uppercase tracking-widest text-emerald-200">{content.eyebrow || "SmartStock"}</p>
                <p className="mt-2 text-2xl font-bold">{content.headline || "Welcome"}</p>
                <p className="mt-2 max-w-md text-sm text-white/80">{content.description}</p>
              </div>
            </div>
            <p className="text-xs text-slate-500">Upload JPG, PNG, WebP, MP4, or WebM, up to 15 MB. The local database keeps a copy for offline startup.</p>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
                <Upload size={16} />
                {uploading ? "Updating…" : "Choose media"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                  onChange={upload}
                  disabled={uploading}
                  className="sr-only"
                />
              </label>
              {content.mediaUrl && (
                <button
                  type="button"
                  onClick={removeMedia}
                  disabled={uploading}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/30"
                >
                  <Trash2 size={16} />
                  Remove media
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500">Content source: {content.source || "default"}</p>
          </div>
        </div>
      )}
    </section>
  );
}
