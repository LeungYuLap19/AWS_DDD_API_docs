const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { dirname } = require('node:path');
const vm = require('node:vm');

const elements = new Map();
const stub = () => ({
  addEventListener() {},
  setAttribute() {},
  classList: { add() {}, remove() {}, toggle() {} },
});
const element = (selector) => {
  if (!elements.has(selector)) elements.set(selector, stub());
  return elements.get(selector);
};
const content = element('#endpoint-content');
let parameters = [];
let bodyFields = [];
let jsonBody = null;
content.querySelectorAll = (selector) => selector === '[data-param-location]' ? parameters : bodyFields;
content.querySelector = () => jsonBody;

const source = readFileSync('site.js', 'utf8').replace(/\}\)\(\);\s*$/, 'globalThis.siteTest = { state, buildRequest, snippet, example, bodyInput, permissionKeysContent, responseContent }; })();');
const context = {
  document: { querySelector: element, querySelectorAll: () => [], addEventListener() {} },
  window: { addEventListener() {} },
  fetch: () => new Promise(() => {}),
  URL, URLSearchParams, FormData,
};
vm.runInNewContext(source, context);
const { state, buildRequest, snippet, example, bodyInput, permissionKeysContent, responseContent } = context.siteTest;
const scheme = {
  bearerAuth: { type: 'http', scheme: 'bearer' },
  apiKeyAuth: { type: 'apiKey', in: 'header', name: 'x-api-key' },
};
state.spec = {
  servers: [{ url: 'https://{apiId}.execute-api.{region}.amazonaws.com/{stage}', variables: {} }],
  components: { securitySchemes: scheme },
};
state.serverVariables = { apiId: 'abc123', region: 'ap-southeast-1', stage: 'prod' };
state.credentials = { bearerAuth: 'secret-jwt', apiKeyAuth: 'secret-key' };

test('request inputs drive the URL, headers, body, and every language preview', () => {
  state.active = {
    path: '/pets/{petId}', method: 'patch',
    operation: { security: [{ bearerAuth: [], apiKeyAuth: [] }], requestBody: { required: true, content: { 'application/json': {} } } },
  };
  state.mime = 'application/json';
  parameters = [
    { dataset: { paramLocation: 'path', paramName: 'petId' }, value: 'cat/1', required: true },
    { dataset: { paramLocation: 'query', paramName: 'limit' }, value: '2', required: false },
  ];
  jsonBody = { value: '{"name":"Milo"}' };
  const request = buildRequest(true);
  assert.equal(request.url, 'https://abc123.execute-api.ap-southeast-1.amazonaws.com/prod/pets/cat%2F1?limit=2');
  assert.equal(request.headers.Authorization, 'Bearer secret-jwt');
  assert.equal(request.headers['x-api-key'], 'secret-key');
  assert.equal(request.body, '{"name":"Milo"}');
  for (const language of ['http', 'curl', 'node', 'ruby', 'php']) {
    state.language = language;
    const preview = snippet(request);
    assert.match(preview, /cat%2F1/);
    assert.match(preview, /Milo/);
    assert.doesNotMatch(preview, /secret-jwt|secret-key/);
  }
  jsonBody.value = '{"name":"O\'Neil"}';
  state.language = 'curl';
  assert.match(snippet(buildRequest(true)), /O'\\''Neil/);
  jsonBody.value = '{"name":';
  assert.throws(() => buildRequest(true), /valid JSON/);
  jsonBody.value = '{"name":"Milo"}';
  state.credentials.bearerAuth = '';
  assert.throws(() => buildRequest(true), /JWT/);
  state.credentials.bearerAuth = 'secret-jwt';
  state.serverVariables.apiId = 'your-api-id';
  assert.throws(() => buildRequest(true), /valid apiId/);
  state.serverVariables.apiId = 'abc123';
});

test('form bodies use the chosen content type and leave multipart boundaries to the browser', () => {
  state.active = {
    path: '/notify', method: 'post',
    operation: { security: [], requestBody: { required: true, content: { 'application/x-www-form-urlencoded': {}, 'multipart/form-data': {} } } },
  };
  parameters = [];
  bodyFields = [{ dataset: { bodyField: 'code' }, type: 'text', value: 'A+B', required: true }];
  state.mime = 'application/x-www-form-urlencoded';
  const encoded = buildRequest(true);
  assert.equal(encoded.body, 'code=A%2BB');
  assert.equal(encoded.headers['Content-Type'], 'application/x-www-form-urlencoded');
  state.mime = 'multipart/form-data';
  const multipart = buildRequest(true);
  assert.equal(multipart.body.get('code'), 'A+B');
  assert.equal(multipart.headers['Content-Type'], undefined);
});

test('generated JSON includes every required field and respects basic schema constraints', () => {
  const properties = Object.fromEntries(Array.from({ length: 12 }, (_, index) => ['field' + index, { type: 'string' }]));
  const sample = example({ type: 'object', required: Object.keys(properties), properties });
  assert.deepEqual(Object.keys(sample), Object.keys(properties));
  assert.equal(example({ type: 'integer', minimum: 3 }), 3);
  assert.equal(example({ type: 'array', minItems: 2, items: { type: 'string' } }).length, 2);
  assert.equal(example({ type: 'string', format: 'email' }), 'user@example.com');
  assert.deepEqual(Object.keys(example({ allOf: [
    { type: 'object', required: ['first'], properties: { first: { type: 'string' } } },
    { type: 'object', required: ['second'], properties: { second: { type: 'string' } } },
  ] })), ['first', 'second']);
});

test('JSON body prefers an explicit OpenAPI example', () => {
  const operation = {
    requestBody: { required: true, content: { 'application/json': {
      schema: { type: 'object', properties: { value: { type: 'string' } } },
      example: { value: 'curated' },
    } } },
  };
  state.mime = 'application/json';
  assert.match(bodyInput(operation), /curated/);
  const media = operation.requestBody.content['application/json'];
  delete media.example;
  media.examples = { first: { value: { value: 'named example' } } };
  assert.match(bodyInput(operation), /named example/);
});

test('required-only union branches retain their parent object fields', () => {
  const value = example({ type: 'object', properties: {
    email: { type: 'string', format: 'email' }, phone: { type: 'string' },
  }, oneOf: [{ required: ['email'] }, { required: ['phone'] }] });
  assert.equal(value.email, 'user@example.com');
  assert.equal(value.phone, undefined);
});

test('response array examples still show their item structure', () => {
  const value = example({ type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } }, 0, true);
  assert.equal(value.length, 1);
  assert.equal(value[0].name, 'example');
});

test('endpoint permission block distinguishes absence from missing documentation', () => {
  assert.match(permissionKeysContent({ 'x-permission-keys': [] }), /No IAM permission key is checked/);
  assert.match(permissionKeysContent({ 'x-permission-keys': [], 'x-permission-rule': 'Optional bearer token for <owner>.' }), /Optional bearer token for &lt;owner&gt;/);
  assert.match(permissionKeysContent({ 'x-permission-keys': ['pet.profile.read'] }), /pet\.profile\.read/);
  assert.doesNotMatch(permissionKeysContent({ 'x-permission-keys': ['pet.profile.read'] }), /TOTP step-up/);
  assert.match(permissionKeysContent({ 'x-permission-keys': ['pet.profile.delete_any', 'pet.profile.delete'], 'x-totp-step-up-keys': ['pet.profile.delete_any'] }), /TOTP step-up/);
  const headersHtml = readFileSync(require('node:path').join(__dirname, 'headers.html'), 'utf8');
  assert.match(headersHtml, /TOTP step-up/);
  assert.match(headersHtml, /internal_staff/);
  assert.doesNotMatch(permissionKeysContent({ 'x-permission-keys': ['<script>'] }), /<script>/);
  assert.match(permissionKeysContent({}), /have not been audited/);
  assert.match(permissionKeysContent({ 'x-permission-keys': ['example.read'], 'x-permission-rule': 'Any of: <scoped>' }), /Any of: &lt;scoped&gt;/);
});

test('response examples render per-error explanations as escaped text', () => {
  state.spec = { components: {} };
  const rendered = responseContent({ responses: { 400: { description: 'HTTP 400. Explain the trigger.', content: {
    'application/json': { schema: { type: 'object', properties: { errorKey: { enum: ['example.error'] } }, required: ['errorKey'] },
      examples: { invalid: { summary: 'example.error', description: 'Explain the trigger. <script>', value: { errorKey: 'example.error' } } } },
  } } } });
  assert.match(rendered, /Explain the trigger\./);
  assert.match(rendered, /&lt;script&gt;/);
  assert.match(rendered, /response-description/);
  assert.match(rendered, /example\.error/);
  assert.doesNotMatch(rendered, /<script>/);
});

test('audited domains document every declared error and permission rule', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const common = require('../AWS_DDD_API/layers/shared-runtime/nodejs/node_modules/@aws-ddd-api/shared/locales/en.json');
  const translations = new Map();
  const lookup = (dictionary, key) => key.split('.').reduce((value, segment) => value?.[segment], dictionary);
  const expectedCounts = {
    'iam-auth': 21, 'iam-bootstrap': 4, 'iam-membership': 12, 'iam-organization': 13, 'iam-policy': 13, 'iam-user': 13,
    'commerce-catalog': 10, 'commerce-orders': 21, 'commerce-payments': 5, 'commerce-subscriptions': 17, logistics: 6,
    'device-provisioning': 3, 'device-account': 3, device: 8, camera: 7, notifications: 21, support: 6, 'pet-profile': 19,
    'pet-access': 14, 'pet-ownership': 4, 'pet-placement': 8, 'pet-medical': 26, 'pet-behavior': 2,
    'pet-recovery': 6, ptag: 9, 'reference-catalogs': 12, analytics: 3,
  };
  const counts = Object.fromEntries(Object.keys(expectedCounts).map(tag => [tag, 0]));
  for (const methods of Object.values(spec.paths)) {
    for (const operation of Object.values(methods)) {
      const domain = operation.tags?.find((tag) => tag in counts);
      assert.ok(domain, operation.operationId + ': unaudited domain');
      counts[domain]++;
      assert.ok(Array.isArray(operation['x-permission-keys']), operation.operationId);
      if (operation['x-permission-keys'].length) assert.ok(operation['x-permission-rule'], operation.operationId);
      const source = '../AWS_DDD_API/' + dirname(operation['x-source-router']);
      if (!translations.has(source)) {
        const localeModule = readFileSync(source + '/utils/response.ts', 'utf8')
          .match(/import en from '\.\.\/(.*\.json)'/)?.[1];
        translations.set(source, localeModule ? require(source + '/' + localeModule) : {});
      }
      for (const [status, raw] of Object.entries(operation.responses)) {
        const response = raw.$ref ? spec.components.responses[raw.$ref.split('/').pop()] : raw;
        const media = response.content?.['application/json'];
        const keys = media?.schema?.properties?.errorKey?.enum;
        if (/^[45]\d\d$/.test(status)) assert.ok(keys?.length, operation.operationId + ': HTTP ' + status);
        if (!keys) continue;
        const examples = Object.values(media.examples || {});
        assert.deepEqual(examples.map((example) => example.value.errorKey).sort(), keys.slice().sort(), operation.operationId);
        for (const example of examples) {
          const { errorKey, error } = example.value;
          const name = operation.operationId + ': ' + status + ' ' + errorKey;
          assert.ok(example.description, name);
          assert.equal(error, lookup(translations.get(source), errorKey) ?? lookup(common, errorKey) ?? errorKey, name);
        }
      }
    }
  }
  assert.deepEqual(counts, expectedCounts);
});

