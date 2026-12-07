import { Paragraph, Text } from '../Typography.tsx';
import {
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellDictItem, type ShellDictType } from '../api.ts';
import { useShellSession } from '../context.tsx';

const TAG_COLORS = [
  { label: '默认灰 (default)', value: 'default' },
  { label: '品牌蓝 (blue)', value: 'blue' },
  { label: '成功绿 (green)', value: 'green' },
  { label: '警告橙 (orange)', value: 'orange' },
  { label: '危险红 (red)', value: 'red' },
  { label: '紫色 (purple)', value: 'purple' },
  { label: '青色 (cyan)', value: 'cyan' },
];

/** 壳内置系统管理页：数据字典管理（左侧字典类型 + 右侧字典项主从维护，租户隔离）。 */
export function DictsPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();

  const [types, setTypes] = useState<ShellDictType[]>([]);
  const [typeKeyword, setTypeKeyword] = useState('');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [items, setItems] = useState<ShellDictItem[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);

  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<ShellDictType | null>(null);
  const [typeForm] = Form.useForm<{ code: string; name: string; status: 'ACTIVE' | 'DISABLED'; remark: string }>();

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ShellDictItem | null>(null);
  const [itemForm] = Form.useForm<{
    label: string;
    value: string;
    sort: number;
    tagColor: string;
    status: 'ACTIVE' | 'DISABLED';
    remark: string;
  }>();

  const loadTypes = useCallback(async () => {
    if (!basePath) return;
    setLoadingTypes(true);
    try {
      const list = await api.listDictTypes(typeKeyword.trim() || undefined);
      setTypes(list);
      setSelectedCode((prev) => (list.some((t) => t.code === prev) ? prev : list[0]?.code || ''));
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoadingTypes(false);
    }
  }, [api, basePath, msgApi, typeKeyword]);

  const loadItems = useCallback(
    async (dictCode: string) => {
      if (!basePath || !dictCode) {
        setItems([]);
        return;
      }
      setLoadingItems(true);
      try {
        setItems(await api.listDictItems(dictCode));
      } catch (error) {
        msgApi.error((error as Error).message);
      } finally {
        setLoadingItems(false);
      }
    },
    [api, basePath, msgApi],
  );

  useEffect(() => {
    void loadTypes();
  }, [loadTypes]);

  useEffect(() => {
    void loadItems(selectedCode);
  }, [loadItems, selectedCode]);

  const selectedType = useMemo(() => types.find((t) => t.code === selectedCode), [selectedCode, types]);

  async function saveType() {
    const values = await typeForm.validateFields();
    try {
      if (editingType) {
        await api.updateDictType(editingType.code, {
          name: values.name,
          status: values.status,
          remark: values.remark,
        });
        msgApi.success('字典类型已更新');
      } else {
        await api.createDictType(values);
        msgApi.success('字典类型已创建');
        setSelectedCode(values.code);
      }
      setTypeModalOpen(false);
      await loadTypes();
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function removeType(code: string) {
    try {
      await api.deleteDictType(code);
      msgApi.success('字典类型及关联项已删除');
      await loadTypes();
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function saveItem() {
    if (!selectedCode) return;
    const values = await itemForm.validateFields();
    try {
      if (editingItem) {
        await api.updateDictItem(editingItem.id, values);
        msgApi.success('字典项已更新');
      } else {
        await api.createDictItem({ dictCode: selectedCode, ...values });
        msgApi.success('字典项已新增');
      }
      setItemModalOpen(false);
      await loadItems(selectedCode);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function removeItem(id: string) {
    try {
      await api.deleteDictItem(id);
      msgApi.success('字典项已删除');
      await loadItems(selectedCode);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  return (
    <>
      {contextHolder}
      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} xxl={9}>
          <Card
            className="mg-card"
            style={{ height: '100%' }}
            title="字典类型"
            extra={
              <Space wrap size={8}>
                <Input.Search
                  allowClear
                  placeholder="搜索编码 / 名称"
                  value={typeKeyword}
                  onChange={(e) => setTypeKeyword(e.target.value)}
                  onSearch={() => void loadTypes()}
                  style={{ width: 168 }}
                />
                <Button
                  type="primary"
                  onClick={() => {
                    setEditingType(null);
                    typeForm.setFieldsValue({ code: '', name: '', status: 'ACTIVE', remark: '' });
                    setTypeModalOpen(true);
                  }}
                >
                  新建
                </Button>
              </Space>
            }
          >
            <Table
              rowKey="code"
              size="middle"
              loading={loadingTypes}
              scroll={{ x: 'max-content' }}
              dataSource={types}
              pagination={false}
              rowClassName={(row) => (row.code === selectedCode ? 'ant-table-row-selected' : '')}
              onRow={(row) => ({
                onClick: () => setSelectedCode(row.code),
                style: { cursor: 'pointer' },
              })}
              columns={[
                {
                  title: '名称 / 编码',
                  render: (_, row) => (
                    <Space direction="vertical" size={2}>
                      <Text strong>{row.name}</Text>
                      <span className="mg-code">{row.code}</span>
                    </Space>
                  ),
                },
                {
                  title: '状态',
                  width: 78,
                  render: (_, row) =>
                    row.status === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="error">停用</Tag>,
                },
                {
                  title: '操作',
                  width: 108,
                  render: (_, row) => (
                    <Space size={0} split={<Divider type="vertical" />} onClick={(e) => e.stopPropagation()}>
                      <Button
                        type="link"
                        className="mg-action-btn"
                        onClick={() => {
                          setEditingType(row);
                          typeForm.setFieldsValue({
                            code: row.code,
                            name: row.name,
                            status: row.status,
                            remark: row.remark,
                          });
                          setTypeModalOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Popconfirm
                        title={`确认删除字典「${row.name}」及其所有字典项？`}
                        onConfirm={() => void removeType(row.code)}
                      >
                        <Button type="link" danger className="mg-action-btn">
                          删除
                        </Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} xxl={15}>
          <Card
            className="mg-card"
            style={{ height: '100%' }}
            title={
              selectedType ? (
                <Space size={8}>
                  <span>{selectedType.name}</span>
                  <span className="mg-code">{selectedType.code}</span>
                </Space>
              ) : (
                '字典项（请先在左侧选择或新建字典类型）'
              )
            }
            extra={
              <Button
                type="primary"
                disabled={!selectedCode}
                onClick={() => {
                  setEditingItem(null);
                  itemForm.setFieldsValue({
                    label: '',
                    value: '',
                    sort: items.length + 1,
                    tagColor: 'blue',
                    status: 'ACTIVE',
                    remark: '',
                  });
                  setItemModalOpen(true);
                }}
              >
                新增字典项
              </Button>
            }
          >
            <Table
              rowKey="id"
              size="middle"
              loading={loadingItems}
              scroll={{ x: 'max-content' }}
              dataSource={items}
              pagination={false}
              columns={[
                { title: '排序', dataIndex: 'sort', width: 68, align: 'center' },
                {
                  title: '标签预览',
                  width: 130,
                  render: (_, row) => <Tag color={row.tagColor}>{row.label}</Tag>,
                },
                {
                  title: '键值',
                  dataIndex: 'value',
                  width: 130,
                  render: (val: string) => <span className="mg-code">{val}</span>,
                },
                {
                  title: '状态',
                  width: 82,
                  render: (_, row) =>
                    row.status === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="error">停用</Tag>,
                },
                {
                  title: '备注',
                  dataIndex: 'remark',
                  render: (text: string) => text || <Text type="secondary">-</Text>,
                },
                {
                  title: '操作',
                  width: 112,
                  render: (_, row) => (
                    <Space size={0} split={<Divider type="vertical" />}>
                      <Button
                        type="link"
                        className="mg-action-btn"
                        onClick={() => {
                          setEditingItem(row);
                          itemForm.setFieldsValue({
                            label: row.label,
                            value: row.value,
                            sort: row.sort,
                            tagColor: row.tagColor,
                            status: row.status,
                            remark: row.remark,
                          });
                          setItemModalOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Popconfirm title={`确认删除字典项「${row.label}」？`} onConfirm={() => void removeItem(row.id)}>
                        <Button type="link" danger className="mg-action-btn">
                          删除
                        </Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        open={typeModalOpen}
        title={editingType ? '编辑字典类型' : '新建字典类型'}
        onOk={() => void saveType()}
        onCancel={() => setTypeModalOpen(false)}
      >
        <Form form={typeForm} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item
            label="字典编码"
            name="code"
            rules={[
              { required: true, message: '请输入字典编码' },
              { pattern: /^[a-z0-9_-]+$/i, message: '仅允许字母、数字、下划线和连字符' },
            ]}
          >
            <Input disabled={Boolean(editingType)} placeholder="例如 order_status" />
          </Form.Item>
          <Form.Item label="字典名称" name="name" rules={[{ required: true, message: '请输入字典名称' }]}>
            <Input placeholder="例如 订单状态" />
          </Form.Item>
          <Form.Item label="状态" name="status">
            <Select
              options={[
                { label: '启用', value: 'ACTIVE' },
                { label: '停用', value: 'DISABLED' },
              ]}
            />
          </Form.Item>
          <Form.Item label="备注" name="remark">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={itemModalOpen}
        title={editingItem ? '编辑字典项' : `新增字典项 (${selectedCode})`}
        onOk={() => void saveItem()}
        onCancel={() => setItemModalOpen(false)}
      >
        <Form form={itemForm} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item label="展示标签" name="label" rules={[{ required: true, message: '请输入展示标签' }]}>
            <Input placeholder="例如 已支付" />
          </Form.Item>
          <Form.Item label="字典键值" name="value" rules={[{ required: true, message: '请输入字典键值' }]}>
            <Input placeholder="例如 paid" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="排序" name="sort">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="标签颜色" name="tagColor">
                <Select options={TAG_COLORS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="状态" name="status">
            <Select
              options={[
                { label: '启用', value: 'ACTIVE' },
                { label: '停用', value: 'DISABLED' },
              ]}
            />
          </Form.Item>
          <Form.Item label="备注" name="remark">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
