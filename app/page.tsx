"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/format";
import type { Env, Mode } from "@/lib/types";
import { AppCtx, type AppState, type Bootstrap, type Tab } from "@/components/context";
import { cx, Spinner } from "@/components/ui";
import Checkout from "@/components/Checkout";
import Transactions from "@/components/Transactions";
import Logs from "@/components/Logs";
import Settings from "@/components/Settings";
import PaymentMethods from "@/components/PaymentMethods";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "checkout", label: "Checkout", icon: "🛒" },
  { id: "methods", label: "Payment Methods", icon: "💳" },
  { id: "transactions", label: "Transactions", icon: "🧾" },
  { id: "logs", label: "Logs", icon: "☰" },
  { id: "settings", label: "Settings", icon: "⚙" },
];

const MODES: { id: Mode; label: string; tag: string }[] = [
  { id: "stripe", label: "Stripe", tag: "STRIPE" },
  { id: "worldpay", label: "Worldpay", tag: "WORLDPAY" },
];

function readPref<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T) || fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {}
}

export default function Home() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("checkout");
  // Only the Stripe sandbox is used (TEST tab removed).
  const [env, setEnv] = useState<Env>("sandbox");
  const [mode, setMode] = useState<Mode>("stripe");
  const [presetId, setPresetId] = useState<number | null>(null);
  const [focusOrder, setFocusOrder] = useState<string | undefined>();
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(null);
  const presetBar = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    try {
      const b = await api<Bootstrap>("/api/bootstrap");
      setBoot(b);
      setErr(null);
    } catch (e) {
      setErr(String((e as Error).message));
    }
  }, []);

  useEffect(() => {
    setMode(readPref<Mode>("mode", "stripe"));
    const p = Number(readPref("presetId", "0"));
    if (p) setPresetId(p);
    reload();
  }, [reload]);

  const preset = useMemo(() => {
    if (!boot) return undefined;
    return boot.presets.find((p) => p.id === presetId) ?? boot.presets[0];
  }, [boot, presetId]);

  const currency = currencyOverride ?? preset?.currency ?? "usd";

  const state: AppState | null = boot
    ? {
        boot,
        env,
        mode,
        preset,
        currency,
        reload,
        goTo: (t, opts) => {
          setFocusOrder(opts?.orderId);
          setTab(t);
        },
      }
    : null;

  if (!boot || !state) {
    return (
      <div className="flex h-screen items-center justify-center gap-2 text-muted">
        {err ? <span className="text-brand">Failed to load: {err}</span> : <><Spinner /> Loading…</>}
      </div>
    );
  }

  const currencies = [...new Set(boot.products.flatMap((p) => Object.keys(p.prices)))];

  return (
    <AppCtx.Provider value={state}>
      <div className="min-h-screen">
        {/* Top bar */}
        <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#635BFF]" aria-label="Stripe">
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-white" aria-hidden="true">
                  <path d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z" />
                </svg>
              </div>
              <div>
                <div className="text-[15px] font-extrabold tracking-tight">
                  <span className="text-[#635BFF]">Stripe</span> TaxLens
                </div>
                <div className="label-caps !text-[9px]">Tax verification · v0.2 (M2)</div>
              </div>
            </div>
            <nav className="flex flex-wrap gap-1 rounded-xl border border-line bg-canvas p-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={cx(
                    "rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide",
                    tab === t.id ? "bg-white text-accent shadow-sm" : "text-muted hover:text-ink",
                  )}
                >
                  <span className="mr-1">{t.icon}</span>
                  {t.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Env + selectors */}
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-5 pb-2">
            <div className="flex gap-1 rounded-xl border border-line bg-canvas p-1">
              {(["sandbox"] as Env[]).map((e) => (
                <button
                  key={e}
                  onClick={() => {
                    setEnv(e);
                    writePref("env", e);
                  }}
                  className={cx("flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-bold uppercase", env === e ? "bg-white text-accent shadow-sm" : "text-muted")}
                  title={boot.envs[e].usable ? "Keys configured" : "Stripe keys missing for this environment"}
                >
                  <span className={cx("h-1.5 w-1.5 rounded-full", boot.envs[e].usable ? "bg-emerald-500" : "bg-amber-500")} />
                  {e}
                  <span className="rounded bg-canvas px-1 text-[10px] text-muted">{boot.envs[e].orders}</span>
                </button>
              ))}
              <button disabled className="cursor-not-allowed rounded-lg px-3 py-1 text-[11px] font-bold uppercase text-muted/50" title="Live is disabled in this test app">
                Live
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5">
                <span className="label-caps">Currency</span>
                <select
                  value={currency}
                  onChange={(e) => setCurrencyOverride(e.target.value === preset?.currency ? null : e.target.value)}
                  className="h-7 rounded-lg border border-line bg-white px-2 text-[11px] font-semibold uppercase"
                >
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-1.5">
                <span className="label-caps">PG</span>
                <div className="flex gap-1 rounded-lg border border-line bg-canvas p-0.5">
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => {
                        setMode(m.id);
                        writePref("mode", m.id);
                      }}
                      className={cx("rounded-md px-2.5 py-1 text-[11px] font-bold", mode === m.id ? "bg-accent text-white" : "text-muted hover:text-ink")}
                    >
                      {m.label}
                    </button>
                  ))}
                  <button disabled className="rounded-md px-2.5 py-1 text-[11px] font-bold text-muted/50" title="Arrives in M3">
                    Checkout.com
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Country presets */}
          <div className="mx-auto flex max-w-[1200px] items-center gap-2 px-5 pb-3">
            <button className="h-7 w-7 shrink-0 rounded-full border border-line bg-white text-muted" onClick={() => presetBar.current?.scrollBy({ left: -200, behavior: "smooth" })}>
              ‹
            </button>
            <div ref={presetBar} className="scroll-thin flex flex-1 gap-2 overflow-x-auto">
              {boot.presets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setPresetId(p.id);
                    setCurrencyOverride(null);
                    writePref("presetId", String(p.id));
                  }}
                  className={cx(
                    "flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-bold",
                    preset?.id === p.id ? "border-accent bg-accent text-white" : "border-line bg-white text-ink hover:border-accent/50",
                  )}
                >
                  {p.code}
                  <span className={cx("text-[10px] font-semibold", preset?.id === p.id ? "text-white/80" : "text-muted")}>{p.currency.toUpperCase()}</span>
                </button>
              ))}
            </div>
            <button className="h-7 w-7 shrink-0 rounded-full border border-line bg-white text-muted" onClick={() => presetBar.current?.scrollBy({ left: 200, behavior: "smooth" })}>
              ›
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-[1200px] px-5 py-5">
          {!boot.envs[env].usable && tab !== "settings" && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
              {boot.envs[env].live
                ? "Live Stripe keys detected — they are blocked. Use test/sandbox keys."
                : <>Stripe keys for <b>{env.toUpperCase()}</b> are not configured. Copy <code>.env.example</code> to <code>.env.local</code>, add your sandbox keys, and restart the dev server.</>}
            </div>
          )}
          {tab === "checkout" && <Checkout key={`${env}-${preset?.id}-${currency}`} />}
          {tab === "methods" && <PaymentMethods />}
          {tab === "transactions" && <Transactions focusOrderId={focusOrder} />}
          {tab === "logs" && <Logs initialOrderId={focusOrder} />}
          {tab === "settings" && <Settings />}
        </main>
      </div>
    </AppCtx.Provider>
  );
}
