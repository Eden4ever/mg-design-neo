<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { PARENT_ORIGIN, isEmbedded, postToShell } from '@mg/shell';

/**
 * MetaOS 窗口启动页。
 *
 * 流程（平台契约，勿改顺序）：
 *   1. 非 iframe 环境：已有本地会话则直达主界面，否则提示从 MetaOS 打开
 *   2. 收 metaos:window-context → 回 app-ready
 *   3. 收 metaos:launch-ticket → POST /sso/embedded/exchange → app-authenticated → 跳转
 *   4. 10 秒无票据 → 超时提示 + 重试
 */
const status = ref(isEmbedded ? '正在建立安全连接…' : '正在检查登录状态…');
const detail = ref('');
const showRetry = ref(false);

const EXCHANGE_URL = '/token-one/sso/embedded/exchange';
const HOME_URL = '/token-one/';

let exchanged = false;
let timer = null;
let onMessage = null;

function fail(message, code) {
  status.value = message;
  showRetry.value = true;
  return code;
}

async function exchange(ticket, nonce) {
  if (exchanged) return;
  exchanged = true;
  clearTimeout(timer);
  status.value = '正在建立 Token One 会话…';

  try {
    const res = await fetch(EXCHANGE_URL, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, nonce }),
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok || !body.authenticated) {
      const code = res.status === 403 ? 'admission_denied' : res.status >= 500 ? 'identity_unavailable' : 'invalid_ticket';
      postToShell('metaos:app-auth-failed', { nonce, code });
      fail('身份验证失败', code);
      detail.value = body.error || '票据交换失败';
      return;
    }

    try {
      window.name = JSON.stringify({ __metaosNonce: nonce });
      if (body.firstKey) sessionStorage.setItem('__tokenOneFirstKey', body.firstKey);
    } catch {
      /* 隐私模式下可能不可用 */
    }

    postToShell('metaos:app-authenticated', { nonce });
    window.location.replace(HOME_URL);
  } catch (e) {
    postToShell('metaos:app-auth-failed', { nonce, code: 'identity_unavailable' });
    fail('身份验证失败');
    detail.value = String((e && e.message) || e);
  }
}

function start() {
  if (!isEmbedded) {
    fetch('/token-one/sso/session', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json().catch(() => ({})))
      .then((j) => {
        if (j && j.authenticated) {
          window.location.replace(HOME_URL);
          return;
        }
        status.value = '请从 MetaOS 桌面打开 Token One';
        detail.value = '该应用已接入 MetaOS 统一免密登录。';
      })
      .catch(() => {
        status.value = '请从 MetaOS 桌面打开 Token One';
      });
    return;
  }

  timer = setTimeout(() => {
    if (!exchanged) {
      status.value = '等待宿主窗口票据超时';
      detail.value = '请关闭窗口后从 MetaOS 桌面重新打开。';
      showRetry.value = true;
    }
  }, 10000);

  onMessage = (ev) => {
    if (ev.origin !== PARENT_ORIGIN || ev.source !== window.parent) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'metaos:window-context' && data.version === 1) {
      postToShell('metaos:app-ready');
      return;
    }
    if (data.type === 'metaos:launch-ticket' && data.version === 1) {
      if (typeof data.ticket !== 'string' || !data.ticket) return;
      if (typeof data.nonce !== 'string' || !data.nonce) return;
      exchange(data.ticket, data.nonce);
    }
  };

  window.addEventListener('message', onMessage);
  postToShell('metaos:app-ready');
}

function retry() {
  window.location.reload();
}

onMounted(start);
onUnmounted(() => {
  clearTimeout(timer);
  if (onMessage) window.removeEventListener('message', onMessage);
});
</script>

<template>
  <div class="launch-wrap">
    <div class="launch-box">
      <div class="launch-title">{{ status }}</div>
      <div v-if="detail" class="launch-err">{{ detail }}</div>
      <button v-if="showRetry" class="launch-btn" type="button" @click="retry">重试</button>
    </div>
  </div>
</template>

<style scoped>
.launch-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100vh;
  background: var(--mg-bg);
  color: #334155;
}

.launch-box {
  text-align: center;
  padding: 26px 34px;
  background: var(--mg-surface);
  border: 1px solid var(--mg-border);
  border-radius: 12px;
  box-shadow: 0 4px 18px rgba(15, 23, 42, 0.06);
  max-width: 380px;
}

.launch-title {
  font-size: 15px;
  font-weight: 600;
}

.launch-btn {
  margin-top: 14px;
  padding: 7px 16px;
  border: 0;
  border-radius: 8px;
  background: var(--mg-primary);
  color: #fff;
  font-size: 13.5px;
  cursor: pointer;
}

.launch-err {
  color: var(--mg-danger);
  margin-top: 10px;
  font-size: 13.5px;
}
</style>
