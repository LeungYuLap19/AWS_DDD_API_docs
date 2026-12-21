const id = '507f1f77bcf86cd799439011';
const date = '2026-11-29';
const instant = date + 'T00:00:00Z';
const email = 'user@example.com';
const permission = 'pet.profile.read';
function generate(schema, name = '') {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.anyOf || schema.oneOf) return generate((schema.anyOf || schema.oneOf).find(part => part.type !== 'null'), name);
  if (schema.type === 'object' || schema.properties) {
    const properties = schema.properties || {};
    const names = schema.required?.length ? schema.required : Object.keys(properties).slice(0, 1);
    return Object.fromEntries(names.map(key => [key, generate(properties[key], key)]));
  }
  if (schema.type === 'array') return Array.from({length: schema.minItems || 0}, () => generate(schema.items, name.replace(/s$/, '')));
  if (schema.type === 'integer' || schema.type === 'number') return schema.minimum ?? (schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : 0);
  if (schema.type === 'boolean') return false;
  if (schema.type === 'null') return null;
  if (schema.format === 'date-time' || /At$|From$|Until$/.test(name)) return instant;
  if (schema.format === 'date' || /Date$|birthday|record_date/.test(name)) return date;
  if (schema.format === 'email' || /email/i.test(name)) return email;
  if (schema.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (schema.format === 'uri' || /Url$|Origin$/.test(name)) return 'https://example.com';
  if (/password/i.test(name)) return 'ExamplePass123!';
  if (/phone/i.test(name)) return '+85212345678';
  if (/Revision$/.test(name)) return '1';
  if (name === 'country' || name === 'state' || /CountryCode$/.test(name)) return 'HK';
  if (name === 'provisioningToken') return '0'.repeat(64);
  if (name === 'streamUrl') return 'rtsp://192.0.2.1:554/live';
  if (name === 'id' || /Id$|Ids$/.test(name)) return id;
  const candidates = ['example', id, '0'.repeat(64), '0'.repeat(32), '1', '123456', permission, 'example_code', 'EXAMPLE1234', date, '100.00', '+85212345678', 'HK'];
  const pattern = schema.pattern && new RegExp(schema.pattern);
  return candidates.find(value => value.length >= (schema.minLength || 0) && value.length <= (schema.maxLength ?? Infinity) && (!pattern || pattern.test(value))) || 'x'.repeat(schema.minLength || 1);
}
const edit = { expectedRevision: '1', name: 'Updated name' };
const contactChallenge = { email };
const contactVerify = { email, code: '123456' };
const intent = { action: 'add', channel: 'email', value: email, expectedIdentifierRevision: '1' };
const currentProof = { method: 'otp', challengeId: '0'.repeat(32), code: '123456' };
const overrides = {
  createPtagLocationReport: {mapUrl:'https://www.google.com/maps?q=22.3,114.1'},
  R001: contactChallenge, R002: contactVerify, R004: { givenName: 'Alex', familyName: 'Chan', email },
  R012: { givenName: 'Alex', familyName: 'Chan', email, role: {code: 'internal_developer'} },
  R134: { name: 'Camera 1', streamUrl: 'rtsp://192.0.2.1:554/live' },
  R180: edit, R239: edit, R254: {expectedRevision:'1', name:'Milo'},
  R033: {expectedRevision:'1', reason:'Update permission override', permissionOverrides:{grantKeys:[permission], revokeKeys:[]}},
  R048: {key:permission, domainKey:'pet', resourceKey:'profile', actionKey:'read', name:'Read pet profile',
    description:'Read a reachable pet profile', applicability:{contexts:['personal','organization'],assignmentTargets:['personal_account_default','organization_role'],agreementEligible:true},
    sensitivity:'standard',status:'draft',reason:'Documented permission example'},
  R050: {...edit,reason:'Update display name'},
  R054: {...edit,reason:'Update display name'},
  R058: {...edit,reason:'Update display name'},
  R065: edit,
  R256: {expectedRevision:'1',auditReason:'Correct event notes',notes:'Corrected notes'},
  R148: {petId:id,did:'123456789',events:[{timestamp:instant,behavior:'walking'}]},
  R217: {phoneNumber:'+85212345678',clientName:'Alex',message:'Your pet report is ready.'},
  R218: {files:[{type:'document',contentType:'application/pdf',fileSize:1024}]},
  R116: {requestedPermissionKeys:[permission],purpose:'Read pet profile during care',requestedFrom:instant,requestedUntil:'2026-11-30T00:00:00Z'},
  R074:{channel:'rescue',rescueCategories:[]}, R075:{channel:'rescue',rescueCategories:[]},
  R018:{profile:{name:{given:'Alex',family:'Chan'}}},
  R019:contactChallenge,R020:contactVerify,R211:contactChallenge,R212:contactVerify,R213:contactChallenge,R214:contactVerify,
  createIdentifierChangeChallenge:{intent,proofChannel:'email'},
  createIdentifierChange:{intent,currentProof},
  verifyIdentifierChange:{value:email,code:'123456'},
  removeUserIdentifier:{expectedIdentifierRevision:'1',currentProof},
  R129:{cameras:[{sourceType:'rtsp',name:'Camera 1',streamUrl:'rtsp://192.0.2.1:554/live'}]},
};
module.exports = function sample(row) {
  if (overrides[row.id]) return overrides[row.id];
  const body = generate(row.input);
  if (/PetMedical_create_/.test(row.component || '')) body.occurredDate = date;
  if (/PetMedical_patch_/.test(row.component || '')) return {occurredDate:date};
  if (row.id === 'R164') body.billing = {address:'1 Example Road',state:'HK',country:'HK',postalCode:'000000'};
  return body;
};
