const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('phone-sms/providers/smsbower.js', 'utf8');
const api = new Function('self', `${source}; return self.PhoneSmsBowerProvider;`)({});

function createTextResponse(payload, ok = true, status = ok ? 200 : 400) {
  return {
    ok,
    status,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
  };
}

test('SMSBower provider uses handler API actions for balance, purchase, status, finish, and cancel', async () => {
  const requests = [];
  const provider = api.createProvider({
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      requests.push(parsed);
      const action = parsed.searchParams.get('action');
      if (action === 'getBalance') {
        return createTextResponse('ACCESS_BALANCE:12.34');
      }
      if (action === 'getPricesV3') {
        return createTextResponse({ 16: { dr: { cost: 0.08, count: 2 } } });
      }
      if (action === 'getNumber') {
        return createTextResponse('ACCESS_NUMBER:9001:447911123456');
      }
      if (action === 'getStatus') {
        return createTextResponse('STATUS_OK:654321');
      }
      if (action === 'setStatus') {
        return createTextResponse('ACCESS_READY');
      }
      throw new Error(`unexpected action ${action}`);
    },
    sleepWithStop: async () => {},
    throwIfStopped: () => {},
  });

  const state = {
    smsBowerApiKey: 'demo-key',
    smsBowerCountryId: 16,
    smsBowerCountryLabel: 'United Kingdom',
    smsBowerMaxPrice: '0.1',
  };

  const balance = await provider.fetchBalance(state);
  const activation = await provider.requestActivation(state);
  const code = await provider.pollActivationCode(state, activation, { timeoutMs: 1000, intervalMs: 1, maxRounds: 1 });
  const finishResult = await provider.finishActivation(state, activation);
  const cancelResult = await provider.cancelActivation(state, activation);

  assert.equal(balance.balance, 12.34);
  assert.deepStrictEqual(activation, {
    activationId: '9001',
    phoneNumber: '447911123456',
    provider: 'smsbower',
    serviceCode: 'dr',
    countryId: 16,
    countryLabel: 'United Kingdom',
    successfulUses: 0,
    maxUses: 3,
  });
  assert.equal(code, '654321');
  assert.equal(finishResult, 'ACCESS_READY');
  assert.equal(cancelResult, 'ACCESS_READY');
  assert.deepStrictEqual(
    requests.map((entry) => entry.searchParams.get('action')),
    ['getBalance', 'getPricesV3', 'getNumber', 'getStatus', 'setStatus', 'setStatus']
  );
  assert.equal(requests[0].searchParams.get('api_key'), 'demo-key');
  assert.equal(requests[1].searchParams.get('service'), 'dr');
  assert.equal(requests[1].searchParams.get('country'), '16');
  assert.equal(requests[2].searchParams.get('maxPrice'), '0.08');
  assert.equal(requests[2].searchParams.get('fixedPrice'), 'true');
  assert.equal(requests[4].searchParams.get('status'), '6');
  assert.equal(requests[5].searchParams.get('status'), '8');
});

test('SMSBower provider prefers detailed price tiers before requesting a number', async () => {
  const requests = [];
  const provider = api.createProvider({
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      requests.push(parsed);
      const action = parsed.searchParams.get('action');
      if (action === 'getPricesV3') {
        return createTextResponse({
          16: {
            dr: {
              1001: { count: 10, price: 0.418, provider_id: 1001 },
              1002: { count: 4, price: 0.014, provider_id: 1002 },
            },
          },
        });
      }
      if (action === 'getNumber') {
        return createTextResponse('ACCESS_NUMBER:9002:447911654321');
      }
      throw new Error(`unexpected action ${action}`);
    },
    sleepWithStop: async () => {},
    throwIfStopped: () => {},
  });

  const activation = await provider.requestActivation({
    smsBowerApiKey: 'demo-key',
    smsBowerCountryId: 16,
    smsBowerCountryLabel: 'United Kingdom',
  });

  assert.equal(activation.activationId, '9002');
  assert.deepStrictEqual(
    requests.map((entry) => entry.searchParams.get('action')),
    ['getPricesV3', 'getNumber']
  );
  assert.equal(requests[1].searchParams.get('maxPrice'), '0.014');
  assert.equal(requests[1].searchParams.get('fixedPrice'), 'true');
});