test('request header guide covers custom endpoint headers', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const guide = readFileSync('headers.html', 'utf8').toLowerCase();
  const headers = Object.values(spec.components.securitySchemes).filter((scheme) => scheme.in === 'header');
  for (const methods of Object.values(spec.paths)) {
    for (const operation of Object.values(methods)) {
      for (const raw of operation.parameters ?? []) {
        const parameter = raw.$ref ? spec.components.parameters[raw.$ref.split('/').pop()] : raw;
        if (parameter.in === 'header') headers.push(parameter);
      }
    }
  }
  const customNames = new Set(headers.map((header) => header.name.toLowerCase()).filter((name) => name.startsWith('x-')));
  for (const name of customNames) assert.ok(guide.includes('<code>' + name), name);
});

test('membership lifecycle requests are optional and internal lists have no organization error', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const scope of ['internal', 'organizations']) {
    for (const action of ['suspend', 'remove']) {
      const operation = spec.paths[`/${scope}/memberships/{membershipId}/${action}`].post;
      assert.equal(operation.requestBody.required, false);
      assert.ok(!operation.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.missingBodyParams'));
    }
  }
  assert.equal(spec.paths['/internal/memberships'].get.responses['404'], undefined);
});

test('organization lifecycle and list contracts match their validators', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const action of ['suspend', 'close']) {
    const operation = spec.paths[`/organizations/{organizationId}/${action}`].post;
    assert.equal(operation.requestBody.required, false);
    assert.ok(!operation.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.missingBodyParams'));
  }
  const close = spec.paths['/organizations/{organizationId}/close'].post;
  assert.deepEqual(close.responses['409'].content['application/json'].schema.properties.errorKey.enum, ['iam.organization.conflict']);
  const parameters = spec.paths['/organizations'].get.parameters;
  assert.deepEqual(parameters.find((parameter) => parameter.name === 'page').schema, { type: 'integer', minimum: 1, maximum: 1000, default: 1 });
  assert.deepEqual(parameters.find((parameter) => parameter.name === 'limit').schema, { type: 'integer', minimum: 1, maximum: 50, default: 20 });
});

test('policy lookup documents conditional keys and complete list query schemas', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const lookup = spec.paths['/permissions'].get;
  assert.deepEqual(lookup['x-permission-keys'], [
    'iam.permission.list_all', 'iam.permission.list',
    'iam.organization_membership.read_any', 'iam.organization_membership.read',
    'iam.internal_membership.read_any',
    'iam.role_default.read_any', 'iam.role_default.read',
    'iam.organization_permission.read_any', 'iam.organization_permission.read',
    'iam.organization_default.read',
  ]);
  assert.match(lookup['x-permission-rule'], /conditional additional checks/);
  assert.deepEqual(spec.paths['/permissions/role-defaults'].get['x-permission-keys'], [
    'iam.role_default.list_all', 'iam.role_default.list',
  ]);
  assert.deepEqual(spec.paths['/permissions/role-defaults/{policyId}'].get['x-permission-keys'], [
    'iam.role_default.read_any', 'iam.role_default.read',
  ]);
  for (const path of ['/organizations/memberships/{membershipId}', '/internal/memberships/{membershipId}']) {
    const member = spec.paths[path].get.responses['200'].content['application/json'].schema.properties.data.properties.membership;
    assert.ok(member.required.includes('rolePolicy'), path);
    assert.deepEqual(member.properties.rolePolicy.type, ['object', 'null']);
    assert.deepEqual(member.properties.rolePolicy.required, ['policyId', 'protectionClass', 'assignmentMode', 'status']);
  }
  for (const [name, schema] of Object.entries(spec.components.schemas)) {
    if (!name.startsWith('iam_policy_') || !name.includes('_list')) continue;
    assert.equal(schema.required, undefined, name);
    assert.equal(schema.properties.page.maximum, 1000, name);
    assert.equal(schema.properties.limit.maximum, 50, name);
    for (const field of ['search', 'occurredAtFrom', 'occurredAtTo']) {
      if (schema.properties[field]) assert.equal(schema.properties[field].type, 'string', name + '.' + field);
    }
  }
  const prefix = 'iam_policy_src_zodSchema_policySchemas_ts_';
  assert.ok(spec.components.schemas[prefix + 'listAuditsQuerySchema'].properties.operationClass);
  assert.deepEqual(spec.components.schemas[prefix + 'listPermissionsQuerySchema'].properties.eligibleOnly.enum, ['true', 'false']);
});

test('policy patches document the optional impact report', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const ref = '#/components/schemas/PolicyImpactReport';
  for (const path of ['/permissions', '/permissions/{permissionId}']) {
    assert.ok(spec.paths[path].get);
    assert.equal(spec.paths[path].post, undefined);
    assert.equal(spec.paths[path].patch, undefined);
  }
  for (const path of ['/permissions/role-defaults/{policyId}', '/permissions/organization-defaults/{policyId}']) {
    const data = spec.paths[path].patch.responses['200'].content['application/json'].schema.properties.data;
    assert.equal(data.properties.impact.$ref, ref, path);
    assert.ok(!data.required?.includes('impact'), path);
  }
  const report = spec.components.schemas.PolicyImpactReport;
  for (const resource of ['Membership', 'User', 'Organization', 'Agreement']) {
    const count = 'affected' + resource + 'Count';
    const ids = 'sample' + resource + 'Ids';
    assert.ok(report.required.includes(count));
    assert.ok(report.required.includes(ids));
    assert.equal(report.properties[count].minimum, 0);
    assert.equal(report.properties[ids].maxItems, 100);
  }
});

test('user lifecycle and proof documentation preserve distinct contracts', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const action of ['close', 'suspend']) {
    const operation = spec.paths[`/users/{userId}/${action}`].post;
    assert.equal(operation.requestBody.required, false);
    assert.equal(operation.requestBody.content['application/json'].schema.additionalProperties, false);
    assert.ok(!operation.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.missingBodyParams'));
  }
  assert.deepEqual(spec.paths['/users/{userId}/close'].post.responses['409'].content['application/json'].schema.properties.errorKey.enum, ['iam.user.lastOrganizationAdministrator']);
  assert.deepEqual(spec.paths['/users/{userId}/suspend'].post.responses['409'].content['application/json'].schema.properties.errorKey.enum, ['iam.user.closed']);
  const password = spec.paths['/users/{userId}/password-change'].post;
  assert.deepEqual(password.responses['403'].content['application/json'].schema.properties.errorKey.enum, ['common.forbidden']);
  const example = password.requestBody.content['application/json'].example;
  assert.notEqual(example.currentPassword, example.newPassword);
  for (const name of ['createIdentifierChallengeBodySchema', 'verifyIdentifierChallengeBodySchema']) {
    const schema = spec.components.schemas['iam_user_src_zodSchema_identifierChallengeBodySchema_ts_' + name];
    assert.deepEqual(schema.oneOf, [{ required: ['email'] }, { required: ['phone'] }]);
  }
  const multipart = spec.components.schemas.UserUpdateMultipart;
  assert.equal(multipart.additionalProperties, false);
  assert.equal(multipart.properties.payload.maxLength, 4096);
});

