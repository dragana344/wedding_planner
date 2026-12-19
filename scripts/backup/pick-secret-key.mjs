// Reads `supabase projects api-keys --reveal --output json` from stdin and
// prints the project's server key: a new sb_secret_ key when there is one,
// else the legacy service_role key. Never prints anything else of the input.
let input = "";
for await (const chunk of process.stdin) input += chunk;
let keys;
try {
  keys = JSON.parse(input);
} catch {
  console.error("The API keys answer is not JSON.");
  process.exit(1);
}
const list = Array.isArray(keys) ? keys : (keys?.keys ?? []);
const usable = (k) => typeof k?.api_key === "string" && /^[\w.-]+$/.test(k.api_key);
const key =
  list.find((k) => usable(k) && k.api_key.startsWith("sb_secret_")) ?? list.find((k) => usable(k) && k.name === "service_role");
if (!key) {
  console.error("No server key in the API keys answer.");
  process.exit(1);
}
process.stdout.write(key.api_key);
