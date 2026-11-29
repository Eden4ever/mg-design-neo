import { reactive } from 'vue';

/**
 * 会话状态（当前用户 + 角色），所有应用共用。
 *
 * @param {{ get: (path: string) => Promise<any> }} http 由 createHttp 创建的请求器
 * @param {{ endpoint?: string }} options
 */
export function useSession(http, { endpoint = '/manage/me' } = {}) {
  const state = reactive({ me: null, loading: true, error: '' });

  async function load() {
    state.loading = true;
    state.error = '';
    try {
      state.me = await http.get(endpoint);
    } catch (e) {
      state.error = (e && e.message) || '加载失败';
    } finally {
      state.loading = false;
    }
  }

  const isAdmin = () => Boolean(state.me && state.me.isAdmin);

  return { state, load, isAdmin };
}