test('catalog separates public lookup from protected shop management', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const [path, method] of [
    ['/commerce/catalog/products/ptags', 'get'], ['/commerce/catalog/products/ptags/{productId}', 'get'],
    ['/commerce/discount-codes', 'get'], ['/commerce/discount-codes/verify', 'post'],
  ]) {
    assert.deepEqual(spec.paths[path][method]['x-permission-keys'], []);
    assert.deepEqual(spec.paths[path][method].security, []);
  }
  for (const [path, method] of [
    ['/commerce/discount-codes', 'post'], ['/commerce/discount-codes/{shopId}', 'get'],
    ['/commerce/discount-codes/{shopId}', 'patch'], ['/commerce/discount-codes/{shopId}', 'delete'],
  ]) {
    const operation = spec.paths[path][method];
    assert.ok(operation.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.invalidQueryParams'));
    assert.deepEqual(operation.responses['403'].content['application/json'].schema.properties.errorKey.enum, ['common.forbidden', 'common.passwordChangeRequired']);
  }
  const verify = spec.paths['/commerce/discount-codes/verify'].post;
  assert.ok(!verify.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.missingBodyParams'));
  assert.notEqual(verify.requestBody.content['application/json'].example.shopCode, '');
  assert.deepEqual(Object.keys(verify.requestBody.content), ['application/json']);
  const verifyBody = spec.components.schemas[verify.requestBody.content['application/json'].schema.$ref.split('/').pop()];
  assert.deepEqual(verifyBody.required, ['shopCode']);
  assert.equal(verifyBody.additionalProperties, false);
  const product = spec.components.schemas.commerce_catalog_src_zodSchema_productSchemas_ts_updateProductBodySchema;
  assert.equal(product.anyOf.length, 5);
  assert.deepEqual(product.anyOf.at(-1), { required: ['customs'] });
  assert.deepEqual(product.required, ['expectedRevision']);
  assert.deepEqual(product.properties.customs.anyOf, [
    { $ref: '#/components/schemas/ProductCustoms' }, { type: 'null' },
  ]);
  const create = spec.components.schemas.commerce_catalog_src_zodSchema_productSchemas_ts_createProductBodySchema;
  assert.deepEqual(create.properties.customs, { $ref: '#/components/schemas/ProductCustoms' });
  assert.ok(!create.required.includes('customs'));
  for (const [path, method, status, permission] of [
    ['/commerce/catalog/products/ptags', 'post', '201', 'commerce.ptag_product.create'],
    ['/commerce/catalog/products/ptags/{productId}', 'patch', '200', 'commerce.ptag_product.update'],
  ]) {
    const operation = spec.paths[path][method];
    assert.deepEqual(operation['x-permission-keys'], [permission]);
    assert.deepEqual(operation.security, [{ bearerAuth: [], apiKeyAuth: [] }]);
    assert.equal(operation.responses[status].content['application/json'].schema.properties.data.$ref,
      '#/components/schemas/PtagProductMutationView');
  }
  assert.equal(spec.components.schemas.PtagProductView.properties.customs, undefined);
  assert.deepEqual(spec.components.schemas.PtagProductMutationView.required, ['customs']);
  assert.deepEqual(spec.paths['/commerce/catalog/products/ptags'].get.responses['200']
    .content['application/json'].schema.properties.data.items, { $ref: '#/components/schemas/PtagProductView' });
  assert.deepEqual(spec.paths['/commerce/catalog/products/ptags/{productId}'].get.responses['200']
    .content['application/json'].schema.properties.data, { $ref: '#/components/schemas/PtagProductView' });
});

test('physical orders document token boundaries, pagination and refund constraints', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const draft = spec.paths['/commerce/checkouts/drafts'].post;
  assert.deepEqual(draft['x-permission-keys'], []);
  assert.equal(draft.responses['401'], undefined);
  assert.deepEqual(draft.responses['403'].content['application/json'].schema.properties.errorKey.enum, ['orders.errors.checkoutAccessDenied']);
  assert.deepEqual(draft.responses['404'].content['application/json'].schema.properties.errorKey.enum, ['orders.errors.quoteNotFound']);
  assert.match(draft.description, /issued by the quote endpoint/);
  const list = spec.paths['/commerce/orders'].get;
  assert.match(list['x-permission-rule'], /commerce.order.list requires the matching acting owner/);
  assert.match(list['x-permission-rule'], /internal list_any may select another owner/);
  const search = list.parameters.find((parameter) => parameter.name === 'search');
  assert.equal(search.in, 'query');
  assert.equal(search.required, false);
  assert.deepEqual(search.schema, { type: 'string', maxLength: 254 });
  assert.deepEqual(list.parameters.find((parameter) => parameter.name === 'page').schema, { type: 'integer', minimum: 1, maximum: 10000, default: 1 });
  assert.deepEqual(list.parameters.find((parameter) => parameter.name === 'limit').schema, { type: 'integer', minimum: 1, maximum: 100, default: 30 });
  const payment = spec.paths['/commerce/orders/{orderId}/payments'].post;
  assert.deepEqual(payment['x-permission-keys'], []);
  assert.ok(payment.responses['403'].content['application/json'].schema.properties.errorKey.enum.includes('payments.errors.returnUrlNotAllowed'));
  assert.ok(payment.responses['409'].content['application/json'].schema.properties.errorKey.enum.includes('payments.errors.idempotencyConflict'));
  const refund = spec.components.schemas.commerce_orders_src_zodSchema_orderCommandContractSchema_ts_approveOrderRefundSchema;
  const refundRequest = spec.paths['/commerce/orders/{orderId}/refund/request'].post;
  assert.deepEqual(refundRequest['x-permission-keys'], ['commerce.refund.request']);
  assert.match(refundRequest['x-permission-rule'], /purchasing personal or selected organization account/);
  assert.match(refundRequest['x-permission-rule'], /Refund approval remains internal-only/);
  assert.deepEqual(refund.properties.amount.not, { const: '0.00' });
  assert.deepEqual(refund.anyOf, [{ not: { required: ['amount'] } }, { required: ['reason'] }]);
  assert.match(readFileSync('headers.html', 'utf8'), /They are not HTTP headers/);
});

test('organization purchase contracts keep scoped keys and independent PTag assignment boundaries', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const draft = spec.paths['/organizations/{organizationId}/commerce/checkouts/drafts'].post;
  const personal = spec.paths['/users/{userId}/commerce/checkouts/drafts'].post;
  assert.equal(draft['x-implementation-status'], 'deployed');
  assert.deepEqual(draft['x-permission-keys'], ['commerce.checkout.create']);
  assert.deepEqual(draft.requestBody, personal.requestBody);
  assert.deepEqual(draft.security, personal.security);
  assert.equal(draft.parameters.filter(item => item.in === 'path')[0].name, 'organizationId');
  assert.match(draft.description, /without replacing the original staff actor/);
  assert.match(draft['x-permission-rule'], /matching organization context/);
  const list = spec.paths['/commerce/orders'].get;
  assert.doesNotMatch(spec.paths['/commerce/checkouts/{checkoutId}'].get.description, /immutable printing photos/);
  assert.equal(spec.paths['/commerce/orders/{orderId}/status'].patch['x-request-schema-source'],
    'functions/commerce-orders/src/zodSchema/orderProductionSchema.ts#updateOrderStatusSchema');
  assert.match(list['x-permission-rule'], /mutually exclusive/);
  assert.deepEqual(list.parameters.find(item => item.name === 'organizationId').schema,
    { $ref: '#/components/schemas/ObjectIdInput' });
  const tags = spec.paths['/ptags'].get;
  assert.match(tags.description, /Unlinked tags appear only in global/);
  assert.match(tags.description, /Pet transfers change PTag access, never order access/);
  const assign = spec.paths['/ptags/{ptagId}'].patch;
  assert.match(assign['x-permission-rule'], /owning the active destination pet/);
  assert.match(assign['x-permission-rule'], /No order purchaser/);
});

test('PTag first-link responses and Air-only quote errors match the contract', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const successData = (path, method) => spec.paths[path][method].responses['200']
    .content['application/json'].schema.properties.data;
  const scan = successData('/pets/ptags/{tagCode}', 'get');
  assert.deepEqual(scan.required.sort(), ['contacts', 'pet', 'ptagId', 'revision', 'tagCode']);
  assert.deepEqual(scan.properties.pet.type, ['object', 'null']);
  const endpoints = [['/ptags/{ptagId}', 'get'], ['/ptags/{ptagId}', 'patch'],
    ['/ptags/{ptagId}/retire', 'post'], ['/ptags/{ptagId}/suspend', 'post']];
  const views = [successData('/ptags', 'get').properties.ptags.items,
    ...endpoints.map(([path, method]) => successData(path, method).properties.ptag)];
  for (const view of views) {
    assert.ok(view.required.includes('firstLinkedAt'));
    assert.ok(view.required.includes('relinkCount'));
  }
  const quote = spec.paths['/commerce/checkouts/quotes'].post.responses['400'].content['application/json'];
  const key = 'orders.errors.shopCodeRequiresPtagAir';
  assert.ok(quote.schema.properties.errorKey.enum.includes(key));
  assert.equal(quote.examples.orders_errors_shopCodeRequiresPtagAir.value.errorKey, key);
});

test('payment returns do not expose swallowed errors or claim payment success', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const method of ['get', 'post']) {
    const operation = spec.paths['/commerce/payments/return'][method];
    assert.deepEqual(operation['x-permission-keys'], []);
    assert.deepEqual(Object.keys(operation.responses).filter((status) => /^\d+$/.test(status)), ['200', '400']);
  }
  const notify = spec.paths['/commerce/payments/notify'].post;
  assert.match(notify.description, /tokenization_id is retained/);
  assert.match(notify.description, /does not prove payment success/);
  const replay = spec.paths['/commerce/payments/outbox/{eventId}/replay'].post;
  assert.equal(replay.parameters.find((parameter) => parameter.name === 'eventId').schema.maxLength, 128);
  assert.deepEqual(replay.responses['429'].content['application/json'].schema.properties.errorKey.enum, ['common.rateLimited']);
  assert.equal(spec.components.schemas.PaymentNotification.anyOf[0].oneOf[0].properties.card_type.type, 'string');
});

