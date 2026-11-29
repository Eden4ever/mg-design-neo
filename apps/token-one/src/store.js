import { reactive } from 'vue';
import { api } from './api.js';

function readFirstKey() {
  try {
    return sessionStorage.getItem('__tokenOneFirstKey') || '';
  } catch {
    return '';
  }
}

export const state = reactive({
  tab: 'workspace',
  loading: true,
  error: '',
  me: null,
  summary: null,
  keys: [],
  myModels: [],
  usage: [],
  revealed: {},
  firstKey: readFirstKey(),
  admin: { upstreams: [], models: [], candidates: [], users: [], period: '' },
});

export function clearFirstKey() {
  state.firstKey = '';
  try {
    sessionStorage.removeItem('__tokenOneFirstKey');
  } catch {
    /* 隐私模式下 sessionStorage 可能不可用 */
  }
}

export async function loadUserData() {
  const [me, summary, keys, myModels, usage] = await Promise.all([
    api.me(),
    api.summary(),
    api.keys(),
    api.myModels(),
    api.usage(50).catch(() => []),
  ]);
  state.me = me;
  state.summary = summary;
  state.keys = keys;
  state.myModels = myModels;
  state.usage = usage;
}

export async function loadAdminData() {
  if (!state.me || !state.me.isAdmin) return;
  const [upstreams, models, users] = await Promise.all([api.upstreams(), api.models(), api.users()]);
  state.admin.upstreams = upstreams;
  state.admin.models = (models && models.models) || [];
  state.admin.candidates = (models && models.candidates) || [];
  state.admin.users = (users && users.users) || [];
  state.admin.period = (users && users.period) || '';
}

/** 首屏加载：成功后按需拉管理数据。 */
export async function bootstrap() {
  state.loading = true;
  state.error = '';
  try {
    await loadUserData();
    if (state.me && state.me.isAdmin) await loadAdminData().catch(() => {});
  } catch (e) {
    state.error = (e && e.message) || '加载失败';
  } finally {
    state.loading = false;
  }
}

/** 管理操作后同时刷新两侧数据（后端改动会影响用户视角）。 */
export async function refreshAll() {
  await loadUserData();
  if (state.me && state.me.isAdmin) await loadAdminData();
}
