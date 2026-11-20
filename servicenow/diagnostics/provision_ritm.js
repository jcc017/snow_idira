/**
 * Background Script — run the full provisioning path against one RITM without the flow.
 * Honors <scope>.dry_run: with dry_run=true it builds the payload, writes it to the
 * ledger and stops; set dry_run=false to actually create the policy.
 *
 * Set RITM_NUMBER and run in the Idira app scope.
 */
var RITM_NUMBER = 'RITM0010001';
var REVOKE_AFTER = false; // true = immediately delete again (handy for testing)

var ritm = new GlideRecord('sc_req_item');
if (!ritm.get('number', RITM_NUMBER)) {
    gs.error('No such RITM ' + RITM_NUMBER);
} else {
    var p = new IdiraProvisioner();
    var r = p.provision(ritm.getUniqueValue());
    gs.info('provision -> ' + JSON.stringify(r));

    var ledger = new GlideRecord(new IdiraConfig().ledgerTable());
    ledger.addQuery('request_item', ritm.getUniqueValue());
    ledger.orderByDesc('sys_created_on');
    ledger.setLimit(1);
    ledger.query();
    if (ledger.next()) gs.info('payload:\n' + ledger.getValue('request_payload'));

    if (REVOKE_AFTER && r.state === 'active') {
        gs.info('revoke -> ' + JSON.stringify(p.revokeForRitm(ritm.getUniqueValue(), 'background script test')));
    }
}
