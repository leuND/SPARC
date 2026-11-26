# TODOS

## Broker security (deferred by owner, 2026-11-26)

- **Risk:** `broker.emqx.io` is public with no auth. Anyone who knows `sparc/nuel/command` can publish `UNLOCK` to the cabinet, and anyone can publish fake telemetry that the backend stores. The QR code puts the dashboard on examiners' phones, which makes the topic easier to find.
- **Options:** (1) random, hard-to-guess topic prefix in config.js and firmware; (2) private broker with username/password (EMQX Cloud Serverless or HiveMQ Cloud free tier), credentials kept out of the repo; (3) firmware ignores `UNLOCK` unless a shared token in the payload matches (weak: the token sits in the public dashboard JS).
- **Owner:** Lead, before the demo day. Source: docs/designs/sparc-dashboard-demo-scenes.md, ledger R13.
