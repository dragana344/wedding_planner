import { setTimeout as wait } from "node:timers/promises";

/**
 * One request to Storage, tried again when it fails: a line that drops once
 * must not end a backup or a restore. After the third time: its error, by name.
 * @template T
 * @param {string} name
 * @param {() => PromiseLike<{ data: T, error: null } | { data: null, error: Error }>} request
 * @returns {Promise<T>}
 */
export async function threeTries(name, request) {
  for (let left = 2; ; left -= 1) {
    const { data, error } = await request();
    if (!error) return data;
    if (left === 0) throw new Error(`${name}: ${error.message}`);
    await wait(Number(process.env.RETRY_MS ?? 2000));
  }
}
