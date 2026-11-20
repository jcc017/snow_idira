/**
 * Scheduled Script Execution: "Idira - Expiry sweep"   (every 15 minutes, Idira app scope)
 *
 * Marks grants whose end time has passed as expired, deletes the expired policy in Idira
 * (if <scope>.delete_on_expiry = true) and closes the RITM Closed Complete. Access itself
 * already ended on time — Idira enforces the policy time frame.
 *
 * Created by servicenow/background_scripts/20_build_automation.js, which also sets the
 * table, trigger and condition. Edit this file, then run `npm run build`.
 */
new IdiraProvisioner().sweep();
