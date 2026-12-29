# 私有 Worker 连通性验证

基于 v1.1.1 的 auth/qr_login.py。只允许站主私有部署，依赖 Sites 网关验证服务凭证。站点身份与运行配置放在独立私有托管目录，保留 MIT 许可。

- 入口 worker.mjs，R2 绑定 BUCKET，运行时秘密 VAULT_KEY 为随机 32 字节的 Base64。只用随机内容验证 AES-GCM 存储和清理，不保留票据，不轮询登录，不读取用户数据。
- 服务调用 POST /probe，附 X-Probe: 1。拒绝浏览器来源及用户身份请求。自定义请求头不用于身份认证。
- 仅 cn 继续检查图片。mismatch 为已知非中国区，conflict 为多种标记，unknown 为未确认，均停止。verified-clean 只证明本次写入、读取和清除成功。
- 本地测试用 node --test sites/worker.test.mjs。备选环境用 Node 22 执行以下命令仅检查票据，不使用存储或账号。

```sh
node --input-type=module -e 'import worker from "./sites/worker.mjs"; const r=await worker.fetch(new Request("https://example.org/probe",{method:"POST",headers:{"X-Probe":"1"}}),{}); console.log((await r.json()).qr)'
```
