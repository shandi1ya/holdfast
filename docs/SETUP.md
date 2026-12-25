# Setting up Holdfast

This guide needs no coding. For a quick start from a terminal, see the [README](../README.md#run-it-locally).

## Run it on your computer

1. **Install Node.js 22.16 or newer** (one time). Go to https://nodejs.org, download the **LTS** version and install it with the default options.
2. **Get the code.** On the [repository page](https://github.com/shandi1ya/holdfast), click **Code → Download ZIP** and unzip it anywhere, for example your Desktop.
3. Run `npm ci --ignore-scripts` in the project folder after downloading or updating it. **Start it**
   - **Windows:** open the `scripts` folder and double-click `start-windows.bat`
   - **Mac:** open the `scripts` folder, right-click `start-mac.command` → Open (the first time macOS asks you to confirm)
   - **Any computer:** open a terminal in this folder and type `npm start`
4. Open **http://localhost:3000** in your browser.
5. Click **Log in**, then pick a demo account (password `demo123` for all of them). Use the account menu at the bottom left to switch between client, freelancer, arbitrator and admin, and see the same contract from each side.
6. Use **+1 day / +1 week** on the demo clock to fast-forward. Review windows and inactivity limits take days, and the clock lets you watch auto-release and abandonment happen in seconds.

To stop the app, close the black window (or press Ctrl+C in it). To start over with fresh data, delete the `data` folder.

To put it online, follow [DEPLOY.md](DEPLOY.md).

## Turn on Google sign-in (optional, about 10 minutes)

These instructions cover a Node backend. For the browser-only Vercel demo, follow [Google setup for the static demo](DEPLOY.md#google-for-the-static-demo). Only the public web client ID belongs in a static build.

The "Continue with Google" button works once you give Holdfast a free Google **client ID**. Only you can create one, because it's tied to your Google account.

1. Go to **https://console.cloud.google.com** and sign in with your Google account.
2. At the top, click the project picker → **New project**. Name it `Holdfast`, then **Create**, and make sure it's selected.
3. In the left menu open **APIs & Services → OAuth consent screen** (Google may call it **Google Auth Platform → Branding**). Choose **External**, enter the app name `Holdfast`, your email as the support and developer contact, and save. While the app is in **Testing**, add your own Gmail (and any friends who'll try it) under **Audience → Test users**.
4. Open **APIs & Services → Credentials** (or **Google Auth Platform → Clients**) → **Create credentials → OAuth client ID**.
   - Application type: **Web application**
   - **Authorized redirect URIs** → Add URI → `http://localhost:3000/auth/google/callback` (type it exactly)
   - Click **Create**. Google shows a **Client ID** and a **Client secret**.
5. In the Holdfast folder, make a copy of **`.env.example`** and name the copy **`.env`**. Open it in Notepad (or TextEdit) and paste the two values after the `=` signs:
   ```
   GOOGLE_CLIENT_ID=1234-abcd.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxx
   ```
6. Restart Holdfast. The black window now says **Google sign-in: ON**, and the button works.

Keep the secret private: never share or upload the `.env` file. If you later put Holdfast online at a real address, set `PUBLIC_URL` in `.env` to that address and add `https://your-address/auth/google/callback` as another redirect URI in Google.

How it stays secure: the server checks a random "state" value to block forged sign-ins, and a private cookie makes sure Google's reply is only accepted in the browser that started the sign-in. It then verifies Google's signed ID token: Google's signature, that it was made for *your* app, that it isn't expired, and that Google has verified the email. An existing account with the same email is linked automatically. New Google users choose client, freelancer or arbitrator before their account is created. The hosted demo page can't connect to Google, so there the button is shown greyed out.

## Try these scenarios

| Scenario | Steps |
|---|---|
| Normal job | Client creates a contract → freelancer accepts → client funds milestone 1 → freelancer submits → client approves (and funds the next one) |
| Client ghosts | Freelancer submits → switch to nobody and press **+1 week** → payment auto-releases; the client's trust score drops |
| Freelancer abandons | Client funds a milestone → advance nine days with no check-ins → freelancer is removed, the client gets the escrow back plus the deposit → client reassigns the work to Kabir, who gets the handover pack |
| Dispute | Client disputes a submission → both sides make offers → "Ask for evidence review" → reject it to send it to the jury → log in as Meera (arbitrator) and vote |
| Tamper-proof log | Open any contract → Records → Activity log → **Verify chain** |

## The rules, in one place

- Milestones are funded **in order**, into escrow, **before** work starts.
- **Fund-next rule:** a milestone's payment is released only once the next milestone is funded (or the client chooses to end the contract and pays the agreed cancellation fee).
- **"Done when" checklists** and a fixed number of **revision rounds** are agreed up front.
- **Review window** (default 7 days): client silence means auto-release.
- **Locked deliverables:** the client sees previews; full files and links unlock only on payment.
- **Freelancer deposit** (5% builder default, held at first funding) is returned at the end, forfeited to the client if the freelancer abandons funded work. Waived for freelancers with 3+ clean completions.
- **Heartbeat** (default 7 days): a warning at half-time, a final day of grace before removal. For the client: if they leave the next milestone unfunded that long, the freelancer can close the contract and collect the cancellation fee.
- **Handover pack:** all check-ins pass to the next freelancer.
- **Dispute ladder:** negotiation → automated evidence review (rule-based, explained point by point) → jury of arbitrators (median vote) → 48 hours to appeal → split payout or a new panel. Incomplete panels leave funds on hold.
- **Two-sided reputation:** freelancers are scored on on-time rate, completions and abandonments; clients on approval speed, ignored reviews and ghosting.
- **Tamper-evident log:** every event is SHA-256 hash-chained.

## Before this handles real money

Everything except real payments is built. The wallet still holds practice money. Before real money moves:
1. **A licensed escrow/payment partner.** In India, platforms must keep escrow funds with a licensed bank or payment aggregator (e.g. Cashfree Escrow, Castler). The wallet calls in `core.js` (`txn`) are where their API plugs in.
2. **KYC** for users who send or receive money, as the payment partner requires.
3. **Legal terms and a privacy policy** that make the deposit, auto-release, cancellation fee and arbitration enforceable. Talk to a lawyer.
4. **A professional security review** of the deployed site.
