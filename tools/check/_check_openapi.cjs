const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const spec = require('../../../AWS_DDD_API/node_modules/js-yaml').load(fs.readFileSync('openapi.yaml','utf8'));
const permissionsSeed = JSON.parse(fs.readFileSync(path.resolve('..', 'AWS_DDD_API', 'bootstrap', 'iam', 'permissions.ejson.json'), 'utf8'));
const criticalKeys = new Set(
  (permissionsSeed.batches || [])
    .filter(batch => batch.collection === 'permissions')
    .flatMap(batch => batch.documents || [])
    .filter(entry => entry.sensitivity === 'critical')
    .map(entry => entry.key)
);
const resolve = raw => raw?.$ref ? resolve(raw.$ref.slice(2).split('/').reduce((part,key) => part[key.replace(/~1/g,'/').replace(/~0/g,'~')],spec)) : raw;
function matches(raw,value) {
  const schema=resolve(raw);
  if (schema === false) return false;
  if (!schema || schema === true) return true;
  if (schema.const !== undefined && JSON.stringify(value)!==JSON.stringify(schema.const)) return false;
  if (schema.enum && !schema.enum.some(item=>JSON.stringify(item)===JSON.stringify(value))) return false;
  if (schema.allOf && !schema.allOf.every(item=>matches(item,value))) return false;
  if (schema.anyOf && !schema.anyOf.some(item=>matches(item,value))) return false;
  if (schema.oneOf && schema.oneOf.filter(item=>matches(item,value)).length!==1) return false;
  if (schema.not && matches(schema.not,value)) return false;
  if (schema.if && !matches(matches(schema.if,value) ? schema.then : schema.else,value)) return false;
  const types=Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length && !types.some(type => type==='null' ? value===null :
      type==='array' ? Array.isArray(value) : type==='object' ? value!==null && typeof value==='object' && !Array.isArray(value) :
      type==='integer' ? Number.isInteger(value) : typeof value===type)) return false;
  if (typeof value==='string') {
    if (value.length < (schema.minLength||0) || value.length > (schema.maxLength??Infinity)) return false;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return false;
  }
  if (typeof value==='number') {
    if (value<(schema.minimum??-Infinity) || value>(schema.maximum??Infinity)) return false;
    if (schema.exclusiveMinimum!==undefined && value<=schema.exclusiveMinimum) return false;
    if (schema.exclusiveMaximum!==undefined && value>=schema.exclusiveMaximum) return false;
  }
  if (Array.isArray(value)) {
    if (value.length<(schema.minItems||0) || value.length>(schema.maxItems??Infinity)) return false;
    if (schema.uniqueItems && new Set(value.map(item=>JSON.stringify(item))).size!==value.length) return false;
    if (schema.items && !value.every(item=>matches(schema.items,item))) return false;
  } else if (value && typeof value==='object') {
    if ((schema.required||[]).some(name=>!(name in value))) return false;
    if (Object.keys(value).length<(schema.minProperties||0) || Object.keys(value).length>(schema.maxProperties??Infinity)) return false;
    for (const [name,item] of Object.entries(value)) {
      if (schema.properties && name in schema.properties) { if (!matches(schema.properties[name],item)) return false; }
      else if (schema.additionalProperties===false) return false;
      else if (schema.additionalProperties && !matches(schema.additionalProperties,item)) return false;
    }
  }
  return true;
}
const operations=[];
const references=new Set();
function refs(value) {
  if (!value || typeof value!=='object') return;
  if (value.$ref) {
    assert.ok(value.$ref.startsWith('#/'));
    assert.ok(resolve(value),value.$ref);
    references.add(value.$ref);
  }
  Object.values(value).forEach(refs);
  if (value.required!==undefined && typeof value.required!=='boolean') assert.ok(Array.isArray(value.required),'required must be an array');
}
refs(spec);
let bodies=0, examples=0, totpOperations=0;
for (const [routePath,methods] of Object.entries(spec.paths)) for (const [method,operation] of Object.entries(methods)) {
  if (!['get','post','put','patch','delete','head','options'].includes(method)) continue;
  operations.push(operation.operationId);
  assert.ok(Array.isArray(operation['x-permission-keys']) && operation['x-permission-keys'].every(key => typeof key === 'string'), operation.operationId);
  if ('x-totp-step-up-keys' in operation) {
    const rawTotp = operation['x-totp-step-up-keys'];
    assert.ok(Array.isArray(rawTotp) && rawTotp.length > 0 && rawTotp.every(key => typeof key === 'string'), `${operation.operationId} invalid x-totp-step-up-keys`);
    assert.equal(new Set(rawTotp).size, rawTotp.length, `${operation.operationId} duplicate x-totp-step-up-keys`);
  }
  const expectedTotp = operation['x-permission-keys'].filter(key => criticalKeys.has(key));
  const actualTotp = operation['x-totp-step-up-keys'] ?? [];
  assert.deepEqual(actualTotp, expectedTotp, `${method.toUpperCase()} ${routePath} (${operation.operationId}) x-totp-step-up-keys mismatch`);
  if (actualTotp.length) totpOperations++;
  const declared=(operation.parameters||[]).map(resolve).filter(item=>item.in==='path').map(item=>item.name).sort();
  assert.deepEqual(declared,[...routePath.matchAll(/\{([^}]+)\}/g)].map(match=>match[1]).sort(),operation.operationId);
  const media=operation.requestBody?.content?.['application/json'];
  if (!media) continue;
  bodies++;
  assert.ok(media.example !== undefined || Object.keys(media.examples || {}).length, operation.operationId);
  for (const value of [...(media.example!==undefined ? [media.example] : []), ...Object.values(media.examples||{}).map(item=>item.value)]) {
    assert.ok(matches(media.schema,value), operation.operationId+' example violates documented request schema: '+JSON.stringify(value));
    examples++;
  }
}
assert.equal(new Set(operations).size,operations.length);
assert.ok(operations.length && operations.every(Boolean) && bodies);
assert.ok(examples>=bodies);
console.log(JSON.stringify({operations:operations.length,paths:Object.keys(spec.paths).length,bodies,examples,references:references.size,totpOperations}));
