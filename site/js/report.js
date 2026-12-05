// The monthly change report: groups the change feed by month and draws it.
import { Catalog } from "./catalog.js";

export class Report {
  /**
   * Group changes by month, newest month first.
   *
   * :param changes: The change feed entries.
   * :param includeOwn: Also keep this project's own networks and test fixtures.
   * :return: A list of {month, changes, networks, opened}, where month is "YYYY-MM".
   */
  static byMonth(changes, includeOwn = false) {
    const months = new Map();
    for (const change of changes) {
      const own = change.fixture || change.ours || /TEST FIXTURE/.test(change.name || "");
      if (own && !includeOwn) continue;
      const month = String(change.at).slice(0, 7);
      if (!months.has(month)) months.set(month, []);
      months.get(month).push({ ...change, own });
    }
    return [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => ({
      month,
      changes: list,
      networks: new Set(list.map((change) => change.networkUrl)).size,
      opened: list.filter((change) => change.opened).length,
    }));
  }

  /**
   * A month's name.
   *
   * :param month: "YYYY-MM".
   * :return: Such as "December 2026".
   */
  static monthName(month) {
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${names[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  }

  /** Load the data and draw the page. */
  static async start() {
    Report.catalog = await Catalog.load(new URL("../data/", import.meta.url));
    document.querySelector("#crawled-at").textContent = Report.catalog.generatedAt ? new Date(Report.catalog.generatedAt).toUTCString() : "never";
    document.querySelector("#show-fixtures").addEventListener("change", Report.render);
    Report.render();
  }

  /** Draw the months. */
  static render() {
    const includeOwn = document.querySelector("#show-fixtures").checked;
    const months = Report.byMonth(Report.catalog.changes, includeOwn);
    const box = document.querySelector("#months");
    box.replaceChildren();
    document.querySelector("#report-empty").hidden = months.length > 0;
    const make = (tag, text, className = "") => {
      const node = document.createElement(tag);
      node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    for (const month of months) {
      const card = make("section", "", "card");
      card.style.marginTop = "20px";
      card.append(make("h2", Report.monthName(month.month)));
      card.append(make("p", `${month.changes.length} ${month.changes.length === 1 ? "change" : "changes"} on ${month.networks} ${month.networks === 1 ? "network" : "networks"}. ${month.opened} opened a new way out.`));
      const list = make("ul", "", "pins");
      for (const change of month.changes) {
        const item = document.createElement("li");
        if (change.opened) item.dataset.state = "changed";
        if (change.own) item.append(make("span", change.ours ? "this project " : "test fixture ", "host"));
        item.append(make("strong", change.name || change.networkUrl), make("span", ` ${change.networkUrl}`, "mono small"));
        item.append(make("span", ` ${change.at.slice(0, 10)}: ${(change.notes || []).join("; ") || "definition edited"}. `));
        item.append(make("span", `${change.from.slice(0, 8)} → ${change.to.slice(0, 8)}`, "mono small"));
        list.append(item);
      }
      card.append(list);
      box.append(card);
    }
  }
}

if (typeof document !== "undefined") {
  await Report.start();
}
