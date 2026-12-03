/**
 * Flow Designer custom Action: "Idira - Revoke Policy"
 *
 * Inputs
 *   requested_item   Reference (sc_req_item)   mandatory
 *   reason           String
 * Script step inputs
 *   ritm_sys_id      String  <- requested_item (pill directly; a record object is accepted too)
 *   reason           String  <- reason
 * Outputs
 *   success          True/False
 *   state            String     revoked | none | (unchanged on failure)
 *   message          String
 *
 * Use this from any flow that needs to pull access early (e.g. an offboarding flow).
 */
(function execute(inputs, outputs) {
    var id = inputs.ritm_sys_id;
    if (id && typeof id.getUniqueValue === 'function') id = id.getUniqueValue(); // record object, not sys_id
    var r = new IdiraProvisioner().revokeForRitm(String(id || ''), inputs.reason || 'Revoked by flow');
    outputs.success = r.success;
    outputs.state = r.state;
    outputs.message = r.message;
})(inputs, outputs);