test('subscription contracts distinguish scope, checkout outcomes and catalog refinements', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  assert.deepEqual(spec.paths['/subscriptions/plans'].get['x-permission-keys'], []);
  const payments = spec.paths['/subscriptions/payments'].get;
  assert.match(payments['x-permission-rule'], /subscription\.payment\.list_all may list across subscribers or filter by userId/);
  assert.match(payments['x-permission-rule'], /subscription\.payment\.list must supply their own userId/);
  assert.equal(payments.parameters.find((parameter) => parameter.name === 'userId').required, false);
  assert.match(spec.paths['/users/{userId}/subscriptions'].get.description, /Only a first self-read/);
  const entitlement = spec.paths['/users/{userId}/subscriptions'].get.responses['200'].content['application/json'].schema.properties.data;
  assert.deepEqual(entitlement.required.slice().sort(), [
    'accessEndsAt', 'aiModelSelectionLimit', 'billingAnchorAt', 'cameraLimit', 'daysRemaining',
    'deadLetterAt', 'deadLetterEventId', 'effectivePlanCode', 'endsAt', 'features', 'healthAlertContactLimit',
    'intervalDays', 'justStartedTrial', 'pendingPlan', 'petCapacity', 'planCode', 'priceHkd', 'renewalStatus',
    'scheduleReference', 'source', 'startedAt', 'status', 'successfulExecutions', 'travelPass', 'videoRetentionDays',
  ]);
  assert.equal(entitlement.properties.subscriptionId, undefined);
  assert.equal(entitlement.properties.travelPass.$ref, '#/components/schemas/SubscriptionTravelPass');
  assert.deepEqual(spec.components.schemas.SubscriptionTravelPass.type, ['object', 'null']);
  assert.deepEqual(entitlement.properties.action.required, ['status', 'url']);
  assert.ok(!entitlement.required.includes('action') && !entitlement.required.includes('card'));
  const detail = spec.paths['/subscriptions/payments/{purchaseId}'].get;
  assert.deepEqual(detail.responses['404'].content['application/json'].schema.properties.errorKey.enum, ['subscription.errors.paymentNotFound']);
  assert.ok(detail.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('common.invalidBodyParams'));
  const purchase = spec.paths['/users/{userId}/subscriptions/purchase'].post;
  for (const status of ['200', '201', '202', '402', '502', '503']) assert.ok(purchase.responses[status], status);
  assert.ok(!purchase.responses['400'].content['application/json'].schema.properties.errorKey.enum.includes('subscription.errors.planWithdrawn'));
  const conflicts = purchase.responses['409'].content['application/json'].schema.properties.errorKey.enum;
  assert.ok(conflicts.includes('payments.errors.upgradeQuoteChanged'));
  assert.ok(conflicts.includes('subscription.errors.planWithdrawn'));
  for (const [status, outcome] of [['200', 'upgraded'], ['202', 'upgrade_processing']]) {
    const variants = purchase.responses[status].content['application/json'].schema.properties.data.anyOf;
    const upgrade = variants.find(variant => variant.properties.status.const === outcome);
    assert.ok(upgrade.required.includes('chargedAmount') && upgrade.required.includes('amount'));
  }
  assert.ok(purchase.responses['402'].content['application/json'].schema.properties.data.properties.requiresNewKey.const);
  assert.ok(entitlement.properties.pendingPlan.required.includes('status'));
  const prefix = 'commerce_subscriptions_src_zodSchema_';
  assert.equal(spec.components.schemas[prefix + 'planSchemas_ts_updatePlanBodySchema'].minProperties, 1);
  assert.equal(spec.components.schemas[prefix + 'promoSchemas_ts_updatePromoCodeSchema'].minProperties, 1);
  assert.deepEqual(spec.paths['/subscriptions/promo-codes'].get.parameters.find(parameter => parameter.name === 'active').schema, { type: 'string', enum: ['true', 'false'] });
  const checkout = spec.paths['/users/{userId}/subscriptions/checkouts/{merchantReference}'].get;
  assert.equal(checkout.parameters.find(parameter => parameter.name === 'merchantReference').schema.maxLength, 128);
  assert.equal(checkout.responses['200'].content['application/json'].schema.properties.data.properties.action.format, 'uri');
});

test('endpoint descriptions stay concise', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']) {
      if (!item[method]) continue;
      const description = item[method].description;
      assert.ok(description?.trim(), method + ' ' + path);
      assert.ok(description.trim().split(/\s+/).length <= 85, method + ' ' + path);
    }
  }
});

test('logistics distinguishes lookup errors from shipment failures and preserves pickup correction', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const lookup of ['areas', 'net-codes', 'pickup-locations']) {
    const operation = spec.paths['/logistics/lookups/' + lookup].post;
    assert.deepEqual(operation['x-permission-keys'], []);
    assert.deepEqual(operation.responses['502'].content['application/json'].schema.properties.errorKey.enum, ['logistics.invalidSfResponse', 'logistics.sfApiError']);
  }
  const shipment = spec.paths['/logistics/orders/{orderId}/ship'].post;
  const schema = spec.components.schemas.logistics_src_zodSchema_logisticsSchema_ts_shipOrderSchema;
  assert.deepEqual(Object.keys(schema.properties), ['idempotencyKey', 'netCode', 'recipient', 'customs']);
  assert.deepEqual(schema.required, ['idempotencyKey']);
  assert.equal(schema.additionalProperties, false);
  assert.match(schema.properties.netCode.description, /Omit to use the order's saved pickup code/);
  assert.match(schema.properties.netCode.description, /null selects address delivery/);
  assert.match(schema.properties.netCode.description, /Lookup failure blocks booking/);
  assert.match(schema.properties.netCode.description, /full pickup address/);
  assert.match(schema.properties.netCode.description, /requires recipient.address/);
  assert.match(schema.properties.recipient.description, /resolved point address overrides recipient.address/);
  assert.match(shipment.description, /shipment.netCode; this response omits it/);
  assert.match(schema.properties.idempotencyKey.description, /frozen retries reuse the original provider payload/);
  assert.match(schema.properties.idempotencyKey.description, /new key only after confirmed SF rejection without a waybill/);
  assert.doesNotMatch(shipment.description, /Residential/);
  const examples = shipment.requestBody.content['application/json'].examples;
  assert.equal(examples.standard.summary, 'Use the saved delivery selection');
  assert.deepEqual(examples.standard.value, { idempotencyKey: 'example' });
  assert.equal(examples.alternative.summary, 'Override the pickup code');
  assert.equal(examples.addressDelivery.value.netCode, null);
  assert.equal(examples.addressDelivery.value.recipient.address, '123 Example Road');
  const pickupError = shipment.responses['400'].content['application/json'];
  assert.ok(pickupError.schema.properties.errorKey.enum.includes('logistics.pickupUnavailable'));
  assert.equal(pickupError.examples.logistics_pickupUnavailable.value.error,
    'The pickup code does not identify an available SF pickup location');
  const shipmentCode = spec.components.schemas.OwnedOrderView.properties.shipment.properties.netCode;
  assert.deepEqual(shipmentCode.type, ['string', 'null']);
  assert.equal(shipmentCode.readOnly, true);
  assert.equal(shipmentCode.pattern, '^[A-Za-z0-9_-]+$');
  assert.match(shipmentCode.description, /returned by SF/);
  assert.match(shipmentCode.description, /never used as a fallback/);
  assert.match(shipmentCode.description, /delivery.pickup records the booked point after staff overrides/);
  assert.deepEqual(schema.properties.netCode.type, ['string', 'null']);
  assert.equal(schema.properties.netCode.pattern, '^[A-Za-z0-9_-]+$');
  assert.deepEqual(shipment['x-permission-keys'], ['logistics.shipment.ship_any']);
  assert.deepEqual(shipment.security, [{ bearerAuth: [], apiKeyAuth: [] }]);
  assert.match(shipment['x-permission-rule'], /Reach allows any physical order, including guest orders/);
  const recipient = schema.properties.recipient;
  assert.equal(recipient.type, 'object');
  assert.equal(recipient.minProperties, 1);
  assert.equal(recipient.required, undefined);
  assert.equal(recipient.additionalProperties, false);
  const draft = spec.components.schemas.commerce_orders_src_zodSchema_checkoutContractSchema_ts_createCheckoutDraftRequestSchema;
  const address = draft.properties.shipping.oneOf[0];
  const shippingRef = spec.components.schemas.OwnedOrderView.properties.shipping;
  assert.match(shippingRef.description, /Destination snapshot saved at draft creation/);
  assert.match(shippingRef.description, /Shipment overrides do not change this snapshot/);
  assert.deepEqual(shippingRef.anyOf, [{ $ref: '#/components/schemas/DeliveryDetails' }, { type: 'null' }]);
  const readShipping = spec.components.schemas.DeliveryDetails;
  const booked = spec.components.schemas.OwnedOrderView.properties.shipment;
  assert.equal(booked.properties.delivery.$ref, shippingRef.anyOf[0].$ref);
  assert.equal(booked.properties.delivery.readOnly, true);
  assert.match(booked.properties.delivery.description, /Frozen booked destination/);
  assert.equal(readShipping.additionalProperties, false);
  assert.deepEqual(readShipping.required, ['recipientName', 'phone', 'address', 'country']);
  assert.deepEqual(readShipping.allOf, [{ if: { required: ['pickup'] },
    then: { properties: { country: { const: 'HK' } } } }]);
  assert.equal(readShipping.properties.email.pattern, recipient.properties.email.pattern);
  assert.match(shippingRef.description, /Null when no valid snapshot is saved/);
  for (const removed of ['actualNetCode', 'recipient', 'pickup', 'deliveryMethod', 'createdBy', 'deliveredBy']) {
    assert.equal(booked.properties[removed], undefined);
  }
  assert.match(spec.components.schemas.OwnedOrderView.properties.shipment.description,
    /matching internal shipment operation's recorded carrier result/);
  assert.match(recipient.description, /Corrections do not rewrite order.shipping/);
  for (const path of ['/commerce/orders/{orderId}', '/commerce/checkouts/{checkoutId}']) {
    assert.match(spec.paths[path].get.description, /shipping is the saved draft destination/);
  }
  for (const field of ['recipientName', 'phone', 'address', 'state', 'city', 'district', 'postalCode', 'email']) {
    assert.ok(recipient.properties[field], field);
    assert.ok(address.properties[field], field);
    assert.ok(readShipping.properties[field], field);
  }
  for (const field of ['road', 'buildingNumber', 'company', 'certType', 'certCardNo', 'vat', 'eori']) {
    for (const shipping of [recipient, ...draft.properties.shipping.oneOf, readShipping]) {
      assert.equal(shipping.properties[field], undefined, field);
    }
  }
  assert.equal(recipient.properties.recipientName.maxLength, 255);
  assert.equal(recipient.properties.postalCode.maxLength, 32);
  assert.equal(address.properties.recipientName.maxLength, 255);
  assert.equal(address.properties.postalCode.maxLength, 32);
  assert.equal(address.properties.country.pattern, '^\\s*[A-Za-z]{2}\\s*$');
  assert.equal(address.properties.country.enum, undefined);
  assert.equal(address.properties.state.pattern, undefined);
  assert.equal(address.additionalProperties, false);
  const pickup = draft.properties.shipping.oneOf[1];
  assert.match(pickup.description, /address in shipping.address and name in shipping.pickup.locationName/);
  assert.match(pickup.description, /Lookup failure leaves the quote unconsumed/);
  assert.match(pickup.description, /no waybill is created/);
  assert.match(draft.description, /printing names and photos are copied from the quote/);
  assert.match(draft.description, /do not submit pet, itemCustomizations, asset IDs or purchasedBy/);
  assert.match(draft.description, /CreditCard later requires complete saved billing/);
  assert.match(draft.properties.shipping.description, /Omitted shipping.phone uses customer.phone/);
  assert.deepEqual(Object.keys(pickup.properties), ['recipientName', 'phone', 'country', 'pickup']);
  assert.deepEqual(pickup.required, ['recipientName', 'country', 'pickup']);
  assert.equal(pickup.additionalProperties, false);
  assert.equal(pickup.properties.country.const, 'HK');
  assert.deepEqual(Object.keys(pickup.properties.pickup.properties), ['netCode']);
  assert.deepEqual(pickup.properties.pickup.required, ['netCode']);
  assert.equal(pickup.properties.pickup.additionalProperties, false);
  for (const path of ['/commerce/checkouts/drafts', '/users/{userId}/commerce/checkouts/drafts']) {
    const operation = spec.paths[path].post;
    assert.match(operation.description, /no waybill is created/i);
    const unavailable = operation.responses['400'].content['application/json'];
    assert.ok(unavailable.schema.properties.errorKey.enum.includes('orders.errors.pickupUnavailable'));
    assert.equal(unavailable.examples.orders_pickupUnavailable.value.error,
      'The selected pickup point is not available for self-pickup.');
    assert.deepEqual(operation.responses['502'].content['application/json'].schema.properties.errorKey.enum,
      ['common.internalError']);
  }
  assert.match(draft.properties.shipping.description, /does not confirm carrier availability/);
  assert.doesNotMatch(JSON.stringify({ shipment, recipient, draft, readShipping }),
    /IUOP|internationalNotConfigured|SF_INTERNATIONAL_CONFIG|invoice|overseas/);
  assert.equal(shipment.responses['503'], undefined);
  for (const [status, key, message] of [
    ['400', 'shippingDestinationUnsupported', 'Shipping currently supports Hong Kong, Macau and mainland China only'],
    ['400', 'shippingDetailsIncomplete', 'Complete the recipient address and customs declaration for this destination'],
    ['409', 'shipmentNeedsReconciliation', 'The SF booking needs reconciliation. Do not create another shipment'],
  ]) {
    const media = shipment.responses[status].content['application/json'];
    assert.ok(media.schema.properties.errorKey.enum.includes('logistics.' + key));
    assert.equal(media.examples['logistics_' + key].value.error, message);
  }
  assert.deepEqual(schema.properties.customs, { $ref: '#/components/schemas/ShipmentCustoms' });
  const customs = spec.components.schemas.ShipmentCustoms;
  assert.match(customs.description, /Defaults are copied from products when the quote is created/);
  assert.match(customs.description, /HK shipments do not send saved customs defaults to SF/);
  assert.deepEqual(customs.required, ['currency', 'items']);
  assert.equal(customs.additionalProperties, false);
  assert.equal(customs.properties.currency.pattern, '^\\s*[A-Za-z]{3}\\s*$');
  assert.equal(customs.properties.items.minItems, 1);
  assert.equal(customs.properties.items.maxItems, 20);
  assert.match(customs.properties.items.description, /itemIndex must be unique/);
  const item = customs.properties.items.items;
  assert.deepEqual(item.allOf, [{ $ref: '#/components/schemas/CustomsItem' }]);
  assert.deepEqual(item.required, ['itemIndex']);
  assert.equal(item.unevaluatedProperties, false);
  assert.equal(item.properties.itemIndex.minimum, 0);
  assert.equal(item.properties.itemIndex.maximum, 19);
  const fields = spec.components.schemas.CustomsItem;
  assert.deepEqual(fields.required, ['description', 'originCountry', 'unitValue', 'unitWeightKg']);
  assert.equal(fields.properties.description.maxLength, 100);
  assert.equal(fields.properties.originCountry.pattern, '^\\s*[A-Za-z]{2}\\s*$');
  const valuePattern = new RegExp(fields.properties.unitValue.pattern);
  for (const value of ['0.01', '50.00', '9999999.99']) assert.match(value, valuePattern);
  for (const value of ['0.00', '01.00', '10000000.00', '1.001', '-1.00']) assert.doesNotMatch(value, valuePattern);
  assert.equal(fields.properties.hsCode.pattern, '^\\s*\\d{6,12}\\s*$');
  for (const country of [address.properties.country, recipient.properties.country, fields.properties.originCountry]) {
    for (const input of ['HK', 'cn', ' MO ', '\tCN\n']) assert.match(input, new RegExp(country.pattern));
    for (const input of ['', 'C', 'CHN', 'C N', '123']) assert.doesNotMatch(input, new RegExp(country.pattern));
  }
  for (const currency of [customs.properties.currency, spec.components.schemas.ProductCustoms.properties.currency]) {
    assert.match(' hkd ', new RegExp(currency.pattern));
    assert.doesNotMatch('HK', new RegExp(currency.pattern));
    assert.doesNotMatch('HKD1', new RegExp(currency.pattern));
  }
  assert.match(' 392690 ', new RegExp(fields.properties.hsCode.pattern));
  assert.doesNotMatch('39 2690', new RegExp(fields.properties.hsCode.pattern));
  assert.match(shipment.responses['409'].content['application/json'].examples.logistics_shipmentNeedsReconciliation.description,
    /Check with SF before another booking; this endpoint does not reconcile it automatically/);
  assert.match(shipment.responses['502'].content['application/json'].examples.common_internalError.description,
    /No booking follows a failed lookup; later failures may occur after a waybill exists/);
  for (const weight of [fields.properties.unitWeightKg, customs.properties.totalWeightKg]) {
    assert.equal(weight.minimum, 0.01);
    assert.equal(weight.exclusiveMinimum, undefined);
    assert.equal(weight.multipleOf, 0.01);
  }
  assert.equal(fields.properties.unitWeightKg.maximum, 1000);
  assert.equal(customs.properties.totalWeightKg.maximum, 10000);
  assert.deepEqual(spec.components.schemas.ProductCustoms.allOf, [{ $ref: '#/components/schemas/CustomsItem' }]);
  assert.deepEqual(shipment.responses['502'].content['application/json'].schema.properties.errorKey.enum, ['common.internalError']);
  const delivery = spec.paths['/logistics/orders/{orderId}/deliver'].post;
  assert.match(delivery.description, /no more than five minutes ahead/);
});

