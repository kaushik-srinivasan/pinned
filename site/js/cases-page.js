// The cases page: draws the diff view from the committed crawl record (data/drift.json).
import { DiffView } from "./diff-view.js";

async function start() {
  const report = await (await fetch(new URL("../data/drift.json", import.meta.url), { cache: "no-store" })).json();
  document.querySelector("#diff-view").innerHTML = DiffView.html(report.days);
}

start().catch(() => { /* the prerendered copy stays on the page */ });
