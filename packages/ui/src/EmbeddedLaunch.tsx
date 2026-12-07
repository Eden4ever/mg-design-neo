import { Button, Card, Result, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { createMetaosWindowBridge } from './metaos.ts';
import { loadShellSession } from './session.ts';

export interface EmbeddedLaunchProps {
  /** 应用标题，用于加载提示。 */
  title: string;
  /** 壳后端基地址（含应用 basePath）。 */
  basePath: string;
  /** 固定 MetaOS 宿主 Origin（支持单个或数组，默认当前同源并自动兼容同域 http/https 双协议）。 */
  parentOrigin?: string | string[];
  /** 票据交换成功后跳转地址（默认 basePath + '/'）。 */
  redirectTo?: string;
  /** 可选：SPA 内无刷新回调，传入后不执行 location.replace。 */
  onAuthenticated?: () => void;
}

/**
 * 开箱即用的 MetaOS 窗口启动页组件（对应 /embedded/launch）。
 * - 嵌入 iframe 时通过 createMetaosWindowBridge 完成握手、票据交换与 metaos:app-authenticated 上报
 * - 独立直接打开时探测现有会话或引导独立 OIDC 登录
 */
export function EmbeddedLaunch({
  title,
  basePath,
  parentOrigin,
  redirectTo,
  onAuthenticated,
}: EmbeddedLaunchProps) {
  const [statusText, setStatusText] = useState(`正在验证 ${title} 统一身份…`);
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    const targetUrl = redirectTo || `${basePath.replace(/\/+$/, '')}/`;
    const isEmbedded = typeof window !== 'undefined' && window.parent !== window;

    const finish = () => {
      if (onAuthenticated) {
        onAuthenticated();
      } else {
        window.location.replace(targetUrl);
      }
    };

    if (!isEmbedded) {
      void loadShellSession(basePath).then(
        () => finish(),
        () => {
          setStatusText('');
          setErrorText('当前未在 MetaOS 窗口中打开，且暂无有效会话');
        },
      );
      return;
    }

    const resolvedParent = parentOrigin || window.location.origin;
    const bridge = createMetaosWindowBridge({
      parentOrigin: resolvedParent,
      basePath,
      onAuthenticated: () => finish(),
      onAuthFailed: (err) => {
        setStatusText('');
        setErrorText(err.message || 'MetaOS 启动票据校验失败');
      },
    });
    bridge.start();
    return () => bridge.dispose();
  }, [basePath, onAuthenticated, parentOrigin, redirectTo, title]);

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--mg-bg)' }}>
      <Card className="mg-card" style={{ width: 420, textAlign: 'center' }}>
        {errorText ? (
          <Result
            status="error"
            title="身份验证失败"
            subTitle={errorText}
            extra={
              <Button type="primary" onClick={() => window.location.reload()}>
                重试
              </Button>
            }
          />
        ) : (
          <div style={{ padding: '24px 0' }}>
            <Spin size="large" />
            <div style={{ marginTop: 16, color: 'var(--mg-text-2)' }}>{statusText}</div>
          </div>
        )}
      </Card>
    </div>
  );
}
