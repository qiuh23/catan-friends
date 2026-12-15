# 卡坦岛 · 好友桌
<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
作者与朋友，在电脑和手机浏览器中通过邀请链接一起玩桌游。

## Product Purpose
支持 3–6 人好友联机和单人练习。开局按入座人数匹配地图与回合规则，整局保持一致。

## Stack
根据用户指定的参考项目选择 JavaScript、Vite、Three.js、WebSocket。Node 本地服务与 Cloudflare Durable Objects 共用规则和房间逻辑。

## Capabilities and Constraints
- 3–4 人使用基础版，5–6 人使用大岛屿和 2025 配对回合。主玩家掷骰并行动，随后相隔三个座位的玩家进入配对建设，可建造、购买或使用发展卡、与银行或港口兑换，也可获胜。配对建设期间不掷骰，不能与玩家交易。
- 两种人数模式均支持可选规则「友善强盗」与「卡坦港口」。前者保护公开分不超过 2 分的玩家，七点弃牌照常进行。后者为港口村庄计 1 港口分、城市计 2 港口分，首达 3 港口分者得 2 胜利分，严格超过持有者时转交。启用后目标从 10 分升至 11 分。
- 国内站使用固定昵称，海外站提供改名和聊天。房间身份、邀请入口与存档按站点隔离。3D 棋盘使用程序化几何，支持切换二维视图。

## Evidence on Hand
用户提供 qiuh23/magical-athlete-online 和 qiuh23/wizard-friends 作为联机实现参考，本地有对应源码。规则核对 CATAN 官方基础版手册和 FAQ。

## Product Principles
- 房间服务裁决操作，客户端呈现玩家自己的视图。
- 建造、交易和得分应能追溯，操作失败给出具体原因。
- 断线保留座位，刷新后可以回到原对局。
