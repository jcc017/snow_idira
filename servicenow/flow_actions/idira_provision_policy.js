/**
 * Flow Designer custom Action: "Idira - Provision Policy"
 *
 * Inputs
 *   requested_item   Reference (sc_req_item)   mandatory
 * Script step inputs (map from Action inputs)
 *   ritm_sys_id      String  <- action input requested_item (drop the pill in directly; the action editor
 *                              can't expand it to Sys ID — a record pill in a String input gives the sys_id,
 *                              and the script also accepts a record object)
 * Outputs (Script step outputs, then map to Action outputs)
 *   success          True/False
 *   state            String     active | dry_run | failed
 *   policy_id        String
 *   policy_name      String
 *   message          String
 *
 * Paste the function below into the Script step.
 */
(function execute(inputs, outputs) {
    var id = inputs.ritm_sys_id;
    if (id && typeof id.getUniqueValue === 'function') id = id.getUniqueValue(); // record object, not sys_id
    var r = new IdiraProvisioner().provision(String(id || ''));
    outputs.success = r.success;
    outputs.state = r.state;
    outputs.policy_id = r.policyId;
    outputs.policy_name = r.policyName;
    outputs.message = r.message;
})(inputs, outputs);
