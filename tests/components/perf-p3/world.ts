import type { ReactNode } from "react";

// Shared fakes for the perf-p3 tests: a fake data source in which every read
// costs one fixed "step" of virtual time, and a driver that counts how many
// steps in a row a page needs. Nothing here uses real timers for the delay,
// so the counts are exact (not timings).

export type Call = { name: string; args: unknown[] };

export const calls: Call[] = [];
export const data: Record<string, unknown> = {};
let waiting: (() => void)[] = [];

export function resetWorld(): void {
  calls.length = 0;
  for (const k of Object.keys(data)) delete data[k];
  waiting = [];
  for (const m of memoStores) m.clear();
}

/** One fake read: logged when it STARTS, answers after one step; an Error in data[name] makes it reject. */
export function read<T = unknown>(name: string, ...args: unknown[]): Promise<T> {
  calls.push({ name, args });
  return new Promise<void>((resolve) => waiting.push(resolve)).then(() => {
    const v = data[name];
    if (v instanceof Error) throw v;
    return v as T;
  });
}

export const names = (): string[] => calls.map((c) => c.name);
export const count = (name: string): number => calls.filter((c) => c.name === name).length;

/** Run a promise to the end and count the steps (rounds of "everything waiting finishes together"). */
export async function run<T>(p: Promise<T>): Promise<{ steps: number; ok: boolean; value?: T; error?: unknown }> {
  let settled = false;
  let ok = false;
  let value: T | undefined;
  let error: unknown;
  p.then(
    (v) => {
      settled = true;
      ok = true;
      value = v;
    },
    (e) => {
      settled = true;
      error = e;
    },
  );
  let steps = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 0)); // let every microtask chain finish
    if (settled) break;
    if (waiting.length === 0) throw new Error("run(): nothing is waiting and the promise has not settled");
    steps++;
    const now = waiting;
    waiting = [];
    now.forEach((r) => r());
  }
  for (const m of memoStores) m.clear(); // the request is over: nothing is kept for the next one
  return { steps, ok, value, error };
}

// react's cache() is a pass-through outside a server render. Tests that count
// shared reads swap in a per-"request" memo (cleared by resetWorld).
const memoStores: Map<string, unknown>[] = [];
export function memoCache<F extends (...a: never[]) => unknown>(fn: F): F {
  const store = new Map<string, unknown>();
  memoStores.push(store);
  return ((...args: unknown[]) => {
    const key = JSON.stringify(args);
    if (!store.has(key)) store.set(key, fn(...(args as never[])));
    return store.get(key);
  }) as unknown as F;
}

export function findAll(node: ReactNode, pred: (el: { type: unknown; props: Record<string, unknown> }) => boolean, out: { type: unknown; props: Record<string, unknown> }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => findAll(n, pred, out));
  else if (node && typeof node === "object" && "props" in node && "type" in node) {
    const el = node as unknown as { type: unknown; props: Record<string, unknown> };
    if (pred(el)) out.push(el);
    findAll(el.props.children as ReactNode, pred, out);
  }
  return out;
}

/** Drive a promise with the virtual clock and give back its value or throw its error. */
export async function settle<T>(p: Promise<T>): Promise<T> {
  const r = await run(p);
  if (!r.ok) throw r.error;
  return r.value as T;
}