test('adoption documents upload using only the quote token', (testContext) => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const upload = spec.paths['/commerce/checkouts/quotes/{quoteId}/adoption-document'].put;
  assert.deepEqual(upload.security, [{ checkoutToken: [] }]);
  assert.deepEqual(upload['x-permission-keys'], []);
  const media = upload.requestBody.content['multipart/form-data'];
  assert.deepEqual(media.schema.required, ['file']);
  assert.equal(media.schema.properties.file.format, 'binary');
  assert.equal(media.schema.additionalProperties, false);
  assert.equal(media.encoding.file.contentType, 'application/pdf');
  const previousState = { ...state, credentials: { ...state.credentials } };
  testContext.after(() => Object.assign(state, previousState));
  state.active = { path: '/commerce/checkouts/quotes/{quoteId}/adoption-document', method: 'put', operation: upload };
  state.spec = spec;
  state.credentials.checkoutToken = 'test-checkout-token';
  state.mime = 'multipart/form-data';
  parameters = [{ dataset: { paramLocation: 'path', paramName: 'quoteId' }, value: 'quote_test', required: true }];
  bodyFields = [{ dataset: { bodyField: 'file' }, type: 'file', files: [new File(['PDF bytes'], 'adoption.pdf')], required: true }];
  const request = buildRequest(true);
  assert.equal(request.body.get('file').type, 'application/pdf');
  for (const language of ['curl', 'node', 'ruby', 'php']) {
    state.language = language;
    assert.match(snippet(request), /application\/pdf/);
    assert.doesNotMatch(snippet(request), /test-checkout-token/);
  }
});

test('only authorized order and checkout detail schemas describe the private PDF download', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const checkout = spec.paths['/commerce/checkouts/{checkoutId}'].get;
  const detail = spec.paths['/commerce/orders/{orderId}'].get;
  const responseData = (operation) => operation.responses['200'].content['application/json'].schema.properties.data;
  const ownerView = { $ref: '#/components/schemas/OwnedOrderView' };
  assert.deepEqual(checkout.security, [{ checkoutToken: [] }]);
  assert.deepEqual(detail.security, [{ bearerAuth: [], apiKeyAuth: [] }]);
  assert.deepEqual(responseData(checkout), ownerView);
  assert.deepEqual(responseData(detail).oneOf, [ownerView, { $ref: '#/components/schemas/SupplierOrderView' }]);
  const owned = spec.components.schemas.OwnedOrderView;
  const download = owned.properties.adoptionDocument;
  assert.ok(!owned.required.includes('adoptionDocument'));
  assert.deepEqual(download.required, ['url', 'expiresAt']);
  assert.deepEqual(download.properties, { url: { type: 'string', format: 'uri' }, expiresAt: { type: 'string', format: 'date-time' } });
  for (const name of ['PublicOrderView', 'SupplierOrderView']) {
    assert.doesNotMatch(JSON.stringify(spec.components.schemas[name]), /adoptionDocument/);
  }
});

test('order purchaser and per-unit printing names match the checkout contract', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const draft = spec.components.schemas.commerce_orders_src_zodSchema_checkoutContractSchema_ts_createCheckoutDraftRequestSchema;
  for (const field of ['pet', 'purchasedBy', 'itemCustomizations', 'adoptionDocumentAssetId']) {
    assert.equal(draft.properties[field], undefined);
  }
  assert.equal(draft.additionalProperties, false);
  const purchaser = spec.components.schemas.OwnedOrderView.properties.purchasedBy;
  assert.deepEqual(purchaser.type, ['object', 'null']);
  assert.deepEqual(purchaser.required, ['userId', 'accountClass', 'organizationId']);
  assert.deepEqual(purchaser.properties.accountClass.enum, ['personal', 'organization_staff', 'internal_staff']);
  assert.equal(spec.components.schemas.OwnedOrderView.properties.pet, undefined);
  assert.ok(spec.components.schemas.OwnedOrderView.required.includes('purchasedBy'));
  const upload = spec.paths['/commerce/checkouts/quotes/{quoteId}/units/{unitIndex}/photo'].post;
  const multipart = upload.requestBody.content['multipart/form-data'].schema;
  assert.deepEqual(multipart.required, ['petName', 'photo']);
  assert.equal(multipart.properties.petName.maxLength, 100);
  assert.equal(multipart.additionalProperties, false);
  const unit = spec.components.schemas.OrderPrintingUnit;
  assert.ok(unit.required.includes('petName'));
  assert.deepEqual(unit.properties.petName.type, ['string', 'null']);
});

