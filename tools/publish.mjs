#!/usr/bin/env node
// Publishes this folder (index/) to a GitHub repository in one commit, through the
// GitHub API. It needs no local git.
//
//   GH_TOKEN=<token> node index/tools/publish.mjs <owner>/<repo> ["commit message"]
//
// The token is read from the GH_TOKEN environment variable only. It is never written to
// disk or printed. Use a short-lived fine-grained token limited to the one repository,
// with Contents, Workflows, Pages and Administration set to read and write, and delete
// it afterwards. The repository must exist and have at least one commit (create it with
// a README). The script also turns on GitHub Pages with GitHub Actions as the source.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [slug, message = "Publish Pinned"] = process.argv.slice(2);
const token = process.env.GH_TOKEN;
if (!slug || !token) {
  console.error("Usage: GH_TOKEN=<token> node index/tools/publish.mjs <owner>/<repo> [message]");
  process.exit(2);
}
const SKIP = new Set(["node_modules", ".git"]);

/** Call the GitHub API and return the parsed body. */
async function api(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "pinned-publish" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const error = new Error(`${method} ${path}: HTTP ${response.status} ${data.message || ""}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/** Every file under a folder, as paths relative to the root with forward slashes. */
function walk(folder, found = []) {
  for (const name of readdirSync(folder)) {
    if (SKIP.has(name)) continue;
    const path = join(folder, name);
    if (statSync(path).isDirectory()) walk(path, found);
    else found.push(relative(root, path).split("\\").join("/"));
  }
  return found;
}

const repo = await api("GET", `/repos/${slug}`);
const branch = repo.default_branch;
const head = await api("GET", `/repos/${slug}/git/ref/heads/${branch}`);
const files = walk(root);
const tree = [];
for (const path of files) {
  const blob = await api("POST", `/repos/${slug}/git/blobs`, { content: readFileSync(join(root, path)).toString("base64"), encoding: "base64" });
  tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
}
// No base_tree: the commit holds exactly this folder.
const newTree = await api("POST", `/repos/${slug}/git/trees`, { tree });
const commit = await api("POST", `/repos/${slug}/git/commits`, { message, tree: newTree.sha, parents: [head.object.sha] });
await api("PATCH", `/repos/${slug}/git/refs/heads/${branch}`, { sha: commit.sha });
console.log(`Published ${files.length} files to ${slug}@${branch} (${commit.sha.slice(0, 7)}).`);

try {
  await api("POST", `/repos/${slug}/pages`, { build_type: "workflow" });
  console.log("GitHub Pages turned on, source: GitHub Actions.");
} catch (error) {
  if (error.status === 409) console.log("GitHub Pages was already on.");
  else console.log(`Could not turn on GitHub Pages (${error.message}). Set Settings > Pages > Source to GitHub Actions.`);
}
