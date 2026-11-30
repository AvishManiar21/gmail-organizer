# The Gmail Organizer sheet

Your copy of the sheet controls everything. It has four tabs, and their names must stay exactly `Rules`, `Cleanup`, `Never trash` and `Settings`. You can reorder the columns, but keep the header row's wording. Capital letters don't matter anywhere.

## Rules

One row per rule. Rows are checked **top to bottom, and the first row that matches wins**. Mail that matches no row is left alone in your inbox.

| Column | What to write | Example |
|---|---|---|
| Name | Anything. It shows up in run results. | `Job alerts` |
| From | Senders, separated by commas. A domain also matches its subdomains; `@amazon.com` works the same as `amazon.com`. A full address matches only that address. `me` = mail sent from your own address (fill in `My email` in Settings, or the row does nothing and is listed under `sheetProblems`). Leave it empty to match any sender. | `linkedin.com, jobs@company.com` |
| Subject has | Words or phrases, separated by commas. Matches if the subject contains any of them, inside longer words too (`refund` matches "Refunded"). Leave it empty to match any subject. | `order shipped, delivered` |
| Label | The Gmail label to add. Use `/` for nesting. Missing labels are created on the next run. Leave it empty for no label. Gmail's own labels (Inbox, Spam, Trash, Sent, Drafts, Starred, Important, Unread) can't be used. | `Shopping/Orders` |
| Keep in inbox | `yes` keeps the mail in the inbox; `no` archives it. Empty means `yes`. | `no` |
| On | `no` skips the row without deleting it. Empty means `yes`. | `yes` |

A row needs **From**, **Subject has**, or both. With both filled in, both have to match: the sender from the list *and* one of the subject words.

### Good habits

- Keep **safe rules first**: security codes, refunds, payment problems, people you never want archived. A rule lower down can't override them.
- Give **Keep in inbox = yes** rules a Label. Cleanup then never trashes that mail, even if it sits in the Promotions tab.
- To keep someone's mail in the inbox no matter what, add a row near the top: their address in **From**, `Keep in inbox = yes`.
- Use the shortest sender that is still specific. `amazon.com` covers all Amazon mail; `marketing.amazon.com` covers only that part.

### Common mistakes

| Mistake | What happens | Fix |
|---|---|---|
| `amazon` instead of `amazon.com` | Matches nothing | Write the whole domain |
| A broad rule above a specific one | The broad rule wins | Move the specific row up |
| `Keep in inbox = maybe` | The mail stays in the inbox (the safe choice) and the row is listed under `sheetProblems` in the run result | Use `yes` or `no` |
| `me` in From with `My email` empty | The row matches nothing and is listed under `sheetProblems` | Fill in `My email` on the Settings tab |
| Renaming a tab | The run stops: "The sheet needs four tabs…" | Change the name back |

## Cleanup

Old mail that may be moved to **Trash** (not deleted: Gmail keeps Trash for 30 days). Only rows with `On = yes` count. Every row starts off.

| Column | What to write | Example |
|---|---|---|
| Label | A Gmail label, or one of Gmail's tabs: `Promotions`, `Social`, `Updates`, `Forums` | `Careers/Job Alerts` |
| Older than | A number with days, months or years | `3 months`, `1 year`, `10 days` |
| On | `yes` / `no`. Empty counts as **off** here. | `yes` |

A label that doesn't exist in Gmail finds nothing; the Cleanup result lists it under `sheetProblems`.

## Never trash

One entry per row: a **label** (the labels nested under it are protected too) or a **sender** (domain or address). Mail matching any entry is never trashed by Cleanup. A label Gmail doesn't have protects nothing, so the Cleanup result lists it under `sheetProblems`.

Some protections are always on, whatever the sheet says:
- starred, sent and draft mail;
- receipts and order confirmations;
- everything a `Keep in inbox = yes` rule would keep.

## Settings

| Setting | Meaning |
|---|---|
| My email | Your Gmail address. Used for `me` in the From column. |
| Cleanup dry run | `yes` = Cleanup only counts what it would trash. `no` = it moves mail to Trash. |
| Backlog covers | `all mail` or `inbox only`. Used by **Sort old mail**. |
| Backlog run | Any text, such as `1`. Change it, for example to `2`, to make **Sort old mail** start over from today after you've edited rules. |
