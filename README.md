# Gmail Organizer for n8n

Sorts your Gmail every morning by rules you write in a Google Sheet. No code needed.

Each email that matches a rule gets a label, such as `Shopping/Orders` or `Careers/Job Alerts`. It is then either archived or kept in your inbox. What's left in your inbox is what needs you: real people, security codes, refunds, payment problems, and anything no rule recognises. Nothing is ever deleted unless you switch on Cleanup, and even then it only goes to Trash, where Gmail keeps it for 30 days.

| Before | After |
|---|---|
| 300 unread a week: order updates, deals, job alerts, newsletters, a few real emails | The few real emails. Everything else is filed under labels you can still open any time. |

It runs on your own n8n with your own Google sign-in. Your mail never goes to anyone else.

## What's in here

| File | What it is |
|---|---|
| `workflows/dist/daily-sort.json` | Sorts new mail every day at 9:30 AM |
| `workflows/dist/sort-old-mail.json` | Sorts the mail you already have, 500 emails every 10 minutes, until done |
| `workflows/dist/cleanup.json` | Moves old mail you choose to Trash (you click to run it; dry run by default) |
| `template/*.csv` | The four tabs of the template sheet, in case the template link ever stops working |
| `docs/sheet-guide.md` | Every column of the sheet explained, with examples |

## Setup (about 30 minutes, once)

### 1. Get n8n running

- **Already have n8n?** Skip this step. Version 2 or newer is needed.
- **New to n8n?** Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), download this project, open a terminal in its folder and run `docker compose up -d`. n8n then runs at **http://localhost:5678** and starts again by itself after a restart. Open it and create your n8n account.

n8n has to be running at 9:30 AM for the daily sort. If your computer is off at 9:30, start the Daily sort by hand later (step 6).

### 2. Copy the template sheet

