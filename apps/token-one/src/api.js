import { createHttp } from '@mg/shell';

/** 后端入口前缀，与 nginx 的 location ^~ /token-one/ 对齐。 */
export const BASE_PATH = '/token-one';

const http = createHttp({ basePath: BASE_PATH });

const list = (v) => (Array.isArray(v) ? v : []);

export const api = {
  me: () => http.get('/manage/me'),

  summary: () => http.get('/portal/summary'),
  keys: () => http.get('/portal/keys').then((r) => list(r && r.keys ? r.keys : r)),
  revealKey: (id) => http.get(`/portal/keys/${encodeURIComponent(id)}/reveal`),
  createKey: (name) => http.post('/portal/keys', { name }),
  revokeKey: (id) => http.post(`/portal/keys/${encodeURIComponent(id)}/revoke`),
  usage: (limit = 50) => http.get(`/portal/usage?limit=${limit}`).then((r) => list(r && r.items ? r.items : r)),
  myModels: () => http.get('/manage/my-models').then(list),

  upstreams: () => http.get('/manage/upstreams').then(list),
  models: () => http.get('/manage/models'),
  users: () => http.get('/manage/users'),

  saveUpstream: (id, payload) => (id ? http.put(`/manage/upstreams/${id}`, payload) : http.post('/manage/upstreams', payload)),
  testUpstream: (id) => http.post(`/manage/upstreams/${id}/test`),
  syncUpstreamModels: (id) => http.post(`/manage/upstreams/${id}/sync-models`),
  addManualUpstreamModel: (id, upstreamModelId) =>
    http.post(`/manage/upstreams/${id}/models/manual`, { upstreamModelId }),
  deleteUpstream: (id) => http.del(`/manage/upstreams/${id}`),

  publishModel: (payload) => http.post('/manage/models', payload),
  updateModel: (id, payload) => http.put(`/manage/models/${id}`, payload),
  deleteModel: (id) => http.del(`/manage/models/${id}`),

  setUserModels: (id, allowedModelIds) => http.put(`/manage/users/${id}/models`, { allowedModelIds }),
  setUserQuota: (id, monthlyQuotaYuan) => http.put(`/manage/users/${id}/quota`, { monthlyQuotaYuan }),
  recharge: (id, amountYuan, note) => http.post(`/manage/users/${id}/recharge`, { amountYuan, note }),
  setUserStatus: (id, status) => http.put(`/manage/users/${id}/status`, { status }),
};

/** 数据面公网地址，用于界面上的接入示例。 */
export const PUBLIC_BASE_URL = 'https://token.meta-gravity.com';
