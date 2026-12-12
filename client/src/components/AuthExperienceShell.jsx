import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import BrandMark from "./BrandMark";
import MobileAppDownloadCard from "./MobileAppDownloadCard";
import { getPublicAuthExperience } from "../services/authExperience";
import { API_BASE } from "../utils/api";

const CACHE_KEY = "smartstock-auth-experience";
const DEFAULT_EXPERIENCE = {
  eyebrow: "SmartStock business suite",
  headline: "Run your business with clarity.",
  description: "Sales, stock, and customer operations in one connected workspace.",
  mediaType: null,
  mediaUrl: null,
  updatedAt: null,
};

function getCachedExperience() {
  try {
    const saved = localStorage.getItem(CACHE_KEY);
    return saved ? { ...DEFAULT_EXPERIENCE, ...JSON.parse(saved) } : DEFAULT_EXPERIENCE;
  } catch {
    return DEFAULT_EXPERIENCE;
  }
}

export default function AuthExperienceShell({ children }) {
  const [experience, setExperience] = useState(getCachedExperience);

  useEffect(() => {
    let active = true;
    getPublicAuthExperience()
      .then((content) => {
        if (!active) return;
        const nextExperience = { ...DEFAULT_EXPERIENCE, ...content };
        setExperience(nextExperience);
        localStorage.setItem(CACHE_KEY, JSON.stringify(nextExperience));
      })
      .catch(() => {
        // The last fetched platform content is the offline display fallback.
      });

    return () => {
      active = false;
    };
  }, []);

  const mediaUrl = experience.mediaUrl
    ? `${API_BASE}${experience.mediaUrl}`
    : null;

  return (
    <div className="min-h-[calc(100vh-2rem)] min-w-0 max-w-full overflow-hidden rounded-3xl bg-white text-slate-900 shadow-xl ring-1 ring-slate-200 dark:bg-slate-950 dark:text-white dark:ring-slate-800">
      <div className="grid min-h-[calc(100vh-2rem)] min-w-0 grid-cols-1 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <aside className="relative isolate flex min-h-[220px] min-w-0 flex-col justify-between overflow-hidden bg-slate-950 px-4 py-5 text-white sm:min-h-[270px] sm:px-10 sm:py-9 lg:min-h-[calc(100vh-2rem)]">
          {mediaUrl && experience.mediaType === "image" && (
            <img
              src={mediaUrl}
              alt=""
              className="absolute inset-0 -z-20 h-full w-full object-cover"
            />
          )}
          {mediaUrl && experience.mediaType === "video" && (
            <video
              src={mediaUrl}
              className="absolute inset-0 -z-20 h-full w-full object-cover"
              autoPlay
              muted
              loop
              playsInline
            />
          )}
          <div className="absolute inset-0 -z-10 bg-gradient-to-br from-slate-950/85 via-slate-950/55 to-emerald-950/75" />
          <div className="flex items-center gap-3">
            <BrandMark alt="" className="h-10 w-10 sm:h-11 sm:w-11" />
            <span className="text-base font-bold tracking-tight sm:text-lg">SmartStock</span>
          </div>
          <div className="max-w-xl py-5 sm:py-9">
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-emerald-100 backdrop-blur sm:mb-4 sm:text-xs">
              <Sparkles size={14} />
              {experience.eyebrow}
            </p>
            <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-4xl xl:text-5xl">
              {experience.headline}
            </h1>
            <p className="mt-3 max-w-lg text-xs leading-5 text-slate-200 sm:mt-4 sm:text-base sm:leading-6">
              {experience.description}
            </p>
          </div>
          <div className="hidden lg:block">
            <MobileAppDownloadCard compact />
          </div>
          <p className="hidden text-xs text-slate-300/80 sm:block">
            Point of sale · Inventory · Customer relationships
          </p>
        </aside>
        <main className="flex min-w-0 items-center justify-center px-3 py-5 sm:px-8 sm:py-8 lg:px-10">
          <div className="min-w-0 w-full max-w-2xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
