/**
 * Background Script - diagnose a UAP 401 on POST /api/policies.
 *
 * Findings so far: GET works; POST with an empty body gets past auth (HTTP 500); POST with a
 * real VM policy gets HTTP 401. So the 401 depends on the payload, not the token.
 *
 * This run sends deliberately INVALID payloads (empty name, no principals, end time before
 * start time) so nothing can be created, and compares the status per policy category:
 *
 *   V1  VM / FQDN-IP          (same shape as a real SIA VM request)
 *   V2  Cloud console / AWS   (category the service user is known to be able to create)
 *   V3  VM, metadata only     (no targets / behavior / conditions)
 *
 * Reading the result: 401 for VM but 400 for Cloud console means the VM (SIA) side refuses
 * this caller - a tenant / SIA permission issue, not ServiceNow code.
 *
 * Run in sys.scripts.do with scope = the Idira app (x_...). No token is printed.
 */
var cfg = new IdiraConfig();
var tok = new IdiraClient(cfg).getToken();
var uap = cfg.uapBaseUrl() + '/api/policies';

function post(label, body) {
    var rm = new sn_ws.RESTMessageV2();
    rm.setEndpoint(uap);
    rm.setHttpMethod('POST');
    rm.setRequestHeader('Authorization', 'Bearer ' + tok);
    rm.setRequestHeader('Accept', 'application/json');
    rm.setRequestHeader('Content-Type', 'application/json');
    rm.setRequestBody(JSON.stringify(body));
    rm.setHttpTimeout(30000);
    var r = rm.execute();
    gs.info(label + ' -> HTTP ' + r.getStatusCode() + ' | body: ' + String(r.getBody() || '(empty)').substring(0, 400));
}

function meta(category, location) {
    return {
        name: '',
        description: 'servicenow diagnostic - invalid on purpose',
        status: { status: 'Active' },
        timeFrame: { fromTime: '2030-01-02T00:00:00', toTime: '2030-01-01T00:00:00' },
        policyEntitlement: { targetCategory: category, locationType: location, policyType: 'Recurring' },
        policyTags: ['servicenow-diagnostic'],
        timeZone: 'GMT'
    };
}

post('V1 VM full shape', {
    metadata: meta('VM', 'FQDN/IP'),
    principals: [],
    delegationClassification: 'Unrestricted',
    conditions: { accessWindow: { daysOfTheWeek: [0, 1, 2, 3, 4, 5, 6] }, maxSessionDuration: 1, idleTime: 10 },
    targets: { 'FQDN/IP': { fqdnRules: [], ipRules: [] } },
    behavior: { connectAs: { rdp: { localEphemeralUser: { assignGroups: ['Remote Desktop Users'] } } } }
});

post('V2 Cloud console', {
    metadata: meta('Cloud console', 'AWS'),
    principals: [],
    delegationClassification: 'Unrestricted',
    targets: { AWS: { awsAccountTargets: [] } }
});

post('V3 VM metadata only', { metadata: meta('VM', 'FQDN/IP'), principals: [] });

// V4 (optional): replay the exact JSON body the Idira portal sent when a human created a VM
// policy (DevTools > Network > POST .../api/policies > Payload). Paste it between the quotes
// and change its metadata.name first. If this returns 401 too, the service user is refused
// for VM regardless of payload. If it returns 200/201 it CREATES that policy - delete it after.
var REPLAY_BODY = '';
if (REPLAY_BODY) post('V4 replay of portal body', JSON.parse(REPLAY_BODY));

// V5/V6: the portal creates VM policies through the SIA ("-jit") API, not UAP.
// Same token, SIA endpoint. V5 lists (read); V6 posts an INVALID body (empty name, no rules)
// so nothing is created: 400 = token accepted for SIA writes, 401/403 = refused.
var jit = cfg.uapBaseUrl().replace('.uap.', '-jit.').replace(/\/+$/, '') + '/api/access-policies';
function jitCall(label, method, url, body) {
    var rm = new sn_ws.RESTMessageV2();
    rm.setEndpoint(url);
    rm.setHttpMethod(method);
    rm.setRequestHeader('Authorization', 'Bearer ' + tok);
    rm.setRequestHeader('Accept', 'application/json');
    if (body) { rm.setRequestHeader('Content-Type', 'application/json'); rm.setRequestBody(JSON.stringify(body)); }
    rm.setHttpTimeout(30000);
    var r = rm.execute();
    gs.info(label + ' ' + url + ' -> HTTP ' + r.getStatusCode() + ' | body: ' + String(r.getBody() || '(empty)').substring(0, 400));
}
jitCall('V5 SIA list', 'GET', jit + '?limit=1&offset=0');
jitCall('V6 SIA invalid create', 'POST', jit, {
    policyName: '', description: 'servicenow diagnostic - invalid on purpose', startDate: null, endDate: null,
    providersData: { OnPrem: { fqdnRules: [], ipRules: [], fqdnRulesConjunction: 'OR' } },
    userAccessRules: [], status: 'Enabled'
});
