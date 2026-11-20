/**
 * Business Rule: "Idira - Revoke on user deactivation"   (sys_user, async, Active changes to false)
 *
 * Offboarding safety net: when a user is deactivated (by hand, or by a provisioning process
 * such as SCIM), every active Idira policy ServiceNow created for them is deleted at once and
 * their open access requests are closed. Without it, access would only end at each policy's
 * end time.
 *
 * Created by servicenow/background_scripts/20_build_automation.js, which also sets the
 * table, trigger and condition. Edit this file, then run `npm run build`.
 */
(function executeRule(current, previous /*null when async*/) {
    var r = new IdiraProvisioner().revokeAllForUser(current.getUniqueValue(),
        'User ' + current.getDisplayValue() + ' was deactivated');
    if (r.revoked || r.failed) {
        gs.info('[Idira] Deactivated user ' + current.getDisplayValue() + ': ' + r.revoked + ' policies revoked, ' + r.failed + ' failed');
    }
    if (r.failed) {
        gs.error('[Idira] Could not revoke all policies for deactivated user ' + current.getDisplayValue() + ': ' + r.messages.join('; '));
    }
})(current, previous);