Open the template sheet: **[Gmail Organizer template](https://docs.google.com/spreadsheets/d/1WDYeQHNJNX2YcEMOhhFOkFu9hsQ0ub-rbXXROZtbCpc/copy)**. Google asks whether to make a copy: choose **Make a copy**. Keep the four tab names exactly as they are: `Rules`, `Cleanup`, `Never trash`, `Settings`.

On the **Settings** tab, put your Gmail address next to `My email`.

Keep the copy's link handy. It's the address in your browser, starting with `https://docs.google.com/spreadsheets/d/`.

### 3. Create your own Google sign-in

Google only lets an app read your Gmail if you create the app yourself. That sounds bigger than it is.

1. Go to **console.cloud.google.com** and create a project, named for example `Gmail Organizer`.
2. Go to **APIs & Services → Library**. Enable the **Gmail API**, then search again and enable the **Google Sheets API**.
3. Go to **OAuth consent screen** (or **Google Auth Platform**):
   - Choose **External**, give it a name and your email.
   - Under **Test users**, add your own Gmail address.
   - Leave it in **Testing**.
4. Go to **Credentials → Create credentials → OAuth client ID**:
   - Type: **Web application**.
   - Under **Authorised redirect URIs**, add `http://localhost:5678/rest/oauth2-credential/callback`. If your n8n is at another address, copy the exact URL that n8n shows in step 4 below.
   - Click **Create** and keep the **Client ID** and **Client secret**.

### 4. Connect n8n to Google

In n8n, open **Credentials → Add credential → Google OAuth2 API** and fill it in:

- **Name:** exactly `Google account`. The workflows find your sign-in by this name.
- **Client ID** and **Client secret** from step 3.
- **Scope:** paste this line:
  ```
  https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.labels https://www.googleapis.com/auth/spreadsheets.readonly
  ```
- Click **Sign in with Google**. Google warns that the app isn't verified: it's your own app, so choose **Continue**. Then click **Save**.

### 5. Import the three workflows

For each file in `workflows/dist/`:

1. In n8n, choose **Create workflow → ⋯ menu → Import from file**.
2. Open the node called **Your sheet link** and replace `PASTE YOUR GOOGLE SHEET LINK HERE` with your sheet's link from step 2.
3. Click **Save**.

The Google nodes pick up your `Google account` credential by its name. If one shows a warning, open it and choose `Google account`.

### 6. Try it, then switch it on

1. Open the **Daily sort** workflow and look at the **Run now** node. Copy its production URL and add `?dryRun=true` to the end, like `http://localhost:5678/webhook/gmail-organizer-daily-sort?dryRun=true`.
2. Turn the workflow **Active** (top right), then open that URL in your browser.
3. You get a summary of what *would* happen: how many emails, how many archived, and which labels. Nothing in Gmail changes on a dry run.
4. Happy with it? It now runs every day at 9:30 AM. To run it right away, open the same URL without `?dryRun=true`.

The first real run creates any labels your sheet names, including nested ones, if they don't exist yet.

## Changing what happens to your mail

Edit the **Rules** tab. Each row is one rule, and rows are checked top to bottom; the first match wins. Changes count from the next run. Nothing needs to be re-imported.

| Name | From | Subject has | Label | Keep in inbox | On |
|---|---|---|---|---|---|
| Orders | amazon.com, ups.com | | Shopping/Orders | no | yes |
| Security codes | | verification code, sign-in | Security | yes | yes |

- **From**: senders separated by commas. `amazon.com` also covers `email.amazon.com`. `me` means mail you sent yourself.
- **Subject has**: words or phrases separated by commas. A rule matches if the subject contains any of them.
- Keep the safe rules (security, refunds, money problems) at the **top**, so a store's "payment declined" email isn't archived by its store rule further down.

See [docs/sheet-guide.md](docs/sheet-guide.md) for every column and common mistakes.

## Sorting the mail you already have

Turn on the **Sort old mail** workflow. Every 10 minutes it sorts the next 500 emails, working backwards from today, until it reaches your oldest mail. Then it does nothing until you ask again. Large mailboxes take a few hours; you can follow progress under **Executions**.

- `Backlog covers` on the Settings tab: `all mail`, or `inbox only` (faster; re-sorts only what's still in your inbox).
- After adding rules, change `Backlog run` (for example from `1` to `2`) to start over from today.
- Turn the workflow off when it's done, if you like. It's harmless to leave it on.
- Let the schedule run it. Clicking **Execute workflow** in the editor sorts 500 emails but doesn't save its place (n8n saves progress only for scheduled and link runs), so the next run starts from the same spot.

## Cleanup: clearing out old clutter (optional)

The **Cleanup** tab lists old mail that may go to Trash, for example job alerts older than 3 months. Every row starts **off**.

1. Set the rows you want to `On = yes`. An empty On counts as off.
2. Open the **Cleanup** workflow in n8n and click **Execute workflow**. With `Cleanup dry run = yes` (the default) you only get counts. Click the last node, **Report**, to see them.
3. When the counts look right, set `Cleanup dry run` to `no` and click **Execute workflow** again.

Cleanup never runs on its own and has no web link, so it only ever runs when you click.

Never trashed, whatever the sheet says:
- starred, sent and draft mail;
- receipts and order confirmations;
- anything a **Keep in inbox = yes** rule would keep: its label (and the labels nested under it), its senders and its subject words. Gmail searches subjects by whole words, so give your keep rules a **Label**: the label protects the mail even when a word only appears inside a longer one;
- everything on the **Never trash** tab.

## Questions

**Google asks me to sign in again every week.** That's how Google treats apps in Testing mode. Open the `Google account` credential in n8n and click **Sign in with Google** again. Your workflows don't change.

**How do I undo?** Archived mail is under **All Mail** and still has its label. Remove the label or move it back to the inbox. Trashed mail stays in **Trash** for 30 days; select it and choose **Move to Inbox**.

**A run failed.** Open the workflow's **Executions**. Problems with the sheet (wrong link, missing tab, no permission) stop the run before Gmail is touched, with a message saying what to fix. Network hiccups are retried 5 times. Rows the sheet couldn't read are listed in the run's result under `sheetProblems`.

**Is it safe?** It runs only on your n8n, with your own Google app. It can add labels, archive, and (only Cleanup, only if you switch it on) move mail to Trash. It never deletes mail permanently and never sends email.

## For developers

The rule engine and helpers live in `src/` and are unit-tested (`npm test`). `npm run build` embeds them into the workflow files in `workflows/dist/`. Please commit the rebuilt files with your change.

## Licence

MIT. See [LICENSE](LICENSE).
