/**
 * Script Include: IdiraPolicyBuilder
 *
 * Base class + registry for policy payload builders. Builders are PURE: they take a
 * normalized request object (see IdiraRequestMapper) and return the JSON body for
 * POST /api/policies (UAP), or POST /api/access-policies for IdiraSiaVMPolicyBuilder.
 * No Glide APIs here, so they are unit-tested locally (tests/).
 *
 * Normalized request (common part):
 *   {
 *     policyType:   'vm' | 'db' | 'cloud',
 *     name, description, tags: [],
 *     principals:   [ {id, name, type, sourceDirectoryName?, sourceDirectoryId?} ],
 *     validFrom:    'yyyy-MM-ddTHH:mm:ss'  (UTC)
 *     validTo:      'yyyy-MM-ddTHH:mm:ss'  (UTC)
 *     timeZone:     'GMT',
 *     accessWindow: { days:[0..6], fromHour:'HH:MM', toHour:'HH:MM' }   (optional)
 *     maxSessionHours, idleMinutes,
 *     vm | db | cloud: { ...type specific, see subclass }
 *   }
 *
 * Adding a new policy type = new subclass + register it in forType() + a mapper.
 */
var IdiraPolicyBuilder = Class.create();

IdiraPolicyBuilder.TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
IdiraPolicyBuilder.HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Registry. apis = { vm: 'uap'|'sia', db: 'uap'|'sia' } (<scope>.vm_api / <scope>.db_api).
 * 'sia' selects the SIA access-policies API for that type; anything else uses UAP.
 * A plain string is accepted as the VM setting (older callers).
 */
IdiraPolicyBuilder.forType = function (policyType, apis) {
    var a = (typeof apis === 'string') ? { vm: apis } : (apis || {});
    switch (String(policyType)) {
        case 'vm': return String(a.vm) === 'sia' ? new IdiraSiaVMPolicyBuilder() : new IdiraVMPolicyBuilder();
        case 'db': return String(a.db) === 'sia' ? new IdiraSiaDBPolicyBuilder() : new IdiraDBPolicyBuilder();
        case 'cloud': return new IdiraCloudPolicyBuilder();
        default: throw new Error('Idira: unsupported policy type "' + policyType + '"');
    }
};

IdiraPolicyBuilder.prototype = {
    initialize: function () {},

    // ---- subclass contract -------------------------------------------------
    /**
     * Which Idira API receives this payload: 'uap' (/api/policies), 'sia' (/api/access-policies)
     * or 'sia_db' (/api/adb/access-policies).
     */
    api: function () { return 'uap'; },
    targetCategory: function () { throw new Error('targetCategory() not implemented'); },
    locationType: function (req) { throw new Error('locationType() not implemented'); },
    validateSpecific: function (req) { return []; },
    buildConditions: function (req) { return this.infraConditions(req); },
    buildSpecific: function (req) { return {}; }, // returns { targets, behavior?, ... }

    // ---- template methods ---------------------------------------------------
    validate: function (req) {
        var errors = [];
        if (!req.name || req.name.length > 200) errors.push('Policy name is required and must be <= 200 chars');
        if (req.description && req.description.length > 200) errors.push('Description must be <= 200 chars');
        if (!req.principals || !req.principals.length) errors.push('At least one principal is required');
        (req.principals || []).forEach(function (p) {
            if (!p.id || !p.name || !p.type) errors.push('Principal is missing id/name/type');
            if (p.type !== 'ROLE' && (!p.sourceDirectoryName || !p.sourceDirectoryId)) {
                errors.push('Principal ' + p.name + ' needs sourceDirectoryName/Id (required unless type is ROLE)');
            }
        });
        if (!IdiraPolicyBuilder.TS.test(req.validFrom || '')) errors.push('validFrom must be yyyy-MM-ddTHH:mm:ss');
        if (!IdiraPolicyBuilder.TS.test(req.validTo || '')) errors.push('validTo must be yyyy-MM-ddTHH:mm:ss');
        if (req.validFrom && req.validTo && req.validTo <= req.validFrom) errors.push('End time must be after start time');
        if ((req.tags || []).length > 20) errors.push('Idira allows at most 20 policy tags');
        if (req.accessWindow) {
            var w = req.accessWindow;
            if (w.fromHour && !IdiraPolicyBuilder.HHMM.test(w.fromHour)) errors.push('Access window fromHour must be HH:MM');
            if (w.toHour && !IdiraPolicyBuilder.HHMM.test(w.toHour)) errors.push('Access window toHour must be HH:MM');
        }
        if (!(req.maxSessionHours >= 1)) errors.push('maxSessionHours must be >= 1');
        return errors.concat(this.validateSpecific(req));
    },

    build: function (req) {
        var errors = this.validate(req);
        if (errors.length) throw new Error('Invalid Idira policy request: ' + errors.join('; '));

        var payload = {
            metadata: {
                name: req.name,
                description: req.description || '',
                status: { status: 'Active' },
                timeFrame: { fromTime: req.validFrom, toTime: req.validTo },
                policyEntitlement: {
                    targetCategory: this.targetCategory(),
                    locationType: this.locationType(req),
                    policyType: 'Recurring'
                },
                policyTags: req.tags || [],
                timeZone: req.timeZone || 'GMT'
            },
            principals: req.principals.map(this._principal),
            delegationClassification: 'Unrestricted',
            conditions: this.buildConditions(req)
        };
        var specific = this.buildSpecific(req);
        for (var k in specific) {
            if (specific.hasOwnProperty(k)) payload[k] = specific[k];
        }
        return payload;
    },

    // ---- shared helpers -----------------------------------------------------
    accessWindow: function (req) {
        var w = req.accessWindow || {};
        var out = { daysOfTheWeek: (w.days && w.days.length) ? w.days : [0, 1, 2, 3, 4, 5, 6] };
        if (w.fromHour) out.fromHour = w.fromHour;
        if (w.toHour) out.toHour = w.toHour;
        return out;
    },

    /** VM and DB share this "infra" conditions block. */
    infraConditions: function (req) {
        var c = {
            accessWindow: this.accessWindow(req),
            maxSessionDuration: req.maxSessionHours
        };
        if (req.idleMinutes) c.idleTime = req.idleMinutes;
        return c;
    },

    _principal: function (p) {
        var out = { id: p.id, name: p.name, type: p.type };
        if (p.type !== 'ROLE') {
            out.sourceDirectoryName = p.sourceDirectoryName;
            out.sourceDirectoryId = p.sourceDirectoryId;
        }
        return out;
    },

    type: 'IdiraPolicyBuilder'
};