test('monitoring settings expose camera selections and unlimited organization caps', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  for (const method of ['get', 'patch']) {
    const operation = spec.paths['/monitoring-settings'][method];
    const data = operation.responses['200'].content['application/json'].schema.properties.data;
    assert.ok(data.required.includes('selectedCameraIds'));
    assert.ok(data.required.includes('removedCameraIds'));
    assert.deepEqual(data.properties.entitlement.properties.cameraLimit.type, ['number', 'null']);
    assert.equal(operation.responses['429'].headers['Retry-After'].schema.type, 'integer');
  }
  const devices = spec.paths['/devices'].get;
  assert.deepEqual(devices.parameters.find(parameter => parameter.name === 'enabled').schema, { type: 'string', enum: ['true', 'false'] });
});

test('signed device routes document the conditional camera agreement separately', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const links = spec.paths['/devices/pet-camera-links'].get;
  assert.equal(links.parameters.find(parameter => parameter.name === 'dids').required, true);
  for (const operation of [links, ...['behavior-batch', 'clips/presign', 'clips/complete'].map(path => spec.paths['/devices/upload/' + path].post)]) {
    assert.deepEqual(operation['x-permission-keys'], ['device.pet_camera_link.update']);
    assert.match(operation['x-permission-rule'], /For non-owned pets/);
  }
  assert.deepEqual(spec.paths['/devices/heartbeat'].post['x-permission-keys'], []);
  assert.match(spec.paths['/devices/upload/policy'].get.description, /configured maximum/);
});

test('camera deletion permanently unregisters a shared camera for either permission', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const operation = spec.paths['/cameras/{cameraId}'].delete;
  assert.deepEqual(operation['x-permission-keys'], ['device.camera.delete_any', 'device.camera.delete']);
  assert.match(operation.description, /all linked deployments, including those owned by other accounts/);
  const result = operation.responses['200'].content['application/json'].schema.properties.data.properties;
  assert.equal(result.detached.const, true);
  assert.equal(result.cameraDeleted.const, true);
  assert.deepEqual(result.petLinksCleared.enum, [0, 1]);
});

test('pet profile documents composed permissions and public read projection', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const list = spec.paths['/pets'].get;
  assert.equal(spec.info.version, '2026-12-17.1');
  const analytics = spec.paths['/pets/analytics'].get;
  const csv = spec.paths['/pets/reports'].post;
  assert.deepEqual(analytics.parameters, csv.parameters);
  assert.ok(analytics['x-permission-keys'].includes('pet.report.create'));
  assert.ok(!csv['x-permission-keys'].includes('pet.analytics.read'));
  assert.equal(spec.components.schemas.PetAnalyticsData.properties.preview.properties.rows.maxItems, 50);
  assert.equal(spec.components.schemas.PetCsvData.properties.report.properties.rowCount.maximum, 10000);
  const views = list.responses['200'].content['application/json'].schema.properties.data.anyOf;
  assert.equal(views.length, 2);
  for (const view of views) {
    const row = view.properties.pets.items;
    assert.ok(row.required.includes('coverUrl'));
    assert.deepEqual(row.properties.coverUrl.type, ['string', 'null']);
    assert.equal(row.properties.coverUrl.format, 'uri');
  }
  assert.deepEqual(list['x-permission-keys'], [
    'pet.profile.list_all', 'pet.profile.list_any', 'pet.profile.list',
    'pet.external_identifier.list_any', 'pet.external_identifier.list',
    'pet.deworm_record.list_any', 'pet.deworm_record.list',
    'pet.organization_status.read_any', 'pet.organization_status.read',
  ]);
  const profile = spec.paths['/pets/{petId}'].get.responses['200'].content['application/json'].schema.properties.data.properties.pet;
  assert.deepEqual(profile.oneOf[1].required, ['petId', 'name', 'species', 'breed', 'sex', 'lifeStateKey']);
  for (const resource of ['pedigree', 'source']) {
    const put = spec.paths['/pets/{petId}/' + resource].put;
    assert.deepEqual(put['x-permission-keys'], ['create_any', 'create', 'update_any', 'update'].map(action => 'pet.' + resource + '.' + action));
    assert.match(put['x-permission-rule'], /Replacing an existing record also requires/);
  }
});

test('date and ObjectId request schemas accept surrounding whitespace', () => {
  const { components } = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const { PetCalendarDate, ObjectIdInput } = components.schemas;
  assert.equal(PetCalendarDate.format, undefined);
  const date = new RegExp(PetCalendarDate.pattern);
  for (const value of ['2026-11-29', ' 2026-11-29 ', '\t2000-02-29\n']) assert.match(value, date);
  for (const value of [' 1900-02-29 ', ' 2026-02-30 ', '2026- 11-29', ' ']) assert.doesNotMatch(value, date);
  const objectId = new RegExp(ObjectIdInput.pattern);
  const id = '507F1F77BCF86CD799439011';
  for (const value of [id, ' ' + id.toLowerCase() + ' ', '\t' + id + '\n']) assert.match(value, objectId);
  for (const value of [' ' + id.slice(1) + ' ', id.slice(0, -1) + 'Z', ' ' + id.slice(0, 12) + ' ' + id.slice(12)]) {
    assert.doesNotMatch(value, objectId);
  }
});

test('all datetime request fields use the shared UTC contract, including multipart and telemetry variants', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const { z } = require('../AWS_DDD_API/node_modules/zod');
  const utc = spec.components.schemas.UtcDateTimeInput;
  const runtime = z.toJSONSchema(z.iso.datetime().max(64));
  for (const key of ['type', 'format', 'pattern', 'maxLength']) assert.equal(utc[key], runtime[key]);
  const pattern = new RegExp(utc.pattern);
  for (const value of ['2030-06-15T12:30Z', '2030-06-15T12:30:45Z', '2030-06-15T12:30:45.123Z']) {
    assert.match(value, pattern);
  }
  for (const value of ['2030-06-15T12:30:45+00:00', '2030-06-15T20:30:45+08:00',
    '2030-06-15T12:30:45', '2030-06-15 12:30:45', '2030-06-15',
    '2030-02-30T12:30:45Z', ' 2030-06-15T12:30:45Z ']) assert.doesNotMatch(value, pattern);
  const resolve = schema => schema.$ref
    ? { ...schema.$ref.slice(2).split('/').reduce((value, key) => value[key], spec), ...schema }
    : schema;
  const bodyRoutes = new Set();
  const queryRoutes = new Set();
  function walk(input, label, found) {
    const schema = resolve(input);
    if (schema.format === 'date-time') {
      assert.equal(input.$ref, '#/components/schemas/UtcDateTimeInput', label);
      if (schema.example) assert.match(schema.example, pattern, label);
      found();
    }
    for (const [name, child] of Object.entries(schema.properties || {})) walk(child, label + '.' + name, found);
    if (schema.items) walk(schema.items, label + '[]', found);
    for (const keyword of ['oneOf', 'anyOf', 'allOf']) {
      for (const child of schema[keyword] || []) walk(child, label, found);
    }
  }
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const route = method.toUpperCase() + ' ' + path;
      for (const media of Object.values(operation.requestBody?.content || {})) {
        walk(media.schema, route, () => bodyRoutes.add(route));
      }
      for (const input of operation.parameters || []) {
        const parameter = resolve(input);
        if (parameter.in === 'query') walk(parameter.schema, route, () => queryRoutes.add(route));
      }
    }
  }
  assert.equal(bodyRoutes.size, 28);
  assert.equal(queryRoutes.size, 26);
  assert.equal(new Set([...bodyRoutes, ...queryRoutes]).size, 54);
  for (const kind of ['summary', 'timeline']) {
    const operation = spec.paths['/pets/{petId}/behavior/' + kind].get;
    for (const name of ['from', 'to']) {
      const parameter = operation.parameters.find(input => input.name === name);
      assert.equal(parameter.schema.$ref, '#/components/schemas/UtcDateTimeInput');
      assert.doesNotMatch(parameter.description, /Accepts YYYY-MM-DD|day\/month\/year/);
    }
  }
  const recovery = spec.paths['/pets/recovery-cases'].get.parameters;
  for (const name of ['occurredAtFrom', 'occurredAtTo']) {
    assert.deepEqual(recovery.find(parameter => parameter.name === name).schema.oneOf.map(branch => branch.$ref),
      ['#/components/schemas/PetCalendarDate', '#/components/schemas/UtcDateTimeInput']);
  }
});

test('order destination filters document booked-first semantics without changing access keys', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const operation = spec.paths['/commerce/orders'].get;
  for (const [name, values] of [['region', ['HK', 'MO', 'CN']], ['deliveryMethod', ['pickup', 'address']]]) {
    const parameter = operation.parameters.find(parameter => parameter.name === name);
    assert.equal(parameter.in, 'query');
    assert.equal(parameter.required, false);
    assert.deepEqual(parameter.schema.enum, values);
    assert.match(parameter.description, /shipment\.delivery when a shipment exists, otherwise shipping/);
  }
  assert.deepEqual(operation['x-permission-keys'], ['commerce.order.list_all', 'commerce.order.list_any', 'commerce.order.list']);
});

test('shipment errors separate confirmed SF rejections from uncertain upstream failures', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const operation = spec.paths['/logistics/orders/{orderId}/ship'].post;
  const rejected = operation.responses['422'].content['application/json'];
  assert.deepEqual(rejected.schema.properties.errorKey.enum, ['logistics.shipmentRejected']);
  assert.equal(rejected.examples.logistics_shipmentRejected.value.error, 'SF rejected the shipment');
  assert.match(rejected.schema.properties.error.description, /provider's language/);
  assert.match(operation.responses['422'].description, /new idempotency key/);
  assert.deepEqual(operation.responses['502'].content['application/json'].schema.properties.errorKey.enum, ['common.internalError']);
  assert.match(operation.responses['502'].description, /same key and body/);
  assert.deepEqual(operation['x-permission-keys'], ['logistics.shipment.ship_any']);
});

