#!/usr/bin/env node
// Commits a few changed files to the repository in one commit, on top of what is there.
// Unlike publish.mjs it keeps everything else, including the crawl history.
//
//   GH_TOKEN=<token> node index/tools/push-files.mjs <owner>/<repo> "<message>" <path> [<path> ...]
//
// Paths are relative to this folder's parent (the repository root), with forward
// slashes. The token is read from GH_TOKEN only, needs Contents read and write on the
// one repository, and is never written or printed.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [slug, message, ...paths] = process.argv.slice(2);
const token = process.env.GH_TOKEN;
if (!slug || !message || !paths.length || !token) {
  console.error('Usage: GH_TOKEN=<token> node index/tools/push-files.mjs <owner>/<repo> "<message>" <path> [<path> ...]');
  process.exit(2);
}

/** Call the GitHub API and return the parsed body. */
async function api(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "pinned-publish" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${data.message || ""}`);
  return data;
}

const repo = await api("GET", `/repos/${slug}`);
const head = await api("GET", `/repos/${slug}/git/ref/heads/${repo.default_branch}`);
const parent = await api("GET", `/repos/${slug}/git/commits/${head.object.sha}`);
const tree = [];
for (const path of paths) {
  const blob = await api("POST", `/repos/${slug}/git/blobs`, { content: readFileSync(join(root, path)).toString("base64"), encoding: "base64" });
  tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
}
const newTree = await api("POST", `/repos/${slug}/git/trees`, { base_tree: parent.tree.sha, tree });
const commit = await api("POST", `/repos/${slug}/git/commits`, { message, tree: newTree.sha, parents: [head.object.sha] });
await api("PATCH", `/repos/${slug}/git/refs/heads/${repo.default_branch}`, { sha: commit.sha });
console.log(`Committed ${paths.length} files to ${slug} (${commit.sha.slice(0, 7)}).`);
