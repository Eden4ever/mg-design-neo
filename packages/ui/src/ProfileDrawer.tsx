import { Button, Descriptions, Drawer, Space, Tag, Typography } from 'antd';
import { Paragraph, Text } from './Typography.tsx';
import type { ShellSession } from './session.ts';

interface ProfileDrawerProps {
  open: boolean;
  onClose: () => void;
  session: ShellSession | null;
  onLogout: () => void;
}

function formatExpiry(ms: number | undefined): string {
  if (!ms) return '-';
  const remainMin = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  const timeStr = new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
  return `${timeStr}（约剩 ${remainMin} 分钟）`;
}

/** 点击右上角用户胶囊打开的个人中心抽屉：展示 MetaOS 身份、复合标识、角色与权限。 */
export function ProfileDrawer({ open, onClose, session, onLogout }: ProfileDrawerProps) {
  const user = session?.user;
  const initial = (user?.displayName || user?.username || 'U').slice(0, 1);

  return (
    <Drawer
      title="个人中心"
      placement="right"
      width={420}
      open={open}
      onClose={onClose}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button
            danger
            onClick={() => {
              onClose();
              onLogout();
            }}
          >
            退出本地会话
          </Button>
        </div>
      }
    >
      {session && user ? (
        <Space direction="vertical" style={{ width: '100%' }} size={20}>
          <div className="mg-brand-preview">
            <span className="mg-avatar" style={{ width: 42, height: 42, fontSize: 17 }}>
              {initial}
            </span>
            <div>
              <Space size={8}>
                <Text strong style={{ fontSize: 16 }}>
                  {user.displayName}
                </Text>
                <Tag color={user.tenantAdmin ? 'blue' : 'default'}>
                  {user.tenantAdmin ? '租户管理员' : '普通成员'}
                </Tag>
              </Space>
              <div style={{ fontSize: 12.5, color: 'var(--mg-text-3)', marginTop: 2 }}>@{user.username}</div>
            </div>
          </div>

          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label="所属租户">
              {session.tenantName || user.tenantName ? (
                <Space direction="vertical" size={2}>
                  <Text strong>{session.tenantName || user.tenantName}</Text>
                  <Text type="secondary" copyable style={{ fontSize: 11.5, fontFamily: 'ui-monospace, Menlo, monospace' }}>
                    {user.tenantId}
                  </Text>
                </Space>
              ) : (
                <Text copyable style={{ fontSize: 12, fontFamily: 'ui-monospace, Menlo, monospace' }}>
                  {user.tenantId}
                </Text>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="登录方式">
              {session.embedded ? <Tag color="blue">MetaOS 窗口票据</Tag> : <Tag color="purple">独立 OIDC</Tag>}
            </Descriptions.Item>
            {session.embedded && session.hostSession ? (
              <Descriptions.Item label="宿主空闲到期">
                {formatExpiry(session.hostSession.expiresAt)}
              </Descriptions.Item>
            ) : null}
            <Descriptions.Item label="复合业务标识">
              <Text copyable style={{ fontSize: 12, fontFamily: 'ui-monospace, Menlo, monospace' }}>
                {user.businessUserId}
              </Text>
            </Descriptions.Item>
          </Descriptions>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              拥有角色（{user.roleCodes.length}）
            </Text>
            <Space wrap size={[6, 6]}>
              {user.roleCodes.map((code) => (
                <Tag color={code === 'tenant-admin' ? 'blue' : 'default'} key={code}>
                  {code}
                </Tag>
              ))}
            </Space>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              已授予权限（{session.permissions.length}）
            </Text>
            <Space wrap size={[6, 6]}>
              {session.permissions.map((perm) => (
                <span className="mg-code" key={perm}>
                  {perm}
                </span>
              ))}
            </Space>
          </div>
        </Space>
      ) : null}
    </Drawer>
  );
}
