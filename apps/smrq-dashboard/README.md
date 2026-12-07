# 扫码入企聚合报表应用

基于 `@mg-design/ui` / `@mg-design/server` 的公共壳应用。原始数据保留在本地 `enterprise_ys_data`，云端服务只接收、保存和查询固定协议的聚合报表。

## 数据边界

- 云端没有 `enterprise_ys_data` 连接配置，不提供原始任务、经营主体或人员明细接口。
- 本地发布器在本地数据库内完成聚合，只输出趋势、领域、地市、主体次数分布、风险和质量数量。
- 发布入口递归拒绝任务编号、主体名称、信用代码、人员、电话、证件、地址、反馈原文等字段。
- 云端 Excel 导出与页面使用同一份聚合报表。

## 本地开发

```bash
npm install
npm run server -w @mg-design/app-smrq-dashboard
npm run dev -w @mg-design/app-smrq-dashboard
```

前端为 `http://127.0.0.1:5176/smrq/`，后端为 `127.0.0.1:5192`。开发模式提供本地身份模拟；生产必须配置真实 MetaOS SERVICE 凭据。

## 本地聚合发布

```bash
export SMRQ_REPORT_ENDPOINT=http://127.0.0.1:5192/smrq/api/report/publish
export SMRQ_PUBLISH_TOKEN=replace-with-a-long-random-token
# 本地业务库也可用 SMRQ_DATABASE_URL；默认使用本机 enterprise_ys_data。
npm run publish:local -w @mg-design/app-smrq-dashboard
```

仅生成本地预览而不发布：

```bash
SMRQ_DRY_RUN=1 SMRQ_REPORT_OUT=/tmp/smrq-report.json npm run publish:local -w @mg-design/app-smrq-dashboard
```

云端服务需要相同的 `SMRQ_PUBLISH_TOKEN` 用于接收发布。生产报表存储使用 `REPORT_DATABASE_URL`；若未单独设置则复用壳的 `DATABASE_URL`，但只创建 `smrq_report_snapshots` 聚合报表表。两者都未配置时使用内存存储，重启后报表消失。

## 权限

- `smrq:view`：查看综合总览和运行分析。
- `smrq:analysis`：查看主体负担、质量风险和数据质量。
- `smrq:export`：导出聚合 Excel。

普通成员默认只有查看权限。发布接口使用独立服务凭据，不依赖浏览器用户会话。
