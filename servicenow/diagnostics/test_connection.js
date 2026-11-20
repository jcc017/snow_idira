/**
 * Background Script (System Definition > Scripts - Background)
 * Select your Idira app scope in the "in scope" picker before running.
 *
 * Read-only smoke test: gets a token, lists up to 5 policies, resolves one user.
 * Set TEST_USERNAME to an Idira identity username (usually the user's email).
 */
var TEST_USERNAME = 'someone@example.com';

var cfg = new IdiraConfig();
var client = new IdiraClient(cfg);
gs.info('Idira UAP base:      ' + cfg.uapBaseUrl());
gs.info('Idira Identity base: ' + cfg.identityBaseUrl());

try {
    client.getToken();
    gs.info('1) Token: OK');
} catch (e) {
    gs.error('1) Token: FAILED - ' + e.message);
}

var list = client._call('GET', cfg.uapBaseUrl() + '/api/policies?limit=5');
gs.info('2) List policies: ' + (list.ok
    ? 'OK - total ' + list.body.total + ': ' + (list.body.results || []).map(function (p) {
        return p.metadata.name + ' [' + p.metadata.policyEntitlement.targetCategory + ']';
    }).join(', ')
    : 'FAILED - ' + list.error));

var who = new IdiraIdentityResolver(client, cfg).principalForUsername(TEST_USERNAME);
gs.info('3) Resolve ' + TEST_USERNAME + ': ' + (who.error ? 'FAILED - ' + who.error : JSON.stringify(who.principal)));
