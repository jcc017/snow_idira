/**
 * Business Rule: "Idira - Revoke on RITM cancel"   (sc_req_item, async, State changes to
 * Closed Incomplete or Closed Skipped)
 *
 * Model: an open RITM == access is live. Cancelling or closing it incomplete (including the
 * self-service End access page) pulls the Idira policy at once. Normal expiry closes the RITM
 * Closed Complete via the sweep, which does NOT trigger this rule.
 *
 * Created by servicenow/background_scripts/20_build_automation.js, which also sets the
 * table, trigger and condition. Edit this file, then run `npm run build`.
 */
(function executeRule(current, previous /*null when async*/) {
    var r = new IdiraProvisioner().revokeForRitm(current.getUniqueValue(),
        'Request ' + current.getValue('number') + ' closed as ' + current.state.getDisplayValue());
    if (!r.success) gs.error('[Idira] Revoke on cancel failed for ' + current.getValue('number') + ': ' + r.message);
})(current, previous);
