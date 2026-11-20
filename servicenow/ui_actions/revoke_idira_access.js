/**
 * UI Action: "Revoke Idira Access"   (sc_req_item form button, server side, limited to the
 * REVOKE_ROLE chosen in 20_build_automation.js — default <scope>.admin)
 *
 * Revokes the policy now and closes the request as Closed Incomplete. Closing the RITM also
 * fires the cancel BR, which is a harmless no-op because the ledger record is no longer active.
 *
 * Created by servicenow/background_scripts/20_build_automation.js, which also sets the
 * table, trigger and condition. Edit this file, then run `npm run build`.
 */
var r = new IdiraProvisioner().revokeForRitm(current.getUniqueValue(),
    'Revoked manually by ' + gs.getUserDisplayName());

if (r.success) {
    current.setValue('state', 4); // Closed Incomplete
    current.work_notes = '[Idira] Access revoked by ' + gs.getUserDisplayName();
    current.update();
    gs.addInfoMessage('Idira access revoked: ' + r.message);
} else {
    gs.addErrorMessage('Idira revoke failed: ' + r.message);
}
action.setRedirectURL(current);