test('all eight signed device routes retain UTC and Unix timestamp alternatives', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const timestamp = spec.components.parameters['x-timestamp'];
  assert.equal(timestamp.schema.oneOf[0].$ref, '#/components/schemas/UtcDateTimeInput');
  const unix = new RegExp(timestamp.schema.oneOf[1].pattern);
  for (const value of ['1796034600', '1796034600000']) assert.match(value, unix);
  for (const value of ['179603460', '179603460000', '1.7960346e9']) assert.doesNotMatch(value, unix);
  let routes = 0;
  for (const methods of Object.values(spec.paths)) {
    for (const operation of Object.values(methods)) {
      if ((operation.parameters || []).some(parameter => parameter.$ref === '#/components/parameters/x-timestamp')) routes++;
    }
  }
  assert.equal(routes, 8);
  assert.match(readFileSync('headers.html', 'utf8'), /Offsets and local datetimes are rejected/);
});

test('manual payment contracts preserve two sources, scoped access and strict decisions', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const schemas = spec.components.schemas;
  const manual = spec.paths['/commerce/orders/{orderId}/manual-payment'];
  assert.deepEqual(manual.get['x-permission-keys'], ['commerce.manual_payment.read_any', 'commerce.manual_payment.read']);
  assert.deepEqual(manual.put['x-permission-keys'], ['commerce.manual_payment.create_any', 'commerce.manual_payment.create']);
  assert.deepEqual(manual.patch['x-permission-keys'], ['commerce.manual_payment.update_any']);
  for (const operation of [manual.get, manual.put]) {
    assert(operation.security.some(branch => branch.bearerAuth));
    assert(operation.security.some(branch => branch.checkoutToken));
  }
  assert.deepEqual(manual.patch.security, [{ bearerAuth: [], apiKeyAuth: [] }]);
  assert.deepEqual(schemas.ManualPaymentSubmission.properties.method.enum, ['fps_transfer', 'cash', 'kpay', 'other']);
  assert.equal(schemas.ManualPaymentSubmission.additionalProperties, false);
  assert(schemas.ManualPaymentSubmission.allOf[0].then.required.includes('otherMethodName'));
  assert(schemas.ManualPaymentDecision.oneOf.every(branch => branch.additionalProperties === false));
  const confirm = schemas.ManualPaymentDecision.oneOf.find(branch => branch.properties.decision.const === 'confirm');
  assert.equal(confirm.properties.receivedAt.$ref, '#/components/schemas/UtcDateTimeInput');
  assert.equal(confirm.properties.expectedRevision.$ref, '#/components/schemas/BsonRevision');
  assert(confirm.required.includes('expectedRevision'));
  assert(confirm.required.includes('expectedSubmissionVersion'));
  for (const field of ['staffNote', 'submittedBy', 'confirmedBy', 'rejectedBy']) {
    assert(!schemas.ManualPaymentView.properties[field]);
    assert(schemas.InternalManualPaymentView.properties[field]);
  }
  assert(!schemas.ManualPaymentView.properties.submissionFingerprint);
  assert(!schemas.InternalManualPaymentView.properties.decisionFingerprint);
  assert(!schemas.ManualPaymentView.properties.expiresAt);
  assert.deepEqual(spec.paths['/commerce/orders'].post['x-permission-keys'], ['commerce.order.create_any']);
  assert(schemas.StaffCreateUnpaidOrder.required.includes('purchaser'));
  assert.equal(schemas.StaffCreateUnpaidOrder.properties.paymentMode.const, 'manual');
  assert.equal(schemas.StaffCreateUnpaidOrder.properties.paymentMode.default, 'manual');
  assert(!schemas.StaffCreateUnpaidOrder.required.includes('paymentMode'));
  const staffResponse = spec.paths['/commerce/orders'].post.responses['201'].content['application/json'].schema.properties.data;
  assert.deepEqual(staffResponse.allOf[1].properties, { paymentMode: { const: 'manual' }, expiresAt: { const: null } });
  const list = spec.paths['/commerce/orders'].get;
  const source = list.parameters.find(parameter => parameter.name === 'paymentSource');
  assert.deepEqual(source.schema.enum, ['gateway', 'manual']);
  assert.match(source.description, /Not accepted in supplier mode/);
  const purchaserOrder = list.responses['200'].content['application/json'].schema.properties.data.items.oneOf[0];
  assert(purchaserOrder.required.includes('payment'));
  assert.deepEqual(purchaserOrder.properties.payment.oneOf[0].properties.source.enum, ['gateway', 'manual']);
  assert(!schemas.SupplierOrderSummary.properties.payment);
  assert.deepEqual(spec.paths['/commerce/manual-payments'].get['x-permission-keys'], ['commerce.manual_payment.list_all']);
  const queue = spec.paths['/commerce/manual-payments'].get;
  assert(!queue.parameters.some(parameter => ['id', 'manualPaymentId'].includes(parameter.name)));
  assert.ok(queue.parameters.some(parameter => parameter.name === 'orderId'));
  assert.equal(queue.parameters.find(parameter => parameter.name === 'limit').schema.maximum, 50);
  assert.equal(queue.parameters.find(parameter => parameter.name === 'page').schema.maximum, 1000);
  assert(!queue.responses['404']);
  assert(!queue.responses['409']);
  assert(!manual.get.responses['400'].content['application/json'].examples.common_missingBodyParams);
  assert(!manual.get.responses['409'].content['application/json'].examples.orders_errors_paymentAmountMismatch);
  assert(spec.paths['/commerce/orders'].post.responses['502']);
  const purchaser = schemas.StaffCreateUnpaidOrder.properties.purchaser.oneOf;
  for (const branch of purchaser) {
    for (const name of ['userId', 'organizationId', 'purchaserUserId']) {
      if (branch.properties[name]) assert.equal(branch.properties[name].$ref, '#/components/schemas/ObjectIdInput');
    }
  }
  for (const path of ['/commerce/checkouts/drafts', '/users/{userId}/commerce/checkouts/drafts',
    '/organizations/{organizationId}/commerce/checkouts/drafts']) {
    const schema = spec.paths[path].post.responses['201'].content['application/json'].schema;
    const draft = schema.properties.data.$ref
      ? schemas[schema.properties.data.$ref.split('/').at(-1)] : schema.properties.data;
    assert(draft.properties.expiresAt.type.includes('null'));
    assert(draft.required.includes('paymentMode'));
    assert.deepEqual(draft.properties.paymentMode.enum, ['gateway', 'manual']);
  }
  const refundInput = spec.paths['/commerce/orders/{orderId}/refund/approve'].post.requestBody.content['application/json'].schema;
  const refund = refundInput.$ref ? schemas[refundInput.$ref.split('/').at(-1)] : refundInput;
  assert.equal(refund.properties.manualRefund.properties.refundedAt.$ref, '#/components/schemas/UtcDateTimeInput');
  assert(!readFileSync('openapi.yaml', 'utf8').includes('commerce.checkout.create_any'));
});

test('production status and printing edits expose exact payloads, keys and scoped supplier views', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const status = spec.paths['/commerce/orders/{orderId}/status'].patch;
  assert.deepEqual(status['x-permission-keys'], ['commerce.order_status.update_any', 'commerce.order_status.update']);
  const branches = status.requestBody.content['application/json'].schema.oneOf;
  assert.deepEqual(branches[0].required, ['status', 'revision', 'supplierOrganizationId']);
  assert.deepEqual(branches[1].required, ['status', 'revision']);
  assert.equal(branches[0].properties.status.const, 'ready_for_production');
  assert.equal(branches[0].properties.supplierOrganizationId.$ref, '#/components/schemas/ObjectIdInput');
  assert.equal(branches[1].properties.status.const, 'ready_to_ship');
  assert(branches.every(branch => branch.additionalProperties === false));
  const photo = spec.paths['/commerce/orders/{orderId}/units/{unitIndex}/photo'].post;
  assert.deepEqual(photo['x-permission-keys'], ['commerce.order_photo.update_any', 'commerce.order_photo.update']);
  assert.deepEqual([...photo.requestBody.content['multipart/form-data'].schema.required].sort(), ['petName', 'photo', 'revision']);
  assert.equal(photo.requestBody.content['multipart/form-data'].schema.properties.revision.$ref, '#/components/schemas/BsonRevision');
  assert.match(photo.requestBody.content['multipart/form-data'].schema.properties.photo.description, /petName\s+and revision/);
  for (const operation of [status, photo]) {
    assert.equal(operation.parameters.find(parameter => parameter.name === 'orderId').schema.$ref,
      '#/components/schemas/ObjectIdInput');
  }
  for (const operation of [status, photo]) {
    assert(operation.security[0].bearerAuth);
    for (const code of ['200', '400', '401', '403', '404', '409', '429']) assert(operation.responses[code]);
  }
  const list = spec.paths['/commerce/orders'].get;
  assert(list.responses['200'].content['application/json'].schema.properties.data.items.oneOf[0].required.includes('pricing'));
  assert.equal(list.responses['200'].content['application/json'].schema.properties.data.items.oneOf[1].$ref,
    '#/components/schemas/SupplierOrderSummary');
  const view = spec.components.schemas.SupplierOrderView;
  assert.equal(view.additionalProperties, false);
  for (const field of ['customer', 'payment', 'pricing', 'shipping', 'refund', 'refundRequest', 'purchasedBy']) assert(!view.properties[field]);
  assert.deepEqual(view.properties.status.enum, ['ready_for_production', 'ready_to_ship']);
  assert.match(spec.paths['/logistics/orders/{orderId}/ship'].post.description, /ready_to_ship/);
  const notReady = spec.paths['/logistics/orders/{orderId}/ship'].post.responses['409']
    .content['application/json'].examples.logistics_orderNotReadyToShip;
  const translations = JSON.parse(readFileSync('../AWS_DDD_API/functions/logistics/src/locales/en.json', 'utf8'));
  assert.equal(notReady.value.error, translations.logistics.orderNotReadyToShip);
});

