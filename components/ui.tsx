"use client";
import { useState, type ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-2xl border border-line bg-white p-5", className)}>
      {(title || right) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {typeof title === "string" ? <h2 className="text-[15px] font-semibold">{title}</h2> : title}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "brand" | "outline" | "ghost" | "danger"; size?: "sm" | "md" };
export function Button({ variant = "outline", size = "md", className, ...rest }: BtnProps) {
  const v = {
    primary: "bg-accent text-white hover:brightness-110 border-accent",
    brand: "bg-brand text-white hover:bg-brand-dark border-brand",
    outline: "bg-white text-ink border-line hover:bg-canvas",
    ghost: "bg-transparent border-transparent text-muted hover:text-ink hover:bg-canvas",
    danger: "bg-white text-brand border-brand/40 hover:bg-brand/5",
  }[variant];
  const s = size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-9 px-3.5 text-[12px]";
  return (
    <button
      {...rest}
      className={cx("inline-flex items-center justify-center gap-1.5 rounded-lg border font-semibold transition disabled:cursor-not-allowed disabled:opacity-45", v, s, className)}
    />
  );
}

export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: "gray" | "green" | "red" | "amber" | "purple" | "blue" }) {
  const t = {
    gray: "bg-canvas text-muted",
    green: "bg-emerald-50 text-emerald-700",
    red: "bg-red-50 text-red-700",
    amber: "bg-amber-50 text-amber-700",
    purple: "bg-accent-soft text-accent",
    blue: "bg-sky-50 text-sky-700",
  }[tone];
  return <span className={cx("inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold", t)}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = ({ paid: "green", failed: "red", refunded: "gray", partially_refunded: "amber", pending: "blue" } as const)[status as "paid"] ?? "gray";
  return <Badge tone={tone}>{status.replace("_", " ").toUpperCase()}</Badge>;
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx("inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent", className)} />;
}

// Syntax colours: keys gold, strings green, numbers blue, booleans/null purple, punctuation light grey.
const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function highlightJson(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(JSON_TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        out.push(<span key={i++} className="text-[#f0b429]">{m[1]}</span>, m[2]);
      } else {
        out.push(<span key={i++} className="text-[#8fd16a]">{m[1]}</span>);
      }
    } else if (m[3] !== undefined) {
      out.push(<span key={i++} className="text-[#c792ea]">{m[3]}</span>);
    } else {
      out.push(<span key={i++} className="text-[#7fb8ff]">{m[4]}</span>);
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Json({ value, className }: { value: unknown; className?: string }) {
  const text = JSON.stringify(value, null, 2) ?? "undefined";
  return <pre className={cx("json scroll-thin max-h-96 overflow-auto rounded-lg bg-[#0f1424] p-3 text-[#e6e9f0]", className)}>{highlightJson(text)}</pre>;
}

export function CopyText({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title="Copy"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
      className={cx("font-mono text-[11px] text-ink underline decoration-dotted underline-offset-2 hover:text-accent", className)}
    >
      {done ? "copied ✓" : text}
    </button>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1", className)}>
      <span className="label-caps">{label}</span>
      {children}
    </label>
  );
}

export const inputCls = "h-9 rounded-lg border border-line bg-white px-2.5 text-[12px] outline-none focus:border-accent";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className={cx("max-h-[90vh] w-full overflow-auto rounded-2xl bg-white p-5 shadow-xl scroll-thin", wide ? "max-w-3xl" : "max-w-lg")} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          <Button variant="ghost" size="sm" onClick={onClose}>
            ✕
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Notice({ tone = "amber", children }: { tone?: "amber" | "red" | "green" | "blue"; children: ReactNode }) {
  const t = {
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    red: "border-red-200 bg-red-50 text-red-800",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    blue: "border-sky-200 bg-sky-50 text-sky-800",
  }[tone];
  return <div className={cx("rounded-lg border px-3 py-2 text-[12px]", t)}>{children}</div>;
}
