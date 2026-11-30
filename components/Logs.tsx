"use client";
import { useCallback, useEffect, useState } from "react";
import { api, fmtDate } from "@/lib/format";
import { useApp } from "./context";
import { Badge, Button, Card, cx, inputCls, Json, Spinner } from "./ui";

type Log = {
  id: number;
  order_id: string | null;
  env: string | null;
  service: string;
  method: string;
  url: string;
  status: number | null;
  duration_ms: number | null;
  request_json: string | null;
  response_json: string | null;
  created_at: string;
};

export default function Logs({ initialOrderId }: { initialOrderId?: string }) {
  const { env } = useApp();
  const [orderId, setOrderId] = useState(initialOrderId ?? "");
  const [service, setService] = useState("");
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ env });
    if (orderId.trim()) q.set("orderId", orderId.trim());
    if (service) q.set("service", service);
    setLogs(await api<Log[]>(`/api/logs?${q}`));
  }, [env, orderId, service]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Card
      title={`API Logs · ${env.toUpperCase()}`}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <input className={cx(inputCls, "w-56")} placeholder="Filter by order ID" value={orderId} onChange={(e) => setOrderId(e.target.value)} />
          <select className={inputCls} value={service} onChange={(e) => setService(e.target.value)}>
            <option value="">All services</option>
            <option value="stripe">Stripe</option>
            <option value="worldpay">Worldpay</option>
            <option value="stripe-webhook">Stripe webhook</option>
          </select>
          <Button onClick={load}>↻ Refresh</Button>
          {confirmClear ? (
            <>
              <Button
                variant="brand"
                onClick={async () => {
                  await api("/api/logs", { method: "DELETE" });
                  setConfirmClear(false);
                  load();
                }}
              >
                Delete all logs
              </Button>
              <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => setConfirmClear(true)}>Clear</Button>
          )}
        </div>
      }
    >
      {!logs ? (
        <Spinner />
      ) : logs.length === 0 ? (
        <div className="py-10 text-center text-muted">No log entries.</div>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {logs.map((l) => (
            <div key={l.id}>
              <button onClick={() => setOpen(open === l.id ? null : l.id)} className="flex w-full flex-wrap items-center gap-3 py-2 text-left hover:bg-canvas">
                <span className="w-36 shrink-0 text-[11px] text-muted">{fmtDate(l.created_at)}</span>
                <Badge tone={l.service === "stripe" ? "purple" : l.service === "worldpay" ? "blue" : "gray"}>{l.service.toUpperCase()}</Badge>
                <span className="w-12 font-mono text-[11px] font-bold">{l.method}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{l.url}</span>
                <Badge tone={!l.status ? "red" : l.status < 300 ? "green" : l.status < 500 ? "amber" : "red"}>{l.status ?? "ERR"}</Badge>
                <span className="w-14 text-right text-[11px] text-muted">{l.duration_ms != null ? `${l.duration_ms}ms` : ""}</span>
                <span className="w-44 truncate text-right font-mono text-[10.5px] text-muted">{l.order_id ?? ""}</span>
              </button>
              {open === l.id && (
                <div className="grid gap-3 pb-3 lg:grid-cols-2">
                  <div>
                    <div className="label-caps mb-1">Request</div>
                    <Json value={l.request_json ? JSON.parse(l.request_json) : null} />
                  </div>
                  <div>
                    <div className="label-caps mb-1">Response</div>
                    <Json value={l.response_json ? JSON.parse(l.response_json) : null} />
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