test('owned order detail documents optional active refundRequest while supplier, public, and list schemas omit it', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const owned = spec.components.schemas.OwnedOrderView;
  assert.equal(owned.required.includes('refundRequest'), false);
  const req = owned.properties.refundRequest;
  assert.equal(req.type, 'object');
  assert.equal(req.readOnly, true);
  assert.equal(req.additionalProperties, false);
  assert.deepEqual(req.required, ['idempotencyKey', 'reason', 'amount', 'requestedAt', 'requestedBy']);
  assert.equal(req.properties.previousOrderStatus, undefined);
  assert.equal(req.properties.idempotencyKey.pattern, '^[A-Za-z0-9._:-]+$');
  assert.equal(req.properties.requestedBy.additionalProperties, false);
  assert.deepEqual(req.properties.requestedBy.required, ['userId', 'accountClass', 'organizationId']);
  assert.match(spec.paths['/commerce/orders/{orderId}'].get.description, /data\.refundRequest/);
  assert.match(spec.paths['/commerce/orders/{orderId}/refund/approve'].post.description, /data\.refundRequest\.idempotencyKey/);
  assert.equal(spec.components.schemas.SupplierOrderView.properties.refundRequest, undefined);
  assert.equal(spec.components.schemas.SupplierOrderSummary.properties.refundRequest, undefined);
  const listSummary = spec.paths['/commerce/orders'].get.responses['200'].content['application/json'].schema.properties.data.items.oneOf[0];
  assert.equal(listSummary.properties.refundRequest, undefined);
});

test('checkout limits combined PTag quantities when quoting and creating any new order', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const quote = spec.paths['/commerce/checkouts/quotes'].post;
  const request = quote.requestBody.content['application/json'].schema;
  const items = spec.components.schemas[request.$ref.split('/').pop()].properties.items;
  assert.equal(items.items.properties.quantity.maximum, 20);
  assert.match(items.description, /sum to at most 20/);
  assert.equal(spec.components.schemas.Response_checkoutQuoteSchema.properties.units.maxItems, 20);
  for (const path of ['/commerce/checkouts/drafts', '/users/{userId}/commerce/checkouts/drafts',
    '/organizations/{organizationId}/commerce/checkouts/drafts', '/commerce/orders']) {
    assert.match(spec.paths[path].post.description, /at most 20 PTag and PTag Air units combined/);
    assert.ok(spec.paths[path].post.responses['400']);
  }
});

test('deployment pet-camera links use workspace permissions and a path-only filter', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const operation = spec.paths['/devices/{deploymentId}/pet-camera-links'].get;
  assert.deepEqual(operation.security, [{ bearerAuth: [], apiKeyAuth: [] }]);
  assert.deepEqual(operation['x-permission-keys'], ['device.pet_camera_link.list_any', 'device.pet_camera_link.list']);
  assert.deepEqual(operation.parameters.map(item => item.name ?? item.$ref), [
    'deploymentId', '#/components/parameters/ActingContext', '#/components/parameters/ActingOrganization',
  ]);
  assert.equal(operation.parameters[0].in, 'path');
  assert.equal(operation.parameters[0].required, true);
  assert.equal(operation.requestBody, undefined);
  const data = operation.responses['200'].content['application/json'].schema.properties.data;
  assert.deepEqual(data.required, ['links']);
  assert.equal(data.properties.links.type, 'array');
  assert.deepEqual(data.properties.links.items.required, ['cameraId', 'did', 'petId']);
  const device = spec.paths['/devices/pet-camera-links'].get;
  assert.deepEqual(device.security, [{ apiKeyAuth: [] }]);
  assert.ok(device.parameters.some(item => item.$ref === '#/components/parameters/x-signature'));
  assert.ok(device.parameters.some(item => item.name === 'dids' && item.required));
});

test('Stage 1-4 list query standardization updates parameters, sorts, and projected summaries', () => {
  const spec = require('../AWS_DDD_API/node_modules/js-yaml').load(readFileSync('openapi.yaml', 'utf8'));
  const param = (path, name) => spec.paths[path].get.parameters.find(item => item.name === name);

  assert.equal(param('/audits', 'from'), undefined);
  assert.equal(param('/audits', 'to'), undefined);
  assert.ok(param('/audits', 'occurredAtFrom'));
  assert.ok(param('/audits', 'occurredAtTo'));
  assert.deepEqual(param('/audits', 'actorKind').schema.enum, ['user', 'internal_service', 'migration_tool', 'system']);
  assert.ok(param('/audits', 'operationClass').schema.enum.includes('migration'));
  assert.deepEqual(param('/audits', 'sortBy').schema, { default: 'occurredAt', type: 'string', enum: ['occurredAt'] });
  assert.equal(param('/organizations/types', 'status').schema.default, undefined);
  assert.deepEqual(param('/permissions', 'sensitivity').schema.enum, ['standard', 'sensitive', 'critical']);
  assert.deepEqual(param('/permissions/role-defaults', 'assignmentMode').schema.enum, [
    'account_class_default', 'organization_admin', 'internal_policy', 'internal_admin_only',
  ]);

  assert.equal(param('/pets', 'nextDewormDueFrom'), undefined);
  assert.ok(param('/pets', 'nextDewormDueDateFrom'));
  assert.equal(param('/pets', 'ownedOnly').schema.default, 'false');
  for (const branch of spec.paths['/pets'].get.responses['200'].content['application/json'].schema.properties.data.anyOf) {
    assert.ok(branch.properties.pets.items.required.includes('createdAt'));
  }
  assert.ok(spec.paths['/access-agreements'].get.responses['200'].content['application/json'].schema.properties.data
    .properties.accessAgreements.items.required.includes('createdAt'));
  assert.equal(param('/pets/recovery-cases', 'from'), undefined);
  assert.ok(param('/pets/recovery-cases', 'occurredAtFrom'));
  assert.ok(param('/pets/{petId}/recovery-cases', 'sortBy').schema.enum.includes('occurredDate'));
  assert.equal(param('/pets/{petId}/records/services', 'occurredFrom'), undefined);
  assert.ok(param('/pets/{petId}/records/services', 'occurredAtFrom'));
  assert.deepEqual(param('/pets/{petId}/records/services', 'sortBy').schema.enum, ['occurredAt', 'completedAt']);
  for (const family of ['vaccines', 'deworms', 'medicals', 'medications', 'blood-tests']) {
    assert.ok(spec.paths['/pets/{petId}/records/' + family].get.responses['200'].content['application/json'].schema
      .properties.data.properties.records.items.required.includes('createdAt'));
  }
  assert.ok(param('/pets/{petId}/records/vaccines', 'search'));
  assert.ok(param('/pets/{petId}/records/deworms', 'productBrand'));
  assert.ok(param('/pets/{petId}/records/medications', 'allergy'));
  assert.deepEqual(param('/ptags', 'sortBy').schema.enum, ['createdAt', 'updatedAt', 'tagCode', 'activatedAt']);
  assert.ok(param('/pets/{petId}/ptag-location-reports', 'ptagId'));

  assert.equal(param('/devices/support/bug-reports', 'submittedFrom'), undefined);
  assert.ok(param('/devices/support/bug-reports', 'submittedAtFrom'));
  assert.equal(param('/devices/support/bug-reports', 'clientRequestId').schema.format, 'uuid');
  assert.deepEqual(param('/notifications/system', 'severity').schema.enum, ['info', 'warning', 'critical']);
  assert.deepEqual(param('/devices', 'runtimeProfile').schema.enum, ['desktop_sidecar', 'linux_edge']);
  assert.deepEqual(param('/devices/{deploymentId}/cameras', 'sortBy').schema.enum, [
    'updatedAt', 'createdAt', 'name', 'did', 'sourceType',
  ]);
  for (const field of ['createdAt', 'updatedAt']) {
    assert.ok(spec.paths['/devices/{deploymentId}/cameras'].get.responses['200'].content['application/json'].schema
      .properties.data.properties.cameras.items.required.includes(field));
  }

  assert.deepEqual(param('/commerce/orders', 'sortBy').schema.enum, ['createdAt', 'updatedAt', 'status']);
  assert.ok(param('/commerce/orders', 'supplierOrganizationId'));
  assert.ok(param('/commerce/manual-payments', 'confirmedAtFrom'));
  assert.deepEqual(param('/commerce/discount-codes', 'sortBy').schema, {
    type: 'string', default: 'shopName', enum: ['shopName', 'shopCode', 'price'],
  });
  assert.ok(param('/subscriptions/payments', 'paymentStatus').schema.enum.includes('tokenization_ready'));
  assert.deepEqual(param('/subscriptions/promo-codes', 'planCode').schema.enum, ['basic', 'pro', 'travel']);
  assert.equal(param('/reference-data/anthelmintic-brands', 'sortOrder').schema.default, 'asc');
  const listingItem = spec.paths['/reference-data/adoption-listings'].get.responses['200'].content['application/json']
    .schema.properties.data.properties.listings.items;
  assert.ok(listingItem.required.includes('siteName'));
  assert.ok(listingItem.required.includes('sourceCreatedAt'));
  assert.deepEqual(param('/reference-data/adoption-listings', 'sortBy').schema.enum, [
    'sourceCreatedAt', 'ageMonths', 'name',
  ]);

  const permissionsSeed = JSON.parse(readFileSync(require('node:path').join(__dirname, '..', 'AWS_DDD_API', 'bootstrap', 'iam', 'permissions.ejson.json'), 'utf8'));
  const permissionDocs = (permissionsSeed.batches ?? [])
    .filter((batch) => batch.collection === 'permissions')
    .flatMap((batch) => batch.documents ?? []);
  const criticalKeys = new Set(permissionDocs.filter((entry) => entry.sensitivity === 'critical').map((entry) => entry.key));
  for (const [routePath, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (!op || !Array.isArray(op['x-permission-keys'])) continue;
      const expected = op['x-permission-keys'].filter((key) => criticalKeys.has(key));
      const actual = op['x-totp-step-up-keys'] ?? [];
      assert.deepEqual(actual, expected, `${method.toUpperCase()} ${routePath} x-totp-step-up-keys mismatch`);
    }
  }
});
