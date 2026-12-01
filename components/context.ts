"use client";
import { createContext, useContext } from "react";
import type { Customer, DeliveryMethod, Env, Mode, Preset, Product } from "@/lib/types";

export type EnvInfo = { secretSet: boolean; publishableSet: boolean; live: boolean; usable: boolean; publishableKey: string; orders: number };

export type Bootstrap = {
  presets: Preset[];
  customers: Customer[];
  products: Product[];
  deliveries: DeliveryMethod[];
  envs: Record<Env, EnvInfo>;
  worldpay: { mode: string; mockResult: string; sandboxReady: boolean };
  webhookSecretSet: boolean;
};

export type AppState = {
  boot: Bootstrap;
  env: Env;
  mode: Mode;
  preset: Preset | undefined;
  currency: string;
  reload: () => Promise<void>;
  goTo: (tab: Tab, opts?: { orderId?: string }) => void;
};

export type Tab = "checkout" | "methods" | "transactions" | "logs" | "settings";

export const AppCtx = createContext<AppState | null>(null);

export function useApp() {
  const v = useContext(AppCtx);
  if (!v) throw new Error("AppCtx missing");
  return v;
}
