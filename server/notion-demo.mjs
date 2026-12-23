// A made-up Notion for the demo and the selftests: the same row shapes the Notion view query returns, with invented
// ids, people and topics. The demo never calls Notion; nothing here is real.
const id = (n) => `00000000000040008000${String(n).padStart(12, "0")}`;
const url = (n) => `https://www.notion.so/example/${id(n)}`;
export const ME = "11111111-2222-4333-8444-555555555555", TEAMMATE = "99999999-8888-4777-8666-555555555555";
const gh = (n) => `https://github.com/octo-org/storefront/issues/${n}`;
export const demoConfig = (extra = {}) => ({ notion: {
  on: true, write: true, owner: { notionUser: `user://${ME}`, github: "you" }, modules: ["Checkout", "Images"], repos: ["octo-org/storefront"],
  requests: { view: "view://requests", dataSource: "collection://requests" }, plan: { view: "view://plan", readOnly: false }, releases: { view: "view://releases" }, ...extra } });
// Releases relative to "today" so the demo always has a shipped one and two planned ones on the 1st and the 15th.
export function demoRows(today = new Date().toISOString().slice(0, 10)) {
  const [y, m, d] = today.split("-").map(Number), at = (yy, mm, dd) => { const t = new Date(Date.UTC(yy, mm - 1, dd)); return t.toISOString().slice(0, 10); };
  const last = d > 15 ? at(y, m, 15) : at(y, m, 1), next1 = d > 15 ? at(y, m + 1, 1) : at(y, m, 15), next2 = d > 15 ? at(y, m + 1, 15) : at(y, m + 1, 1);
  const name = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const releases = [
    { url: url(1), Release: name(last), "date:Date:start": last, Status: "Shipped" },
    { url: url(2), Release: name(next1), "date:Date:start": next1, Status: "Planning" },
    { url: url(3), Release: name(next2), "date:Date:start": next2, Status: "Planning" },
  ];
  const plan = [
    { url: url(10), Topic: "Discount codes count in the order total", Module: "Checkout", Status: "In review", Assignee: JSON.stringify([`user://${ME}`]), Release: "[]", "GitHub issue": gh(412), Request: JSON.stringify([url(20)]) },
    { url: url(11), Topic: "Serve smaller images on phones", Module: "Images", Status: "In progress", Assignee: JSON.stringify([`user://${ME}`]), Release: JSON.stringify([url(3)]), "GitHub issue": gh(421), Request: "[]" },
    { url: url(12), Topic: "Gift cards at checkout", Module: "Checkout", Status: "Planned", Assignee: "[]", Release: "[]", "GitHub issue": null, Request: JSON.stringify([url(23)]) },
    { url: url(13), Topic: "Teammate's shipping labels", Module: "Shipping", Status: "In review", Assignee: JSON.stringify([`user://${TEAMMATE}`]), Release: "[]", "GitHub issue": gh(436), Request: "[]" },
  ];
  const requests = [
    { url: url(20), Topic: "Order total ignores my discount code", Status: "In progress", Assignee: "[]", "userDefined:ID": "REQ-20", Updated: "2026-12-01T10:00:00Z" },
    { url: url(21), Topic: "Search box is slow on long lists", Status: "Planned", Assignee: JSON.stringify([`user://${ME}`]), "userDefined:ID": "REQ-21", Updated: "2026-12-02T10:00:00Z" },
    { url: url(22), Topic: "Orders table: add a CSV export", Status: "Untriaged", Assignee: JSON.stringify([`user://${ME}`]), "userDefined:ID": "REQ-22", Updated: "2026-12-03T10:00:00Z" },
    { url: url(23), Topic: "Pay with a gift card", Status: "Untriaged", Assignee: "[]", "userDefined:ID": "REQ-23", Updated: "2026-12-04T10:00:00Z" },
  ];
  const pages = {
    [id(20)]: { text: `Buyers see the full price after typing a code.\n[Storefront #412](${gh(412)}) · [PR 1188](https://github.com/octo-org/storefront/pull/1188)`, updated: requests[0].Updated },
    [id(21)]: { text: `Typing in the filter box lags.\n[Storefront #433](${gh(433)})`, updated: requests[1].Updated },
    [id(22)]: { text: "Dealers want a CSV of their orders. No issue yet.", updated: requests[2].Updated },
    [id(23)]: { text: "Gift cards at checkout. No issue yet.", updated: requests[3].Updated },
  };
  return { rows: { releases, plan, requests }, pages };
}
export function demoNotion(today) {
  const { rows, pages } = demoRows(today);
  return { rows, pages, facts: {}, newIssues: [{ key: "octo-org/storefront#409", url: gh(409), title: "Orders table: add CSV export", labels: [] }, { key: "octo-org/storefront#418", url: gh(418), title: "Emails: plain-text fallback for receipts", labels: ["bug"] }] };
}
export const demoIds = { id, url };
