/**
 * Background Script (System Definition > Scripts - Background), "in scope" = global.
 *
 * READ-ONLY. Before enabling SSO (docs/SSO_JIT.md A1), shows what this release actually has for
 * Multi-Provider SSO and Account Recovery (ACR): plugins, tables, navigator modules and
 * properties. Menu names and plugin ids move between releases; this finds them instead of guessing.
 * Plugins that are not installed yet don't appear in sys_plugins — install them from Application
 * Manager ($allappsmgmt.do), e.g. "Integration - Multiple Provider Single Sign-On Installer".
 * Prints no secrets (only SSO/ACR property names and values).
 */
(function () {
    var out = ['[Idira SSO check] build=' + gs.getProperty('glide.buildname', '?') +
        ' patch=' + gs.getProperty('glide.buildtag', '?')];

    out.push('', '-- Tables (true = exists)');
    var tables = ['acr_user', 'saml2_update1_properties', 'sso_properties', 'sys_auth_profile', 'multi_factor_criteria', 'user_multifactor_auth'];
    for (var t = 0; t < tables.length; t++) out.push(tables[t] + ': ' + new GlideRecord(tables[t]).isValid());

    out.push('', '-- Plugins matching sso / single sign / recovery / multi-factor');
    var p = new GlideRecord('sys_plugins');
    p.addEncodedQuery('sourceLIKEsso^ORnameLIKEsingle sign^ORnameLIKErecovery^ORnameLIKEmulti-factor^ORsourceLIKEacr');
    p.setLimit(30);
    p.query();
    while (p.next()) out.push(p.getValue('source') + ' | ' + p.getValue('name') + ' | ' + p.getValue('active'));

    out.push('', '-- Navigator modules matching recovery / SSO / single sign / multi-factor');
    var m = new GlideRecord('sys_app_module');
    m.addEncodedQuery('titleLIKErecovery^ORtitleLIKESSO^ORtitleLIKEsingle sign^ORtitleLIKEmulti-factor^ORtitleLIKEidentity provider');
    m.addQuery('active', true);
    m.setLimit(40);
    m.query();
    while (m.next()) {
        out.push(m.getDisplayValue('application') + ' > ' + m.getValue('title') +
            '  [' + (m.getValue('name') || m.getValue('query') || '') + ']');
    }

    out.push('', '-- Properties matching acr / multisso / multifactor');
    var pr = new GlideRecord('sys_properties');
    pr.addEncodedQuery('nameLIKEacr^ORnameLIKEmultisso^ORnameLIKEmultifactor^ORnameLIKEsso.enabled');
    pr.setLimit(40);
    pr.query();
    while (pr.next()) out.push(pr.getValue('name') + ' = ' + pr.getValue('value'));

    gs.info(out.join('\n'));
})();
