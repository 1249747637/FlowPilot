// phone-sms/providers/smsbower.js - SMSBower handler_api.php adapter
(function attachSmsBowerProvider(root, factory) {
  root.PhoneSmsBowerProvider = factory();
})(typeof self !== 'undefined' ? self : globalThis, function createSmsBowerProviderModule() {
  const PROVIDER_ID = 'smsbower';
  const DEFAULT_BASE_URL = 'https://smsbower.page/stubs/handler_api.php';
  const DEFAULT_SERVICE_CODE = 'dr';
  const DEFAULT_SERVICE_LABEL = 'OpenAI';
  const DEFAULT_COUNTRY_ID = 16;
  const DEFAULT_COUNTRY_LABEL = 'United Kingdom';
  const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
  const DEFAULT_MAX_USES = 3;

  function normalizeCountryId(value, fallback = DEFAULT_COUNTRY_ID) {
    const parsed = Math.floor(Number(value));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const fallbackParsed = Math.floor(Number(fallback));
    return Number.isFinite(fallbackParsed) && fallbackParsed > 0 ? fallbackParsed : DEFAULT_COUNTRY_ID;
  }

  function normalizeCountryLabel(value = '', fallback = DEFAULT_COUNTRY_LABEL) {
    return String(value || '').trim() || fallback;
  }

  function normalizeMaxPrice(value = '') {
    const rawValue = String(value ?? '').trim();
    if (!rawValue) return '';
    const numeric = Number(rawValue);
    if (!Number.isFinite(numeric) || numeric <= 0) return '';
    return String(Math.round(numeric * 10000) / 10000);
  }

  function normalizeCountryFallback(value = []) {
    const source = Array.isArray(value)
      ? value
      : String(value || '')
        .split(/[\r\n,，;；]+/)
        .map((entry) => String(entry || '').trim())
        .filter(Boolean);
    const seen = new Set();
    const normalized = [];
    for (const entry of source) {
      let id = 0;
      let label = '';
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        id = normalizeCountryId(entry.id ?? entry.countryId, 0);
        label = String((entry.label ?? entry.countryLabel) || '').trim();
      } else {
        const text = String(entry || '').trim();
        const structured = text.match(/^(\d+)\s*(?:[:|/-]\s*(.+))?$/);
        id = normalizeCountryId(structured?.[1] || text, 0);
        label = String(structured?.[2] || '').trim();
      }
      if (!id || seen.has(id)) continue;
      seen.add(id);
      normalized.push({ id, label: label || `Country #${id}` });
      if (normalized.length >= 20) break;
    }
    return normalized;
  }

  function normalizeBaseUrl(value = '') {
    const trimmed = String(value || '').trim() || DEFAULT_BASE_URL;
    try {
      return new URL(trimmed).toString();
    } catch {
      return DEFAULT_BASE_URL;
    }
  }

  function buildUrl(config = {}, query = {}) {
    const url = new URL(normalizeBaseUrl(config.baseUrl));
    Object.entries(query || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === '') return;
      url.searchParams.set(key, String(value));
    });
    return url.toString();
  }

  function parsePayload(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return '';
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try { return JSON.parse(trimmed); } catch { return trimmed; }
    }
    return trimmed;
  }

  function describePayload(raw) {
    if (typeof raw === 'string') return raw.trim();
    if (raw && typeof raw === 'object') {
      const direct = String(raw.message || raw.msg || raw.error || raw.title || raw.status || '').trim();
      if (direct) return direct;
      try { return JSON.stringify(raw); } catch { return String(raw); }
    }
    return String(raw || '').trim();
  }

  function resolveConfig(state = {}, deps = {}) {
    return {
      apiKey: String(state.smsBowerApiKey || state.smsbowerApiKey || '').trim(),
      baseUrl: state.smsBowerBaseUrl || state.smsbowerBaseUrl || DEFAULT_BASE_URL,
      fetchImpl: deps.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null),
      requestTimeoutMs: deps.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS,
    };
  }

  async function fetchPayload(config, query, actionLabel = 'SMSBower request') {
    if (query.api_key === undefined && config.apiKey) {
      query = { api_key: config.apiKey, ...query };
    }
    if (!config.fetchImpl) {
      throw new Error('SMSBower 网络请求实现不可用。');
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), Number(config.requestTimeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS)
      : null;
    try {
      const response = await config.fetchImpl(buildUrl(config, query), {
        method: 'GET',
        signal: controller?.signal,
      });
      const text = await response.text();
      const payload = parsePayload(text);
      if (!response.ok) {
        const error = new Error(`${actionLabel}失败：${describePayload(payload) || response.status}`);
        error.payload = payload;
        error.status = response.status;
        throw error;
      }
      return payload;
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new Error(`${actionLabel}超时。`);
      }
      throw error;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  function resolveCountryConfig(state = {}) {
    return {
      id: normalizeCountryId(state.smsBowerCountryId ?? state.smsbowerCountryId),
      label: normalizeCountryLabel(state.smsBowerCountryLabel ?? state.smsbowerCountryLabel),
    };
  }

  function resolveCountryCandidates(state = {}) {
    const primary = resolveCountryConfig(state);
    const seen = new Set([primary.id]);
    const candidates = [primary];
    normalizeCountryFallback(state.smsBowerCountryFallback ?? state.smsbowerCountryFallback).forEach((entry) => {
      const id = normalizeCountryId(entry.id, 0);
      if (!id || seen.has(id)) return;
      seen.add(id);
      candidates.push({ id, label: normalizeCountryLabel(entry.label, `Country #${id}`) });
    });
    return candidates;
  }

  function collectPriceEntries(payload, entries = []) {
    if (Array.isArray(payload)) {
      payload.forEach((entry) => collectPriceEntries(entry, entries));
      return entries;
    }
    if (!payload || typeof payload !== 'object') return entries;
    const cost = Number(payload.cost ?? payload.price ?? payload.Price);
    if (Number.isFinite(cost) && cost > 0) {
      const count = Number(payload.count ?? payload.qty ?? payload.Qty ?? payload.physicalCount);
      entries.push({
        cost: Math.round(cost * 10000) / 10000,
        count: Number.isFinite(count) ? count : 0,
        inStock: !Number.isFinite(count) || count > 0,
      });
    }
    Object.values(payload).forEach((entry) => collectPriceEntries(entry, entries));
    return entries;
  }

  function buildPriceCandidates(payload, userLimit = null) {
    const prices = Array.from(new Set(
      collectPriceEntries(payload, [])
        .filter((entry) => entry.inStock)
        .map((entry) => entry.cost)
        .filter((price) => Number.isFinite(price) && price > 0)
    )).sort((left, right) => left - right);
    if (userLimit !== null) {
      const bounded = prices.filter((price) => price <= userLimit);
      return bounded.length ? bounded : [userLimit];
    }
    return prices.length ? prices : [null];
  }

  async function fetchBalance(state = {}, deps = {}) {
    const config = resolveConfig(state, deps);
    if (!config.apiKey) {
      throw new Error('SMSBower API Key 缺失，请先在侧边栏保存接码 API Key。');
    }
    const payload = await fetchPayload(config, { action: 'getBalance' }, 'SMSBower getBalance');
    const balance = Number(String(describePayload(payload)).replace(/^ACCESS_BALANCE:/i, '').trim());
    return { balance, raw: payload };
  }

  async function fetchPrices(state = {}, countryConfig = resolveCountryConfig(state), deps = {}, action = 'getPrices') {
    const config = resolveConfig(state, deps);
    return fetchPayload(config, {
      action,
      service: DEFAULT_SERVICE_CODE,
      country: normalizeCountryId(countryConfig?.id),
    }, `SMSBower ${action}`);
  }

  async function fetchDetailedPrices(state = {}, countryConfig = resolveCountryConfig(state), deps = {}) {
    const actions = ['getPricesV3', 'getPricesV2', 'getPrices'];
    let lastError = null;
    for (const action of actions) {
      try {
        const payload = await fetchPrices(state, countryConfig, deps, action);
        if (buildPriceCandidates(payload).some((price) => price !== null)) {
          return payload;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) throw lastError;
    return '';
  }

  function normalizeActivation(record, fallback = {}) {
    if (record && typeof record === 'object' && !Array.isArray(record)) {
      const activationId = String(record.activationId ?? record.id ?? '').trim();
      const phoneNumber = String(record.phoneNumber ?? record.phone ?? record.number ?? '').trim();
      if (activationId && phoneNumber) {
        return {
          activationId,
          phoneNumber,
          provider: PROVIDER_ID,
          serviceCode: DEFAULT_SERVICE_CODE,
          countryId: normalizeCountryId(record.countryId ?? record.country ?? fallback.countryId),
          countryLabel: normalizeCountryLabel(record.countryLabel ?? fallback.countryLabel),
          successfulUses: Math.max(0, Math.floor(Number(record.successfulUses) || 0)),
          maxUses: Math.max(1, Math.floor(Number(record.maxUses) || DEFAULT_MAX_USES)),
        };
      }
    }
    const text = describePayload(record);
    const accessNumberMatch = text.match(/^ACCESS_NUMBER:([^:]+):(.+)$/i);
    if (!accessNumberMatch) return null;
    return {
      activationId: String(accessNumberMatch[1] || '').trim(),
      phoneNumber: String(accessNumberMatch[2] || '').trim(),
      provider: PROVIDER_ID,
      serviceCode: DEFAULT_SERVICE_CODE,
      countryId: normalizeCountryId(fallback.countryId),
      countryLabel: normalizeCountryLabel(fallback.countryLabel),
      successfulUses: 0,
      maxUses: DEFAULT_MAX_USES,
    };
  }

  function isNoNumbersPayload(payloadOrMessage) {
    return /no\s+numbers|no_numbers|no\s+free\s+phones|not\s+found/i.test(describePayload(payloadOrMessage));
  }

  function isTerminalError(payloadOrMessage) {
    return /bad_key|bad\s+key|wrong\s+api|no_balance|not\s+enough|bad_service|bad_country|api\s*key/i.test(describePayload(payloadOrMessage));
  }

  async function requestActivation(state = {}, _options = {}, deps = {}) {
    const config = resolveConfig(state, deps);
    if (!config.apiKey) {
      throw new Error('SMSBower API Key 缺失，请先在侧边栏保存接码 API Key。');
    }
    const countries = resolveCountryCandidates(state);
    const userLimitText = normalizeMaxPrice(state.smsBowerMaxPrice ?? state.smsbowerMaxPrice);
    const userLimit = userLimitText ? Number(userLimitText) : null;
    const noNumbersByCountry = [];
    let lastError = null;

    for (const country of countries) {
      let prices = [userLimit];
      try {
        prices = buildPriceCandidates(await fetchDetailedPrices(state, country, deps), userLimit);
      } catch (_) {
        prices = [userLimit];
      }
      for (const maxPrice of prices) {
        try {
          const query = {
            action: 'getNumber',
            service: DEFAULT_SERVICE_CODE,
            country: normalizeCountryId(country.id),
          };
          if (maxPrice !== null && maxPrice !== undefined) {
            query.maxPrice = maxPrice;
            query.fixedPrice = 'true';
          }
          const payload = await fetchPayload(config, query, 'SMSBower getNumber');
          const activation = normalizeActivation(payload, { countryId: country.id, countryLabel: country.label });
          if (activation) return activation;
          if (isNoNumbersPayload(payload)) {
            noNumbersByCountry.push(`${country.label}: ${describePayload(payload) || 'NO_NUMBERS'}`);
            continue;
          }
          if (isTerminalError(payload)) {
            throw new Error(`SMSBower 获取手机号失败：${describePayload(payload)}`);
          }
          lastError = new Error(`SMSBower 获取手机号返回不可用响应：${describePayload(payload) || '空响应'}`);
        } catch (error) {
          if (isTerminalError(error?.payload || error?.message)) throw error;
          if (isNoNumbersPayload(error?.payload || error?.message)) {
            noNumbersByCountry.push(`${country.label}: ${describePayload(error?.payload || error?.message) || 'NO_NUMBERS'}`);
            continue;
          }
          lastError = error;
        }
      }
    }
    if (noNumbersByCountry.length) {
      throw new Error(`SMSBower 已尝试 ${countries.length} 个候选国家，均无可用号码：${noNumbersByCountry.join(' | ')}。`);
    }
    if (lastError) throw lastError;
    throw new Error('SMSBower 获取手机号失败。');
  }

  async function setActivationStatus(state = {}, activation, status, deps = {}) {
    const normalizedActivation = normalizeActivation(activation);
    if (!normalizedActivation) return '';
    const config = resolveConfig(state, deps);
    const payload = await fetchPayload(config, {
      action: 'setStatus',
      id: normalizedActivation.activationId,
      status: Math.floor(Number(status) || 0),
    }, 'SMSBower setStatus');
    return describePayload(payload);
  }

  async function pollActivationCode(state = {}, activation, options = {}, deps = {}) {
    const normalizedActivation = normalizeActivation(activation);
    if (!normalizedActivation) {
      throw new Error('缺少 SMSBower 手机号接码订单。');
    }
    const config = resolveConfig(state, deps);
    const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 180000);
    const intervalMs = Math.max(1000, Number(options.intervalMs) || 5000);
    const maxRoundsRaw = Math.floor(Number(options.maxRounds));
    const maxRounds = Number.isFinite(maxRoundsRaw) && maxRoundsRaw > 0 ? maxRoundsRaw : 0;
    const start = Date.now();
    let pollCount = 0;
    let lastResponse = '';

    while (Date.now() - start < timeoutMs) {
      if (maxRounds > 0 && pollCount >= maxRounds) break;
      deps.throwIfStopped?.();
      const payload = await fetchPayload(config, {
        action: 'getStatus',
        id: normalizedActivation.activationId,
      }, 'SMSBower getStatus');
      pollCount += 1;
      lastResponse = describePayload(payload);
      if (typeof options.onStatus === 'function') {
        await options.onStatus({
          activation: normalizedActivation,
          elapsedMs: Date.now() - start,
          pollCount,
          statusText: lastResponse || 'PENDING',
          timeoutMs,
        });
      }
      const okMatch = lastResponse.match(/^STATUS_OK:(.+)$/i);
      if (okMatch) {
        const code = String(okMatch[1] || '').match(/\b(\d{4,8})\b/)?.[1] || '';
        if (code) return code;
      }
      if (/^STATUS_CANCEL$/i.test(lastResponse)) {
        throw new Error('SMSBower 订单在短信到达前已被取消。');
      }
      if (typeof options.onWaitingForCode === 'function') {
        await options.onWaitingForCode({
          activation: normalizedActivation,
          elapsedMs: Date.now() - start,
          pollCount,
          statusText: lastResponse || 'PENDING',
          timeoutMs,
        });
      }
      await deps.sleepWithStop(intervalMs);
    }
    throw new Error(`PHONE_CODE_TIMEOUT::等待手机验证码超时。${lastResponse ? ` SMSBower 最后状态：${lastResponse}` : ''}`);
  }

  function createProvider(deps = {}) {
    const providerDeps = {
      fetchImpl: deps.fetchImpl,
      sleepWithStop: deps.sleepWithStop || (async () => {}),
      throwIfStopped: deps.throwIfStopped,
      requestTimeoutMs: deps.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS,
    };
    return {
      id: PROVIDER_ID,
      label: 'SMSBower',
      defaultCountryId: DEFAULT_COUNTRY_ID,
      defaultCountryLabel: DEFAULT_COUNTRY_LABEL,
      defaultProduct: DEFAULT_SERVICE_LABEL,
      normalizeCountryId,
      normalizeCountryLabel,
      normalizeCountryFallback,
      normalizeMaxPrice,
      resolveCountryCandidates,
      requestActivation: (state, options) => requestActivation(state, options, providerDeps),
      finishActivation: (state, activation) => setActivationStatus(state, activation, 6, providerDeps),
      cancelActivation: (state, activation) => setActivationStatus(state, activation, 8, providerDeps),
      banActivation: (state, activation) => setActivationStatus(state, activation, 8, providerDeps),
      pollActivationCode: (state, activation, options) => pollActivationCode(state, activation, options, providerDeps),
      fetchBalance: (state) => fetchBalance(state, providerDeps),
      fetchPrices: (state, countryConfig) => fetchPrices(state, countryConfig, providerDeps),
      fetchDetailedPrices: (state, countryConfig) => fetchDetailedPrices(state, countryConfig, providerDeps),
      collectPriceEntries,
      describePayload,
    };
  }

  return {
    PROVIDER_ID,
    DEFAULT_BASE_URL,
    DEFAULT_COUNTRY_ID,
    DEFAULT_COUNTRY_LABEL,
    DEFAULT_SERVICE_CODE,
    DEFAULT_SERVICE_LABEL,
    createProvider,
    describePayload,
    normalizeSmsBowerCountryFallback: normalizeCountryFallback,
    normalizeSmsBowerCountryId: normalizeCountryId,
    normalizeSmsBowerCountryLabel: normalizeCountryLabel,
    normalizeSmsBowerMaxPrice: normalizeMaxPrice,
  };
});
