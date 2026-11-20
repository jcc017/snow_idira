# Portal: landing page, End access, Employee Center

What requesters see. All pages are built by one script, `servicenow/background_scripts/30_build_portal.js`; Employee Center integration (section C) is manual configuration.

**Prerequisite:** [INSTALL.md](INSTALL.md) steps 1–11 (the End access page relies on the step 11 business rule).

---

## A. Build the pages

The script creates, in Global:

| Page | URL | Widget | What it shows |
|---|---|---|---|
| Privileged Access | `/sp?id=idira_access` | `idira-access-tiles` | One tile per catalog item the user may order, plus *View my requests* · *End access* links |
| End access | `/sp?id=idira_end_access` | `idira-end-access` | The user's live grants with an **End access now** button |

Both pages also work inside Employee Center (`/esc?id=…`).

**Prerequisites for the End access page**
- The `Idira - Revoke on RITM cancel` business rule exists (INSTALL step 11). The script warns if it doesn't.
- The ledger table is readable from global: **Idira Policy** table → **Application Access** → **Can read** ticked (the default).

**Steps**
1. `sys.scripts.do`, **in scope = global**, paste the whole script.
2. Run with `DRY_RUN = true`. On a first run expect `Idira app scope: <scope>`, `ledger table: …`, 12 creates (6 per page: widget, page, container, row, column, instance) and no warnings.
   - Scope or table not found: set `TARGET_SCOPE` or `LEDGER_TABLE` at the top of the script.
   - To build only the landing page, set `BUILD_END_ACCESS = false` (its *End access* link is then hidden).
3. Run with `DRY_RUN = false`. The log prints both URLs.
4. Open `/sp?id=idira_access`: three tiles (SIA VM, SIA DB, Cloud Console) and the two links. Tiles appear only for items the signed-in user may order.

**Changing the pages:** edit `IDIRA_PORTAL` in `tools/templates/30_build_portal.template.js` (titles, subtitles, tile order, Font Awesome 4 icons such as `fa-server`), run `npm run build && npm test`, then re-run the script. Tile item names must match the catalog spec; `npm test` checks this.

**Re-runs are safe.** Each page's layout is found through its widget instance, not by container name (ServiceNow renames containers on insert). If a page has extra copies of its widget, a run keeps the oldest and deletes the others — the dry run lists them as `delete …`.

## B. How End access works

1. The page lists the signed-in user's grants: ledger `state = active` **and** RITM still open.
2. **End access now** asks for an optional reason, then closes the RITM as **Closed Incomplete** with a work note (who, and the reason).
3. The async business rule `Idira - Revoke on RITM cancel` deletes the policy in Idira and marks the ledger `revoked`. The page itself calls no scoped code.

Because the revoke is asynchronous, the page says access "is being removed". If the revoke fails, the business rule logs it, the ledger keeps `last_error`, and access still ends at the policy's end time (Idira enforces it; the expiry sweep cleans up).

**Security:** widget server scripts bypass ACLs, so the server script only closes a RITM when an **active ledger row for that RITM has `requested_for` = the signed-in user**. The browser sends only a RITM sys_id, which is never trusted on its own. Keep this check if you modify the widget.

**Check it**
1. As a requester, order and approve a request. Wait until the ledger shows `active`.
2. Open `/sp?id=idira_end_access`. The grant is listed with its policy name and end time.
3. Click **End access now** and enter a reason. The RITM becomes Closed Incomplete with the work note; within seconds the ledger shows `revoked` and the policy is gone from Idira.
4. Other users' grants never appear, and a forged request for someone else's RITM is refused.

If the page lists nothing for a user who has live access, the ledger table probably isn't readable from global (see prerequisites).

## C. Where users land

### C1. Service Portal homepage (simple)

1. **Make it the portal's homepage.** `sp_portal_list.do` → **Service Portal** (`sp`) → **Homepage** = the `idira_access` page → Save.
   - Users with no roles (e.g. JIT-provisioned users) are sent to the portal after login, so they land on Privileged Access.
   - On a shared instance this changes the portal home for everyone; create a dedicated portal or use relay state instead.
2. **Or relay state.** If you launch ServiceNow from Idira ([SSO_JIT.md](SSO_JIT.md)), set the Idira app's **Default Relay State** to `https://<instance>.service-now.com/sp?id=idira_access`.

### C2. Employee Center (hybrid, manual)

Users land on **Employee Center** (`/esc`), the portal most customers run, and quick links lead to the Idira pages. Nothing in the flow, catalog or provisioning changes. These are records in Employee Center's own scoped apps, so this is **manual** configuration; menu names differ slightly by release.

1. **Check the pages render in Employee Center.** Open `https://<instance>.service-now.com/esc?id=idira_access`. If the layout looks off, use the `/sp?id=…` URLs as link targets below.
2. **Make the items findable.**
   1. **Employee Center → Taxonomy** (Taxonomy designer) → the taxonomy the portal uses.
   2. Add a topic **Privileged Access**.
   3. Connect the three catalog items to it.
3. **Add quick links.** In **Content Publishing**, create a content item of type **Quick link** for each tile and publish it to the Employee Center portal's **Quick links** placement. Use an audience that includes your requesters (e.g. all authenticated users).

   | Tile | Link |
   |---|---|
   | **Privileged Access** | `/esc?id=idira_access` |
   | **My Approvals** | `/esc?id=approvals` (approvers also see them in **My Tasks**) |
   | **End access** | `/esc?id=idira_end_access` |

4. **Land there after SSO.** Either set the Idira app's **Default Relay State** to `https://<instance>.service-now.com/esc` (affects only users arriving from Idira), or tick **Default** on Employee Center in `sp_portal_list.do` (all users without roles).
5. **Check it** in a private window as a user with no roles: you land on Employee Center; **Privileged Access** opens the tiles; after approval, the RITM comment (from **My Requests**) carries the **Connect** link for on-prem VM requests.
