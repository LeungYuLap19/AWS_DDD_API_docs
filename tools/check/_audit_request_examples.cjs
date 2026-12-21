'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const repo = path.resolve(__dirname, '../../../AWS_DDD_API');
const ts = require(path.join(repo, 'node_modules/typescript'));
const { z } = require(path.join(repo, 'node_modules/zod'));
const yaml = require(path.join(repo, 'node_modules/js-yaml'));
const shared = path.join(repo, 'layers/shared-runtime/nodejs/node_modules/@aws-ddd-api/shared');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith('@aws-ddd-api/shared/')) {
    const subpath = request.slice('@aws-ddd-api/shared/'.length);
    const direct = path.join(shared, subpath + '.ts');
    return fs.existsSync(direct) ? direct : path.join(shared, subpath, 'index.ts');
  }
  return originalResolve.call(this, request, parent, ...rest);
};
require.extensions['.ts'] = function (mod, filename) {
  let source = fs.readFileSync(filename, 'utf8');
  if (filename.endsWith(path.join('utils', 'clientArtifacts.ts'))) {
    const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
    source = ast.statements.find(statement => ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(declaration => declaration.name.getText(ast) === 'CLIENT_ARTIFACT_TYPES')).getText(ast);
  }
  mod._compile(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }}).outputText, filename);
};
const spec = yaml.load(fs.readFileSync('openapi.yaml', 'utf8'));
const componentSources = {};
for (const source of Object.keys(JSON.parse(fs.readFileSync('generated/_schemas.json', 'utf8')))) {
  componentSources[source.replace(/^functions\//, '').replace(/[^A-Za-z0-9]/g, '_')] = source;
}
const manual = {
  R282: 'functions/commerce-catalog/src/zodSchema/shopSchemas.ts#createShopSchema',
  R284: 'functions/commerce-catalog/src/zodSchema/shopSchemas.ts#updateShopSchema',
  R148: 'functions/device/src/zodSchema/behaviorBatchSchema.ts#behaviorBatchSchema',
  R217: 'functions/notifications/src/zodSchema/clientOutboxSchema.ts#clientOutboxSchema',
  R218: 'functions/notifications/src/zodSchema/clientOutboxSchema.ts#clientArtifactPresignSchema',
  R264: 'functions/pet-profile/src/zodSchema/organizationStatusSchema.ts#organizationStatusBodySchema',
  createPtagLocationReport: 'functions/ptag/src/zodSchema/ptagSchemas.ts#createLocationReportBodySchema',
};
const elements = new Map();
const stub = () => ({ addEventListener() {}, setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} } });
const context = { document: { querySelector(selector) { if (!elements.has(selector)) elements.set(selector, stub()); return elements.get(selector); },
  querySelectorAll: () => [], addEventListener() {} }, window: { addEventListener() {} },
  fetch: () => new Promise(() => {}), URL, URLSearchParams, FormData };
vm.runInNewContext(fs.readFileSync('site.js', 'utf8').replace(/\}\)\(\);\s*$/, 'globalThis.api = {state, example, bodyInput}; })();'), context);
context.api.state.spec = spec;
const rows = [];
let checkedExamples = 0;
function dereference(value, seen = new Set()) {
  if (Array.isArray(value)) return value.map(part => dereference(part, seen));
  if (!value || typeof value !== 'object') return value;
  if (value.$ref) {
    if (seen.has(value.$ref)) return value;
    const target = value.$ref.slice(2).split('/').reduce((part, key) => part[key], spec);
    return dereference(target, new Set([...seen, value.$ref]));
  }
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, dereference(part, seen)]));
}
for (const [route, methods] of Object.entries(spec.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    const media = operation.requestBody?.content?.['application/json'];
    if (!media) continue;
    const name = media.schema?.$ref?.split('/').pop();
    let source = operation['x-request-schema-source'] || componentSources[name] || manual[operation.operationId];
    let validator;
    if (name?.startsWith('PetMedical_')) {
      const [, action, ...family] = name.split('_');
      source = 'functions/pet-medical/src/zodSchema/recordSchemas.ts#' + action + '-' + family.join('-');
      const factories = require(path.join(repo, source.split('#')[0]));
      validator = factories[action === 'create' ? 'createRecordSchema' : 'patchRecordSchema'](family.join('-'));
    } else if (['R021', 'R022', 'R262'].includes(operation.operationId)) {
      source = 'functions/pet-profile/src/operations/externalIdentifiers.ts#inline-empty-object';
      validator = z.object({}).strict();
    } else if (source) {
      const [file, exported] = source.split('#');
      validator = require(path.join(repo, file))[exported];
    }
    if (!validator) throw new Error('No validator for ' + method + ' ' + route + ' ' + source);
    const input = z.toJSONSchema(validator, { io: 'input', unrepresentable: 'any', reused: 'inline' });
    const sample = process.argv.includes('--candidates')
      ? require('./_request_samples.cjs')({id:operation.operationId, input, component:name})
      : media.example ?? Object.values(media.examples || {})[0]?.value ?? context.api.example(media.schema);
    if (!process.argv.includes('--candidates')) {
      context.api.state.mime = 'application/json';
      const html = context.api.bodyInput(operation);
      const encoded = html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)[1];
      const rendered = JSON.parse(encoded.replace(/&(amp|lt|gt|quot|#39);/g, (_, key) => ({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[key]));
      require('node:assert/strict').deepEqual(rendered, sample, 'Rendered request body differs: ' + operation.operationId);
      for (const value of [sample, ...Object.values(media.examples || {}).map(item => item.value)]) {
        const selected = operation.operationId === 'R148' && value.format === 'summary_v1'
          ? require(path.join(repo, 'functions/device/src/zodSchema/behaviorBatchSchema.ts')).behaviorSummaryBatchSchema : validator;
        const result = selected.safeParse(value);
        require('node:assert/strict').equal(result.success, true, operation.operationId + ': ' + JSON.stringify(result.error?.issues));
        checkedExamples++;
      }
    }
    let validation;
    try { validation = validator.safeParse(sample); }
    catch (error) { validation = { success: false, error: { issues: [{path: [], code: 'thrown', message: error.message}] } }; }
    rows.push({ id: operation.operationId, method, route, source, sample, documented: dereference(media.schema), issues: validation.success ? [] : validation.error.issues,
      input });
  }
}
if (process.argv.includes('--json')) fs.writeFileSync('generated/_request_audit.json', JSON.stringify(rows));
else {
  for (const row of rows.filter(row => row.issues.length)) console.log(row.id, row.method, row.route, JSON.stringify(row.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code, message: issue.message }))));
  console.log(JSON.stringify({ total: rows.length, checkedExamples, valid: rows.filter(row => !row.issues.length).length, invalid: rows.filter(row => row.issues.length).length }));
}
